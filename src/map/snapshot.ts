import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { ResolverFactory } from "oxc-resolver"
import { git } from "../git.ts"
import { findTsconfig } from "./adapters/typescript.ts"
import { extract, gitFiles } from "./extract.ts"

const active = new Set<string>()
let pending = 0

function interrupt(signal: NodeJS.Signals) {
  for (const dir of active) rmSync(dir, { recursive: true, force: true })
  process.exit(signal === "SIGINT" ? 130 : 143)
}

function protect() {
  if (pending++ === 0) {
    process.on("SIGINT", interrupt)
    process.on("SIGTERM", interrupt)
  }
}

/** Reuse only ignored config ancestors that oxc read locally. Tracked config always belongs to the revision. */
function generatedConfigs(root: string, tree: string, files: string[]) {
  const resolver = new ResolverFactory({ tsconfig: "auto" })
  for (const file of files) {
    if (!/^(?:.*\/)?(?:ts|js)config\.json$/.test(file)) continue
    const config = findTsconfig(resolver, path.join(root, file))
    configs: for (const source of config?.tsconfigFilePaths.slice(1) ?? []) {
      const relative = path.relative(root, source)
      const target = path.join(tree, relative)
      if (relative.startsWith("..") || existsSync(target) || !git(root, ["check-ignore", "--", relative])) continue
      // Never create a directory through a symlink in the checked-out tree.
      let dir = tree
      for (const part of relative.split(path.sep).slice(0, -1)) {
        dir = path.join(dir, part)
        const entry = lstatSync(dir, { throwIfNoEntry: false })
        if (!entry) mkdirSync(dir)
        else if (!entry.isDirectory()) continue configs
      }
      copyFileSync(source, target, constants.COPYFILE_EXCL)
    }
  }
}

/** A temporary index reads any locally present tree, including a shallow fetch without a branch. */
export function checkout(dir: string, commit: string, diff: boolean) {
  const root = git(dir, ["rev-parse", "--show-toplevel"])!.trim()
  protect()
  let temp: string | undefined
  try {
    temp = mkdtempSync(path.join(realpathSync(tmpdir()), "lighttable-map-"))
    active.add(temp)
    const tree = path.join(temp, "tree")
    const env = { ...process.env, GIT_INDEX_FILE: path.join(temp, "index") }
    const read = (...args: string[]) => {
      const result = git(root, ["-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", "-c", "core.sparseCheckout=false", ...args], env)
      if (result === null) throw new Error(`Could not check out ${commit} for the dependency map.`)
      return result
    }
    const filters = git(root, ["config", "--name-only", "--get-regexp", "^filter\\..*\\.(required|smudge|process)$"])
    const disable = (filters ?? "").split("\n").filter(Boolean).flatMap((key) => ["-c", key + (key.endsWith(".required") ? "=false" : "=")])
    read("read-tree", commit)
    read(...disable, "checkout-index", "--all", "--prefix=" + tree + "/")
    const files = gitFiles(tree, read("ls-files", "-z"))
    const prefix = path.relative(root, dir).split(path.sep).join("/")
    const tracked = prefix ? files.filter((file) => file.startsWith(prefix + "/")).map((file) => file.slice(prefix.length + 1)) : files
    if (!tracked.length) return extract(temp, diff, [])
    generatedConfigs(root, tree, files)
    return extract(path.join(tree, prefix), diff, tracked)
  } finally {
    if (temp) {
      rmSync(temp, { recursive: true, force: true })
      active.delete(temp)
    }
    // Signals received during synchronous git and parsing are delivered on the next event loop turn.
    setImmediate(() => {
      if (--pending === 0) {
        process.off("SIGINT", interrupt)
        process.off("SIGTERM", interrupt)
      }
    })
  }
}
