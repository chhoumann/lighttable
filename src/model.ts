import { decodeText } from "./text.ts"

/*
  The data every module shares: what a capture holds, how an lt: reference
  addresses it, and what a replay says about it. Pure, so the CLI and the
  page read a reference the same way.
*/

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

interface CaptureBase {
  v: 1
  id: string
  label?: string
  capturedAt: string
  /** Digest of this record without `sha256`, followed by the raw file's bytes when there is one. */
  sha256: string
  /** Large output lives beside the record in captures/<id>.raw. */
  raw?: { bytes: number; stdoutBytes?: number }
}

export interface CmdCapture extends CaptureBase {
  kind: "cmd"
  /** The command as a shell takes it back; `argv` is what runs. */
  command: string
  argv: string[]
  /** Runs in the export before the command, on capture and on every replay. Its output is not evidence. */
  setup?: string
  repo?: string
  /** The clone, relative to the document folder. Kept out of the built page. */
  repoPath?: string
  /** The full commit SHA the command ran at. */
  ref?: string
  /** `NAME=value` for a value given on the command line, `NAME` alone for one inherited from the shell. */
  envNames: string[]
  exitCode: number
  expectExit?: number
  durationMs: number
  stdout: string
  stderr: string
  json?: Json
}

export interface DiffFile {
  path: string
  oldPath?: string
  status: string
  additions: number
  deletions: number
  binary?: boolean
  /** Verbatim hunks, each starting at its `@@` header. */
  hunks: string[]
}

export interface DiffCapture extends CaptureBase {
  kind: "git-diff"
  repo: string
  base: string
  head: string
  /** The one file or folder it was narrowed to. The commits can change more. */
  path?: string
  files: DiffFile[]
}

export interface BlobCapture extends CaptureBase {
  kind: "git-blob"
  repo: string
  ref: string
  path: string
  startLine: number
  endLine: number
  text: string
}

export interface FileCapture extends CaptureBase {
  kind: "file"
  sourcePath: string
  text: string
  json?: Json
}

export type Capture = CmdCapture | DiffCapture | BlobCapture | FileCapture

export type Status = "fresh" | "changed" | "stale"

export interface ReplayResult {
  status: Status
  /** Which recording was replayed. A re-recorded capture drops its old replay. */
  originalSha256: string
  replayedAt: string
  targetRef: string
  targetSha: string
  /** Why the status is what it is, in a sentence. */
  reason: string
  original: { ref: string; exitCode: number }
  replayed: { exitCode: number; durationMs: number; stdout: string; stderr: string; json?: Json }
}

export interface ReplayFile {
  v: 1
  replayedAt: string
  targetRef: string
  results: Record<string, ReplayResult>
  sha256: string
}

export interface Heading {
  id: string
  text: string
  depth: number
}

export interface Bundle {
  id: string
  title: string
  /** The document's file name, for messages. */
  entry: string
  toc: Heading[]
  captures: Record<string, Capture>
  replay: Record<string, ReplayResult>
  /** Per git-diff capture, the changed files the document never mentions or shows. */
  undiscussedFiles: Record<string, string[]>
  refs: { ref: string; line: number; column: number; value?: Json }[]
}

export interface Ref {
  id: string
  /** A JSON pointer into the captured data, such as /failed or /spans/0/name. */
  pointer?: string
  /** 1-based inclusive lines of the captured text; a git-blob counts file lines. */
  lines?: [number, number]
}

/** The addresses an image can have besides a file of the document: one on the web, or one that holds the picture itself. Neither can run anything in an <img>. */
export const imageAddress = (url: string) => /^(?:https:\/\/[^/]|data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,])/i.test(url)

/** Those addresses, for a message that turns another one down. */
export const IMAGE_ADDRESSES = "an https:// address, or data:image/ with png, jpeg, webp, gif or svg+xml"

/** An error in the document or its evidence that must fail the build. */
export class TruthError extends Error {}

/** Reads `lt:<id>`, `lt:git:<id>`, `lt:<id>#/<json pointer>` or `lt:<id>#L10-L20`. */
export function parseRef(text: string): Ref {
  const match = /^lt:(?:git:)?([a-z0-9][a-z0-9-]*)(?:#(.*))?$/.exec(text)
  if (!match) throw new TruthError(`"${text}" is not an lt: reference; write lt:<captureId> or lt:<captureId>#/<json pointer>`)
  const [, id, fragment] = match
  if (!fragment) return { id: id! }
  if (fragment.startsWith("/")) return { id: id!, pointer: fragment }
  const lines = /^L([1-9]\d*)(?:-L?([1-9]\d*))?$/.exec(fragment)
  if (!lines) throw new TruthError(`"${text}": after # comes a JSON pointer starting with / or lines like L10-L20`)
  const start = Number(lines[1])
  return { id: id!, lines: [start, Number(lines[2] ?? start)] }
}

const unescapePointer = (part: string) => decodeText(part).replace(/~1/g, "/").replace(/~0/g, "~")

export const pointerParts = (pointer: string) => pointer.split("/").slice(1).map(unescapePointer)
export const pointerKey = (key: string | number) => `/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`

/** The value a JSON pointer names, or undefined when it names none. */
function atPointer(root: Json | undefined, pointer = ""): Json | undefined {
  let value = root
  for (const key of pointerParts(pointer)) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined
    value = (value as Record<string, Json>)[key]
  }
  return value
}

