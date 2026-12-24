import { existsSync, readFileSync } from "node:fs"
import type { AuthoredReview, ConceptPrimer, DecisionItem, DecisionOption, ModelCheck, OpenQuestion, Receipt, ViewRef, WalkthroughBlock, WalkthroughSection } from "../types/review"
import { matchesCommit, shortSha } from "../kit/code/anchors"
import { countOf } from "../kit/count"
import { CHECK_LABEL } from "../kit/labels"
import { mediaKindOf } from "../kit/media"
import { fromDataPack, PACKET_DATA_FILES } from "../kit/packet"
import { commandHead, proofText } from "../kit/proofText"
import { buildIndex, refTarget, VIEW_LABEL } from "../kit/viewRefs"
import type { ParsedArgs } from "./args"
import { storedProjections } from "./gates"
import { codepathText, diagramText, journeyText, rich, schemaText, specimenText, systemMapText, viewText, type Reader } from "./readerViews"
import { dataFile, requirePackets, reviewsDir, type Packet } from "./reviews"

/*
  `lighttable reader-text`: the words a reader meets on a review's brief
  page, top to bottom, as Markdown. The title and the pull request, the
  change brief and its call, the example, what was not checked, the
  primers, the walkthrough with everything its data, diagrams, maps and
  players show (readerViews.ts), the decisions and the open questions, each
  with the labels the page gives them. A citation keeps its label in
  brackets and drops its target, code keeps its backticks, and a part the
  page folds says so, so an agent auditing comprehension reads the review
  as a person does, without the packet's JSON files, code or traces.
*/

/** A row of citation chips, each by the label the page gives it. */
function chips(reader: Reader, refs: ViewRef[] | undefined, label: string): string[] {
  const labels = (refs ?? []).flatMap((ref) => {
    const target = refTarget(ref, { meta: reader.review.meta, projectionFiles: reader.projectionFiles }, reader.index)
    if (!target) return []
    const receipt = ref.kind === "receipt" ? reader.index.receipts.get(ref.id) : undefined
    return [`[${target.label}]${receipt && receipt.exitCode !== 0 ? ` (exit ${receipt.exitCode})` : ""}`]
  })
  return labels.length ? [`${label}: ${labels.join(", ")}`] : []
}

/** A paragraph per block, with what the page draws named in brackets and then put in words. */
function blocks(reader: Reader, items: WalkthroughBlock[]): string[] {
  const { review, index } = reader
  const caption = (text?: string) => (text ? ["", rich(text)] : [])
  return items.flatMap((block): string[] => {
    switch (block.kind) {
      case "prose":
        return [rich(block.text), ""]
      case "callout":
        return [`> **${block.title}:** ${rich(block.text)}`, ""]
      case "specimen": {
        const specimen = index.specimens.get(block.specimenId)
        return specimen ? [`[Data example: ${specimen.title}]`, "", ...specimenText(specimen, block.scenarioId), ...caption(block.caption), ""] : []
      }
      case "payload":
        return [`[${block.title}]`, "", ...viewText(block.view), ...caption(block.caption), ""]
      case "table": {
        const row = (cells: string[]) => `| ${cells.map((cell) => rich(cell).replaceAll("|", "\\|")).join(" | ")} |`
        return [row(block.columns), `|${" --- |".repeat(block.columns.length)}`, ...block.rows.map(row), ...caption(block.caption), ""]
      }
      case "visual":
        // Its slot id is a name for the packet's code, which no reader sees.
        return ["[Interactive visual]", ...caption(block.caption), ""]
      case "diagram":
        return [`[Diagram${block.title ? `: ${block.title}` : ""}]`, "", ...diagramText(block.source), ...caption(block.caption), ""]
      case "system-map":
        return [`[${VIEW_LABEL.system}${block.title ? `: ${block.title}` : ""}]`, "", ...(review.architecture ? systemMapText(reader, review.architecture, block) : []), ...caption(block.caption), ""]
      case "schema":
        return [`[${VIEW_LABEL.database}${block.title ? `: ${block.title}` : ""}]`, "", ...(review.databaseSchema ? schemaText(reader, review.databaseSchema, block) : []), ...caption(block.caption), ""]
      case "journey": {
        const journey = review.journeys?.journeys.find((item) => item.id === block.journeyId)
        return [`[Journey: ${block.title ?? journey?.title ?? block.journeyId}]`, "", ...journeyText(reader, block), ...caption(block.caption), ""]
      }
      case "media": {
        const screen = block.screenId ? index.screens.get(block.screenId) : undefined
        return [...(screen && block.title ? [block.title, ""] : []), `[${screen ? `Screen: ${screen.title}` : (block.title ?? "Media")}] ${block.alt}`, ...caption(block.caption), ""]
      }
      case "codepath":
        return [`[Codepath: ${block.title}]`, "", ...codepathText(reader, block)]
    }
  })
}

