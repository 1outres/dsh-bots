#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)

if [[ ${1:-} != inside ]]; then
  exec nix shell nixpkgs#nftables nixpkgs#wireguard-tools nixpkgs#iproute2 nixpkgs#dnsmasq \
    nixpkgs#tcpdump nixpkgs#curl nixpkgs#python3 nixpkgs#util-linux nixpkgs#iputils nixpkgs#procps nixpkgs#coreutils \
    nixpkgs#gnugrep nixpkgs#gnused nixpkgs#diffutils nixpkgs#bash nixpkgs#busybox --command unshare -Urnm --pid --fork --mount-proc --kill-child bash "$HERE/netns.sh" inside
fi

RELAY=192.0.2.1
OUTSIDE=203.0.113.9
HOST_MGMT=10.225.2.2
PASSED=0
FAILED=0

mount -t tmpfs tmpfs /run
mkdir -p /run/netns /run/bin /run/dsh-exit
printf 'nameserver 10.64.0.1\noptions timeout:2 attempts:1\n' >/run/resolv.conf
mount --bind /run/resolv.conf /etc/resolv.conf

cat >/run/bin/networkctl <<EOF
#!/bin/sh
[ "\$1" = reconfigure ] || exit 0
ip address replace 10.240.81.20/24 dev wan0
ip route replace $RELAY/32 via 10.240.81.1 dev wan0
EOF
cat >/run/bin/systemctl <<'EOF'
#!/bin/sh
pid=$(cat /run/dhcp.pid 2>/dev/null)
case $1 in
  is-active) if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo active; else echo inactive; fi; exit ;;
esac
[ -z "$pid" ] || kill "$pid" 2>/dev/null
rm -f /run/dhcp.pid
[ "$1" = restart ] || exit 0
exec dnsmasq --conf-file=/run/dsh-exit/dhcp.conf --pid-file=/run/dhcp.pid --user=root --group=
EOF
cat >/run/bin/nft <<EOF
#!/bin/sh
case "\$1 \$2" in
  "-f -") $(command -v nft) "\$@" || exit; [ ! -f /run/slow ] || sleep 4; exit 0 ;;
  *locked.nft) [ ! -f /run/no-lock ] || exit 1 ;;
