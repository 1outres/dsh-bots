#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const JAVA_MAJOR = "21"
const JAVA_TARGET = "17"
const MIN_API = "34"
const BUILD_TIME_ZONE = "UTC"
const R8 = {
  file: "r8-9.6.3.jar",
  url: "https://dl.google.com/dl/android/maven2/com/android/tools/r8/9.6.3/r8-9.6.3.jar",
  sha256: "1b6a1ae2e088c7821256c71e1e5df7b0d0b1e4ed397bede779bfe116754895ac",
}
const PLATFORM = {
  file: "platform-36_r02.zip",
  url: "https://dl.google.com/android/repository/platform-36_r02.zip",
  sha256: "37607369a28c5b640b3a7998868d45898ebcb777565a0e85f9acf36f29631d2e",
}
const ANDROID_JAR = "android-36/android.jar"
const JAR = "dsh-android-helper.jar"

const inPackage = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url))
const sources = inPackage("android-helper/src")
const output = inPackage("rows/android-device/helper")
const downloads = inPackage("node_modules/.cache/dsh-android-helper")

const sha256 = (data) => createHash("sha256").update(data).digest("hex")
const run = (program, args, cwd) =>
  execFileSync(program, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TZ: BUILD_TIME_ZONE },
    stdio: ["ignore", "pipe", "inherit"],
  })

async function readIfThere(path) {
  try {
    return await readFile(path)
  } catch (error) {
    if (error.code === "ENOENT") return undefined
    throw error
  }
}

async function download({ file, url, sha256: expected }) {
  const path = join(downloads, file)
  const kept = await readIfThere(path)
  if (kept !== undefined && sha256(kept) === expected) return path
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  const data = Buffer.from(await response.arrayBuffer())
  if (sha256(data) !== expected) throw new Error(`${url} is not the pinned file: ${sha256(data)}`)
  await mkdir(downloads, { recursive: true })
  await writeFile(`${path}.part`, data)
  await rename(`${path}.part`, path)
  return path
}

async function filesIn(directory, extension) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

async function build(work) {
  const version = run("javac", ["-version"], work).trim()
  if (!version.startsWith(`javac ${JAVA_MAJOR}.`)) {
    throw new Error(`the helper is built with JDK ${JAVA_MAJOR}, but this is ${version}`)
  }
  const [r8, platform] = await Promise.all([download(R8), download(PLATFORM)])
  run("jar", ["--extract", "--file", platform, ANDROID_JAR], work)
  const androidJar = join(work, ANDROID_JAR)
  const classes = join(work, "classes")
  const target = ["-source", JAVA_TARGET, "-target", JAVA_TARGET, "-Xlint:-options"]
  run(
    "javac",
    [
      "-encoding",
      "UTF-8",
      ...target,
      "-classpath",
      androidJar,
      "-d",
      classes,
      ...(await filesIn(sources, ".java")),
    ],
    work,
  )
  const jar = join(work, JAR)
  const dexer = ["-cp", r8, "com.android.tools.r8.D8", "--release", "--min-api", MIN_API]
  run(
    "java",
    [...dexer, "--lib", androidJar, "--output", jar, ...(await filesIn(classes, ".class"))],
    work,
  )
  return readFile(jar)
}

const work = await mkdtemp(join(tmpdir(), "dsh-android-helper-"))
try {
  const jar = await build(work)
  const built = sha256(jar)
  if (process.argv.includes("--check")) {
    const committed = sha256(await readFile(join(output, JAR)))
    if (committed !== built) {
      throw new Error(`the committed ${JAR} is ${committed}, but its sources build ${built}`)
    }
    console.log(`${JAR} is what its sources build: ${built}`)
  } else {
    await mkdir(output, { recursive: true })
    await writeFile(join(output, JAR), jar)
    await writeFile(
      join(output, "helper.json"),
      `${JSON.stringify({ jar: JAR, sha256: built }, null, 2)}\n`,
    )
    console.log(`built ${JAR}, ${jar.length} bytes: ${built}`)
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
