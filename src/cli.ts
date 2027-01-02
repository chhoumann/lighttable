import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parseArgs, portArg, usage, UsageError, type Command } from "./args.ts"
import { buildDocument, devDocument, serveDocument } from "./build.ts"
import { capture } from "./capture.ts"
import { DEFAULT_JOBS, replay } from "./replay.ts"
import { shortSha, showValue, TruthError } from "./model.ts"
import { BuildError, type Resolved } from "./resolve.ts"
import { ARTIFACT_BYTES, bytes } from "./single.ts"

const DIR = { name: "dir", value: "<docDir>", help: "The document folder: index.mdx and its captures/ (default .)." }

const PORT = { name: "port", value: "<n>", help: "The port to serve on." }

const STARTER = `# What this page is about

Write in Markdown. Any prose builds; nothing counts words or asks for sections.

<!--
Record evidence, then point at it instead of retyping it:

  lighttable capture --id stats --repo ../shop -- node stats.mjs

  The run left <Cite ref="lt:stats#/failed" /> checks failing.
  <Chart capture="stats" xKey="day" yKey="failed" />

Raw HTML needs no escaping:

  <Html>
    <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="var(--chart-1)" /></svg>
  </Html>
-->
`

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

function report({ bundle, warnings }: Resolved) {
  for (const warning of warnings) console.warn(`note: ${warning}`)
  const replays = Object.values(bundle.replay)
  const count = (status: string) => replays.filter((item) => item.status === status).length
  const missed = Object.values(bundle.undiscussedFiles).flat().length
  console.log(`Built "${bundle.title}": ${plural(Object.keys(bundle.captures).length, "capture")}, ${plural(bundle.refs.length, "reference")}, ${plural(missed, "undiscussed file")}${replays.length ? `, replay ${count("fresh")} fresh, ${count("changed")} changed, ${count("stale")} stale` : ""}`)
}

