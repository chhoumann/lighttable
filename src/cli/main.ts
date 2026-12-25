import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { build, createServer, preview } from "vite"
import { parseArgs, portArg, usage, UsageError, type Command } from "./args"
import { appConfig, checkOutDir, defaultOutDir, PACKAGE_ROOT, serveUntilInterrupted } from "./app"
import { classify } from "./classify"
import { extract } from "./extract"
import { init } from "./init"
import { map, MAP_FLAGS } from "./map"
import { prove } from "./prove"
import { DEFAULT_QA_OUT, qa } from "./qa"
import { readerText } from "./readerText"
import { DIR_FLAG, requirePackets, REVIEW_FLAG, reviewsDir, selectPackets } from "./reviews"
import { skill } from "./skill"
import { trace } from "./trace"
import { verify } from "./verify"

const OUT_FLAG = { name: "out", value: "<distDir>", help: "Where the built site goes (default <reviewsDir>/dist)." }
const PORT_FLAG = { name: "port", value: "<n>", help: "The port to serve on." }

const COMMANDS: Command[] = [
  {
    name: "init",
    summary: "Scaffold a review packet.",
    details:
      "Creates <reviewsDir>/<slug>/ with README.md, data/review-core.json and data/receipts.json. lighttable loads data/ itself; primers, decisions, traces and the walkthrough are optional files you add when the change earns them, and index.tsx only for visuals. With --target-repo, the SHAs, file and line counts and a subsystem per top-level folder come from git. Without --base and --head the SHAs are zeros, which verify rejects.",
    positionals: [{ name: "slug", help: "The packet's folder name and id, e.g. acme-api-pr42." }],
    flags: [
      DIR_FLAG,
      { name: "target-repo", value: "<path>", help: "A clone of the repository under review. init resolves --base and --head there, pins base to their merge base, and writes the diff's counts and subsystems." },
      { name: "repo", value: "<owner/repo>", help: "The repository under review (default the GitHub origin of --target-repo)." },
      { name: "pr", value: "<n>", help: "Optional pull request number." },
      { name: "title", value: "<text>", help: "The review's title (default <owner/repo> #<n>)." },
      { name: "base", value: "<ref>", help: "The pinned base commit: a SHA, or with --target-repo any ref, e.g. origin/main." },
      { name: "head", value: "<ref>", help: "The pinned head commit: a SHA, or with --target-repo any ref, e.g. a branch or HEAD." },
    ],
    run: (args) => init(args, reviewsDir(args)),
  },
  {
    name: "dev",
    summary: "Serve the reviews with hot reload.",
    details: "Adding or removing a packet updates the hub without a restart. An Agentation toolbar lets you click an element and copy a note about it for an agent; no build includes it.",
    positionals: [],
    flags: [DIR_FLAG, REVIEW_FLAG, PORT_FLAG],
    async run(args) {
      const dir = reviewsDir(args)
      const only = args.get("review")
      selectPackets(dir, only)
      const config = appConfig({ dir, only })
      const server = await createServer({ ...config, logLevel: "info", server: { ...config.server, port: portArg(args) ?? 5173, strictPort: args.has("port") } })
      await server.listen()
      server.printUrls()
      return serveUntilInterrupted(() => server.close())
    },
  },
  {
    name: "build",
    summary: "Build a static site.",
    details:
      "Without --review, builds a hub of every packet; with --review, builds that packet alone with no other packet's code, data, or assets. Serve over HTTP via lighttable preview or any static host (browsers block ES modules over file://). Empties --out first.",
    positionals: [],
    flags: [DIR_FLAG, REVIEW_FLAG, OUT_FLAG],
    async run(args) {
      const dir = reviewsDir(args)
      const only = args.get("review")
      requirePackets(dir, only)
      const outDir = path.resolve(args.get("out") ?? defaultOutDir(dir))
      checkOutDir(outDir, dir)
      await build(appConfig({ dir, only, outDir }))
      // A browser refuses the site's module script from file://, so it needs an HTTP server.
      console.log(`Built ${only ? `${only} alone` : "the hub"} into ${outDir}. Serve it with lighttable preview --out ${outDir}, or from any static HTTP host.`)
      return 0
    },
  },
  {
    name: "preview",
    summary: "Serve a built site.",
    positionals: [],
    flags: [DIR_FLAG, { ...OUT_FLAG, help: "The built site to serve (default <reviewsDir>/dist)." }, PORT_FLAG],
    async run(args) {
      const dir = reviewsDir(args)
      const outDir = path.resolve(args.get("out") ?? defaultOutDir(dir))
      if (!existsSync(path.join(outDir, "index.html"))) throw new UsageError(`Nothing built at ${outDir}. Run lighttable build first.`)
      // Vite serves build.outDir and warns when that is its root, so the root is the folder that holds the site.
      const server = await preview({
        configFile: false,
        root: path.dirname(outDir),
        base: "./",
        logLevel: "info",
        build: { outDir },
        preview: { port: portArg(args) ?? 4173, strictPort: args.has("port") },
      })
      server.printUrls()
      return serveUntilInterrupted(() => server.close())
    },
  },
  {
    name: "verify",
    summary: "Check packets against their rules and, with --target-repo, against git.",
    details:
      "Checks the change brief, primers, decisions, open questions, proofs, receipts, trace excerpts, plain wording, reading budgets and view citations, plus strict schema validity (an unknown field fails), ids, counts, sparse code notes, and privacy rules (no em dashes, credentials, or personal emails). With --target-repo, runs read-only git checks for diff counts, anchors, hunks, witness quotes, and migration schemas. With --sem-jiff, reports structural vs behavioral changes. Checks every packet when --review is omitted; exits 1 on failure.",
    positionals: [],
    flags: [
      DIR_FLAG,
      REVIEW_FLAG,
      { name: "target-repo", value: "<path>", help: "A clone of the repository under review." },
      { name: "base", value: "<ref>", help: "Check architecture dependencies against this base in --target-repo or the current repository." },
      { name: "sem-jiff", help: "Run @plannotator/sem-jiff read-only over --target-repo and report mechanical vs behavioral diff breakdown." },
    ],
    run: verify,
  },
  {
    name: "prove",
    summary: "Run a command at the pinned base or head and record it as a receipt.",
    details:
      "Exports <sha> from --target-repo with git archive into a temp folder, runs the command there without touching the repo, saves full output to <slug>/receipts/<id>.log, and writes the receipt to data/receipts.json. Failing commands still record receipts; rerunning an id replaces it. The command runs the change set's code, so it gets a scrubbed environment without your tokens; name what it needs with --env. Cite it as [label](receipt:<id>), or as proof { kind: \"executed\", receiptId } on an open question, or pass --rm <id> to delete it.",
    positionals: [{ name: "slug", help: "The packet the receipt belongs to." }],
    flags: [
      DIR_FLAG,
      { name: "target-repo", value: "<path>", help: "A clone of the repository under review." },
      { name: "id", value: "<id>", help: "The receipt's id, e.g. tests-head." },
      { name: "sha", value: "<head|base>", help: "Run at meta.head or meta.base." },
      {
        name: "excerpt",
        value: "<text>",
        help: "The output line(s) a citation of the run shows, several lines allowed (default the last line). Must appear in the output; one that does not keeps the run with its last line and exits 1. Without -- <command>, picks it from receipt --id's saved log and runs nothing.",
      },
      { name: "label", value: "<text>", help: "What the run shows, in plain words, displayed instead of the command. Without -- <command>, relabels receipt --id and runs nothing." },
      { name: "with", value: "<src>[:<dest>]", repeat: true, help: "Copy a local file into the export (at <dest>, default its name) and snapshot it into receipts/probes/ with its SHA-256. Repeatable." },
      { name: "setup", value: "<shell command>", help: "Prepare the export first, e.g. install dependencies. Recorded, but kept out of the command and the log." },
      {
        name: "env",
        value: "<name>[=<value>]",
        repeat: true,
        help: "Pass one more environment variable to --setup and the command, from this shell or as given. They otherwise see only PATH, HOME, temp dirs, locale, terminal, CI and color switches, and XDG_*. The receipt records each as given, a name from this shell without its value. Repeatable.",
      },
      { name: "rm", value: "<id>", help: "Delete this receipt, its log and its probe snapshots, and run nothing." },
    ],
    rest: { name: "command", help: "The command to run, e.g. -- npm test. Leave it out to change only --excerpt or --label." },
    run: prove,
  },
  {
    name: "trace",
    summary: "Record a verified excerpt of a working trace that shows where a decision was made.",
    details:
      "Copies --from, a small excerpt you cut from any trace (an agent session, a chat log, a design thread) and redacted, verbatim into <slug>/traces/<id>.<ext>, and writes its sha256 and --excerpt to data/traces.json. lighttable never parses the format. Refuses a file over 256 KB, one that does not hold --excerpt verbatim, and one with an em dash, a credential or a real email address. Rerunning an id replaces it. Cite it as [label](trace:<id>), or pass --rm <id> to delete it.",
    positionals: [{ name: "slug", help: "The packet the excerpt belongs to." }],
    flags: [
      DIR_FLAG,
      { name: "id", value: "<id>", help: "The excerpt's id, e.g. retry-choice." },
      { name: "title", value: "<text>", help: "What the excerpt shows, in plain words." },
      { name: "from", value: "<file>", help: "The excerpt file to copy in." },
      { name: "excerpt", value: "<text>", help: "The verbatim lines a citation highlights. Must appear in --from." },
      { name: "source", value: "<label>", help: "Where it came from, in words, e.g. \"Implementation session log\"." },
      { name: "timestamp", value: "<iso>", help: "When it was written, as an ISO 8601 time." },
      { name: "rm", value: "<id>", help: "Delete this excerpt and its file, and record nothing." },
    ],
    run: trace,
  },
  {
    name: "extract",
    summary: "Import a githubnext/projections comparison as a projection proof.",
    details:
      "Reads a projections.comparison version 0 document (projections compare <base>..<head> --output <file>), strips it to the changed items and the context Projections names for them, and writes <slug>/projections/<id>.json. Prints the proof to cite. --enforce records projections enforce output (its text, --json or --sarif). --write-db maps a database/v0 comparison into data/database-schema.json; --write-map maps architecture/v0 or graph/v0 into data/architecture-diff.json. Either keeps what the file already says and updates only which items exist and their status. Projections itself is never run.",
    positionals: [],
    flags: [
      DIR_FLAG,
      { name: "review", value: "<slug>", help: "The packet to store it in." },
      { name: "from", value: "<comparison.json>", help: "The saved projections.comparison document." },
      { name: "id", value: "<id>", help: "The stored file's id (default the projection's id)." },
      { name: "enforce", value: "<file>", help: "What projections enforce printed or wrote with --json or --sarif, at head." },
      { name: "write-db", help: "Map the comparison into data/database-schema.json." },
      { name: "write-map", help: "Map the comparison into data/architecture-diff.json." },
    ],
    run: extract,
  },
  {
    name: "classify",
    summary: "Classify structural vs behavioral diff changes with @plannotator/sem-jiff.",
    details:
      "Runs @plannotator/sem-jiff read-only against --target-repo over each packet's base..head range, reporting moved, renamed, extracted, inlined, reformatted, and edited changes plus mechanical ratio. Unsupported languages fall back to plain diffs. Pass --write to save it as data/structural.json, which nothing else writes and which leaves the authored files alone.",
    positionals: [],
    flags: [
      DIR_FLAG,
      REVIEW_FLAG,
      { name: "target-repo", value: "<path>", help: "A clone of the repository under review." },
      { name: "json", help: "Print structured JSON output." },
      { name: "write", help: "Write data/structural.json. The review derives each hunk's and file tree node's structure from it at load." },
    ],
    run: classify,
  },
  {
    name: "qa",
    summary: "Screenshot and check every page and state in Google Chrome.",
    details:
      "Builds, serves, and captures every page and state in light and dark at desktop and mobile sizes, failing on console errors, failed requests, broken images, overflow, low contrast, code-row shift, or canvas overlaps. --review checks one standalone build; --all (default) checks the hub. Set CHROME_PATH to use another Chrome binary.",
    positionals: [],
    flags: [
      DIR_FLAG,
      REVIEW_FLAG,
      { name: "all", help: "Check the hub with every packet (the default)." },
      { name: "viewport", value: "<desktop|mobile>", help: "Check one screen size, light and dark (default both)." },
      { name: "out", value: "<screenshotsDir>", help: `Where screenshots and report.json go (default ${DEFAULT_QA_OUT}).` },
    ],
    run: qa,
  },
  {
    name: "reader-text",
    summary: "Print the words a reader meets on a review, in reading order, as Markdown.",
    details:
      "Loads each packet as the app does and prints its brief page top to bottom: the title and change reference, the change brief and its call, the example, what was not checked, the primers, the walkthrough, the decisions with their options and the open questions. A citation keeps its label in brackets and drops its target, and parts the page folds (routine calls, model check answers) are marked, so a reader with no context can audit the review without opening its JSON, code or traces. Prints every packet when --review is omitted; exits 1 when one does not load.",
    positionals: [],
    flags: [DIR_FLAG, REVIEW_FLAG],
    run: readerText,
  },
  {
    name: "map",
    summary: "Map a repo's architecture from its imports.",
    details:
      "Reads every TypeScript and JavaScript file git keeps in <dir> (default .), resolves each import as the project's tsconfig and package.json would, and groups the files into folder modules. Serves the map with its dependency matrix and structure checks: runtime and type-only cycles, the longest chain, coupling hotspots, orphans and redundant imports. With --enrich <file>, layers conceptual grouping, explainers, edge notes and trace flows checked against those same imports. Reads only; nothing is written into <dir>. Tests are indexed only for change sets. Declarations and stories are left out.",
    positionals: [{ name: "dir", help: "The folder to map (default .).", optional: true }],
    flags: [...MAP_FLAGS, PORT_FLAG],
    run: map,
  },
  {
    name: "skill",
    summary: "Print or copy the bundled agent skill.",
    details: "Prints SKILL.md's path and text, or with --copy copies skills/lighttable/ to <dest>/lighttable.",
    positionals: [],
    flags: [{ name: "copy", value: "<dest>", help: "A skills directory to copy the skill into, as <dest>/lighttable." }],
    run: skill,
  },
]

function version(): string {
  return (JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string }).version
}

function help(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length))
  return [
    `lighttable ${version()}: proof-backed change reviews and whole-repo architecture maps.`,
    "",
    "Usage: lighttable <command> [flags]",
    "",
    ...COMMANDS.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    "",
    "Run lighttable <command> --help for its flags.",
  ].join("\n")
}

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv
  if (name === undefined || name === "--help" || name === "-h" || name === "help") {
    console.log(help())
    return name === undefined ? 2 : 0
  }
  if (name === "--version" || name === "-v") {
    console.log(version())
    return 0
  }
  const command = COMMANDS.find((item) => item.name === name)
  if (!command) {
    console.error(`Unknown command "${name}".\n\n${help()}`)
    return 2
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(usage(command))
    return 0
  }
  try {
    return await command.run(parseArgs(command, rest))
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    console.error(`${error.message}\nRun lighttable ${command.name} --help for usage.`)
    return 2
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : error)
    process.exitCode = 1
  },
)
