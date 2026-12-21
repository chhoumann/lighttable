/*
  Builds the package into dist/:

    dist/index.js, dist/chunks/   the public API (src/index.ts)
    dist/app/main.js, index.html  the app shell the CLI serves as Vite's root
    dist/app/map.js, map.html     the whole-repo map lighttable map serves
    dist/app/dev-annotations.js   the Agentation toolbar only lighttable dev adds
    dist/styles.css, dist/fonts/  every style the kit needs, fonts included
    dist/types/                   declarations for the public API
    dist/cli.js                   the lighttable command, including the browser QA probes

  index.js and app/main.js share their chunks, so a packet importing
  "@chhoumann/lighttable" and the shell rendering it run one copy of the review context.
  Dependencies stay bare imports; the CLI resolves them from this package.
*/
import react from "@vitejs/plugin-react"
import { spawnSync } from "node:child_process"
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { builtinModules, createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build, type Plugin } from "vite"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { dependencies: Record<string, string> }
const dependencies = Object.keys(pkg.dependencies)
const isDependency = (id: string) => dependencies.some((name) => id === name || id.startsWith(`${name}/`))
const dist = path.join(ROOT, "dist")

/** Emits src/app/index.html and map.html next to app/main.js and app/map.js; they are the pages Vite serves and builds from. */
function appHtml(): Plugin {
  return {
    name: "lighttable:app-html",
    generateBundle() {
      for (const page of ["index.html", "map.html"]) this.emitFile({ type: "asset", fileName: `app/${page}`, source: readFileSync(path.join(ROOT, "src/app", page), "utf8") })
    },
  }
}

rmSync(dist, { recursive: true, force: true })

await build({
  configFile: false,
  root: ROOT,
  // Relative, so dist/styles.css points at ./fonts/ wherever the package sits.
  base: "./",
  logLevel: "warn",
  plugins: [react(), appHtml()],
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: "es2023",
    minify: false,
    cssCodeSplit: false,
    copyPublicDir: false,
    rolldownOptions: {
      input: { projections: path.join(ROOT, "src/projections.ts"), feedback: path.join(ROOT, "src/feedback.ts"), index: path.join(ROOT, "src/index.ts"), "app/main": path.join(ROOT, "src/app/main.tsx"), "app/map": path.join(ROOT, "src/app/map.tsx"), "app/dev-annotations": path.join(ROOT, "src/app/dev-annotations.tsx") },
      preserveEntrySignatures: "strict",
      external: (id) => id === "virtual:lighttable/packets" || id === "virtual:lighttable/map" || id === "@chhoumann/lighttable/styles.css" || isDependency(id),
      output: {
        format: "es",
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/kit-[hash].js",
        assetFileNames: (asset) => (asset.names.some((name) => name.endsWith(".css")) ? "styles.css" : "fonts/[name][extname]"),
      },
    },
  },
})

// Build the probes in the browser environment. Embed the script in the CLI so
// a packed install and a checkout inject exactly the same code.
const probes = await build({
  configFile: false,
  root: ROOT,
  logLevel: "warn",
  build: {
    write: false,
    target: "es2023",
    rolldownOptions: {
      input: path.join(ROOT, "src/cli/qa-page.ts"),
      output: { format: "iife" },
    },
  },
})
if (!("output" in probes)) throw new Error("Expected one QA page bundle")

await build({
  configFile: false,
  root: ROOT,
  logLevel: "warn",
  define: { __QA_PAGE__: JSON.stringify(probes.output[0].code) },
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: "node22",
    minify: false,
    ssr: path.join(ROOT, "src/cli/main.ts"),
    rolldownOptions: {
      external: (id) => id.startsWith("node:") || builtinModules.includes(id) || isDependency(id),
      output: { format: "es", entryFileNames: "cli.js", banner: "#!/usr/bin/env node" },
    },
  },
})
chmodSync(path.join(dist, "cli.js"), 0o755)

const tscBin = path.join(path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc")
const tsc = spawnSync(process.execPath, [tscBin, "-p", path.join(ROOT, "tsconfig.build.json")], { stdio: "inherit" })
if (tsc.status !== 0) process.exit(tsc.status ?? 1)

// The fonts ship inside dist/fonts, so their licenses ship beside them.
mkdirSync(path.join(dist, "fonts"), { recursive: true })
for (const font of ["inter", "jetbrains-mono"]) {
  copyFileSync(path.join(ROOT, "node_modules/@fontsource-variable", font, "LICENSE"), path.join(dist, "fonts", `${font}-LICENSE.txt`))
}
console.log("Built dist/")
