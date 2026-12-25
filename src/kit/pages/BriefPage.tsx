import { ArrowRight, ChevronRight } from "lucide-react"
import { useMemo, useState, type MouseEvent, type ReactNode } from "react"
import type { BriefExample, JourneyScreen, LoadedReview } from "../../types/review"
import { countOf } from "../count"
import { ltAnchor } from "../anchors"
import { AnchorLayer, MediaAnnotator } from "../AnchorPopover"
import { DataSpecimen, isWideSpecimen } from "../DataSpecimen"
import { Decisions } from "../Decisions"
import { useFeedback } from "../feedback"
import { RefLinks, RichText } from "../narrative/RichText"
import { Walkthrough } from "../narrative/Walkthrough"
import { OpenQuestionRow } from "../OpenQuestionRow"
import { Primers } from "../Primers"
import { ProofView } from "../proof"
import { usePacket, useNav } from "../ReviewContext"
import { formatNumber } from "../Typography"
import { mediaKindOf } from "../media"
import { ScreenLightbox, ScreenMedia } from "../UserJourneyCanvas"
import { BRIEF_ANCHORS, citedPages, decisionAnchor } from "../viewRefs"
import { shortSha } from "../code/anchors"
import "./brief.css"

/*
  The landing page, read top to bottom. The change brief comes first: what
  the change touches, what was broken or missing, what changed for users,
  and what the reader is asked to judge, in plain words, then one real
  before and after, and what the review did not check. Under it, only what
  this change has: key concepts as a crisp TLDR right before the walkthrough, a
  walkthrough that explains it outside in, the decisions it made, and the
  questions the review could not settle. Where the files went stays folded
  at the bottom.
*/

/** The page title's id, which the top bar watches to know when to repeat it. */
export const BRIEF_TITLE_ID = "brief-title"

function Head({ review }: { review: LoadedReview }) {
  const { meta } = review
  const stack = meta.stackContext
  const number = meta.pullRequest === undefined ? undefined : `#${meta.pullRequest}`
  return (
    <header className="br-head">
      <h1 id={BRIEF_TITLE_ID}>{meta.title}</h1>
      <p className="br-meta">
        <span>
          {meta.repository}{" "}
          {meta.pullRequestUrl ? (
            <a className="br-change-link" href={meta.pullRequestUrl} target="_blank" rel="noreferrer" data-change-link="">
              {number ?? "Pull request"}
            </a>
          ) : (
            number
          )}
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
  const video = mediaKindOf(screen.assetFile, screen.mediaKind) === "video"
  return (
    <figure className="br-shot" data-media={video ? "video" : "image"}>
      <div className="br-shot-frame">
        <MediaAnnotator name={ltAnchor.media(screen.id)} path={`screens/${screen.assetFile}`} video={video}>
          {video ? (
            <ScreenMedia files={graph.assets} file={screen.assetFile} kind="video" alt={screen.caption} controls />
          ) : (
            <button type="button" className="br-shot-zoom" onClick={() => setZoomed(true)} aria-label={`${label}: ${screen.title}, at actual size`}>
              <ScreenMedia files={graph.assets} file={screen.assetFile} file2x={screen.asset2xFile} kind="image" alt={screen.caption} />
            </button>
          )}
        </MediaAnnotator>
      </div>
      <figcaption>
        <span className="br-side">{label}</span> {screen.title}
      </figcaption>
      {!video && <ScreenLightbox graph={graph} screen={screen} open={zoomed} onOpenChange={setZoomed} />}
    </figure>
  )
}

/** One concrete case in plain words: who is involved, then what happened before and what happens now, side by side. */
function Story({ story }: { story: Extract<BriefExample, { kind: "story" }> }) {
  return (
    <div className="br-case">
      {story.title && <p className="br-case-title">{story.title}</p>}
      <p className="br-case-setup">
        <RichText text={story.setup} />
      </p>
      <div className="br-case-pair">
        {(["before", "after"] as const).map((side) => (
          <div key={side} className="br-case-side" data-story-side={side}>
            <p className="br-case-label">{side === "before" ? "Before" : "After"}</p>
            <p className="br-case-text">
              <RichText text={story[side]} />
            </p>
          </div>
        ))}
      </div>
      {story.evidence && <RefLinks refs={story.evidence} label="Evidence for this example" />}
    </div>
  )
}

function Example() {
  const { review, index } = usePacket()
  const example = review.brief.example
  let body: ReactNode = null
  let wide = example.kind === "screens"
  if (example.kind === "story") body = <Story story={example} />
  else if (example.kind === "specimen") {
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
        <div className="br-pair">{runs.map((receipt, i) => receipt && <ProofView key={receipt.id} receipt={receipt} side={i === 0 ? "Before" : "After"} />)}</div>
        {same && <p className="br-same">Both runs printed the same output, byte for byte.</p>}
      </>
    )
  }
  return (
    <section className="br-example" data-brief-example={example.kind} data-wide={wide ? "" : undefined} aria-label="Example" data-lt-anchor={ltAnchor.brief("example")}>
      {body}
    </section>
  )
}

