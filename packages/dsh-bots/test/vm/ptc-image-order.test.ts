import { Context, Service } from "@deepseek-ai/cordis"
import type { ImageAttachmentRef } from "@deepseek-ai/dsh-attachment"
import {
  type PtcJsonValue,
  type PtcRunRequest,
  type PtcRunResult,
  type PtcRunSpec,
  PtcRuntime,
} from "@deepseek-ai/dsh-ptc-runtime"
import { PtcToolRegistry } from "@deepseek-ai/dsh-tool-registry-ptc"
import { type ToolDefinition, ToolsService } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import BotVmProgramImages from "../../src/vm/plugins/program-images"
import {
  fakeAttachments,
  fakeGuestFs,
  guestPathOf,
  imageRef,
  mountBotVmFileSystem,
  PROGRAM_IMAGES_DIR,
} from "./support/program-images"

const REF = imageRef("b".repeat(64))
const HOST_PATH = `/host/attachments/${"b".repeat(64)}.png`
const DATA = new Uint8Array([137, 80, 78, 71, 9, 8, 7])
const GUEST_PATH = guestPathOf(REF)

class FakeSystemPrompt extends Service {
  constructor(ctx: Context) {
    super(ctx, "systemPrompt")
  }
  tools() {
    return () => {}
  }
  section() {
    return () => {}
  }
  getSectionOrder() {
    return 0
  }
}

class FakePtcRuntime extends PtcRuntime {
  readonly language = "typescript"
  readonly isolation = "test"
  readonly mapped: PtcJsonValue[] = []
  onMapped: (() => boolean) | undefined
  guestFilePresent: boolean | undefined

  resolve(request: PtcRunRequest): PtcRunSpec {
    return {
      ...request,
      cwd: request.cwd ?? "/home/bot/workspace",
      timeoutMs: request.timeoutMs ?? null,
    }
  }

  async run(spec: PtcRunSpec): Promise<PtcRunResult> {
    const tools = spec.bindings.find((binding) => binding.global === "tools")
    const readImage = tools?.functions.read_image
    if (readImage === undefined) {
      return { output: [], error: { kind: "exception", message: "no read_image binding" } }
    }
    try {
      const value = await readImage({}, spec.signal)
      this.mapped.push(value)
      this.guestFilePresent = this.onMapped?.()
      return { output: [{ type: "text", text: "program finished" }] }
    } catch (error) {
      return {
        output: [],
        error: {
          kind: "exception",
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }
  }
}

function imageTool(ref: ImageAttachmentRef): ToolDefinition {
  return {
    name: "read_image",
    description: "Read an image",
    parameters: { type: "object", properties: {}, additionalProperties: true },
    output: {
      schema: { type: "string" },
      render: () => [{ type: "image", attachment: ref }],
    },
    execute: async () => "image",
  }
}

describe("a PTC program's image", () => {
  it("is copied by tools/post-execute before the PTC registry maps its host path for the program", async () => {
    const root = new Context()
    await root.plugin(FakeSystemPrompt)
    await root.plugin(ToolsService)
    const guest = fakeGuestFs()
    const fs = mountBotVmFileSystem(root, guest)
    root.provide("attachments", fakeAttachments([{ ref: REF, hostPath: HOST_PATH, data: DATA }]))
    const runtime = new FakePtcRuntime(root)
    const registry = new PtcToolRegistry(root, { name: "run_code", runtime })
    registry.mountRoot()
    const tools = root.get("tools") as ToolsService
    tools.register(imageTool(REF))
    runtime.onMapped = () => guest.has(GUEST_PATH)
    await root.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })

    const batch = await tools.execute({
      calls: [
        {
          type: "tool-call",
          id: "call-1" as never,
          name: "run_code",
          arguments: JSON.stringify({
            code: "return await tools.read_image({})",
            description: "Read an image",
          }),
        },
      ],
      signal: new AbortController().signal,
    })

    const result = batch.results[0]?.result
    expect(result?.isError).toBe(false)
    expect(runtime.mapped).toHaveLength(1)
    expect(runtime.mapped[0]).toMatchObject({ path: GUEST_PATH })
    expect(runtime.guestFilePresent).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(guest.file(GUEST_PATH)).toBeUndefined()
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
  })

  it("turns a copy failure into a clear error for the program and the model", async () => {
    const root = new Context()
    await root.plugin(FakeSystemPrompt)
    await root.plugin(ToolsService)
    const guest = fakeGuestFs()
    mountBotVmFileSystem(root, guest)
    root.provide("attachments", {
      imageHostPath: () => HOST_PATH,
      readImage: async () => {
        throw new Error("storage read failed")
      },
    })
    const runtime = new FakePtcRuntime(root)
    const registry = new PtcToolRegistry(root, { name: "run_code", runtime })
    registry.mountRoot()
    const tools = root.get("tools") as ToolsService
    tools.register(imageTool(REF))
    await root.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })

    const batch = await tools.execute({
      calls: [
        {
          type: "tool-call",
          id: "call-2" as never,
          name: "run_code",
          arguments: JSON.stringify({
            code: "return await tools.read_image({})",
            description: "Read an image",
          }),
        },
      ],
      signal: new AbortController().signal,
    })

    const result = batch.results[0]?.result
    expect(result?.isError).toBe(true)
    const text = (result?.content ?? [])
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
    expect(text).toContain(
      'could not copy image "' +
        String(REF.attachmentId) +
        '" into the bot VM: storage read failed',
    )
    expect(runtime.mapped).toEqual([])
  })
})