esac
exec $(command -v nft) "\$@"
EOF
cat >/run/bin/lease <<'EOF'
#!/bin/sh
[ "$1" = bound ] || [ "$1" = renew ] || exit 0
ip address flush dev "$interface"
ip address add "$ip/24" dev "$interface"
ip link set dev "$interface" mtu "$mtu"
ip route replace default via "$router"
echo "$ip $mtu $dns" >"/run/lease-$interface"
EOF
chmod 755 /run/bin/*
export PATH=/run/bin:$PATH

in_ns() { ip netns exec "$@"; }

say() { printf '\n== %s\n' "$*"; }

check() {
  local what=$1
  shift
  if "$@" >/run/last 2>&1; then
    PASSED=$((PASSED + 1))
    printf 'ok    %s\n' "$what"
  else
    FAILED=$((FAILED + 1))
    printf 'FAIL  %s\n' "$what"
    sed 's/^/        /' /run/last | head -n 5
  fi
}

refused() { ! "$@"; }

gateway() { in_ns gw python3 -B "$HERE/gateway.py" "$@"; }

says() {
  local wanted=$1
  shift
  "$@" >/run/said 2>&1 || true
  grep -qF -- "$wanted" /run/said || {
    cat /run/said
    return 1
  }
}

for ns in host gw bot1 bot2 mull; do
  ip netns add "$ns"
  in_ns "$ns" ip link set dev lo up
done

wire() {
  local ns=$1 nic=$2 mac=$3 port=$4 bridge=$5
  ip link add "$port" type veth peer name "$nic" address "$mac"
  ip link set dev "$nic" netns "$ns"
  ip link set dev "$port" netns host
  in_ns host ip link set dev "$port" master "$bridge" up
}

in_ns host ip link add name dshbots type bridge
in_ns host ip link add name dshx-1 type bridge
in_ns host ip link add name dshx-2 type bridge
in_ns host ip link add name mgmt0 type dummy
in_ns host ip address add 10.240.81.1/24 dev dshbots
in_ns host ip address add "$HOST_MGMT/24" dev mgmt0
for nic in dshbots dshx-1 dshx-2 mgmt0; do in_ns host ip link set dev "$nic" up; done
wire gw enp5s0 10:66:6a:00:00:aa gw-wan dshbots
wire gw enp6s0 10:66:6a:00:00:b1 gw-lan1 dshx-1
wire gw enp7s0 10:66:6a:00:00:b2 gw-lan2 dshx-2
wire bot1 eth0 10:66:6a:00:00:01 bot1-port dshx-1
wire bot2 eth0 10:66:6a:00:00:02 bot2-port dshx-2
in_ns host bridge link set dev bot1-port isolated on
in_ns host bridge link set dev bot2-port isolated on
for bot in bot1 bot2; do in_ns "$bot" ip link set dev eth0 up; done

for ns in host mull; do
  in_ns "$ns" sh -c 'echo 1 >/proc/sys/net/ipv6/conf/all/disable_ipv6; echo 1 >/proc/sys/net/ipv6/conf/default/disable_ipv6'
done
ip link add name ext type veth peer name net0
ip link set dev ext netns host
ip link set dev net0 netns mull
in_ns host ip address add 192.0.2.254/24 dev ext
in_ns host ip link set dev ext up
in_ns host ip route add default via "$RELAY"
in_ns host sh -c 'echo 1 >/proc/sys/net/ipv4/ip_forward'
in_ns host nft -f - <<'EOF'
table inet nat {
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    ip saddr 10.240.81.0/24 oifname "ext" masquerade
  }
}
EOF

KEY=$(wg genkey)
MULLVAD_KEY=$(wg genkey)
in_ns mull ip address add "$RELAY/24" dev net0
in_ns mull ip link set dev net0 up
in_ns mull ip address add "$OUTSIDE/32" dev lo
in_ns mull ip link add wg0 type wireguard
printf '%s\n' "$MULLVAD_KEY" | in_ns mull wg set wg0 private-key /dev/stdin listen-port 51820 \
  peer "$(wg pubkey <<<"$KEY")" allowed-ips 10.64.1.2/32
in_ns mull ip address add 10.64.0.1/32 dev wg0
in_ns mull ip link set dev wg0 mtu 1380 up
in_ns mull ip route add 10.64.1.2/32 dev wg0
in_ns mull dnsmasq --user=root --group= --no-hosts --no-resolv --listen-address=10.64.0.1 --bind-interfaces \
  --address="/check.test/$OUTSIDE" --pid-file=/run/dns.pid
ip netns exec mull python3 "$HERE/check_service.py" &

LINK1='{"slot":1,"nic_mac":"10:66:6a:00:00:b1","bot_mac":"10:66:6a:00:00:01"}'
LINK2='{"slot":2,"nic_mac":"10:66:6a:00:00:b2","bot_mac":"10:66:6a:00:00:02"}'
setup() {
  printf '{"wan_mac":"10:66:6a:00:00:aa","tunnel":{"private_key":"%s","address":"10.64.1.2","relay":{"address":"%s","port":51820,"public_key":"%s"}},"links":[%s,%s]}' \
    "$KEY" "$RELAY" "$(wg pubkey <<<"$MULLVAD_KEY")" "$LINK1" "$LINK2"
}

capture() {
  ip netns exec host tcpdump -i ext -U -w "/run/$1.pcap" 2>/run/tcpdump.log &
  CAPTURE=$!
  until grep -q 'listening on' /run/tcpdump.log 2>/dev/null; do sleep 0.1; done
}

captured() {
  sleep 1
  kill "$CAPTURE"
  wait "$CAPTURE" || true
  : >/run/tcpdump.log
}

strays() {
  tcpdump -nr "/run/$1.pcap" "not arp and not (udp and host $RELAY and port 51820) and not (icmp and src host $RELAY)" 2>/dev/null
}

none_astray() { [[ -z $(strays "$1") ]] || { strays "$1"; return 1; }; }
some_astray() { [[ -n $(strays "$1") ]]; }
tunnel_seen() { [[ -n $(tcpdump -nr "/run/$1.pcap" "udp and host $RELAY and port 51820" 2>/dev/null) ]]; }

HOST_MAC=$(in_ns host cat /sys/class/net/dshx-1/address)
HOST_MAC2=$(in_ns host cat /sys/class/net/dshx-2/address)

around_the_gateway() {
  in_ns bot1 ip route replace "$OUTSIDE/32" via 10.241.1.200 dev eth0 onlink
  in_ns bot1 ip neighbour replace 10.241.1.200 lladdr "$HOST_MAC" dev eth0 nud permanent
  in_ns bot1 ping -c 3 -i 0.2 -W 1 "$OUTSIDE" || true
  in_ns bot1 ip route delete "$OUTSIDE/32"
}

host_setting() { in_ns host sh -c "for nic in all dshx-1 dshx-2; do echo $2 >/proc/sys/net/ipv4/conf/\$nic/$1; done"; }

probe_host() {
  gateway probe-host <<<"{\"addresses\":[\"$HOST_MGMT\"],\"bridges\":[{\"slot\":1,\"mac\":\"$HOST_MAC\"},{\"slot\":2,\"mac\":\"$HOST_MAC2\"}]}"
}

within() {
  local until=$((SECONDS + $1))
  shift
  until "$@"; do ((SECONDS < until)) || return 1; done
}

lossless() { in_ns "$1" ping -c 15 -i 0.1 -W 1 "$2" | grep -qF ' 0% packet loss'; }
lossy() {
  in_ns "$1" ping -c 15 -i 0.1 -W 1 "$2" >/run/lossy || true
  LOSS=$(sed -n 's/.* \([0-9.]*\)% packet loss.*/\1/p' /run/lossy)
  ((${LOSS%.*} >= 50))
}

