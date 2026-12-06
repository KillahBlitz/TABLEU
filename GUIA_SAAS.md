# TABLEU SaaS: preparación de los entornos

TABLEU ya está instalado. Esta preparación cambia de dónde obtiene su configuración, sin borrar la base, los archivos, los usuarios, los namespaces ni los túneles. Hazla **antes de subir esta versión a `devel`**. Los pods actuales seguirán utilizando sus variables hasta el siguiente despliegue.

## Qué va en cada objeto

| Objeto de Kubernetes | Contenido |
| --- | --- |
| ConfigMap `tableu-mongodb` | `MONGO_HOST`, `MONGO_PORT`, `MONGO_AUTH_SOURCE` y `MONGO_DIRECT_CONNECTION`. El nombre de la base de TABLEU va explícito en el Deployment. |
| Secret `tableu-mongodb-auth` | `MONGO_USERNAME` y `MONGO_PASSWORD`, en campos separados. |
| ConfigMap `tableu-payments` | `APP_ORIGIN`, `MP_ENVIRONMENT` y `MP_ENABLED`. |
| Secret `tableu-payments-auth` | `MP_ACCESS_TOKEN` y `MP_WEBHOOK_SECRET`. Necesario cuando los cobros están habilitados. |
| Secret `tableu-runtime` | `JWT_SECRET` y `DEFAULT_ADMIN_PASSWORD` existentes. |
| ConfigMap `tableu-mail` | Servidor, puerto, modo TLS y remitente SMTP. |
| Secret `tableu-mail-auth` | `SMTP_USER` y `SMTP_PASSWORD`. |

