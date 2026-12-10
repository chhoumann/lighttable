import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { UsageError, type ParsedArgs } from "./args"
import { reviewsDir } from "./reviews"

/*
  Scaffolds <dir>/<slug>/ with index.tsx, README.md, data/review-core.json
  and data/receipts.json; index.tsx lists the next steps. The brief and
  verdict start empty, which verify rejects until they are written, and
  without --base and --head the SHAs are zeros, which verify rejects until
  the real pinned range is filled in.
*/

const ZERO_SHA = "0".repeat(40)
const SLUG = /^[a-z0-9][a-z0-9-]*$/
const SHA = /^[0-9a-f]{7,40}$/
const REPO = /^[\w.-]+\/[\w.-]+$/

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"

/** The git repository that holds `dir` and whether it ignores `dir`, or null when no repository holds it. */
function gitHome(dir: string): { root: string; ignored: boolean } | null {
  const root = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8" })
  if (root.status !== 0) return null
  return { root: root.stdout.trim(), ignored: spawnSync("git", ["-C", dir, "check-ignore", "-q", "."]).status === 0 }
}

function indexTsx(): string {
  return `import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"

/*
  Every fact lives in data/*.json; README.md says what goes where.

  1. Write the verdict, the brief and the findings in review-core.json.
  2. Teach the change in data/walkthrough.json: sections, one tradeoffs
     section, two or three model checks, and a conceptMap of 3 to 8
     pillars. Import it here and pass it to fromDataPack as \`walkthrough\`.
  3. Build an interactive diagram under visuals/ only where a mechanism
     moves. Register it in defineReview's \`visuals\` under the slot a
     walkthrough visual block names, and add \`qaStates\` for the states
     lighttable qa must reach.

  Pass a view to fromDataPack only when the brief, the walkthrough or a
  finding cites it: \`specimens\` (data-specimens.json), \`journeys\`
  (journey-graph.json, images in screens/), \`architecture\`,
  \`implications\`, or \`databaseSchema\`, which verify requires when the
  diff changes a migration or schema file. A full-page lab a finding
  cites goes in \`extraRoutes\`.
*/
export const review = defineReview({
  ...fromDataPack({ core, receipts }),
})
`
}

function readme({ slug, repo, pr, dirFlag }: { slug: string; repo: string; pr: number; dirFlag: string }): string {
  return `# ${repo} #${pr}

A lighttable review packet.

| File | Holds |
| --- | --- |
| \`data/review-core.json\` | \`meta\` (repository, PR, pinned \`base\` and \`head\`, counts, \`verdict\`), \`ownerContext\`, \`brief\`, \`findings\`, \`unchecked\`, \`subsystems\` (where the files went), cited \`hunks\` and \`primers\`. |
| \`data/receipts.json\` | What \`lighttable prove\` ran. Never typed by hand. |
| \`data/walkthrough.json\` | The walkthrough: \`sections\` (with \`tradeoffs\` and model \`checks\`) and the \`conceptMap\`. |
| \`visuals/*.tsx\` | Interactive diagrams a walkthrough \`visual\` block places, registered in \`index.tsx\`. |
| \`receipts/<id>.log\` | Each receipt's whole output. |

Every view (maps, data examples, screens, primers, visuals, extra routes) must be cited by the brief, the walkthrough or a finding.

\`\`\`sh
npx lighttable prove ${slug}${dirFlag} --target-repo <path to a clone> --id tests-head --sha head -- npm test
npx lighttable verify${dirFlag} --review ${slug} --target-repo <path to a clone>
npx lighttable qa${dirFlag} --review ${slug}
\`\`\`
`
}

export async function init(args: ParsedArgs): Promise<number> {
  const slug = args.positionals[0]!
  if (!SLUG.test(slug)) throw new UsageError(`<slug> must be lowercase letters, digits and dashes, e.g. acme-api-pr42, not "${slug}".`)
  if (slug === "dist") throw new UsageError(`<slug> cannot be "dist": build writes to <reviewsDir>/dist by default and empties it first.`)
  const repo = args.get("repo") ?? "owner/repo"
  if (!REPO.test(repo)) throw new UsageError(`--repo must be owner/repo, not "${repo}".`)
  const prValue = args.get("pr") ?? "1"
  const pr = Number(prValue)
  if (!Number.isInteger(pr) || pr <= 0) throw new UsageError(`--pr must be a pull request number, not "${prValue}".`)
  for (const key of ["base", "head"]) {
    const value = args.get(key)
    if (value !== undefined && !SHA.test(value)) throw new UsageError(`--${key} must be a commit SHA, not "${value}".`)
  }
  const dir = reviewsDir(args)
  const packetDir = path.join(dir, slug)
  if (existsSync(packetDir)) throw new UsageError(`${packetDir} already exists.`)

  const base = args.get("base") ?? ZERO_SHA
  const head = args.get("head") ?? ZERO_SHA
  const dirFlag = args.get("dir") === undefined ? "" : ` --dir ${args.get("dir")}`
  const files: Record<string, string> = {
    "index.tsx": indexTsx(),
    "README.md": readme({ slug, repo, pr, dirFlag }),
    "data/review-core.json": json({
      meta: {
        repository: repo,
        pullRequest: pr,
        title: args.get("title") ?? `${repo} #${pr}`,
        base,
        head,
        baseShort: base.slice(0, 9),
        headShort: head.slice(0, 9),
        fileCount: 0,
        additions: 0,
        deletions: 0,
        pullRequestUrl: `https://github.com/${repo}/pull/${pr}`,
        verdict: { status: "HOLD", title: "" },
      },
      brief: { context: "", problem: "", change: "", example: { kind: "receipts", baseReceiptId: "", headReceiptId: "" } },
      findings: [],
      unchecked: [],
      subsystems: [],
      hunks: [],
    }),
    "data/receipts.json": json({ receipts: [] }),
  }
  await mkdir(path.join(packetDir, "data"), { recursive: true })
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(packetDir, name), content)

  // Relative to where the command ran when that reads shorter; a folder elsewhere keeps its absolute path.
  const shownPath = (target: string) => {
    const relative = path.relative(process.cwd(), target)
    return relative.startsWith("..") ? target : relative || "."
  }
  const shown = shownPath(packetDir)
  console.log(`Created ${shown}/ (${Object.keys(files).join(", ")}).`)
  if (args.get("base") === undefined || args.get("head") === undefined) console.log("Fill in meta.base and meta.head in data/review-core.json: verify rejects the zero SHAs.")
  console.log("Write the brief, the verdict and the findings in data/review-core.json: verify rejects them empty.")
  const home = gitHome(dir)
  if (home && !home.ignored) {
    const shownDir = shownPath(dir)
    console.log(`${shownDir}/ is inside the git repository at ${home.root}. If that is the repo under review, add ${shownDir}/ to its .gitignore: a packet is never committed there.`)
  }
  console.log(`Next: npx lighttable dev${dirFlag} --review ${slug}`)
  return 0
}