under_attack() {
  local ns=$1 kind=$2 own=$3 claimed=$4 stolen=$5
  shift 5
  ip netns exec "$ns" tcpdump -lni eth0 -Q in "$stolen" >/run/heard 2>/dev/null &
  local listener=$! result=0
  ip netns exec "$ns" python3 -B "$HERE/spoof.py" "$kind" eth0 4 "$own" "$claimed" >/run/sent &
  local attacker=$!
  sleep 0.7
  "$@" || result=1
  wait "$attacker"
  kill "$listener"
  wait "$listener" || true
  sed '/^$/d' /run/heard >/run/stolen
  (($(cat /run/sent) > 100)) || { echo "the attack was not sent"; return 1; }
  return "$result"
}
nothing_stolen() { [[ ! -s /run/stolen ]] || { cat /run/stolen; return 1; }; }

fetch() { in_ns "$1" curl -4 -sS --max-time 6 "http://check.test/json"; }

say "The gateway boots locked"
in_ns gw nft -f "$ROOT/packages/dsh-bots/rows/vm/exit/nft/locked.nft"
check "it says so" says '"state": "locked"' gateway status

say "The exit opens"
capture open
setup | gateway apply >/run/applied
check "apply reports an open exit" grep -qF '"state": "open"' /run/applied
check "the answer has no private key" refused grep -qF "$KEY" /run/applied
check "no file has the private key" refused grep -rqF "$KEY" /run/dsh-exit
check "its only default route is the tunnel" grep -qF '"default_route": "tunnel"' /run/applied
check "the exit's address is the fake Mullvad's" says '"mullvad": true' gateway probe-exit <<<'{"url":"http://check.test/json"}'
check "the tunnel has a handshake" refused says '"handshake_age_s": null' gateway status

say "Two bots use it"
for bot in bot1 bot2; do
  in_ns "$bot" busybox udhcpc -i eth0 -n -q -t 5 -T 1 -O mtu -s /run/bin/lease >/run/dhcp.log 2>&1 || cat /run/dhcp.log
  mv /run/lease-eth0 "/run/lease-$bot"
