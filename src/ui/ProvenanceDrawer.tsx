import { ArrowLeft, Check, ChevronRight, Copy, X } from "lucide-react"
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { compareLines } from "../diff.ts"
import { captureJson, captureText, nameOf, pointerKey, pointerParts, shortSha, showValue, type Capture, type CmdCapture, type Json, type ReplayResult } from "../model.ts"
import { plainText } from "../text.ts"
import { DiffLines, FileHunks, Files, Hunk, Lines, textRows, type Row } from "./code"
import { FilePath, StatusBadge, useClaim, useLt } from "./context"
import { useWidth } from "./scale"
import { useCopy } from "./useCopy"

/** The drawer's first page: every capture, cited or not. */
export const INDEX = "index"

const KINDS = { cmd: "Command run", "git-diff": "Git diff", "git-blob": "Code at a commit", file: "File snapshot" }

/** Pretty-printed JSON, with the lines of the value at `pointer` marked. */
function jsonRows(value: Json, pointer?: string): Row[] {
  const target = pointer === undefined ? undefined : pointerParts(pointer).map(pointerKey).join("")
  const rows: Row[] = []
  const write = (item: Json, at: string, depth: number, before: string, comma: string, inside: boolean) => {
    const hit = inside || at === target
    const push = (text: string) => rows.push({ text: "  ".repeat(depth) + text, number: rows.length + 1, hit: hit && target !== undefined })
    const entries = item !== null && typeof item === "object" ? (Array.isArray(item) ? item.map((child, i) => [i, child] as const) : Object.entries(item)) : []
    if (!entries.length) return push(before + JSON.stringify(item) + comma)
    const [open, close] = Array.isArray(item) ? "[]" : "{}"
    push(before + open)
    entries.forEach(([key, child], i) => write(child as Json, at + pointerKey(key), depth + 1, Array.isArray(item) ? "" : `${JSON.stringify(key)}: `, i < entries.length - 1 ? "," : "", hit))
    push(close + comma)
  }
  write(value, "", 0, "", "", false)
  return rows
}

const outputRows = (run: { stdout: string; stderr: string; json?: Json }, pointer?: string, hit?: [number, number]): Row[] =>
  run.json !== undefined && typeof run.json === "object" ? jsonRows(run.json, pointer) : textRows(plainText(run.stdout || run.stderr || "(no output)"), { hit })

/** Both streams, since a failure usually explains itself on standard error. */
const bothStreams = (run: { stdout: string; stderr: string; json?: Json }): string[] => [...outputRows(run), ...(run.stdout && run.stderr ? textRows(plainText(run.stderr)) : [])].map((row) => row.text)

function CopyButton({ name, text }: { name: string; text: string }) {
  const { copied, copy } = useCopy()
  return <button type="button" className="lt-icon" aria-label={copied ? "Copied" : `Copy ${name}`} onClick={() => void copy(text)}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</button>
}

/** A command as its first lines, with the rest a click away, so what it returned is never pushed off the screen. */
function Command({ name, text, lines = 3 }: { name: string; text: string; lines?: number }) {
  const [open, setOpen] = useState(false)
  const total = text.split("\n").length
  const long = total > lines || text.length > lines * 54
  return (
    <div className="lt-command" data-fact={name}>
      <pre data-folded={(long && !open) || undefined} style={{ "--lines": lines } as React.CSSProperties}><code>{text}</code></pre>
      <CopyButton name={name} text={text} />
      {long && <button type="button" className="lt-link" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight aria-hidden="true" />{open ? "Show less" : total > 1 ? `Show all ${total} lines` : "Show the whole command"}</button>}
    </div>
  )
}

function More({ title, children }: { title: string; children: ReactNode }) {
  return <details className="lt-more"><summary><ChevronRight aria-hidden="true" />{title}</summary>{children}</details>
}

function Fact({ name, copy, children }: { name: string; copy?: string; children: ReactNode }) {
  return <div><dt>{name}{copy && <CopyButton name={name} text={copy} />}</dt><dd data-fact={name}>{children}</dd></div>
}

