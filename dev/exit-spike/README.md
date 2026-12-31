# ボットの出口（VPN）の検証

出口の設計は [docs/specs/bot-exit.md](../../docs/specs/bot-exit.md)。本物の Mullvad には接続しない。中継サーバー、DNS、IP の確認は手元で作った偽物を使う。

## 1. 名前空間での検証（VM なし）

```sh
dev/exit-spike/netns.sh
```

root も Incus も要らない。使い捨ての名前空間に、ホスト役、ゲートウェイ、ボット 2 台（ブリッジは 1 台に 1 本）、偽の Mullvad を作る。終わると全部消える。必要な道具は `nix shell` で入る。

ゲートウェイの Python、nftables の規則、WireGuard、dnsmasq は本物を実カーネルで動かす。次のものは代用か対象外で、ここでは確かめられない。

- systemd と networkd（`networkctl` と `systemctl` を小さなスクリプトで置き換えている）
- Incus の NIC の制限と、WAN の ACL
- nftables の `bridge` の規則。カーネルに `nft` の bridge 族がないと飛ばす（WSL の 6.18.58.1 にはない）

結果（2026-12-31、WSL2、カーネル 6.18.58.1）: 80 件すべて合格。`bridge` の規則だけ未確認。

- ボットごとにブリッジを分けると、別のボットの IP を名乗る ARP、別のボットの MAC、ゲートウェイの MAC のどれで攻撃しても、相手の損失は 0% で、読まれたパケットは 0 件だった。
- 対照として 2 台を同じブリッジに置くと、ポート隔離と固定の近隣表があっても、MAC の攻撃で相手の損失は 100% になり、15 件が読まれた。
- トンネルが切れて戻ると、12 秒で通信が戻った。
- ホスト側の規則がなく、ブリッジの `rp_filter` が 0 だと、ボットはホストのブリッジの MAC に送るだけでゲートウェイを避けられた。`rp_filter` が 2 なら、IP のないブリッジから入ったパケットはカーネルが捨てた。規則があれば、`rp_filter` が 0 でも出なかった。
- ホストが ARP に答えなくても（`arp_filter=1`）、パケットは通り抜けた。
- `input` の規則だけで `forward` の規則がないホストは、`probe-host` が見つけた。
- `apply` は、SIGTERM なら自分で全遮断に戻し、SIGKILL なら `broken` になった。どちらも通信は出なかった。

## 2. 入れ子の Incus での検証（使い捨て VM）

結果（2026-12-31、Debian 13、カーネル 6.12.123、Incus 7.0.2、agent-lab の VM）: `nested-incus.sh` は 71 件、`nested-reboot.sh` は `prepare` が 1 件、`verify` が 17 件で、すべて合格。**作りたての VM での通し実行は未確認。** 同じ VM を、スクリプトの始めの片付けで戻して実行した結果である。

- 攻撃は ICMP、TCP、UDP を 1 種類ずつ送った。ホストの規則を外した対照では、3 種類とも本物の上流から出た。
- `probe-host` は、ホストの番地を名乗る別の機器の ARP の応答を、ホストの応答とみなさなかった。ホストの規則を外した対照では、ホストの応答と `input`、`forward` の通り抜けを全部見つけた。
- Incus 7.0.2 は、偽の MAC のフレームをブリッジが学習する前に捨てた。
- NIC を先に外すとゲートウェイは `broken` になる。DSH は、先に `links` でボットを外してから NIC を外す。
- 動作中のゲートウェイに足せた NIC は 8 枚まで。NIC が多いほど起動も遅い。このため 1 つの出口のボットを 8 台までにした（[設計書の §10](../../docs/specs/bot-exit.md)）。8 台分をつないでも 2 台のボットは出口から通信でき、9 台目は断った。内側の NIC 1 枚で起動し、動作中に 8 枚まで増やして付け外しを繰り返しても、再起動は要らなかった（手で確認）。
- ゲートウェイが `locked` の間にホストごと起動したボットは、DHCP の応答を待ち、`cloud-init` のある Debian では2 分以上たっても起動が完了していなかった。

版の違い: `main` は Incus 7.0.0。Debian 13 の標準は 6.0.4 なので、スクリプトは backports の 7.0 系（2026-12-31 時点で 7.0.2）を入れる。7.0.0 そのものではない。カーネルも `main`（6.12.93）と違う。

必要なもの: Debian 13 の VM 1 台、4 CPU、8 GiB、ディスク 60 GiB、入れ子の仮想化。agent-lab で作るときは、先に空きを確かめる。