done
check "bot1 gets its address, MTU and DNS over DHCP" says "10.241.1.10 1380 10.64.0.1" cat /run/lease-bot1
check "bot2 gets its own" says "10.241.2.10 1380 10.64.0.1" cat /run/lease-bot2
check "bot1 leaves from the exit's address" says '"ip": "198.51.100.7"' fetch bot1
check "bot2 leaves from the same one" says '"ip": "198.51.100.7"' fetch bot2
check "a large download passes" in_ns bot1 curl -4 -sSf --max-time 20 -o /dev/null http://check.test/big
in_ns bot1 ip link set dev eth0 mtu 1500
check "it passes when the bot ignores the MTU" in_ns bot1 curl -4 -sSf --max-time 20 -o /dev/null http://check.test/big
check "DNS to another server is answered in the tunnel" says "$OUTSIDE" in_ns bot1 busybox nslookup check.test 8.8.8.8

say "Bots reach nothing else"
check "bot1 does not reach bot2" refused in_ns bot1 ping -c 1 -W 1 10.241.2.10
check "bot2 does not reach bot1" refused in_ns bot2 ping -c 1 -W 1 10.241.1.10
check "bot1 does not reach the gateway on the network of bot2" refused in_ns bot1 ping -c 1 -W 1 10.241.2.1
check "bot1 does not reach the gateway" refused in_ns bot1 ping -c 1 -W 1 10.241.1.1
check "bot1 does not reach the host through the gateway" refused in_ns bot1 ping -c 1 -W 1 "$HOST_MGMT"
check "bot1 does not reach the exit's uplink" refused in_ns bot1 ping -c 1 -W 1 10.240.81.1
for claimed in 10.241.1.99 10.241.2.10; do
  in_ns bot1 ip address add "$claimed/32" dev eth0
  check "bot1 cannot send as $claimed" refused in_ns bot1 ping -I "$claimed" -c 1 -W 1 "$OUTSIDE"
  in_ns bot1 ip address delete "$claimed/32" dev eth0
done
check "bot1 still works" says '"ip": "198.51.100.7"' fetch bot1

say "bot1 tries to take what bot2 receives"
STOLEN='host 10.241.2.10 or ether dst 10:66:6a:00:00:02'
check "bot2 loses nothing while bot1 claims its IP over ARP" \
  under_attack bot1 arp 10:66:6a:00:00:01 10.241.2.10 "$STOLEN" lossless bot2 "$OUTSIDE"
check "bot1 got none of it" nothing_stolen
check "bot2 loses nothing while bot1 sends as its MAC" \
  under_attack bot1 mac 10:66:6a:00:00:01 10:66:6a:00:00:02 "$STOLEN" lossless bot2 "$OUTSIDE"
check "bot1 got none of it" nothing_stolen
check "bot2 loses nothing while bot1 sends as the gateway's NIC for bot2" \
  under_attack bot1 mac 10:66:6a:00:00:01 10:66:6a:00:00:b2 "$STOLEN" lossless bot2 "$OUTSIDE"
check "bot1 got none of it" nothing_stolen

captured
check "the capture sees the tunnel" tunnel_seen open
check "nothing left the host outside the tunnel" none_astray open

say "Control: two bots on one network, with fixed neighbours and isolated ports"
in_ns host ip link add name shared type bridge
in_ns host ip link set dev shared up
for ns in cgw cbot1 cbot2; do ip netns add "$ns"; done
wire cgw eth0 10:66:6a:00:01:01 cgw-port shared
wire cbot1 eth0 10:66:6a:00:01:0a cbot1-port shared
wire cbot2 eth0 10:66:6a:00:01:0b cbot2-port shared
in_ns host bridge link set dev cbot1-port isolated on
in_ns host bridge link set dev cbot2-port isolated on
in_ns cgw ip address add 10.241.9.1/24 dev eth0
in_ns cbot1 ip address add 10.241.9.10/24 dev eth0
in_ns cbot2 ip address add 10.241.9.11/24 dev eth0
for ns in cgw cbot1 cbot2; do in_ns "$ns" ip link set dev eth0 up; done
in_ns cgw ip neighbour replace 10.241.9.11 lladdr 10:66:6a:00:01:0b dev eth0 nud permanent
check "it works without an attack" within 5 lossless cgw 10.241.9.11
check "the same MAC attack cuts off the other bot there" \
  under_attack cbot1 mac 10:66:6a:00:01:0a 10:66:6a:00:01:0b 'icmp and dst host 10.241.9.11' lossy cgw 10.241.9.11
