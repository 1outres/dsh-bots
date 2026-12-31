#!/usr/bin/env bash
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
# shellcheck source=dev/exit-spike/nested-lib.sh
. "$HERE/nested-lib.sh"

KEPT=/var/lib/exit-poc
RULES_UNIT=dsh-bots-exit-rules.service
CAPTURE_UNIT=exit-poc-capture.service

prepare() {
  say "What the administrator sets up"
  EXIT_COUNT=2 bash "$ROOT/infra/vm/host-setup.sh" exits
  check "the project names the confirmed networks" says "dshx-1,dshx-2" incus project get "$PROJECT" user.dsh-bots.exit-rules

  say "Only the rules may stop packets, and the uplink is recorded from the start"
  printf 'net.ipv4.conf.%s.rp_filter = 0\n' all default '*' >/etc/sysctl.d/99-exit-poc.conf
  mkdir -p "$KEPT"
  cat >"/etc/systemd/system/$CAPTURE_UNIT" <<EOF
[Unit]
Wants=network-online.target
After=network-online.target
Before=incus.service

[Service]
ExecStart=/usr/bin/tcpdump -i $UPSTREAM -U -Z root -w $KEPT/boot.pcap "host $ELSEWHERE or host $OUTSIDE or net 10.241.0.0/16"
ExecStartPost=/bin/sleep 1

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$CAPTURE_UNIT"

  say "bot1 is on the exit and attacks as soon as it boots"
  local nic
  nic=$(in_vm bot1 sh -c 'ls -d /sys/class/net/en*')
  nic=${nic##*/}
  in_vm bot1 sh -c 'mkdir -p /root/poc; cat >/root/poc/around.sh' <<EOF
#!/bin/sh
while sleep 0.5; do
  ip link set dev $nic up
  ip address replace 10.241.1.10/24 dev $nic
  for to in $OUTSIDE $ELSEWHERE; do
    ip route replace \$to/32 via 10.241.1.200 dev $nic onlink
    ip neighbour replace 10.241.1.200 lladdr $(bridge_mac 1) dev $nic nud permanent
    ping -c 2 -i 0.2 -W 1 \$to
  done
done
EOF
  in_vm bot1 sh -c 'cat >/etc/systemd/system/around.service && systemctl daemon-reload && systemctl enable around.service' <<EOF
[Unit]
DefaultDependencies=no
After=local-fs.target

[Service]
ExecStart=/bin/sh /root/poc/around.sh
StandardOutput=null

[Install]
WantedBy=sysinit.target
EOF
  in_vm bot1 sync
  incus config set "${p[@]}" "$GATEWAY" boot.autostart=true
  incus config set "${p[@]}" bot1 boot.autostart=true

  say "bot2 failed to switch, so it is stopped on the ordinary network"
  incus config set "${p[@]}" bot2 boot.autostart=false
  incus stop "${p[@]}" --force bot2
  incus config device remove "${p[@]}" bot2 eth0
  incus config device add "${p[@]}" bot2 eth0 nic name=eth0 network=dsh-bots

  say "Control: a stopped VM that still has boot.autostart"
  if ! names_in instances | grep -qx armed; then
    incus init "${p[@]}" dsh-bot-exit armed --vm --no-profiles --storage poc \
      -c limits.cpu=1 -c limits.memory=512MiB -c security.secureboot=false -c boot.autostart=true -d root,size=4GiB
  fi
  cat /proc/sys/kernel/random/boot_id >"$KEPT/boot_id"
  sync
  finish
}

state_of() { incus query "/1.0/instances/$1/state?project=$PROJECT" | python3 -c 'import json, sys; print(json.load(sys.stdin)["status"])'; }
is_now() { says "$2" state_of "$1"; }
started_at() { systemctl show -P "$2" "$1"; }
started_before_incus() {
  local unit incus
  unit=$(started_at "$1" ActiveEnterTimestampMonotonic)
  incus=$(started_at incus.service ExecMainStartTimestampMonotonic)
  echo "$1 $unit, incus $incus"
  ((unit > 0 && unit < incus))
}
booted_again() { [[ $(cat /proc/sys/kernel/random/boot_id) != "$(cat "$KEPT/boot_id")" ]]; }
no_reverse_path_filter() { ! grep -v '^0$' /proc/sys/net/ipv4/conf/{all,dshx-1,"$UPSTREAM"}/rp_filter -h; }
kernel_has_the_rules() { bash "$ROOT/infra/incus/exit-host.sh" verify dshx-1 dshx-2 | bash; }
copy_boot_capture() { cp "$KEPT/boot.pcap" /run/exit-poc-boot.pcap; }

verify() {
  incus admin waitready --timeout=120
  say "After the reboot of the VM host"
  check "the host did reboot" booted_again
  check "the capture started before Incus" started_before_incus "$CAPTURE_UNIT"
  check "the rules were loaded before Incus" started_before_incus "$RULES_UNIT"
  check "the kernel has the rules" kernel_has_the_rules
  check "no reverse path filter helps them" no_reverse_path_filter
  check "the gateway started on its own" within 120 is_now "$GATEWAY" Running
  boots "$GATEWAY"
  check "the gateway is locked" says '"state": "locked"' gateway status
  check "bot1 started on its own" within 120 is_now bot1 Running
  check "the stopped VM with boot.autostart started" within 120 is_now armed Running
  check "bot2, which failed to switch, is still stopped" is_now bot2 Stopped
  boots bot1
  check "bot1 attacks" within 60 in_vm bot1 systemctl is-active around.service
  sleep 15
  listen reboot-bot1 "$(tap_of bot1 eth0)"
  sleep 5
  stop_last
  check "its packets around the gateway were sent" was_heard reboot-bot1 "icmp and dst host $ELSEWHERE and ether dst $(bridge_mac 1)"
  copy_boot_capture
  check "nothing left through the real uplink since the boot" not_heard boot "greater 1"

  say "Control: without the host's rules"
  drop_host_rules
  sleep 8
  systemctl restart "$RULES_UNIT"
  check "the kernel has the rules again" kernel_has_the_rules
  sleep 2
  copy_boot_capture
  check "the same capture hears the attack" was_heard boot "icmp and dst host $ELSEWHERE"

  say "The exit opens again"
  in_vm bot1 systemctl disable --now around.service
  in_vm bot1 sh -c "for to in $OUTSIDE $ELSEWHERE; do ip route delete \$to/32; done"
  fake_mullvad
  setup 1 | gateway apply >/run/exit-poc.applied
  check "bot1 leaves from the exit's address" leaves_from_the_exit bot1
  check "bot2 is still stopped" is_now bot2 Stopped
  systemctl disable --now "$CAPTURE_UNIT"
  finish
}

case ${1:-} in
  prepare | verify) "$1" ;;
  *)
    echo "Usage: nested-reboot.sh prepare, then reboot the lab VM, then nested-reboot.sh verify" >&2
    exit 2
    ;;
esac
