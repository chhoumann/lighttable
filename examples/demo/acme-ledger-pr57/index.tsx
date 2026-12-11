import { defineReview, fromDataPack } from "@chhoumann/lighttable"
import architecture from "./data/architecture-diff.json"
import fileTree from "./data/file-tree.json"
import receipts from "./data/receipts.json"
import core from "./data/review-core.json"
import structural from "./data/structural.json"
import walkthrough from "./data/walkthrough.json"
import { RollbackLab } from "./visuals/RollbackLab"

/*
  Pure backend structural refactor: no database schema changes, no UI
  screens, no UI flows and no new request paths, so those views drop out.
  The brief's example is the same probe run at base and head, the
  walkthrough teaches the one subtle part (how rollback swaps the state),
  and the structural tags, reviewed marks and inline feedback carry the rest.
*/
export const review = defineReview({
  ...fromDataPack({ core, receipts, architecture, fileTree, walkthrough, structural }),
  visuals: [{ id: "rollback-lab", component: RollbackLab }],
  qaStates: [
    {
      id: "rollback-kept-object",
      route: "",
      steps: [{ click: '[data-pr57-reader="kept"]' }, { scrollTo: '[data-visual="rollback-lab"]' }, { click: '[data-visual="rollback-lab"] .st-track li:last-child button' }],
      expect: '[data-pr57-result="kept"][data-tone="bad"]',
    },
    {
      id: "map-changed-only",
      route: "architecture",
      steps: [{ click: '[data-scope-option="changed"]' }],
      expect: '[data-architecture-map][data-scope="changed"]:not(:has(.am-node[data-status="unchanged"]))',
    },
    {
      id: "structural-filter-chips",
      route: "architecture/file-tree",
      steps: [{ click: '[data-struct-filter="behavioral"]' }, { scrollTo: "[data-structural-panel]" }],
      expect: '[data-struct-filter="behavioral"][aria-pressed="true"]',
    },
    {
      id: "reviewed-toggle",
      route: "",
      steps: [{ click: '[data-reviewed-toggle="status-codes-in-core"]' }],
      expect: '[data-reviewed-toggle="status-codes-in-core"][aria-pressed="true"]',
    },
    {
      id: "inline-note-composer",
      route: "finding/rollback-holds",
      steps: [{ click: '[data-see="hunk:h57-uow"]' }, { click: '[data-evidence-drawer] [data-line-pin="22"]' }],
      expect: "[data-note-composer]",
    },
    {
      id: "feedback-drawer-export",
      route: "finding/rollback-holds",
      steps: [
        { click: '[data-see="hunk:h57-uow"]' },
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
