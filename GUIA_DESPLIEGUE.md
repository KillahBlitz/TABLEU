# TABLEU en K3s: devel y producción

Esta guía usa la infraestructura de Kinasis compartida con Cleo. TABLEU ya está desplegado en ambos entornos; para actualizar el flujo basta con seguir los pasos 4 y 6. La preparación del runner, secretos y túneles solo es necesaria en una instalación nueva. Se conservan los datos y archivos existentes.

| Entorno | Rama | GitHub Environment / namespace | Contexto de Kubernetes | Dominio |
| --- | --- | --- | --- | --- |
| Preproducción | `devel` | `tableu-dev` | `kinasis-preproduction` | `https://tableu-dev.kinasisdev.com` |
| Producción | `main` | `tableu` | `kinasis-production` | `https://tableu.kinasisdev.com` |

La rama local `devel` ya está creada. Los manifiestos se dividen en `k8s/devel` y `k8s/prod`; cada carpeta es independiente.

El recorrido es **Cloudflare Tunnel → frontend Nginx/React → backend Express → MongoDB**. El mismo dominio atiende `/api`, `/uploads` y `/socket.io`; no hace falta un dominio adicional para la API. Se construyen dos imágenes, `ghcr.io/killahblitz/tableu-backend` y `ghcr.io/killahblitz/tableu-frontend`.

GitHub compila y prueba. El runner de eye aplica los manifiestos mediante sus accesos locales a Kubernetes. No se usa Docker Compose para desplegar en K3s, ni se copia `~/.env.tableu`, ni se requiere un secret `KUBE_CONFIG` o un token manual para GHCR.

## Manifiestos y flujo actual

```text
k8s/
├── devel/deployment.yaml
└── prod/deployment.yaml
```

Cada archivo reúne namespace, ConfigMap, Deployments, Services, PVC, políticas de red y túnel del entorno. El script sustituye `${BACKEND_IMAGE}`, `${FRONTEND_IMAGE}` y `${RELEASE_ID}` antes de aplicarlo; no apliques el YAML directamente con esos marcadores. Los Secrets de ejecución y el ConfigMap `tableu-release` se generan durante el despliegue. Se conservan los nombres de los recursos y el PVC: no borres ni recrees los entornos ya desplegados.

`devel`: pruebas frontend/backend en paralelo → build de imágenes y prueba de contenedores → Deploy K8s to devel. `main`: solo Deploy K8s to prod con las imágenes del último despliegue correcto de `devel`. Los pull requests ejecutan pruebas sin construir imágenes ni desplegar. Dominio y Cloudflare se verifican aparte.

## 1. Preparar el runner de TABLEU en eye

Usa el usuario existente **`kinasis-eye`**, sin crear otro usuario Linux. El runner de Cleo registrado a nivel de repositorio solo atiende Cleo: TABLEU necesita su propia instancia y registro. Ambos pueden ejecutarse en eye.

Ubicación:

```text
/home/kinasis-eye/apps/
├── cleo-setup/actions-runner/     # runner existente de Cleo
└── tableu-setup/actions-runner/   # runner de TABLEU
    └── _work/                   # Actions descarga aquí TABLEU automáticamente
```

En eye:

```sh
whoami
mkdir -p /home/kinasis-eye/apps/tableu-setup/actions-runner
cd /home/kinasis-eye/apps/tableu-setup/actions-runner
```

