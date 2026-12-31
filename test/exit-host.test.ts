import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { parse } from "yaml"

const script = join(import.meta.dirname, "../infra/incus/exit-host.sh")
const empty = mkdtempSync(join(tmpdir(), "exit-host-"))
afterAll(() => rmSync(empty, { recursive: true, force: true }))
for (const tool of ["incus", "nft", "ip", "sudo"]) {
  writeFileSync(join(empty, tool), `#!/bin/sh\necho ran >>"${empty}/ran"\n`, { mode: 0o755 })
}

const run = (...args: string[]) =>
  spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${empty}:${process.env.PATH}` },
  })
const printed = (...args: string[]) => {
  const result = run(...args)
  expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

describe("infra/incus/exit-host.sh", () => {
  it("prints rules that cut the host off from the exit networks", () => {
    expect(printed("rules", "inet", "dshx-1", "dshx-2")).toBe(
      [
        "table inet dsh_exit_host",
        "delete table inet dsh_exit_host",
        "table inet dsh_exit_host {",
        "\tchain input {",
        "\t\ttype filter hook input priority -300; policy accept;",
        '\t\tiifname { "dshx-1", "dshx-2" } drop',
        "\t}",
        "\tchain forward {",
        "\t\ttype filter hook forward priority -300; policy accept;",
        '\t\tiifname "dshx-1" oifname != "dshx-1" drop',
        '\t\toifname "dshx-1" iifname != "dshx-1" drop',
        '\t\tiifname "dshx-2" oifname != "dshx-2" drop',
        '\t\toifname "dshx-2" iifname != "dshx-2" drop',
        "\t}",
        "\tchain output {",
        "\t\ttype filter hook output priority -300; policy accept;",
        '\t\toifname { "dshx-1", "dshx-2" } drop',
        "\t}",
        "}",
        "",
      ].join("\n"),
    )
    const link = printed("rules", "bridge", "dshx-1")
    expect(link).toContain('\t\tmeta ibrname { "dshx-1" } drop')
    expect(link).toContain('\t\tmeta obrname { "dshx-1" } drop')
  })

  it("prints the same rules for NixOS without replacing the whole ruleset", () => {
    const nix = printed("nixos", "dshx-1")
    expect(nix).toContain("networking.nftables.tables.dsh_exit_host_l2 = {")
    expect(nix).toContain("networking.nftables.tables.dsh_exit_host = {")
    expect(nix).not.toMatch(/nftables\.ruleset|flush/)
    for (const family of ["inet", "bridge"]) {
      const rules = printed("rules", family, "dshx-1").split("\n")
      const drops = rules.filter((line) => line.endsWith(" drop")).map((line) => line.trim())
      for (const drop of drops) expect(nix).toContain(drop)
    }
  })

  it("prints commands that keep the networks the project already has", () => {
    const text = printed("networks", "dsh-bots", "dsh-bots,other", "dshx-1", "dshx-2")
    expect(text).toContain(
      "incus network create dshx-1 --type=bridge ipv4.address=none ipv6.address=none ipv4.dhcp=false ipv6.dhcp=false dns.mode=none </dev/null\n",
    )
    expect(text).toContain("restricted.networks.access=dsh-bots,other,dshx-1,dshx-2")
    expect(text).toContain("user.dsh-bots.exit-networks=dshx-1,dshx-2")
  })

  it("prints a network of its own for each phone, apart from those for bots", () => {
    const text = printed("phones", "dsh-bots", "dsh-bots,dshx-1", "dshp-41", "dshp-42")
    expect(text).toContain(
      "incus network create dshp-41 --type=bridge ipv4.address=none ipv6.address=none ipv4.dhcp=false ipv6.dhcp=false dns.mode=none </dev/null\n",
    )
    expect(text).toContain("restricted.networks.access=dsh-bots,dshx-1,dshp-41,dshp-42")
    expect(text).toContain("user.dsh-bots.phone-networks=dshp-41,dshp-42")
    expect(text).not.toContain("exit-networks")
  })

  it("prints both ends of a VXLAN tunnel that carries each VLAN on its own", () => {
    expect(printed("vxlan", "host", "100.64.0.1", "100.64.0.2", "dshp-41", "dshp-42")).toBe(
      ["41", "42"]
        .map(
          (vlan) =>
            `incus network set dshp-${vlan} tunnel.dsh.protocol=vxlan tunnel.dsh.id=${vlan} tunnel.dsh.port=4789 tunnel.dsh.local=100.64.0.1 tunnel.dsh.remote=100.64.0.2 </dev/null\n`,
        )
        .join(""),
    )
    const phones = printed("vxlan", "phones", "100.64.0.2", "100.64.0.1", "eth1", "dshp-41")
    expect(phones).toContain("ip link add link eth1 name eth1.41 type vlan id 41\n")
    expect(phones).toContain(
      "ip link add dshv-41 type vxlan id 41 local 100.64.0.2 remote 100.64.0.1 dstport 4789\n",
    )
    for (const nic of ["dshp-41", "eth1.41", "dshv-41"]) {
      expect(phones).toContain(`ip link set dev ${nic} addrgenmode none\n`)
    }
    expect(phones).not.toMatch(/ip addr(?:ess)? add/)
  })

  it("shows the rules in the kernel without confirming them", () => {
    expect(printed("networks", "dsh-bots", "dsh-bots", "dshx-1")).not.toContain("exit-rules")
    expect(printed("show")).toBe(
      "nft list table inet dsh_exit_host\nnft list table bridge dsh_exit_host_l2\n",
    )
  })

  describe("what confirm prints", () => {
    const names = ["dshx-1", "dshx-2"]
    const whole = {
      inet: printed("rules", "inet", ...names),
      bridge: printed("rules", "bridge", ...names),
    }
    function confirmed(rules: { inet?: string; bridge?: string }) {
      const dir = mkdtempSync(join(tmpdir(), "exit-confirm-"))
      for (const family of ["inet", "bridge"] as const) {
        const text = rules[family]
        if (text !== undefined) writeFileSync(join(dir, family), text)
      }
      writeFileSync(join(dir, "nft"), `#!/bin/sh\nexec cat "${dir}/$3"\n`, { mode: 0o755 })
      writeFileSync(join(dir, "incus"), `#!/bin/sh\necho "$@" >>"${dir}/set"\n`, { mode: 0o755 })
      const ran = spawnSync("bash", {
        input: printed("confirm", "dsh-bots", ...names),
        encoding: "utf8",
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      })
      const set = existsSync(join(dir, "set")) ? readFileSync(join(dir, "set"), "utf8") : ""
      rmSync(dir, { recursive: true })
      return { status: ran.status, set, stderr: ran.stderr }
    }

    it("confirms rules that name every network", () => {
      expect(confirmed(whole)).toMatchObject({
        status: 0,
        set: "project set dsh-bots user.dsh-bots.exit-rules=dshx-1,dshx-2\n",
      })
    })

    it.each([
      ["no table", {}],
      ["no bridge table", { inet: whole.inet }],
      ["no inet table", { bridge: whole.bridge }],
      ["one network only", { ...whole, inet: printed("rules", "inet", "dshx-1") }],
      [
        "one network only on the bridge",
        { ...whole, bridge: printed("rules", "bridge", "dshx-1") },
      ],
      ["no forward rules", { ...whole, inet: whole.inet.replace(/.*oifname != .*\n/g, "") }],
      ["rules that accept", { ...whole, inet: whole.inet.replaceAll(" drop", " accept") }],
      [
        "bridge rules that accept",
        { ...whole, bridge: whole.bridge.replaceAll(" drop", " accept") },
      ],
    ])("sets nothing with %s", (_what, rules) => {
      const result = confirmed(rules)
      expect(result.status).not.toBe(0)
      expect(result.set).toBe("")
      expect(result.stderr).not.toBe("")
    })
  })

  it("lets a gateway reach two relays while its key changes", () => {
    const text = printed("relay-acl", "tokyo", "10.240.81.1", "192.0.2.1:51820", "192.0.2.9:443")
    const [, body] = /<<'ACL'\n([\s\S]*)\nACL\n/.exec(text) as unknown as [string, string]
    const { egress } = parse(body) as {
      egress: { destination: string; destination_port: string }[]
    }
    expect(egress.map((rule) => `${rule.destination} ${rule.destination_port}`)).toEqual([
      "192.0.2.1/32 51820",
      "192.0.2.9/32 443",
      "10.240.81.1/32,255.255.255.255/32 67",
    ])
  })

  it("prints an ACL that lets a gateway reach only its relay and DHCP", () => {
    const text = printed("relay-acl", "tokyo", "10.240.81.1", "192.0.2.1:51820")
    expect(text).toContain(
      "incus network acl show dsh-exit-tokyo >/dev/null 2>&1 || incus network acl create dsh-exit-tokyo </dev/null\n",
    )
    const [, body] = /<<'ACL'\n([\s\S]*)\nACL\n/.exec(text) as unknown as [string, string]
    const acl = parse(body)
    expect(acl.ingress).toEqual([])
    expect(acl.egress).toEqual([
      {
        action: "allow",
        state: "enabled",
        protocol: "udp",
        destination: "192.0.2.1/32",
        destination_port: "51820",
      },
      {
        action: "allow",
        state: "enabled",
        protocol: "udp",
        destination: "10.240.81.1/32,255.255.255.255/32",
        destination_port: "67",
      },
    ])
  })

  describe("printed incus commands piped to bash", () => {
    function piped(text: string) {
      const dir = mkdtempSync(join(tmpdir(), "exit-piped-"))
      writeFileSync(
        join(dir, "incus"),
        `#!/bin/sh
echo "$@" >>"${dir}/ran"
case "$*" in
  "network acl show "*) exit 1 ;;
  "network create "* | "network acl create "* | "network acl edit "*) cat >>"${dir}/read" ;;
esac
`,
        { mode: 0o755 },
      )
      const ran = spawnSync("bash", {
        input: text,
        encoding: "utf8",
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
      })
      expect(ran.status, ran.stderr).toBe(0)
      const lines = readFileSync(join(dir, "ran"), "utf8").trimEnd().split("\n")
      const read = readFileSync(join(dir, "read"), "utf8")
      rmSync(dir, { recursive: true })
      return { commands: lines, read }
    }

    it("creates every network and then allows them", () => {
      const { commands, read } = piped(
        printed("networks", "dsh-bots", "dsh-bots", "dshx-1", "dshx-2"),
      )
      expect(commands.map((line) => line.split(" ").slice(0, 3).join(" "))).toEqual([
        "network create dshx-1",
        "network create dshx-2",
        "project set dsh-bots",
      ])
      expect(read).toBe("")
    })

    it("creates the ACL and gives its body to the edit only", () => {
      const { commands, read } = piped(
        printed("relay-acl", "tokyo", "10.240.81.1", "192.0.2.1:51820"),
      )
      expect(commands).toEqual([
        "network acl show dsh-exit-tokyo",
        "network acl create dsh-exit-tokyo",
        "network acl edit dsh-exit-tokyo",
      ])
      expect(parse(read).ingress).toEqual([])
    })
  })

  it("only prints", () => {
    printed("show")
    printed("confirm", "dsh-bots", "dshx-1")
    printed("relay-acl", "tokyo", "10.240.81.1", "192.0.2.1:51820")
    printed("networks", "dsh-bots", "dsh-bots", "dshx-1")
    printed("nixos", "dshx-1")
    printed("phones", "dsh-bots", "dsh-bots", "dshp-41")
    printed("vxlan", "host", "10.0.0.1", "10.0.0.2", "dshp-41")
    printed("vxlan", "phones", "10.0.0.2", "10.0.0.1", "eth1", "dshp-41")
    expect(() => readFileSync(join(empty, "ran"))).toThrow(/ENOENT/)
  })

  it.each([
    ["no command", []],
    ["a phone's network without its VLAN", ["phones", "p", "n", "dshx-1"]],
    ["a VLAN that cannot be", ["phones", "p", "n", "dshp-4095"]],
    ["a VLAN with a leading zero", ["phones", "p", "n", "dshp-041"]],
    ["a tunnel without an end", ["vxlan", "host", "10.0.0.1", "dshp-41"]],
    ["an unknown end of a tunnel", ["vxlan", "both", "10.0.0.1", "10.0.0.2", "dshp-41"]],
    ["a trunk that cannot be", ["vxlan", "phones", "10.0.0.1", "10.0.0.2", "eth1;x", "dshp-41"]],
    ["an unknown command", ["apply", "dshx-1"]],
    ["no network", ["rules", "inet"]],
    ["an unknown family", ["rules", "ip", "dshx-1"]],
    ["a name that is not an interface name", ["rules", "inet", 'x" accept']],
    ["a name that is too long", ["rules", "inet", "dshx-12345678901"]],
    ["a network given twice", ["rules", "inet", "dshx-1", "dshx-1"]],
    ["an exit id that cannot name an ACL", ["relay-acl", "To kyo", "10.0.0.1", "192.0.2.1:1"]],
    ["a relay by name", ["relay-acl", "tokyo", "10.0.0.1", "relay.example:51820"]],
    ["a relay without a port", ["relay-acl", "tokyo", "10.0.0.1", "192.0.2.1"]],
    ["a port out of range", ["relay-acl", "tokyo", "10.0.0.1", "192.0.2.1:70000"]],
  ])("refuses %s", (_what, args) => {
    const result = run(...args)
    expect(result.status).toBe(2)
    expect(result.stdout).toBe("")
  })
})
