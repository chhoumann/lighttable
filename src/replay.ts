import { realpathSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import path from "node:path"
import { UsageError } from "./args.ts"
import { captureIds, commitAt, digest, Exports, readCapture, readReplay, replayPath, repoAt, repoName, type Outcome, type Verdict } from "./capture.ts"
import { canonical, type CmdCapture, type ReplayFile, type ReplayResult, type Status } from "./model.ts"

/*
  Runs recorded commands again at another commit and writes what came back
  beside the originals, so a document can say which of its claims still
  hold. Commands run side by side, each in an export of its own.
*/

/** Whether a run is what the author claimed: the exit code they expected, or 0. */
const passes = (capture: CmdCapture, exitCode: number) => exitCode === (capture.expectExit ?? 0)

function compare(original: CmdCapture, run: Outcome & Verdict): { status: Status; reason: string } {
  const exits = `exit ${original.exitCode} before, exit ${run.exitCode} now`
  if (passes(original, original.exitCode) && !passes(original, run.exitCode)) return { status: "stale", reason: `It held when captured and fails now: ${exits}.` }
  if (passes(original, run.exitCode) && run.untested) return { status: "stale", reason: `It exits ${run.exitCode} but ran no tests, so it proves nothing: "${run.untested}".` }
  if (original.exitCode !== run.exitCode) return { status: "changed", reason: `Its exit code moved: ${exits}.` }
  const jsonSame = original.json !== undefined && run.json !== undefined && canonical(original.json) === canonical(run.json)
  if ((jsonSame || original.stdout === run.stdout) && original.stderr === run.stderr) return { status: "fresh", reason: `Same output, ${exits}.` }
  // Declaring an exit code makes that the claim. Text such as timings may differ; captured data may not.
  if (original.expectExit !== undefined && (original.json === undefined || jsonSame)) return { status: "fresh", reason: `Its expected exit ${original.expectExit} still holds; the output text differs.` }
  return { status: "changed", reason: `Same exit code ${run.exitCode}, different output.` }
}

/** Maps in order with at most `limit` runs at a time. */
async function pooled<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  const queue = items.entries()
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (const [i, item] of queue) results[i] = await run(item)
  }))
  return results
}

export const DEFAULT_JOBS = Math.max(1, Math.min(4, availableParallelism() >> 1))

/** Results merge into replay.json, so one document can replay several repos. */
export async function replay({ doc, repo: given, ref = "HEAD", ids, jobs = DEFAULT_JOBS }: { doc: string; repo?: string; ref?: string; ids?: string[]; jobs?: number }): Promise<ReplayFile> {
  const captures = new Map(captureIds(doc).map((id) => [id, readCapture(doc, id)]))
  for (const id of ids ?? []) if (!captures.has(id)) throw new UsageError(`There is no capture "${id}".`)
  const target = given === undefined ? undefined : repoAt(given, "cmd")
  const runs = [...captures.values()].filter((item): item is CmdCapture => item.kind === "cmd" && item.repo !== undefined)
  const chosen = runs.filter((item) => (ids ? ids.includes(item.id) : !target || item.repo === repoName(target)))
  if (!chosen.length || (ids && chosen.length !== new Set(ids).size)) {
    throw new UsageError(`Replay runs cmd captures recorded with --repo${target ? ` from ${repoName(target)}` : ""}. This document has: ${runs.map((item) => `${item.id} (${item.repo})`).join(", ") || "none"}.`)
  }
  const planned = chosen.map((item) => {
    const repo = target ?? repoAt(path.resolve(realpathSync(doc), item.repoPath!), "cmd")
    return { item, place: { repo, sha: commitAt(repo, ref), setup: item.setup, envNames: item.envNames } }
  })
  const replayedAt = new Date().toISOString()

  const outcomes = await Exports.use((exports) => pooled(planned, jobs, async ({ item, place }) => {
    const { setupFailed, untested, ...run } = await exports.run(item.argv, place)
    if (setupFailed) return { run, status: "stale" as const, reason: `Its setup failed with exit ${run.exitCode}, so the command could not run again.` }
    return { run, ...compare(item, { ...run, untested }) }
  }))

  const kept = Object.entries(readReplay(doc)?.results ?? {}).filter(([id, result]) => captures.get(id)?.sha256 === result.originalSha256)
  const results: Record<string, ReplayResult> = Object.fromEntries(kept)
  planned.forEach(({ item, place }, i) => {
    const { run: replayed, status, reason } = outcomes[i]!
    results[item.id] = { status, reason, originalSha256: item.sha256, replayedAt, targetRef: ref, targetSha: place.sha, original: { ref: item.ref!, exitCode: item.exitCode }, replayed }
  })
  const file = { v: 1 as const, replayedAt, targetRef: ref, results }
  const signed = { ...file, sha256: digest(file) }
  writeFileSync(replayPath(doc), `${JSON.stringify(signed, null, 2)}\n`)
  return signed
}
