import type { ConnectorPreparation } from "@loutres/dsh-connectors/contract"
import { type RpcClientDeps, readVmUser, run, type VmUser } from "../../../vm-agent"
import { connectAgent } from "../agent/connect"
import { avdConfig, avdPointer, BOT_PROFILE } from "../emulator/profile"
import { SDK_ARCHIVES, type SdkArchive } from "../emulator/release"
import { type AndroidBotContext, botContextOf } from "../run"
import { acceptsSdkLicense, sdkLicenseRefusal } from "../settings"
import { type InstalledFile, installedFiles, type VmSourceFile } from "./files"
import {
  ADB,
  AGENT_DIR,
  adbKey,
  adbKeyDir,
  androidHome,
  avdConfigFile,
  avdDir,
  avdHome,
  avdIni,
  EMULATOR,
  EMULATOR_FILES,
  KVM_DEVICE,
  SDK_DIR,
  SDK_INSTALL,
  stagingDir,
  UNITS,
  USER_UNIT_DIR,
  userManagerEnv,
} from "./layout"
import { ANDROID_PACKAGES, missingPackages } from "./packages"

export interface AndroidPreparationDeps extends RpcClientDeps {
  readonly sources: readonly VmSourceFile[]
}

const APT_TIMEOUT_MS = 30 * 60_000
const SDK_TIMEOUT_MS = 60 * 60_000
const UNIT_NOT_LOADED = 5
const SUDO = ["sudo", "-n"] as const
const APT = [
  ...SUDO,
  "env",
  "DEBIAN_FRONTEND=noninteractive",
  "apt-get",
  "-q",
  "-o",
  "DPkg::Lock::Timeout=600",
]

const INSTALL = [
  "set -eu",
  "stage=$1; agent=$2; shift 2",
  'rm -rf -- "$agent"',
  'while [ $# -gt 0 ]; do install -D -o root -g root -m "$2" -- "$stage/$1" "$3"; shift 3; done',
].join("\n")

const DPKG_FORMAT = `-f=\${Package} \${db:Status-Status}\n`

