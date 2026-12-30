import { appTools } from "./apps"
import type { DeviceTool, DeviceToolDeps } from "./define"
import { elementTools } from "./elements"
import { keyboardTools } from "./keyboard"
import { screenTools } from "./screen"
import { touchTools } from "./touch"

export function deviceTools(deps: DeviceToolDeps): readonly DeviceTool[] {
  return [
    ...screenTools(deps),
    ...elementTools(deps),
    ...touchTools(deps),
    ...keyboardTools(deps),
    ...appTools(deps),
  ]
}
