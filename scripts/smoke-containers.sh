#!/usr/bin/env bash
set -euo pipefail
set +x

cleanup() {
  result=$?
  if [[ "$result" -ne 0 ]]; then
    docker logs --tail 80 tableu-backend-smoke || true
    docker logs --tail 80 tableu-frontend-smoke || true
  fi
  docker rm -fv tableu-frontend-smoke tableu-backend-smoke tableu-mongo-smoke >/dev/null 2>&1 || true
  docker volume rm tableu-smoke-uploads >/dev/null 2>&1 || true
  docker network rm tableu-smoke >/dev/null 2>&1 || true
  exit "$result"
}
trap cleanup EXIT

docker network create tableu-smoke >/dev/null
docker volume create tableu-smoke-uploads >/dev/null
docker run -d --name tableu-mongo-smoke --network tableu-smoke mongo:8.0 >/dev/null
mongo_ready=false
for attempt in {1..30}; do
  if docker exec tableu-mongo-smoke mongosh --quiet --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; then
    mongo_ready=true
    break
  fi
  sleep 1
done
if [[ "$mongo_ready" != true ]]; then
  echo 'El MongoDB temporal de la prueba no inició.' >&2
  exit 1
fi
docker run -d --name tableu-backend-smoke --network tableu-smoke --network-alias tableu-backend \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --mount type=volume,source=tableu-smoke-uploads,target=/app/uploads \
  --env MONGO_URI=mongodb://tableu-mongo-smoke:27017/ \
  --env APP_ORIGIN=https://tableu-smoke.example --env MP_ENABLED=false \
  --env MONGO_DB=tableu_ci --env JWT_SECRET="$(openssl rand -hex 32)" \
  --env DEFAULT_ADMIN_PASSWORD="$(openssl rand -hex 24)" "$BACKEND_IMAGE" >/dev/null
docker run -d --name tableu-frontend-smoke --network tableu-smoke \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:18080:8080 "$FRONTEND_IMAGE" >/dev/null

curl --fail --silent --show-error --retry 30 --retry-all-errors --retry-delay 1 \
  --retry-max-time 90 --connect-timeout 2 --max-time 8 \
  http://127.0.0.1:18080/api/health/ready

# Run through Nginx, using only this disposable backend's generated credentials.
docker exec -i tableu-backend-smoke node --input-type=module < scripts/check-proxy.mjs