const COMMANDS: Command[] = [
  {
    name: "init",
    summary: "Start a document: a folder with an index.mdx.",
    positionals: [{ name: "docDir", help: "The folder to create." }],
    flags: [],
    async run(args) {
      const doc = docDir(args.positionals[0])
      const file = path.join(doc, "index.mdx")
      if (existsSync(file) || existsSync(path.join(doc, "index.md"))) throw new UsageError(`${doc} already holds a document.`)
      writeFileSync(file, STARTER)
      console.log(`${file}\nlighttable dev --dir ${args.positionals[0]} shows it as you write.`)
      return 0
    },
  },
  {
    name: "capture",
    summary: "Record evidence once, as captures/<id>.json.",
    details: "cmd runs a command and keeps its exit code and output, failures included. git-diff and git-blob read a clone. file copies a local text file. With --repo, cmd runs in a clean export of one commit.",
    positionals: [],
    flags: [
      DIR,
      { name: "id", value: "<id>", help: "The name an lt: reference uses." },
      { name: "kind", value: "<kind>", help: "cmd, git-diff, git-blob or file (default cmd)." },
      { name: "label", value: "<text>", help: "What a reader should call it." },
      { name: "repo", value: "<path>", help: "A clone: where the diff or file is read, or what cmd exports and runs in." },
      { name: "ref", value: "<ref>", help: "The commit for cmd and git-blob (default HEAD)." },
      { name: "base", value: "<ref>", help: "git-diff: the commit before." },
      { name: "head", value: "<ref>", help: "git-diff: the commit after (default HEAD)." },
      { name: "path", value: "<file>", help: "git-blob: a path in the repo. git-diff: only this file or folder. file: a local file." },
      { name: "lines", value: "<a-b>", help: "git-blob: only these lines." },
      { name: "setup", value: "<shell>", help: "cmd: run this in the export first, here and on replay, e.g. an install." },
      { name: "env", value: "<K|K=V>", repeat: true, help: "cmd: K passes this shell's value and records the name only; K=V is recorded whole." },
      { name: "expect-exit", value: "<n>", help: "cmd: the exit code this evidence asserts. A replay with another one is stale." },
      { name: "replace", help: "Record an existing id again." },
    ],
    rest: { name: "command", help: "cmd: what to run." },
    async run(args) {
      const expected = args.get("expect-exit")
      if (expected !== undefined && !/^\d{1,3}$/.test(expected)) throw new UsageError(`--expect-exit must be an exit code, not "${expected}".`)
      const record = await capture({
        doc: docDir(args.get("dir")), id: args.get("id") ?? "", kind: args.get("kind") ?? "cmd", replace: args.has("replace"),
        label: args.get("label"), repo: args.get("repo"), ref: args.get("ref"), base: args.get("base"), head: args.get("head"),
        path: args.get("path"), lines: args.get("lines"), setup: args.get("setup"), env: args.all("env"), argv: args.rest,
        ...(expected !== undefined && { expectExit: Number(expected) }),
      }, (text) => console.warn(`note: ${text}`))
      const facts = {
        cmd: () => record.kind === "cmd" && `exit ${record.exitCode} in ${record.durationMs} ms${record.ref ? ` at ${record.repo}@${shortSha(record.ref)}` : ""}${record.json === undefined ? "" : ", JSON"}`,
        "git-diff": () => record.kind === "git-diff" && `${plural(record.files.length, "file")} in ${shortSha(record.base)}..${shortSha(record.head)}`,
        "git-blob": () => record.kind === "git-blob" && `${record.path}:${record.startLine}-${record.endLine} at ${shortSha(record.ref)}`,
        file: () => record.kind === "file" && record.sourcePath,
      }
      console.log(`Captured lt:${record.id}: ${facts[record.kind]()}, sha256 ${record.sha256.slice(0, 12)}`)
      return 0
    },
  },
  {
    name: "replay",
    summary: "Run captured commands again at another commit and mark what no longer holds.",
    details: "Each command that was captured with --repo runs in a clean export of --ref. fresh: the same result. changed: the same exit code, other output. stale: it held when captured and fails now, or it now runs no tests.",
    positionals: [],
    flags: [
      DIR,
      { name: "repo", value: "<path>", help: "The clone to replay in; only its captures run (default each capture's own clone)." },
      { name: "ref", value: "<ref>", help: "The commit to replay at (default HEAD)." },
      { name: "ids", value: "<a,b>", help: "Only these captures." },
      { name: "jobs", value: "<n>", help: `Commands to run at a time (default ${DEFAULT_JOBS}).` },
    ],
    async run(args) {
      const ids = args.get("ids")?.split(",").filter(Boolean)
      const jobs = args.get("jobs")
      if (jobs !== undefined && !/^[1-9]\d?$/.test(jobs)) throw new UsageError(`--jobs must be a number from 1 to 99, not "${jobs}".`)
      const { results, replayedAt } = await replay({ doc: docDir(args.get("dir")), repo: args.get("repo"), ref: args.get("ref"), ids, ...(jobs && { jobs: Number(jobs) }) })
      for (const [id, result] of Object.entries(results)) {
        if (result.replayedAt === replayedAt) console.log(`${result.status.padEnd(7)} lt:${id} at ${shortSha(result.targetSha)}: ${result.reason}`)
      }
      return 0
    },
  },
  {
    name: "build",
    summary: "Check every reference and build a static page.",
    details: "Any Markdown is a valid document. The build fails only on an lt: reference without evidence, a capture changed after it was taken, MDX that does not render, an image a browser could not show, a leaked secret, or a file from outside the document folder. With --single-file it also notes what would keep the page from working as a GitHub PR artifact: more than 1 MiB, or anything it loads from the web.",
    positionals: [],
    flags: [
      DIR,
      { name: "out", value: "<path>", help: "The folder the static page goes in (default <docDir>/dist). With --single-file, a path ending in .html or .htm is the file itself." },
      { name: "single-file", help: "Write one HTML file that holds its scripts, styles, fonts and images, and nothing beside it." },
    ],
    async run(args) {
      const doc = docDir(args.get("dir"))
      const single = args.has("single-file")
      const built = await buildDocument(doc, path.resolve(args.get("out") ?? path.join(doc, "dist")), { single })
      for (const { ref, value } of built.bundle.refs) if (value !== undefined) console.log(`  ${ref} = ${showValue(value).split("\n")[0]!.slice(0, 80)}`)
      report(built)
      if (single) console.log(`One file of ${bytes(statSync(built.page).size)}; a GitHub PR artifact holds up to ${bytes(ARTIFACT_BYTES)}`)
      console.log(built.page)
      return 0
    },
  },
  {
    name: "dev",
    summary: "Edit with live reload, and a toolbar for pointing an agent at an element.",
    details: "Serves from a temp folder, so it never touches a build. Mistakes show on the page with their line. No build includes the toolbar.",
    positionals: [],
    flags: [DIR, PORT],
    async run(args) {
      await devDocument(docDir(args.get("dir")), portArg(args), report)
      return 0
    },
  },
  {
    name: "serve",
    summary: "Build, and serve the result on localhost.",
    positionals: [],
    flags: [DIR, PORT],
    async run(args) {
      await serveDocument(docDir(args.get("dir")), portArg(args), report)
      return 0
    },
  },
]

function docDir(given = "."): string {
  const doc = path.resolve(given)
  mkdirSync(doc, { recursive: true })
  return doc
}

async function main([name, ...argv]: string[]): Promise<number> {
  if (name === "--version") return console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version), 0
  const command = COMMANDS.find((item) => item.name === name)
  if (!command) {
    const list = `Usage: lighttable <command>\n\n${COMMANDS.map((item) => `  ${item.name.padEnd(8)} ${item.summary}`).join("\n")}\n\nlighttable <command> --help shows its flags.`
    if (name === undefined || name === "--help") return console.log(list), 0
    return console.error(`Unknown command "${name}".\n${list}`), 2
  }
  const end = argv.indexOf("--")
  if (argv.slice(0, end === -1 ? undefined : end).includes("--help")) return console.log(usage(command)), 0
  try {
    return await command.run(parseArgs(command, argv))
  } catch (error) {
    if (error instanceof UsageError) return console.error(`${error.message}\nlighttable ${command.name} --help shows its flags.`), 2
    if (error instanceof BuildError || error instanceof TruthError) return console.error(`${command.name} failed:\n${error.message}`), 1
    throw error
  }
}

process.exitCode = await main(process.argv.slice(2))
