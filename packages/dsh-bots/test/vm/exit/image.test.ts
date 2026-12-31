import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { MAX_LINKS, MAX_SLOT } from "../../../src/vm/host/exit/addressing"
import { GATEWAY_PROGRAM } from "../../../src/vm/host/exit/gateway"
import { TUNNEL_DNS } from "../../../src/vm/host/exit/tunnel-config"

const root = join(import.meta.dirname, "../../../../..")
const text = (path: string) => readFileSync(join(root, path), "utf8")
const files = "packages/dsh-bots/rows/vm/exit"

describe("the exit gateway's image", () => {
  const provision = text("infra/vm/provision-exit.sh")

  it("puts the program where DSH runs it", () => {
    expect(GATEWAY_PROGRAM).toBe("/opt/dsh-exit/bin/dsh-exit")
    expect(provision).toContain("TARGET=/opt/dsh-exit")
    expect(text(`${files}/bin/dsh-exit`)).toContain("/opt/dsh-exit/agent/run.py")
  })

  it("detaches a change from its caller and lets the lock end one that runs", () => {
    const dir = mkdtempSync(join(tmpdir(), "dsh-exit-bin-"))
    for (const tool of ["systemctl", "systemd-run"]) {
      writeFileSync(join(dir, tool), `#!/bin/sh\necho ${tool} "$@"\n`, { mode: 0o755 })
    }
    const ran = (command: string) =>
      spawnSync("sh", [join(root, files, "bin/dsh-exit"), command], {
        encoding: "utf8",
        env: { PATH: `${dir}:${process.env.PATH}` },
      }).stdout.trim()
    const python = "/usr/bin/python3 -I -B /opt/dsh-exit/agent/run.py"
    const detached = "systemd-run --quiet --pipe --wait --collect"
    for (const command of ["apply", "links"]) {
      const line = ran(command)
      expect(line.startsWith(`${detached} --slice=dsh-exit-change.slice `)).toBe(true)
      expect(line.endsWith(`${python} ${command}`)).toBe(true)
    }
    const [stop, lock] = ran("lock").split("\n") as [string, string]
    expect(stop).toBe("systemctl stop dsh-exit-change.slice")
    expect(lock).toBe(`${detached} ${python} lock`)
    rmSync(dir, { recursive: true })
  })

  it("fails to start DHCP when its server does not start", () => {
    const unit = text(`${files}/systemd/dsh-exit-dhcp.service`)
    expect(unit).toContain("Type=forking")
    expect(unit).not.toContain("--keep-in-foreground")
  })

  it("lets DHCP restart as often as bots come and go", () => {
    const unit = text(`${files}/systemd/dsh-exit-dhcp.service`)
    const [head] = unit.split("[Service]") as [string]
    expect(head).toContain("\nStartLimitIntervalSec=0\n")
  })

  it("checks the source of packets strictly on each NIC", () => {
    const sysctl = text(`${files}/etc/sysctl.conf`)
    for (const nic of ["all", "default", "*"]) {
      expect(sysctl).toContain(`net.ipv4.conf.${nic}.rp_filter = 1\n`)
    }
  })

  it("allows as many bots as DSH does", () => {
    const names = text(`${files}/agent/dsh_exit_gateway/names.py`)
    expect(names).toContain(`MAX_SLOT = ${MAX_SLOT}\n`)
    expect(names).toContain(`MAX_LINKS = ${MAX_LINKS}\n`)
  })

  it("uses the same DNS server in every part", () => {
    expect(text(`${files}/etc/resolv.conf`)).toContain(`nameserver ${TUNNEL_DNS}\n`)
    expect(text(`${files}/agent/dsh_exit_gateway/names.py`)).toContain(`DNS = "${TUNNEL_DNS}"`)
  })

  it("does not start its network without the lock", () => {
    expect(provision).toContain("systemctl enable dsh-exit-lock.service")
    expect(provision).toContain("systemd-networkd.service.d")
    const drop = text(`${files}/systemd/networkd-needs-lock.conf`)
    expect(drop).toContain("Requires=dsh-exit-lock.service")
    expect(drop).toContain("After=dsh-exit-lock.service")
  })

  it("has the packages the program calls", () => {
    const packages = text(`${files}/debian-packages.txt`).trim().split("\n")
    expect(packages).toEqual([
      "ca-certificates",
      "dbus",
      "dnsmasq-base",
      "iproute2",
      "nftables",
      "python3",
      "wireguard-tools",
    ])
  })
})
