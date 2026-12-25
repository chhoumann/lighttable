import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/*
  Builds the public website into website/dist/:
    1. Copies website/src/: the landing and 404 pages, CSS, JS, favicon, OG image and demo screenshots.
    2. Copies lighttable's bundled Inter and JetBrains Mono variable fonts
       and their licenses into website/dist/fonts/.
    3. Builds examples/demo into /demo/ with dist/cli.js, which npm run
       build:website has just rebuilt, and sends the old /review/ and /map/
       addresses there.
    4. Names the landing page's CSS, JS and fonts by their content, and writes
       _headers, which lets browsers keep every such file a page names.
*/

const WEBSITE_DIR = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(WEBSITE_DIR, "..")
const SRC_DIR = path.join(WEBSITE_DIR, "src")
const OUT_DIR = path.join(WEBSITE_DIR, "dist")
const FONTS_SRC = path.join(ROOT, "dist", "app", "fonts")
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
  for (const page of ["index.html", "404.html", "demo/index.html"]) {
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

const built = spawnSync(process.execPath, [CLI, "build", "--dir", path.join(ROOT, "examples", "demo"), "--out", path.join(OUT_DIR, "demo")], { cwd: ROOT, stdio: "inherit" })
if (built.status !== 0) process.exit(built.status ?? 1)

// Keep the previous version's /review/ and /map/ addresses pointing at /demo/. A /* rule does not match the bare path.
writeFileSync(path.join(OUT_DIR, "_redirects"), ["/review", "/review/*", "/map", "/map/*"].map((from) => `${from} /demo/ 302\n`).join(""))
writeFileSync(path.join(OUT_DIR, "_headers"), headerRules())

console.log(`Built website into ${path.relative(ROOT, OUT_DIR)}/ (with /demo/)`)