function Facts({ capture }: { capture: Capture }) {
  const place = capture.kind === "git-blob" ? `${capture.repo}@${shortSha(capture.ref)}` : capture.kind === "git-diff" ? `${capture.repo} ${shortSha(capture.base)}..${shortSha(capture.head)}` : capture.kind === "cmd" && capture.repo ? `${capture.repo}@${shortSha(capture.ref!)}` : undefined
  const full = capture.kind === "git-blob" ? capture.ref : capture.kind === "git-diff" ? `${capture.base}..${capture.head}` : capture.kind === "cmd" ? capture.ref : undefined
  return (
    <>
      <dl className="lt-facts">
        {capture.kind === "cmd" && <Fact name="Exit code"><span data-bad={capture.exitCode !== (capture.expectExit ?? 0) || undefined}>{capture.exitCode}</span>{capture.expectExit !== undefined && <span className="lt-muted"> expected {capture.expectExit}</span>}</Fact>}
        {capture.kind === "cmd" && <Fact name="Took">{capture.durationMs.toLocaleString("en-US")} ms</Fact>}
        <Fact name="Captured"><time dateTime={capture.capturedAt} title={capture.capturedAt}>{new Date(capture.capturedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</time></Fact>
      </dl>
      <dl className="lt-facts" data-wide="">
        {capture.kind === "git-diff" && capture.path && <Fact name="Only"><code>{capture.path}</code></Fact>}
        {capture.kind === "file" && <Fact name="File"><code>{capture.sourcePath}</code></Fact>}
        {capture.kind === "git-blob" && <Fact name="File"><code>{capture.path}#L{capture.startLine}-L{capture.endLine}</code></Fact>}
        {place && <Fact name="Source" copy={full}><code title={full}>{place}</code></Fact>}
        {capture.kind === "cmd" && !capture.repo && <Fact name="Source">No commit: it ran outside a clean export, so it cannot be replayed.</Fact>}
        <Fact name="SHA-256" copy={capture.sha256}><code>{capture.sha256}</code></Fact>
      </dl>
    </>
  )
}

function Replay({ capture, replay }: { capture: CmdCapture; replay: ReplayResult }) {
  const lines = useMemo(() => compareLines(bothStreams(capture), bothStreams(replay.replayed)), [capture, replay])
  const same = lines.every((line) => line.kind === "context")
  const [box, width] = useWidth<HTMLElement>(600)
  // Side by side, two outputs in less than this wrap every few words.
  const view = width < 560 ? "unified" : "split"
  return (
    <section ref={box} className="lt-replay">
      <h3>Replayed at <code>{shortSha(replay.targetSha)}</code></h3>
      <p>{replay.reason}</p>
      {!same && <div className="lt-compare" data-view={view}>
        <div aria-hidden="true"><span>Original <span className="lt-muted">exit {replay.original.exitCode}</span></span><span>Replayed <span className="lt-muted">exit {replay.replayed.exitCode}</span></span></div>
        <DiffLines lines={lines} view={view} fold />
      </div>}
    </section>
  )
}

function Evidence({ capture, pointer, lines }: { capture: Capture; pointer?: string; lines?: [number, number] }) {
  if (capture.kind === "git-diff") {
    const [, fileAt, hunkAt] = /^\/files\/(\d+)(?:\/hunks\/(\d+))?/.exec(pointer ?? "") ?? []
    const file = capture.files[Number(fileAt)]
    if (!file && !pointer) {
      // The first file is always open, and the rest while they are short enough to read past.
      let lines = 0
      const initial = capture.files.flatMap((item, i) => ((lines += item.additions + item.deletions) <= 300 || !i ? [i] : []))
      return <Files files={capture.files.map((file, index) => ({ file, index }))} base={`lt:${capture.id}`} initial={initial} />
    }
    if (!file) return <Lines rows={jsonRows({ ...(captureJson(capture) as object), files: capture.files.map(({ hunks: _, ...rest }) => rest) } as unknown as Json, pointer)} wrap />
    return <><FilePath path={file.path} />{hunkAt === undefined ? <FileHunks file={file} /> : <Hunk hunk={file.hunks[Number(hunkAt)]!} path={file.path} />}</>
  }
  if (capture.kind === "git-blob") return <Lines rows={textRows(capture.text, { first: capture.startLine, path: capture.path, hit: lines })} wrap />
  if (capture.kind === "file") return <Lines rows={capture.json !== undefined && !lines ? jsonRows(capture.json, pointer) : textRows(captureText(capture), { path: capture.sourcePath, hit: lines })} wrap />
  return <Lines rows={outputRows(lines ? { ...capture, json: undefined } : capture, pointer, lines)} wrap />
}

function Source({ source }: { source: string }) {
  const { ref, capture, value, replay, status, after } = useClaim(source)
  // A value too long for a headline, such as a hunk, is marked in the evidence below instead.
  const cited = value !== undefined && typeof value !== "object" && !/\n|.{81}/.test(showValue(value))
  const moved = capture.kind === "cmd" && replay && replay.status !== "fresh"
  return (
    <>
      {cited && <div className="lt-claim" data-status={status}><code>{ref.pointer ?? `L${ref.lines!.join("-L")}`}</code><div><strong>{showValue(after ?? value)}</strong>{after !== undefined && <span>(from {showValue(value)})</span>}</div></div>}
      {/* What moved is why the reader is here. How it was measured comes after. */}
      {capture.kind === "cmd" && moved && <Replay capture={capture} replay={replay} />}
      {capture.kind === "cmd" && <Command name="Command" text={capture.command} />}
      <Facts capture={capture} />
      <section className="lt-evidence"><h3>{moved ? "Original output" : capture.kind === "cmd" ? "Output" : "Evidence"}</h3><Evidence capture={capture} pointer={ref.pointer} lines={ref.lines} /></section>
      {capture.kind === "cmd" && capture.stderr && capture.stdout && <More title="Standard error"><Lines rows={textRows(plainText(capture.stderr))} wrap /></More>}
      {capture.kind === "cmd" && capture.setup && <More title="Setup, run in the export first"><pre className="lt-pre"><code>{capture.setup}</code></pre></More>}
      {capture.kind === "cmd" && capture.envNames.length > 0 && <More title={`Environment (${capture.envNames.length})`}><pre className="lt-pre"><code>{capture.envNames.join("\n")}</code></pre></More>}
      {replay && !moved && <p className="lt-quiet">Replayed at <code>{shortSha(replay.targetSha)}</code>. {replay.reason}</p>}
    </>
  )
}

function Title({ source }: { source: string }) {
  const { capture, status } = useClaim(source)
  return <><div><h2>{nameOf(capture)}</h2><small>{KINDS[capture.kind]} <code>{source}</code></small></div>{status && <StatusBadge status={status} />}</>
}

function Index({ open }: { open: (ref: string, from: Element) => void }) {
  const { bundle } = useLt()
  const replays = Object.values(bundle.replay)
  /** Each commit with its repository, since two of them can be about two. */
  const places = [...new Set(Object.entries(bundle.replay).map(([id, item]) => {
    const capture = bundle.captures[id]
    const repo = capture?.kind === "cmd" ? capture.repo?.split("/").at(-1) : undefined
    return `${repo ? `${repo}@` : ""}${shortSha(item.targetSha)}`
  }))]
  return (
    <>
    {replays.length > 0 && <p className="lt-replayed"><span>Replayed {replays.length} of {Object.keys(bundle.captures).length} captures at {places.map((place, i) => <Fragment key={place}>{i > 0 && ", "}<code>{place}</code></Fragment>)}</span>{(["fresh", "changed", "stale"] as const).filter((status) => replays.some((item) => item.status === status)).map((status) => <span key={status} className="lt-status" data-status={status}>{replays.filter((item) => item.status === status).length} {status}</span>)}</p>}
    <ul className="lt-index">{Object.values(bundle.captures).map((item) => (
      <li key={item.id}><button type="button" onClick={(event) => open(`lt:${item.id}`, event.currentTarget)}>
        <b>{nameOf(item)}</b>
        <span>{item.kind === "cmd" ? item.command.split("\n")[0]!.slice(0, 90) : KINDS[item.kind]}</span>
        {item.kind === "cmd" && item.exitCode !== (item.expectExit ?? 0) && <em>exit {item.exitCode}</em>}
        {bundle.replay[item.id] && <StatusBadge status={bundle.replay[item.id]!.status} />}
      </button></li>
    ))}</ul>
    </>
  )
}

/** The primary source of one claim. On a wide window the page makes room beside it. On a narrower one it stands along the foot, and on a phone it covers the page until it is closed. */
export function ProvenanceDrawer({ source, close, browse }: { source: string | undefined; close: () => void; browse: () => void }) {
  const { open } = useLt()
  // Closing slides out what was showing, so the last source stays drawn until the drawer is gone.
  const [shown, setShown] = useState(source)
  if (source !== undefined && source !== shown) setShown(source)
  const closer = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (source === undefined) return
    closer.current?.focus({ preventScroll: true })
    const box = body.current!
    box.scrollTop = 0
    // Brings the cited lines into view when they start below it; scrollIntoView would move the page too. A value the top already states needs no search.
    const hit = !box.querySelector(".lt-claim") && box.querySelector<HTMLElement>(".lt-evidence [data-hit]")
    const below = hit ? hit.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom : 0
    if (below > 0) box.scrollTop = below + box.clientHeight * 0.6
  }, [source])
  return (
    <aside className="lt-drawer" role="dialog" aria-label={source === INDEX ? "Evidence" : "Provenance"} data-open={source !== undefined || undefined} inert={source === undefined}>
      <header>
        {shown !== undefined && shown !== INDEX && <button type="button" className="lt-icon" aria-label="All evidence" onClick={browse}><ArrowLeft aria-hidden="true" /></button>}
        {shown === INDEX ? <div><h2>Evidence</h2></div> : shown && <Title source={shown} />}
        <button ref={closer} type="button" className="lt-icon" aria-label="Close" onClick={close}><X aria-hidden="true" /></button>
      </header>
      <div ref={body} className="lt-drawer-body">{shown === INDEX ? <Index open={open} /> : shown && <Source key={shown} source={shown} />}</div>
    </aside>
  )
}
