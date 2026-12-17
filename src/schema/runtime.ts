/** Parsers report a bad field at its JSON path. Throw to stop there, or collect and keep visiting siblings. */
export type Issue = (message: string) => void
export type Schema<T> = ((raw: unknown, path: string, issue: Issue) => T | undefined) & { readonly output?: () => T }
export type Infer<S> = S extends { readonly output?: () => infer T } ? T : never

export function invalid(issue: Issue, message: string): undefined {
  issue(message)
  return undefined
}

export const text: Schema<string> = (v, p, issue) => typeof v === "string" ? v : invalid(issue, p + " must be a string")
export const num: Schema<number> = (v, p, issue) => typeof v === "number" && Number.isFinite(v) ? v : invalid(issue, p + " must be a number")
export const bool: Schema<boolean> = (v, p, issue) => typeof v === "boolean" ? v : invalid(issue, p + " must be a boolean")
export const nullableText: Schema<string | null> = (v, p, issue) => v === null ? null : text(v, p, issue)

export function oneOf<T extends string>(choices: readonly T[]): Schema<T> {
  return (v, p, issue) => choices.find((choice) => choice === v) ?? invalid(issue, `${p}: "${v}" is not one of ${choices.join(", ")}`)
}

export function optional<T>(schema: Schema<T>): Schema<T | undefined> {
  return (v, p, issue) => v === undefined ? undefined : schema(v, p, issue)
}

export function array<T>(schema: Schema<T>): Schema<T[]> {
  return (v, p, issue) => {
    if (!Array.isArray(v)) return invalid(issue, p + " must be an array")
    const items: T[] = []
    for (const [i, raw] of v.entries()) {
      const item = schema(raw, `${p}[${i}]`, issue)
      if (item !== undefined) items.push(item)
    }
    return items.length === v.length ? items : undefined
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

export function record<T>(schema: Schema<T>, key?: Schema<string>): Schema<Record<string, T>> {
  return (v, p, issue) => {
    if (!isObject(v)) return invalid(issue, p + " must be an object")
    const entries: [string, T][] = []
    for (const [k, raw] of Object.entries(v)) {
      const at = p + "." + k
      if (key && key(k, at, issue) === undefined) continue
      const value = schema(raw, at, issue)
      if (value !== undefined) entries.push([k, value])
    }
    return entries.length === Object.keys(v).length ? Object.fromEntries(entries) : undefined
  }
}

type Shape = Record<string, Schema<unknown>>
type Fields<S extends Shape> = {
  [K in keyof S as undefined extends Infer<S[K]> ? never : K]: Infer<S[K]>
} & {
  [K in keyof S as undefined extends Infer<S[K]> ? K : never]?: Infer<S[K]>
}

export function object<S extends Shape>(fields: S): Schema<Fields<S>> {
  return (v, p, issue) => {
    if (!isObject(v)) return invalid(issue, p + " must be an object")
    const out: Record<string, unknown> = {}
    let valid = true
    for (const [key, parse] of Object.entries(fields)) {
      const value = parse(v[key], p ? p + "." + key : key, (message) => {
        valid = false
        issue(message)
      })
      if (value !== undefined) out[key] = value
    }
    // Each property was checked by its corresponding parser, including absent required keys.
    return valid ? out as Fields<S> : undefined
  }
}

/** Dispatch once by kind, so a bad branch never reports errors for the other variants. */
type Variant<K extends string, S extends Record<K, Shape>> = {
  [P in K]: { kind: P } & Fields<S[P]>
}[K]

export function tagged<K extends string, S extends Record<K, Shape>>(kinds: readonly K[], variants: S): Schema<Variant<K, S>> {
  const kindOf = oneOf(kinds)
  return (v, p, issue) => {
    if (!isObject(v)) return invalid(issue, p + " must be an object")
    const kind = kindOf(v.kind, p + ".kind", issue)
    if (!kind) return
    const fields = object(variants[kind])(v, p, issue)
    if (fields) return { kind, ...fields } as Variant<K, S>
  }
}
