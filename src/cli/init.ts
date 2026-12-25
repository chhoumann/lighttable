import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { isCommitSha, shortSha } from "../kit/code/anchors"
import { countOf } from "../kit/count"
import { PACKET_DATA_FILES, repositoryLabel } from "../kit/packet"
import type { SubsystemEntry } from "../types/review"
import { UsageError, type ParsedArgs } from "./args"
import { diffCounts, git, numstat, resolveCommit, type DiffCounts, type NumstatRow } from "../git.ts"
import { lighttableCommand, shellJoin } from "./shell"

/*
  Scaffolds <dir>/<slug>/ with README.md, data/review-core.json and
  data/receipts.json; README.md says what goes where. lighttable loads
  data/ itself, so a packet needs an index.tsx only for visuals, and the
  primers, decisions, traces and walkthrough files only when the change
  earns them. With --target-repo it resolves --base and --head to full SHAs
  there, moves base to the merge base, and writes the diff's counts and one
  subsystem per top-level folder, so nobody sums git diff --numstat by hand.
  The brief and subsystem summaries start empty, which verify rejects until
  they are written, and without --base and --head the SHAs are zeros, which
  verify rejects until the real pinned range is filled in.
*/

const ZERO_SHA = "0".repeat(40)
export const isPlaceholderSha = (value: unknown) => typeof value === "string" && /^0+$/.test(value)

/** What init writes with no --repo and no target repo to read it from; verify rejects it. */
export const REPO_PLACEHOLDER = "owner/repo"
const SLUG = /^[a-z0-9][a-z0-9-]*$/
const REPO = /^[\w.-]+\/[\w.-]+$/

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n"

/** The git repository that holds `dir` and whether it ignores `dir`, or null when no repository holds it. */
function gitHome(dir: string): { root: string; ignored: boolean } | null {
  const root = git(dir, ["rev-parse", "--show-toplevel"])
  return root === null ? null : { root: root.trim(), ignored: git(dir, ["check-ignore", "-q", "."]) !== null }
}

function readme({ slug, label, cli, dirFlag, target }: {
  slug: string
  label: string
  cli: string
  dirFlag: string
  target: string
}): string {
  return `# ${label}

A lighttable review packet.

| File | Holds |
| --- | --- |
| \`data/${PACKET_DATA_FILES.core}\` | \`meta\` (repository, optional PR, pinned \`base\` and \`head\`, counts), the \`brief\` (\`touches\`, \`before\`, \`after\`, a before-and-after \`example\`, and the \`judgment\` the reader makes), \`unchecked\`, \`subsystems\` (where the files went), cited \`hunks\`, and \`openQuestions\` when the review could not settle something. |
| \`data/${PACKET_DATA_FILES.receipts}\` | What \`${cli} prove\` ran. Never typed by hand. |
| \`data/${PACKET_DATA_FILES.primers}\` | Optional: key concepts (a crisp zero-context TLDR right before How it works), each in plain words. |
| \`data/${PACKET_DATA_FILES.decisions}\` | Optional: the choices the change made, \`judgment\` calls to weigh and \`routine\` ones on record, each citing what shows it. |
| \`data/${PACKET_DATA_FILES.traces}\` | What \`${cli} trace\` recorded: verified excerpts of where a decision was made. Never typed by hand. |
| \`data/${PACKET_DATA_FILES.walkthrough}\` | Optional: the change explained outside in, with diagrams, inline maps and model \`checks\`. |
| \`index.tsx\` | Only when the packet has \`visuals\`, \`qaStates\` or \`kinds\`: \`export const packet = definePacket({ ... })\`. lighttable loads \`data/\` itself. |
| \`visuals/*.tsx\` | Interactive components a walkthrough \`visual\` block places, registered in \`index.tsx\`'s \`visuals\`. |
| \`receipts/<id>.log\`, \`traces/<id>.<ext>\` | Each receipt's whole output, and each trace excerpt as recorded. |

Cite the evidence that supports your claims. List anything you did not check in \`unchecked\`.

\`\`\`sh
${cli} prove ${slug}${dirFlag} --target-repo ${target} --id tests-head --sha head -- npm test
${cli} verify${dirFlag} --review ${slug} --target-repo ${target}
${cli} qa${dirFlag} --review ${slug}
\`\`\`
`
}

