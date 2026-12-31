# shellcheck shell=bash
# shellcheck disable=SC2034

[[ ${DSH_EXIT_LAB:-} == yes ]] || {
  echo "Run this only inside a throwaway lab VM: it installs Incus and changes the firewall. Set DSH_EXIT_LAB=yes there." >&2
  exit 2
}
[[ $(id -u) == 0 ]] || { echo "Run it as root in the lab VM." >&2; exit 2; }
exec </dev/null

export PROJECT=exit-poc
RELAY=192.0.2.1
UPLINK_ADDRESS=192.0.2.254
OUTSIDE=203.0.113.9
ELSEWHERE=198.18.0.77
UPSTREAM=$(ip -o route show default | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1)
GATEWAY=dsh-exit-poc
FAILED=0
CAPTURES=()
SERVICE=
p=(--project "$PROJECT")

say() { printf '\n== %s\n' "$*"; }
check() {
  local what=$1
  shift
  if "$@" >/run/exit-poc.last 2>&1; then
    printf 'ok    %s\n' "$what"
  else
    FAILED=$((FAILED + 1))
    printf 'FAIL  %s\n' "$what"
    sed 's/^/        /' /run/exit-poc.last | head -n 8
  fi
}
finish() {
  printf '\n%d failed\n' "$FAILED"
  ((FAILED == 0))
}
says() {
  local wanted=$1
  shift
  "$@" 2>&1 | grep -F -- "$wanted"
}
within() {
  local until=$((SECONDS + $1))
  shift
  until "$@"; do
    ((SECONDS < until)) || return 1
    sleep 1
  done
}

in_vm() {
  local vm=$1
  shift
  incus exec "${p[@]}" "$vm" -- "$@"
}
boots() { within 180 in_vm "$1" true >/dev/null 2>&1; }
gateway() { in_vm "$GATEWAY" /opt/dsh-exit/bin/dsh-exit "$@"; }
mac_of() { incus config get "${p[@]}" "$1" "volatile.$2.hwaddr"; }
tap_of() { incus config get "${p[@]}" "$1" "volatile.$2.host_name"; }
bridge_mac() { cat "/sys/class/net/dshx-$1/address"; }
fetch() { in_vm "$1" curl -4 -sS --max-time 6 http://check.test/json; }
leaves_from_the_exit() { within 120 says '"ip": "198.51.100.7"' fetch "$1"; }
cut_off() {
  in_vm "$1" true || return 1
  local status=0
  fetch "$1" || status=$?
  [[ $status == 6 || $status == 7 || $status == 28 ]]
}

known_to_incus() { incus query "/1.0/$1" >/dev/null 2>&1; }
names_in() {
  incus query "/1.0/$1?project=$PROJECT" |
    python3 -c 'import json, sys; print(*(item.rsplit("/", 1)[1].split("?")[0] for item in json.load(sys.stdin)), sep="\n")'
}
remove_stranger() {
  if ip netns list | grep -qw stranger; then ip netns delete stranger; fi
}
drop_host_rules() {
  nft -f - <<<"table inet dsh_exit_host
delete table inet dsh_exit_host
table bridge dsh_exit_host_l2
delete table bridge dsh_exit_host_l2"
}
reset_lab() {
  local name
  remove_stranger
  if ip netns list | grep -qw mull; then
    ip netns pids mull | xargs -r kill
    ip netns delete mull
  fi
  if known_to_incus "projects/$PROJECT"; then
    for name in $(names_in instances); do incus delete "${p[@]}" --force "$name"; done
    for name in $(names_in images); do incus image delete "${p[@]}" "$name"; done
    incus project delete "$PROJECT"
  fi
  for name in dshx-1 dshx-2 dsh-bots; do
    if known_to_incus "networks/$name"; then incus network delete "$name"; fi
  done
  for name in dsh-exit-poc dsh-bots-egress; do
    if known_to_incus "network-acls/$name"; then incus network acl delete "$name"; fi
  done
  if known_to_incus storage-pools/poc; then incus storage delete poc; fi
  drop_host_rules
  rm -f /run/exit-poc*
}

in_mull() { ip netns exec mull "$@"; }
fake_mullvad() {
  KEY=$(wg genkey)
  MULLVAD_KEY=$(wg genkey)
  ip netns add mull
  ip link add name ext type veth peer name net0 netns mull
  ip link set dev ext addrgenmode none
  in_mull ip link set dev net0 addrgenmode none
  ip address add "$UPLINK_ADDRESS/24" dev ext
  ip link set dev ext up
  ip route add "$OUTSIDE/32" via "$RELAY"
  in_mull ip link set dev lo up
  in_mull ip address add "$RELAY/24" dev net0
  in_mull ip link set dev net0 up
  in_mull ip address add "$OUTSIDE/32" dev lo
  in_mull ip link add wg0 type wireguard
  printf '%s\n' "$MULLVAD_KEY" | in_mull wg set wg0 private-key /dev/stdin listen-port 51820 \
    peer "$(wg pubkey <<<"$KEY")" allowed-ips 10.64.1.2/32
  in_mull ip address add 10.64.0.1/32 dev wg0
  in_mull ip link set dev wg0 mtu 1380 up
  in_mull ip route add 10.64.1.2/32 dev wg0
  in_mull dnsmasq --no-hosts --no-resolv --listen-address=10.64.0.1 --bind-interfaces \
    --address="/check.test/$OUTSIDE" --pid-file=/run/exit-poc-dns.pid
  ip netns exec mull python3 "$HERE/check_service.py" &
  SERVICE=$!
}

listen() {
  tcpdump -i "$2" -U -w "/run/exit-poc-$1.pcap" "${@:3}" 2>/dev/null &
  CAPTURES+=("$!")
  sleep 1
}
stop_last() {
  local last=${CAPTURES[-1]}
  sleep 2
  kill "$last"
  wait "$last" || true
  unset 'CAPTURES[-1]'
}
stop_listening() {
  sleep 2
  kill "${CAPTURES[@]}"
  wait "${CAPTURES[@]}" || true
  CAPTURES=()
}
stop_all() {
  local job
  for job in "${CAPTURES[@]}" $SERVICE; do kill "$job" 2>/dev/null || true; done
}
trap stop_all EXIT
heard() { tcpdump -nr "/run/exit-poc-$1.pcap" "$2"; }
was_heard() {
  local packets
  packets=$(heard "$@") && [[ -n $packets ]]
}
not_heard() {
  local packets
  packets=$(heard "$@") || return 1
  [[ -z $packets ]] || {
    head -n 5 <<<"$packets"
    return 1
  }
}

link() {
  printf '{"slot":%s,"nic_mac":"%s","bot_mac":"%s"}' "$1" "$(mac_of "$GATEWAY" "lan$1")" "$(mac_of "bot$1" eth0)"
}
links() {
  local slot text=""
  for slot in "$@"; do text+="${text:+,}$(link "$slot")"; done
  printf '{"links":[%s]}' "$text"
}
setup() {
  local inside
  inside=$(links "$@")
  printf '{"wan_mac":"%s","tunnel":{"private_key":"%s","address":"10.64.1.2","relay":{"address":"%s","port":51820,"public_key":"%s"}},%s' \
    "$(mac_of "$GATEWAY" wan)" "$KEY" "$RELAY" "$(wg pubkey <<<"$MULLVAD_KEY")" "${inside#\{}"
}
inside_nic() {
  incus config device add "${p[@]}" "$GATEWAY" "lan$1" nic "name=lan$1" "network=dshx-$1" \
    security.mac_filtering=true security.ipv6_filtering=true
}
