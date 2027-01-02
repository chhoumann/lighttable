import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import path from "node:path"
import { captureIds, escapes, publishable, readCapture, readReplay } from "./capture.ts"
import { hunkLines } from "./diff.ts"
import { readImage } from "./image.ts"
import { IMAGE_ADDRESSES, imageAddress, parseRef, pointerKey, resolveRef, TruthError, type Bundle, type Capture, type DiffCapture, type Json, type ReplayResult } from "./model.ts"
import { parseDocument } from "./parse.ts"
import { decodeText, findLeaks, plainText } from "./text.ts"

/*
  Joins a parsed document to its evidence. It has no opinion on the prose. A
  build fails for six reasons only: a reference that names no evidence, a
  capture changed after it was taken, MDX that cannot render, an image a
  browser could not show, a leaked secret, and a file from outside the
  document folder.
*/

export const BUNDLE_FILE = ".lighttable.json"
export const OUT_DIR = "dist"

export interface Resolved {
  bundle: Bundle
  /** The compiled document: a module when `imports`, else a function body. */
  code: string
  imports: boolean
  entry: string
  /** Local images the document shows, by the name they are published under. */
  media: Map<string, string>
  warnings: string[]
}

/** Every truth defect found, one per line, each as file:line:column. */
export class BuildError extends Error {}

/**
 * The files of a diff the document never names and never shows. A file counts as named by its path, or by the end of
 * its path when only one changed file ends that way: `picker.ts`, or `lib/index.ts` beside `app/index.ts`.
 */
export function undiscussedFiles(capture: DiffCapture, mentions: ReadonlySet<string>, shown: ReadonlySet<string>): string[] {
  const suffixes = (file: string) => {
    const all = [file]
    for (let at = file.indexOf("/"); at !== -1; at = file.indexOf("/", at + 1)) all.push(file.slice(at + 1))
    return all
  }
  const owners = new Map<string, number>()
  for (const file of capture.files) for (const suffix of suffixes(file.path)) owners.set(suffix, (owners.get(suffix) ?? 0) + 1)
  const longer = new Set<string>()
  for (const word of mentions) if (word.includes("/")) for (const suffix of suffixes(word)) longer.add(suffix)
  const named = (file: string) => longer.has(file) || suffixes(file).some((suffix) => mentions.has(suffix) && (suffix === file || owners.get(suffix) === 1))
  return capture.files.filter((file) => !shown.has(file.path) && !named(file.path) && !(file.oldPath && named(file.oldPath))).map((file) => file.path)
}

/** The leaks in a file a page publishes, each with its line and column. */
export function leaksInFile(file: string, name: string): string[] {
  const bytes = readFileSync(file)
  const binary = bytes.includes(0)
  return findLeaks(bytes.toString(binary ? "latin1" : "utf8"), { binary }).map(({ message, line, column }) => (binary ? `${name}: ${message}` : `${name}:${line}:${column}: ${message}`))
}

/** Every text inside a JSON value, unescaped, with the pointer that leads to it. */
function* stringsIn(value: Json | undefined, pointer = ""): Generator<[pointer: string, text: string]> {
  if (typeof value === "string") yield [pointer, value]
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      yield [pointer + pointerKey(key), key]
      yield* stringsIn(child as Json, pointer + pointerKey(key))
    }
  }
}

/**
 * The leaks in a capture's values as a reader would see them. The record's own JSON is no place to look: there a line
 * break is a backslash and an n, which hides a token behind it and turns a decorator into an address.
 */
