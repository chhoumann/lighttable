import { countOf } from "../kit/count"

/*
  What every verify check shares: the failure report and the helpers that
  walk unchecked packet JSON.
*/

/** Packet JSON is unchecked input. The checks are where it gets checked, so they walk it as `any`. */
export type Data = any

export const ANCHOR = /^([0-9a-f]{7,40}):([^:\n]+):([1-9]\d*)(?:-([1-9]\d*))?$/

/** Collects one packet's failures and prints each check group's line as it finishes. */
export class Report {
  failures: string[] = []
  #reported = 0

  fail(message: string): void {
    this.failures.push(message)
  }

  require(condition: unknown, message: string): void {
    if (!condition) this.fail(message)
  }

  /** PASS, or FAIL with how many of the failures listed at the end are this group's. */
  pass(message: string): void {
    const own = this.failures.length - this.#reported
    this.#reported = this.failures.length
    console.log(own ? `FAIL ${message} (${countOf(own, "problem")}, listed below)` : `PASS ${message}`)
  }

  oneOf(allowed: readonly string[], value: unknown, where: string): void {
    this.require(typeof value === "string" && allowed.includes(value), `${where}: "${value}" is not one of ${allowed.join(", ")}`)
  }

  index(items: unknown, name: string): Map<string, Data> {
    const byId = new Map<string, Data>()
    for (const [i, item] of list(items).entries()) {
      if (typeof item?.id !== "string" || !item.id) this.fail(`${name}[${i}] has no id`)
      else if (byId.has(item.id)) this.fail(`${name} id "${item.id}" appears twice`)
      else byId.set(item.id, item)
    }
    return byId
  }

  refs(ids: unknown, target: Map<string, Data>, where: string): void {
    for (const id of list(ids)) this.require(target.has(id), `${where} points at "${id}", which does not exist`)
  }
}

export const list = (value: unknown): Data[] => (Array.isArray(value) ? value : [])
export const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0
export const filled = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0

export function* strings(value: unknown, at = ""): Generator<[string, string]> {
  if (typeof value === "string") yield [at, value]
  else if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* strings(item, `${at}[${i}]`)
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) yield* strings(item, at ? `${at}.${key}` : key)
}
