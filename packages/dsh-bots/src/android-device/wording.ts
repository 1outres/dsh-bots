export interface DeviceWording {
  readonly prefix: string
  readonly name: string
  readonly screen: string
  readonly owned: string
  readonly started: string
}

export const toolName = (wording: DeviceWording, tool: string) => `${wording.prefix}_${tool}`
export const screenshotTool = (wording: DeviceWording) => toolName(wording, "screenshot")
