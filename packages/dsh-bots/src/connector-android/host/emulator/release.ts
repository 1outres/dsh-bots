export interface SdkArchive {
  readonly name: string
  readonly url: string
  readonly sha1: string
  readonly top: string
  readonly directory: string
}

export interface SystemImage {
  readonly api: number
  readonly tag: string
  readonly tagName: string
  readonly abi: string
  readonly playStore: boolean
  readonly directory: string
}

const REPOSITORY = "https://dl.google.com/android/repository"

export const PLAY_IMAGE: SystemImage = {
  api: 36,
  tag: "google_apis_playstore",
  tagName: "Google Play",
  abi: "x86_64",
  playStore: true,
  directory: "system-images/android-36/google_apis_playstore/x86_64",
}

export const SDK_ARCHIVES: readonly SdkArchive[] = [
  {
    name: "Android SDK platform tools 37.0.3",
    url: `${REPOSITORY}/platform-tools_r37.0.3-linux.zip`,
    sha1: "e1579b288a7ae4e9bc28dedec6a154d78b3c04ed",
    top: "platform-tools",
    directory: "platform-tools",
  },
  {
    name: "Android emulator 37.3.10",
    url: `${REPOSITORY}/emulator-linux_x64-16970787.zip`,
    sha1: "5f7314368fc6c05c937f6991bb4106214dc389e7",
    top: "emulator",
    directory: "emulator",
  },
  {
    name: "Android 16 system image with Google Play, revision 7",
    url: `${REPOSITORY}/sys-img/google_apis_playstore/x86_64-36_r07.zip`,
    sha1: "16fa3c441d29fde6c9eea2f766eecf77032d68b4",
    top: "x86_64",
    directory: PLAY_IMAGE.directory,
  },
]
