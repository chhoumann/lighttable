import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Encode the organization, person, PRs and projects because this script scans itself.
const identifiers = Buffer.from(
  "aGVub3NpYQpoZW5uaW5nClBSICM2NjYKUFIgIzY2MQpQUiAjNTk4ClBpIG1pZ3JhdGlvbgpBZ2VudCBMb29rcwpDb25uZWN0IEhvb2s=",
  "base64",
).toString("utf8").toLowerCase().split("\n")

function containsIdentifier(text: string): boolean {
  const lower = text.toLowerCase()
  return identifiers.some((identifier) => lower.includes(identifier))
}

interface Finding {
  where: string
  line: number
}

function scanFile(file: string, shown: string): Finding[] {
  const findings: Finding[] = []
  if (containsIdentifier(shown)) findings.push({ where: shown + " (path)", line: 0 })
  const text = readFileSync(file, "utf8")
  if (containsIdentifier(text)) {
    for (const [i, line] of text.split("\n").entries()) {
      if (containsIdentifier(line)) findings.push({ where: shown, line: i + 1 })
    }
  }
  return findings
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name)
    return statSync(file).isDirectory() ? walk(file) : [file]
  })
}

export function scanDir(dir: string): Finding[] {
  return walk(dir).flatMap((file) => scanFile(file, path.relative(dir, file)))
}

export function scanRepo(repo: string): Finding[] {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: repo, encoding: "utf8",
  }).split("\0").filter(Boolean)
  return files.flatMap((file) => {
    try {
      return scanFile(path.join(repo, file), file)
    } catch (error) {
      // A tracked file deleted in the working tree has nothing left to scan.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
  })
}

function main(argv: string[]): number {
  const at = argv.indexOf("--dir")
  if (argv.length > 0 && (at !== 0 || argv.length !== 2)) {
    console.error("Usage: node scripts/check-clean.ts [--dir <path>]")
    return 2
  }
  const target = at === 0 ? path.resolve(argv[1]!) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const findings = at === 0 ? scanDir(target) : scanRepo(target)
  for (const finding of findings) console.log(`${finding.where}:${finding.line}: private identifier`)
  console.log(findings.length ? `check:clean FAIL: ${findings.length} finding${findings.length === 1 ? "" : "s"} in ${target}` : `check:clean PASS: ${target}`)
  return findings.length ? 1 : 0
}

// Node runs a script from its real path, so a symlinked argv[1] still names this file.
if (realpathSync(process.argv[1]!) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
