/*
  Builds the package into dist/:

    dist/cli.js            the lighttable command
    dist/app/app.js, .css  the reader app every page carries, React included
    dist/app/check.js      the same components for Node, which render each document once before it ships
    dist/app/dev.js        what only `lighttable dev` adds: live reload and the Agentation toolbar
    dist/app/fonts/        Inter and JetBrains Mono, with their licenses

  Everything but Vite is bundled, so an install brings one dependency, and a
  document that imports nothing never loads it.
*/
import { chmodSync, copyFileSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { builtinModules } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build, type InlineConfig, type Plugin } from "vite"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const source = (file: string) => path.join(ROOT, "src", file)
const out = path.join(ROOT, "dist")
const app = path.join(out, "app")

/** Empty directives from type comments and React's "use client" have no effect in these standalone bundles. */
const onwarn: NonNullable<NonNullable<InlineConfig["build"]>["rolldownOptions"]>["onwarn"] = (warning, warn) => {
  if (warning.code === "MODULE_LEVEL_DIRECTIVE" && /directive "(?:use client)?"/.test(warning.message)) return
  warn(warning)
}

/** Every package a bundle took code from, for the license file that ships beside it. */
const packages = new Set<string>()
const collect: Plugin = {
  name: "lighttable:licenses",
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      for (const id of file.type === "chunk" ? Object.keys(file.modules) : []) {
        const at = id.lastIndexOf("/node_modules/")
        if (at === -1) continue
        const [scope, name] = id.slice(at + "/node_modules/".length).split("/")
        packages.add(`${id.slice(0, at)}/node_modules/${scope!.startsWith("@") ? `${scope}/${name}` : scope}`)
      }
    }
  },
}

const shared = { configFile: false, root: ROOT, base: "./", publicDir: false, logLevel: "warn", plugins: [collect], define: { "process.env.NODE_ENV": '"production"' } } satisfies InlineConfig
const script = (input: string, name: string): InlineConfig => ({
  ...shared,
  build: {
    outDir: app, emptyOutDir: false, target: "es2023", cssCodeSplit: false, chunkSizeWarningLimit: Infinity,
    rolldownOptions: { onwarn, input: source(input), output: { format: "iife", entryFileNames: name, assetFileNames: (asset) => (asset.names.some((item) => item.endsWith(".css")) ? "app.css" : "fonts/[name][extname]") } },
  },
})
const node = (input: string, dir: string, name: string, banner?: string): InlineConfig => ({
  ...shared,
  ssr: { noExternal: true, external: ["vite"] },
  build: { outDir: dir, emptyOutDir: false, target: "node22", minify: true, ssr: source(input), rolldownOptions: { onwarn, external: (id) => id === "vite" || id.startsWith("node:") || builtinModules.includes(id), output: { format: "es", codeSplitting: false, keepNames: true, entryFileNames: name, banner } } },
})

rmSync(out, { recursive: true, force: true })
await Promise.all([build(script("ui/main.tsx", "app.js")), build(script("ui/dev.tsx", "dev.js")), build(node("ui/check.tsx", app, "check.js")), build(node("cli.ts", out, "cli.js", "#!/usr/bin/env node"))])
chmodSync(path.join(out, "cli.js"), 0o755)
copyFileSync(source("ui/index.html"), path.join(app, "index.html"))

for (const font of ["inter", "jetbrains-mono"]) copyFileSync(path.join(ROOT, "node_modules/@fontsource-variable", font, "LICENSE"), path.join(app, "fonts", `${font}-LICENSE.txt`))
const notices = [...new Set([...packages].filter((dir) => existsSync(dir)).map((dir) => realpathSync(dir)))].map((dir) => {
  const { name, version, license } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<string, string>
  const file = readdirSync(dir).find((item) => /^licen[sc]e/i.test(item))
  return `${name} ${version} (${license})\n\n${file ? readFileSync(path.join(dir, file), "utf8").trim() : "No license file in the package."}\n`
})
writeFileSync(path.join(out, "THIRD-PARTY-LICENSES.txt"), notices.sort().join(`\n${"-".repeat(72)}\n\n`))
console.log(`Built dist/ with ${notices.length} bundled packages`)
