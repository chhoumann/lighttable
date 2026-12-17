import { definePacket } from "@chhoumann/lighttable"
import { RollbackLab } from "./visuals/RollbackLab"

/*
  Pure backend structural refactor: no database schema changes and no UI
  screens, so those views drop out.
  The brief's example is the same probe run at base and head, the primer and
  walkthrough teach the one subtle part (how rollback swaps the state), and
  the decisions and structural tags carry the rest.
*/
export const packet = definePacket({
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
  ],
})
