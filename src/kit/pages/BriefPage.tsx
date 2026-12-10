import { ArrowRight, ChevronRight, ScrollText } from "lucide-react"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { Finding, FindingSeverity, JourneyScreen, ReviewDefinition, VerdictStatus, WalkthroughSection } from "../../types/review"
import { DataSpecimen } from "../DataSpecimen"
import { FindingRow, RunName } from "../FindingRow"
import { inlineCode } from "../inlineCode"
import { useReview } from "../ReviewContext"
import { countOf, formatNumber, VERDICT_TONE } from "../Typography"
import { ScreenLightbox, screenSrc, screenSrcSet } from "../UserJourneyCanvas"
import { citedPages } from "../viewRefs"
import { sectionAnchor, Walkthrough } from "../narrative/Walkthrough"
import "./brief.css"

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

function MetaStrip({ review }: { review: ReviewDefinition }) {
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
          {meta.baseShort ?? meta.base.slice(0, 9)}..{meta.headShort ?? meta.head.slice(0, 9)}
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
  const { review } = useReview()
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
  const { review, index, openEvidence } = useReview()
  const example = review.brief.example
  let body: ReactNode = null
  if (example.kind === "specimen") {
    const specimen = index.specimens.get(example.specimenId)
    const scenario = specimen?.scenarios.find((item) => item.id === example.scenarioId) ?? specimen?.scenarios[0]
    if (specimen && scenario) body = <DataSpecimen specimen={{ ...specimen, scenarios: [scenario] }} />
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
                      {i === 0 ? "base" : "head"} {receipt.sha.slice(0, 9)}, exit {receipt.exitCode}
                    </span>
                  </figcaption>
                  <RunName receipt={receipt} />
                  <pre className="br-excerpt">{receipt.excerpt}</pre>
                  <button type="button" className="lt-link-button" onClick={() => openEvidence({ kind: "receipt", id: receipt.id })}>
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
    <section className="br-example" data-brief-example={example.kind} aria-label="Example">
      {body}
    </section>
  )
}

function Findings({ openId }: { openId: string | undefined }) {
  const { review, reviewedCount } = useReview()
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(openId ? [openId] : []))
  const opened = review.findings.find((finding) => finding.id === openId)
  const [checksShown, setChecksShown] = useState(opened?.severity === "confirmed")
  useEffect(() => {
    if (!openId) return
    setOpen((prev) => new Set([...prev, openId]))
    if (review.findings.find((finding) => finding.id === openId)?.severity === "confirmed") setChecksShown(true)
  }, [openId, review.findings])
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  return (
    <section className="br-findings" id="br-findings" aria-label="Findings">
      {GROUPS.map(({ severity, title }) => {
        const items = review.findings.filter((finding) => finding.severity === severity)
        if (items.length === 0) return null
        const folded = severity === "confirmed" && !checksShown
        return (
          <div key={severity} className="br-group" data-group={severity}>
            <h2 className="br-group-head">
              {severity === "confirmed" ? (
                <button type="button" className="br-group-toggle" aria-expanded={!folded} onClick={() => setChecksShown((shown) => !shown)} data-checks-toggle="">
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
                  <FindingRow key={finding.id} finding={finding} open={open.has(finding.id)} focused={finding.id === openId} onToggle={() => toggle(finding.id)} />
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

function Areas({ review }: { review: ReviewDefinition }) {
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

/** The walkthrough's sections and the findings, so a reader can jump past what they know. */
function Contents({ sections }: { sections: WalkthroughSection[] }) {
  const { review } = useReview()
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ block: "start" })
  return (
    <nav className="br-toc" aria-label="On this page" data-contents="">
      <ol>
        {sections.map((section) => (
          <li key={section.id}>
            <button type="button" className="br-toc-link" onClick={() => jump(sectionAnchor(section.id))} data-contents-link={section.id}>
              {section.title}
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="br-toc-link" onClick={() => jump("br-findings")} data-contents-link="findings">
            {countOf(review.findings.length, "finding")}
          </button>
        </li>
      </ol>
    </nav>
  )
}

export function BriefPage() {
  const { review, index, route, href } = useReview()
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
      {walkthrough.length > 0 && (
        <>
          <Contents sections={walkthrough} />
          <Walkthrough sections={walkthrough} />
        </>
      )}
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