/** A model check as it reads before and after the reader answers. */
function checkText(reader: Reader, check: ModelCheck): string[] {
  const letter = (i: number) => String.fromCharCode(65 + i)
  const choices = check.choices ?? []
  const correct = choices.findIndex((choice) => choice.correct)
  return [
    `**Check your model (${CHECK_LABEL[check.kind]})${check.title ? `: ${check.title}` : ""}**`,
    "",
    rich(check.prompt),
    "",
    ...(choices.length ? [...choices.map((choice, i) => `${letter(i)}. ${rich(choice.label)}`), ""] : []),
    "Folded until the reader answers:",
    "",
    ...choices.flatMap((choice, i) => (choice.feedback ? [`- If they pick ${letter(i)}, ${choice.correct ? "Correct" : "Not quite"}: ${rich(choice.feedback)}`] : [])),
    `- Answer${correct >= 0 ? ` (${letter(correct)})` : ""}: ${rich(check.reveal)}`,
    ...chips(reader, check.evidence, "- Evidence"),
    "",
  ]
}

function exampleText(reader: Reader): string[] {
  const { review, index } = reader
  const example = review.brief.example
  switch (example.kind) {
    case "story":
      return [
        ...(example.title ? [`### ${example.title}`, ""] : []),
        rich(example.setup),
        "",
        `Before: ${rich(example.before)}`,
        "",
        `After: ${rich(example.after)}`,
        "",
        ...chips(reader, example.evidence, "Evidence"),
      ]
    case "specimen": {
      const specimen = index.specimens.get(example.specimenId)
      if (!specimen) return []
      const scenarioId = example.scenarioId ?? specimen.scenarios[0]?.id
      return [`### ${specimen.title}`, "", ...specimenText(specimen, scenarioId)]
    }
    case "screens":
      return (["Before", "After"] as const).flatMap((side) => {
        const screen = index.screens.get(side === "Before" ? example.beforeScreenId : example.afterScreenId)
        return screen ? [`${side}: [Screen: ${screen.title}] ${screen.caption}`, ""] : []
      })
    case "receipts": {
      const runs = [index.receipts.get(example.baseReceiptId), index.receipts.get(example.headReceiptId)]
      const run = (receipt: Receipt | undefined, side: string) => {
        if (!receipt) return []
        const at = matchesCommit(receipt.sha, review.meta.base) ? "base" : "head"
        return [`${side} (${at} ${shortSha(receipt.sha)}, exit ${receipt.exitCode}): ${receipt.label ?? `$ ${commandHead(receipt.command)}`}`, "", "```", receipt.excerpt, "```", ""]
      }
      const same = runs[0] && runs[1] && runs[0].logSha256 === runs[1].logSha256
      return [...run(runs[0], "Before"), ...run(runs[1], "After"), ...(same ? ["Both runs printed the same output, byte for byte.", ""] : [])]
    }
  }
}

