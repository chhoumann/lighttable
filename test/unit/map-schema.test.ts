import assert from "node:assert/strict"
import { test } from "node:test"
import { buildRepoMap } from "../../src/map/build.ts"
import { parseRepoMap } from "../../src/schema/map.ts"
import { writeRepo } from "../helpers.ts"

/*
  The map's JSON contract: what buildRepoMap emits parses back whole, and
  the parser rejects any field it does not name, at that field's path.
*/

const repo = () =>
  writeRepo({
    "src/a/1.ts": 'import { b } from "../b/1"\nimport type { T } from "../b/1"\nexport const a = b\n',
    "src/b/1.ts": "export const b = 1\nexport type T = 1\n",
  })

const parse = (value: unknown) => {
  const issues: string[] = []
  return { data: parseRepoMap(value, (issue) => issues.push(issue)), issues }
}

test("a built map parses back to the same data", () => {
  const map = buildRepoMap(repo(), 24)
  const { data, issues } = parse(JSON.parse(JSON.stringify(map)))
  assert.deepEqual(issues, [])
  assert.deepEqual(data, map)
})

test("the parser is strict: an unknown field, a wrong kind or a negative count fails at its path", () => {
  const map = JSON.parse(JSON.stringify(buildRepoMap(repo(), 24)))
  map.meta.root = "/somewhere"
  map.fileEdges[0].kind = "require"
  map.files[0].loc = -1
  const { data, issues } = parse(map)
  assert.equal(data, undefined)
  assert.deepEqual(issues, ['meta.root is not a field here; use name, branch, head, date, dirty, adapters, sourceRoot, excludedFiles, unresolvedImports, maxModules', "files[0].loc must be a count", 'fileEdges[0].kind: "require" is not one of static, dynamic, worker, reexport, type'])
})
