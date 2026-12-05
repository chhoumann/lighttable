import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { ArrowRight, Database, FileCode2, Image } from "lucide-react"
import { useEffect } from "react"
import type { ArchitectureTab } from "../../types/review"
import { anchorLabel, parseAnchor } from "../code/anchors"
import { ArchitectureMap } from "../ArchitectureMap"
import { ComponentStateFlow } from "../ComponentStateFlow"
import { DatabaseSchemaDiff } from "../DatabaseSchemaDiff"
import { DataSpecimen } from "../DataSpecimen"
import { DecisionList } from "../DecisionList"
import { FileTreeDiff } from "../FileTreeDiff"
import { ImplicationsDashboard, MergeRiskStrip } from "../ImplicationsDashboard"
import { PlainList, ProofMatrix, RolloutSectionView } from "../ProofMatrix"
import { RequestSideEffects } from "../RequestSideEffects"
import { useReview } from "../ReviewContext"
import { SubsystemExplainer } from "../SubsystemExplainer"
import { formatCount, formatNumber, PageHeader, Section, StatusMark, Tone, VERDICT_TONE, VerdictMark } from "../Typography"
import { UserJourneyCanvas } from "../UserJourneyCanvas"
import { architectureTabs } from "./architectureTabs"
import "./pages.css"

/*
  The default pages. Each renders from the ReviewDefinition alone, and a
  review can swap any of them for its own component through `pages`, using
  the same kit parts.
*/

export function ReviewFacts() {
  const { review } = useReview()
  const { meta } = review
  return (
    <dl className="lt-facts">
      <div>
        <dt>Range</dt>
        <dd className="lt-mono">
          {meta.baseShort ?? meta.base.slice(0, 9)}..{meta.headShort ?? meta.head.slice(0, 9)}
        </dd>
      </div>
      <div>
        <dt>Files</dt>
        <dd>{formatNumber(meta.fileCount)}</dd>
      </div>
      <div>
        <dt>Lines</dt>
        <dd>
          <span className="lt-num-add">+{formatNumber(meta.additions)}</span> <span className="lt-num-del">−{formatNumber(meta.deletions)}</span>
        </dd>
      </div>
      <div>
        <dt>Subsystems</dt>
        <dd>{review.subsystems.length}</dd>
      </div>
    </dl>
  )
}

export function VerdictBlock() {
  const { review } = useReview()
  const verdict = review.meta.verdict
  if (!verdict) return null
  return (
    <aside className="lt-verdict" data-tone={VERDICT_TONE[verdict.status]}>
      <VerdictMark status={verdict.status} />
      <p className="lt-verdict-title">{verdict.title}</p>
      <p className="lt-verdict-summary">{verdict.summary}</p>
      {verdict.conditions && verdict.conditions.length > 0 && <PlainList items={verdict.conditions} />}
    </aside>
  )
}

