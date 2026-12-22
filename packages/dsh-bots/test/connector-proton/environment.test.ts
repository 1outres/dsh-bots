import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  BRIDGE_ARGUMENTS,
  bridgeArguments,
  bridgeEnvironment,
} from "../../src/connector-proton/host/bridge/environment"
import {
  checkBridge,
  checkHost,
  type HostCheckDeps,
} from "../../src/connector-proton/host/bridge/host-check"
import { privateDirectory } from "../../src/connector-proton/host/bridge/install"
import { preparePassStore, stopAgent } from "../../src/connector-proton/host/bridge/keychain"
import {
  bridgeLayout,
  prepareLayout,
  SOCKET_PATH_LIMIT,
} from "../../src/connector-proton/host/bridge/layout"
import {
  type CommandResult,
  createProcessRunner,
} from "../../src/connector-proton/host/bridge/process"
import { fakeKeychainTools } from "./support/tools"

const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}
const never = () => new AbortController().signal
const mode = (path: string) => statSync(path).mode & 0o777

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "proton-env-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const uid = process.getuid?.() ?? 0

describe("the Bridge layout", () => {
  it("keeps every directory under proton-bridge/ and private", async () => {
    const layout = bridgeLayout(root, {})
    await prepareLayout(layout, uid)
    expect(layout.root).toBe(join(root, "proton-bridge"))
    for (const name of ["home", "gnupg", "pass", "config", "data", "cache", "tmp"] as const) {
      expect(layout[name]).toBe(join(root, "proton-bridge", name))
      expect(mode(layout[name])).toBe(0o700)
    }
    expect(mode(layout.root)).toBe(0o700)
    expect(layout.serverConfig).toBe(
      join(root, "proton-bridge", "config", "protonmail", "bridge-v3", "grpcServerConfig.json"),
    )
    expect(mode(join(layout.config, "protonmail", "bridge-v3"))).toBe(0o700)
  })

  it("puts the socket under XDG_RUNTIME_DIR when the data path is too long", async () => {
    const deep = join(root, "x".repeat(80))
    const runtime = join(root, "run")
    mkdirSync(runtime, { mode: 0o700 })
    const layout = bridgeLayout(deep, { runtimeDir: runtime })
    expect(Buffer.byteLength(join(deep, "proton-bridge", "tmp", "bridge0000"))).toBeGreaterThan(
      SOCKET_PATH_LIMIT,
    )
    expect(layout.tmp.startsWith(join(runtime, "dsh-proton-bridge-"))).toBe(true)
    expect(Buffer.byteLength(join(layout.tmp, "bridge0000"))).toBeLessThanOrEqual(SOCKET_PATH_LIMIT)
    expect(bridgeLayout(deep, { runtimeDir: runtime }).tmp).toBe(layout.tmp)
    await prepareLayout(layout, uid)
    expect(mode(layout.tmp)).toBe(0o700)
  })

  it("refuses a long data path when there is no XDG_RUNTIME_DIR, and never uses /tmp", async () => {
    const deep = join(root, "x".repeat(80))
    const layout = bridgeLayout(deep, {})
    expect(layout.tmp.startsWith("/tmp/dsh-proton")).toBe(false)
    await expect(prepareLayout(layout, uid)).rejects.toThrow(
      `the path ${join(deep, "proton-bridge", "tmp")} is too long for the socket of Proton Mail Bridge, and XDG_RUNTIME_DIR is not set; use a shorter DSH home or set XDG_RUNTIME_DIR`,
    )
  })

  it("refuses an XDG_RUNTIME_DIR that is not ours or not private", async () => {
    const deep = join(root, "x".repeat(80))
    const runtime = join(root, "run")
    mkdirSync(runtime, { mode: 0o755 })
    chmodSync(runtime, 0o755)
    await expect(prepareLayout(bridgeLayout(deep, { runtimeDir: runtime }), uid)).rejects.toThrow(
      `XDG_RUNTIME_DIR ${runtime} is open to other users`,
    )
    chmodSync(runtime, 0o700)
    await expect(
      prepareLayout(bridgeLayout(deep, { runtimeDir: runtime }), uid + 1),
    ).rejects.toThrow(`XDG_RUNTIME_DIR ${runtime} does not belong to this user`)
  })

  it("refuses a private directory that another user owns", async () => {
    await expect(privateDirectory(join(root, "mine"), uid + 1)).rejects.toThrow(
      `${join(root, "mine")} does not belong to this user`,
    )
  })
})

