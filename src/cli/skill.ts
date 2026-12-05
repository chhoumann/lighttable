import { existsSync } from "node:fs"
import { cp, readFile } from "node:fs/promises"
import path from "node:path"
import { UsageError, type ParsedArgs } from "./args"
import { PACKAGE_ROOT } from "./app"

/** The agent skill this package ships: skills/lighttable/ with SKILL.md and WORKFLOW.md. */
const SKILL_DIR = path.join(PACKAGE_ROOT, "skills", "lighttable")

export async function skill(args: ParsedArgs): Promise<number> {
  const dest = args.get("copy")
  if (dest === undefined) {
    const file = path.join(SKILL_DIR, "SKILL.md")
    console.log(file)
    console.log("")
    process.stdout.write(await readFile(file, "utf8"))
    return 0
  }
  const target = path.join(path.resolve(dest), "lighttable")
  if (existsSync(target)) throw new UsageError(`${target} already exists. Remove it first to replace it.`)
  await cp(SKILL_DIR, target, { recursive: true })
  console.log(`Copied the lighttable skill to ${target}`)
  return 0
}
