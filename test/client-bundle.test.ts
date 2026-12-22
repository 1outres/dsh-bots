import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import vm from "node:vm"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"
import {
  clientChunkDeps,
  clientChunkName,
  clientFactoryCode,
  clientRegistration,
  clientStaticChunks,
  // @ts-expect-error
} from "../scripts/client-build.mjs"

describe("the client bundle outputs", () => {
  it("registers chunks with their file name and synchronously required chunks", () => {
    const code = 'var x = require("./client.shared-A1.js");\nmodule.exports = { x };'
    const entry = clientRegistration("@scope/pkg", code, { deps: ["./client.shared-A1.js"] })
    expect(entry).toContain('id: "@scope/pkg",')
    expect(entry).not.toContain("chunk:")
    expect(entry).toContain('deps: ["./client.shared-A1.js"],')
    const chunk = clientRegistration("@scope/pkg", "module.exports = {};", {
      chunk: "client.shared-A1.js",
    })
    expect(chunk).toContain('chunk: "client.shared-A1.js",')
  })

  it("keeps the text inside a template literal unchanged", () => {
    const code = 'const version = "RFB " + s + `\n`;\nmodule.exports = { version };'
    const wrapped = clientRegistration("@scope/pkg", code)
    expect(wrapped).toContain('const version = "RFB " + s + `\n`;')
    expect(wrapped).not.toContain("`\n\t")
  })

  it("names only client chunks and refuses other outputs", () => {
    expect(clientChunkName("client.js")).toBeUndefined()
    expect(clientChunkName("client.settings-A1.js")).toBe("client.settings-A1.js")
    expect(() => clientChunkName("chunk-A1.js")).toThrow("is not client.js or client.<name>.js")
  })

  it("lists the static chunk imports of one output, not its dynamic or external imports", () => {
    const metafile = {
      outputs: {
        "/out/client.js": {
          imports: [
            { path: "/out/client.shared-A1.js", kind: "import-statement", external: false },
            { path: "/out/client.lazy-B2.js", kind: "dynamic-import", external: false },
            { path: "react", kind: "import-statement", external: true },
          ],
        },
      },
    }
    expect(clientChunkDeps(metafile, "/out/client.js")).toEqual(["./client.shared-A1.js"])
  })

  it("lists every static chunk under an output, with dependencies before their dependents", () => {
    const metafile = {
      outputs: {
        "/out/client.js": {
          imports: [
            { path: "/out/client.a-A1.js", kind: "import-statement", external: false },
            { path: "/out/client.lazy-B2.js", kind: "dynamic-import", external: false },
            { path: "react", kind: "import-statement", external: true },
          ],
        },
        "/out/client.a-A1.js": {
          imports: [{ path: "/out/client.base-C3.js", kind: "import-statement", external: false }],
        },
        "/out/client.base-C3.js": { imports: [] },
        "/out/client.lazy-B2.js": {
          imports: [
            { path: "/out/client.only-dynamic-D4.js", kind: "import-statement", external: false },
          ],
        },
        "/out/client.only-dynamic-D4.js": { imports: [] },
      },
    }
    expect(clientStaticChunks(metafile, "/out/client.js")).toEqual([
      "client.base-C3.js",
      "client.a-A1.js",
    ])
  })

  it("can register chunks and the entry in one script", () => {
    const script =
      clientRegistration("@scope/pkg", "module.exports = { name: 'chunk' };", {
        chunk: "client.a-A1.js",
      }) + clientRegistration("@scope/pkg", "module.exports = { name: 'entry' };")
    const loaded: Array<{ chunk?: string; id: string }> = []
    vm.runInNewContext(script, {
      window: {
        __ModuleLoader__: {
          load: (registration: { chunk?: string; id: string }) => loaded.push(registration),
        },
      },
    })
    expect(loaded.map((registration) => registration.chunk ?? registration.id)).toEqual([
      "client.a-A1.js",
      "@scope/pkg",
    ])
  })

  it("asks the module loader for a dynamic chunk instead of a native import", async () => {
    const root = await mkdtemp(join(tmpdir(), "client-bundle-test-"))
    try {
      await writeFile(
        join(root, "entry.js"),
        'export async function load() { const module = await import("./settings.js"); return module.settings() }',
      )
      await writeFile(join(root, "settings.js"), "export const settings = () => 1")
      const result = await build({
        absWorkingDir: root,
        entryPoints: [join(root, "entry.js")],
        outdir: join(root, "out"),
        entryNames: "client",
        chunkNames: "client.[name]-[hash]",
        bundle: true,
        splitting: true,
        format: "esm",
        platform: "browser",
        target: "es2020",
        write: false,
        metafile: true,
      })
      const entry = result.outputFiles.find((file) => file.path.endsWith("/client.js"))
      if (entry === undefined) throw new Error("the test build wrote no client.js")
      const code = await clientFactoryCode(entry.text)
      expect(code).toContain('require.async("./client.')
      expect(code).toContain(".then((m) => __toESM(m))")
      expect(code).not.toContain("import(")
      expect(code).toContain("module.exports")
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
