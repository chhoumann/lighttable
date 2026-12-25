/*
  Times every stage that reads a document or its evidence at 1x, 5x and 10x
  size, then the inputs meant to break it, then whole builds through the
  command.

    pnpm run bench            a table, after a warmup
    pnpm run bench --json     the same numbers for a machine
*/
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { cpus, loadavg, tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { digest } from "../src/capture.ts"
import { compareLines, hunkLines, parseDiff } from "../src/diff.ts"
import { parseDocument } from "../src/parse.ts"
import { resolve, undiscussedFiles } from "../src/resolve.ts"
import { findLeaks } from "../src/text.ts"
import { hostileInputs, sampleDiff, sampleDocument } from "./samples.ts"

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist/cli.js")
const SCALES = [1, 5, 10] as const

interface Timing { p50: number; p95: number }

/** Runs for about `budget` milliseconds, and at least five times. */
function time(run: () => unknown, budget = 700): Timing {
  const all: number[] = []
  for (let spent = 0; all.length < 5 || (spent < budget && all.length < 200); spent += all.at(-1)!) {
    const start = performance.now()
    run()
    all.push(performance.now() - start)
  }
  all.sort((a, b) => a - b)
  return { p50: all[Math.floor(all.length / 2)]!, p95: all[Math.floor(all.length * 0.95)]! }
}

/** A folder with a document of `kb` kilobytes and `count` captures it cites, as `capture` would have written them. */
function sampleFolder(root: string, kb: number, count: number, diffLines: number): string {
  const doc = path.join(root, `doc-${kb}`)
  mkdirSync(path.join(doc, "captures"), { recursive: true })
  const save = (id: string, record: object) => {
    const facts = { v: 1, id, capturedAt: "2026-01-01T00:00:00.000Z", ...record }
    writeFileSync(path.join(doc, "captures", `${id}.json`), JSON.stringify({ ...facts, sha256: digest(facts) }))
  }
  for (let i = 0; i < 50; i++) save(`c${i}`, { kind: "file", sourcePath: "run.json", text: "x".repeat(i < count ? 2000 : 1), json: Object.assign([{ day: "Mon", failed: i }]) })
  save("change", { kind: "git-diff", repo: "acme/shop", base: "a".repeat(40), head: "b".repeat(40), files: parseDiff(sampleDiff(diffLines)) })
  writeFileSync(path.join(doc, "index.mdx"), sampleDocument(kb).replaceAll("#/failed", "#/0/failed"))
  return doc
}

const root = mkdtempSync(path.join(tmpdir(), "lighttable-bench-"))
try {
  // The compiler has to be warm, or the small sizes measure the engine and not the parser.
  for (let i = 0; i < 12; i++) parseDocument(sampleDocument(20))
  for (let i = 0; i < 40; i++) parseDiff(sampleDiff(500)).forEach((file) => file.hunks.forEach(hunkLines))

  const folders = SCALES.map((scale) => sampleFolder(root, 20 * scale, 5 * scale, 500 * scale))
  const stages: Record<string, (i: number) => () => unknown> = {
    "parse MDX, 20 / 100 / 200 KB": (i) => { const text = sampleDocument(20 * SCALES[i]!); return () => parseDocument(text) },
    "parse diff, 500 / 2,500 / 5,000 lines": (i) => { const text = sampleDiff(500 * SCALES[i]!); return () => parseDiff(text) },
    "number and pair diff lines": (i) => { const files = parseDiff(sampleDiff(500 * SCALES[i]!)); return () => files.forEach((file) => file.hunks.forEach(hunkLines)) },
    "find undiscussed files": (i) => {
      const files = parseDiff(sampleDiff(500 * SCALES[i]!))
      const { mentions } = parseDocument(sampleDocument(20 * SCALES[i]!))
      return () => undiscussedFiles({ v: 1, id: "d", kind: "git-diff", repo: "", base: "", head: "", capturedAt: "", sha256: "", files }, mentions, new Set())
    },
    "scan for leaks": (i) => { const text = sampleDocument(20 * SCALES[i]!) + sampleDiff(500 * SCALES[i]!); return () => findLeaks(text) },
    "compare two outputs": (i) => { const lines = sampleDiff(500 * SCALES[i]!).split("\n"); const other = lines.map((line, k) => (k % 50 ? line : `${line}!`)); return () => compareLines(lines, other) },
    "resolve a folder (parse, verify, link, scan)": (i) => () => resolve(folders[i]!),
    "whole build, with Node starting": (i) => () => {
      const { status, stderr } = spawnSync(process.execPath, [CLI, "build", "--dir", folders[i]!], { encoding: "utf8" })
      if (status !== 0) throw new Error(stderr)
    },
  }
  const scaling = Object.fromEntries(Object.entries(stages).map(([name, stage]) => {
    const timings = SCALES.map((_, i) => time(stage(i)))
    return [name, { "1x": timings[0]!, "5x": timings[1]!, "10x": timings[2]!, growth: timings[2]!.p50 / timings[0]!.p50 }]
  }))
  const halves = hostileInputs(25 * 1024)
  const hostile = Object.fromEntries(Object.entries(hostileInputs()).map(([name, text]) => [name, { parse: time(() => parseDocument(text), 60).p50, leaks: time(() => findLeaks(text), 20).p50, half: time(() => parseDocument(halves[name]!), 60).p50 }]))

  if (process.argv.includes("--json")) console.log(JSON.stringify({ node: process.version, cpu: cpus()[0]!.model, load: loadavg()[0], scaling, hostile }, null, 2))
  else {
    const ms = (value: number) => value.toFixed(value < 10 ? 2 : 0)
    const cell = ({ p50, p95 }: Timing) => `${ms(p50)} / ${ms(p95)}`.padStart(15)
    console.log(`Node ${process.version}, ${cpus()[0]!.model.trim()}, load ${loadavg()[0]!.toFixed(1)}. Milliseconds, p50 / p95.\n`)
    console.log(`${"".padEnd(46)}${["1x", "5x", "10x"].map((name) => name.padStart(15)).join("")}   10x costs`)
    for (const [name, row] of Object.entries(scaling)) console.log(`${name.padEnd(46)}${cell(row["1x"])}${cell(row["5x"])}${cell(row["10x"])}${`${row.growth.toFixed(1)}x`.padStart(12)}`)
    console.log(`\n${"50 KB built to be slow".padEnd(46)}${"parse 25 KB".padStart(15)}${"parse 50 KB".padStart(15)}${"scan for leaks".padStart(15)}`)
    for (const [name, row] of Object.entries(hostile)) console.log(`${name.padEnd(46)}${ms(row.half).padStart(15)}${ms(row.parse).padStart(15)}${ms(row.leaks).padStart(15)}`)
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}
