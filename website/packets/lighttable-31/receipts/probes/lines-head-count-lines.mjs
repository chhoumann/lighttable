// Counts what the system map draws for lighttable's own nine concepts and the 25 imports between them.
import { readFileSync } from "node:fs"
import { foundationIds, impliedEdges } from "./src/kit/architecture/graph.ts"

const { modules, imports } = JSON.parse(readFileSync("own-imports.json", "utf8"))
const folded = foundationIds(modules, imports)
const onMap = modules.filter((module) => !folded.has(module.id))
const between = imports.filter((edge) => !folded.has(edge.source) && !folded.has(edge.target))
const implied = impliedEdges("after", onMap, between)

console.log(`imports between modules: ${imports.length}`)
console.log(`into the Foundation Bar: ${imports.length - between.length} (${[...folded].join(", ")})`)
console.log(`implied by a longer path: ${implied.size}`)
for (const [id, path] of implied) {
  const edge = imports.find((item) => item.id === id)
  console.log(`  ${edge.source} -> ${edge.target} via ${path.nodes.join(" -> ")}`)
}
console.log(`drawn: ${between.length - implied.size}`)
