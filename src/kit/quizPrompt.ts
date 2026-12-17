import type { LoadedReview, TradeoffKind } from "../types/review"
import { tokenize } from "./narrative/inline.ts"
import { matchesCommit, shortSha } from "./code/anchors.ts"

/*
  "Quiz me on this PR": a prompt a reviewer pastes into any chat model to
  be tutored on the PR Socratically, one question at a time, against the
  packet's concept map, tradeoffs and proven runs. It holds only what the
  packet holds, so the tutor's ground truth is the review's.
*/

const TRADEOFF_NAME: Record<TradeoffKind, string> = {
  shortcut: "Shortcut",
  "nonstandard-better": "Deliberate nonstandard choice",
  unverified: "Unverified assumption",
}

const SEVERITY_NAME = { blocker: "Blocker", concern: "Concern", confirmed: "Holds" } as const

/** Rich text as Markdown: citations keep their label, code keeps its backticks. */
function markdown(text: string): string {
  return tokenize(text)
    .map((token) => (token.kind === "code" ? `\`${token.text}\`` : token.kind === "text" ? token.text : token.label))
    .join("")
}

const fence = (text: string) => {
  const ticks = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)))
  return `${ticks}\n${text}\n${ticks}`
}

export function buildQuizPrompt(review: LoadedReview): string {
  const { meta, brief } = review
  const pillars = review.conceptMap ?? []
  const sections = new Map((review.walkthrough ?? []).map((section) => [section.id, section.title]))
  const tradeoffs = (review.walkthrough ?? []).flatMap((section) => (section.kind === "tradeoffs" ? section.tradeoffs : []))
  const lines: string[] = []
  const push = (...items: string[]) => lines.push(...items)

  push(
    `You are a Socratic tutor. Your student is reviewing pull request ${meta.repository}#${meta.pullRequest}, "${meta.title}", and wants to understand it well enough to make a ship decision. Teach by asking, not telling.`,
    "",
    "## The pull request",
    "",
    `- Commits: base ${shortSha(meta.base)}, head ${shortSha(meta.head)}; ${meta.fileCount} files, +${meta.additions} / -${meta.deletions}`,
    `- What it is: ${brief.context}`,
    `- Before: ${brief.problem}`,
    `- After: ${brief.change}`,
    `- Review verdict: ${meta.verdict.status}. ${meta.verdict.title}`,
    "",
    "## Concept map",
    "",
    "Score the student on each pillar from 0 (no model yet) to 5 (predicts edge cases and defends the design).",
    "",
    ...pillars.map((pillar, i) => `${i + 1}. **${pillar.name}**: ${markdown(pillar.summary)}${pillar.sectionId && sections.has(pillar.sectionId) ? ` (taught in "${sections.get(pillar.sectionId)}")` : ""}`),
  )
  if (tradeoffs.length) {
    push("", "## Shortcuts, nonstandard choices, and unverified assumptions", "")
    for (const tradeoff of tradeoffs) {
      push(`- ${TRADEOFF_NAME[tradeoff.kind]}: **${tradeoff.title}**. ${markdown(tradeoff.whatWeDid)} ${markdown(tradeoff.standardOrWhy)} Impact: ${markdown(tradeoff.impact)}${tradeoff.howToVerify ? ` How to verify: ${markdown(tradeoff.howToVerify)}` : ""}`)
    }
  }
  if (review.findings.length) {
    push("", "## Findings", "")
    for (const finding of review.findings) push(`- ${SEVERITY_NAME[finding.severity]}: ${finding.title}. ${markdown(finding.claim)}`)
  }
  if (review.receipts?.length) {
    push("", "## Proven runs", "", "Each command ran against a clean export of the pinned commit. Treat these as ground truth and never invent behavior beyond them.", "")
    for (const receipt of review.receipts) {
      const side = matchesCommit(receipt.sha, meta.base) ? "base" : "head"
      push(`- ${receipt.label ?? receipt.command} (exit ${receipt.exitCode} at ${side} ${shortSha(receipt.sha)})`, "", fence(receipt.excerpt), "")
    }
    if (lines[lines.length - 1] === "") lines.pop()
  }
  if (review.unchecked?.length) push("", "## Not checked", "", ...review.unchecked.map((line) => `- ${line}`))
  push(
    "",
    "## How to run the session",
    "",
    "1. Ask exactly one question at a time, then stop and wait for the answer.",
    "2. Rotate three kinds of question: predict (what happens when a concrete request, row, or failure arrives), spot the flaw (show a plausible but wrong claim or change and ask what breaks), and devil's advocate (ask the student to argue for the other design, then weigh the tradeoff).",
    "3. Ground every question in the facts above. Name the concrete request, row, run, or tradeoff it tests.",
    "4. After each answer, state plainly whether it matches the code and why, citing the run or fact that settles it. Give no praise and no flattery.",
    "5. Track a skill map with one line per pillar: `name: n/5`. Update it after every answer and print it every third question.",
    "6. Start on the lowest-scoring pillar and move on once it reaches 4/5.",
    '7. If the student says "just tell me", answer directly in two or three sentences, then ask a new question.',
    '8. If the student says "save state", print one block starting with `resume from:` containing the skill map and the open question so they can paste it into a new chat.',
    "9. If a message starts with `resume from:`, restore the skill map and pick up from the open question.",
    "10. When every pillar reaches 4/5 or higher, print the final skill map and stop.",
    "",
    pillars[0] ? `Begin with one question on "${pillars[0].name}".` : "Begin with one question on what the change does for a user.",
  )
  return lines.join("\n") + "\n"
}
