#!/usr/bin/env bash
set -euo pipefail
set +x

case "${DEPLOY_NAMESPACE:-}" in
  tableu-dev) manifest_dir=devel; cluster_environment=preproduction; expected_ip=192.168.50.123; public_url=https://tableu-dev.kinasisdev.com ;;
  tableu) manifest_dir=prod; cluster_environment=production; expected_ip=192.168.50.128; public_url=https://tableu.kinasisdev.com ;;
  *) echo 'DEPLOY_NAMESPACE debe ser tableu-dev o tableu.' >&2; exit 1 ;;
esac

export KUBECONFIG="$HOME/.kube/kinasis/$cluster_environment.yaml"
if [[ ! -r "$KUBECONFIG" ]]; then
  echo "El usuario del runner no puede leer $KUBECONFIG. Usa el acceso existente de kinasis-eye." >&2
  exit 1
fi
kube=(kubectl --kubeconfig "$KUBECONFIG" --context "kinasis-$cluster_environment")

python3 - <<'PY'
import os, re
for name in ['MONGO_URI', 'JWT_SECRET', 'DEFAULT_ADMIN_PASSWORD', 'BACKEND_IMAGE', 'FRONTEND_IMAGE', 'RELEASE_ID']:
    if not os.environ.get(name):
        raise SystemExit(f'Falta {name} en el despliegue.')
if len(os.environ['JWT_SECRET']) < 32 or os.environ['JWT_SECRET'] == 'tableu_super_secret_jwt_key_2026':
    raise SystemExit('JWT_SECRET requiere una clave aleatoria de al menos 32 caracteres.')
if len(os.environ['DEFAULT_ADMIN_PASSWORD']) < 12:
    raise SystemExit('DEFAULT_ADMIN_PASSWORD requiere al menos 12 caracteres.')
for name in ['BACKEND_IMAGE', 'FRONTEND_IMAGE']:
    if not re.fullmatch(r'ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}', os.environ[name]):
        raise SystemExit(f'{name} debe estar fijada por digest sha256.')
if not re.fullmatch(r'[A-Za-z0-9._-]+', os.environ['RELEASE_ID']):
    raise SystemExit('RELEASE_ID inválido.')
if not os.environ['MONGO_URI'].startswith(('mongodb://', 'mongodb+srv://')):
    raise SystemExit('MONGO_URI no tiene formato MongoDB.')
PY

actual_server=$("${kube[@]}" config view --minify -o 'jsonpath={.clusters[0].cluster.server}')
if [[ "$actual_server" != "https://$expected_ip:6443" ]]; then
  echo 'El acceso local no corresponde al clúster esperado para este entorno.' >&2
  exit 1
fi
if ! "${kube[@]}" --request-timeout=20s -n "$DEPLOY_NAMESPACE" get secret tableu-tunnel -o name >/dev/null 2>&1; then
  echo "Configura el Secret tableu-tunnel en $DEPLOY_NAMESPACE según GUIA_DESPLIEGUE.md; comprueba también el acceso al clúster." >&2
  exit 1
fi
"${kube[@]}" --request-timeout=20s get storageclass local-path -o name

umask 077
deploy_tmp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/tableu-deploy.XXXXXX")
export DEPLOY_TMP="$deploy_tmp"
trap 'rm -rf "$deploy_tmp"' EXIT
python3 - <<'PY'
import base64, json, os, pathlib
secret = {'apiVersion': 'v1', 'kind': 'Secret', 'metadata': {'name': 'tableu-runtime', 'namespace': os.environ['DEPLOY_NAMESPACE']},
          'type': 'Opaque', 'data': {k: base64.b64encode(os.environ[k].encode()).decode()
                                   for k in ['MONGO_URI', 'JWT_SECRET', 'DEFAULT_ADMIN_PASSWORD']}}
(pathlib.Path(os.environ['DEPLOY_TMP']) / 'secrets.json').write_text(json.dumps(secret))
PY

"${kube[@]}" --request-timeout=30s apply -f "k8s/$manifest_dir/namespace.yaml"
if ! "${kube[@]}" --request-timeout=30s -n "$DEPLOY_NAMESPACE" apply --server-side --field-manager=tableu-actions -f "$deploy_tmp/secrets.json" >"$deploy_tmp/secret-output" 2>&1; then
  echo 'No se pudo actualizar tableu-runtime. Revisa conexión y permisos del acceso local; se omiten credenciales.' >&2
  exit 1
fi

cp -R "k8s/$manifest_dir" "$deploy_tmp/manifests"
python3 - <<'PY'
import json, os, pathlib
path = pathlib.Path(os.environ['DEPLOY_TMP']) / 'manifests/kustomization.yaml'
with path.open('a') as f:
    f.write('\nimages:\n')
    for part in ['backend', 'frontend']:
        image, digest = os.environ[part.upper() + '_IMAGE'].split('@')
        f.write(f'  - name: tableu-{part}\n    newName: {image}\n    digest: {digest}\n')
    patch = [{'op': 'add', 'path': '/spec/template/metadata/annotations', 'value': {'kinasis.dev/release': os.environ['RELEASE_ID']}}]
    f.write('patches:\n  - target:\n      kind: Deployment\n      name: tableu-(backend|frontend)\n    patch: |\n      ' + json.dumps(patch) + '\n')
PY
"${kube[@]}" kustomize "$deploy_tmp/manifests" > "$deploy_tmp/release.yaml"
"${kube[@]}" --request-timeout=30s -n "$DEPLOY_NAMESPACE" apply -f "$deploy_tmp/release.yaml"

diagnose() {
  "${kube[@]}" -n "$DEPLOY_NAMESPACE" get pods,pvc || true
  "${kube[@]}" -n "$DEPLOY_NAMESPACE" get events --sort-by=.metadata.creationTimestamp | tail -25 || true
  "${kube[@]}" -n "$DEPLOY_NAMESPACE" logs deployment/tableu-backend -c backend --tail=60 || true
  echo 'El despliegue falló. Se conservan MongoDB y el volumen de archivos; revisa el diagnóstico.' >&2
}
for component in backend frontend tunnel; do
  timeout=180s
  if [[ "$component" = backend ]]; then timeout=600s; fi
  if ! "${kube[@]}" -n "$DEPLOY_NAMESPACE" rollout status "deployment/tableu-$component" --timeout="$timeout"; then
    diagnose
    exit 1
  fi
done

curl --fail --silent --show-error --retry 8 --retry-all-errors --retry-delay 5 \
  --connect-timeout 10 --max-time 20 "$public_url/api/health/ready" > "$deploy_tmp/health.json"
python3 - <<'PY'
import json, os, pathlib
if json.loads((pathlib.Path(os.environ['DEPLOY_TMP']) / 'health.json').read_text()) != {'status': 'ok'}:
    raise SystemExit('El dominio no devuelve la respuesta de salud de TABLEU.')
print('TABLEU verificado por HTTPS: proxy, API, MongoDB y volumen de archivos.')
PY
