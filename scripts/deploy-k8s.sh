#!/usr/bin/env bash
set -euo pipefail
set +x

case "${DEPLOY_NAMESPACE:-}" in
  tableu-dev) manifest_dir=devel; cluster_environment=preproduction; expected_ip=192.168.50.123 ;;
  tableu) manifest_dir=prod; cluster_environment=production; expected_ip=192.168.50.128 ;;
  *) echo 'DEPLOY_NAMESPACE debe ser tableu-dev o tableu.' >&2; exit 1 ;;
esac

export KUBECONFIG="$HOME/.kube/kinasis/$cluster_environment.yaml"
if [[ ! -r "$KUBECONFIG" ]]; then
  echo "El runner no puede leer $KUBECONFIG. Revisa el acceso de kinasis-eye." >&2
  exit 1
fi
kube=(kubectl --kubeconfig "$KUBECONFIG" --context "kinasis-$cluster_environment")
actual_server=$("${kube[@]}" config view --minify -o 'jsonpath={.clusters[0].cluster.server}')
if [[ "$actual_server" != "https://$expected_ip:6443" ]]; then
  echo 'El acceso local no corresponde al clúster esperado.' >&2
  exit 1
fi

umask 077
deploy_tmp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/tableu-deploy.XXXXXX")
export DEPLOY_TMP="$deploy_tmp"
trap 'rm -rf "$deploy_tmp"' EXIT
SOURCE_TREE=$(git rev-parse 'HEAD^{tree}')
SOURCE_COMMIT=$(git rev-parse HEAD)
export SOURCE_TREE SOURCE_COMMIT

if [[ "$manifest_dir" = prod ]]; then
  # Read the exact digests recorded only after a successful devel rollout.
  pre_kube=(kubectl --kubeconfig "$HOME/.kube/kinasis/preproduction.yaml" --context kinasis-preproduction)
  pre_server=$("${pre_kube[@]}" config view --minify -o 'jsonpath={.clusters[0].cluster.server}')
  if [[ "$pre_server" != 'https://192.168.50.123:6443' ]]; then
    echo 'El acceso de preproducción no corresponde al clúster esperado.' >&2
    exit 1
  fi
  if ! "${pre_kube[@]}" --request-timeout=20s -n tableu-dev get configmap tableu-release -o json > "$deploy_tmp/tested-release.json"; then
    echo 'Primero completa un despliegue de devel con este workflow. Producción reutiliza esa versión.' >&2
    exit 1
  fi
  python3 - <<'PYCODE'
import json, os, pathlib, re
root = pathlib.Path(os.environ['DEPLOY_TMP'])
data = json.loads((root / 'tested-release.json').read_text())['data']
if data.get('project') != 'tableu' or data.get('environment') != 'devel' or data.get('sourceTree') != os.environ['SOURCE_TREE']:
    raise SystemExit('main no coincide con la última versión desplegada correctamente en devel. Integra los cambios en devel, espera su despliegue y promueve ese mismo contenido a main.')
lines = []
for key in ['BACKEND_IMAGE', 'FRONTEND_IMAGE']:
    value = data.get(key, '')
    if not re.fullmatch(r'ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}', value):
        raise SystemExit(f'Imagen de devel inválida: {key}.')
    lines.append(f'{key}={value}\n')
(root / 'images.env').write_text(''.join(lines))
print('Reutilizando las imágenes probadas en devel:', data.get('releaseId', ''))
PYCODE
  while IFS='=' read -r image_key image_value; do
    export "$image_key=$image_value"
  done < "$deploy_tmp/images.env"
fi

python3 - <<'PYCODE'
import json, os, pathlib, re
root = pathlib.Path(os.environ['DEPLOY_TMP'])
images = ['BACKEND_IMAGE', 'FRONTEND_IMAGE']
for key in images + ['RELEASE_ID']:
    if not os.environ.get(key): raise SystemExit(f'Falta {key} en el despliegue.')
for key in images:
    if not re.fullmatch(r'ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}', os.environ[key]):
        raise SystemExit(f'{key} debe ser una imagen GHCR fijada por digest sha256.')
if not re.fullmatch(r'[A-Za-z0-9._-]+', os.environ['RELEASE_ID']):
    raise SystemExit('RELEASE_ID inválido.')
