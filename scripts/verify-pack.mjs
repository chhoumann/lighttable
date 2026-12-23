import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const expected = JSON.parse(readFileSync("package.json", "utf8"))
const dir = mkdtempSync(join(tmpdir(), "lighttable-pack-"))
try {
  // prepack rebuilds dist. Read the resulting archive independently of npm's file list.
  execFileSync("npm", ["pack", "--pack-destination", dir], { stdio: ["ignore", "inherit", "inherit"] })
  const archive = join(dir, `chhoumann-lighttable-${expected.version}.tgz`)
  const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trimEnd().split("\n")
  for (const file of files) {
    assert.match(file, /^package\/(?:dist\/.+|skills\/lighttable\/SKILL\.md|README\.md|LICENSE|package\.json)$/, `Forbidden path: ${file}`)
    assert.doesNotMatch(file, /(?:^|\/)(?:website|examples|test|docs|\.github|scripts|\.\.)\/|\/(?:knip\.json|release-please-config\.json|\.release-please-manifest\.json|CHANGELOG\.md)$|\.map$/, `Forbidden path: ${file}`)
  }
  assert.equal(new Set(files).size, files.length, "Duplicate tar entries")
  const size = statSync(archive).size
  // Reject growth equivalent to a second copy of the measured 0.4.0 package.
  const baseline = { files: 55, bytes: 501_424 }
  assert.ok(files.length < 2 * baseline.files && size < 2 * baseline.bytes, `Review pack growth: ${files.length} files, ${size} bytes`)
  execFileSync("tar", ["-xzf", archive, "-C", dir])
  const root = join(dir, "package")
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  assert.equal(pkg.name, "@chhoumann/lighttable")
  assert.equal(pkg.version, expected.version)
  assert.deepEqual(pkg.bin, { lighttable: "dist/cli.js" })
  assert.equal(pkg.types, "./dist/types/index.d.ts")
  assert.deepEqual(pkg.exports, {
    ".": { types: pkg.types, import: "./dist/index.js" },
    "./projections": { types: "./dist/types/projections.d.ts", import: "./dist/projections.js" },
    "./feedback": { types: "./dist/types/feedback.d.ts", import: "./dist/feedback.js" },
    "./types": { types: "./dist/types/types.d.ts" },
    "./styles.css": "./dist/styles.css",
    "./skill": "./skills/lighttable/SKILL.md",
    "./package.json": "./package.json",
  })
  for (const file of [pkg.bin.lighttable, pkg.types, pkg.exports["."].import, pkg.exports["./styles.css"], pkg.exports["./skill"], "dist/app/index.html", "dist/app/main.js", "dist/app/map.html", "dist/app/map.js", "dist/app/dev-annotations.js", "dist/fonts/inter-LICENSE.txt", "LICENSE", "README.md"]) {
    const stat = statSync(join(root, file))
    assert.ok(stat.isFile() && stat.size > 0, `Missing or empty entry: ${file}`)
  }
  // Package self-references in the extracted archive have no installed UI dependencies.
  execFileSync(process.execPath, ["--input-type=module", "-e", 'import { fieldDiff } from "@chhoumann/lighttable/projections"; fieldDiff({}, {})'], { cwd: root })
  execFileSync(process.execPath, ["--input-type=module", "-e", 'import { toStashFeedbackBatch } from "@chhoumann/lighttable/feedback"; toStashFeedbackBatch({ bundleId: "b", items: [] }, "r")'], { cwd: root })
  writeFileSync(join(root, "consumer.ts"), `
    import type { AuthoredReview, DecisionItem } from "@chhoumann/lighttable/types"
    import { fieldDiff } from "@chhoumann/lighttable/projections"
    import { toStashFeedbackBatch, type FeedbackBundle } from "@chhoumann/lighttable/feedback"
    export const diff = (review: AuthoredReview, decision: DecisionItem) => fieldDiff(review.decisions?.[0], decision)
    export const batch = (bundle: FeedbackBundle) => toStashFeedbackBatch(bundle, "rev").body.items
  `)
  writeFileSync(join(root, "tsconfig.json"), JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, module: "NodeNext", lib: ["ES2023"], types: [] },
    files: ["consumer.ts"],
  }))
  execFileSync("tsc", ["-p", root], { stdio: "inherit" })
  const bin = join(root, pkg.bin.lighttable)
  assert.ok(statSync(bin).mode & 0o111, "CLI is not executable")
  assert.ok(readFileSync(bin, "utf8").startsWith("#!/usr/bin/env node\n"), "Missing Node shebang")
  const summary = `${pkg.name}@${pkg.version} • ${files.length} files • ${size} bytes compressed`
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## npm package\n\n${summary}\n`)
  if (process.argv[2]) copyFileSync(archive, process.argv[2])
} finally {
  rmSync(dir, { recursive: true, force: true })
}
