#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
STAGE=${STAGE:?STAGE required}
TARGET=/opt/dsh-exit
NETWORKD_DROPIN=/etc/systemd/system/systemd-networkd.service.d

mapfile -t packages <"$STAGE/debian-packages.txt"
apt-get update -q
apt-get full-upgrade -y -q
apt-get install -y -q --no-install-recommends "${packages[@]}"

install -d -m 0755 "$TARGET" "$NETWORKD_DROPIN"
cp -r "$STAGE/agent" "$STAGE/bin" "$STAGE/nft" "$TARGET/"
chown -R root:root "$TARGET"
chmod -R u=rwX,go=rX "$TARGET"
chmod 0755 "$TARGET/bin/dsh-exit"
install -m 0644 "$STAGE"/systemd/dsh-exit-* /etc/systemd/system/
install -m 0644 "$STAGE/systemd/networkd-needs-lock.conf" "$NETWORKD_DROPIN/dsh-exit.conf"
install -m 0644 "$STAGE/etc/sysctl.conf" /etc/sysctl.d/90-dsh-exit.conf
printf 'wireguard\n' >/etc/modules-load.d/dsh-exit.conf
nft -c -f "$TARGET/nft/locked.nft"

systemctl daemon-reload
systemctl enable dsh-exit-lock.service
systemctl enable systemd-networkd.service
systemctl disable apt-daily.timer apt-daily-upgrade.timer
for unit in ssh.service ssh.socket nftables.service systemd-resolved.service systemd-networkd-wait-online.service; do
  systemctl mask "$unit"
done

rm -f /etc/resolv.conf
install -m 0644 "$STAGE/etc/resolv.conf" /etc/resolv.conf
apt-get purge -y -q cloud-init
apt-get autoremove -y -q
apt-get clean
rm -rf /etc/cloud /var/lib/cloud /etc/netplan
find /etc/systemd/network -mindepth 1 -delete
rm -f /etc/network/interfaces /etc/ssh/ssh_host_*
rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/* "$STAGE"
: >/etc/machine-id
sync
