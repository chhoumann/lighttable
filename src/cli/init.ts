import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { UsageError, type ParsedArgs } from "./args"
import { reviewsDir } from "./reviews"

/*
  Scaffolds <dir>/<slug>/ with index.tsx, README.md and the data/*.json
  files, empty but valid. Without --base and --head the SHAs are zeros,
  which verify rejects until the real pinned range is filled in.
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
  return `import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import core from "./data/review-core.json"

/*
  Every fact lives in data/*.json; README.md says what goes where.
  Optional parts, each left out until this PR needs it:

  - User journeys: add data/journey-graph.json, import it as \`journeys\` and
    pass it to fromDataPack. Its screens' images go in screens/.
  - Database changes: add data/database-schema.json, import it as
    \`databaseSchema\` and pass it to fromDataPack.
  - Playgrounds: write components in playgrounds/ and show one on a
    subsystem page with \`subsystemPlaygrounds\`, or as a page of its own with
    \`extraRoutes\`.
  - QA states: name each playground state worth a screenshot in \`qaStates\`.
*/
export const review = defineReview({
  ...fromDataPack({ core, architecture, specimens, implications }),
})
`
}

function readme({ slug, repo, pr, dirFlag }: { slug: string; repo: string; pr: number; dirFlag: string }): string {
  return `# ${repo} #${pr}

A lighttable review packet.

| File | Holds |
| --- | --- |
| \`data/review-core.json\` | \`meta\` (repository, PR, title, pinned \`base\` and \`head\`, file and line counts, \`verdict\`), \`subsystems\`, \`decisions\`, verbatim \`hunks\` and \`proof\`. |
| \`data/architecture-diff.json\` | \`layers\`, \`nodes\` and \`edges\` of the before and after system map. |
| \`data/data-specimens.json\` | \`specimens\`, each with \`scenarios\` whose \`view\` is \`compare\`, \`http\`, \`table\` or \`json\`. |
| \`data/implications-risk.json\` | The five merge-risk dimensions, all or none, and the change maps \`uiComponentFlow\`, \`backendSideEffectPaths\` and \`refactorFileTree\`. |
| \`data/journey-graph.json\` | Optional. Journeys, screens with pins, and transitions over images in \`screens/\`. |
| \`data/database-schema.json\` | Optional. Tables, foreign keys and migrations in run order. |
| \`index.tsx\` | Maps the data into the review and adds prose, pages and playgrounds. |

Anything left empty drops out of the review.

\`\`\`sh
npx lighttable dev${dirFlag} --review ${slug}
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
      },
      subsystems: [],
      decisions: [],
      hunks: [],
      proof: {},
    }),
    "data/architecture-diff.json": json({ layers: [], nodes: [], edges: [] }),
    "data/data-specimens.json": json({ specimens: [] }),
    "data/implications-risk.json": json({ uiComponentFlow: [], backendSideEffectPaths: [] }),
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
  const home = gitHome(dir)
  if (home && !home.ignored) {
    const shownDir = shownPath(dir)
    console.log(`${shownDir}/ is inside the git repository at ${home.root}. If that is the repo under review, add ${shownDir}/ to its .gitignore: a packet is never committed there.`)
  }
  console.log(`Next: npx lighttable dev${dirFlag} --review ${slug}`)
  return 0
}