function primerText(reader: Reader, primer: ConceptPrimer, n: number): string[] {
  return [
    `### ${n}. ${primer.title}`,
    "",
    rich(primer.summary),
    "",
    rich(primer.explanation),
    "",
    ...(primer.scenario ? [rich(primer.scenario.setup), "", ...primer.scenario.steps.map((step, i) => `${i + 1}. ${rich(step)}`), ""] : []),
    ...(primer.example ? ["Example:", "", ...viewText(primer.example), ""] : []),
    `Why it matters here: ${rich(primer.whyItMatters)}`,
    "",
    ...chips(reader, primer.evidence, "Sources"),
    ...(primer.evidence?.length ? [""] : []),
    ...(primer.checks ?? []).flatMap((check) => checkText(reader, check)),
  ]
}

/** An option's card: its media by what it shows, its data as the card draws it, and the trade-offs it folds. */
function optionText({ index }: Reader, option: DecisionOption): string[] {
  const specimen = option.specimenId ? index.specimens.get(option.specimenId) : undefined
  const tradeoffs = [...(option.pros ?? []).map((pro) => `    - Pro: ${rich(pro)}`), ...(option.cons ?? []).map((con) => `    - Con: ${rich(con)}`)]
  return [
    `- ${option.label}${option.recommended ? " (Recommended)" : ""}: ${rich(option.summary)}`,
    ...(option.media ? [`  - ${mediaKindOf(option.media.src, option.media.mediaKind) === "video" ? "Recording" : "Image"}: ${option.media.alt}`] : []),
    ...(specimen ? [`  - Data example: ${specimen.title}`, "", ...specimenText(specimen, specimen.scenarios[0]?.id).map((line) => (line ? `    ${line}` : line)), ""] : []),
    ...(tradeoffs.length ? ["  - Folded under Trade-offs:", ...tradeoffs] : []),
  ]
}

function judgmentText(reader: Reader, decision: DecisionItem): string[] {
  const fact = (label: string, text: string | undefined) => (text ? [`${label}: ${rich(text)}`, ""] : [])
  const options = decision.options ?? []
  return [
    `### ${decision.title}`,
    "",
    rich(decision.summary),
    "",
    ...fact("Situation", decision.scenario),
    ...fact("What it does", decision.choice),
    ...(decision.alternatives?.length ? ["Instead, it could:", ...decision.alternatives.map((alternative) => `- ${rich(alternative)}`), ""] : []),
    ...fact("Why", decision.why),
    ...fact("Impact", decision.impact),
    ...fact("Suggested call", decision.recommendation),
    ...chips(reader, decision.evidence, "Evidence"),
    "",
    ...(options.length
      ? [
          "Options for the reviewer to pick:",
          ...options.flatMap((option) => optionText(reader, option)),
          "",
        ]
      : []),
    ...(decision.checks ?? []).flatMap((check) => checkText(reader, check)),
  ]
}

function routineText(reader: Reader, decision: DecisionItem): string[] {
  return [
    `- **${decision.title}** ${rich(decision.summary)}`,
    `  - What it does: ${rich(decision.choice)}`,
    `  - Why: ${rich(decision.why)}`,
    ...chips(reader, decision.evidence, "  - Evidence"),
  ]
}

function sectionText(reader: Reader, section: WalkthroughSection): string[] {
  return [`### ${section.title}`, "", ...(section.lead ? [rich(section.lead), ""] : []), ...blocks(reader, section.blocks), ...(section.checks ?? []).flatMap((check) => checkText(reader, check))]
}

function questionText(reader: Reader, question: OpenQuestion): string[] {
  const proof = question.proof && proofText(question.proof, reader.index.receipts)
  return [
    `### ${question.title}`,
    "",
    rich(question.summary),
    "",
    ...(question.question ? [`For you: ${rich(question.question)}`, ""] : []),
    ...(proof ? [`Proof: [${proof}]`] : []),
    ...chips(reader, question.see, "See"),
    ...(proof || question.see?.length ? [""] : []),
  ]
}

