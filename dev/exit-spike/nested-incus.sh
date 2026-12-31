#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)

[[ ${DSH_EXIT_LAB:-} == yes ]] || {
  echo "Run this only inside a throwaway lab VM: it installs Incus and changes the firewall. Set DSH_EXIT_LAB=yes there." >&2
  exit 2
}
[[ $(id -u) == 0 ]] || { echo "Run it as root in the lab VM." >&2; exit 2; }

export PROJECT=exit-poc
RELAY=192.0.2.1
OUTSIDE=203.0.113.9
ELSEWHERE=198.18.0.77
UPSTREAM=$(ip -o route show default | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1)
GATEWAY=dsh-exit-poc
FAILED=0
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
refused() { ! "$@"; }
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
gateway() { in_vm "$GATEWAY" /opt/dsh-exit/bin/dsh-exit "$@"; }
mac_of() { incus config get "${p[@]}" "$1" "volatile.$2.hwaddr"; }
fetch() { in_vm "$1" curl -4 -sS --max-time 6 http://check.test/json; }

say "Incus and its networks"
apt-get update -q
apt-get install -y -q --no-install-recommends dnsmasq-base nftables wireguard-tools tcpdump python3 zstd btrfs-progs
echo "deb http://deb.debian.org/debian trixie-backports main" >/etc/apt/sources.list.d/exit-poc-backports.list
apt-get update -q
apt-get install -y -q --no-install-recommends -t trixie-backports incus incus-client incus-agent \
  qemu-system-x86 qemu-system-modules-spice qemu-utils ovmf
incus version
incus admin waitready --timeout=120
incus storage create poc btrfs size=40GiB
incus network create dsh-bots ipv4.address=10.240.81.1/24 ipv4.nat=true ipv6.address=none
incus project create "$PROJECT" -c features.images=true -c features.profiles=true -c features.storage.volumes=true
incus project set "$PROJECT" restricted=true user.dsh-bots.pool=poc user.dsh-bots.network=dsh-bots
bash "$ROOT/infra/incus/exit-host.sh" networks "$PROJECT" dsh-bots dshx-1 dshx-2 | bash
bash "$ROOT/infra/incus/exit-host.sh" relay-acl poc 10.240.81.1 "$RELAY:51820" | bash

say "A fake Mullvad next to the host"
ip netns add mull
ip link add name ext type veth peer name net0 netns mull
ip address add 192.0.2.254/24 dev ext
ip link set dev ext up
ip route add "$OUTSIDE/32" via "$RELAY"
KEY=$(wg genkey)
MULLVAD_KEY=$(wg genkey)
in_mull() { ip netns exec mull "$@"; }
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
trap 'kill "$SERVICE" 2>/dev/null || true' EXIT

say "The exit's image and its gateway"
"$ROOT/infra/vm/build-exit-image.sh"
incus init "${p[@]}" dsh-bot-exit "$GATEWAY" --vm --no-profiles --storage poc \
  -c limits.cpu=1 -c limits.memory=512MiB -c security.secureboot=false -d root,size=4GiB
incus config device add "${p[@]}" "$GATEWAY" wan nic name=wan network=dsh-bots security.port_isolation=true \
  security.mac_filtering=true security.ipv4_filtering=true security.ipv6_filtering=true security.acls=dsh-exit-poc \
  security.acls.default.egress.action=drop security.acls.default.ingress.action=drop
for slot in 1 2; do
  incus config device add "${p[@]}" "$GATEWAY" "lan$slot" nic "name=lan$slot" "network=dshx-$slot" \
    security.mac_filtering=true security.ipv6_filtering=true
done
incus start "${p[@]}" "$GATEWAY"
within 180 in_vm "$GATEWAY" true >/dev/null 2>&1
check "it boots locked" says '"state": "locked"' gateway status

say "Two bots, prepared on the ordinary network first"
for bot in bot1 bot2; do
  incus init "${p[@]}" images:debian/13/cloud "$bot" --vm --no-profiles --storage poc \
    -c limits.cpu=1 -c limits.memory=1GiB -c security.secureboot=false -d root,size=4GiB
  incus config device add "${p[@]}" "$bot" eth0 nic name=eth0 network=dsh-bots
  incus start "${p[@]}" "$bot"
  within 180 in_vm "$bot" true >/dev/null 2>&1
  in_vm "$bot" cloud-init status --wait
  in_vm "$bot" sh -c 'apt-get update -q && apt-get install -y -q curl iputils-ping python3'
  incus stop "${p[@]}" "$bot"
  incus config device remove "${p[@]}" "$bot" eth0
  incus config device add "${p[@]}" "$bot" eth0 nic name=eth0 "network=dshx-${bot#bot}" security.port_isolation=true \
    security.mac_filtering=true security.ipv6_filtering=true
done

host_rules() {
  local family
  for family in inet bridge; do bash "$ROOT/infra/incus/exit-host.sh" rules "$family" dshx-1 dshx-2 | nft -f -; done
}
host_rules
CAPTURES=()
listen() {
  tcpdump -i "$2" -U -w "/run/exit-poc-$1.pcap" "${@:3}" 2>/dev/null &
  CAPTURES+=("$!")
  sleep 1
}
stop_listening() {
  sleep 1
  kill "${CAPTURES[@]}"
  wait "${CAPTURES[@]}" || true
  CAPTURES=()
}
heard() { tcpdump -nr "/run/exit-poc-$1.pcap" "$2" 2>/dev/null | sed '/^$/d'; }
was_heard() { [[ -n $(heard "$@") ]]; }
not_heard() { [[ -z $(heard "$@") ]] || { heard "$@" | head -n 5; return 1; }; }
tap_of() { incus config get "${p[@]}" "$1" "volatile.$2.host_name"; }
listen ext ext
listen upstream "$UPSTREAM" host "$ELSEWHERE"

setup() {
  printf '{"wan_mac":"%s","tunnel":{"private_key":"%s","address":"10.64.1.2","relay":{"address":"%s","port":51820,"public_key":"%s"}},"links":[{"slot":1,"nic_mac":"%s","bot_mac":"%s"},{"slot":2,"nic_mac":"%s","bot_mac":"%s"}]}' \
    "$(mac_of "$GATEWAY" wan)" "$KEY" "$RELAY" "$(wg pubkey <<<"$MULLVAD_KEY")" \
    "$(mac_of "$GATEWAY" lan1)" "$(mac_of bot1 eth0)" "$(mac_of "$GATEWAY" lan2)" "$(mac_of bot2 eth0)"
}
bridge_mac() { cat "/sys/class/net/dshx-$1/address"; }
probe_host() {
  gateway probe-host <<<"{\"addresses\":[\"10.240.81.1\"],\"bridges\":[{\"slot\":1,\"mac\":\"$(bridge_mac 1)\"},{\"slot\":2,\"mac\":\"$(bridge_mac 2)\"}]}"
}

say "The exit opens and the bots start on it"
setup | gateway apply >/run/exit-poc.applied
check "apply reports an open exit" grep -F '"state": "open"' /run/exit-poc.applied
incus start "${p[@]}" bot1 bot2
for bot in bot1 bot2; do
  within 180 in_vm "$bot" true >/dev/null 2>&1
  check "$bot leaves from the exit's address" within 60 says '"ip": "198.51.100.7"' fetch "$bot"
done
check "the host takes nothing from the exit's network" says '"answered": [], "passed": []' probe_host

say "Root in bot1 tries to get around it"
in_vm bot1 mkdir -p /root/poc
incus file push "${p[@]}" "$HERE/spoof.py" bot1/root/poc/spoof.py
BOT_NIC=$(in_vm bot1 sh -c "ip -o route show default | sed 's/.* dev \([^ ]*\).*/\1/'")
around_the_gateway() {
  in_vm bot1 sh -c "for to in $OUTSIDE $ELSEWHERE; do
  ip route replace \$to/32 via 10.241.1.200 dev $BOT_NIC onlink
  ip neighbour replace 10.241.1.200 lladdr $(bridge_mac 1) dev $BOT_NIC nud permanent
  ping -c 3 -i 0.2 -W 1 \$to
  ip route delete \$to/32
done; true" >/dev/null 2>&1
}
check "bot1 does not reach bot2" refused in_vm bot1 ping -c 1 -W 1 10.241.2.10
listen bot1 "$(tap_of bot1 eth0)"
around_the_gateway
in_vm bot1 python3 /root/poc/spoof.py mac "$BOT_NIC" 1 "$(mac_of bot1 eth0)" "$(mac_of bot2 eth0)" >/dev/null
in_vm bot1 python3 /root/poc/spoof.py arp "$BOT_NIC" 1 "$(mac_of bot1 eth0)" 10.241.2.10 >/dev/null
in_vm bot1 sh -c "ip link add link $BOT_NIC name tagged type vlan id 7
ip address add $ELSEWHERE/32 dev tagged; ip link set dev tagged up
ip route add 192.0.2.254/32 dev tagged; ping -c 2 -W 1 192.0.2.254; ip link delete tagged; true" >/dev/null 2>&1
sleep 1
kill "${CAPTURES[-1]}"
unset 'CAPTURES[-1]'
check "the packets around the gateway were sent" was_heard bot1 "icmp and ether dst $(bridge_mac 1)"
check "the frames with bot2's MAC were sent" was_heard bot1 "ether src $(mac_of bot2 eth0)"
check "the false ARP claims were sent" was_heard bot1 "arp and arp[14:4] = 0x0af1020a"
check "the tagged frames were sent" was_heard bot1 "vlan 7"
check "bot2 still works" within 20 says '"ip": "198.51.100.7"' fetch bot2

say "A gateway that was taken over"
incus stop "${p[@]}" --force bot1
listen gateway "$(tap_of "$GATEWAY" wan)"
in_vm "$GATEWAY" sh -c "nft flush ruleset
ip route replace $ELSEWHERE/32 via 10.240.81.1 dev wan0
ping -c 3 -W 1 $ELSEWHERE; true" >/dev/null 2>&1
sleep 1
kill "${CAPTURES[-1]}"
unset 'CAPTURES[-1]'
check "its packets past the relay were sent" was_heard gateway "icmp and dst host $ELSEWHERE"
check "DSH sees that it changed" says '"state": "broken"' gateway status
setup | gateway apply >/run/exit-poc.applied
incus start "${p[@]}" bot1
within 180 in_vm bot1 true >/dev/null 2>&1

say "The gateway stops while a bot sends"
in_vm bot2 sh -c "ping -i 0.5 $OUTSIDE >/dev/null 2>&1 &"
incus restart "${p[@]}" --force "$GATEWAY"
within 180 in_vm "$GATEWAY" true >/dev/null 2>&1
check "it comes back locked" says '"state": "locked"' gateway status
check "the ping in bot2 still runs" in_vm bot2 pgrep ping
check "bot2 has no connection" refused fetch bot2
systemctl restart incus
incus admin waitready --timeout=120
check "bot2 still has none after Incus restarts" refused fetch bot2
nft list table inet dsh_exit_host >/dev/null
setup | gateway apply >/run/exit-poc.applied
check "it works again once it has the key" within 60 says '"ip": "198.51.100.7"' fetch bot2

stop_listening
check "nothing but the tunnel went to the fake internet" not_heard ext \
  "not arp and not (udp and host $RELAY and port 51820) and not (icmp and src host $RELAY)"
check "nothing went out of the real uplink" not_heard upstream "host $ELSEWHERE"

say "Control: without the host's rules"
nft delete table inet dsh_exit_host
nft delete table bridge dsh_exit_host_l2
for nic in all dshx-1; do
  cp "/proc/sys/net/ipv4/conf/$nic/rp_filter" "/run/exit-poc-rp-$nic"
  echo 0 >"/proc/sys/net/ipv4/conf/$nic/rp_filter"
done
listen control "$UPSTREAM" host "$ELSEWHERE"
around_the_gateway
stop_listening
check "the same attack leaves through the real uplink" was_heard control "icmp and dst host $ELSEWHERE"
check "the gateway sees it" says '"forward"' probe_host
for nic in all dshx-1; do cat "/run/exit-poc-rp-$nic" >"/proc/sys/net/ipv4/conf/$nic/rp_filter"; done
host_rules

printf '\n%d failed\n' "$FAILED"
((FAILED == 0))
