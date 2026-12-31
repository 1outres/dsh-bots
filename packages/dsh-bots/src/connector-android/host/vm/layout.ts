import type { VmUser } from "../../../vm-agent"
import { AVD_NAME } from "../emulator/profile"

export const LIB_DIR = "/usr/local/lib/dsh-android"
export const AGENT_DIR = `${LIB_DIR}/agent`
export const HELPER_DIR = `${LIB_DIR}/helper`
export const SDK_INSTALL = `${LIB_DIR}/sdk-install`
export const SDK_DIR = "/opt/dsh-android/sdk"
export const ADB = `${SDK_DIR}/platform-tools/adb`
export const EMULATOR = `${SDK_DIR}/emulator/emulator`
export const ENV_FILE = "/etc/dsh-android/android.env"
export const KVM_DEVICE = "/dev/kvm"
export const KVM_RULE = "/etc/udev/rules.d/99-dsh-android-kvm.rules"
export const USER_UNIT_DIR = "/etc/systemd/user"

export const UNITS = {
  agent: "dsh-android-agent.service",
  emulator: "dsh-android-emulator.service",
} as const

export const EMULATOR_FILES = [
  `${LIB_DIR}/emulator-run`,
  `${LIB_DIR}/emulator-stop`,
  `${USER_UNIT_DIR}/${UNITS.emulator}`,
] as const

export const dataDir = (workspace: string) => `${workspace}/.dsh-android`
export const androidHome = (workspace: string) => `${dataDir(workspace)}/home`
export const adbKeyDir = (workspace: string) => `${androidHome(workspace)}/.android`
export const adbKey = (workspace: string) => `${adbKeyDir(workspace)}/adbkey`
export const avdHome = (workspace: string) => `${dataDir(workspace)}/avd`
export const avdDir = (workspace: string) => `${avdHome(workspace)}/${AVD_NAME}.avd`
export const avdConfigFile = (workspace: string) => `${avdDir(workspace)}/config.ini`
export const avdIni = (workspace: string) => `${avdHome(workspace)}/${AVD_NAME}.ini`

const runtimeDir = (user: VmUser) => `/run/user/${user.uid}`
export const agentSocket = (user: VmUser) => `${runtimeDir(user)}/dsh-android-agent/agent.sock`
export const stagingDir = (user: VmUser) => `${user.home}/.cache/dsh-android/staging`

export const userManagerEnv = (user: VmUser): Readonly<Record<string, string>> => ({
  XDG_RUNTIME_DIR: runtimeDir(user),
  DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtimeDir(user)}/bus`,
})
