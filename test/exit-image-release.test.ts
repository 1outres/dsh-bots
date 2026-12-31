import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { readReleaseEnv } from "../scripts/release/release-env.mjs"

const root = join(import.meta.dirname, "..")
const IMAGE = "the exit image"
const FINGERPRINT = createHash("sha256").update(IMAGE).digest("hex")
const RELEASE_TS = "packages/dsh-bots/src/vm/host/image/release-env.ts"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const INCUS = `#!/usr/bin/env bash
case "$*" in
  "image alias list"*) echo "dsh-bot-exit,${FINGERPRINT}" ;;
  query*aliases*) printf '{\\n  "target": "${FINGERPRINT}"\\n}\\n' ;;
  query*) echo '{"properties": {"variant": "dsh-bot-exit"}}' ;;
  "image export"*) printf '%s' "${IMAGE}" >"\${!#}/${FINGERPRINT}.tar.zst" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`
const GH = `#!/usr/bin/env bash
echo "$*" >>"$FAKE_GH/calls"
case "$1 $2" in
  "auth status") ;;
  "release view")
    [[ -f $FAKE_GH/published ]] || exit 1
    case "$*" in
      *isDraft*) echo false ;;
      *assets*) for f in "$FAKE_GH"/assets/*; do echo "\${f##*/} $(stat -c %s "$f")"; done ;;
    esac ;;
  "release create") ;;
  "release upload")
    mkdir -p "$FAKE_GH/assets"
    for f in "\${@:4}"; do [[ $f == --* ]] || cp "$f" "$FAKE_GH/assets/"; done ;;
  "release edit") touch "$FAKE_GH/published" ;;
  "release download") cp "$FAKE_GH/assets/manifest.txt" "\${!#}/" ;;
esac
`

function tree() {
  const dir = mkdtempSync(join(tmpdir(), "exit-image-"))
  dirs.push(dir)
  cpSync(join(root, "infra"), join(dir, "infra"), { recursive: true })
  for (const file of ["packages/dsh-bots/package.json", RELEASE_TS]) {
    mkdirSync(join(dir, file, ".."), { recursive: true })
    cpSync(join(root, file), join(dir, file))
  }
  const bin = join(dir, "bin")
  mkdirSync(bin)
  for (const [name, text] of [
    ["incus", INCUS],
    ["gh", GH],
    ["git", "#!/bin/sh\necho 1234567\n"],
  ] as const) {
    writeFileSync(join(bin, name), text)
    chmodSync(join(bin, name), 0o755)
  }
  const run = (script: string, ...args: string[]) => {
    const result = spawnSync("bash", [join(dir, "infra/vm", script), ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_GH: dir },
    })
    return { code: result.status, text: `${result.stdout}${result.stderr}` }
  }
  return { dir, run }
}

describe("the image of the exits' gateways", () => {
  it("is exported, published and checked apart from the base image", () => {
    const { dir, run } = tree()
    const before = readReleaseEnv(dir)
    const exported = run("export-image.sh", "--exit", "exit-image-20261231")
    expect(exported, exported.text).toMatchObject({ code: 0 })
    const env = readReleaseEnv(dir)
    expect(env).toMatchObject({
      IMAGE_TAG: before.IMAGE_TAG,
      IMAGE_MANIFEST_SHA256: before.IMAGE_MANIFEST_SHA256,
      EXIT_IMAGE_TAG: "exit-image-20261231",
      EXIT_IMAGE_MANIFEST_SHA256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    const source = readFileSync(join(dir, RELEASE_TS), "utf8")
    expect(source).toContain('export const EXIT_IMAGE_TAG = "exit-image-20261231"')
    expect(source).toContain(`export const IMAGE_TAG = "${before.IMAGE_TAG}"`)
    const out = join(dir, "dist/exit-image-20261231")
    expect(readdirSync(out)).toEqual([
      "dsh-bot-exit-exit-image-20261231.tar.zst.part00",
      "manifest.txt",
    ])
    const published = run("publish-image.sh", "--exit")
    expect(published, published.text).toMatchObject({ code: 0 })
    expect(published.text).toContain("exit-image-20261231: manifest")
    expect(run("check-image-release.sh", "--exit")).toMatchObject({ code: 0 })
  })

  it("is not needed for a release that names none", () => {
    const { dir, run } = tree()
    expect(readReleaseEnv(dir).EXIT_IMAGE_TAG).toBe("")
    const checked = run("check-image-release.sh", "--exit")
    expect(checked, checked.text).toMatchObject({ code: 0 })
    expect(checked.text).toContain("names no exit image")
    expect(existsSync(join(dir, "calls"))).toBe(false)
    expect(run("publish-image.sh", "--exit").code).not.toBe(0)
  })

  it("cannot take a base image's tag", () => {
    const { run } = tree()
    expect(run("export-image.sh", "--exit", "image-20261231").code).not.toBe(0)
  })
})
