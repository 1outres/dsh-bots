#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat >&2 <<EOF
exit-host.sh: $1
Prints what the administrator of a VM host adds for the exits of bots. It changes nothing.
Usage:
  exit-host.sh rules inet|bridge <exit network>...        an nftables table for nft -f
  exit-host.sh nixos <exit network>...                    the same tables for a NixOS config
  exit-host.sh networks <project> <networks now> <exit network>...
                                                          incus commands; <networks now> is the
                                                          project's restricted.networks.access
  exit-host.sh phones <project> <networks now> dshp-<vlan>...
                                                          incus commands: one network for each phone's
                                                          VLAN; name every phone network of the project
  exit-host.sh vxlan host <local ip> <remote ip> dshp-<vlan>...
                                                          an example of a tunnel, for the VM host: incus
                                                          commands that end it on the phones' networks
  exit-host.sh vxlan phones <local ip> <remote ip> <trunk nic> dshp-<vlan>...
                                                          the other end: ip commands for the machine
                                                          that has the phones' VLANs on its trunk
  exit-host.sh show                                       nft commands: the rules in the kernel, to read
  exit-host.sh confirm <project> <exit network>...        a script for bash: when the kernel has the
                                                          rules of every network, it tells DSH so
  exit-host.sh verify <exit network>...                   a script for bash: it fails when the kernel
                                                          lacks a rule, and changes nothing
  exit-host.sh relay-acl <exit id> <uplink gateway> <relay ip>:<port>...
                                                          incus commands: the ACL of one exit's uplink;
                                                          two relays while its key changes
EOF
  exit 2
}

check_networks() {
  (($#)) || usage "no exit network given"
  local name seen=" "
  for name in "$@"; do
    [[ $name =~ ^[a-z][a-z0-9-]{0,14}$ ]] || usage "a network name must have 1 to 15 of a-z, 0-9 and -"
    [[ $seen != *" $name "* ]] || usage "the network $name is given twice"
    seen+="$name "
  done
}

joined() {
  local IFS=,
  printf '%s' "$*"
}

quoted_set() {
  local name text=""
  for name in "$@"; do text+="${text:+, }\"$name\""; done
  printf '{ %s }' "$text"
}

chain() {
  local hook=$1
  shift
  printf '\tchain %s {\n\t\ttype filter hook %s priority -300; policy accept;\n' "$hook" "$hook"
  printf '\t\t%s\n' "$@"
  printf '\t}\n'
}

inet_chains() {
  local set name forward=()
  set=$(quoted_set "$@")
  for name in "$@"; do
    forward+=("iifname \"$name\" oifname != \"$name\" drop" "oifname \"$name\" iifname != \"$name\" drop")
  done
  chain input "iifname $set drop"
  chain forward "${forward[@]}"
  chain output "oifname $set drop"
}

bridge_chains() {
  local set
  set=$(quoted_set "$@")
  chain input "meta ibrname $set drop"
  chain output "meta obrname $set drop"
}

print_rules() {
  local family=${1:-} table
  case $family in
    inet) table="inet dsh_exit_host" ;;
    bridge) table="bridge dsh_exit_host_l2" ;;
    *) usage "the family is inet or bridge" ;;
  esac
  shift
  check_networks "$@"
  printf 'table %s\ndelete table %s\ntable %s {\n' "$table" "$table" "$table"
  "${family}_chains" "$@"
  printf '}\n'
}

nixos_table() {
  local name=$1 family=$2
  shift 2
  printf "networking.nftables.tables.%s = {\n  family = \"%s\";\n  content = ''\n" "$name" "$family"
  "${family}_chains" "$@"
  printf "  '';\n};\n"
}

print_nixos() {
  check_networks "$@"
  nixos_table dsh_exit_host_l2 bridge "$@"
  nixos_table dsh_exit_host inet "$@"
}

