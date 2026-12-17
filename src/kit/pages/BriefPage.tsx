import { ArrowRight, ChevronRight, ScrollText } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import type { Finding, FindingSeverity, JourneyScreen, LoadedReview, VerdictStatus } from "../../types/review"
import { DataSpecimen, isWideSpecimen } from "../DataSpecimen"
import { FindingRow, RunName } from "../FindingRow"
import { inlineCode } from "../inlineCode"
import { usePacket, useNav, useReviewed } from "../ReviewContext"
import { countOf, formatNumber, VERDICT_TONE } from "../Typography"
import { ScreenLightbox, screenSrc, screenSrcSet } from "../UserJourneyCanvas"
import { citedPages } from "../viewRefs"
import { Walkthrough } from "../narrative/Walkthrough"
import "./brief.css"
import { shortSha } from "../code/anchors"

/*
  The landing page. The first screen holds the verdict, what changed for a
  user and one real example, in plain words. Under it the walkthrough
  explains the change section by section, then the findings follow as a
  decision table. Each finding opens in place; maps, screens, primers and
  labs open from the walkthrough, a finding or the "Go deeper" line that
  cites them. Where the files went and earlier rounds stay folded at the
  bottom.
*/

const GROUPS: { severity: FindingSeverity; title: string }[] = [
  { severity: "blocker", title: "Blockers" },
  { severity: "concern", title: "Concerns" },
  { severity: "confirmed", title: "Checks that hold" },
]

function verdictLabel(status: VerdictStatus, findings: Finding[]): string {
  if (status === "APPROVE") return "Ship"
  if (status === "BLOCK") return "Do not ship"
  const items = findings.filter((finding) => finding.severity !== "confirmed" && finding.recommendation === "fix-now").length
  return `Fix ${countOf(items, "item")} first`
}

function MetaStrip({ review }: { review: LoadedReview }) {
  const { meta } = review
  const stack = meta.stackContext
  return (
    <header className="br-head">
      <p className="br-meta">
        <span>
          {meta.repository} #{meta.pullRequest}
        </span>
        <span>
          {countOf(meta.fileCount, "file")} <span className="lt-num-add">+{formatNumber(meta.additions)}</span> <span className="lt-num-del">−{formatNumber(meta.deletions)}</span>
        </span>
        <span className="lt-mono">
          {shortSha(meta.base)}..{shortSha(meta.head)}
        </span>
        {stack && (
          <span>
            {stack.stackName ?? "Stack"} {stack.position} of {stack.total}
          </span>
        )}
      </p>
    </header>
  )
}

function Screen({ screen, label }: { screen: JourneyScreen; label: string }) {
  const { review } = usePacket()
  const [zoomed, setZoomed] = useState(false)
  const graph = review.journeys!
  return (
    <figure className="br-shot">
      <button type="button" className="br-shot-frame" onClick={() => setZoomed(true)} aria-label={`${label}: ${screen.title}, at actual size`}>
        <img src={screenSrc(graph, screen.assetFile)} srcSet={screenSrcSet(graph, screen)} alt={screen.caption} />
      </button>
      <figcaption>
        <span className="br-side">{label}</span> {screen.title}
      </figcaption>
      <ScreenLightbox graph={graph} screen={screen} open={zoomed} onOpenChange={setZoomed} />
    </figure>
  )
}

