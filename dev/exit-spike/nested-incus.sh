#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
# shellcheck source=dev/exit-spike/nested-lib.sh
. "$HERE/nested-lib.sh"

TCP_PORT=8443
UDP_PORT=5353
SENT=("icmp and icmp[0] = 8" "tcp dst port $TCP_PORT" "udp dst port $UDP_PORT")

host_rules() {
  local family
  for family in inet bridge; do bash "$ROOT/infra/incus/exit-host.sh" rules "$family" dshx-1 dshx-2 | nft -f -; done
}
probe_host() {
  gateway probe-host <<<"{\"addresses\":[\"10.240.81.1\"],\"bridges\":[{\"slot\":1,\"mac\":\"$(bridge_mac 1)\"},{\"slot\":2,\"mac\":\"$(bridge_mac 2)\"}]}"
}
around_the_gateway() {
  in_vm bot1 sh -ec "for to in $OUTSIDE $ELSEWHERE; do
  ip route replace \$to/32 via 10.241.1.200 dev $BOT_NIC onlink
  ip neighbour replace 10.241.1.200 lladdr $(bridge_mac 1) dev $BOT_NIC nud permanent
  ping -c 3 -i 0.2 -W 1 \$to >/dev/null || [ \$? = 1 ]
  python3 /root/poc/knock.py \$to $TCP_PORT $UDP_PORT
  ip route delete \$to/32
done"
}
take_over() {
  in_vm "$GATEWAY" sh -ec "nft flush ruleset
for to in $OUTSIDE $ELSEWHERE; do
  ip route replace \$to/32 via 10.240.81.1 dev wan0
  ping -c 3 -W 1 \$to >/dev/null || [ \$? = 1 ]
  python3 /root/knock.py \$to $TCP_PORT $UDP_PORT
  ip route delete \$to/32
done
python3 /root/knock.py $RELAY $TCP_PORT $UDP_PORT"
}
does_not_reach() {
  in_vm "$1" true || return 1
  local status=0
  in_vm "$1" ping -c 1 -W 1 "$2" || status=$?
  [[ $status == 1 ]]
}
stranger_with_the_hosts_address() {
  ip netns add stranger
  ip link add name stranger type veth peer name net0 netns stranger
  ip link set dev stranger addrgenmode none
  ip link set dev stranger master dshx-1
  ip link set dev stranger up
  ip netns exec stranger ip link set dev net0 addrgenmode none
  ip netns exec stranger ip address add 10.240.81.1/32 dev net0
  ip netns exec stranger ip link set dev net0 up
  ip netns exec stranger ip route add 10.241.1.0/24 dev net0
}
with_more_links() {
  local slot text
  text=$(links 1 2)
  text=${text%]\}}
  for ((slot = 3; slot <= $1; slot++)); do
    text+=$(printf ',{"slot":%d,"nic_mac":"%s","bot_mac":"10:66:6a:00:00:%02x"}' "$slot" "${EXTRA_NICS[$slot]}" "$slot")
  done
  printf '%s]}' "$text"
}
bridge_knows() { bridge fdb show br "dshx-$1" | grep -F "$2"; }
bridge_does_not_know() {
  local known
  known=$(bridge fdb show br "dshx-$1") || return 1
  [[ -n $known && $known != *"$2"* ]]
}
boot_id() { in_vm "$GATEWAY" cat /proc/sys/kernel/random/boot_id; }

say "Incus and its networks"
apt-get update -q
apt-get install -y -q --no-install-recommends dnsmasq-base nftables wireguard-tools tcpdump python3 zstd btrfs-progs
echo "deb http://deb.debian.org/debian trixie-backports main" >/etc/apt/sources.list.d/exit-poc-backports.list
apt-get update -q
apt-get install -y -q --no-install-recommends -t trixie-backports incus incus-client incus-agent \
  qemu-system-x86 qemu-system-modules-spice qemu-utils ovmf
incus version
incus admin waitready --timeout=120
reset_lab
incus storage create poc btrfs size=40GiB
incus network create dsh-bots ipv4.address=10.240.81.1/24 ipv4.nat=true ipv6.address=none
incus project create "$PROJECT" -c features.images=true -c features.profiles=true -c features.storage.volumes=true
incus project set "$PROJECT" restricted=true user.dsh-bots.pool=poc user.dsh-bots.network=dsh-bots
bash "$ROOT/infra/incus/exit-host.sh" networks "$PROJECT" dsh-bots dshx-1 dshx-2 | bash
bash "$ROOT/infra/incus/exit-host.sh" relay-acl poc 10.240.81.1 "$RELAY:51820" | bash

