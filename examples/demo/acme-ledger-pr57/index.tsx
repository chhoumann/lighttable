import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import core from "./data/review-core.json"

/*
  Pure backend structural refactor: no database schema changes, no UI screens,
  no UI flows, and no new backend request paths, so those tabs and pages drop
  out cleanly while the file-tree rename diff carries the review.
*/
export const review = defineReview({
  ...fromDataPack({ core, architecture, implications, specimens }),
})