function leaksInCapture(id: string, capture: Capture, replayed?: ReplayResult["replayed"]): string[] {
  const scan = (text: string, where: (line: number) => string) => findLeaks(plainText(text)).map(({ message, line }) => `lt:${id} ${where(line)}: ${message}`)
  const output = (name: string, text: string, json: Json | undefined) => {
    const values = [...stringsIn(json)].flatMap(([pointer, value]) => scan(value, () => `${name} at ${pointer || "/"}`))
    return values.length ? values : scan(text, (line) => `${name} line ${line}`)
  }
  const run = (name: string, { stdout, stderr, json }: { stdout: string; stderr: string; json?: Json }) => [...output(`${name}stdout`, stdout, json), ...output(`${name}stderr`, stderr, undefined)]
  const label = scan(capture.label ?? "", () => "label")
  if (capture.kind === "cmd") return [...label, ...scan(capture.command, (line) => `command line ${line}`), ...scan([capture.setup ?? "", ...capture.envNames].join("\n"), () => "setup or --env"), ...run("", capture), ...(replayed ? run("replayed ", replayed) : [])]
  if (capture.kind === "git-blob") return [...label, ...scan(capture.text, (line) => `${capture.path}:${capture.startLine + line - 1}`)]
  if (capture.kind === "file") return [...label, ...output(capture.sourcePath, capture.text, capture.json)]
  return [...label, ...capture.files.flatMap((file) => [...scan(`${file.path}\n${file.oldPath ?? ""}`, () => "file name"), ...file.hunks.flatMap((hunk) => {
    const { header, lines } = hunkLines(hunk)
    const number = (line: number) => (lines[line - 1]!.new === undefined ? `${lines[line - 1]!.old} (removed)` : lines[line - 1]!.new)
    return [...scan(header, () => `${file.path} ${header.split(" @@")[0]} @@`), ...scan(lines.map((line) => line.text).join("\n"), (line) => `${file.path}:${number(line)}`)]
  })])]
}