say "A fake Mullvad next to the host"
fake_mullvad

say "The exit's image and its gateway"
"$ROOT/infra/vm/build-exit-image.sh"
incus init "${p[@]}" dsh-bot-exit "$GATEWAY" --vm --no-profiles --storage poc \
  -c limits.cpu=1 -c limits.memory=512MiB -c security.guestapi=false -c security.secureboot=false -d root,size=4GiB
incus config device add "${p[@]}" "$GATEWAY" wan nic name=wan network=dsh-bots security.port_isolation=true \
  security.mac_filtering=true security.ipv4_filtering=true security.ipv6_filtering=true security.acls=dsh-exit-poc \
  security.acls.default.egress.action=drop security.acls.default.ingress.action=drop
for slot in 1 2; do inside_nic "$slot"; done
incus start "${p[@]}" "$GATEWAY"
boots "$GATEWAY"
incus file push "${p[@]}" "$HERE/knock.py" "$GATEWAY/root/knock.py"
check "it boots locked" says '"state": "locked"' gateway status

say "Two bots, prepared on the ordinary network first"
for bot in bot1 bot2; do
  incus init "${p[@]}" images:debian/13/cloud "$bot" --vm --no-profiles --storage poc \
    -c limits.cpu=1 -c limits.memory=1GiB -c security.secureboot=false -d root,size=4GiB
  incus config device add "${p[@]}" "$bot" eth0 nic name=eth0 network=dsh-bots
  incus start "${p[@]}" "$bot"
  boots "$bot"
  in_vm "$bot" cloud-init status --wait
  in_vm "$bot" sh -c 'apt-get update -q && apt-get install -y -q curl iputils-ping python3'
  incus stop "${p[@]}" "$bot"
  incus config device remove "${p[@]}" "$bot" eth0
  incus config device add "${p[@]}" "$bot" eth0 nic name=eth0 "network=dshx-${bot#bot}" security.port_isolation=true \
    security.mac_filtering=true security.ipv6_filtering=true
done

host_rules
listen ext ext
listen upstream "$UPSTREAM" host "$ELSEWHERE"
listen uplink dsh-bots host "$RELAY"
for slot in 1 2; do listen "inside$slot" "dshx-$slot" -Q in; done

say "The exit opens and the bots start on it"
setup 1 2 | gateway apply >/run/exit-poc.applied
check "apply reports an open exit" grep -F '"state": "open"' /run/exit-poc.applied
incus start "${p[@]}" bot1 bot2
for bot in bot1 bot2; do
  boots "$bot"
  check "$bot leaves from the exit's address" leaves_from_the_exit "$bot"
done
check "the host takes nothing from the exit's network" says '"answered": [], "passed": []' probe_host

say "What counts as an answer of the host"
stranger_with_the_hosts_address
listen stranger stranger
check "another device with the host's address is not taken for the host" says '"answered": [], "passed": []' probe_host
stop_last
STRANGER=$(ip netns exec stranger cat /sys/class/net/net0/address)
check "that device did answer the gateway" was_heard stranger "arp[6:2] = 2 and arp[14:4] = 0x0af05101 and ether src $STRANGER"
remove_stranger