/** The repository a GitHub origin names, as owner/repo, or null when origin is not on GitHub. */
function githubRepo(repo: string): string | null {
  const url = git(repo, ["remote", "get-url", "origin"])?.trim() ?? ""
  const match = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(url)
  return match ? `${match[1]}/${match[2]}` : null
}

/** One subsystem per top-level folder (files at the root share "."), with its counts and an empty summary for the author to write. */
function subsystemSkeleton(rows: readonly NumstatRow[]): SubsystemEntry[] {
  const groups = new Map<string, NumstatRow[]>()
  for (const row of rows) {
    const top = row.path.includes("/") ? row.path.slice(0, row.path.indexOf("/")) : "."
    groups.set(top, [...(groups.get(top) ?? []), row])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([top, group]) => ({ id: top === "." ? "root" : top.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "root", label: top, summary: "", ...diffCounts(group) }))
}

interface Pinned {
  base: string
  head: string
  counts: DiffCounts
  subsystems: SubsystemEntry[]
  /** The base as given, when it was not the merge base and init pinned the merge base instead. */
  given?: string
}

/** Resolves --base and --head in the target repo and counts the PR's diff, from the merge base as GitHub does. */
function pinRange(repo: string, baseRef: string, headRef: string): Pinned {
  const resolve = (flag: string, ref: string) => {
    const sha = resolveCommit(repo, ref)
    if (!sha) throw new UsageError(`--${flag} ${ref} is not a commit in ${repo}.`)
    return sha
  }
  const given = resolve("base", baseRef)
  const head = resolve("head", headRef)
  const base = git(repo, ["merge-base", given, head])?.trim()
  if (!base) throw new UsageError(`${shortSha(given)} and ${shortSha(head)} share no history in ${repo}, so there is no diff to review.`)
  const rows = numstat(repo, base, head)
  if (!rows) throw new UsageError(`git diff ${shortSha(base)}..${shortSha(head)} failed in ${repo}.`)
  return { base, head, counts: diffCounts(rows), subsystems: subsystemSkeleton(rows), ...(base !== given && { given }) }
}