/** What the reader is asked to decide, and how many calls wait below. */
function Judgment({ review }: { review: LoadedReview }) {
  const { showSection, href } = useNav()
  const feedback = useFeedback()
  const calls = review.decisions?.filter((decision) => decision.kind === "judgment").length ?? 0
  const undecided = feedback.items.length === 0 ? feedback.choices : []
  const questions = review.openQuestions?.length ?? 0
  const jump = (anchor: string) => (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    showSection(anchor)
  }
  return (
    <section className="br-judgment" data-judgment="" aria-labelledby="br-judgment-label">
      <p className="br-judgment-label" id="br-judgment-label">
        Ready for your judgment
      </p>
      <p className="br-judgment-text" data-lt-anchor={ltAnchor.brief("judgment")}>
        {review.brief.judgment}
      </p>
      {(calls > 0 || questions > 0) && (
        <p className="br-judgment-links">
          {undecided.length > 0 && (
            <a className="lt-button" data-variant="solid" href={href({ page: "brief" })} onClick={jump(decisionAnchor(undecided[0]!.id))} data-decide={undecided.length}>
              {undecided.length === 1 ? "Decide this call" : `Decide these ${undecided.length}`}
              <ArrowRight aria-hidden="true" />
            </a>
          )}
          {calls > 0 && (
            <a href={href({ page: "brief" })} onClick={jump(BRIEF_ANCHORS.decisions)} data-judgment-calls={calls}>
              {countOf(calls, "judgment call")}
            </a>
          )}
          {questions > 0 && (
            <a href={href({ page: "brief" })} onClick={jump(BRIEF_ANCHORS.questions)} data-judgment-questions={questions}>
              {countOf(questions, "open question")}
            </a>
          )}
        </p>
      )}
    </section>
  )
}

/** What the review did not check, as plain facts after the example, so a caveat never crowds the call. */
function Unchecked({ facts }: { facts: string[] }) {
  return (
    <section className="br-unchecked" data-unchecked="" aria-labelledby="br-unchecked-label">
      <p className="br-inline-label" id="br-unchecked-label">
        Not checked
      </p>
      {facts.length === 1 ? (
        <p className="br-unchecked-text">{facts[0]}</p>
      ) : (
        <ul className="br-unchecked-list">
          {facts.map((fact, i) => (
            <li key={i}>{fact}</li>
          ))}
        </ul>
      )}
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
  const { href } = useNav()
  return (
    <>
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
                  <td className="br-area-summary">{area.summary}</td>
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
      {review.fileTree && (
        <a className="lt-link-button br-areas-tree" href={href({ page: "architecture", tab: "file-tree" })} data-file-tree-link="">
          File tree
          <ArrowRight aria-hidden="true" />
        </a>
      )}
    </>
  )
}

export function BriefPage() {
  const { review, index } = usePacket()
  const { href } = useNav()
  const { brief, meta } = review
  const pages = useMemo(() => citedPages(review, index), [review, index])
  const questions = review.openQuestions ?? []
  const [page, setPage] = useState<HTMLDivElement | null>(null)
  return (
    <div ref={setPage} className="lt-page br" data-brief="" data-anchor-page="">
      <Head review={review} />
      <dl className="br-story" data-change-brief="">
        <div>
          <dt>Touches</dt>
          <dd data-lt-anchor={ltAnchor.brief("touches")}>{brief.touches}</dd>
        </div>
        <div>
          <dt>Before</dt>
          <dd data-lt-anchor={ltAnchor.brief("before")}>{brief.before}</dd>
        </div>
        <div>
          <dt>After</dt>
          <dd data-lt-anchor={ltAnchor.brief("after")}>{brief.after}</dd>
        </div>
      </dl>
      <Judgment review={review} />
      <Example />
      {review.unchecked && review.unchecked.length > 0 && <Unchecked facts={review.unchecked} />}
      {review.primers && review.primers.length > 0 && <Primers primers={review.primers} />}
      {review.walkthrough && review.walkthrough.length > 0 && <Walkthrough sections={review.walkthrough} />}
      {review.decisions && review.decisions.length > 0 && <Decisions decisions={review.decisions} />}
      {questions.length > 0 && (
        <section className="br-questions" id={BRIEF_ANCHORS.questions} aria-labelledby="br-questions-title">
          <h2 className="lt-block-title" id="br-questions-title">
            Open questions
          </h2>
          <ul className="oq-list">
            {questions.map((question) => (
              <OpenQuestionRow key={question.id} question={question} />
            ))}
          </ul>
        </section>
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
      {review.subsystems.length > 0 && (
        <div className="br-folds">
          <Fold id="areas" title={`Where the ${countOf(meta.fileCount, "file")} went`}>
            <Areas review={review} />
          </Fold>
        </div>
      )}
      <AnchorLayer page={page} />
    </div>
  )
}