function Example() {
  const { review, index } = usePacket()
  const { openEvidence } = useNav()
  const example = review.brief.example
  let body: ReactNode = null
  let wide = false
  if (example.kind === "specimen") {
    const specimen = index.specimens.get(example.specimenId)
    const scenario = specimen?.scenarios.find((item) => item.id === example.scenarioId) ?? specimen?.scenarios[0]
    if (specimen && scenario) {
      const shown = { ...specimen, scenarios: [scenario] }
      wide = isWideSpecimen(shown)
      body = <DataSpecimen specimen={shown} />
    }
  } else if (example.kind === "screens") {
    const before = index.screens.get(example.beforeScreenId)
    const after = index.screens.get(example.afterScreenId)
    if (before && after)
      body = (
        <div className="br-pair">
          <Screen screen={before} label="Before" />
          <Screen screen={after} label="After" />
        </div>
      )
  } else {
    const runs = [index.receipts.get(example.baseReceiptId), index.receipts.get(example.headReceiptId)]
    const same = runs[0] && runs[1] && runs[0].logSha256 === runs[1].logSha256
    body = (
      <>
        <div className="br-pair">
          {runs.map(
            (receipt, i) =>
              receipt && (
                <figure key={receipt.id} className="br-run" data-receipt={receipt.id}>
                  <figcaption>
                    <span className="br-side">{i === 0 ? "Before" : "After"}</span>
                    <span className="lt-mono">
                      {i === 0 ? "base" : "head"} {shortSha(receipt.sha)}, exit {receipt.exitCode}
                    </span>
                  </figcaption>
                  <RunName receipt={receipt} />
                  <pre className="br-excerpt">{receipt.excerpt}</pre>
                  <button type="button" className="lt-link-button" onClick={(event) => openEvidence({ kind: "receipt", id: receipt.id }, event.currentTarget)}>
                    <ScrollText aria-hidden="true" />
                    Full log
                  </button>
                </figure>
              ),
          )}
        </div>
        {same && <p className="br-same">Both runs printed the same output, byte for byte.</p>}
      </>
    )
  }
  return (
    <section className="br-example" data-brief-example={example.kind} data-wide={wide ? "" : undefined} aria-label="Example">
      {body}
    </section>
  )
}

function Findings({ openId }: { openId: string | undefined }) {
  const { review } = usePacket()
  const { reviewedCount } = useReviewed()
  const { navigate } = useNav()
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set())
  const routedCheck = review.findings.some((finding) => finding.id === openId && finding.severity === "confirmed")
  const [checksShown, setChecksShown] = useState(false)
  const clearFocus = () => navigate({ page: "brief" }, { replace: true })
  const toggle = (id: string) => {
    if (id === openId) {
      if (routedCheck) setChecksShown(true)
      clearFocus()
    }
    setToggled((prev) => {
      const next = new Set(prev)
      if (!next.delete(id) && id !== openId) next.add(id)
      return next
    })
  }
  return (
    <section className="br-findings" id="br-findings" aria-label="Findings">
      {GROUPS.map(({ severity, title }) => {
        const items = review.findings.filter((finding) => finding.severity === severity)
        if (items.length === 0) return null
        const folded = severity === "confirmed" && !checksShown && !routedCheck
        return (
          <div key={severity} className="br-group" data-group={severity}>
            <h2 className="br-group-head">
              {severity === "confirmed" ? (
                <button
                  type="button"
                  className="br-group-toggle"
                  aria-expanded={!folded}
                  onClick={() => {
                    if (routedCheck) clearFocus()
                    setChecksShown(folded)
                  }}
                  data-checks-toggle=""
                >
                  <ChevronRight className="br-chevron" aria-hidden="true" />
                  {title} <span className="br-group-count">{items.length}</span>
                </button>
              ) : (
                <>
                  {title} <span className="br-group-count">{items.length}</span>
                </>
              )}
            </h2>
            {!folded && (
              <ul className="br-list">
                {items.map((finding) => (
                  <FindingRow key={finding.id} finding={finding} open={toggled.has(finding.id) || finding.id === openId} onToggle={() => toggle(finding.id)} />
                ))}
              </ul>
            )}
          </div>
        )
      })}
      <p className="br-reviewed-count" data-reviewed-count="">
        {reviewedCount} of {countOf(review.findings.length, "finding")} reviewed
      </p>
    </section>
  )
}

function Fold({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="br-fold" data-fold={id}>
      <button type="button" className="br-fold-toggle" aria-expanded={open} onClick={() => setOpen((prev) => !prev)} data-fold-toggle={id}>
        <ChevronRight className="br-chevron" aria-hidden="true" />
        {title}
      </button>
      {open && <div className="br-fold-body">{children}</div>}
    </section>
  )
}

