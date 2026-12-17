import { ArrowRight } from "lucide-react"
import { useEffect } from "react"
import type { LoadedReview } from "../types/review"
import { reviewBase, routeHref } from "./router"
import { ThemeToggle } from "./ThemeToggle"
import { countOf, formatNumber } from "./Typography"
import "./ReviewHub.css"
import { shortSha } from "./code/anchors"

function ReviewCard({ review }: { review: LoadedReview }) {
  const { meta } = review
  const stack = meta.stackContext
  const calls = review.decisions?.filter((decision) => decision.kind === "judgment").length ?? 0
  return (
    <article className="hub-card" data-hub-card={review.id}>
      <p className="hub-card-top">
        <span className="hub-card-repo">
          {meta.repository} #{meta.pullRequest}
        </span>
        <span className="hub-card-range">
          {shortSha(meta.base)}..{shortSha(meta.head)}
        </span>
        {stack && (
          <span className="hub-stack">
            {stack.stackName ?? "Stack"} {stack.position} of {stack.total}
          </span>
        )}
      </p>
      <h2 className="hub-card-title">
        <a className="hub-card-link" href={routeHref(reviewBase(review.id, false), { page: "brief" })}>
          {meta.title}
        </a>
      </h2>
      <p className="hub-card-judgment">{review.brief.judgment}</p>
      <div className="hub-card-foot">
        <p className="hub-card-facts">
          <span>{countOf(meta.fileCount, "file")}</span>
          <span>
            <span className="lt-num-add">+{formatNumber(meta.additions)}</span> <span className="lt-num-del">−{formatNumber(meta.deletions)}</span>
          </span>
          {calls > 0 && <span>{countOf(calls, "judgment call")}</span>}
        </p>
        <span className="hub-card-open" aria-hidden="true">
          Open review <ArrowRight />
        </span>
      </div>
    </article>
  )
}

/** The hub: every review packet this build holds, one card each. */
export function ReviewHub({ reviews, missing }: { reviews: LoadedReview[]; missing?: string }) {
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
            No review named "{missing}".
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