namespace = os.environ['DEPLOY_NAMESPACE']
environment = 'devel' if namespace == 'tableu-dev' else 'prod'
manifest = pathlib.Path(f'k8s/{environment}/deployment.yaml').read_text()
for key in images + ['RELEASE_ID']: manifest = manifest.replace('${' + key + '}', os.environ[key])
if '${' in manifest: raise SystemExit('Quedan variables sin sustituir en deployment.yaml.')
(root / 'deployment.yaml').write_text(manifest)
release = {'apiVersion': 'v1', 'kind': 'ConfigMap', 'metadata': {'name': 'tableu-release', 'namespace': namespace},
           'data': {'project': 'tableu', 'environment': environment, 'sourceTree': os.environ['SOURCE_TREE'],
                    'commit': os.environ['SOURCE_COMMIT'], 'releaseId': os.environ['RELEASE_ID'],
                    **{key: os.environ[key] for key in images}}}
(root / 'release.json').write_text(json.dumps(release))
PYCODE

if ! "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get secret tableu-tunnel -o name >/dev/null 2>&1; then
  echo 'Falta el Secret tableu-tunnel del entorno o no se puede acceder al clúster.' >&2
  exit 1
fi
# ConfigMaps are public settings; inspect only the nonempty key names of Secrets.
for config in tableu-mongodb tableu-payments; do
  if ! "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get configmap "$config" -o json > "$deploy_tmp/$config.json"; then
    echo "Falta $config. Ejecuta scripts/setup-saas-secrets.sh en eye antes de desplegar." >&2
    exit 1
  fi
done
for secret in tableu-runtime tableu-mongodb-auth tableu-payments-auth; do
  if ! "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get secret "$secret" --ignore-not-found \
    -o 'go-template={{range $key,$value := .data}}{{if $value}}{{$key}}{{"\n"}}{{end}}{{end}}' > "$deploy_tmp/$secret.keys"; then
    echo "No se pudo comprobar $secret. Revisa permisos de lectura." >&2
    exit 1
  fi
done
python3 - <<'PYCONFIG'
import json, os, pathlib
root = pathlib.Path(os.environ['DEPLOY_TMP'])
configs = {name: json.loads((root / (name + '.json')).read_text()).get('data', {}) for name in ['tableu-mongodb', 'tableu-payments']}
for key in ['MONGO_HOST', 'MONGO_PORT', 'MONGO_AUTH_SOURCE']:
    if not configs['tableu-mongodb'].get(key): raise SystemExit(f'Falta {key} en ConfigMap tableu-mongodb.')
namespace = os.environ['DEPLOY_NAMESPACE']
expected_origin = 'https://tableu-dev.kinasisdev.com' if namespace == 'tableu-dev' else 'https://tableu.kinasisdev.com'
expected_environment = 'sandbox' if namespace == 'tableu-dev' else 'production'
payments = configs['tableu-payments']
if payments.get('APP_ORIGIN') != expected_origin or payments.get('MP_ENVIRONMENT') != expected_environment:
    raise SystemExit('tableu-payments no corresponde al entorno seleccionado. Revisa APP_ORIGIN y MP_ENVIRONMENT.')
if payments.get('MP_ENABLED') not in ['true', 'false']:
    raise SystemExit('Configura MP_ENABLED como true o false en tableu-payments.')
required = {'tableu-runtime': ['JWT_SECRET', 'DEFAULT_ADMIN_PASSWORD'], 'tableu-mongodb-auth': ['MONGO_USERNAME', 'MONGO_PASSWORD']}
if payments['MP_ENABLED'] == 'true': required['tableu-payments-auth'] = ['MP_ACCESS_TOKEN', 'MP_WEBHOOK_SECRET']
for name, keys in required.items():
    available = set((root / (name + '.keys')).read_text().splitlines())
    missing = set(keys) - available
    if missing: raise SystemExit(f'Faltan claves en Secret {name}: {", ".join(sorted(missing))}. Ejecuta setup-saas-secrets.sh.')
PYCONFIG
"${kube[@]}" --request-timeout=20s get storageclass local-path -o name
"${kube[@]}" --request-timeout=30s -n "$DEPLOY_NAMESPACE" apply -f "$deploy_tmp/deployment.yaml"

for deployment in tableu-backend tableu-frontend; do
  if ! "${kube[@]}" --request-timeout=620s -n "$DEPLOY_NAMESPACE" rollout status "deployment/$deployment" --timeout=600s; then
    "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get pods || true
    "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get events --sort-by=.metadata.creationTimestamp | tail -25 || true
    echo "Falló el despliegue de $deployment. Revisa imagen, eventos y readiness." >&2
    exit 1
  fi
done
# Publish promotion metadata only after every application deployment is ready.
"${kube[@]}" --request-timeout=30s -n "$DEPLOY_NAMESPACE" apply -f "$deploy_tmp/release.json"
echo "Despliegue completado en $DEPLOY_NAMESPACE: pods de aplicación listos."