check_project() {
  [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || usage "that is not a project name"
}

check_phone_networks() {
  check_networks "$@"
  local name
  for name in "$@"; do
    [[ $name =~ ^dshp-([1-9][0-9]{0,3})$ ]] && ((BASH_REMATCH[1] <= 4094)) && continue
    usage "the network of a phone is dshp- and its VLAN, 1 to 4094"
  done
}

print_bridges() {
  local name
  for name in "$@"; do
    printf 'incus network create %s --type=bridge ipv4.address=none ipv6.address=none ipv4.dhcp=false ipv6.dhcp=false dns.mode=none </dev/null\n' "$name"
  done
}

print_phones() {
  (($# >= 2)) || usage "phones needs the project and the networks it may use now"
  local project=$1 now=$2
  shift 2
  check_project "$project"
  [[ $now =~ ^[A-Za-z0-9._,-]+$ ]] || usage "that is not a list of networks"
  check_phone_networks "$@"
  print_bridges "$@"
  printf 'incus project set %s restricted.networks.access=%s user.dsh-bots.phone-networks=%s\n' \
    "$project" "$now,$(joined "$@")" "$(joined "$@")"
}

VXLAN_PORT=4789

vxlan_host() {
  local here=$1 there=$2 name
  shift 2
  check_phone_networks "$@"
  for name in "$@"; do
    printf 'incus network set %s tunnel.dsh.protocol=vxlan tunnel.dsh.id=%s tunnel.dsh.port=%s tunnel.dsh.local=%s tunnel.dsh.remote=%s </dev/null\n' \
      "$name" "${name#dshp-}" "$VXLAN_PORT" "$here" "$there"
  done
}

vxlan_phones() {
  (($# >= 3)) || usage "vxlan phones needs the trunk NIC"
  local here=$1 there=$2 trunk=$3 name vlan nic
  shift 3
  [[ $trunk =~ ^[a-z][a-z0-9]{0,9}$ ]] || usage "the trunk NIC must have 1 to 10 of a-z and 0-9"
  check_phone_networks "$@"
  for name in "$@"; do
    vlan=${name#dshp-}
    printf 'ip link add %s type bridge\n' "$name"
    printf 'ip link add link %s name %s.%s type vlan id %s\n' "$trunk" "$trunk" "$vlan" "$vlan"
    printf 'ip link add dshv-%s type vxlan id %s local %s remote %s dstport %s\n' \
      "$vlan" "$vlan" "$here" "$there" "$VXLAN_PORT"
    for nic in "$name" "$trunk.$vlan" "dshv-$vlan"; do printf 'ip link set dev %s addrgenmode none\n' "$nic"; done
    for nic in "$trunk.$vlan" "dshv-$vlan"; do printf 'ip link set dev %s master %s\n' "$nic" "$name"; done
    for nic in "$trunk.$vlan" "dshv-$vlan" "$name"; do printf 'ip link set dev %s up\n' "$nic"; done
  done
}

print_vxlan() {
  local end=${1:-}
  [[ $end == host || $end == phones ]] || usage "a tunnel's end is host or phones"
  (($# >= 3)) || usage "vxlan needs the address of this end and of the other one"
  check_ipv4 "$2" "the address of this end"
  check_ipv4 "$3" "the address of the other end"
  "vxlan_$end" "${@:2}"
}

print_networks() {
  (($# >= 2)) || usage "networks needs the project and the networks it may use now"
  local project=$1 now=$2
  shift 2
  check_project "$project"
  [[ $now =~ ^[A-Za-z0-9._,-]+$ ]] || usage "that is not a list of networks"
  check_networks "$@"
  print_bridges "$@"
  printf 'incus project set %s restricted.networks.access=%s user.dsh-bots.exit-networks=%s\n' \
    "$project" "$now,$(joined "$@")" "$(joined "$@")"
}

print_check() {
  local label=$1 project=$2
  shift 2
  cat <<EOF
bash -euo pipefail <<'$label'
input=\$(nft list chain inet dsh_exit_host input)
forward=\$(nft list chain inet dsh_exit_host forward)
output=\$(nft list chain inet dsh_exit_host output)
link_input=\$(nft list chain bridge dsh_exit_host_l2 input)
link_output=\$(nft list chain bridge dsh_exit_host_l2 output)
need() {
  grep -qE -- "\$2" <<<"\$1" || {
    echo "Nothing was confirmed: the kernel has no rule like: \$2" >&2
    exit 1
  }
}
for net in $*; do
  need "\$input" "iifname .*\"\$net\".* drop\$"
  need "\$forward" "iifname \"\$net\" oifname != \"\$net\" drop\$"
  need "\$forward" "oifname \"\$net\" iifname != \"\$net\" drop\$"
  need "\$output" "oifname .*\"\$net\".* drop\$"
  need "\$link_input" "meta ibrname .*\"\$net\".* drop\$"
  need "\$link_output" "meta obrname .*\"\$net\".* drop\$"
done
EOF
  [[ -z $project ]] || printf 'incus project set %s user.dsh-bots.exit-rules=%s </dev/null\n' "$project" "$(joined "$@")"
  printf '%s\n' "$label"
}

print_confirm() {
  (($#)) || usage "confirm needs the project"
  local project=$1
  shift
  check_project "$project"
  check_networks "$@"
  print_check CONFIRM "$project" "$@"
}

print_verify() {
  check_networks "$@"
  print_check VERIFY "" "$@"
}

print_show() {
  (($# == 0)) || usage "show takes no arguments"
  printf 'nft list table inet dsh_exit_host\nnft list table bridge dsh_exit_host_l2\n'
}

check_ipv4() {
  local octet octets
  [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || usage "$2 is not an IPv4 address"
  IFS=. read -ra octets <<<"$1"
  for octet in "${octets[@]}"; do ((10#$octet <= 255)) || usage "$2 is not an IPv4 address"; done
}

relay_rule() {
  local relay=${1%:*} port=${1##*:}
  [[ $1 == *:* && $port =~ ^[1-9][0-9]{0,4}$ ]] || usage "the relay needs a port"
  ((port <= 65535)) || usage "the relay needs a port"
  check_ipv4 "$relay" "the relay"
  cat <<EOF
- action: allow
  state: enabled
  protocol: udp
  destination: $relay/32
  destination_port: "$port"
EOF
}

print_relay_acl() {
  (($# >= 3)) || usage "relay-acl needs the exit, the uplink's gateway and the relay"
  local exit_id=$1 uplink=$2 acl="dsh-exit-$1" relay rules=""
  shift 2
  [[ $exit_id =~ ^[a-z]([a-z0-9-]{0,29}[a-z0-9])?$ ]] || usage "that is not an exit's id"
  check_ipv4 "$uplink" "the uplink's gateway"
  for relay in "$@"; do rules+=$(relay_rule "$relay")$'\n'; done
  printf 'incus network acl show %s >/dev/null 2>&1 || incus network acl create %s </dev/null\n' "$acl" "$acl"
  cat <<EOF
incus network acl edit $acl <<'ACL'
description: "The uplink of the exit $exit_id: its relay and DHCP only"
egress:
$rules- action: allow
  state: enabled
  protocol: udp
  destination: $uplink/32,255.255.255.255/32
  destination_port: "67"
ingress: []
config: {}
ACL
EOF
}

command=${1:-}
(($# == 0)) || shift
case $command in
  rules) print_rules "$@" ;;
  nixos) print_nixos "$@" ;;
  networks) print_networks "$@" ;;
  phones) print_phones "$@" ;;
  vxlan) print_vxlan "$@" ;;
  show) print_show "$@" ;;
  confirm) print_confirm "$@" ;;
  verify) print_verify "$@" ;;
  relay-acl) print_relay_acl "$@" ;;
  *) usage "unknown command ${command:-(none)}" ;;
esac
