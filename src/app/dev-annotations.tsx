/*
  Agentation (agentation.com) beside the review, in its own root: click any
  element, write a note, and copy it for an agent. Only `lighttable dev`
  loads this file (the lighttable:agentation plugin in src/cli/app.ts adds
  it to the page it serves); index.html never names it, so `lighttable
  build` never bundles it.
*/
import { Agentation } from "agentation"
import { createRoot } from "react-dom/client"

const host = document.createElement("div")
host.dataset.lighttableAgentation = ""
document.body.append(host)
createRoot(host).render(<Agentation />)
