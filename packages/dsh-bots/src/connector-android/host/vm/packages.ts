export const ANDROID_PACKAGES = [
  "ca-certificates",
  "curl",
  "dbus-user-session",
  "libdbus-1-3",
  "libfontconfig1",
  "libgl1",
  "libnss3",
  "libpulse0",
  "libtinfo6",
  "libx11-6",
  "libxcb1",
  "libxcomposite1",
  "libxcursor1",
  "libxdamage1",
  "libxext6",
  "libxfixes3",
  "libxi6",
  "python3",
  "python3-pil",
  "socat",
  "unzip",
] as const

export function missingPackages(dpkgStatus: string): readonly string[] {
  const installed = new Set(
    dpkgStatus
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter(([, status]) => status === "installed")
      .map(([name]) => name),
  )
  return ANDROID_PACKAGES.filter((name) => !installed.has(name))
}