En [TABLEU → Settings → Actions → Runners](https://github.com/KillahBlitz/TABLEU/settings/actions/runners), selecciona **New self-hosted runner → Linux → x64**. Ejecuta sus comandos de descarga, verificación y extracción desde esa carpeta, sin sudo. Omite su ejemplo de crear otra carpeta `actions-runner`.

Ejecuta el comando `./config.sh` que proporciona GitHub, conservando su URL y token, y añade:

```text
--name kinasis-eye-tableu --labels kinasis-deploy --work _work
```

Registra el servicio:

```sh
sudo ./svc.sh install kinasis-eye
sudo ./svc.sh start
sudo ./svc.sh status
```

Si TABLEU ya tiene un runner en esa ubicación, consérvalo y revisa su etiqueta y servicio; no lo registres dos veces. Si está ejecutándose con `./run.sh`, detenlo con Ctrl+C antes de iniciar el servicio. El runner debe aparecer **Idle** en el repositorio TABLEU, con las etiquetas `self-hosted`, `linux`, `x64` y `kinasis-deploy`.

No modifiques la instalación de Cleo. Si aún hay un runner de TABLEU en la máquina anterior, retira su etiqueta `kinasis-deploy` o detenlo antes del primer despliegue para que el trabajo llegue a eye.

### Verificar los accesos existentes

```sh
test -r /home/kinasis-eye/.kube/kinasis/preproduction.yaml && echo 'Acceso de preproducción disponible'
test -r /home/kinasis-eye/.kube/kinasis/production.yaml && echo 'Acceso de producción disponible'
~/.local/bin/kinasis-kubectl preproduction get namespaces
~/.local/bin/kinasis-kubectl production get namespaces
~/.local/bin/kinasis-kubectl preproduction get storageclass local-path
~/.local/bin/kinasis-kubectl production get storageclass local-path
```

El script comprueba los contextos y las APIs `https://192.168.50.123:6443` y `https://192.168.50.128:6443`, respectivamente. Si faltan los accesos, completa la preparación de kubectl de `kinasis-infra`; instalar el runner no crea credenciales de Kubernetes. Eye necesita `git`, `curl`, `python3`, salida HTTPS y acceso LAN a ambas APIs. No necesitas instalar Docker en eye.

El runner utiliza los permisos locales de `kinasis-eye`. Este workflow ejecuta las pruebas de pull requests en máquinas de GitHub y despliega desde `devel` o `main`. En un repositorio público, no ejecutes workflows de contribuciones externas en el runner de eye; otro workflow modificado puede solicitar sus etiquetas.

## 2. Configurar tres secrets por entorno

En [Settings → Environments](https://github.com/KillahBlitz/TABLEU/settings/environments), crea **`tableu-dev`** y **`tableu`**. Los nombres de los Environments no son `devel` y `main`. En cada uno añade estos **Environment secrets**, no Variables:

| Secret | Valor |
| --- | --- |
| `MONGO_URI` | URI del MongoDB correspondiente al entorno, con permiso de lectura/escritura sobre `tableu_db`. El nombre es `MONGO_URI`, a diferencia de Cleo. |
| `JWT_SECRET` | Clave aleatoria de al menos 32 caracteres; distinta para cada entorno. |
| `DEFAULT_ADMIN_PASSWORD` | Contraseña inicial de al menos 12 caracteres para la cuenta superAdmin de TABLEU; distinta para cada entorno. |

Si reutilizas el usuario administrativo de tu infraestructura, la URI tiene esta forma:

```text
mongodb://kinasis_admin:CONTRASENA_DEL_ENTORNO@mongodb.data-services.svc.cluster.local:27017/tableu_db?authSource=admin&directConnection=true
```

Sustituye la contraseña por la de **ese clúster** y aplica codificación URL si contiene caracteres especiales, por ejemplo `@` → `%40`. Guarda solo la URI, sin `MONGO_URI=`, comillas ni saltos de línea.

**`authSource` indica dónde se creó el usuario MongoDB, no dónde guarda datos TABLEU.** `kinasis_admin` autentica en `admin`; un usuario creado dentro de `tableu_db` usaría `authSource=tableu_db`. La aplicación selecciona siempre `tableu_db` mediante `MONGO_DB`, configurado en los manifiestos. Ambos clústeres tienen su propio MongoDB, por eso el hostname y el nombre de la base coinciden sin compartir datos.

Para generar `JWT_SECRET`, ejecuta una vez por entorno y guarda cada resultado:

```sh
openssl rand -hex 32
```

Genera otra contraseña independiente para `DEFAULT_ADMIN_PASSWORD`, por ejemplo:

```sh
openssl rand -hex 24
```

Conserva esos valores. Cambiar `JWT_SECRET` invalida los tokens de sesión anteriores. `DEFAULT_ADMIN_PASSWORD` se usa solo para crear la cuenta predeterminada si está ausente: actualizarlo después no cambia las contraseñas ya guardadas en MongoDB.

### Primer acceso

Al iniciar en una base vacía, TABLEU crea únicamente `jacobo.monroy@tableu.io` con rol `superAdmin` y la contraseña `DEFAULT_ADMIN_PASSWORD` de ese entorno. Una cuenta existente conserva su contraseña. La migración de áreas retira las otras dos cuentas predeterminadas antiguas; consulta [áreas de trabajo y permisos](README.md#áreas-de-trabajo-y-permisos). La pantalla de registro crea usuarios con rol `developer`; el superAdmin les asigna acceso a las áreas.

## 3. Crear los túneles y dominios

En Cloudflare One / Zero Trust → Networks / Networking → Tunnels, crea dos túneles Cloudflared para TABLEU:

| Túnel | Public hostname | Tipo | Servicio de destino |
| --- | --- | --- | --- |
| `tableu-dev` | `tableu-dev.kinasisdev.com` | HTTP | `tableu-frontend.tableu-dev.svc.cluster.local:8080` |
| `tableu` | `tableu.kinasisdev.com` | HTTP | `tableu-frontend.tableu.svc.cluster.local:8080` |

El destino es **el frontend**, que distribuye las peticiones a la API y a Socket.IO. Conserva separados los túneles de Cleo y management. Cloudflare crea el DNS al guardar cada ruta; resuelve cualquier registro anterior que use el mismo hostname. No publiques las IP privadas del clúster.

En los ajustes de cada ruta, configura **HTTP Host Header** con su hostname público. Mantén Universal SSL activo, redirige HTTP a HTTPS y habilita WebSockets. No apliques Cache Everything a `/api/*`, `/socket.io/*`, `/uploads/*` ni al HTML. Cloudflare y el dominio se comprueban manualmente, por separado. El workflow no hace peticiones al dominio público ni depende de Cloudflare Access.

Copia el token de cada túnel; omite la instalación que propone Cloudflare porque el conector se ejecutará en Kubernetes. Los tokens se guardan una vez allí, no en GitHub.

En **Bash en eye**, como `kinasis-eye`, para preproducción:

```bash
~/.local/bin/kinasis-kubectl preproduction create namespace tableu-dev --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl preproduction apply -f -
umask 077
token_file=$(mktemp /home/kinasis-eye/apps/tableu-setup/actions-runner/tunnel-token.XXXXXX)
read -rsp 'Token del túnel tableu-dev: ' tunnel_token; printf '\n'
printf '%s' "$tunnel_token" > "$token_file"
unset tunnel_token
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev create secret generic tableu-tunnel \
  --from-file=token="$token_file" --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl preproduction -n tableu-dev apply --server-side --field-manager=tableu-setup -f -
rm -f "$token_file"
```

Para producción:

```bash
~/.local/bin/kinasis-kubectl production create namespace tableu --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl production apply -f -
umask 077
token_file=$(mktemp /home/kinasis-eye/apps/tableu-setup/actions-runner/tunnel-token.XXXXXX)
read -rsp 'Token del túnel tableu: ' tunnel_token; printf '\n'
printf '%s' "$tunnel_token" > "$token_file"
unset tunnel_token
~/.local/bin/kinasis-kubectl production -n tableu create secret generic tableu-tunnel \
  --from-file=token="$token_file" --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl production -n tableu apply --server-side --field-manager=tableu-setup -f -
rm -f "$token_file"
```

El conector aparecerá activo después del primer despliegue. Los nodos requieren salida DNS y TCP 7844 hacia Cloudflare. Si rotas un token posteriormente, actualiza su Secret y ejecuta `rollout restart deployment/tableu-tunnel` en el entorno correspondiente.

## 4. Subir devel y publicar las imágenes

Desde el Mac:

```sh
cd /Users/jmonroy/Documents/MyProjects/TABLEU
git switch devel
git status
git diff
git add .github .nvmrc .gitignore backend frontend docker-compose.yml k8s scripts tests README.md GUIA_DESPLIEGUE.md
git diff --cached --stat
git commit -m "Preparar TABLEU para K3s en devel y main"
git push -u origin devel
```

Los archivos `.env`, los adjuntos, `node_modules` y las compilaciones están ignorados. Revisa los cambios antes de confirmar; no publiques credenciales.

En `devel`, Actions ejecuta en paralelo las pruebas unitarias del frontend y del backend. También compila el frontend, comprueba la integración del backend con MongoDB temporal y simula la promoción de imágenes. Solo si ambos jobs terminan correctamente construye y publica **dos paquetes**. Un repositorio público no hace públicos automáticamente esos paquetes. En tu perfil de GitHub → Packages, abre **`tableu-backend`** y **`tableu-frontend`**; en Package settings → Change visibility selecciona **Public** en ambos. Es necesario para descargarlos desde K3s sin tokens manuales, como en Cleo. Las imágenes compiladas serán accesibles públicamente.

La primera ejecución puede fallar en **Comprobar imágenes públicas** mientras haces ese ajuste. Después selecciona **Re-run failed jobs**. No necesitas crear `GHCR_READ_TOKEN`, `GHCR_USERNAME` ni `KUBE_CONFIG`. GitHub proporciona automáticamente `GITHUB_TOKEN` para publicar las imágenes.

El workflow prueba además los contenedores con MongoDB temporal: página React, API, login, permisos, archivos de 2 MiB y WebSocket a través de Nginx. Solo después ejecuta **Deploy K8s to devel** en eye con imágenes fijadas por digest. El script aplica `k8s/devel/deployment.yaml`, espera los pods del backend y frontend y registra las imágenes de esa versión en el ConfigMap `tableu-release` del namespace `tableu-dev`. No comprueba el dominio público ni espera el rollout del túnel para dar por concluido el despliegue de la aplicación.

## 5. Verificar preproducción

Esta revisión es manual y está separada de Actions. En eye:

```sh
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev get deploy,pods,svc,pvc
curl -fsS https://tableu-dev.kinasisdev.com/api/health/ready
```

Espera pods `1/1`, el PVC `tableu-uploads` en `Bound` y esta respuesta:

```json
{"status":"ok"}
```

Abre `https://tableu-dev.kinasisdev.com`, entra con `jacobo.monroy@tableu.io` y la contraseña inicial de preproducción. Comprueba Kanban, carga/descarga de adjuntos y actualización del sitemap en dos ventanas. El endpoint `/api/health/ready` verifica MongoDB y el directorio de archivos; `/api/health/live` solo verifica el proceso. Se conserva `/api/health` por compatibilidad.

## 6. Publicar producción

Primero completa un despliegue de `devel` con el nuevo workflow; las versiones desplegadas con el workflow anterior no tienen todavía el registro `tableu-release`. Después de validar preproducción y configurar los secrets y el túnel de `tableu`, promueve el mismo contenido:

```sh
git switch main
git merge --ff-only devel
git push origin main
```

El push a `main` ejecuta únicamente **Deploy K8s to prod**: no hace pruebas ni construye imágenes. Lee `tableu-release` de preproducción y aplica exactamente esos digests en `k8s/prod/deployment.yaml`, usando los secrets y el namespace `tableu` de producción. No copia la base ni los archivos de preproducción.

Se verifica que el contenido completo del repositorio en `main` coincida con el último despliegue correcto de `devel`, incluidos documentación y manifiestos. El commit puede ser distinto —por ejemplo, un merge o squash— si conserva el mismo contenido. Si las ramas divergen, integra primero los cambios en `devel`, espera un despliegue correcto y promueve esa versión a `main`. Si `devel` ya avanzó a otra versión, promueve esa versión o vuelve a desplegar allí el contenido que quieres publicar. Un error de rollout nunca sobrescribe el registro de la última versión correcta.

El runner de producción necesita leer también `~/.kube/kinasis/preproduction.yaml`, además de `production.yaml`; son los mismos accesos locales ya preparados. No se requieren nuevos secrets de GitHub ni otra instalación del runner.

Para futuras versiones trabaja en `devel` y promueve a `main` después de probar. Una vez que el workflow exista en la rama predeterminada también puedes ejecutarlo manualmente eligiendo una de esas dos ramas.

## 7. Archivos persistentes y actualizaciones

Cada entorno dispone de un PVC **`tableu-uploads` de 5 GiB**, montado en `/app/uploads` del backend. No se incluyen adjuntos en las imágenes. Los documentos de MongoDB siguen en `tableu_db`.

El backend tiene una réplica y estrategia **Recreate**: habrá una interrupción breve durante su actualización. Esto evita dos procesos escribiendo a la vez en el volumen local y mantiene el comportamiento actual de Socket.IO, que usa memoria local. Escalar requeriría almacenamiento compartido y un adaptador para los eventos entre réplicas.

`local-path` guarda los archivos en el nodo K3s correspondiente; el volumen sobrevive al reemplazo de pods, pero no es un respaldo ni ofrece recuperación si se pierde ese nodo. No borres el PVC o el namespace durante una actualización: el almacenamiento dinámico puede eliminar sus datos al borrar el volumen. Prepara respaldos tanto de MongoDB como del volumen cuando empieces a guardar información real. Nginx acepta las cargas del backend; el tamaño máximo efectivo también depende del límite del plan de Cloudflare.

No se detienen ni eliminan automáticamente contenedores, datos o servicios de la instalación anterior. Puedes retirarlos cuando verifiques el funcionamiento de los nuevos dominios.

## 8. Diagnóstico y rollback

Para preproducción:

```sh
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev get events --sort-by=.metadata.creationTimestamp
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev logs deployment/tableu-backend -c backend --tail=80
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev logs deployment/tableu-frontend -c frontend --tail=80
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev logs deployment/tableu-tunnel --tail=80
```

Para producción sustituye `preproduction` por `production` y `tableu-dev` por `tableu`.

| Síntoma | Qué revisar |
| --- | --- |
| Job esperando runner | Instancia registrada en TABLEU, Idle y etiqueta `kinasis-deploy`. El runner del repositorio Cleo no atiende TABLEU. |
| Falta MONGO_URI | Secret con ese nombre exacto en `tableu-dev` o `tableu`, dentro de Environment secrets. |
| MongoDB código 18 | Contraseña del clúster correcto y `authSource`. Con `kinasis_admin`, corresponde `admin`. |
| MongoDB código 13 | Permiso para leer/escribir `tableu_db`. |
| CrashLoopBackOff | Logs del backend: URI, clave JWT y contraseña inicial. El arranque falla de forma explícita si falta configuración. |
| PVC Pending | StorageClass `local-path`, provisioner y espacio en el nodo. Con WaitForFirstConsumer se vincula cuando se programa el pod. |
| uploads_unavailable / EACCES | Montaje del PVC y permisos de escritura del UID/GID 1000. |
| ImagePullBackOff | Ambos paquetes GHCR deben ser públicos; conexión de los nodos al registro. |
| 502 | Estado Ready del backend, frontend y túnel; destino Cloudflare al frontend en puerto 8080. |
| WebSocket no conecta | Ruta `/socket.io/`, WebSockets de Cloudflare y logs de Nginx. |

Si falla el rollout, el workflow imprime pods y eventos antes de terminar; consulta los logs con los comandos anteriores. No borres la base ni aumentes los tiempos de espera sin revisar el error.

Para volver a la revisión anterior de preproducción:

```sh
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev rollout undo deployment/tableu-backend
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev rollout undo deployment/tableu-frontend
```

Usa el contexto/namespace de producción para recuperar ese entorno. El rollback del Deployment no restaura MongoDB, archivos ni valores anteriores de Secrets. El ConfigMap de configuración ahora tiene un nombre estable: un rollback de Deployment tampoco restaura sus valores anteriores. Conserva las imágenes y después corrige o revierte el commit, despliega en `devel` y promueve para mantener Git y el registro de versiones alineados. Un rollback manual no actualiza `tableu-release`.

## Desarrollo local

Usa Node 24. Copia `backend/.env.example` a `backend/.env`, configura MongoDB local y genera `JWT_SECRET` y `DEFAULT_ADMIN_PASSWORD`. Luego instala dependencias con `npm ci` en `backend` y `frontend`. Ejecuta `npm run dev` en cada carpeta. Vite atiende `http://localhost:5173` y reenvía API, adjuntos y Socket.IO al backend `http://localhost:5001`.

`docker compose up --build -d` sigue disponible como alternativa local: frontend en `3030`, backend en `3031` y adjuntos en un volumen Docker. No es el mecanismo utilizado por Actions para K3s.

Las nuevas pruebas se ejecutan contra un MongoDB desechable local con `TEST_MONGO_URI=mongodb://127.0.0.1:PUERTO node backend/test_deployment.js`. Crean y eliminan una base de nombre aleatorio y no leen el `.env` para elegir su base. Los scripts antiguos `test_*.js` distintos de esta prueba tienen valores y credenciales de ejemplo; no los uses contra los entornos reales.

## Validación de esta adaptación

El 5 de diciembre de 2026 pasaron las 7 pruebas unitarias de frontend, las 3 de backend, la compilación del frontend y las pruebas de integración HTTP/WebSocket con MongoDB 8.3.7 temporal. Pasaron además 7 pruebas de promoción con Kubernetes simulado, la revisión de sintaxis de Actions y scripts, y la validación de los 20 recursos Kubernetes. La comparación con los manifiestos anteriores conservó servicios, selectores, almacenamiento, permisos y configuración; cambiaron la organización de archivos y los marcadores de imagen y versión.

Esta computadora no tiene Docker disponible: la construcción de imágenes y la prueba completa a través de Nginx se ejecutarán en Actions con MongoDB 8.0 temporal. Esta actualización no publica imágenes ni ejecuta despliegues reales. Los cambios locales deben confirmarse y subirse primero a `devel`, antes de promover el mismo contenido a `main`.

## Referencias

- [GitHub: paquetes públicos y autenticación automática en GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
- [Cloudflare Tunnel en Kubernetes](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/deployment-guides/kubernetes/).
- [K3s: almacenamiento persistente](https://docs.k3s.io/storage/).
- [Nginx: proxy para WebSocket](https://nginx.org/en/docs/http/websocket.html).
