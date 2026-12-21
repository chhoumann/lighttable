import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { TraceExcerpt } from "../types/review"
import { UsageError, type ParsedArgs } from "./args"
import { TRACE_MAX_BYTES } from "./gates"
import { textProblems } from "../privacy"
import { citersOf, dataFile, requirePackets, reviewsDir, type Packet } from "./reviews"

/*
  Records a trace excerpt: a small text file that shows where a decision was
  made, copied verbatim into <slug>/traces/<id>.<ext> and listed in
  data/traces.json with its digest and the quote a citation highlights. Any
  harness or tool can produce it: lighttable never parses the format, so a
  plain-text chat log, a JSONL session or a Markdown note all work. It never
  takes a whole session log: the file must be at most TRACE_MAX_BYTES, hold
  the quote verbatim, and hold no em dash, credential or real email address,
  so the author cuts and redacts the lines first.
*/

const ID = /^[a-z0-9][a-z0-9-]*$/
const EXTENSION = /^\.[a-z0-9]+$/

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"

function readTraces(packet: Packet): { traces: TraceExcerpt[]; save: () => void } {
  const file = dataFile(packet, "traces")
  const traces: TraceExcerpt[] = existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { traces?: TraceExcerpt[] }).traces ?? []) : []
  return { traces, save: () => writeFileSync(file, json({ traces })) }
}

function remove(packet: Packet, id: string): number {
  const { traces, save } = readTraces(packet)
  const at = traces.findIndex((item) => item.id === id)
  if (at === -1) throw new UsageError(`${packet.slug} has no trace "${id}". Traces there: ${traces.map((item) => item.id).join(", ") || "none"}.`)
  const [trace] = traces.splice(at, 1)
  if (trace!.file.startsWith("traces/")) rmSync(path.join(packet.dir, trace!.file), { force: true })
  save()
  console.log(`Removed trace ${id} and ${trace!.file}.`)
  const cited = citersOf(packet, "trace", id)
  if (cited.length) console.log(`Still cited by ${cited.join(", ")}: verify fails until nothing cites it.`)
  return 0
}

export async function trace(args: ParsedArgs): Promise<number> {
  const slug = args.positionals[0]
  if (!slug) throw new UsageError("Name the packet: lighttable trace <slug> --id <id> ...")
  const packet = requirePackets(reviewsDir(args), slug)[0]!
  const rm = args.get("rm")
  if (rm !== undefined) return remove(packet, rm)

  const id = args.get("id")
  const title = args.get("title")?.trim()
  const from = args.get("from")
  const excerpt = args.get("excerpt")
  if (!id || !ID.test(id)) throw new UsageError("--id is required: lowercase letters, digits and dashes, e.g. retry-choice.")
  if (!title) throw new UsageError("--title is required: what the excerpt shows, in plain words.")
  if (!from) throw new UsageError("--from is required: the excerpt file, cut from the trace and redacted.")
  if (!excerpt?.trim()) throw new UsageError("--excerpt is required: the verbatim lines a citation highlights.")
  const timestamp = args.get("timestamp")
  if (timestamp !== undefined && Number.isNaN(Date.parse(timestamp))) throw new UsageError(`--timestamp ${timestamp} is not an ISO 8601 time, e.g. 2026-12-16T14:03:00Z.`)
  const source = path.resolve(from)
  if (!existsSync(source) || !statSync(source).isFile()) throw new UsageError(`--from ${from} is not a file.`)
  const size = statSync(source).size
  if (size > TRACE_MAX_BYTES) {
    throw new UsageError(`--from ${from} is ${Math.ceil(size / 1024)} KB; a trace excerpt holds at most ${TRACE_MAX_BYTES / 1024} KB. Cut the lines around the excerpt into their own file.`)
  }
  const bytes = readFileSync(source)
  const text = bytes.toString("utf8")
  if (!text.includes(excerpt)) throw new UsageError(`--excerpt is not in ${from} verbatim; copy the lines exactly as the file holds them.`)
  const problems = textProblems(text)
  if (problems.length) throw new UsageError(`${from} cannot ship in a review until it is redacted:\n${problems.map((problem) => `  ${problem}`).join("\n")}`)

  const extension = path.extname(source).toLowerCase() || ".txt"
  if (!EXTENSION.test(extension)) throw new UsageError(`--from ${from}: its extension "${extension}" is not letters and digits; rename it, e.g. to .txt.`)
  const file = `traces/${id}${extension}`
  const { traces, save } = readTraces(packet)
  const previous = traces.find((item) => item.id === id)
  if (previous && previous.file !== file && previous.file.startsWith("traces/")) rmSync(path.join(packet.dir, previous.file), { force: true })
  mkdirSync(path.join(packet.dir, "traces"), { recursive: true })
  writeFileSync(path.join(packet.dir, file), bytes)
  const entry: TraceExcerpt = {
    id,
    title,
    ...(args.get("source") ? { sourceLabel: args.get("source") } : {}),
    ...(timestamp ? { timestamp } : {}),
    file,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    excerpt,
  }
  if (previous) traces[traces.indexOf(previous)] = entry
  else traces.push(entry)
  save()
  console.log(`${previous ? "Replaced" : "Recorded"} trace ${id} in ${packet.slug}/${file} (sha256 ${entry.sha256.slice(0, 12)}).`)
  console.log(`Cite it as [label](trace:${id}) in prose, or { "kind": "trace", "id": "${id}" } in a decision's evidence.`)
  return 0
}
