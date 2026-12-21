// As in main.tsx: fonts, tokens and base styles first, then dist/styles.css, which holds every kit style.
import "../styles/global.css"
import "@chhoumann/lighttable/styles.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { map } from "virtual:lighttable/map"
import { RepoMap } from "../kit/map/RepoMap"
import { parseRepoMap } from "../schema/map"

/*
  The page `lighttable map` serves and builds. Its one input is the map's
  data, which loads through the same parser `--json` consumers rely on.
*/

const root = document.getElementById("root")
if (!root) throw new Error("map.html needs a #root element.")
const issues: string[] = []
const data = parseRepoMap(map, (issue) => issues.push(issue))
if (!data) throw new Error(`The map's data does not parse:\n${issues.join("\n")}`)

createRoot(root).render(
  <StrictMode>
    <RepoMap data={data} />
  </StrictMode>,
)
