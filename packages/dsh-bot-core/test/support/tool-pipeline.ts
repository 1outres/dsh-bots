import type { Context } from "@deepseek-ai/cordis"
import { ToolsService } from "@deepseek-ai/dsh-tools"
import { NativeToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"
import { mountSystemPrompt } from "./prompt"

export type ToolCallResult = Awaited<
  ReturnType<ToolsService["execute"]>
>["results"][number]["result"]

export interface ToolPipeline {
  readonly ctx: Context
  readonly tools: ToolsService
  call(agent: object | undefined, name: string, args?: object): Promise<ToolCallResult>
}

export async function toolPipeline(root: Context): Promise<ToolPipeline> {
  await mountSystemPrompt(root)
  await root.plugin(ToolsService)
  const tools = root.get("tools") as unknown as ToolsService
  tools.setRoot(new NativeToolRegistry())
  let calls = 0
  const call = async (agent: object | undefined, name: string, args: object = {}) => {
    const batch = await tools.execute({
      calls: [
        {
          type: "tool-call",
          id: `call-${++calls}` as never,
          name,
          arguments: JSON.stringify(args),
        },
      ],
      signal: new AbortController().signal,
      ...(agent === undefined ? {} : { agent: agent as never }),
    })
    const result = batch.results[0]?.result
    if (result === undefined) throw new Error("no result")
    return result
  }
  return { ctx: root, tools, call }
}
