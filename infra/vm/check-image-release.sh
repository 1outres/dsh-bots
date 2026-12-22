#!/usr/bin/env bash
set -eEuo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$HERE/lib.sh"
# shellcheck source=plugin-engines.sh
. "$HERE/plugin-engines.sh"
trap on_error ERR

command -v gh >/dev/null || fail tool-missing "gh (GitHub CLI) is not installed." "Install it: https://cli.github.com/"
[[ -n $IMAGE_TAG && -n $IMAGE_MANIFEST_SHA256 ]] ||
  fail release-mismatch "infra/release.env names no base image (IMAGE_TAG, IMAGE_MANIFEST_SHA256)." "Export one with export-image.sh, publish it with publish-image.sh, and merge release.env."

draft=$(gh release view "$IMAGE_TAG" --json isDraft --jq .isDraft 2>/dev/null) ||
  fail release-mismatch "There is no GitHub release $IMAGE_TAG." "Publish the image with infra/vm/publish-image.sh."
[[ $draft == false ]] || fail release-mismatch "The release $IMAGE_TAG is still a draft." "Run infra/vm/publish-image.sh again to finish it."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gh release download "$IMAGE_TAG" --pattern manifest.txt --dir "$work" ||
  fail release-mismatch "The release $IMAGE_TAG has no manifest.txt." "Publish the image with infra/vm/publish-image.sh."
manifest=$work/manifest.txt
actual=$(sha256sum "$manifest" | cut -d' ' -f1)
[[ $actual == "$IMAGE_MANIFEST_SHA256" ]] ||
  fail release-mismatch "The manifest.txt of $IMAGE_TAG has sha256 $actual, release.env names $IMAGE_MANIFEST_SHA256." "Set release.env to the image that is published (export-image.sh writes both), or publish that image."
format=$(sed -n 's/^format //p' "$manifest")
[[ $format == 2 ]] || fail release-mismatch "The manifest.txt of $IMAGE_TAG has format ${format:-(none)}, this tree reads format 2." "Export the image again with export-image.sh and publish it."
build=$(sed -n 's/^dsh-build //p' "$manifest")
[[ $build == "$DSH_VERSION" ]] || fail release-mismatch "The image of $IMAGE_TAG was built with DSH ${build:-(none)}, release.env names $DSH_VERSION." "Build and publish an image with DSH $DSH_VERSION."
range=$(sed -n 's/^dsh-range //p' "$manifest")
engines=$(plugin_dsh_range)
[[ $range == "$engines" ]] || fail release-mismatch "The image of $IMAGE_TAG supports DSH ${range:-(none)}, packages/dsh-bots/package.json's engines.dsh is $engines." "Export the image again with export-image.sh and publish it."

gh release view "$IMAGE_TAG" --json assets --jq '.assets[] | "\(.name) \(.size)"' >"$work/assets"
missing=()
while read -r _ part size _; do
  grep -qxF "$part $size" "$work/assets" || missing+=("$part")
done < <(awk '$1 == "part"' "$manifest")
((${#missing[@]} == 0)) || fail release-mismatch "The release $IMAGE_TAG lacks these parts or has them with another size: ${missing[*]}." "Run infra/vm/publish-image.sh again to upload them."

note "$IMAGE_TAG: manifest $IMAGE_MANIFEST_SHA256, built with DSH $build, supports DSH $range, $(awk '$1 == "part"' "$manifest" | wc -l) parts"
