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

結果（2026-12-31、WSL2、カーネル 6.18.58.1）: 74 件すべて合格。`bridge` の規則だけ未確認。

- ボットごとにブリッジを分けると、別のボットの IP を名乗る ARP、別のボットの MAC、ゲートウェイの MAC のどれで攻撃しても、相手の損失は 0% で、読まれたパケットは 0 件だった。
- 対照として 2 台を同じブリッジに置くと、ポート隔離と固定の近隣表があっても、MAC の攻撃で相手の損失は 100% になり、15 件が読まれた。
- トンネルが切れて戻ると、12 秒で通信が戻った。
- ホスト側の規則がなく、ブリッジの `rp_filter` が 0 だと、ボットはホストのブリッジの MAC に送るだけでゲートウェイを避けられた。`rp_filter` が 2 なら、IP のないブリッジから入ったパケットはカーネルが捨てた。規則があれば、`rp_filter` が 0 でも出なかった。
- ホストが ARP に答えなくても（`arp_filter=1`）、パケットは通り抜けた。
- `input` の規則だけで `forward` の規則がないホストは、`probe-host` が見つけた。
- `apply` は、SIGTERM なら自分で全遮断に戻し、SIGKILL なら `broken` になった。どちらも通信は出なかった。

## 2. 入れ子の Incus での検証（使い捨て VM）

**まだ一度も実行していない。** agent-lab が満杯（2026-12-31 14 時台に VM 8/8、CPU 24/24）で、VM を作れなかった。構文と shellcheck だけ確かめた。初回は直しながら進める前提で使う。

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

スクリプトが確かめること:

1. イメージが作れて、ゲートウェイが `locked` で起動する。
2. ボット 2 台が別々のブリッジで DHCP の IP を受け取り、偽の Mullvad の IP で外に出る。
3. ボットの root が、ホストの MAC への直接送信、別のボットの MAC、偽の ARP、VLAN タグを試しても、外に出ない。攻撃のパケットが実際に送られたことを、フィルターの手前（ホストの tap）の記録で確かめる。
4. ゲートウェイを乗っ取られた想定で規則を消しても、WAN の ACL がリレー以外への通信を止める。
5. ゲートウェイの強制再起動と Incus の再起動の間、通信が出ない。
6. 偽のインターネット側と、VM の本物の上流の両方を記録し、リレー宛て以外が出ていない。
7. 対照: ホストの規則を外して `rp_filter` を 0 にすると、同じ攻撃が本物の上流から出る。

本物の上流の記録は、攻撃で使う専用の宛先（`198.18.0.77`）だけを見る。VM 自身の SSH や apt の通信と区別するためで、ほかの宛先への漏れは見つけられない。

スクリプトにないので手で行うこと:

- VM 自体の再起動。規則は `nft -f` で入れているだけなので、再起動すると消える。`main` では NixOS の設定が起動時に入れる。
- 切り替えに失敗したボットが、ホストの再起動後も止まっていること（`boot.autostart`）。
- ゲートウェイが動いたままの NIC の追加と取り外し。

終わったら VM を消す。`lab-android-a1b2` は Android の検証用なので触らない。