describe("the Bridge environment", () => {
  const layout = bridgeLayout("/data", {})

  it("has only the listed variables", () => {
    expect(bridgeEnvironment(layout, { path: "/usr/bin:/bin" })).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/data/proton-bridge/home",
      GNUPGHOME: "/data/proton-bridge/gnupg",
      PASSWORD_STORE_DIR: "/data/proton-bridge/pass",
      XDG_CONFIG_HOME: "/data/proton-bridge/config",
      XDG_DATA_HOME: "/data/proton-bridge/data",
      XDG_CACHE_HOME: "/data/proton-bridge/cache",
      TMPDIR: "/data/proton-bridge/tmp",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/data/proton-bridge/tmp/no-bus",
    })
  })

  it("keeps only absolute PATH entries, once each", () => {
    const env = bridgeEnvironment(layout, { path: "/usr/bin:.::bin:/usr/bin:/bin:./x:/opt/b/" })
    expect(env.PATH).toBe("/usr/bin:/bin:/opt/b/")
  })

  it("adds nix-ld's variables when the Host has them", () => {
    const env = bridgeEnvironment(layout, {
      path: "/run/current-system/sw/bin",
      nixLd: { loader: "/nix-ld/ld.so", libraryPath: "/nix-ld/lib" },
    })
    expect(env.NIX_LD).toBe("/nix-ld/ld.so")
    expect(env.NIX_LD_LIBRARY_PATH).toBe("/nix-ld/lib")
  })

  it("starts Bridge headless under DSH and never logs IMAP or SMTP", () => {
    expect(bridgeArguments(4242)).toEqual(["--grpc", "--no-window", "--parent-pid", "4242"])
    expect(BRIDGE_ARGUMENTS).toEqual(["--grpc", "--no-window", "--parent-pid"])
  })
})

describe("the pass store", () => {
  const runner = createProcessRunner({ later })

  it("stops the gpg-agent of the isolated GnuPG home, in that home", async () => {
    const layout = bridgeLayout(root, {})
    await prepareLayout(layout, uid)
    const tools = fakeKeychainTools(join(root, "tools"))
    const env = bridgeEnvironment(layout, { path: tools.directory })
    await stopAgent({ runner, gpgconf: tools.gpgconf, environment: env, cwd: layout.home }, never())
    expect(readFileSync(join(layout.gnupg, "gpgconf-calls"), "utf8")).toBe("--kill gpg-agent\n")
    const seen = JSON.parse(readFileSync(join(layout.gnupg, "gpgconf-environment"), "utf8"))
    expect(seen.env.GNUPGHOME).toBe(layout.gnupg)
    expect(seen.cwd).toBe(layout.home)
  })

  it("stops the gpg-agent once the pass store is set up", async () => {
    const layout = bridgeLayout(root, {})
    await prepareLayout(layout, uid)
    const tools = fakeKeychainTools(join(root, "tools"))
    const env = bridgeEnvironment(layout, { path: tools.directory })
    await preparePassStore(
      {
        runner,
        gpg: tools.gpg,
        pass: tools.pass,
        gpgconf: tools.gpgconf,
        environment: env,
        cwd: layout.home,
      },
      never(),
    )
    expect(readFileSync(join(layout.gnupg, "gpgconf-calls"), "utf8")).toBe("--kill gpg-agent\n")
  })

  it("makes a passphrase-less GPG key and inits pass with it, once", async () => {
    const layout = bridgeLayout(root, {})
    await prepareLayout(layout, uid)
    const tools = fakeKeychainTools(join(root, "tools"))
    const env = bridgeEnvironment(layout, { path: tools.directory })
    await preparePassStore(
      {
        runner,
        gpg: tools.gpg,
        pass: tools.pass,
        gpgconf: tools.gpgconf,
        environment: env,
        cwd: layout.home,
      },
      never(),
    )
    const calls = readFileSync(join(layout.gnupg, "calls"), "utf8").trim().split("\n")
    expect(calls[0]).toBe("--batch --with-colons --list-secret-keys")
    expect(calls[1]).toBe(
      "--batch --pinentry-mode loopback --passphrase  --quick-gen-key dsh-bots Proton Mail Bridge <bridge@localhost> default default never",
    )
    expect(readFileSync(join(layout.pass, ".gpg-id"), "utf8").trim()).toBe(
      "0123456789ABCDEF0123456789ABCDEF01234567",
    )
    expect(
      Object.keys(JSON.parse(readFileSync(join(layout.gnupg, "environment"), "utf8"))).sort(),
    ).toEqual(Object.keys(env).sort())
    await preparePassStore(
      {
        runner,
        gpg: tools.gpg,
        pass: tools.pass,
        gpgconf: tools.gpgconf,
        environment: env,
        cwd: layout.home,
      },
      never(),
    )
    const again = readFileSync(join(layout.gnupg, "calls"), "utf8").trim().split("\n")
    expect(again.filter((call) => call.includes("--quick-gen-key"))).toHaveLength(1)
    expect(readFileSync(join(layout.root, "pass-calls"), "utf8").trim().split("\n")).toEqual([
      "init 0123456789ABCDEF0123456789ABCDEF01234567",
    ])
  })

  it("says why when pass cannot be set up", async () => {
    const layout = bridgeLayout(root, {})
    await prepareLayout(layout, uid)
    const tools = fakeKeychainTools(join(root, "tools"), { failInit: true })
    const env = bridgeEnvironment(layout, { path: tools.directory })
    await expect(
      preparePassStore(
        {
          runner,
          gpg: tools.gpg,
          pass: tools.pass,
          gpgconf: tools.gpgconf,
          environment: env,
          cwd: layout.home,
        },
        never(),
      ),
    ).rejects.toThrow("pass init failed: pass: cannot init")
    expect(existsSync(join(layout.pass, ".gpg-id"))).toBe(false)
  })
})

