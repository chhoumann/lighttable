import { ReviewHub } from "../kit/ReviewHub"
import { ReviewShell } from "../kit/ReviewShell"
import { parseLocation, reviewBase, useHash } from "../kit/router"
import { REVIEWS, STANDALONE } from "./registry"

/** The hub at #/ and each review under #/r/<id>, or in a standalone build its one review at #/. */
export function App() {
  const location = parseLocation(useHash(), STANDALONE?.id ?? null)
  const review = location.view === "review" ? REVIEWS.find((item) => item.id === location.reviewId) : undefined
  if (location.view === "hub" || !review) return <ReviewHub reviews={REVIEWS} missing={location.view === "review" ? location.reviewId : undefined} />
  return (
    <ReviewShell
      key={review.id}
      review={review}
      route={location.route}
      base={reviewBase(review.id, STANDALONE !== null)}
      reviews={STANDALONE ? null : REVIEWS}
    />
  )
}
