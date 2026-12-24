import { ltAnchor } from "../kit/anchors"
import { walkOf } from "../kit/architecture/flow"
import { foundationIds, PICTURES } from "../kit/architecture/graph"
import { hasFacts } from "../kit/architecture/NodeFacts"
import { failed, locate, readLines, scopeOf } from "../kit/code/lines"
import { blockKey } from "../kit/narrative/Walkthrough"
import { architectureTabs } from "../kit/pages/architectureTabs"
import { reviewBase } from "../kit/router"
import { reviewRefs } from "../kit/viewRefs"
import type { CodeHunk, LoadedReview } from "../types/review"

/** The first migration in run order, a changed table, and the first migration whose source the review carries. */
function databaseTargets(review: LoadedReview) {
  const schema = review.databaseSchema!
  const migrations = [...schema.migrations].sort((a, b) => a.order - b.order)
  const hunks = new Set(review.hunks?.map((hunk) => hunk.id))
  return {
    migration: migrations[0]?.id ?? null,
    table: schema.tables.find((table) => table.status !== "unchanged")?.id ?? schema.tables[0]?.id ?? null,
    inspectMigration: migrations.find((migration) => (migration.hunkId && hunks.has(migration.hunkId)) || migration.anchors?.length)?.id ?? null,
  }
}

/** Each walkthrough block of one kind, by its key. */
function blocksOf(review: LoadedReview, kind: string) {
  return (review.walkthrough ?? []).flatMap((section) => section.blocks.flatMap((block, i) => (block.kind === kind ? [{ id: blockKey(section.id, i), block }] : [])))
}

/** Each walkthrough diagram's key, and the first node it links, which qa clicks. */
function diagramTargets(review: LoadedReview) {
  return blocksOf(review, "diagram").map(({ id, block }) => ({ id, linked: block.kind === "diagram" ? (Object.keys(block.nodeLinks ?? {})[0] ?? null) : null }))
}

/** Each codepath, by the selector of its player, with what each step must show: its hunk, the side its lines resolve on, and their text. */
function codepathTargets(review: LoadedReview, hunks: ReadonlyMap<string, CodeHunk>) {
  return (review.walkthrough ?? []).flatMap((section) =>
    section.blocks.flatMap((block, i) => {
      if (block.kind !== "codepath") return []
      const steps = block.steps.map((step) => {
        const hunk = hunks.get(step.hunkId)
        const read = hunk ? readLines(hunk) : null
        const found = read && !failed(read) && step.lineRange ? locate(read, step.lineRange) : null
        const shown = found && !failed(found) ? found : null
        return {
          id: step.id,
          kind: step.kind,
          hunkId: step.hunkId,
          side: shown?.side ?? null,
          rows: shown && read && !failed(read) ? shown.rows.map((row) => read.lines[row]!.text) : [],
          scenarioId: step.kind === "payload" ? step.scenarioId : null,
          receiptId: step.receiptId ?? null,
          atMs: step.kind === "screen" ? (step.atMs ?? null) : null,
        }
      })
      return [{ scope: `[data-lt-anchor="${ltAnchor.block(section.id, i)}"] [data-codepath]`, steps }]
    }),
  )
}

/** The first line note that links a trace this review ships, by the anchor of its dot, so qa opens the note before its link. */
function linkedNote(review: LoadedReview) {
  for (const hunk of review.hunks ?? []) {
    const read = readLines(hunk)
    if (failed(read)) continue
    for (const note of hunk.annotations ?? []) {
      if (!note.traceId || !review.traces?.some((trace) => trace.id === note.traceId)) continue
      const found = locate(read, { start: note.line, end: note.endLine ?? note.line, side: note.side })
      if (!failed(found)) return { hunkId: hunk.id, dot: ltAnchor.note(hunk.id, found.side ?? "excerpt", note.line), traceId: note.traceId }
    }
  }
  return null
}

/** The nodes that open their changes, with the files, additions and deletions their detail must count. */
function zoomTargets(review: LoadedReview, hunks: ReadonlyMap<string, CodeHunk>) {
  const counts = (ids: readonly string[]) => {
    const scope = scopeOf(ids.flatMap((id) => hunks.get(id) ?? []))
    return `${scope.files.length} ${scope.additions} ${scope.deletions}`
  }
  const system = (review.architecture?.nodes ?? []).filter((node) => node.hunkIds?.some((id) => hunks.has(id))).map((node) => ({ id: node.id, counts: counts(node.hunkIds!) }))
  const diagram = blocksOf(review, "diagram").flatMap(({ id, block }) => (block.kind === "diagram" ? Object.entries(block.nodeHunks ?? {}).map(([node, ids]) => ({ diagram: id, node, counts: counts(ids) })) : []))[0] ?? null
  const nodes = review.architecture?.nodes ?? []
  const changed = nodes.find((node) => node.status === "modified" || node.status === "added")
  return {
    system,
    diagram,
    /** The scope switch shows only when the map has unchanged nodes around changed ones. */
    hasContext: nodes.some((node) => node.status === "unchanged") && nodes.some((node) => node.status !== "unchanged"),
    changedNode: changed ? { id: changed.id, mapped: system.some((node) => node.id === changed.id) } : null,
  }
}

/**
 * What qa steps through on the system map: each flow with the node and edges every step must light and the picture it
 * runs in, the inline map that opens one, and the first node with an explainer and edge with data to open.
 */
