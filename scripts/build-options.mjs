import { readFile } from "node:fs/promises"

export const TEXT_LOADERS = { ".txt": "text" }

const HOST_OPTIONS = {
  bundle: true,
  packages: "external",
  external: ["@loutres/*"],
  loader: TEXT_LOADERS,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  supported: { "import-attributes": true },
  logLevel: "warning",
}

export const CHUNK_NAMES = "chunks/[name]-[hash]"

export function hostBuildOptions(entry, outfile) {
  return { ...HOST_OPTIONS, entryPoints: [entry], outfile }
}

export function splitHostBuildOptions(entryPoints, outdir) {
  return { ...HOST_OPTIONS, entryPoints, outdir, splitting: true, chunkNames: CHUNK_NAMES }
}

export const CLIENT_EXTERNALS = ["react", "react/jsx-runtime", "react-dom", "@loutres/*"]

const NOVNC_H264_PROBE = "supportsWebCodecsH264Decode = await _checkWebCodecsH264DecodeSupport();"

export const deferNovncH264Probe = {
  name: "defer-novnc-h264-probe",
  setup(api) {
    api.onLoad({ filter: /@novnc[\\/]novnc[\\/]core[\\/]util[\\/]browser\.js$/ }, async (args) => {
      const source = await readFile(args.path, "utf8")
      if (!source.includes(NOVNC_H264_PROBE)) {
        throw new Error(
          `${args.path}: noVNC's H.264 probe line changed; update deferNovncH264Probe`,
        )
      }
      return {
        contents: source.replace(
          NOVNC_H264_PROBE,
          "_checkWebCodecsH264DecodeSupport().then((supported) => { supportsWebCodecsH264Decode = supported; });",
        ),
        loader: "js",
      }
    })
  },
}

export function clientBuildOptions(entry, outDir) {
  return {
    entryPoints: [entry],
    outdir: outDir,
    entryNames: "client",
    chunkNames: "client.[name]-[hash]",
    bundle: true,
    splitting: true,
    external: CLIENT_EXTERNALS,
    format: "esm",
    platform: "browser",
    target: "es2020",
    jsx: "automatic",
    minify: true,
    logLevel: "warning",
    write: false,
    metafile: true,
    plugins: [deferNovncH264Probe],
  }
}
