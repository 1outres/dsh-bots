import { appTools } from "./apps"
import type { AndroidToolDefinition, AndroidToolDeps } from "./define"
import { elementTools } from "./elements"
import { keyboardTools } from "./keyboard"
import { screenTools } from "./screen"
import { touchTools } from "./touch"

export function androidTools(deps: AndroidToolDeps): readonly AndroidToolDefinition[] {
  return [
    ...screenTools(deps),
    ...elementTools(deps),
    ...touchTools(deps),
    ...keyboardTools(deps),
    ...appTools(deps),
  ]
}