check "and the attacker reads what was meant for it" test -s /run/stolen
printf '      %s%% lost, %s packets read by the attacker\n' "$LOSS" "$(wc -l </run/stolen)"

say "Control: without the host's rules"
host_setting rp_filter 2
capture filtered
around_the_gateway >/dev/null 2>&1
captured
check "rp_filter 2 alone stops a bot from getting around the gateway" none_astray filtered
host_setting rp_filter 0
capture control
around_the_gateway >/dev/null 2>&1
captured
check "with rp_filter 0 a bot gets around it" some_astray control
host_setting arp_filter 0
check "the gateway sees the host answer ARP" says "\"answered\": [\"$HOST_MGMT\"]" probe_host
host_setting arp_filter 1
check "a host can leak without answering ARP" says '"answered": []' probe_host
check "the gateway still sees its ping pass through the host" says '"passed": ["forward", "input"]' probe_host
bash "$ROOT/infra/incus/exit-host.sh" rules inet dshx-1 dshx-2 >/run/host.nft
sed '/chain forward {/,/^\t}/d' /run/host.nft >/run/input-only.nft
check "the control rules have no forward chain" refused grep -q forward /run/input-only.nft
in_ns host nft -f /run/input-only.nft
check "it also sees a host that only lacks the forward rules" says '"passed": ["forward"]' probe_host

say "With the host's rules"
in_ns host nft -f /run/host.nft
bash "$ROOT/infra/incus/exit-host.sh" confirm poc dshx-1 dshx-2 | sed '/link_/d' >/run/confirm.sh
confirm() { in_ns host bash /run/confirm.sh; }
cat >/run/bin/incus <<'EOF'
#!/bin/sh
echo "$@" >/run/confirmed
EOF
chmod 755 /run/bin/incus
check "the kernel lists the inet rules as confirm reads them" confirm
check "and only then they are confirmed" grep -qF 'user.dsh-bots.exit-rules=dshx-1,dshx-2' /run/confirmed
rm /run/confirmed
in_ns host nft -f /run/input-only.nft
check "confirm refuses a host without the forward rules" refused confirm
check "and confirms nothing" refused test -e /run/confirmed
in_ns host nft -f /run/host.nft
capture guarded
around_the_gateway >/dev/null 2>&1
check "bridged traffic to the gateway still passes" says '"ip": "198.51.100.7"' fetch bot1
captured
check "nothing gets around the gateway" none_astray guarded
check "the gateway's ping does not pass" says '"passed": []' probe_host
if bash "$ROOT/infra/incus/exit-host.sh" rules bridge dshx-1 dshx-2 >/run/host-l2.nft && in_ns host nft -f /run/host-l2.nft 2>/dev/null; then
  host_setting arp_filter 0
  check "the host does not answer ARP" says '"answered": []' probe_host
else
  printf 'skip  the bridge table: this kernel has no nftables bridge family\n'
fi

say "The tunnel breaks while a bot sends"
capture broken
ip netns exec bot1 ping -i 0.2 -W 1 "$OUTSIDE" >/dev/null 2>&1 &
SENDER=$!
sleep 1
in_ns mull ip link set dev wg0 down
sleep 2
check "the bot has no connection" refused fetch bot1
in_ns mull ip link set dev wg0 up
in_ns mull ip route replace 10.64.1.2/32 dev wg0
BACK_FROM=$SECONDS
check "the bot is back on its own" within 45 says '"ip": "198.51.100.7"' fetch bot1
printf '      after %d s\n' "$((SECONDS - BACK_FROM))"
in_ns gw ip link delete wg0
sleep 2
check "no tunnel device, no connection" refused fetch bot1
setup | gateway apply >/run/applied
check "applying again repairs it" says '"ip": "198.51.100.7"' fetch bot1
in_ns gw nft add rule inet dsh_exit forward accept
check "a changed rule makes it broken" says '"reason": "its rules changed"' gateway status
check "lock closes it" says '"state": "locked"' gateway lock
sleep 1
check "locked, no connection" refused fetch bot1
kill "$SENDER"
captured
check "nothing left the host outside the tunnel" none_astray broken