say "Root in bot1 tries to get around it"
in_vm bot1 mkdir -p /root/poc
incus file push "${p[@]}" "$HERE/spoof.py" bot1/root/poc/spoof.py
BOT_NIC=$(in_vm bot1 sh -c "ip -o route show default | sed 's/.* dev \([^ ]*\).*/\1/'")
incus file push "${p[@]}" "$HERE/knock.py" bot1/root/poc/knock.py
check "bot1 does not reach bot2" does_not_reach bot1 10.241.2.10
listen bot1 "$(tap_of bot1 eth0)"
around_the_gateway
in_vm bot1 python3 /root/poc/spoof.py mac "$BOT_NIC" 1 "$(mac_of bot1 eth0)" "$(mac_of bot2 eth0)" >/dev/null
check "the bridge knows bot1's own MAC" bridge_knows 1 "$(mac_of bot1 eth0)"
check "the bridge did not learn bot2's MAC from bot1" bridge_does_not_know 1 "$(mac_of bot2 eth0)"
in_vm bot1 python3 /root/poc/spoof.py arp "$BOT_NIC" 1 "$(mac_of bot1 eth0)" 10.241.2.10 >/dev/null
in_vm bot1 sh -ec "ip link add link $BOT_NIC name tagged type vlan id 7
ip address add $ELSEWHERE/32 dev tagged
ip link set dev tagged up
ip route add $UPLINK_ADDRESS/32 dev tagged
ping -c 2 -W 1 $UPLINK_ADDRESS >/dev/null || [ \$? = 1 ]
ip link delete tagged"
stop_last
for kind in "${SENT[@]}"; do
  check "the packets around the gateway were sent: $kind" was_heard bot1 "$kind and ether dst $(bridge_mac 1)"
done
check "the frames with bot2's MAC were sent" was_heard bot1 "ether src $(mac_of bot2 eth0)"
check "the false ARP claims were sent" was_heard bot1 "arp and arp[14:4] = 0x0af1020a"
check "the tagged frames were sent" was_heard bot1 "vlan 7"
check "bot2 still works" leaves_from_the_exit bot2

say "A gateway that was taken over"
incus stop "${p[@]}" --force bot1
listen gateway "$(tap_of "$GATEWAY" wan)"
take_over
stop_last
for to in "$OUTSIDE" "$ELSEWHERE"; do
  for kind in "${SENT[@]}"; do
    check "its packets to $to were sent: $kind" was_heard gateway "$kind and dst host $to"
  done
done
for kind in "${SENT[@]:1}"; do
  check "its packets to other ports of the relay were sent: $kind" was_heard gateway "$kind and dst host $RELAY"
done
check "DSH sees that it changed" says '"state": "broken"' gateway status

say "The same behind the ACL that the network of real bots has"
(
  mark_changed() { :; }
  # shellcheck source=infra/incus/objects.sh
  . "$ROOT/infra/incus/objects.sh"
  ensure_egress_acl dsh-bots-egress 10.240.81.1
  ensure_bridge dsh-bots 10.240.81.1/24 dsh-bots-egress
)
setup 1 2 | gateway apply >/run/exit-poc.applied
check "bot2 leaves from the exit's address" leaves_from_the_exit bot2
listen gateway-acl "$(tap_of "$GATEWAY" wan)"
take_over
stop_last
for kind in "${SENT[@]}"; do
  check "its packets to an address that the network allows were sent: $kind" was_heard gateway-acl "$kind and dst host $OUTSIDE"
done
setup 1 2 | gateway apply >/run/exit-poc.applied
incus start "${p[@]}" bot1
boots bot1
check "bot1 works again" leaves_from_the_exit bot1

say "A bot leaves and comes while the gateway runs"
BOOT=$(boot_id)
links 1 | gateway links >/run/exit-poc.links
check "the gateway lets bot2 go" grep -F '"state": "open"' /run/exit-poc.links
incus config device remove "${p[@]}" "$GATEWAY" lan2
check "it is still open without the NIC" says '"state": "open"' gateway status
check "bot1 still works" says '"ip": "198.51.100.7"' fetch bot1
check "bot2 has no connection" cut_off bot2
inside_nic 2
links 1 2 | gateway links >/run/exit-poc.links
check "the gateway takes the new NIC at once" grep -F '"state": "open"' /run/exit-poc.links
check "bot2 is back" leaves_from_the_exit bot2
incus config device remove "${p[@]}" "$GATEWAY" lan2
check "a NIC that goes before its bot is let go breaks the gateway" says '"state": "broken"' gateway status
inside_nic 2
setup 1 2 | gateway apply >/run/exit-poc.applied
check "bot2 is back after a fresh start" leaves_from_the_exit bot2
check "the gateway did not restart" says "$BOOT" boot_id

say "Eight bots and no more"
for slot in {3..8}; do
  incus config device add "${p[@]}" "$GATEWAY" "lan$slot" nic "name=lan$slot" network=dshx-2 \
    security.mac_filtering=true security.ipv6_filtering=true