export async function init(args: ParsedArgs, dir: string): Promise<number> {
  const slug = args.positionals[0]!
  if (!SLUG.test(slug)) throw new UsageError(`<slug> must be lowercase letters, digits and dashes, e.g. acme-api-pr42, not "${slug}".`)
  if (slug === "dist") throw new UsageError(`<slug> cannot be "dist": build writes to <reviewsDir>/dist by default and empties it first.`)
  const target = args.get("target-repo")
  const targetRepo = target === undefined ? undefined : path.resolve(target)
  if (targetRepo !== undefined && !git(targetRepo, ["rev-parse", "--git-dir"])) throw new UsageError(`--target-repo ${targetRepo} is not a git repository.`)
  const repo = args.get("repo") ?? (targetRepo && githubRepo(targetRepo)) ?? (targetRepo ? undefined : REPO_PLACEHOLDER)
  if (repo === undefined) throw new UsageError(`--repo <owner/repo> is needed: the origin of ${targetRepo} is not a GitHub repository.`)
  if (!REPO.test(repo)) throw new UsageError(`--repo must be owner/repo, not "${repo}".`)
  const prValue = args.get("pr")
  const pr = prValue === undefined ? undefined : Number(prValue)
  if (pr !== undefined && (!Number.isSafeInteger(pr) || pr <= 0)) throw new UsageError(`--pr must be a pull request number, not "${prValue}".`)
  const baseRef = args.get("base")
  const headRef = args.get("head")
  if (targetRepo !== undefined && (baseRef === undefined || headRef === undefined)) throw new UsageError("--target-repo needs --base <ref> and --head <ref> to pin.")
  if (targetRepo === undefined) {
    for (const [key, value] of [["base", baseRef], ["head", headRef]] as const) {
      if (value !== undefined && !isCommitSha(value)) throw new UsageError(`--${key} must be a commit SHA, not "${value}"; pass --target-repo <path> to name a branch, tag or other ref.`)
    }
  }
  const packetDir = path.join(dir, slug)
  if (existsSync(packetDir)) throw new UsageError(`${packetDir} already exists.`)

  const pinned = targetRepo === undefined ? null : pinRange(targetRepo, baseRef!, headRef!)
  const base = pinned?.base ?? baseRef ?? ZERO_SHA
  const head = pinned?.head ?? headRef ?? ZERO_SHA
  const label = pr === undefined
    ? `${repo} ${baseRef ? shortSha(base) : "base"}..${headRef ? shortSha(head) : "head"}`
    : repositoryLabel({ repository: repo, pullRequest: pr })
  const cli = lighttableCommand()
  const dirArg = args.get("dir")
  const dirFlag = dirArg === undefined ? "" : ` --dir ${shellJoin([dirArg])}`
  const files: Record<string, string> = {
    "README.md": readme({ slug, label, cli, dirFlag, target: target ? shellJoin([target]) : "<path to a clone>" }),
    [`data/${PACKET_DATA_FILES.core}`]: json({
      meta: {
        repository: repo,
        pullRequest: pr,
        title: args.get("title") ?? label,
        base,
        head,
        ...(pinned?.counts ?? { fileCount: 0, additions: 0, deletions: 0 }),
        pullRequestUrl: pr === undefined ? undefined : `https://github.com/${repo}/pull/${pr}`,
      },
      brief: { touches: "", before: "", after: "", example: { kind: "receipts", baseReceiptId: "", headReceiptId: "" }, judgment: "" },
      unchecked: [],
      subsystems: pinned?.subsystems ?? [],
      hunks: [],
    }),
    [`data/${PACKET_DATA_FILES.receipts}`]: json({ receipts: [] }),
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
  if (pinned) {
    const { counts, subsystems, given } = pinned
    if (given) console.log(`Pinned meta.base to the merge base ${shortSha(base)} (was ${shortSha(given)}): verify counts the changes from the merge base to head.`)
    console.log(`Pinned ${shortSha(base)}..${shortSha(head)} in ${targetRepo}: ${countOf(counts.fileCount, "file")}, +${counts.additions} / -${counts.deletions}, in ${countOf(subsystems.length, "subsystem")} by top-level folder.`)
    console.log(`Write each subsystem's summary in data/${PACKET_DATA_FILES.core}, or regroup the files: verify fails an empty summary, and the subsystems' counts must add up to meta's.`)
  } else if (baseRef === undefined || headRef === undefined) {
    console.log(`Fill in meta.base and meta.head in data/${PACKET_DATA_FILES.core}, or rerun ${cli} init with --target-repo <path> --base <ref> --head <ref>: verify rejects the zero SHAs.`)
  }
  console.log(`Write the brief in data/${PACKET_DATA_FILES.core}: verify rejects it empty. Add primers, decisions and a walkthrough only where the change needs them.`)
  const home = gitHome(dir)
  if (home) {
    const shownDir = shownPath(dir)
    console.log(`${shownDir}/ is inside the git worktree at ${home.root}: the packet does not travel with git and is deleted with that worktree. For a handoff to another checkout, pass --dir an absolute path outside disposable worktrees.`)
    if (!home.ignored) console.log(`If that is the repo under review, add ${shownDir}/ to its .gitignore: a packet is never committed there.`)
  }
  console.log(`Next: ${cli} dev${dirFlag} --review ${slug}`)
  return 0
}
