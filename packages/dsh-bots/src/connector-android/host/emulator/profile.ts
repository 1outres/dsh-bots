import { PLAY_IMAGE, type SystemImage } from "./release"

export const AVD_NAME = "bot"

export interface EmulatorProfile {
  readonly image: SystemImage
  readonly screen: { readonly width: number; readonly height: number; readonly density: number }
  readonly cores: number
  readonly memoryMiB: number
  readonly dataPartitionGiB: number
}

export const BOT_PROFILE: EmulatorProfile = {
  image: PLAY_IMAGE,
  screen: { width: 1080, height: 2400, density: 420 },
  cores: 4,
  memoryMiB: 2048,
  dataPartitionGiB: 8,
}

const iniText = (values: Readonly<Record<string, string | number | boolean>>) =>
  Object.entries(values)
    .map(([key, value]) => `${key}=${value}\n`)
    .join("")

export const avdPointer = (profile: EmulatorProfile, directory: string) =>
  iniText({
    "avd.ini.encoding": "UTF-8",
    path: directory,
    target: `android-${profile.image.api}`,
  })

export const avdConfig = (profile: EmulatorProfile) =>
  iniText({
    "avd.ini.encoding": "UTF-8",
    AvdId: AVD_NAME,
    "avd.ini.displayname": AVD_NAME,
    "PlayStore.enabled": profile.image.playStore,
    "abi.type": profile.image.abi,
    "tag.id": profile.image.tag,
    "tag.display": profile.image.tagName,
    "image.sysdir.1": `${profile.image.directory}/`,
    "hw.cpu.arch": profile.image.abi,
    "hw.cpu.ncore": profile.cores,
    "hw.ramSize": profile.memoryMiB,
    "hw.lcd.width": profile.screen.width,
    "hw.lcd.height": profile.screen.height,
    "hw.lcd.density": profile.screen.density,
    "hw.gpu.enabled": "yes",
    "hw.keyboard": "yes",
    "disk.dataPartition.size": `${profile.dataPartitionGiB}G`,
  })