/** Where this PR sits in its stack: every PR in order, this one marked. */
export function StackBreadcrumb() {
  const { review } = useReview()
  const stack = review.meta.stackContext
  if (!stack) return null
  const name = stack.stackName ?? "Stack"
  return (
    <nav className="lt-pr-stack" aria-label={name} data-stack-breadcrumb="">
      <p className="lt-pr-stack-name">
        {name} <span className="lt-pr-stack-position">{stack.position} of {stack.total}</span>
      </p>
      <ol className="lt-pr-stack-items">
        {stack.items.map((item, i) => {
          const current = item.prNumber === review.meta.pullRequest
          const body = (
            <>
              <span className="lt-pr-stack-number">#{item.prNumber}</span>
              <span className="lt-pr-stack-title">{item.title}</span>
              {item.role && <span className="lt-pr-stack-role">{item.role}</span>}
            </>
          )
          return (
            <li key={item.prNumber} aria-current={current ? "step" : undefined}>
              <span className="lt-pr-stack-step" aria-hidden="true">
                {i + 1}
              </span>
              {item.url && !current ? (
                <a className="lt-pr-stack-item" href={item.url} target="_blank" rel="noreferrer">
                  {body}
                </a>
              ) : (
                <span className="lt-pr-stack-item">{body}</span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export function SubsystemIndex() {
  const { review, navigate } = useReview()
  return (
    <ul className="lt-subsystems">
      {review.subsystems.map((subsystem) => (
        <li key={subsystem.id}>
          <button type="button" className="lt-subsystem-row" onClick={() => navigate({ page: "subsystem", id: subsystem.id })}>
            <span className="lt-subsystem-name">{subsystem.label}</span>
            {subsystem.summary && <span className="lt-subsystem-summary">{subsystem.summary}</span>}
            <span className="lt-subsystem-stats">
              {subsystem.fileCount} files · <span className="lt-num-add">+{formatCount(subsystem.additions)}</span>{" "}
              <span className="lt-num-del">−{formatCount(subsystem.deletions)}</span>
            </span>
            <ArrowRight className="lt-subsystem-arrow" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function DatabaseSummaryLink() {
  const { review, navigate } = useReview()
  const schema = review.databaseSchema
  if (!schema) return null
  const migrations = schema.migrations.length
  const tables = schema.tables.length
  const triggers = schema.tables.reduce((sum, table) => sum + (table.triggers?.length ?? 0), 0)
  const parts = [
    `${migrations} SQL migration${migrations === 1 ? "" : "s"}`,
    `${tables} ERD table${tables === 1 ? "" : "s"}`,
    triggers > 0 ? `${triggers} trigger${triggers === 1 ? "" : "s"}` : null,
  ].filter(Boolean)
  return (
    <button
      type="button"
      className="lt-schema-strip"
      data-schema-summary-link=""
      onClick={() => navigate({ page: "architecture", tab: "database" })}
    >
      <Database className="lt-schema-strip-icon" aria-hidden="true" />
      <span className="lt-schema-strip-text">{parts.join(" · ")}</span>
      <span className="lt-schema-strip-action">
        Open ERD &amp; migrations <ArrowRight aria-hidden="true" />
      </span>
    </button>
  )
}

export function OverviewPage() {
  const { review } = useReview()
  return (
    <div className="lt-page">
      <PageHeader eyebrow={`${review.meta.repository} #${review.meta.pullRequest}`} title={review.meta.title}>
        <StackBreadcrumb />
        <ReviewFacts />
      </PageHeader>
      <VerdictBlock />
      <DatabaseSummaryLink />
      {review.implications && (
        <Section title="Merge risk" aside="Five implications assessed before merge">
          <MergeRiskStrip implications={review.implications} />
        </Section>
      )}
      {review.subsystems.length > 0 && (
        <Section title="Subsystems">
          <SubsystemIndex />
        </Section>
      )}
    </div>
  )
}

export function ImplicationsPage() {
  const { review, route } = useReview()
  if (!review.implications) return null
  return (
    <div className="lt-page">
      <PageHeader
        eyebrow="Merge risk"
        title="Implications and 2am recovery"
        lead="Five questions to answer before merging: alignment with intent, blast radius, verification depth, rollback cost, and error detection."
      />
      <ImplicationsDashboard
        implications={review.implications}
        activeDimension={route.page === "implications" ? route.dimension : undefined}
      />
    </div>
  )
}

export function ArchitecturePage() {
  const { review, route, navigate } = useReview()
  const tabs = architectureTabs(review)
  const firstTab = tabs[0]
  if (!firstTab) return null

  const requestedTab = route.page === "architecture" ? route.tab : undefined
  const activeTab: ArchitectureTab = tabs.some((t) => t.id === requestedTab) ? (requestedTab as ArchitectureTab) : firstTab.id

  const renderPanel = (tab: ArchitectureTab) => {
    switch (tab) {
      case "system":
        return review.architecture ? (
          <ArchitectureMap
            graph={review.architecture}
            selectedId={route.page === "architecture" ? route.nodeId : undefined}
            onSelect={(id) => navigate({ page: "architecture", tab: "system", nodeId: id }, { replace: true })}
          />
        ) : null
      case "ui-flow":
        return review.uiComponentFlows?.length ? <ComponentStateFlow flows={review.uiComponentFlows} /> : null
      case "side-effects":
        return review.backendSideEffectPaths?.length ? <RequestSideEffects paths={review.backendSideEffectPaths} /> : null
      case "file-tree":
        return review.fileTree ? <FileTreeDiff root={review.fileTree} /> : null
      case "database":
        return review.databaseSchema ? (
          <DatabaseSchemaDiff
            schema={review.databaseSchema}
            focusId={route.page === "architecture" ? route.nodeId : undefined}
            onFocusChange={(id) => navigate({ page: "architecture", tab: "database", nodeId: id }, { replace: true })}
          />
        ) : null
    }
  }

  return (
    <div className="lt-page">
      <PageHeader title={tabs.length > 1 ? "Architecture and change maps" : firstTab.label} />
      {tabs.length === 1 ? (
        renderPanel(firstTab.id)
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) => value && navigate({ page: "architecture", tab: value as ArchitectureTab }, { replace: true })}
          className="lt-arch-tabs"
        >
          <TabsList aria-label="Architecture and change views">
            {tabs.map((tab) => (
              <TabsTab key={tab.id} value={tab.id} data-arch-tab={tab.id}>
                {tab.label}
              </TabsTab>
            ))}
          </TabsList>
          {tabs.map((tab) => (
            <TabsPanel key={tab.id} value={tab.id} className="lt-arch-panel">
              {activeTab === tab.id ? renderPanel(tab.id) : null}
            </TabsPanel>
          ))}
        </Tabs>
      )}
    </div>
  )
}

export function JourneysPage() {
  const { review, route, navigate } = useReview()
  if (!review.journeys?.screens.length) return null
  return (
    <div className="lt-page">
      <PageHeader title="User journeys" />
      <UserJourneyCanvas
        graph={review.journeys}
        journeyId={route.page === "journeys" ? route.journeyId : undefined}
        screenId={route.page === "journeys" ? route.screenId : undefined}
        onNavigate={(journeyId, screenId) => navigate({ page: "journeys", journeyId, screenId }, { replace: true })}
      />
    </div>
  )
}

export function SubsystemPage({ id }: { id: string }) {
  const { review, index, navigate, openEvidence } = useReview()
  const subsystem = index.subsystems.get(id)
  if (!subsystem) return <NotFound />
  const nodes = (subsystem.architectureNodeIds ?? []).flatMap((nodeId) => index.nodes.get(nodeId) ?? [])
  const screens = (subsystem.screenIds ?? []).flatMap((screenId) => index.screens.get(screenId) ?? [])
  const specimens = (review.specimens ?? []).filter((specimen) => specimen.subsystemId === id || subsystem.specimenIds?.includes(specimen.id))
  const decisions = (review.decisions ?? []).filter((decision) => decision.subsystemId === id)
  const hunks = (review.hunks ?? []).filter((hunk) => hunk.subsystemId === id || subsystem.hunkIds?.includes(hunk.id))

  return (
    <div className="lt-page">
      <PageHeader eyebrow="Subsystem" title={subsystem.label} lead={subsystem.summary}>
        <p className="lt-meta">
          <span>{subsystem.fileCount} files</span>
          <span>
            <span className="lt-num-add">+{formatNumber(subsystem.additions)}</span> <span className="lt-num-del">−{formatNumber(subsystem.deletions)}</span>
          </span>
        </p>
      </PageHeader>

      {review.subsystemExplainers?.[id] ?? (subsystem.explainer && <SubsystemExplainer {...subsystem.explainer} />)}

      {review.subsystemIntros?.[id] && <div className="lt-prose">{review.subsystemIntros[id]}</div>}

      {review.subsystemPlaygrounds?.[id] && (
        <div className="lt-subsystem-playground">{review.subsystemPlaygrounds[id]}</div>
      )}

      {nodes.length > 0 && (
        <Section title="Where it sits">
          <div className="lt-cards">
            {nodes.map((node) => (
              <button key={node.id} type="button" className="lt-card" onClick={() => navigate({ page: "architecture", nodeId: node.id })}>
                <span className="lt-card-head">
                  <span className="lt-card-title">{node.label}</span>
                  <StatusMark status={node.status} />
                </span>
                {node.afterSummary && <span className="lt-card-body">{node.afterSummary}</span>}
                <span className="lt-card-link">
                  Open in architecture map <ArrowRight aria-hidden="true" />
                </span>
              </button>
            ))}
          </div>
        </Section>
      )}

      {screens.length > 0 && (
        <Section title="Screens">
          <div className="lt-shots">
            {screens.map((screen) => (
              <button
                key={screen.id}
                type="button"
                className="lt-shot"
                onClick={() => navigate({ page: "journeys", journeyId: screen.journeyId, screenId: screen.id })}
              >
                <span className="lt-shot-frame">
                  <img src={review.journeys?.assets?.[screen.assetFile] ?? screen.assetFile} alt="" />
                </span>
                <span className="lt-shot-title">
                  <Image aria-hidden="true" />
                  {screen.title}
                </span>
              </button>
            ))}
          </div>
        </Section>
      )}

      {specimens.length > 0 && (
        <Section title="Real data">
          <div className="lt-stack">
            {specimens.map((specimen) => (
              <DataSpecimen key={specimen.id} specimen={specimen} />
            ))}
          </div>
        </Section>
      )}

      {decisions.length > 0 && (
        <Section title="Decisions">
          <DecisionList decisions={decisions} subsystemId={id} />
        </Section>
      )}

      {hunks.length > 0 && (
        <Section title="Code">
          <ul className="lt-code-links">
            {hunks.map((hunk) => (
              <li key={hunk.id}>
                <button type="button" className="lt-code-link" onClick={() => openEvidence({ kind: "hunk", id: hunk.id })} data-hunk-link={hunk.id}>
                  <FileCode2 aria-hidden="true" />
                  <span className="lt-code-link-title">{hunk.title}</span>
                  <span className="lt-code-link-path">{anchorLabel(parseAnchor(hunk.anchor))}</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

export function DecisionsPage() {
  const { review, route } = useReview()
  const decisions = review.decisions ?? []
  return (
    <div className="lt-page">
      <PageHeader title="Decisions" />
      <DecisionList decisions={decisions} openId={route.page === "decisions" ? route.id : undefined} />
    </div>
  )
}

const SIGN_OFF_LABEL = { open: "Open", pending: "Pending", done: "Done" } as const

export function ProofPage() {
  const { review, route } = useReview()
  const focusId = route.page === "proof" ? route.itemId : undefined
  useEffect(() => {
    if (focusId) document.querySelector(`[data-proof="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: "center" })
  }, [focusId])
  const proof = review.proof
  if (!proof) return null
  const followUps = proof.openFollowUps ?? []
  const signOff = proof.signOffChecklist ?? []
  return (
    <div className="lt-page">
      <PageHeader title="Proof & rollout" />
      <ProofMatrix proof={proof} focusId={focusId} />
      {proof.rolloutSections?.map((section) => <RolloutSectionView key={section.id} section={section} />)}
      {followUps.length > 0 && (
        <Section title={`Open follow-ups (${followUps.length})`}>
          <PlainList items={followUps} />
        </Section>
      )}
      {signOff.length > 0 && (
        <Section title={`Merge sign-off checklist (${signOff.length})`}>
          <PlainList
            items={signOff.map((item) => ({
              id: item.id,
              title: "",
              summary: item.completion,
              tone: <Tone tone={item.status === "done" ? "good" : "warn"}>{SIGN_OFF_LABEL[item.status]}</Tone>,
            }))}
          />
        </Section>
      )}
    </div>
  )
}

export function NotFound() {
  const { navigate } = useReview()
  return (
    <div className="lt-page">
      <PageHeader title="Nothing here" />
      <button type="button" className="lt-button" onClick={() => navigate({ page: "overview" })}>
        Back to the overview
      </button>
    </div>
  )
}
