import type {
  ConnectorSettingField,
  ConnectorSettingValues,
} from "@loutres/dsh-connectors/contract"

export const SDK_LICENSE_URL = "https://developer.android.com/studio/terms"
const ACCEPT_SDK_LICENSE = "accept_sdk_license"

export const ANDROID_SETTINGS: readonly ConnectorSettingField[] = [
  {
    key: ACCEPT_SDK_LICENSE,
    kind: "toggle",
    label: {
      en: "I agree to the Android SDK license",
      ja: "Android SDK のライセンスに同意する",
    },
    description: {
      en: `The emulator and its system image are parts of Google's Android SDK. Read the terms (${SDK_LICENSE_URL}) and decide whether your use is allowed. Nothing is downloaded until you turn this on.`,
      ja: `エミュレータとシステムイメージは Google の Android SDK の一部です。規約（${SDK_LICENSE_URL}）を読み、自分の使い方が認められるかを判断してください。オンにするまで何もダウンロードしません。`,
    },
    default: false,
    agent: {
      note: "Whether your owner agreed to the Android SDK license; only they can decide that.",
      change: "never",
    },
  },
]

export const acceptsSdkLicense = (settings: ConnectorSettingValues) =>
  settings[ACCEPT_SDK_LICENSE] === true

export function sdkLicenseRefusal(): Error {
  return new Error(
    `the owner has not agreed to the Android SDK license (${SDK_LICENSE_URL}); nothing was downloaded. Turn on "I agree to the Android SDK license" in the connector's settings`,
  )
}
