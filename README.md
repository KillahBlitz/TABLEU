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

## Despliegue con GitHub Actions

- `devel` → Environment/namespace `tableu-dev` → `https://tableu-dev.kinasisdev.com`.
- `main` → Environment/namespace `tableu` → `https://tableu.kinasisdev.com`.
- Manifiestos independientes en `k8s/devel` y `k8s/prod`.
- Runner de TABLEU en `~/apps/tableu-setup/actions-runner`, como `kinasis-eye`, con accesos locales a K3s.
- Tres secrets por entorno: `MONGO_URI`, `JWT_SECRET` y `DEFAULT_ADMIN_PASSWORD`.
- Frontend y backend en imágenes GHCR públicas; adjuntos en un PVC por entorno y MongoDB en la infraestructura existente.

El workflow valida con MongoDB temporal y prueba los contenedores antes de desplegar. La guía explica cómo registrar el runner, preparar los túneles, inicializar ambos entornos vacíos y publicar devel antes de main.
