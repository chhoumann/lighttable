import { accessSync, constants, existsSync, realpathSync } from "node:fs"
import path from "node:path"

const SAFE_ARG = /^[\w@%+=:,./-]+$/

/** The command as a shell would take it back, so a reader can rerun it. */
export function shellJoin(argv: readonly string[]): string {
  return argv.map((arg) => (SAFE_ARG.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)).join(" ")
}

// Bare npx can fetch an unrelated package. Only suggest it when the nearest
// local bin and the scoped package both point to the CLI that ran.
function isLocalBin(entry: string): boolean {
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    const modules = path.join(dir, "node_modules")
    const bin = path.join(modules, ".bin/lighttable")
    if (existsSync(bin)) {
      const cli = path.join(modules, "@chhoumann/lighttable/dist/cli.js")
      const installed = realpathSync(bin)
      return executable(bin) && existsSync(cli) && installed === realpathSync(cli) && installed === realpathSync(entry)
    }
    if (dir === path.dirname(dir)) return false
  }
}

function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function lighttableCommand(): string {
  // A shell wrapper that execs node can pass its own executable name or path.
  if (process.env.LIGHTTABLE_CLI) return shellJoin([process.env.LIGHTTABLE_CLI])
  const entry = process.argv[1]!
  const name = path.basename(entry)
  if (name === "lighttable" || name === "cli.js") {
    if (/\/_npx\/[^/]+\/node_modules\//.test(entry.split(path.sep).join("/"))) return "npx @chhoumann/lighttable"
    if (isLocalBin(entry)) return "npx lighttable"
  }
  if (name === "cli.js" || !executable(entry)) return shellJoin(["node", entry])
  const first = process.env.PATH?.split(path.delimiter).map((dir) => path.join(dir, name)).find(executable)
  return shellJoin([first && realpathSync(first) === realpathSync(entry) ? name : entry])
}
