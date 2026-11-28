#!/usr/bin/env bash
set -euo pipefail
umask 077

commit=$1
http_port=$2
http_bind=$3
root="$HOME/timekeeping-deploy"
shared="$root/shared"
project=timekeeping-test

if [[ ! $commit =~ ^[0-9a-f]{40}$ || ! $http_port =~ ^[0-9]{1,5}$ ]] ||
  (( 10#$http_port < 1 || 10#$http_port > 65535 )) ||
  [[ $http_bind != 0.0.0.0 && $http_bind != 127.0.0.1 ]]; then
  printf 'Invalid deployment parameters.\n' >&2
  exit 1
fi
for dependency in docker curl openssl flock; do
  command -v "$dependency" >/dev/null || { printf 'Missing command: %s\n' "$dependency" >&2; exit 1; }
done
docker compose version >/dev/null
docker info --format '{{.ServerVersion}}' >/dev/null

mkdir -p "$root/releases" "$shared"
exec 9>"$root/deploy.lock"
flock 9

stage=$(mktemp -d "$root/.incoming.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
tar -xzf - -C "$stage" -- source.tar.gz app-config.json
release="$root/releases/$commit"
if [[ ! -d $release ]]; then
  mkdir "$stage/release"
  tar -xzf "$stage/source.tar.gz" -C "$stage/release"
  chmod a+r "$stage/release/mysql/init.sql"
  mv -- "$stage/release" "$release"
fi

if [[ ! -f "$shared/.env" ]]; then
  volume_is_present=$(docker volume ls --filter "name=^${project}_mysql-data$" --format '{{.Name}}')
  if [[ -n $volume_is_present ]]; then
    printf 'Restore shared/.env for the existing MySQL volume first.\n' >&2
    exit 1
  fi
  {
    printf 'MYSQL_PASSWORD=%s\n' "$(openssl rand -hex 24)"
    printf 'MYSQL_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 24)"
  } > "$stage/database.env"
  mv -- "$stage/database.env" "$shared/.env"
fi
if [[ ! -f "$shared/config.json" ]]; then
  install -m 0644 "$stage/app-config.json" "$stage/access.json"
  mv -- "$stage/access.json" "$shared/config.json"
fi

cat > "$stage/compose.deploy.yaml" <<'YAML'
services:
  api:
    image: ${TIMEKEEPING_API_IMAGE}
YAML
if [[ -r /etc/ssl/certs/ca-certificates.crt ]]; then
  cat >> "$stage/compose.deploy.yaml" <<'YAML'
    build:
      secrets:
        - build_ca
secrets:
  build_ca:
    file: /etc/ssl/certs/ca-certificates.crt
YAML
fi

compose_at() {
  local revision=$1 port=$2 bind=$3
  shift 3
  TIMEKEEPING_API_IMAGE="timekeeping-test-api:$revision" HTTP_PORT="$port" HTTP_BIND="$bind" \
    ACCESS_CONFIG_FILE="$shared/config.json" \
    docker compose --project-name "$project" --env-file "$shared/.env" \
    --file "$root/releases/$revision/compose.yaml" --file "$stage/compose.deploy.yaml" "$@"
}

verify_service() {
  local url="http://127.0.0.1:$1"
  curl --noproxy '*' -fsS --max-time 5 --retry 10 --retry-delay 1 --retry-connrefused "$url/healthz" >/dev/null &&
    curl --noproxy '*' -fsS --max-time 5 "$url/" | grep -F '<title>赛事计时台</title>' >/dev/null
}

compose_at "$commit" "$http_port" "$http_bind" config --quiet
compose_at "$commit" "$http_port" "$http_bind" build api
if ! compose_at "$commit" "$http_port" "$http_bind" up --detach --no-build --wait --wait-timeout 120 ||
  ! verify_service "$http_port"; then
  printf 'Deployment failed for commit %s.\n' "$commit" >&2
  if [[ -f "$shared/current" ]] && read -r previous previous_port previous_bind < "$shared/current"; then
    printf 'Restoring the previous release.\n' >&2
    if ! compose_at "$previous" "$previous_port" "$previous_bind" up --detach --no-build --wait --wait-timeout 120 ||
      ! verify_service "$previous_port"; then
      printf 'The previous release could not be restored automatically.\n' >&2
    fi
  fi
  exit 1
fi
printf '%s %s %s\n' "$commit" "$http_port" "$http_bind" > "$stage/current"
mv -- "$stage/current" "$shared/current"
printf 'Deployment verified for commit %s on HTTP port %s.\n' "$commit" "$http_port"