function Areas({ review }: { review: LoadedReview }) {
  return (
    <div className="br-areas-wrap">
      <table className="br-areas" data-areas="">
        <thead>
          <tr>
            <th scope="col">Area</th>
            <th scope="col">What changed</th>
            <th scope="col" className="br-num">
              Size
            </th>
          </tr>
        </thead>
        <tbody>
          {review.subsystems.map((area) => {
            const breakdown = area.structuralBreakdown
            const moved = breakdown && breakdown.mechanicalLines + breakdown.behavioralLines > 0 ? Math.round((breakdown.mechanicalLines / (breakdown.mechanicalLines + breakdown.behavioralLines)) * 100) : null
            return (
              <tr key={area.id} data-area={area.id}>
                <th scope="row" className="br-area-name">
                  {area.label}
                  {(area.skim || moved !== null) && (
                    <span className="br-area-tags">
                      {area.skim && <span className="br-tag">Skim</span>}
                      {moved !== null && (
                        <span className="br-tag" data-structural="" title="Changed lines that only move, rename, or reformat code, from sem-jiff">
                          {moved}% moved
                        </span>
                      )}
                    </span>
                  )}
                </th>
                <td className="br-area-summary">{inlineCode(area.summary)}</td>
                <td className="br-num br-area-size">
                  {countOf(area.fileCount, "file")}
                  <br />
                  <span className="lt-num-add">+{formatNumber(area.additions)}</span> <span className="lt-num-del">−{formatNumber(area.deletions)}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function BriefPage() {
  const { review, index } = usePacket()
  const { route, href } = useNav()
  const { brief, meta } = review
  const walkthrough = review.walkthrough ?? []
  const pages = useMemo(() => citedPages(review, index), [review, index])
  return (
    <div className="lt-page br" data-brief="">
      <MetaStrip review={review} />
      <div className="br-decision">
        <section className="br-verdict" data-tone={VERDICT_TONE[meta.verdict.status]} data-verdict={meta.verdict.status}>
          <p className="br-verdict-label">{verdictLabel(meta.verdict.status, review.findings)}</p>
          <p className="br-verdict-title">{meta.verdict.title}</p>
        </section>
        {review.ownerContext && (
          <ul className="br-owner" data-owner-context="" aria-label="How this ships">
            {[review.ownerContext.deploy, review.ownerContext.audience, ...(review.ownerContext.rules ?? [])].map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </div>
      <dl className="br-story">
        <div>
          <dt>What this is</dt>
          <dd>{brief.context}</dd>
        </div>
        <div>
          <dt>Before</dt>
          <dd>{brief.problem}</dd>
        </div>
        <div>
          <dt>After</dt>
          <dd>{brief.change}</dd>
        </div>
      </dl>
      <Example />
      {walkthrough.length > 0 && <Walkthrough sections={walkthrough} />}
      <Findings openId={route.page === "brief" ? route.findingId : undefined} />
      {review.unchecked && review.unchecked.length > 0 && (
        <p className="br-unchecked" data-unchecked="">
          <span className="br-inline-label">Not checked</span> {inlineCode(review.unchecked.join(" "))}
        </p>
      )}
      {pages.length > 0 && (
        <nav className="br-deeper" aria-label="Go deeper">
          <span className="br-inline-label">Go deeper</span>
          <ul>
            {pages.map((page) => (
              <li key={page.key}>
                <a href={href(page.route)} data-deeper={page.key}>
                  {page.label}
                  <ArrowRight aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="br-folds">
        {review.subsystems.length > 0 && (
          <Fold id="areas" title={`Where the ${countOf(meta.fileCount, "file")} went`}>
            <Areas review={review} />
          </Fold>
        )}
        {review.history && (
          <Fold id="history" title="Earlier rounds">
            <p className="br-history">{inlineCode(review.history)}</p>
          </Fold>
        )}
      </div>
    </div>
  )
}
