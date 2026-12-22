import { existsSync, renameSync, statSync } from "node:fs"
import path from "node:path"
import { build, createServer } from "vite"
import { countOf } from "../kit/count"
import { buildRepoMap } from "../map/build.ts"
import { EnrichmentError, loadEnrichment } from "../map/enrich.ts"
import type { RepoMapData } from "../types/map.ts"
import { portArg, UsageError, type FlagSpec, type ParsedArgs } from "./args"
import { checkOutDir, MAP_PAGE, mapConfig, serveUntilInterrupted } from "./app"

/*
  `lighttable map [dir]`: the whole-repo architecture map. It serves the map
  live, builds it as a static site with --out, or prints its data with
  --json. Every mode only reads the repo. --enrich adds the concepts, notes
  and flows an agent wrote in a JSON file, each checked against the imports;
  the live map reloads when that file changes.
*/

/**
 * Modules the default grouping stops splitting at. On a 1440x900 screen the
 * map fits four 248px module cards across at its 0.8 legibility floor, and
 * the matrix frame shows about 20 of its 30px rows: 24 modules is six rows of cards
 * and one short scroll of matrix, past which neither reads at a glance.
 */
export const MAX_MODULES = 24

export const MAP_FLAGS: FlagSpec[] = [
  { name: "base", value: "<ref>", help: "Compare this commit with the head and report changed exports, dependencies and affected tests." },
  { name: "head", value: "<ref>", help: "Map this commit instead of the current working tree." },
  { name: "out", value: "<distDir>", help: "Build a static site there instead of serving, for lighttable preview --out or any static host." },
  { name: "json", help: "Print the map's data as JSON and exit: every file, import, module, edge and check." },
  { name: "max-modules", value: "<n>", help: `How many folder modules the grouping may split into (default ${MAX_MODULES}).` },
  {
    name: "enrich",
    value: "<file>",
    help: "A JSON file of concepts, explainers, edge notes and flows to draw over the imports. Every claim is checked against the code: a file in two concepts, or a note on an edge no import makes, fails.",
  },
  { name: "open", help: "Open the served map in the default browser." },
]

function maxModules(args: ParsedArgs): number {
  const value = args.get("max-modules")
  if (value === undefined) return MAX_MODULES
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--max-modules must be a whole number of at least 1, not "${value}".`)
  return n
}

/** What was mapped, the way the header counts it, and what the concepts ground. */
function summary(data: RepoMapData, ms: number): string {
  const loc = data.files.reduce((sum, file) => sum + file.loc, 0)
  const cycles = data.checks.cycles.runtime.length
  const lines = [`Mapped ${data.meta.name}: ${countOf(data.files.length, "file")}, ${countOf(loc, "line")}, ${countOf(data.modules.length, "module")}, ${countOf(cycles, "runtime cycle")} in ${Math.round(ms)} ms.`]
  if (data.diff) lines.push(`${countOf(data.diff.dependents.length, "dependent")}, ${countOf(data.diff.affectedTests.length, "affected test")}.`)
  if (data.dynamicBoundaries?.length) lines.push(`${countOf(data.dynamicBoundaries.length, "dynamic boundary", "dynamic boundaries")}. See Checks for source locations.`)
  const { conceptual } = data
  if (conceptual) {
    const unmapped = conceptual.unmappedFiles.length
    lines.push(
      `Grounded ${countOf(conceptual.modules.length, "concept")} in the imports: ${unmapped ? `${countOf(unmapped, "file")} unmapped` : `all ${countOf(data.files.length, "file")} mapped`}, ${countOf(conceptual.graph.edges.length, "edge")}, ${countOf(conceptual.checks.cycles.runtime.length, "runtime cycle")}.`,
    )
  }
  const notes = [data.annotations, conceptual?.annotations]
  const edges = notes.reduce((sum, note) => sum + (note?.edges.length ?? 0), 0)
  const flows = notes.reduce((sum, note) => sum + (note?.flows.length ?? 0), 0)
  if (notes.some(Boolean)) lines.push(`Annotated ${countOf(edges, "edge")} and ${countOf(flows, "flow")}.`)
  return lines.join("\n")
}

/** What --enrich found wrong, every problem on its own line. */
const refused = (file: string, error: EnrichmentError) => `--enrich ${file} does not hold up against the code:\n${error.message}`

export async function map(args: ParsedArgs): Promise<number> {
  const dir = path.resolve(args.positionals[0] ?? ".")
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new UsageError(`No folder at ${dir}.`)
  const limit = maxModules(args)
  const modes = ["json", "out"].filter((flag) => args.has(flag))
  if (modes.length > 1) throw new UsageError("--json and --out each choose what lighttable map does; give one.")
  if (modes.length && (args.has("port") || args.has("open"))) throw new UsageError(`--port and --open serve the map; --${modes[0]} does not.`)
  const given = args.get("enrich")
  const enrich = given === undefined ? undefined : path.resolve(given)
  if (enrich !== undefined && (!existsSync(enrich) || !statSync(enrich).isFile())) throw new UsageError(`No enrichment file at ${given}.`)
  const load = () => buildRepoMap(dir, limit, enrich === undefined ? undefined : loadEnrichment(enrich, dir), { base: args.get("base"), head: args.get("head") })
  const out = args.get("out")
  const outDir = out === undefined ? undefined : path.resolve(out)
  if (outDir !== undefined) checkOutDir(outDir, dir, { readOnly: true, what: "the mapped folder", keep: enrich === undefined ? [] : [{ path: given!, what: "the enrichment file" }] })

  let data: RepoMapData
  const start = performance.now()
  try {
    data = load()
  } catch (error) {
    if (!(error instanceof EnrichmentError)) throw error
    console.error(refused(given!, error))
    return 1
  }
  const ms = performance.now() - start

  if (args.has("json")) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    return 0
  }

  if (outDir !== undefined) {
    await build(mapConfig({ root: dir, read: () => data, outDir }))
    // A static host and lighttable preview serve index.html at the folder's root.
    renameSync(path.join(outDir, MAP_PAGE), path.join(outDir, "index.html"))
    console.log(`${summary(data, ms)}\nBuilt the map into ${outDir}. Serve it with lighttable preview --out ${outDir}, or from any static HTTP host.`)
    return 0
  }

  console.log(summary(data, ms))
  // A reload reads the repo and the enrichment again. One that no longer holds up shows its problems over the page and in Vite's log, without a stack, and the server stays up.
  const read = () => {
    try {
      return load()
    } catch (error) {
      if (!(error instanceof EnrichmentError)) throw error
      const message = refused(given!, error)
      throw Object.assign(new Error(message), { stack: message })
    }
  }
  const config = mapConfig({ root: dir, read, watch: enrich === undefined ? [] : [enrich] })
  const server = await createServer({ ...config, logLevel: "info", server: { ...config.server, port: portArg(args) ?? 5173, strictPort: args.has("port"), open: args.has("open") ? "/" : false } })
  await server.listen()
  server.printUrls()
  return serveUntilInterrupted(() => server.close())
}
