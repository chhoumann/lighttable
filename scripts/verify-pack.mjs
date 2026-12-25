/* Packs the package as npm would publish it, checks what is inside, and runs the packed command with nothing installed beside it. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const dir = mkdtempSync(join(tmpdir(), "lighttable-pack-"))
try {
  // prepack rebuilds dist. Read the resulting archive independently of npm's file list.
  execFileSync("npm", ["pack", "--pack-destination", dir], { stdio: ["ignore", "inherit", "inherit"] })
  const expected = JSON.parse(readFileSync("package.json", "utf8"))
  const archive = join(dir, `chhoumann-lighttable-${expected.version}.tgz`)
  const files = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trimEnd().split("\n").map((file) => file.replace(/^package\//, ""))
  const allowed = /^(?:dist\/(?:cli\.js|THIRD-PARTY-LICENSES\.txt|app\/(?:app\.(?:js|css)|check\.js|dev\.js|index\.html|fonts\/[\w-]+\.(?:woff2|txt)))|skills\/lighttable\/SKILL\.md|README\.md|LICENSE|package\.json)$/
  assert.deepEqual(files.filter((file) => !allowed.test(file)), [], "Files the package should not hold")
  const size = statSync(archive).size
  assert.ok(size < 1_100_000, `The archive grew to ${size} bytes`)

  execFileSync("tar", ["-xzf", archive, "-C", dir])
  const root = join(dir, "package")
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  assert.equal(pkg.version, expected.version)
  assert.deepEqual(pkg.bin, { lighttable: "dist/cli.js" })
  assert.deepEqual(Object.keys(pkg.dependencies), ["vite"])
  const cli = join(root, "dist/cli.js")
  assert.ok(statSync(cli).mode & 0o111, "The command is not executable")

  // Vite is not installed here, and only a document with imports of its own needs it.
  const lighttable = (...args) => execFileSync(cli, args, { cwd: dir, encoding: "utf8" })
  assert.equal(lighttable("--version").trim(), expected.version)
  lighttable("init", "doc")
  lighttable("capture", "--dir", "doc", "--id", "hi", "--", process.execPath, "-e", "console.log(JSON.stringify({ n: 41 }))")
  writeFileSync(join(dir, "doc/index.mdx"), '# Packed\n\n<Cite ref="lt:hi#/n" />\n\n<Html>\n<b>{raw}</b>\n</Html>\n')
  assert.match(lighttable("build", "--dir", "doc"), /lt:hi#\/n = 41[\s\S]*Built "Packed": 1 capture, 1 reference/)
  const built = readdirSync(join(dir, "doc/dist"))
  for (const name of [/^index\.html$/, /^app-.{8}\.js$/, /^app-.{8}\.css$/, /^document-.{8}\.js$/, /^fonts$/]) assert.ok(built.some((file) => name.test(file)), `The built page lacks ${name}`)
  assert.ok(!built.some((file) => /agentation/i.test(file.endsWith(".js") ? readFileSync(join(dir, "doc/dist", file), "utf8") : "")), "A static page holds the dev toolbar")
  assert.ok(existsSync(join(dir, "doc/dist/fonts/inter-LICENSE.txt")))

  const summary = `${pkg.name}@${pkg.version} • ${files.length} files • ${size} bytes compressed`
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## npm package\n\n${summary}\n`)
  if (process.argv[2]) copyFileSync(archive, process.argv[2])
} finally {
  rmSync(dir, { recursive: true, force: true })
}
