# shellcheck shell=bash

PLUGIN_MANIFEST=$(dirname "${BASH_SOURCE[0]}")/../../packages/dsh-bots/package.json

plugin_dsh_range() {
  command -v node >/dev/null || fail tool-missing "node is not installed." "Run it in the dev shell of this repository (nix develop) or install Node."
  node -p 'require(process.argv[1]).engines.dsh' "$(realpath "$PLUGIN_MANIFEST")"
}
