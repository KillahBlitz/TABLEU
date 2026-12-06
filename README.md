# TABLEU

Un espacio para organizar el trabajo de equipos pequeños: Kanban, backlog, sprints, mapas colaborativos, archivos, métricas y seguimiento del equipo. La portada pública presenta TABLEU y sus planes; la aplicación conserva su estilo oscuro con acentos cian.

## Recorrido del servicio

- `/`: presentación, funciones, ejemplos de uso y precios.
- `/adquirir`: crear cuenta Owner → nombrar espacio → elegir plan y cupón → continuar al checkout alojado de Mercado Pago.
- `/login`: iniciar sesión o registrarse como Miembro con una invitación válida.
- `/recuperar` y `/restablecer`: solicitar correo y cambiar la contraseña con un enlace de un solo uso.
- `/espacios`: suscripciones y administración de los espacios propios; invitaciones y permisos de sus integrantes.
- `/plataforma`: administración exclusiva de superAdmin, cupones, espacios gratuitos, suscripciones, bajas, cortesías e historial de acciones. Solo muestra información administrativa de los espacios de clientes.

Una compra queda pendiente hasta verificar el pago aprobado con Mercado Pago. Volver del checkout o autorizar una suscripción no activa por sí solo el espacio. Sin credenciales de pago configuradas, la contratación aparece deshabilitada; no se simulan cobros exitosos.

## Planes y cupones

El precio es por espacio, en pesos mexicanos. Los miembros invitados no generan cargos adicionales.

| Plan | Precio |
| --- | --- |
| Mensual, primer cobro | $150 MXN |
| Mensual, segundo cobro | $130 MXN |
| Mensual, tercer cobro | $110 MXN |
| Mensual, cuarto cobro y siguientes | $100 MXN |
| Anual | $1,200 MXN por 12 meses, con renovación anual |

Los importes se calculan en el servidor, en centavos. La secuencia mensual depende de los ciclos pagados de cada suscripción. Cancelar la renovación conserva los datos y el acceso durante el periodo ya pagado. Esta versión todavía no permite contratar otra suscripción para ese mismo espacio cancelado: para recuperar su acceso posteriormente hay que contactar a la administración. Comprar otro espacio crea uno nuevo.

superAdmin puede crear códigos de descuento de seis letras/números, definir porcentaje o importe fijo, límite de usos, fechas de vigencia y duración del descuento, activarlos, desactivarlos y retirarlos. Los descuentos contratados se conservan como copia en la suscripción. El checkout reserva un uso y solo lo consume al confirmar el primer pago; una compra abandonada se cancela antes de liberar su reserva. Las cortesías gratuitas se administran desde Plataforma.

## Áreas de trabajo y permisos

| Rol | Alcance |
| --- | --- |
| **Super Admin** | Administra cuentas, cupones, suscripciones, bajas y cortesías. Crea espacios gratuitos. El contenido de los clientes requiere una invitación y respeta el rol asignado en ese espacio. |
| **Owner** | Adquiere varios espacios, administra los suyos, invita personas y asigna o retira el rol Admin dentro de cada espacio. |
| **Admin** | Gestiona el tablero, historias, sprints, mapas, equipo, métricas y asistencia de los espacios donde fue designado. |
| **Miembro** | Trabaja en los espacios a los que fue invitado, con los permisos básicos existentes. No paga por su cuenta. |

Owner y superAdmin son roles de cuenta. Admin es un permiso por espacio: administrar un equipo no concede permisos sobre otro. Un Owner o superAdmin invitado a un espacio ajeno tiene allí los permisos que le asignaron y su Owner puede retirarle el acceso. Convertirse en Owner para comprar no eleva sus permisos en los espacios de otras personas.

Mis espacios y el selector solo incluyen espacios propios o con membresía explícita. Ser superAdmin o haber creado un espacio para otra persona no concede acceso a sus tareas, archivos, mapas, métricas ni equipo. Para crear un espacio gratuito propio, superAdmin usa «Crear espacio gratuito» y deja vacío el correo del Owner; si indica otra cuenta, el espacio pertenece a esa persona y no se añade al creador como miembro. Las cancelaciones y eliminaciones administrativas se realizan desde Plataforma con un motivo registrado, sin abrir el contenido del cliente.

La única cuenta predeterminada es `jacobo.monroy@tableu.io`, con rol `superAdmin`. `DEFAULT_ADMIN_PASSWORD` solo establece su contraseña inicial; una cuenta existente conserva la contraseña guardada.

La migración SaaS conserva los espacios actuales como gratuitos y activos. Los antiguos administradores mantienen esa capacidad dentro de sus espacios asignados; las cuentas `developer` pasan a `member`. La migración anterior de áreas continúa siendo reanudable y conserva historias, mapas y adjuntos existentes. Las sesiones de la versión anterior se cierran al cambiar al nuevo mecanismo de autenticación.

La API de datos requiere `X-Workspace-Id`. El servidor obtiene los permisos actuales desde MongoDB y valida la pertenencia de historias, sprints, épicas y adjuntos. Las funciones laborales y horas requeridas se guardan por espacio para evitar que una administración cambie datos de otro equipo. Los sockets también verifican sesión, espacio y permisos; se desconectan al suspender, retirar acceso o vencer la sesión.

## Sesiones y recuperación

