import { countOf } from "../kit/count.ts"
import type { EnforceResult, EnforceRule } from "./comparison.ts"

/*
  Reads what `projections enforce` reported about a revision's structural
  rules, in any of the three forms it writes: its text on stdout, its
  `--json` document (`projections.enforce` v0), or its `--sarif` file (SARIF
  2.1.0). The result is the verdict, how many rules and violations it
  names, which a projection proof carries and `lighttable verify` weighs
  against the review's verdict, and each rule's own verdict, named
  `<projection>/<rule>` in every form, which the evidence drawer lists.
*/

const isObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === "object" && !Array.isArray(value)

/** SARIF 2.1.0: one result per unexcepted violation, `error` for a required rule and `warning` for an advisory one. */
function fromSarif(sarif: Record<string, any>): EnforceResult {
  const runs: Record<string, any>[] = Array.isArray(sarif.runs) ? sarif.runs : []
  const results = runs.flatMap((run) => (Array.isArray(run.results) ? run.results : []))
  const rules = runs.flatMap((run) => (Array.isArray(run.tool?.driver?.rules) ? run.tool.driver.rules : []))
  const errors = results.filter((result: Record<string, any>) => (result.level ?? "warning") === "error")
  const warnings = results.length - errors.length
  const failedRules = [...new Set(errors.map((result: Record<string, any>) => String(result.ruleId ?? "unknown")))].sort()
  const status = errors.length ? "fail" : "pass"
  const warned = new Set(results.filter((result: Record<string, any>) => (result.level ?? "warning") !== "error").map((result: Record<string, any>) => String(result.ruleId)))
  const ruleResults: EnforceRule[] = rules.map((rule: Record<string, any>) => {
    const id = String(rule.id)
    const message = rule.shortDescription?.text
    return { id, status: failedRules.includes(id) ? "fail" : warned.has(id) ? "warn" : "pass", ...(typeof message === "string" ? { message } : {}) }
  })
  return {
    status,
    ...(rules.length ? { rulesChecked: rules.length } : {}),
    violations: errors.length,
    warnings,
    ...(failedRules.length ? { failedRules } : {}),
    ...(ruleResults.length ? { rules: ruleResults } : {}),
    summary: errors.length ? `${errors.length} violation${errors.length === 1 ? "" : "s"} of ${failedRules.join(", ")}` : "No violations",
  }
}

/** The `projections.enforce` v0 document: one verification per projection, each with its rule results. */
function fromEnforceJson(doc: Record<string, any>): EnforceResult {
  const results: Record<string, any>[] = (Array.isArray(doc.projections) ? doc.projections : []).flatMap((projection: Record<string, any>) =>
    (Array.isArray(projection.results) ? projection.results : []).map((result: Record<string, any>) => ({ ...result, projection: projection.projection })),
  )
  const failed = results.filter((result) => result.enforcement === "fail")
  const violations = results.reduce((sum, result) => sum + (Number.isInteger(result.unexcepted) ? result.unexcepted : 0), 0)
  const warnings = results.filter((result) => result.enforcement === "warn").length
  const status = doc.enforcement === "fail" ? "fail" : "pass"
  const failedRules = failed.map((result) => `${result.projection}/${result.rule}`).sort()
  const rules: EnforceRule[] = results.map((result) => ({
    id: `${result.projection}/${result.rule}`,
    status: result.enforcement === "fail" ? "fail" : result.enforcement === "warn" ? "warn" : "pass",
    ...(typeof result.description === "string" ? { message: result.description } : {}),
  }))
  return {
    status,
    rulesChecked: results.length,
    violations,
    warnings,
    ...(failedRules.length ? { failedRules } : {}),
    ...(rules.length ? { rules } : {}),
    summary: status === "fail" ? `${failed.length} of ${countOf(results.length, "rule")} failed` : `${results.length} rule${results.length === 1 ? "" : "s"} passed${warnings ? `, ${warnings} warned` : ""}`,
  }
}

/** A projection line: `✓ id (rules file): pass`. A rule line, indented: `✗ rule-id [required] violation: 1 unexcepted, ...`. */
const PROJECTION_LINE = /^(\S+)\s+(\S+)\s+\((.+)\):\s*(pass|warn|fail)\s*$/
const RULE_LINE = /^\s{2}(\S+)\s+([\w.-]+)\s+\[(required|advisory)\]\s+(\w+)(?::\s*(\d+) unexcepted)?/

/** The text `projections enforce` prints. Its marks may be colored; the words carry the verdict. */
function fromText(text: string): EnforceResult {
  const lines = text.replace(/\u001b\[[0-9;]*m/g, "").split("\n")
  const projections = lines.map((line) => PROJECTION_LINE.exec(line)).filter((match) => match !== null)
  const rules = lines.map((line) => RULE_LINE.exec(line)).filter((match) => match !== null)
  // A rule line belongs to the projection line above it.
  const ruleResults: EnforceRule[] = []
  let projection = ""
  for (const line of lines) {
    const head = PROJECTION_LINE.exec(line)
    if (head) projection = head[2]!
    const rule = RULE_LINE.exec(line)
    if (rule) ruleResults.push({ id: projection ? `${projection}/${rule[2]}` : rule[2]!, status: rule[4] === "pass" ? "pass" : rule[3] === "required" ? "fail" : "warn" })
  }
  if (projections.length === 0 && rules.length === 0) {
    throw new Error("The enforce output has no projection or rule lines. Pass the stdout of projections enforce, its --json document, or its --sarif file.")
  }
  const status = projections.some((match) => match[4] === "fail") ? "fail" : "pass"
  const failedRules = rules.filter((match) => match[4] !== "pass" && match[3] === "required").map((match) => match[2]!)
  const violations = rules.reduce((sum, match) => sum + Number(match[5] ?? 0), 0)
  const warnings = projections.filter((match) => match[4] === "warn").length
  return {
    status,
    ...(rules.length ? { rulesChecked: rules.length } : {}),
    violations,
    warnings,
    ...(failedRules.length ? { failedRules: [...new Set(failedRules)].sort() } : {}),
    ...(ruleResults.length ? { rules: ruleResults } : {}),
    summary: status === "fail" ? `${failedRules.length || "Some"} rule${failedRules.length === 1 ? "" : "s"} failed${failedRules.length ? `: ${failedRules.join(", ")}` : ""}` : `${rules.length || "Every"} rule${rules.length === 1 ? "" : "s"} passed`,
  }
}

/** Parses enforce output in whichever form it was saved. Throws on anything else. */
export function parseEnforce(text: string): EnforceResult {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return fromText(text)
  }
  if (isObject(json) && json.version === "2.1.0" && Array.isArray(json.runs)) return fromSarif(json)
  if (isObject(json) && json.format === "projections.enforce") {
    if (json.version !== 0) throw new Error(`projections.enforce version ${JSON.stringify(json.version)} is not supported; lighttable reads version 0.`)
    return fromEnforceJson(json)
  }
  throw new Error("The enforce file is JSON, but neither SARIF 2.1.0 nor a projections.enforce document.")
}
