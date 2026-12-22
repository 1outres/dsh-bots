import { Context } from "@deepseek-ai/cordis"
import type { PostToolDecision, ToolExecution, ToolExecutionResult } from "@deepseek-ai/dsh-tools"
import { describe, expect, it } from "vitest"
import BotVmProgramImages, {
  type Config as ProgramImagesConfig,
} from "../../src/vm/plugins/program-images"
import {
  fakeAttachments,
  fakeGuestFs,
  guestPathOf,
  imageRef,
  mountBotVmFileSystem,
  PROGRAM_IMAGES_DIR,
} from "./support/program-images"

const REF = imageRef("a".repeat(64))
const HOST_PATH = `/host/attachments/${"a".repeat(64)}.png`
const DATA = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
const GUEST_PATH = guestPathOf(REF)

function nestedExec(run: symbol, name = "read_image"): ToolExecution {
  return {
    name,
    token: Symbol("nested"),
    parent: { token: run, host: undefined },
    signal: new AbortController().signal,
  } as never
}

function resultOf(content: ToolExecutionResult["content"], isError = false): ToolExecutionResult {
  return isError
    ? { isError: true, error: { message: "failed" }, content }
    : { isError: false, value: null, content }
}

async function mount(
  initial: Readonly<Record<string, Uint8Array>> = {},
  directory = PROGRAM_IMAGES_DIR,
) {
  const ctx = new Context()
  const guest = fakeGuestFs(initial)
  const fs = mountBotVmFileSystem(ctx, guest)
  const attachments = fakeAttachments([{ ref: REF, hostPath: HOST_PATH, data: DATA }])
  ctx.provide("attachments", attachments)
  const fiber = await ctx.plugin(BotVmProgramImages, { directory } as ProgramImagesConfig)
  const accept = async (): Promise<PostToolDecision> => ({ kind: "accept" })
  const post = (exec: ToolExecution, result: ToolExecutionResult) =>
    ctx.waterfall("tools/post-execute", exec, result, accept)
  const end = (token: symbol, result = resultOf([])) => {
    ctx.emit("tools/result", { token, parent: undefined } as never, result)
  }
  return { ctx, guest, fs, attachments, fiber, post, end }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe("@loutres/dsh-bots/vm/program-images", () => {
  it("copies a nested call's image into the VM and maps its host path for the program", async () => {
    const { fs, guest, post, attachments } = await mount()
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
    const run = Symbol("run")
    const decision: PostToolDecision = { kind: "accept" }
    const accepted = await post(nestedExec(run), resultOf([{ type: "image", attachment: REF }]))
    expect(accepted).toEqual(decision)
    expect(attachments.reads).toEqual([String(REF.attachmentId)])
    expect(guest.file(GUEST_PATH)).toEqual(DATA)
    expect(fs.processPathFromHostPath(HOST_PATH)).toBe(GUEST_PATH)
    expect(guest.requests.filter((request) => request.method === "fs.writeBytes")).toHaveLength(1)
  })

  it("keeps a shared copy while another run uses it, then deletes it at the end", async () => {
    const { fs, guest, post, end } = await mount()
    const one = Symbol("one")
    const two = Symbol("two")
    const result = resultOf([{ type: "image", attachment: REF }])
    await post(nestedExec(one), result)
    await post(nestedExec(two), result)
    expect(guest.requests.filter((request) => request.method === "fs.writeBytes")).toHaveLength(1)
    end(one)
    await flush()
    expect(guest.has(GUEST_PATH)).toBe(true)
    expect(fs.processPathFromHostPath(HOST_PATH)).toBe(GUEST_PATH)
    end(two)
    await flush()
    expect(guest.has(GUEST_PATH)).toBe(false)
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
  })

  it("deletes the guest file when the run fails", async () => {
    const { fs, guest, post, end } = await mount()
    const run = Symbol("run")
    await post(nestedExec(run), resultOf([{ type: "image", attachment: REF }]))
    end(run, resultOf([{ type: "text", text: "Error: failed" }], true))
    await flush()
    expect(guest.has(GUEST_PATH)).toBe(false)
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
  })

  it("copies nothing for a model-direct call, a failed result, or a blocked result", async () => {
    const { guest, post, ctx } = await mount()
    const result = resultOf([{ type: "image", attachment: REF }])
    await post(
      {
        name: "read_image",
        token: Symbol("direct"),
        signal: new AbortController().signal,
      } as never,
      result,
    )
    await post(nestedExec(Symbol("run")), resultOf([{ type: "image", attachment: REF }], true))
    ctx.on("tools/post-execute", async () => ({
      kind: "block",
      feedback: [{ type: "text", text: "blocked" }],
    }))
    await post(nestedExec(Symbol("run")), result)
    expect(guest.requests).toEqual([])
  })

  it("copies images in the content a later listener accepted", async () => {
    const ctx = new Context()
    const guest = fakeGuestFs()
    mountBotVmFileSystem(ctx, guest)
    ctx.provide("attachments", fakeAttachments([{ ref: REF, hostPath: HOST_PATH, data: DATA }]))
    ctx.on("tools/post-execute", async () => ({
      kind: "accept",
      content: [{ type: "image", attachment: REF }],
    }))
    await ctx.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })
    const accepted = await ctx.waterfall(
      "tools/post-execute",
      nestedExec(Symbol("run")),
      resultOf([]),
      async () => ({ kind: "accept" }),
    )
    expect(accepted).toEqual({ kind: "accept", content: [{ type: "image", attachment: REF }] })
    expect(guest.file(GUEST_PATH)).toEqual(DATA)
  })

  it("clears the directory once before it copies the first image", async () => {
    const stale = `${PROGRAM_IMAGES_DIR}/stale.png`
    const { guest, post } = await mount({ [stale]: new Uint8Array([1]) })
    expect(guest.requests).toEqual([])
    await post(nestedExec(Symbol("run")), resultOf([{ type: "image", attachment: REF }]))
    expect(guest.has(stale)).toBe(false)
    expect(guest.file(GUEST_PATH)).toEqual(DATA)
    const lists = guest.requests.filter((request) => request.method === "fs.list").length
    expect(lists).toBe(1)
    await post(nestedExec(Symbol("run")), resultOf([{ type: "image", attachment: REF }]))
    expect(guest.requests.filter((request) => request.method === "fs.list")).toHaveLength(lists)
  })

  it("lets a copy failure surface with the image it failed to copy", async () => {
    const ctx = new Context()
    const guest = fakeGuestFs()
    const fs = mountBotVmFileSystem(ctx, guest)
    ctx.provide("attachments", {
      imageHostPath: () => HOST_PATH,
      readImage: async () => {
        throw new Error("storage read failed")
      },
    })
    await ctx.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })
    await expect(
      ctx.waterfall(
        "tools/post-execute",
        nestedExec(Symbol("run")),
        resultOf([{ type: "image", attachment: REF }]),
        async () => ({ kind: "accept" }),
      ),
    ).rejects.toThrow(
      `could not copy image "${String(REF.attachmentId)}" into the bot VM: storage read failed`,
    )
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
  })

  it("fails clearly when the image storage exposes no host path", async () => {
    const ctx = new Context()
    const guest = fakeGuestFs()
    mountBotVmFileSystem(ctx, guest)
    ctx.provide("attachments", {
      imageHostPath: () => undefined,
      readImage: async () => {
        throw new Error("should not be read")
      },
    })
    await ctx.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })
    await expect(
      ctx.waterfall(
        "tools/post-execute",
        nestedExec(Symbol("run")),
        resultOf([{ type: "image", attachment: REF }]),
        async () => ({ kind: "accept" }),
      ),
    ).rejects.toThrow(`image storage exposes no host path for "${String(REF.attachmentId)}"`)
  })

  it("fails clearly when fs is not the bot's VM file system", async () => {
    const ctx = new Context()
    ctx.provide("fs", { processPathFromHostPath: () => undefined })
    ctx.provide("attachments", fakeAttachments([]))
    await expect(ctx.plugin(BotVmProgramImages, { directory: PROGRAM_IMAGES_DIR })).rejects.toThrow(
      "the program images row needs the bot's VM file system",
    )
  })

  it("forgets its copies and detaches the fs when it is disposed", async () => {
    const { fs, fiber, post, guest, end } = await mount()
    const run = Symbol("run")
    await post(nestedExec(run), resultOf([{ type: "image", attachment: REF }]))
    await fiber.dispose()
    expect(fs.processPathFromHostPath(HOST_PATH)).toBeUndefined()
    end(run)
    await flush()
    expect(guest.has(GUEST_PATH)).toBe(true)
  })
})
