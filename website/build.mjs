import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

/*
  Builds the public website into website/dist/:
    1. Copies website/src/: the landing and 404 pages, CSS, JS, favicon, OG image and demo screenshots.
    2. Copies lighttable's bundled Inter and JetBrains Mono variable fonts
       and their licenses into website/dist/fonts/.
    3. Builds, with dist/cli.js, which npm run build:website has just rebuilt:
       /review/  the review of lighttable's own change #31 (website/packets/)
       /map/     lighttable's map of this repository at HEAD
       /demo/    the bundled examples/demo/ hub
    4. Names the landing page's CSS, JS and fonts by their content, and writes
       _headers, which lets browsers keep every such file a page names.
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

/** Renames a file in website/dist/ to carry a hash of its content, and points the files in `from` at the new name. */
function fingerprint(file, from) {
  const { dir, name, ext } = path.parse(file)
  const hash = createHash("sha256").update(readFileSync(path.join(OUT_DIR, file))).digest("hex").slice(0, 8)
  const hashed = path.posix.join(dir, `${name}-${hash}${ext}`)
  renameSync(path.join(OUT_DIR, file), path.join(OUT_DIR, hashed))
  for (const page of from) {
    const filePath = path.join(OUT_DIR, page)
    writeFileSync(filePath, readFileSync(filePath, "utf8").replaceAll(`/${file}`, `/${hashed}`))
  }
}

/**
 * Cloudflare's header rules. Each hashed file a page names gets a rule of its own, not one for its folder: Cloudflare
 * also applies a rule to a 404, so under a folder rule a request that meets the previous version mid-deploy would leave
 * the browser with a missing file for a year. HTML and every other file keep Cloudflare's default, max-age=0 with
 * revalidation, so a deploy shows on the next load.
 */
function headerRules() {
  const files = new Set()
  for (const page of ["index.html", "404.html", "review/index.html", "map/index.html", "demo/index.html"]) {
    const html = readFileSync(path.join(OUT_DIR, page), "utf8")
    for (const [, url] of html.matchAll(/(?:href|src)="(\.?\/[^"]+-[\w-]{8}\.(?:js|css|woff2))"/g)) files.add(path.posix.join("/", url.startsWith("/") ? "" : path.posix.dirname(page), url))
  }
  // Cloudflare ignores the rules past its limit.
  if (files.size === 0 || files.size > 100) throw new Error(`_headers holds 1 to 100 rules, and the pages name ${files.size} hashed files.`)
  return [...files].sort().map((file) => `${file}\n  Cache-Control: public, max-age=31536000, immutable\n`).join("\n")
}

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

// The stylesheet goes last, since its own content names the fonts.
const PAGES = ["index.html", "404.html"]
for (const font of FONT_FILES.filter((file) => file.endsWith(".woff2"))) fingerprint(`fonts/${font}`, [...PAGES, "styles.css"])
for (const file of ["main.js", "styles.css"]) fingerprint(file, PAGES)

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

writeFileSync(path.join(OUT_DIR, "_headers"), headerRules())

console.log(`Built website into ${path.relative(ROOT, OUT_DIR)}/ (with /review/, /map/ and /demo/)`)