type Output = { exitCode: number; durationMs: number; stdout: string; stderr: string; json?: Json }
const outputJson = (run: Output): Json => run.json ?? { exitCode: run.exitCode, durationMs: run.durationMs, stdout: run.stdout, stderr: run.stderr }

/** What a JSON pointer reads in a capture: its parsed output, or the record's own facts when the output is not JSON. */
export function captureJson(capture: Capture): Json | undefined {
  if (capture.kind === "cmd") return outputJson(capture)
  if (capture.kind === "file") return capture.json
  if (capture.kind === "git-blob") return undefined
  const { base, head, files } = capture
  const sum = (key: "additions" | "deletions") => files.reduce((total, file) => total + file[key], 0)
  return { base, head, fileCount: files.length, additions: sum("additions"), deletions: sum("deletions"), files: files as unknown as Json }
}

/** The text line references count. A command's stderr stands in only when it printed no stdout. */
export function captureText(capture: Capture): string {
  if (capture.kind === "cmd") return capture.stdout || capture.stderr
  return capture.kind === "git-diff" ? capture.files.flatMap((file) => file.hunks).join("\n") : capture.text
}

const split = new WeakMap<object, string[]>()
/** A capture's or a run's lines, split once however many references read them. */
function linesIn(owner: object, text: string): string[] {
  const lines = split.get(owner) ?? text.replace(/\n$/, "").split("\n")
  split.set(owner, lines)
  return lines
}

const pick = (lines: string[], first: number, [start, end]: [number, number]) =>
  start < first || end < start || end >= first + lines.length ? undefined : lines.slice(start - first, end - first + 1).join("\n")

/** The exact value a reference names. Throws when the capture, pointer or lines do not exist. */
export function resolveRef(captures: Record<string, Capture>, text: string): { ref: Ref; capture: Capture; value?: Json } {
  const ref = parseRef(text)
  const capture = Object.hasOwn(captures, ref.id) ? captures[ref.id] : undefined
  if (!capture) throw new TruthError(`${text}: there is no capture "${ref.id}"; captures: ${Object.keys(captures).join(", ") || "none"}`)
  if (ref.lines) {
    if (capture.kind === "git-diff") throw new TruthError(`${text}: a diff has two sets of line numbers, so #L names neither; point at a file or a hunk, such as lt:${ref.id}#/files/0/hunks/0`)
    const value = pick(linesIn(capture, captureText(capture)), capture.kind === "git-blob" ? capture.startLine : 1, ref.lines)
    if (value === undefined) throw new TruthError(`${text}: lines ${ref.lines.join("-")} are outside what "${ref.id}" captured`)
    return { ref, capture, value }
  }
  if (ref.pointer === undefined) return { ref, capture }
  const value = atPointer(captureJson(capture), ref.pointer)
  if (value === undefined) throw new TruthError(`${text}: ${captureJson(capture) === undefined ? `"${ref.id}" holds no JSON` : `nothing at ${ref.pointer} in "${ref.id}"`}`)
  return { ref, capture, value }
}

/** Key order does not matter in JSON, so digests and comparisons sort it. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  const entries = Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
}

/** What the replay says about one claim. The exact value a claim names decides it: the same value stays fresh inside changed output, and a moved value is changed even when the assertion still holds. */
export function claimStatus(ref: Ref, replay: ReplayResult | undefined, value: Json | undefined): { status?: Status; after?: Json } {
  if (!replay || value === undefined) return { status: replay?.status }
  const { replayed } = replay
  const after = ref.lines ? pick(linesIn(replayed, replayed.stdout || replayed.stderr), 1, ref.lines) : atPointer(outputJson(replayed), ref.pointer)
  const same = after !== undefined && canonical(after) === canonical(value)
  return { status: replay.status === "stale" ? "stale" : same ? "fresh" : "changed", ...(after !== undefined && !same && { after }) }
}

/** What a reader calls a capture. */
export const nameOf = (capture: Capture): string => capture.label ?? (capture.kind === "git-blob" ? `${capture.path}:${capture.startLine}-${capture.endLine}` : capture.id)

export const shortSha = (sha: string) => sha.slice(0, 9)

export function showValue(value: Json | undefined): string {
  if (typeof value === "string") return value.trim()
  return typeof value === "number" ? value.toLocaleString("en-US", { maximumFractionDigits: 10 }) : JSON.stringify(value ?? null)
}
