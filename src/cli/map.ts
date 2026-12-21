import { existsSync, renameSync, statSync } from "node:fs"
import path from "node:path"
import { build, createServer } from "vite"
import { countOf } from "../kit/count"
import { buildRepoMap } from "../map/build.ts"
import type { RepoMapData } from "../types/map.ts"
import { portArg, UsageError, type FlagSpec, type ParsedArgs } from "./args"
import { checkOutDir, MAP_PAGE, mapConfig, serveUntilInterrupted } from "./app"

/*
  `lighttable map [dir]`: the whole-repo architecture map. It serves the map
  live, builds it as a static site with --out, or prints its data with
  --json. Every mode only reads the repo.
*/

/**
 * Modules the default grouping stops splitting at. On a 1440x900 screen the
 * map fits four 248px module cards across at its 0.8 legibility floor, and
 * the matrix frame shows about 20 of its 30px rows: 24 modules is six rows of cards
 * and one short scroll of matrix, past which neither reads at a glance.
 */
const MAX_MODULES = 24

export const MAP_FLAGS: FlagSpec[] = [
  { name: "out", value: "<distDir>", help: "Build a static site there instead of serving, for lighttable preview --out or any static host." },
  { name: "json", help: "Print the map's data as JSON and exit: every file, import, module, edge and check." },
  { name: "max-modules", value: "<n>", help: `How many folder modules the grouping may split into (default ${MAX_MODULES}).` },
  { name: "open", help: "Open the served map in the default browser." },
]

function maxModules(args: ParsedArgs): number {
  const value = args.get("max-modules")
  if (value === undefined) return MAX_MODULES
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--max-modules must be a whole number of at least 1, not "${value}".`)
  return n
}

/** One line on what was mapped, the way the header counts it. */
function summary(data: RepoMapData, ms: number): string {
  const loc = data.files.reduce((sum, file) => sum + file.loc, 0)
  const cycles = data.checks.cycles.runtime.length
  return `Mapped ${data.meta.name}: ${countOf(data.files.length, "file")}, ${countOf(loc, "line")}, ${countOf(data.modules.length, "module")}, ${countOf(cycles, "runtime cycle")} in ${Math.round(ms)} ms.`
}

function timed(dir: string, limit: number): { data: RepoMapData; ms: number } {
  const start = performance.now()
  const data = buildRepoMap(dir, limit)
  return { data, ms: performance.now() - start }
}

export async function map(args: ParsedArgs): Promise<number> {
  const dir = path.resolve(args.positionals[0] ?? ".")
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new UsageError(`No folder at ${dir}.`)
  const limit = maxModules(args)
  const modes = ["json", "out"].filter((flag) => args.has(flag))
  if (modes.length > 1) throw new UsageError("--json and --out each choose what lighttable map does; give one.")
  if (modes.length && (args.has("port") || args.has("open"))) throw new UsageError(`--port and --open serve the map; --${modes[0]} does not.`)

  if (args.has("json")) {
    process.stdout.write(`${JSON.stringify(buildRepoMap(dir, limit), null, 2)}\n`)
    return 0
  }

  const out = args.get("out")
  if (out !== undefined) {
    const outDir = path.resolve(out)
    checkOutDir(outDir, dir, { readOnly: true, what: "the mapped folder" })
    const { data, ms } = timed(dir, limit)
    await build(mapConfig({ root: dir, read: () => data, outDir }))
    // A static host and lighttable preview serve index.html at the folder's root.
    renameSync(path.join(outDir, MAP_PAGE), path.join(outDir, "index.html"))
    console.log(`${summary(data, ms)}\nBuilt the map into ${outDir}. Serve it with lighttable preview --out ${outDir}, or from any static HTTP host.`)
    return 0
  }

  const { data, ms } = timed(dir, limit)
  console.log(summary(data, ms))
  const config = mapConfig({ root: dir, read: () => buildRepoMap(dir, limit) })
  const server = await createServer({ ...config, logLevel: "info", server: { ...config.server, port: portArg(args) ?? 5173, strictPort: args.has("port"), open: args.has("open") ? "/" : false } })
  await server.listen()
  server.printUrls()
  return serveUntilInterrupted(() => server.close())
}
