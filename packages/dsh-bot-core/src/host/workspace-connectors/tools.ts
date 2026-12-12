import type { Agent } from "@deepseek-ai/dsh-agent"
import {
  type JsonSchemaNode,
  ToolContextUnavailableError,
  type ToolDefinition,
} from "@deepseek-ai/dsh-tools"
import type { ConnectorJson } from "../../shared/connectors"
import type { WorkspaceConnectorRunner } from "./runner"
import type { WorkspaceConnectorSurface, WorkspaceToolOffer } from "./surface"

export interface WorkspaceConnectorTools {
  register(definition: ToolDefinition, available: (agent: Agent) => boolean): () => void
  refreshAll(): void
}

type ContentBlocks = ReturnType<ToolDefinition["output"]["render"]>

const OUTPUT_SCHEMA: JsonSchemaNode = {
  type: "object",
  additionalProperties: false,
  required: ["text"],
  properties: {
    text: { type: "string" },
    data: {},
    images: { type: "array", items: {} },
  },
}

const render = (_args: unknown, value: unknown): ContentBlocks => {
  const { text, images } = value as { text: string; images?: readonly object[] }
  return [
    { type: "text", text },
    ...(images ?? []).map((attachment) => ({ type: "image", attachment })),
  ] as ContentBlocks
}

function definitionOf(offer: WorkspaceToolOffer, runner: WorkspaceConnectorRunner): ToolDefinition {
  return {
    name: offer.name,
    description: offer.description,
    parameters: offer.parameters as Record<string, unknown>,
    output: { schema: OUTPUT_SCHEMA, render },
    async execute(args, exec) {
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError(`${offer.name} requires the calling Agent`)
      }
      const reply = await runner.call(
        {
          agent: exec.agent,
          name: offer.name,
          callId: exec.callId,
          args: args as ConnectorJson,
        },
        exec.signal,
      )
      return {
        text: reply.text,
        data: reply.data,
        ...(reply.images === undefined || reply.images.length === 0
          ? {}
          : { images: reply.images }),
      }
    },
  }
}

interface Registered {
  readonly offer: WorkspaceToolOffer
  readonly dispose: () => void
}

const same = (left: WorkspaceToolOffer, right: WorkspaceToolOffer) =>
  left.description === right.description && left.parameters === right.parameters

export function registerWorkspaceConnectorTools(
  tools: WorkspaceConnectorTools,
  surface: Pick<WorkspaceConnectorSurface, "offers" | "subscribe">,
  runner: WorkspaceConnectorRunner,
): () => void {
  const registered = new Map<string, Registered>()
  const sync = () => {
    const wanted = new Map(surface.offers().map((offer) => [offer.name, offer]))
    for (const [name, entry] of [...registered]) {
      const next = wanted.get(name)
      if (next !== undefined && same(next, entry.offer)) continue
      entry.dispose()
      registered.delete(name)
    }
    for (const [name, offer] of wanted) {
      if (registered.has(name)) continue
      const dispose = tools.register(definitionOf(offer, runner), (agent) =>
        runner.available(agent.id, name),
      )
      registered.set(name, { offer, dispose })
    }
    tools.refreshAll()
  }
  sync()
  const off = surface.subscribe(sync)
  return () => {
    off()
    for (const entry of registered.values()) entry.dispose()
    registered.clear()
  }
}