Un ConfigMap almacena configuración **no confidencial**: no protege contraseñas. Los Secrets son el recurso adecuado para credenciales, pero su codificación base64 **no es cifrado**. La confidencialidad depende también de los permisos de Kubernetes, los accesos a los nodos y el cifrado en reposo. [ConfigMaps](https://kubernetes.io/docs/concepts/configuration/configmap/) · [Secrets](https://kubernetes.io/docs/concepts/configuration/secret/).

La aplicación usará `mongodb.data-services.svc.cluster.local:27017` desde sus pods. Ese hostname es interno del clúster; no sustituye la dirección que usas desde tu Mac para conectarte a MongoDB. Cada clúster tiene su propio servicio y su propia base `tableu_db`. El nombre de la base se establece directamente en el backend de **cada `deployment.yaml`**:

```yaml
env:
  - name: MONGO_DB
    value: tableu_db
```

El backend construye la conexión a partir del usuario, contraseña, host y puerto; codifica automáticamente los caracteres especiales de las credenciales. `MONGO_AUTH_SOURCE=admin` selecciona dónde autenticar al usuario y `MONGO_DB` selecciona los datos de TABLEU. Esto permite reutilizar los ajustes de conexión para aplicaciones con otras bases sin que TABLEU use accidentalmente la de otro servicio. Introduce la contraseña original, sin codificarla como parte de una URL.

## 1. Crear primero los ConfigMaps

En **eye**, como `kinasis-eye`, puedes crear los dos ConfigMaps de preproducción con estos comandos. No contienen contraseñas:

```bash
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev create configmap tableu-mongodb \
  --from-literal=MONGO_HOST=mongodb.data-services.svc.cluster.local \
  --from-literal=MONGO_PORT=27017 \
  --from-literal=MONGO_AUTH_SOURCE=admin \
  --from-literal=MONGO_DIRECT_CONNECTION=true \
  --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl preproduction -n tableu-dev apply --server-side --field-manager=tableu-setup -f -

~/.local/bin/kinasis-kubectl preproduction -n tableu-dev create configmap tableu-payments \
  --from-literal=APP_ORIGIN=https://tableu-dev.kinasisdev.com \
  --from-literal=MP_ENVIRONMENT=sandbox \
  --from-literal=MP_ENABLED=false \
  --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl preproduction -n tableu-dev apply --server-side --field-manager=tableu-setup -f -
```

Para **producción**:

```bash
~/.local/bin/kinasis-kubectl production -n tableu create configmap tableu-mongodb \
  --from-literal=MONGO_HOST=mongodb.data-services.svc.cluster.local \
  --from-literal=MONGO_PORT=27017 \
  --from-literal=MONGO_AUTH_SOURCE=admin \
  --from-literal=MONGO_DIRECT_CONNECTION=true \
  --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl production -n tableu apply --server-side --field-manager=tableu-setup -f -

~/.local/bin/kinasis-kubectl production -n tableu create configmap tableu-payments \
  --from-literal=APP_ORIGIN=https://tableu.kinasisdev.com \
  --from-literal=MP_ENVIRONMENT=production \
  --from-literal=MP_ENABLED=false \
  --dry-run=client -o yaml \
  | ~/.local/bin/kinasis-kubectl production -n tableu apply --server-side --field-manager=tableu-setup -f -
```

`MP_ENABLED=false` mantiene deshabilitada la creación de cobros hasta configurar Mercado Pago. Estos comandos son para la primera preparación; repetir el segundo ConfigMap después de habilitar pagos volvería a deshabilitarlos. El script del siguiente paso conserva el estado actual y permite cambiarlo explícitamente.

`MONGO_AUTH_SOURCE=admin` corresponde a un usuario creado en la base `admin`. Si usas un usuario propio de TABLEU creado en otra base, cambia este valor por esa base. Para operar el SaaS, utiliza un usuario de MongoDB con permisos sobre `tableu_db`, sin necesidad de administrar otras aplicaciones. El script no crea ni cambia usuarios MongoDB.

## 2. Preparar los Secrets sin poner contraseñas en comandos

El archivo [scripts/setup-saas-secrets.sh](scripts/setup-saas-secrets.sh) captura los valores ocultándolos y los envía a Kubernetes por la entrada estándar. No los escribe en archivos ni los imprime. También crea o actualiza los ConfigMaps; el paso anterior permite dejarlos preparados de forma manual.

Copia ese archivo desde este repositorio a **`/home/kinasis-eye/apps/tableu-setup/actions-runner/setup-saas-secrets.sh`**. No hace falta registrar otro runner ni crear otro usuario. La copia puede hacerse por tu conexión SSH habitual; no esperes a que Actions lo descargue, porque este paso debe estar listo antes del primer despliegue SaaS.

Desde la Terminal de tu Mac, con el hostname SSH que ya utilizas:

```bash
scp "/Users/jmonroy/Documents/MyProjects/TABLEU/scripts/setup-saas-secrets.sh" \
  kinasis-eye@kinasis-eye:/home/kinasis-eye/apps/tableu-setup/actions-runner/setup-saas-secrets.sh

ssh -t kinasis-eye@kinasis-eye \
  'cd /home/kinasis-eye/apps/tableu-setup/actions-runner && bash setup-saas-secrets.sh preproduction && bash setup-saas-secrets.sh production'
```

`ssh -t` proporciona la terminal para capturar las credenciales. Si copiaste la primera versión del script y apareció «Se necesita una terminal interactiva» aun usando `-t`, copia de nuevo la versión corregida: ahora abre `/dev/tty` con canales separados de lectura y escritura.

Para avanzar paso a paso y preparar **solo MongoDB de `devel`**, usa esta ejecución en lugar de la ejecución completa de ambos entornos:

```bash
ssh -t kinasis-eye@kinasis-eye \
  'cd /home/kinasis-eye/apps/tableu-setup/actions-runner && bash setup-saas-secrets.sh preproduction --mongo-only'
```

Este modo pide únicamente usuario, contraseña, host y puerto. No modifica pagos, correo ni claves de sesión; conserva `authSource` y conexión directa existentes, o utiliza `admin` y `true` si todavía no existen. No reinicia pods. La configuración de pagos y el despliegue quedan para los siguientes pasos.

En eye:

```bash
cd /home/kinasis-eye/apps/tableu-setup/actions-runner
bash setup-saas-secrets.sh preproduction
bash setup-saas-secrets.sh production
```

El script:

1. Comprueba que el acceso corresponde al clúster seleccionado.
2. Pide usuario y contraseña en entradas ocultas; después pide host interno y puerto. Enter conserva los valores existentes y ofrece `mongodb.data-services.svc.cluster.local:27017` como destino inicial. Si encuentra una URI antigua, extrae y decodifica sus credenciales en memoria para poder conservarlas con Enter.
3. Guarda host, puerto, `authSource` y conexión directa en el ConfigMap, y usuario/contraseña en el Secret. No solicita una URI completa: el backend la construye al arrancar. `MONGO_DB` sigue definido en `deployment.yaml`. En modo `--mongo-only`, aplica únicamente esta configuración y termina aquí.
4. Conserva el `JWT_SECRET` y la contraseña inicial del Secret `tableu-runtime`. Solo genera una clave JWT en una instalación nueva. Cambiar la contraseña inicial no cambia la contraseña de una cuenta ya creada.
5. Permite configurar Mercado Pago ahora o dejarlo deshabilitado.
6. Permite configurar SMTP ahora o posponerlo.
7. Aplica la configuración sin reiniciar los pods.

Al finalizar, verifica únicamente los nombres, sin volcar los Secrets:

```bash
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev get configmap tableu-mongodb tableu-payments
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev get secret tableu-mongodb-auth tableu-runtime
~/.local/bin/kinasis-kubectl production -n tableu get configmap tableu-mongodb tableu-payments
~/.local/bin/kinasis-kubectl production -n tableu get secret tableu-mongodb-auth tableu-runtime
```

El antiguo `MONGO_URI` puede seguir en los Secrets durante la transición: esta versión ya no lo inyecta en el pod. Se inyectan únicamente las claves de usuario/contraseña MongoDB y las claves JWT y de inicialización mediante referencias explícitas. Si los campos separados están configurados, el backend les da prioridad sobre cualquier URI antigua.

## 3. Mercado Pago y correo

Usa credenciales de prueba en `preproduction` y credenciales de producción en `production`. El backend es el único que recibe el Access Token y la clave de Webhooks; nunca deben ponerse en una variable `VITE_*`, un ConfigMap, un archivo del frontend o el repositorio.

Crea y configura la aplicación de Mercado Pago de cada entorno desde **Tus integraciones → Webhooks**:

| Entorno | URL de notificaciones |
| --- | --- |
| Preproducción | `https://tableu-dev.kinasisdev.com/api/billing/webhook` |
| Producción | `https://tableu.kinasisdev.com/api/billing/webhook` |

Activa los eventos **Pagos (`payment`)**, **Suscripciones (`subscription_preapproval`)** y **Pagos de suscripciones (`subscription_authorized_payment`)**. Copia la clave secreta de firma de esa aplicación al ejecutar el script. La ruta debe aceptar notificaciones de Mercado Pago sin una pantalla de Cloudflare Access; se autentican mediante `x-signature` y `x-request-id`, y se verifica el recurso contra la API de Mercado Pago antes de reconocer el pago. Conserva la query `data.id` de la notificación, que participa en la verificación. Consulta [Webhooks de Mercado Pago](https://www.mercadopago.com.mx/developers/es/docs/subscriptions/additional-content/your-integrations/notifications/webhooks).

La aplicación genera el retorno del checkout como `APP_ORIGIN/espacios?subscription=...`; no debes dar acceso por el simple hecho de que alguien abra esa dirección. La confirmación proviene del backend y del proveedor. Se usa el checkout alojado de Mercado Pago, así que no necesitas una public key en el frontend ni capturar tarjetas en TABLEU.

En preproducción utiliza usuarios y pagos de prueba: se exige `live_mode=false`. En producción se exige `live_mode=true`. Solo habilita cobros después de comprobar el flujo de prueba y disponer de las credenciales correspondientes. Las actualizaciones de cobro y la conciliación se ejecutan en el backend con estado persistido; mantén su pod en ejecución para procesarlas.

Prueba en tu cuenta de Mercado Pago el calendario real de cobros, los cambios de importe, las pausas y las reanudaciones antes de abrir ventas. Las pruebas locales usan un proveedor simulado. Una caída prolongada del backend puede impedir cambiar el importe antes del siguiente cobro del proveedor. Los webhooks válidos fuerzan la verificación del pago; los pagos históricos sin cambios se vuelven a comprobar como máximo cada 24 horas, para recuperar también reembolsos cuya notificación se haya perdido.

Una suspensión o baja administrativa bloquea el acceso inmediatamente. Si Mercado Pago falla, Plataforma indica que el cambio de cobros sigue pendiente y el backend lo reintenta; revisa esas operaciones pendientes. Cancelar la renovación conserva datos y acceso hasta terminar el periodo pagado. La renovación autónoma del mismo espacio después de cancelar todavía no está disponible: requiere contactar a la administración, que puede gestionar una cortesía o convertir el espacio en gratuito.

La recuperación de contraseñas necesita un servicio SMTP y un remitente verificado. El script solicita `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_USER` y `SMTP_PASSWORD`. Para el puerto 465, normalmente `SMTP_SECURE=true`; para 587 con STARTTLS, `false`. Sin SMTP configurado no se entregarán correos de recuperación: la API conserva una respuesta genérica para evitar revelar qué correos tienen cuenta.

Para configurar o cambiar credenciales posteriormente, vuelve a ejecutar el script en el entorno correspondiente. Las variables de entorno se actualizan en pods nuevos. Puedes esperar al siguiente despliegue o reiniciar únicamente el backend de ese entorno:

```bash
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev rollout restart deployment/tableu-backend
~/.local/bin/kinasis-kubectl preproduction -n tableu-dev rollout status deployment/tableu-backend --timeout=600s
```

Para producción sustituye `preproduction` por `production` y `tableu-dev` por `tableu`. Este reinicio tiene una interrupción breve porque el backend utiliza una réplica y estrategia `Recreate`.

## 4. GitHub Actions y publicación

Los Environments `tableu-dev` y `tableu` siguen existiendo. El workflow ya no recibe `MONGO_URI`, `JWT_SECRET` ni `DEFAULT_ADMIN_PASSWORD` desde GitHub; no recibe tampoco tokens de Mercado Pago ni credenciales SMTP. Conserva los Secrets anteriores de GitHub durante la transición y elimínalos cuando ambos entornos ya funcionen con esta versión.

Actions comprueba que existan los ConfigMaps y las claves necesarias de los Secrets, sin imprimir los valores de las credenciales ni guardarlos en archivos. Los Secrets no se crean ni se sobrescriben durante el despliegue. Con `MP_ENABLED=true`, exige además las dos claves de `tableu-payments-auth`.

El orden sigue siendo:

1. Preparar configuración en ambos clústeres.
2. Confirmar y subir la versión a `devel`; pruebas → imágenes → despliegue de preproducción.
3. Verificar el SaaS en preproducción y después promover el mismo contenido a `main`.
4. `main` reutiliza las imágenes del último despliegue correcto de `devel`.

Se mantienen solo `k8s/devel/deployment.yaml` y `k8s/prod/deployment.yaml`. Los ConfigMaps con ajustes del entorno y todos los Secrets se administran desde eye y se referencian desde esos manifiestos. El dominio y Cloudflare se verifican por separado del despliegue.

## 5. Comprobar cifrado en reposo

Ejecuta **en el nodo servidor de cada clúster K3s**, no en el runner de eye:

```sh
sudo k3s secrets-encrypt status
```

Comprueba que el cifrado esté habilitado. Si no lo está, habilitarlo requiere preparar la configuración de los servidores y aplicar el procedimiento de K3s; es un cambio de infraestructura compartida que debe coordinarse también con Cleo. Este script no reinicia K3s ni cambia su cifrado. Sigue la [guía oficial de cifrado de Secrets de K3s](https://docs.k3s.io/security/secrets-encryption) y el [comando de administración](https://docs.k3s.io/cli/secrets-encrypt), usando el procedimiento correspondiente a tu versión y topología. Conserva respaldos protegidos y limita quién puede leer Secrets o crear pods en estos namespaces.