/** `addressOf` is how the page reaches an image: by its published name, unless the page holds the image itself. */
export function resolve(doc: string, addressOf: (name: string, content: Uint8Array) => string = (name) => `./${name}`): Resolved {
  const name = ["index.mdx", "index.md"].find((file) => existsSync(path.join(doc, file)))
  if (!name) throw new BuildError(`${doc} has no index.mdx or index.md. lighttable init writes one.`)
  const entry = publishable(doc, path.join(doc, name))
  if ("problem" in entry) throw new BuildError(`${name} is ${entry.problem === "outside" ? "a link to a file outside the document folder" : "not a file"}`)
  const errors: string[] = []
  const warnings: string[] = []
  const attempt = <T>(where: string, run: () => T): T | undefined => {
    try {
      return run()
    } catch (error) {
      if (!(error instanceof TruthError)) throw error
      errors.push(`${where}${error.message}`)
      return undefined
    }
  }

  const captures: Record<string, Capture> = {}
  const broken = new Set<string>()
  for (const id of captureIds(doc)) {
    const capture = attempt("", () => readCapture(doc, id))
    if (capture) captures[id] = capture
    else broken.add(id)
  }
  const replay: Record<string, ReplayResult> = {}
  for (const [id, result] of Object.entries(attempt("", () => readReplay(doc))?.results ?? {})) {
    if (captures[id]?.sha256 === result.originalSha256) replay[id] = result
    else warnings.push(`captures/replay.json replayed an earlier recording of "${id}"; run replay again`)
  }

  const media = new Map<string, string>()
  const parsed = parseDocument(readFileSync(entry.file, "utf8"), {
    format: name.endsWith(".mdx") ? "mdx" : "md",
    asset(url, { line, column }, tag) {
      const refuse = (message: string) => void errors.push(`${name}:${line}:${column}: ${message}`)
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return tag === "img" && !imageAddress(url) ? refuse(`${url.slice(0, 80)} is no address for an image; use the path of a file in the document folder, ${IMAGE_ADDRESSES}`) : undefined
      const named = path.join(doc, decodeText(url.split(/[?#]/, 1)[0]!))
      // The path must stay in the folder as it is written, and the file it leads to must too.
      const found = escapes(doc, named) ? { problem: "outside" } : publishable(doc, named)
      if ("problem" in found) return refuse(found.problem === "outside" ? `${url} is outside the document folder, so the page cannot publish it` : url ? `there is no file ${url} in the document folder` : `this ${tag === "img" ? "image" : `<${tag}>`} names no file`)
      const { file } = found
      let bytes: Buffer
      try {
        bytes = readFileSync(file)
      } catch (error) {
        return refuse(`${url} cannot be read: ${(error as Error).message}`)
      }
      const image = tag === "img" ? readImage(bytes) : undefined
      if (tag === "img" && !image) return refuse(`${url} is not an image a page can show: that is a PNG, JPEG, WebP or GIF, or an SVG with xmlns="http://www.w3.org/2000/svg"`)
      const target = `media/${createHash("sha256").update(bytes).digest("hex").slice(0, 10)}${image ? `.${image.type}` : path.extname(file)}`
      media.set(target, file)
      return { url: addressOf(target, bytes), width: image?.width, height: image?.height }
    },
  })
  for (const { message, line, column } of parsed.problems) errors.push(`${name}:${line}:${column}: ${message}`)

  const refs: Bundle["refs"] = []
  const shown = new Map<string, Set<string>>()
  const blobs: { repo: string; path: string }[] = []
  for (const { ref, by, file, line, column } of parsed.references) {
    const where = `${name}:${line}:${column}: `
    const known = attempt(where, () => parseRef(ref))
    // A broken capture was already reported as itself; do not also call it missing.
    const found = known && !broken.has(known.id) ? attempt(where, () => resolveRef(captures, ref)) : undefined
    if (!found) continue
    refs.push({ ref, line, column, ...(found.value !== undefined && { value: found.value }) })
    const { capture } = found
    if (by === "Diff" && capture.kind === "git-diff") {
      if (file !== undefined && !capture.files.some((item) => item.path === file)) errors.push(`${where}"${file}" is not a file in the diff "${capture.id}"`)
      const files = shown.get(capture.id) ?? shown.set(capture.id, new Set()).get(capture.id)!
      for (const item of file === undefined ? capture.files : [{ path: file }]) files.add(item.path)
    } else if (by === "Code" && capture.kind === "git-blob") blobs.push(capture)
  }
  // Exactly what the page publishes, and no more: the document, what its captures say, and its images.
  errors.push(...leaksInFile(entry.file, name), ...Object.entries(captures).flatMap(([id, capture]) => leaksInCapture(id, capture, replay[id]?.replayed)), ...[...new Set(media.values())].flatMap((file) => leaksInFile(file, path.relative(realpathSync(doc), file))))
  if (errors.length) throw new BuildError([...new Set(errors)].join("\n"))

  const undiscussed = Object.values(captures).flatMap((item) => {
    if (item.kind !== "git-diff") return []
    const onScreen = new Set([...(shown.get(item.id) ?? []), ...blobs.filter((blob) => blob.repo === item.repo).map((blob) => blob.path)])
    return [[item.id, undiscussedFiles(item, parsed.mentions, onScreen)]]
  })
  const id = path.basename(path.resolve(doc))
  const bundle: Bundle = {
    id,
    title: parsed.title ?? parsed.toc.find((item) => item.depth === 1)?.text ?? id,
    entry: name,
    toc: parsed.toc,
    captures: Object.fromEntries(Object.entries(captures).map(([key, capture]) => [key, published(capture)])),
    replay,
    undiscussedFiles: Object.fromEntries(undiscussed),
    refs,
  }
  writeFileSync(path.join(doc, BUNDLE_FILE), `${JSON.stringify(bundle)}\n`)
  return { bundle, code: parsed.code, imports: parsed.imports, entry: path.join(doc, name), media, warnings }
}

/** The capture without the path of the author's clone. */
function published(capture: Capture): Capture {
  if (capture.kind !== "cmd") return capture
  const { repoPath: _, ...rest } = capture
  return rest
}