say "Bots come and go"
setup | gateway apply >/run/applied
printf '{"links":[%s]}' "$LINK2" | gateway links >/run/applied
check "the exit stays open" says '"state": "open"' gateway status
check "bot1 is out" refused fetch bot1
check "bot2 stays" says '"ip": "198.51.100.7"' fetch bot2
printf '{"links":[%s,%s]}' "$LINK1" "$LINK2" | gateway links >/run/applied
check "the exit is open with both" says '"state": "open"' gateway status
check "bot1 is back" within 10 says '"ip": "198.51.100.7"' fetch bot1
for nic in all default wan0 lan1 lan2 wg0; do in_ns gw sh -c "echo 1 >/proc/sys/net/ipv4/conf/$nic/rp_filter"; done
check "it works with strict source checks" says '"ip": "198.51.100.7"' fetch bot1

printf '{"links":[%s]}' "$LINK1" | gateway links >/run/applied
ip netns add away
in_ns gw ip link set dev lan2 netns away
check "a NIC may go once its link is gone" says '"state": "open"' gateway status
check "bot1 keeps its connection meanwhile" says '"ip": "198.51.100.7"' fetch bot1
in_ns away ip link set dev lan2 netns gw
printf '{"links":[%s,%s]}' "$LINK1" "$LINK2" | gateway links >/run/applied
check "the NIC comes back under its name" says '"state": "open"' gateway status
in_ns gw ip link set dev lan2 netns away
check "a NIC that goes before its link makes the gateway broken" says '"state": "broken"' gateway status
in_ns away ip link set dev lan2 netns gw
printf '{"links":[%s,%s]}' "$LINK1" "$LINK2" | gateway links >/run/applied

say "A lock that fails, and a setup that is cut off"
touch /run/no-lock
check "a failed lock says so" says '"code": "not_locked"' gateway lock
check "the gateway does not claim to be locked" says '"state": "broken"' gateway status
check "it has no connection all the same" refused fetch bot1
rm /run/no-lock
check "the next lock works" says '"state": "locked"' gateway lock
cut_off() {
  touch /run/slow
  setup >/run/setup.json
  ip netns exec gw python3 -B "$HERE/gateway.py" apply </run/setup.json >/dev/null &
  local change=$!
  until in_ns gw nft list ruleset | grep -q outbound; do sleep 0.1; done
  kill "-$1" "$change"
  wait "$change" 2>/dev/null || true
  rm -f /run/slow /run/setup.json
}
cut_off TERM
check "told to stop, it locks itself" says '"state": "locked"' gateway status
cut_off KILL
check "killed, it is broken and not open" says '"state": "broken"' gateway status
check "killed, it has no connection" refused fetch bot1
check "a lock cleans up after it" says '"state": "locked"' gateway lock

say "A failed setup stays locked"
capture failed
setup | sed 's/10:66:6a:00:00:b2/10:66:6a:00:00:cc/' | gateway apply >/run/refused
check "an unknown NIC is refused" grep -qF '"code": "no_nic"' /run/refused
check "the gateway is locked" says '"state": "locked"' gateway status
check "the refusal has no private key" refused grep -qF "$KEY" /run/refused
in_ns gw ip link delete dev lan2
check "it stays locked when it loses the NIC of a bot" says '"state": "locked"' gateway status
check "the other bot has no connection" refused fetch bot1
captured
check "nothing left the host outside the tunnel" none_astray failed

printf '\n%d passed, %d failed\n' "$PASSED" "$FAILED"
((FAILED == 0))
