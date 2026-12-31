#!/usr/bin/env bash
set -eEuo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$HERE/lib.sh"
# shellcheck source=image-kind.sh
. "$HERE/image-kind.sh"
# shellcheck source=plugin-engines.sh
. "$HERE/plugin-engines.sh"
trap on_error ERR

if [[ ${1:-} == --exit ]]; then
  shift
  select_image exit
else
  select_image base
fi

if [[ $KIND == exit && -z $RELEASED_TAG && -z $RELEASED_SHA ]]; then
  note "infra/release.env names no exit image: gateways use one built with build-exit-image.sh"
  exit 0
fi
command -v gh >/dev/null || fail tool-missing "gh (GitHub CLI) is not installed." "Install it: https://cli.github.com/"
[[ -n $RELEASED_TAG && -n $RELEASED_SHA ]] ||
  fail release-mismatch "infra/release.env names no $WHAT ($ENV_TAG, $ENV_SHA)." "Export one with export-image.sh, publish it with publish-image.sh, and merge release.env."

draft=$(gh release view "$RELEASED_TAG" --json isDraft --jq .isDraft 2>/dev/null) ||
  fail release-mismatch "There is no GitHub release $RELEASED_TAG." "Publish the image with infra/vm/publish-image.sh."
[[ $draft == false ]] || fail release-mismatch "The release $RELEASED_TAG is still a draft." "Run infra/vm/publish-image.sh again to finish it."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh release download "$RELEASED_TAG" --pattern manifest.txt --dir "$work" ||
  fail release-mismatch "The release $RELEASED_TAG has no manifest.txt." "Publish the image with infra/vm/publish-image.sh."
manifest=$work/manifest.txt
actual=$(sha256sum "$manifest" | cut -d' ' -f1)
[[ $actual == "$RELEASED_SHA" ]] ||
  fail release-mismatch "The manifest.txt of $RELEASED_TAG has sha256 $actual, release.env names $RELEASED_SHA." "Set release.env to the image that is published (export-image.sh writes both), or publish that image."
format=$(sed -n 's/^format //p' "$manifest")
[[ $format == 2 ]] || fail release-mismatch "The manifest.txt of $RELEASED_TAG has format ${format:-(none)}, this tree reads format 2." "Export the image again with export-image.sh and publish it."
build=$(sed -n 's/^dsh-build //p' "$manifest")
[[ $KIND == exit || $build == "$DSH_VERSION" ]] || fail release-mismatch "The image of $RELEASED_TAG was built with DSH ${build:-(none)}, release.env names $DSH_VERSION." "Build and publish an image with DSH $DSH_VERSION."
range=$(sed -n 's/^dsh-range //p' "$manifest")
engines=$(plugin_dsh_range)
[[ $range == "$engines" ]] || fail release-mismatch "The image of $RELEASED_TAG supports DSH ${range:-(none)}, packages/dsh-bots/package.json's engines.dsh is $engines." "Export the image again with export-image.sh and publish it."

gh release view "$RELEASED_TAG" --json assets --jq '.assets[] | "\(.name) \(.size)"' >"$work/assets"
missing=()
while read -r _ part size _; do
  grep -qxF "$part $size" "$work/assets" || missing+=("$part")
done < <(awk '$1 == "part"' "$manifest")
((${#missing[@]} == 0)) || fail release-mismatch "The release $RELEASED_TAG lacks these parts or has them with another size: ${missing[*]}." "Run infra/vm/publish-image.sh again to upload them."

note "$RELEASED_TAG: manifest $RELEASED_SHA, built with DSH $build, supports DSH $range, $(awk '$1 == "part"' "$manifest" | wc -l) parts"
