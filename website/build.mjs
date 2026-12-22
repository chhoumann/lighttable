import { spawnSync } from "node:child_process"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

/*
  Builds the public website into website/dist/:
    1. Builds the package dist/ (cli.js + bundled woff2 fonts) from the current
       source, so the demo never runs on a stale cli.js.
    2. Copies website/src/: the landing and 404 pages, CSS, JS, favicon, OG image and demo screenshots.
    3. Copies lighttable's bundled Inter and JetBrains Mono variable fonts
       and their licenses into website/dist/fonts/.
    4. Builds, with that dist/cli.js so each is in sync with the package:
       /review/  the review of lighttable's own change #31 (website/packets/)
       /map/     lighttable's map of this repository at HEAD
       /demo/    the bundled examples/demo/ hub
*/

const WEBSITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(WEBSITE_DIR, "..")
const SRC_DIR = path.join(WEBSITE_DIR, "src")
const OUT_DIR = path.join(WEBSITE_DIR, "dist")
const FONTS_SRC = path.join(ROOT, "dist", "fonts")
const FONTS_OUT = path.join(OUT_DIR, "fonts")
const CLI = path.join(ROOT, "dist", "cli.js")

const FONT_FILES = [
  "inter-latin-opsz-normal.woff2",
  "inter-latin-ext-opsz-normal.woff2",
  "inter-LICENSE.txt",
  "jetbrains-mono-latin-wght-normal.woff2",
  "jetbrains-mono-latin-ext-wght-normal.woff2",
  "jetbrains-mono-LICENSE.txt",
]

function runNode(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, stdio: "inherit" })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

runNode(path.join(ROOT, "scripts", "build.ts"))

const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))

rmSync(OUT_DIR, { recursive: true, force: true })
mkdirSync(OUT_DIR, { recursive: true })
mkdirSync(FONTS_OUT, { recursive: true })

cpSync(SRC_DIR, OUT_DIR, { recursive: true })

for (const htmlFile of ["index.html", "404.html"]) {
  const filePath = path.join(OUT_DIR, htmlFile)
  if (!existsSync(filePath)) continue
  const html = readFileSync(filePath, "utf8").replaceAll("__LIGHTTABLE_VERSION__", pkg.version)
  writeFileSync(filePath, html)
}

for (const fontFile of FONT_FILES) {
  copyFileSync(path.join(FONTS_SRC, fontFile), path.join(FONTS_OUT, fontFile))
}

// The landing page shows the review's own before and after.
mkdirSync(path.join(OUT_DIR, "evidence"))
for (const side of ["before", "after"]) for (const file of [`own-map-close-${side}@2x.png`, `own-map-close-${side}@2x.dark.png`]) copyFileSync(path.join(WEBSITE_DIR, "packets", "lighttable-31", "screens", file), path.join(OUT_DIR, "evidence", file))

runNode(CLI, ["build", "--dir", path.join(WEBSITE_DIR, "packets"), "--review", "lighttable-31", "--out", path.join(OUT_DIR, "review")])

// The map names the repository, branch and state it was read in, so the site maps a detached clone of HEAD: the published commit, never a branch or a dirty worktree.
const clones = mkdtempSync(path.join(tmpdir(), "lighttable-site-"))
try {
  const clone = path.join(clones, "lighttable")
  for (const args of [["clone", "--quiet", ROOT, clone], ["-C", clone, "checkout", "--quiet", "--detach"]]) {
    const result = spawnSync("git", args, { stdio: "inherit" })
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  runNode(CLI, ["map", clone, "--enrich", path.join(clone, "examples", "map", "lighttable-enrich.json"), "--out", path.join(OUT_DIR, "map")])
} finally {
  rmSync(clones, { recursive: true, force: true })
}

runNode(CLI, ["build", "--dir", path.join(ROOT, "examples", "demo"), "--out", path.join(OUT_DIR, "demo")])

console.log(`Built website into ${path.relative(ROOT, OUT_DIR)}/ (with /review/, /map/ and /demo/)`)