function flowTargets(review: LoadedReview, hunks: ReadonlyMap<string, CodeHunk>) {
  const graph = review.architecture
  if (!graph) return null
  const hubs = foundationIds(graph.nodes, graph.edges)
  const hidden = new Set(graph.edges.filter((edge) => hubs.has(edge.source) || hubs.has(edge.target)).map((edge) => edge.id))
  const mapped = new Set(graph.nodes.filter((node) => node.hunkIds?.some((id) => hunks.has(id))).map((node) => node.id))
  const flows = (graph.flows ?? []).map((flow) => {
    const walk = walkOf(graph, flow)
    const picture = walk.pictures[0]
    // The Foundation Bar draws no lines, so a step into a hub lights none; and of a replaced edge, one picture draws one.
    const drawn = new Set(graph.edges.filter((edge) => !hidden.has(edge.id) && picture && PICTURES[picture].has(edge.status)).map((edge) => edge.id))
    const steps = walk.steps.map((step, i) => ({ node: step.nodeId, edges: [...new Set(walk.steps.slice(0, i + 1).flatMap((past) => past.edges.filter((edge) => drawn.has(edge))))].sort() }))
    // Halfway through, or the step that leaves the drawing for the Foundation Bar when the walk passes one on its way.
    const hub = steps.findIndex((step, i) => i > 0 && i < steps.length - 1 && hubs.has(step.node))
    const zoom = steps.findIndex((step) => mapped.has(step.node))
    return { id: flow.id, picture: picture ?? "diff", steps, middle: hub === -1 ? Math.floor(steps.length / 2) : hub, zoom: zoom === -1 ? null : zoom }
  })
  const inline = blocksOf(review, "system-map").flatMap(({ id, block }) => (block.kind === "system-map" && block.flow !== undefined ? [{ map: id, flow: block.flow }] : []))[0] ?? null
  const explained = graph.nodes.find((node) => hasFacts(node))
  return {
    flows,
    inline,
    explained: explained ? { id: explained.id, mapped: mapped.has(explained.id) } : null,
    /** An edge the map draws, so its tip has a line to point at. */
    dataEdge: graph.edges.find((edge) => edge.dataFlow && !hidden.has(edge.id))?.id ?? null,
  }
}

/** The first proof chip of each kind an open question carries, to open its evidence. */
function questionTargets(review: LoadedReview) {
  const first = (kind: string) => review.openQuestions?.find((question) => question.proof?.kind === kind)?.id ?? null
  return { executed: first("executed"), staticWitness: first("static-witness"), projection: first("projection") }
}

/**
 * What `lighttable qa` reads from `window.lighttable` to reach every review,
 * change map and packet QA state without knowing any review itself.
 */
export function qaManifest(reviews: LoadedReview[], standalone: string | null) {
  return {
    standalone,
    reviews: reviews.map((review) => {
      const firstJourney = review.journeys?.journeys.find((journey) => journey.screenIds.length > 0)
      const refs = reviewRefs(review)
      const hunks = new Map((review.hunks ?? []).map((hunk) => [hunk.id, hunk]))
      return {
        id: review.id,
        base: reviewBase(review.id, standalone !== null),
        architectureTabs: architectureTabs(review).map((tab) => tab.id),
        journey: firstJourney ? { journeyId: firstJourney.id, screenId: firstJourney.screenIds[0]! } : null,
        hasEvidence: (review.hunks?.length ?? 0) > 0 || (review.specimens?.length ?? 0) > 0,
        annotatedHunk: review.hunks?.find((hunk) => hunk.annotations?.length)?.id ?? null,
        searchText: (review.decisions?.[0]?.title ?? review.meta.title).split(" ")[0]?.toLowerCase() ?? "",
        questions: questionTargets(review),
        hasAreas: review.subsystems.length > 0,
        primers: review.primers?.map((primer) => primer.id) ?? [],
        judgments: review.decisions?.filter((decision) => decision.kind === "judgment").map((decision) => decision.id) ?? [],
        routine: review.decisions?.filter((decision) => decision.kind === "routine").map((decision) => decision.id) ?? [],
        options: (review.decisions ?? []).flatMap((decision) => (decision.options?.length ? [{ id: decision.id, options: decision.options.map((option) => option.id) }] : [])),
        // The first anchored text qa can select: a packet just scaffolded by init has no judgment yet.
        quotable: review.brief.judgment.trim() ? ltAnchor.brief("judgment") : review.openQuestions?.[0] ? ltAnchor.question(review.openQuestions[0].id) : review.primers?.[0] ? ltAnchor.primer(review.primers[0].id) : null,
        trace: refs.find((ref) => ref.kind === "trace")?.id ?? null,
        database: review.databaseSchema ? databaseTargets(review) : null,
        visuals: (review.walkthrough ?? []).flatMap((section) => section.blocks.flatMap((block) => (block.kind === "visual" ? [block.slot] : []))),
        diagrams: diagramTargets(review),
        inlineMaps: ["system-map", "schema", "journey"].flatMap((kind) => blocksOf(review, kind).map(({ id }) => ({ id, kind }))),
        projectionCite: refs.find((ref) => ref.kind === "projection")?.id ?? null,
        sourceProjections: { system: review.architecture?.sourceProjection ?? null, database: review.databaseSchema?.sourceProjection ?? null },
        // A routine call's checks stay folded with it; qa answers the ones a reader meets scrolling.
        modelChecks: [...(review.primers ?? []), ...(review.decisions ?? []).filter((decision) => decision.kind === "judgment"), ...(review.walkthrough ?? [])].flatMap((item) =>
          (item.checks ?? []).map((check) => ({ id: check.id, choices: check.choices?.length ?? 0 })),
        ),
        codepaths: codepathTargets(review, hunks),
        linkedNote: linkedNote(review),
        zoom: zoomTargets(review, hunks),
        map: flowTargets(review, hunks),
        qaStates: review.qaStates ?? [],
      }
    }),
  }
}

export type QaManifest = ReturnType<typeof qaManifest>