const ok = (stdout: string): CommandResult => ({
  exitCode: 0,
  signal: null,
  timedOut: false,
  stdout,
  stderr: "",
})

function deps(overrides: Partial<HostCheckDeps> = {}): HostCheckDeps & { runs: string[][] } {
  const runs: string[][] = []
  return {
    runs,
    platform: "linux",
    arch: "x64",
    exists: async () => true,
    findExecutable: async (name) => `/usr/bin/${name}`,
    run: async (spec) => {
      runs.push([spec.cwd, spec.program, ...spec.args])
      return ok("Proton Mail Bridge 3.27.2\n")
    },
    ...overrides,
  }
}

const check = async (given: HostCheckDeps) => {
  const host = await checkHost(given)
  await checkBridge(
    given,
    host,
    {
      binary: "/data/bridge",
      version: "3.27.2",
      environment: { PATH: "/usr/bin" },
      cwd: "/data/home",
    },
    never(),
  )
  return host
}

describe("the Host check", () => {
  it("finds pass and gpg and runs the verified bridge with --version", async () => {
    const given = deps()
    expect(await check(given)).toEqual({
      gpg: "/usr/bin/gpg",
      pass: "/usr/bin/pass",
      gpgconf: "/usr/bin/gpgconf",
      nixos: true,
    })
    expect(given.runs).toEqual([["/data/home", "/data/bridge", "--version"]])
  })

  it("checks the Host before it needs the bridge, without running anything", async () => {
    const given = deps({ exists: async (path) => path !== "/etc/NIXOS" })
    expect(await checkHost(given)).toEqual({
      gpg: "/usr/bin/gpg",
      pass: "/usr/bin/pass",
      gpgconf: "/usr/bin/gpgconf",
      nixos: false,
    })
    expect(given.runs).toEqual([])
  })

  it("refuses a Host that is not Linux x86_64", async () => {
    await expect(check(deps({ platform: "darwin", arch: "arm64" }))).rejects.toThrow(
      "Proton Mail Bridge runs only on Linux x86_64; this Host is darwin arm64",
    )
    await expect(check(deps({ arch: "arm64" }))).rejects.toThrow("this Host is linux arm64")
  })

  it("refuses a Host without the x86_64 loader and hints at nix-ld on NixOS", async () => {
    const plain = deps({ exists: async (path) => path !== "/lib64/ld-linux-x86-64.so.2" })
    await expect(check(plain)).rejects.toThrow(
      "this Host has no /lib64/ld-linux-x86-64.so.2, which Proton Mail Bridge needs",
    )
    const nixos = deps({ exists: async (path) => path === "/etc/NIXOS" })
    await expect(check(nixos)).rejects.toThrow("programs.nix-ld.enable = true")
  })

  it("names a missing pass or gpg", async () => {
    await expect(
      check(
        deps({ findExecutable: async (name) => (name === "pass" ? undefined : "/usr/bin/gpg") }),
      ),
    ).rejects.toMatchObject({
      code: "missing-pass",
      message: expect.stringContaining("pass is not installed on the Host"),
    })
    await expect(
      check(
        deps({ findExecutable: async (name) => (name === "gpg" ? undefined : "/usr/bin/pass") }),
      ),
    ).rejects.toThrow("gpg is not installed on the Host")
    await expect(
      check(
        deps({
          findExecutable: async (name) => (name === "gpgconf" ? undefined : `/usr/bin/${name}`),
        }),
      ),
    ).rejects.toThrow("gpgconf is not installed on the Host")
  })

  it("explains a bridge that cannot start, with the loader's message", async () => {
    const run = async (): Promise<CommandResult> => ({
      exitCode: 127,
      signal: null,
      timedOut: false,
      stdout: "",
      stderr:
        "/data/bridge: error while loading shared libraries: libsecret-1.so.0: cannot open shared object file\n",
    })
    await expect(
      check(deps({ run, exists: async (path) => path !== "/etc/NIXOS" })),
    ).rejects.toThrow(
      "Proton Mail Bridge could not start (error while loading shared libraries: libsecret-1.so.0: cannot open shared object file). Install libsecret, glib and libfido2.",
    )
    const nixos = deps({ run })
    await expect(check({ ...nixos, exists: async () => true })).rejects.toThrow(
      /NIX_LD_LIBRARY_PATH|programs.nix-ld.libraries/,
    )
  })

  it("refuses a bridge that names another version", async () => {
    await expect(
      check(deps({ run: async () => ok("Proton Mail Bridge 3.0.0\n") })),
    ).rejects.toThrow("the bridge said it is not version 3.27.2")
  })
})