export function createAndroidPreparation(deps: AndroidPreparationDeps): ConnectorPreparation {
  const command = (context: AndroidBotContext, argv: readonly string[], timeoutMs = 60_000) =>
    run(context.environment, argv, { signal: context.signal, timeoutMs })

  const holds = async (context: AndroidBotContext, ...test: readonly string[]) =>
    (
      await run(context.environment, ["test", ...test], {
        signal: context.signal,
        accept: [0, 1],
      })
    ).exitCode === 0

  const contentOf = async (context: AndroidBotContext, path: string) => {
    const read = await run(context.environment, ["cat", "--", path], {
      signal: context.signal,
      accept: [0, 1],
    })
    return read.exitCode === 0 ? read.stdout : undefined
  }

  const userCtl = (
    context: AndroidBotContext,
    user: VmUser,
    args: readonly string[],
    accept: readonly number[] = [0],
  ) =>
    run(context.environment, ["systemctl", "--user", ...args], {
      signal: context.signal,
      env: userManagerEnv(user),
      timeoutMs: 120_000,
      accept,
    })

  const stopEmulator = (context: AndroidBotContext, user: VmUser) =>
    userCtl(context, user, ["stop", UNITS.emulator], [0, UNIT_NOT_LOADED])

  const requireKvm = async (context: AndroidBotContext) => {
    if (await holds(context, "-c", KVM_DEVICE)) return
    throw new Error(
      `the bot's VM has no ${KVM_DEVICE}: the Android emulator needs nested virtualization (KVM) from the VM host`,
    )
  }

  const missingArchives = async (context: AndroidBotContext) => {
    const missing: SdkArchive[] = []
    for (const archive of SDK_ARCHIVES) {
      const installed = await contentOf(context, `${SDK_DIR}/${archive.directory}/.dsh-sha1`)
      if (installed?.trim() !== archive.sha1) missing.push(archive)
    }
    return missing
  }

  const emulatorFilesChanged = async (
    context: AndroidBotContext,
    files: readonly InstalledFile[],
  ) => {
    for (const target of EMULATOR_FILES) {
      const file = files.find((candidate) => candidate.target === target)
      if (file === undefined) throw new Error(`vm/ has no ${target}`)
      if ((await contentOf(context, target)) !== new TextDecoder().decode(file.data)) return true
    }
    return false
  }

  const startUserManager = async (context: AndroidBotContext, user: VmUser) => {
    await command(context, [...SUDO, "loginctl", "enable-linger", user.name])
    await command(context, [...SUDO, "systemctl", "start", `user@${user.uid}.service`])
  }

  const installFiles = async (
    context: AndroidBotContext,
    user: VmUser,
    files: readonly InstalledFile[],
  ) => {
    const stage = stagingDir(user)
    await command(context, ["rm", "-rf", "--", stage])
    await command(context, ["mkdir", "-p", "-m", "0700", "--", stage])
    for (const [index, file] of files.entries()) {
      await context.environment.writeFile(`${stage}/${index}`, file.data, {
        mode: 0o600,
        signal: context.signal,
      })
    }
    await command(context, [
      ...SUDO,
      "sh",
      "-c",
      INSTALL,
      "install-android",
      stage,
      AGENT_DIR,
      ...files.flatMap((file, index) => [String(index), file.mode.toString(8), file.target]),
    ])
    await command(context, ["rm", "-rf", "--", stage])
    await command(context, [...SUDO, "udevadm", "control", "--reload"])
    await command(context, [...SUDO, "udevadm", "trigger", "--name-match=kvm", "--settle"])
    await userCtl(context, user, ["daemon-reload"])
  }

  const installPackages = async (context: AndroidBotContext, progress: (step: string) => void) => {
    const status = await run(
      context.environment,
      ["dpkg-query", "-W", DPKG_FORMAT, ...ANDROID_PACKAGES],
      { signal: context.signal, accept: [0, 1] },
    )
    const missing = missingPackages(status.stdout)
    if (missing.length === 0) return
    progress(`installing packages (${missing.length} missing)`)
    await command(context, [...APT, "update"], APT_TIMEOUT_MS)
    await command(
      context,
      [...APT, "install", "-y", "--no-install-recommends", ...ANDROID_PACKAGES],
      APT_TIMEOUT_MS,
    )
  }

  const installSdk = async (
    context: AndroidBotContext,
    archives: readonly SdkArchive[],
    progress: (step: string) => void,
  ) => {
    await command(context, [...SUDO, "install", "-d", "-m", "0755", `${SDK_DIR}/platforms`])
    for (const archive of archives) {
      progress(`downloading the ${archive.name}`)
      const { url, sha1, top, directory } = archive
      await command(
        context,
        [...SUDO, SDK_INSTALL, SDK_DIR, url, sha1, top, directory],
        SDK_TIMEOUT_MS,
      )
    }
  }

  const requireDeviceKey = async (context: AndroidBotContext) => {
    const { workspace } = context.environment
    if (await holds(context, "-e", adbKey(workspace))) return
    throw new Error(
      `the Android device in ${avdHome(workspace)} has lost its adb key ${adbKey(workspace)}, and Android accepts no other. Put the key back, or move ${avdHome(workspace)} away to get a new, empty device`,
    )
  }

  const createAdbKey = async (context: AndroidBotContext) => {
    const { workspace } = context.environment
    const key = adbKey(workspace)
    if (await holds(context, "-e", key)) return
    await command(context, ["mkdir", "-p", "-m", "0700", "--", adbKeyDir(workspace)])
    await command(context, [ADB, "keygen", key])
  }

  const createDevice = async (context: AndroidBotContext, progress: (step: string) => void) => {
    const { environment, signal } = context
    const { workspace } = environment
    const directory = avdDir(workspace)
    const config = avdConfigFile(workspace)
    progress("creating the Android device")
    const encoder = new TextEncoder()
    await command(context, ["mkdir", "-p", "-m", "0700", "--", directory])
    await environment.writeFile(
      avdIni(workspace),
      encoder.encode(avdPointer(BOT_PROFILE, directory)),
      { mode: 0o600, signal },
    )
    await environment.writeFile(`${config}.part`, encoder.encode(avdConfig(BOT_PROFILE)), {
      mode: 0o600,
      signal,
    })
    await command(context, ["mv", "--", `${config}.part`, config])
  }

  const checkAcceleration = async (context: AndroidBotContext) => {
    const argv = [EMULATOR, "-accel-check"]
    const result = await context.environment.exec({
      argv,
      env: { HOME: androidHome(context.environment.workspace), ANDROID_SDK_ROOT: SDK_DIR },
      timeoutMs: 60_000,
      maxOutputBytes: 64 * 1024,
      signal: context.signal,
    })
    context.signal.throwIfAborted()
    if (result.exitCode === 0) return
    const said = `${new TextDecoder().decode(result.stdout)}\n${result.stderr}`.trim()
    throw new Error(`the Android emulator cannot use KVM in the bot's VM: ${said}`)
  }

  const startAgent = async (context: AndroidBotContext, user: VmUser) => {
    await userCtl(context, user, ["enable", UNITS.agent])
    await userCtl(context, user, ["restart", UNITS.agent])
    const connection = await connectAgent(context.environment, user, context.signal, deps)
    connection.close()
  }

  const stopServices = async (context: AndroidBotContext) => {
    if (!(await holds(context, "-e", `${USER_UNIT_DIR}/${UNITS.agent}`))) return
    const user = await readVmUser(context.environment, context.signal)
    await stopEmulator(context, user)
    await userCtl(context, user, ["disable", "--now", UNITS.agent])
  }

  return {
    async prepare(raw, progress) {
      const context = botContextOf(raw)
      if (!acceptsSdkLicense(context.settings)) {
        await stopServices(context)
        throw sdkLicenseRefusal()
      }
      progress("reading the bot's account")
      const user = await readVmUser(context.environment, context.signal)
      await requireKvm(context)
      const hasDevice = await holds(context, "-e", avdConfigFile(context.environment.workspace))
      if (hasDevice) await requireDeviceKey(context)
      const files = installedFiles(deps.sources, user, context.environment.workspace)
      const archives = await missingArchives(context)
      const changed =
        !hasDevice || archives.length > 0 || (await emulatorFilesChanged(context, files))
      progress("installing the Android agent and services")
      await startUserManager(context, user)
      if (changed) await stopEmulator(context, user)
      await installFiles(context, user, files)
      progress("checking packages")
      await installPackages(context, progress)
      await installSdk(context, archives, progress)
      await createAdbKey(context)
      if (!hasDevice) await createDevice(context, progress)
      progress("checking hardware acceleration")
      await checkAcceleration(context)
      progress("starting the Android agent")
      await startAgent(context, user)
    },
    async unprepare(raw) {
      await stopServices(botContextOf(raw))
    },
  }
}
