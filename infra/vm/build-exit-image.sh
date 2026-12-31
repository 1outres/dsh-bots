#!/usr/bin/env bash
set -eEuo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib.sh
. "$HERE/lib.sh"
trap on_error ERR

ALIAS=${ALIAS:-dsh-bot-exit}
SOURCE=${SOURCE:-images:debian/13/cloud}
PROJECT=${PROJECT:-dsh-bots}
BUILDER=${BUILDER:-dsh-bot-exit-builder}
EXIT_FILES=$HERE/../../packages/dsh-bots/rows/vm/exit
STAGE=/root/dsh-exit-stage

p=(--project "$PROJECT")
cleanup() { incus delete "${p[@]}" --force "$BUILDER" >/dev/null 2>&1 || true; }

pool=$(incus project get "$PROJECT" user.dsh-bots.pool)
network=$(incus project get "$PROJECT" user.dsh-bots.network)
[[ -n $pool && -n $network ]] || fail project-undeclared "The project $PROJECT declares no user.dsh-bots.pool / network." "Set PROJECT to the project of the bot VMs."
command -v zstd >/dev/null || fail tool-missing "zstd is missing (incus publish --compression zstd)." "Install zstd."

trap cleanup EXIT
cleanup
log "Launching builder VM from $SOURCE"
incus init -q "${p[@]}" "$SOURCE" "$BUILDER" --vm --no-profiles --storage "$pool" --network "$network" \
  -d root,size=4GiB -c limits.cpu=1 -c limits.memory=1GiB -c security.secureboot=false
incus start "${p[@]}" "$BUILDER"

log "Waiting for the incus agent"
for _ in $(seq 1 120); do
  incus exec "${p[@]}" "$BUILDER" -- true >/dev/null 2>&1 && break
  sleep 2
done
incus exec "${p[@]}" "$BUILDER" -- cloud-init status --wait >/dev/null

log "Provisioning"
incus exec "${p[@]}" "$BUILDER" -- mkdir -m 0700 "$STAGE"
tar -C "$EXIT_FILES" --exclude=__pycache__ -cf - . | incus exec "${p[@]}" "$BUILDER" -- tar -C "$STAGE" -xf -
incus file push "${p[@]}" -q --uid 0 --gid 0 --mode 0755 "$HERE/provision-exit.sh" "$BUILDER/root/provision-exit.sh"
incus exec "${p[@]}" "$BUILDER" --env STAGE="$STAGE" -- bash /root/provision-exit.sh
incus exec "${p[@]}" "$BUILDER" -- rm /root/provision-exit.sh
incus stop "${p[@]}" "$BUILDER"

log "Publishing image"
old_fp=$(alias_target "$PROJECT" "$ALIAS")
published=$(incus publish "${p[@]}" "$BUILDER" --compression zstd \
  os=Debian release=trixie variant=dsh-bot-exit \
  description="dsh bot exit gateway: Debian 13, WireGuard, nftables, dnsmasq (built $(date -u +%Y-%m-%dT%H:%MZ))")
new_fp=$(awk '/fingerprint:/ {print $NF}' <<<"$published")
[[ $new_fp =~ ^[0-9a-f]{64}$ ]] || fail no-fingerprint "incus publish named no fingerprint." "See its output above."
if [[ -n $old_fp ]]; then
  incus query -X PATCH "/1.0/images/aliases/$ALIAS?project=$PROJECT" --data "{\"target\": \"$new_fp\"}" >/dev/null
  note "$ALIAS is now $new_fp; the earlier image $old_fp is kept"
else
  incus image alias create "${p[@]}" "$ALIAS" "$new_fp"
  note "$ALIAS is $new_fp"
fi
