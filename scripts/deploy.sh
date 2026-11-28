#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${DEPLOY_HOST:?Set DEPLOY_HOST to the SSH hostname or address}"
: "${DEPLOY_USER:?Set DEPLOY_USER to the SSH account}"
: "${DEPLOY_SSH_KNOWN_HOSTS:?Set DEPLOY_SSH_KNOWN_HOSTS to the verified host key entry}"
: "${DEPLOY_APP_PASSWORD:?Set DEPLOY_APP_PASSWORD for the timekeeping login}"

ssh_port=${DEPLOY_SSH_PORT:-22}
http_port=${DEPLOY_HTTP_PORT:-48902}
http_bind=${DEPLOY_HTTP_BIND:-0.0.0.0}
valid_port() {
  [[ $1 =~ ^[0-9]{1,5}$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 ))
}
if ! valid_port "$ssh_port" || ! valid_port "$http_port"; then
  printf 'SSH and HTTP ports must be between 1 and 65535.\n' >&2
  exit 1
fi
ssh_port=$((10#$ssh_port))
http_port=$((10#$http_port))
if [[ ! $DEPLOY_USER =~ ^[[:alnum:]_][[:alnum:]_.-]*$ || ! $DEPLOY_HOST =~ ^[[:alnum:]:][[:alnum:].:-]*$ ]]; then
  printf 'Use a plain SSH account and hostname or IP address.\n' >&2
  exit 1
fi
if [[ $http_bind != 0.0.0.0 && $http_bind != 127.0.0.1 ]]; then
  printf 'DEPLOY_HTTP_BIND must be 0.0.0.0 or 127.0.0.1.\n' >&2
  exit 1
fi

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify HEAD)
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
printf '%s\n' "$DEPLOY_SSH_KNOWN_HOSTS" > "$stage/known_hosts"
git -C "$repo" archive --format=tar.gz "$commit" > "$stage/source.tar.gz"
python3 -c 'import json, os; print(json.dumps({"access_password": os.environ["DEPLOY_APP_PASSWORD"]}))' > "$stage/app-config.json"

transport=(ssh -F /dev/null -T -p "$ssh_port" -o "UserKnownHostsFile=$stage/known_hosts"
  -o GlobalKnownHostsFile=/dev/null -o StrictHostKeyChecking=yes -o UpdateHostKeys=no
  -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
if [[ -n ${DEPLOY_SSH_PASSWORD:-} ]]; then
  cat > "$stage/askpass" <<'ASKPASS'
#!/bin/sh
printf '%s\n' "$DEPLOY_SSH_PASSWORD"
ASKPASS
  chmod 700 "$stage/askpass"
  export SSH_ASKPASS="$stage/askpass" SSH_ASKPASS_REQUIRE=force
  transport+=(-o BatchMode=no -o PreferredAuthentications=password,keyboard-interactive
    -o NumberOfPasswordPrompts=1)
else
  transport+=(-o BatchMode=yes)
fi

remote_script=$(git -C "$repo" show "$commit:scripts/deploy-server.sh" | base64 | tr -d '\r\n')
remote_command="bash -c \"\$(printf %s '$remote_script' | base64 -d)\" -- $commit $http_port $http_bind"
printf 'Deploying commit %s to the test server.\n' "$commit"
tar -C "$stage" -czf - source.tar.gz app-config.json |
  "${transport[@]}" -- "$DEPLOY_USER@$DEPLOY_HOST" "$remote_command"
