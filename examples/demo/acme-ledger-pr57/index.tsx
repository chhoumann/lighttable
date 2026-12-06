import { defineReview, fromDataPack } from "lighttable"
import architecture from "./data/architecture-diff.json"
import specimens from "./data/data-specimens.json"
import implications from "./data/implications-risk.json"
import core from "./data/review-core.json"

/*
  Pure backend structural refactor: no database schema changes, no UI screens,
  no UI flows, and no new backend request paths, so those tabs and pages drop
  out cleanly while structural diff tags, uncertainty triage, safe-to-skim
  groups, reviewed marks, and inline reviewer feedback carry the review.
*/
export const review = defineReview({
  ...fromDataPack({ core, architecture, implications, specimens }),
  qaStates: [
    {
      id: "safe-to-skim-open",
      route: "",
      steps: [{ click: "[data-safe-to-skim-toggle]" }, { scrollTo: "[data-safe-to-skim]" }],
      expect: "[data-safe-to-skim-list]",
    },
    {
      id: "structural-filter-chips",
      route: "architecture/file-tree",
      steps: [{ click: '[data-struct-filter="behavioral"]' }, { scrollTo: "[data-structural-panel]" }],
      expect: '[data-struct-filter="behavioral"][aria-pressed="true"]',
    },
    {
      id: "reviewed-toggle",
      route: "subsystem/storage-repos",
      steps: [{ click: '[data-reviewed-toggle="storage-repos"]' }],
      expect: '[data-reviewed-toggle="storage-repos"][aria-pressed="true"]',
    },
    {
      id: "inline-note-composer",
      route: "subsystem/storage-repos",
      steps: [
        { click: '[data-hunk-link="h57-uow"]' },
        { click: '[data-evidence-drawer] [data-line-pin="22"]' },
      ],
      expect: "[data-note-composer]",
    },
    {
      id: "feedback-drawer-export",
      route: "subsystem/storage-repos",
      steps: [
        { click: '[data-hunk-link="h57-uow"]' },
        { click: '[data-evidence-drawer] [data-line-pin="22"]' },
        { fill: "[data-note-input]", value: "Confirm nested ctx.transaction() calls cannot overwrite outer savedSeq." },
        { click: "[data-note-save]" },
        { click: '[aria-label="Close evidence"]' },
        { click: "[data-feedback-button]" },
      ],
      expect: "[data-feedback-drawer] [data-feedback-copy]",
    },
  ],
})
