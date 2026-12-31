#!/usr/bin/env bash
set -eEuo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$HERE/lib.sh"
# shellcheck source=image-kind.sh
. "$HERE/image-kind.sh"
trap on_error ERR

if [[ ${1:-} == --exit ]]; then
  shift
  select_image exit
else
  select_image base
fi

command -v gh >/dev/null || fail tool-missing "gh (GitHub CLI) is not installed." "Install it: https://cli.github.com/"
gh auth status >/dev/null 2>&1 || fail tool-missing "gh is not signed in to GitHub." "Run gh auth login."
[[ -n $RELEASED_TAG && -n $RELEASED_SHA ]] ||
  fail release-mismatch "infra/release.env names no $WHAT." "Export one first: infra/vm/export-image.sh$OPTION ${TAG_PREFIX}YYYYMMDD."
[[ $RELEASED_TAG == "$TAG_PREFIX"* ]] || fail release-mismatch "$ENV_TAG is $RELEASED_TAG; $WHAT releases are named $TAG_PREFIX<name>." "Export again with a tag like ${TAG_PREFIX}YYYYMMDD."

DIR=${1:-$PWD/dist/$RELEASED_TAG}
manifest=$DIR/manifest.txt
[[ -f $manifest ]] || fail release-mismatch "$manifest does not exist." "Give the directory export-image.sh wrote."
[[ $(sha256sum "$manifest" | cut -d' ' -f1) == "$RELEASED_SHA" ]] ||
  fail release-mismatch "$manifest is not the manifest release.env names." "Give the directory of the export that wrote release.env, or export again."

log "Checking the parts in $DIR"
files=("$manifest")
while read -r _ part size sha; do
  [[ -f $DIR/$part && $(stat -c %s "$DIR/$part") == "$size" ]] || fail release-mismatch "$DIR/$part is missing or not $size bytes." "Export again."
  [[ $(sha256sum "$DIR/$part" | cut -d' ' -f1) == "$sha" ]] || fail release-mismatch "$DIR/$part does not have the sha256 the manifest names." "Export again."
  files+=("$DIR/$part")
done < <(awk '$1 == "part"' "$manifest")

if draft=$(gh release view "$RELEASED_TAG" --json isDraft --jq .isDraft 2>/dev/null); then
  if [[ $draft == false ]]; then
    log "$RELEASED_TAG is already published"
    exec bash "$HERE/check-image-release.sh" ${OPTION:+--exit}
  fi
  log "Finishing the draft release $RELEASED_TAG"
else
  log "Creating the draft release $RELEASED_TAG"
  commit=$(git -C "$HERE" rev-parse --verify HEAD)
  gh release create "$RELEASED_TAG" --draft --latest=false --title "${WHAT^} $RELEASED_TAG" \
    --notes "dsh-bots $WHAT for DSH $DSH_VERSION, built from commit $commit. Not a dsh-bots release: the plugin imports it for the release whose infra/release.env names $RELEASED_TAG."
fi
log "Uploading ${#files[@]} files"
gh release upload "$RELEASED_TAG" "${files[@]}" --clobber
gh release edit "$RELEASED_TAG" --draft=false --latest=false
log "Published $RELEASED_TAG"
bash "$HERE/check-image-release.sh" ${OPTION:+--exit}
echo "Next: commit infra/release.env ($ENV_TAG=$RELEASED_TAG) and merge it to main (infra/RELEASING.md)."
