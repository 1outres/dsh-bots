#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { PACKAGE_DIRECTORIES, PLATFORM_PACKAGES } from "./package-kinds.mjs"

export const PNPMFILE = `export const hooks = {
  updateConfig(config) {
    return { ...config, verifyDepsBeforeRun: false }
  },
}
`

const REQUIRED_BUILDS = {
  "@loutres/dsh-connectors": ["lib/index.js", "lib/index.d.ts"],
  "@loutres/dsh-connectors-default": ["lib/index.js", "lib/mail-service.d.ts"],
}

export function checkoutRoot(moduleUrl) {
  return resolve(fileURLToPath(new URL("..", moduleUrl)))
}

export function platformRootCandidates(root) {
  return [resolve(root, "..", "dsh-connectors"), resolve(root, "..", "..", "..", "dsh-connectors")]
}

export function platformRootOf(root) {
  const found = platformRootCandidates(root).find((path) =>
    existsSync(join(path, "packages", "dsh-connectors", "package.json")),
  )
  if (found === undefined) {
    throw new Error(
      `no dsh-connectors checkout beside ${root}; pass its path: pnpm link-platform <path>`,
    )
  }
  return found
}

export function platformDirectoryOf(platformRoot, name) {
  return join(platformRoot, "packages", name.slice(name.indexOf("/") + 1))
}

export function platformLinkArguments(platformRoot) {
  return PLATFORM_PACKAGES.map((name) => platformDirectoryOf(platformRoot, name))
}

export function linkPathOf(root, directory, name) {
  return join(root, "packages", directory, "node_modules", ...name.split("/"))
}

function snapshot(root) {
  return [
    join(root, "package.json"),
    ...PACKAGE_DIRECTORIES.map((directory) => join(root, "packages", directory, "package.json")),
    join(root, "pnpm-workspace.yaml"),
    join(root, "pnpm-lock.yaml"),
  ].map((path) => [path, readFileSync(path, "utf8")])
}

function restore(files) {
  for (const [path, content] of files) writeFileSync(path, content)
}

function platformManifest(directory) {
  const path = join(directory, "package.json")
  if (!existsSync(path)) throw new Error(`the platform package ${directory} has no package.json`)
  return JSON.parse(readFileSync(path, "utf8"))
}

function checkPlatform(platformRoot) {
  for (const name of PLATFORM_PACKAGES) {
    const directory = platformDirectoryOf(platformRoot, name)
    const manifest = platformManifest(directory)
    if (manifest.name !== name) {
      throw new Error(`${directory} is ${manifest.name}, not ${name}`)
    }
    const missing = REQUIRED_BUILDS[name].filter((file) => !existsSync(join(directory, file)))
    if (missing.length > 0) {
      throw new Error(
        `${name} is not built in ${platformRoot}: run pnpm install && pnpm build there (missing ${missing.join(", ")})`,
      )
    }
  }
}

function checkLinks(root, platformRoot) {
  for (const directory of PACKAGE_DIRECTORIES) {
    for (const name of PLATFORM_PACKAGES) {
      const link = linkPathOf(root, directory, name)
      const target = realpathSync(platformDirectoryOf(platformRoot, name))
      if (!existsSync(link) || realpathSync(link) !== target) {
        throw new Error(`${link} does not link to ${target}`)
      }
    }
  }
}

function pnpmfileOf(root) {
  return join(root, ".pnpmfile.mjs")
}

function writeLocalPnpmfile(root) {
  const path = pnpmfileOf(root)
  if (existsSync(path)) {
    if (readFileSync(path, "utf8") !== PNPMFILE) {
      throw new Error(
        `${path} exists and is not the file link-platform writes; move it away and try again`,
      )
    }
    return false
  }
  writeFileSync(path, PNPMFILE)
  return true
}

function link(root, platformRoot) {
  checkPlatform(platformRoot)
  const files = snapshot(root)
  const createdPnpmfile = writeLocalPnpmfile(root)
  try {
    const result = spawnSync("pnpm", ["link", ...platformLinkArguments(platformRoot)], {
      cwd: join(root, "packages", "dsh-bots"),
      stdio: "inherit",
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`pnpm link exited with ${result.status}`)
    checkLinks(root, platformRoot)
  } catch (error) {
    if (createdPnpmfile) rmSync(pnpmfileOf(root), { force: true })
    throw error
  } finally {
    restore(files)
  }
  console.log(
    `linked the platform from ${platformRoot}; the link entries in package.json, pnpm-workspace.yaml and pnpm-lock.yaml were restored`,
  )
}

function unlink(root, platformRoot) {
  const path = pnpmfileOf(root)
  if (existsSync(path)) {
    if (readFileSync(path, "utf8") !== PNPMFILE) {
      throw new Error(`${path} is not the file link-platform writes; move it away before unlinking`)
    }
  }
  const links = PACKAGE_DIRECTORIES.flatMap((directory) =>
    PLATFORM_PACKAGES.map((name) => {
      const link = linkPathOf(root, directory, name)
      if (!existsSync(link)) return undefined
      if (!lstatSync(link).isSymbolicLink()) {
        throw new Error(`${link} is not a symbolic link; move it away before unlinking`)
      }
      const target = realpathSync(platformDirectoryOf(platformRoot, name))
      if (realpathSync(link) !== target) {
        throw new Error(`${link} links to ${realpathSync(link)}, not ${target}`)
      }
      return link
    }),
  ).filter((link) => link !== undefined)
  for (const link of links) rmSync(link)
  if (existsSync(path)) rmSync(path)
  console.log(`removed ${links.length} platform links and the local pnpmfile`)
}

function main() {
  const args = process.argv.slice(2)
  const remove = args.includes("--remove")
  const rest = args.filter((arg) => arg !== "--remove")
  if (rest.length > 1) {
    console.error("usage: pnpm link-platform [platform-checkout]")
    console.error("       pnpm unlink-platform [platform-checkout]")
    process.exit(1)
  }
  const root = checkoutRoot(import.meta.url)
  const platformRoot = rest[0] === undefined ? platformRootOf(root) : resolve(rest[0])
  try {
    if (remove) unlink(root, platformRoot)
    else link(root, platformRoot)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main()
