#!/bin/bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "run as root" >&2
  exit 1
fi

here="$(cd "$(dirname "$0")" && pwd)"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose unzip jq curl ca-certificates

node_version="v24.23.0"
if ! command -v node >/dev/null; then
  curl -sLO "https://nodejs.org/dist/${node_version}/node-${node_version}-linux-x64.tar.xz"
  mkdir -p /usr/local/lib/nodejs
  tar -xJf "node-${node_version}-linux-x64.tar.xz" -C /usr/local/lib/nodejs
  ln -sfn "/usr/local/lib/nodejs/node-${node_version}-linux-x64/bin/node" /usr/local/bin/node
  ln -sfn "/usr/local/lib/nodejs/node-${node_version}-linux-x64/bin/npm" /usr/local/bin/npm
  ln -sfn "/usr/local/lib/nodejs/node-${node_version}-linux-x64/bin/bw" /usr/local/bin/bw
fi

npm install -g @bitwarden/cli@2026.11.1

mkdir -p /srv/vaultwarden
cp "${here}/vm/Caddyfile" /srv/vaultwarden/Caddyfile
cp "${here}/vm/docker-compose.yml" /srv/vaultwarden/docker-compose.yml

grep -q vault.lab.local /etc/hosts || echo "10.231.0.96 vault.lab.local" >> /etc/hosts

cd /srv/vaultwarden
docker compose up -d

sleep 10
docker cp vaultwarden-caddy-1:/data/caddy/pki/authorities/local/root.crt /tmp/vaultwarden-ca.pem
install -m 644 /tmp/vaultwarden-ca.pem "${here}/../vaultwarden-ca.pem"