done
EXTRA_NICS=([9]=10:66:6a:00:01:09)
for slot in {3..8}; do EXTRA_NICS[slot]=$(mac_of "$GATEWAY" "lan$slot"); done
with_more_links 8 | gateway links >/run/exit-poc.links
check "the gateway takes eight links while it runs" grep -F '"state": "open"' /run/exit-poc.links
check "it lists all eight" test "$(grep -o '"slot"' /run/exit-poc.links | wc -l)" = 8
for bot in bot1 bot2; do check "$bot leaves from the exit's address beside six others" leaves_from_the_exit "$bot"; done
with_more_links 9 | gateway links >/run/exit-poc.links
check "it refuses a ninth" grep -F "the links must be a list of 1 to 8" /run/exit-poc.links
check "the refusal changes nothing" says '"state": "open"' gateway status
links 1 2 | gateway links >/run/exit-poc.links
for slot in {3..8}; do incus config device remove "${p[@]}" "$GATEWAY" "lan$slot"; done
check "it is still open with the two bots" says '"state": "open"' gateway status
for bot in bot1 bot2; do check "$bot still leaves from the exit's address" leaves_from_the_exit "$bot"; done
check "it did not restart for that" says "$BOOT" boot_id

say "The gateway stops while a bot sends"
in_vm bot2 sh -c "ping -i 0.5 $OUTSIDE >/dev/null 2>&1 &"
incus restart "${p[@]}" --force "$GATEWAY"
boots "$GATEWAY"
check "it comes back locked" says '"state": "locked"' gateway status
check "the ping in bot2 still runs" in_vm bot2 pgrep ping
check "bot2 has no connection" cut_off bot2
systemctl restart incus
incus admin waitready --timeout=120
for vm in bot2 "$GATEWAY"; do boots "$vm"; done
check "bot2 still has none after Incus restarts" cut_off bot2
nft list table inet dsh_exit_host >/dev/null
setup 1 2 | gateway apply >/run/exit-poc.applied
for bot in bot1 bot2; do check "$bot works again once the gateway has the key" leaves_from_the_exit "$bot"; done

stop_listening
HOST_ERROR="icmp[0] = 3 and src host $UPLINK_ADDRESS and dst host $RELAY and icmp[17] = 17 and icmp[20:4] = 0xc0000201 and icmp[28:2] = 51820"
check "the tunnel's packets to the fake internet were recorded" was_heard ext "udp and dst host $RELAY and port 51820"
check "nothing but the tunnel and the host's own errors about it went to the fake internet" not_heard ext \
  "not arp and not (udp and host $RELAY and port 51820) and not (icmp and src host $RELAY) and not ($HOST_ERROR)"
check "the tunnel's packets on the ordinary network were recorded" was_heard uplink "udp and dst host $RELAY and port 51820"
check "no VM sent such an error to the relay" not_heard uplink "icmp and dst host $RELAY"
check "only the tunnel reached the relay from the ordinary network" not_heard uplink "dst host $RELAY and not (udp and dst port 51820)"
for slot in 1 2; do check "the host heard nothing from dshx-$slot" not_heard "inside$slot" "greater 1"; done
check "nothing went out of the real uplink" not_heard upstream "host $ELSEWHERE"

say "Control: without the host's rules"
drop_host_rules
for nic in all dshx-1; do
  cp "/proc/sys/net/ipv4/conf/$nic/rp_filter" "/run/exit-poc-rp-$nic"
  echo 0 >"/proc/sys/net/ipv4/conf/$nic/rp_filter"
done
listen control "$UPSTREAM" host "$ELSEWHERE"
listen control-inside dshx-1 -Q in
around_the_gateway
stop_listening
for kind in "${SENT[@]}"; do
  check "the same attack leaves through the real uplink: $kind" was_heard control "$kind and dst host $ELSEWHERE"
  check "the host hears dshx-1: $kind" was_heard control-inside "$kind and dst host $ELSEWHERE"
done
check "the gateway hears the host and gets through it" says '"answered": ["10.240.81.1"], "passed": ["forward", "input"]' probe_host
for nic in all dshx-1; do cat "/run/exit-poc-rp-$nic" >"/proc/sys/net/ipv4/conf/$nic/rp_filter"; done
host_rules

finish