/** A review's reading flow as Markdown, top to bottom. */
function readerTextOf(review: AuthoredReview, projectionFiles: Record<string, string> = {}): string {
  const reader: Reader = { review, index: buildIndex(review), projectionFiles, printed: new Set() }
  const { meta, brief } = review
  const stack = meta.stackContext ? `, ${meta.stackContext.stackName ?? "Stack"} ${meta.stackContext.position} of ${meta.stackContext.total}` : ""
  const judgments = (review.decisions ?? []).filter((decision) => decision.kind === "judgment")
  const routine = (review.decisions ?? []).filter((decision) => decision.kind === "routine")
  const calls = [
    ...(judgments.length ? [countOf(judgments.length, "judgment call")] : []),
    ...(review.openQuestions?.length ? [countOf(review.openQuestions.length, "open question")] : []),
  ]
  const lines = [
    `# ${meta.title}`,
    "",
    `${meta.repository} #${meta.pullRequest}, ${countOf(meta.fileCount, "file")} +${meta.additions} -${meta.deletions}, ${shortSha(meta.base)}..${shortSha(meta.head)}${stack}`,
    "",
    "## Change brief",
    "",
    `Touches: ${brief.touches}`,
    "",
    `Before: ${brief.before}`,
    "",
    `After: ${brief.after}`,
    "",
    "## Ready for your judgment",
    "",
    brief.judgment,
    "",
    ...(calls.length ? [calls.join(", "), ""] : []),
    "## Example",
    "",
    ...exampleText(reader),
    "",
  ]
  if (review.unchecked?.length) lines.push("## Not checked", "", ...review.unchecked.map((fact) => `- ${fact}`), "")
  if (review.primers?.length) lines.push("## Key concepts", "", ...review.primers.flatMap((primer, i) => primerText(reader, primer, i + 1)))
  if (review.walkthrough?.length) lines.push("## How it works", "", ...review.walkthrough.flatMap((section) => sectionText(reader, section)))
  if (review.decisions?.length) {
    lines.push("## Decisions", "", ...judgments.flatMap((decision) => judgmentText(reader, decision)))
    if (routine.length) lines.push(`### ${countOf(routine.length, "routine call")}, folded`, "", ...routine.flatMap((decision) => routineText(reader, decision)), "")
  }
  if (review.openQuestions?.length) lines.push("## Open questions", "", ...review.openQuestions.flatMap((question) => questionText(reader, question)))
  // One blank line between blocks, and none at the end.
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n"
}

/** A packet as the app loads it, or why it does not load. */
function loadReview(packet: Packet): AuthoredReview | string {
  const pack: Record<string, unknown> = {}
  for (const key of Object.keys(PACKET_DATA_FILES) as (keyof typeof PACKET_DATA_FILES)[]) {
    const file = dataFile(packet, key)
    if (!existsSync(file)) continue
    try {
      pack[key] = JSON.parse(readFileSync(file, "utf8"))
    } catch (error) {
      return `data/${PACKET_DATA_FILES[key]} does not parse: ${(error as Error).message}`
    }
  }
  try {
    return fromDataPack(pack)
  } catch (error) {
    return (error as Error).message
  }
}

export async function readerText(args: ParsedArgs): Promise<number> {
  const packets = requirePackets(reviewsDir(args), args.get("review"))
  const texts: string[] = []
  let failed = 0
  for (const packet of packets) {
    const review = loadReview(packet)
    if (typeof review === "string") {
      console.error(`${packet.slug} does not load: ${review}. Run lighttable verify --review ${packet.slug} for every problem.`)
      failed++
      continue
    }
    const projectionFiles = Object.fromEntries(storedProjections(packet.dir).map((id) => [id, `projections/${id}.json`]))
    texts.push(readerTextOf(review, projectionFiles))
  }
  if (texts.length) console.log(texts.join("\n---\n\n").trimEnd())
  return failed ? 1 : 0
}
