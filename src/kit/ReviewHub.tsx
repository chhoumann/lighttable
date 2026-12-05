import { ArrowRight } from "lucide-react"
import { useEffect } from "react"
import type { ImplicationsAssessment, ReviewDefinition } from "../types/review"
import { RATING_LABEL, RATING_TONE, RISK_DIMENSIONS, ratingOf } from "./ImplicationsDashboard"
import { reviewBase, routeHref } from "./router"
import { ThemeToggle } from "./ThemeToggle"
import { countOf, formatNumber, Tone, VerdictMark } from "./Typography"
import "./ReviewHub.css"

function RiskDots({ implications }: { implications: ImplicationsAssessment }) {
  return (
    <span className="hub-risk">
      {RISK_DIMENSIONS.map((dimension) => {
        const { rating } = ratingOf(implications, dimension.key)
        return (
          <Tone key={dimension.key} tone={RATING_TONE[rating]}>
            {dimension.short}
            <span className="lt-visually-hidden">, {RATING_LABEL[rating].toLowerCase()}</span>
          </Tone>
        )
      })}
    </span>
  )
}

function ReviewCard({ review }: { review: ReviewDefinition }) {
  const { meta } = review
  const stack = meta.stackContext
  return (
    <article className="hub-card" data-hub-card={review.id}>
      <p className="hub-card-top">
        <span className="hub-card-repo">
          {meta.repository} #{meta.pullRequest}
        </span>
        <span className="hub-card-range">
          {meta.baseShort ?? meta.base.slice(0, 9)}..{meta.headShort ?? meta.head.slice(0, 9)}
        </span>
        {stack && (
          <span className="hub-stack">
            {stack.stackName ?? "Stack"} · {stack.position} of {stack.total}
          </span>
        )}
      </p>
      <h2 className="hub-card-title">
        <a className="hub-card-link" href={routeHref(reviewBase(review.id, false), { page: "overview" })}>
          {meta.title}
        </a>
      </h2>
      {meta.verdict && (
        <p className="hub-card-verdict">
          <VerdictMark status={meta.verdict.status} />
          <span className="hub-card-headline">{meta.verdict.title}</span>
        </p>
      )}
      <div className="hub-card-foot">
        <p className="hub-card-facts">
          <span>{countOf(meta.fileCount, "file")}</span>
          <span>
            <span className="lt-num-add">+{formatNumber(meta.additions)}</span> <span className="lt-num-del">−{formatNumber(meta.deletions)}</span>
          </span>
          {review.subsystems.length > 0 && <span>{countOf(review.subsystems.length, "subsystem")}</span>}
        </p>
        {review.implications && <RiskDots implications={review.implications} />}
        <span className="hub-card-open" aria-hidden="true">
          Open review <ArrowRight />
        </span>
      </div>
    </article>
  )
}

/** The hub: every review packet this build holds, one card each. */
export function ReviewHub({ reviews, missing }: { reviews: ReviewDefinition[]; missing?: string }) {
  useEffect(() => {
    document.title = "Reviews"
    window.scrollTo(0, 0)
  }, [])

  return (
    <div className="hub" data-review-hub="">
      <header className="hub-bar">
        <span className="lt-rail-mark" aria-hidden="true" />
        <span className="hub-bar-name">lighttable</span>
        <ThemeToggle />
      </header>
      <main className="hub-main" id="main">
        <h1 className="hub-title">
          Reviews <span className="hub-count">{reviews.length}</span>
        </h1>
        {missing && (
          <p className="hub-notice" role="status">
            No review named “{missing}”.
          </p>
        )}
        {reviews.length === 0 ? (
          <p className="hub-notice">
            No review packets yet. Create one with <code>npx lighttable init &lt;slug&gt;</code>.
          </p>
        ) : (
          <ul className="hub-list">
            {reviews.map((review) => (
              <li key={review.id}>
                <ReviewCard review={review} />
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}
