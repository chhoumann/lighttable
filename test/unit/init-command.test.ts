import assert from "node:assert/strict"
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { CLI, ROOT, run, tempDir } from "../helpers.ts"

function checkInit(cwd: string, executable: string, expected: string, binDir = cwd) {
  const env = { ...process.env, LIGHTTABLE_CLI: "", PATH: binDir + path.delimiter + process.env.PATH }
  const init = run(executable, ["init", "example", "--dir", "reviews"], { cwd, env })
  assert.equal(init.code, 0, init.output)
  const readme = readFileSync(path.join(cwd, "reviews/example/README.md"), "utf8")
  const commands = readme.split("\n").filter((line) => line.includes(" --dir "))
  assert.deepEqual([init.stdout.trim().split("\n").at(-1), ...commands], [
    `Next: ${expected} dev --dir reviews --review example`,
    `${expected} prove example --dir reviews --target-repo <path to a clone> --id tests-head --sha head -- npm test`,
    `${expected} verify --dir reviews --review example --target-repo <path to a clone>`,
    `${expected} qa --dir reviews --review example`,
  ], "init must keep stdout and README commands on the invoking CLI")
  assert.ok(readme.includes(`\`${expected} trace\``), "the README trace hint must use the invoking CLI")
  assert.ok(init.stdout.includes(`rerun ${expected} init with`), "the rerun hint must use the invoking CLI")
}

test("init keeps a symlink to a Node launcher that imports the CLI", () => {
  const cwd = tempDir("launcher")
  const launcher = path.join(cwd, "launcher")
  writeFileSync(launcher, `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(CLI))})\n`, { mode: 0o755 })
  symlinkSync(launcher, path.join(cwd, "review-tool"))
  checkInit(cwd, "review-tool", "review-tool")
})

test("init keeps the full symlink path when a different executable wins on PATH", () => {
  const cwd = tempDir("shadow")
  const bin = path.join(cwd, "private bin")
  mkdirSync(bin)
  const link = path.join(bin, "review-tool")
  symlinkSync(CLI, link)
  symlinkSync(process.execPath, path.join(cwd, "review-tool"))
  checkInit(cwd, link, `'${link}'`)
})

test("init through a shell that execs node keeps the direct CLI path", () => {
  const cwd = tempDir("direct")
  const wrapper = path.join(cwd, "wrapper")
  const dist = path.join(cwd, "my tool", "dist")
  mkdirSync(dist, { recursive: true })
  symlinkSync(CLI, path.join(dist, "cli.js"))
  writeFileSync(wrapper, '#!/bin/sh\nexec node "my tool/dist/cli.js" "$@"\n', { mode: 0o755 })
  checkInit(cwd, wrapper, `node '${dist}/cli.js'`)
})

test("init honors a shell wrapper's explicit executable name", () => {
  const cwd = tempDir("wrapper")
  const wrapper = path.join(cwd, "review-tool")
  symlinkSync(CLI, path.join(cwd, "cli.js"))
  writeFileSync(wrapper, '#!/bin/sh\nLIGHTTABLE_CLI=review-tool exec node cli.js "$@"\n', { mode: 0o755 })
  checkInit(cwd, wrapper, "review-tool")
})

function linkPackage(root: string) {
  const modules = path.join(root, "node_modules")
  mkdirSync(path.join(modules, "@chhoumann"), { recursive: true })
  symlinkSync(ROOT, path.join(modules, "@chhoumann/lighttable"))
  mkdirSync(path.join(modules, ".bin"))
  const bin = path.join(modules, ".bin/lighttable")
  symlinkSync("../@chhoumann/lighttable/dist/cli.js", bin)
  return bin
}

test("init does not send the user to a nearer unrelated local bin", () => {
  const root = tempDir("shadow-local")
  const cwd = path.join(root, "nested")
  const binDir = path.join(cwd, "node_modules/.bin")
  mkdirSync(binDir, { recursive: true })
  symlinkSync(process.execPath, path.join(binDir, "lighttable"))
  const bin = linkPackage(root)
  checkInit(cwd, bin, bin, binDir)
})

test("init uses bare npx only for the matching local scoped install", () => {
  const root = tempDir("local")
  const cwd = path.join(root, "nested")
  mkdirSync(cwd)
  checkInit(cwd, linkPackage(root), "npx lighttable")
})

test("init keeps a private lighttable on PATH without a local install", () => {
  const cwd = tempDir("private")
  symlinkSync(CLI, path.join(cwd, "lighttable"))
  checkInit(cwd, "lighttable", "lighttable")
})

test("init from the npx cache names the scoped package", () => {
  const cwd = tempDir("npx")
  checkInit(cwd, linkPackage(path.join(cwd, "_npx", "abc")), "npx @chhoumann/lighttable")
})
