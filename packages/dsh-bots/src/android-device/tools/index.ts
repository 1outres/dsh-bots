import { appTools } from "./apps"
import { clipboardTools } from "./clipboard"
import type { DeviceTool, DeviceToolDeps } from "./define"
import { elementTools } from "./elements"
import { handoffTools } from "./handoff"
import { keyboardTools } from "./keyboard"
import { screenTools } from "./screen"
import { touchTools } from "./touch"

export function deviceTools(deps: DeviceToolDeps): readonly DeviceTool[] {
  return [
    ...screenTools(deps),
    ...elementTools(deps),
    ...touchTools(deps),
    ...keyboardTools(deps),
    ...clipboardTools(deps),
    ...appTools(deps),
    ...handoffTools(deps),
  ]
}
