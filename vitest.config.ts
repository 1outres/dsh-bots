import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { transform } from "esbuild"
import { configDefaults, defineConfig, type Plugin } from "vitest/config"

const textFiles: Plugin = {
  name: "text-files",
  enforce: "pre",
  async load(id) {
    if (!id.endsWith(".txt")) return undefined
    return `export default ${JSON.stringify(await readFile(id, "utf8"))}`
  },
}

const decorators: Plugin = {
  name: "decorators",
  enforce: "pre",
  async transform(code, id) {
    if (!/\.[cm]?tsx?$/.test(id) || !/^\s*@[A-Za-z_$]/m.test(code)) return undefined
    const result = await transform(code, {
      loader: id.endsWith("x") ? "tsx" : "ts",
      target: "es2022",
      sourcemap: true,
    })
    return { code: result.code, map: result.map }
  },
}

export default defineConfig({
  plugins: [textFiles, decorators],
  resolve: {
    alias: [
      {
        find: /^@loutres\/dsh-bot-core\/capabilities$/,
        replacement: fileURLToPath(
          new URL("./packages/dsh-bot-core/src/modules/capabilities.ts", import.meta.url),
        ),
      },
      {
        find: /^@loutres\/dsh-bots\/([a-z0-9-]+)$/,
        replacement: fileURLToPath(new URL("./packages/dsh-bots/src/$1/index.ts", import.meta.url)),
      },
    ],
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "test/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "test/fixtures/**"],
  },
})