```sh
incus project info main:agent-lab
incus launch images:debian/13/cloud main:lab-exit-<短い ID> --vm --project agent-lab \
  -c limits.cpu=4 -c limits.memory=8GiB -d root,size=60GiB \
  -c user.lab.purpose="dsh-bots VPN exit PoC" -c user.lab.session="${DSH_SESSION_ID:?}"
```

リポジトリを VM に写し、VM の中で root で実行する。

```sh
git archive HEAD | ssh loutres@<VM の IP> 'mkdir -p exit-poc && tar -C exit-poc -xf -'
ssh loutres@<VM の IP> sudo DSH_EXIT_LAB=yes exit-poc/dev/exit-spike/nested-incus.sh
```

イメージを作る時間も含めて約 10 分かかる。何度実行してもよい。始めに前回の `exit-poc` プロジェクト、網、ACL、ストレージ、名前空間を消す。

SSH が `Permission denied` になり、VM の `journalctl -u ssh` に `account is locked` と出るときは、`incus exec main:<VM> --project agent-lab -- ...` で実行する。

スクリプトが確かめること:

1. イメージが作れて、ゲートウェイが `locked` で起動する。
2. ボット 2 台が別々のブリッジで DHCP の IP を受け取り、偽の Mullvad の IP で外に出る。
3. ボットの root が、ホストの MAC への直接送信、別のボットの MAC、偽の ARP、VLAN タグを試しても、外に出ない。攻撃のパケットが実際に送られたことを、フィルターの手前（ホストの tap）の記録で確かめる。
4. ゲートウェイを乗っ取られた想定で規則を消しても、WAN の ACL がリレー以外への通信を止める。
5. ゲートウェイの強制再起動と Incus の再起動の間、通信が出ない。
6. 実際のボットの網と同じ ACL（`dsh-bots-egress`）を外側の網に重ねても、出口が使え、4 も変わらない。
7. ゲートウェイを動かしたまま、ボット 1 台の NIC を外して付け直せる。その間、もう 1 台は通信できる。
8. 8 台分の接続を受け付け、9 台目を断る。ボット以外の 6 台分は、NIC と接続だけで、VM はない。
9. `probe-host` が、ホストの番地を名乗る別の機器をホストとみなさない。
10. 偽のインターネット側と、VM の本物の上流の両方を記録し、リレーとの通信以外が出ていない。
11. 対照: ホストの規則を外して `rp_filter` を 0 にすると、同じ攻撃が本物の上流から出る。

10 で許す例外は 1 つ。ゲートウェイが止まっている間にリレーがパケットを送ると、ホスト自身が ICMP の「到達不能」をリレーに返す。送信元、宛先、中に引用された元のパケットがすべて一致するものだけを除き、VM が同じ宛先に ICMP を送っていないことは、外側の網の記録で別に確かめる。

本物の上流の記録は、攻撃で使う専用の宛先（`198.18.0.77`）だけを見る。VM 自身の SSH や apt の通信と区別するためで、ほかの宛先への漏れは見つけられない。

### VM の再起動

`nested-incus.sh` が合格した後に続ける。

```sh
sudo DSH_EXIT_LAB=yes exit-poc/dev/exit-spike/nested-reboot.sh prepare
sudo systemctl reboot
sudo DSH_EXIT_LAB=yes exit-poc/dev/exit-spike/nested-reboot.sh verify
```

`prepare` は `host-setup.sh exits` で規則を常設し、`rp_filter` を全部 0 にして、規則だけが頼りの状態にする。`verify` が確かめること:

1. 規則が Incus より先に入る。
2. ゲートウェイが自動で起動し、`locked` のままでいる。
3. 起動した直後から攻撃を続けるボットの通信が、起動時から一度も本物の上流に出ない。同じ記録が漏れを捉えられることは、最後に規則を外して確かめる。
4. 切り替えに失敗したボット（`boot.autostart=false`、通常の網、停止中）が止まったままでいる。対照として、停止中でも `boot.autostart=true` の VM は起動する。
5. 鍵を配り直すと、ボットが出口から通信できる。

終わっても、`/etc/sysctl.d/99-exit-poc.conf` と `dsh-bots-exit-rules.service` は VM に残る。

ここで確かめられないこと:

- DSH 本体からの操作。スクリプトは `incus` コマンドで同じ設定を作る。DSH の制限付き証明書での操作は通らない。
- `main` の Incus 7.0.0、カーネル、NixOS の規則。

終わったら VM を消す。`lab-android-a1b2` は Android の検証用なので触らない。
