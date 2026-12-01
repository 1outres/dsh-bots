import type { Context } from "@deepseek-ai/cordis"
import { SystemPrompt } from "@deepseek-ai/dsh-system-prompt"
import { ToolsService } from "@deepseek-ai/dsh-tools"
import { executeToolBatch, ToolExecutionPipeline } from "@deepseek-ai/dsh-tools/pipeline"

export type ToolCallResult = Awaited<
  ReturnType<ToolsService["execute"]>
>["results"][number]["result"]

export interface ToolPipeline {
  readonly tools: ToolsService
  call(agent: object | undefined, name: string, args?: object): Promise<ToolCallResult>
}

export async function toolPipeline(root: Context): Promise<ToolPipeline> {
  await root.plugin(SystemPrompt, {})
  await root.plugin(ToolsService)
  const tools = root.get("tools") as unknown as ToolsService
  const pipeline = new ToolExecutionPipeline(root)
  tools.setExecutor({
    describe: () => ({ schemas: [] }),
    execute: (input) => executeToolBatch(input, pipeline, () => 4),
  })
  let calls = 0
  const call = async (agent: object | undefined, name: string, args: object = {}) => {
    const signal = new AbortController().signal
    const toolSet =
      agent === undefined
        ? undefined
        : await tools.resolve({ agent: agent as never, modelSelection: {} as never, signal })
    const batch = await tools.execute({
      ...(toolSet === undefined ? {} : { toolSet }),
      calls: [
        {
          type: "tool-call",
          id: `call-${++calls}` as never,
          name,
          arguments: JSON.stringify(args),
        },
      ],
      signal,
      ...(agent === undefined ? {} : { agent: agent as never }),
    })
    const result = batch.results[0]?.result
    if (result === undefined) throw new Error("no result")
    return result
  }
  return { tools, call }
}
