#!/bin/bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
export NODE_EXTRA_CA_CERTS="${NODE_EXTRA_CA_CERTS:-/tmp/caddy-root.crt}"

cd "$here"
node 01-register.mjs
node 02-accounts.mjs
node 03-org.mjs
node 04-items.mjs
node 04b-legacy-items.mjs
node 05-capture.mjs
