// The first import puts fonts, tokens and base styles ahead of every kit style when dist/styles.css is built; the second loads that file.
import "../styles/global.css"
import "@chhoumann/lighttable/styles.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import { qaManifest } from "./qa"
import { REVIEWS, STANDALONE } from "./registry"

const root = document.getElementById("root")
if (!root) throw new Error("index.html needs a #root element.")

Object.assign(window, { lighttable: qaManifest(REVIEWS, STANDALONE?.id ?? null) })

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