El navegador utiliza cookies HttpOnly, Secure en producción y SameSite=Lax. El JWT de acceso dura 15 minutos y valida firma HS256, emisor, audiencia, usuario y sesión vigente. La renovación usa un secreto aleatorio rotatorio guardado como hash en MongoDB, con duración máxima de 30 días. El JWT no contiene permisos autoritativos ni se guarda en localStorage.

Cerrar sesión revoca la sesión en el servidor. Cambiar contraseña revoca todas las sesiones. Los intentos de acceso, registro e invitación tienen límites compartidos en MongoDB. Las escrituras validan el origen configurado; el webhook de Mercado Pago verifica su firma independiente. Detrás del túnel y las políticas de red suministradas, el límite identifica al visitante por la IP validada de Cloudflare. Los adjuntos HTML, SVG y otros documentos se entregan como descargas con restricciones de ejecución; solo las imágenes de mapa de bits se muestran directamente.

Recuperar contraseña requiere SMTP. El enlace vence a los 20 minutos, se usa una sola vez y su token se guarda como hash. El token viaja en el fragmento del enlace y no en la URL enviada a Nginx. La respuesta de recuperación es genérica. Si SMTP no está configurado, la interfaz está disponible pero no se envían correos.

## Preparar Kubernetes antes del primer despliegue SaaS

Consulta [GUIA_SAAS.md](GUIA_SAAS.md). En eye se conserva la ruta `~/apps/tableu-setup/actions-runner`, el mismo usuario y los accesos locales a ambos clústeres.

Copia `scripts/setup-saas-secrets.sh` a esa carpeta y ejecútalo una vez para cada entorno:

```bash
cd ~/apps/tableu-setup/actions-runner
bash setup-saas-secrets.sh preproduction
bash setup-saas-secrets.sh production
```

El preparador solicita usuario, contraseña, host y puerto de MongoDB. Guarda `MONGO_USERNAME` y `MONGO_PASSWORD` en el Secret `tableu-mongodb-auth`, y los ajustes de conexión en el ConfigMap `tableu-mongodb`. El host predeterminado es `mongodb.data-services.svc.cluster.local` y el puerto `27017`. El backend construye la URI y codifica los caracteres especiales de las credenciales. `MONGO_DB=tableu_db` se declara directamente en `env` del backend de cada Deployment, independientemente de `authSource`.

Para preparar solamente MongoDB de preproducción, ejecuta `bash setup-saas-secrets.sh preproduction --mongo-only`: no configura pagos, correo ni claves de sesión. Si ya hay una URI antigua en Kubernetes, el script recupera sus credenciales en memoria y permite conservarlas con Enter.

Los ConfigMaps contienen ajustes públicos y los Secrets contienen MongoDB, JWT, Mercado Pago y SMTP. Actions verifica que existan y despliega; ya no recibe estas credenciales desde GitHub ni las sobrescribe. El script conserva las claves actuales y no reinicia los pods. Los pagos permanecen deshabilitados hasta configurar y activar `MP_ENABLED`.

## Despliegue con GitHub Actions

```text
k8s/
├── devel/deployment.yaml
└── prod/deployment.yaml
```

- `devel`: pruebas de frontend y backend en paralelo → construcción y prueba de las dos imágenes → despliegue a `tableu-dev`.
- `main`: solo despliegue a `tableu`, reutilizando las imágenes del último despliegue correcto de `devel`.
- Abrir un pull request no crea otra ejecución. Un push o merge sí activa el flujo de su rama. También hay ejecución manual.

Antes de promover, `main` debe contener exactamente los archivos probados en `devel`. La [guía de despliegue](GUIA_DESPLIEGUE.md) explica la promoción. Actions espera los pods de la aplicación; el dominio y Cloudflare se revisan aparte. MongoDB y el PVC de adjuntos se conservan.

## Desarrollo y pruebas

Usa Node 24. Copia `backend/.env.example` a `backend/.env`, configura MongoDB **local** y genera valores propios para `JWT_SECRET` y `DEFAULT_ADMIN_PASSWORD`. `APP_ORIGIN=http://localhost:5173` corresponde al frontend local. Mercado Pago y SMTP pueden permanecer deshabilitados.

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm run dev --prefix backend
# En otra terminal:
npm run dev --prefix frontend
```

```sh
npm run test:unit --prefix frontend
npm run test:unit --prefix backend
npm run build --prefix frontend
python3 -B -m unittest discover -s tests/deploy -p 'test_*.py'
# Solo contra una instancia MongoDB local desechable, sin nombre de base:
TEST_MONGO_URI=mongodb://127.0.0.1:27017 npm run test:integration --prefix backend
```

Las pruebas de integración crean y eliminan bases y archivos temporales. Cubren migración, cookies y JWT, invitaciones, aislamiento, cambios de permisos, recuperación, adjuntos, sockets y suscripciones. La facturación usa un proveedor simulado para comprobar importes, duplicados, cupones concurrentes, fallos, reintentos, cancelaciones y cortesías. Los antiguos scripts de prueba distintos de `test_deployment.js`, `test_workspaces.js`, `test_saas.js` y `test_billing.js` no forman parte de esta suite; no los ejecutes contra entornos reales.

Antes de habilitar compras en producción, completa una compra y renovación en el entorno de pruebas de tu cuenta Mercado Pago, verifica sus notificaciones, cambios de importe, pausas, reanudaciones y cancelación. La integración local no sustituye esa comprobación con el proveedor. El backend debe permanecer disponible para actualizar el siguiente importe antes del próximo cobro; una caída prolongada puede impedir esa actualización. Configura SMTP para ofrecer recuperación de contraseña operativa.
