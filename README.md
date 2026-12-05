# TABLEU - Enterprise Agile Kanban & KPI Platform

Sistema integral de gestión ágil visual con Tablero Kanban (4 columnas), Backlog, Épicas, Sprints, métricas de rendimiento (KPIs) por horas y dificultad, gobernado por un sistema estricto de roles (RBAC).

---

## Servicios Activos

- **Frontend (React + Vite + TSParticles):** [http://localhost:5173](http://localhost:5173)
- **Backend (Node.js + Express + MongoDB):** [http://localhost:5001](http://localhost:5001)
- **Health Check API:** [http://localhost:5001/api/health](http://localhost:5001/api/health)

---

## Inicio Rápido

Usa Node 24 y configura `backend/.env` a partir de `backend/.env.example` con tu MongoDB local y claves propias.

1. **Backend:**
   ```bash
   cd backend
   npm ci
   npm run dev
   ```
2. **Frontend:**
   ```bash
   cd frontend
   npm ci
   npm run dev
   ```
3. **Pruebas de despliegue con MongoDB temporal local:**
   ```bash
   TEST_MONGO_URI=mongodb://127.0.0.1:27017 node backend/test_deployment.js
   ```

Consulta la [guía de despliegue en K3s](GUIA_DESPLIEGUE.md).

## Áreas de trabajo y permisos

- La única cuenta predeterminada es `jacobo.monroy@tableu.io`, con rol `superAdmin`. Su contraseña inicial sigue viniendo de `DEFAULT_ADMIN_PASSWORD`; una cuenta existente conserva su contraseña.
- `superAdmin` ve todas las áreas. Desde **Administrar áreas** puede crearlas, renombrarlas, eliminarlas y asignar administradores y desarrolladores. Desde **Usuarios y roles** puede cambiar el rol de las cuentas registradas.
- `admin` conserva la gestión de historias, épicas, sprints, mapas, métricas y equipo dentro de sus áreas asignadas. No puede crear áreas ni cambiar sus integrantes ni convertirse en `superAdmin`.
- `developer` accede únicamente a las áreas asignadas y conserva sus permisos de trabajo sobre historias. Las cuentas nuevas se registran como desarrolladores sin áreas hasta que `superAdmin` les dé acceso.
- El selector **Área de trabajo** cambia todos los módulos y recuerda la selección por usuario. Los adjuntos y la colaboración en tiempo real también se restringen al área.

Al iniciar por primera vez esta versión, una migración crea **Principal**, mueve allí los datos existentes y mantiene el acceso del equipo existente. Elimina las cuentas predeterminadas de Christopher y Lizbeth, transfiere sus referencias en tareas a Jacobo y elimina sus registros personales de asistencia. La migración es reanudable y no se repite después de completarse. Eliminar un área borra su contenido y sus archivos tras la confirmación en pantalla.

La API de datos requiere el encabezado `X-Workspace-Id`, además del token de sesión. Las pruebas de `backend/test_deployment.js` comprueban migración, aislamiento entre áreas, los tres roles, adjuntos, WebSocket y revocación de accesos usando una base y una carpeta de archivos temporales.

## Despliegue con GitHub Actions

- `devel` → Environment/namespace `tableu-dev` → `https://tableu-dev.kinasisdev.com`.
- `main` → Environment/namespace `tableu` → `https://tableu.kinasisdev.com`.
- Un único manifiesto por entorno: `k8s/devel/deployment.yaml` y `k8s/prod/deployment.yaml`.
- Runner de TABLEU en `~/apps/tableu-setup/actions-runner`, como `kinasis-eye`, con accesos locales a K3s.
- Tres secrets por entorno: `MONGO_URI`, `JWT_SECRET` y `DEFAULT_ADMIN_PASSWORD`.
- Frontend y backend en imágenes GHCR públicas; adjuntos en un PVC por entorno y MongoDB en la infraestructura existente.

En `devel`, las pruebas unitarias de frontend y backend corren en paralelo; también se comprueban integración con MongoDB temporal y compilación. Después se construyen y prueban las dos imágenes y se ejecuta **Deploy K8s to devel**. En `main` solo se ejecuta **Deploy K8s to prod**, reutilizando los mismos digests del último despliegue correcto de `devel`, sin repetir pruebas ni construir imágenes. Los pull requests solo ejecutan pruebas.

Antes de promover por primera vez, completa un despliegue de `devel` con este nuevo workflow: crea el registro `tableu-release` que necesita producción. `main` debe tener el mismo contenido completo del repositorio que esa versión de `devel`. La [guía](GUIA_DESPLIEGUE.md#6-publicar-producción) explica cómo promover y qué hacer si las ramas divergen. Se conservan los runners, secretos, túneles y datos actuales.

Actions termina cuando los pods de la aplicación están listos en Kubernetes. El dominio y Cloudflare se comprueban por separado; no se hacen peticiones al dominio público durante el despliegue.

Pruebas unitarias: `npm run test:unit --prefix frontend` y `npm run test:unit --prefix backend`. Las pruebas de promoción se ejecutan con `python3 -B -m unittest discover -s tests/deploy -p "test_*.py"`; simulan Kubernetes sin acceder a los clústeres.
