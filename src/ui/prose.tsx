import { CircleAlert, Info, Split, TriangleAlert } from "lucide-react"
import { isValidElement, useState, type ComponentProps, type ReactNode } from "react"
import { showValue, type Capture } from "../model.ts"
import { Chart } from "./Chart"
import { Code, Diff, Highlighted, UndiscussedFiles } from "./code"
import { act, fail, located, NoteButton, StatusBadge, useClaim, useLt } from "./context"
import { HtmlFrame } from "./HtmlFrame"
import { SystemMap } from "./SystemMap"
import { Waterfall } from "./Waterfall"

export function nameOf(capture: Capture): string {
  return capture.label ?? (capture.kind === "git-blob" ? `${capture.path}:${capture.startLine}-${capture.endLine}` : capture.id)
}

/** A claim in running text. With no label it shows the exact captured value, so the number cannot drift from its source. */
function Cite({ ref: source, label, children }: { ref: string; label?: ReactNode; children?: ReactNode }) {
  const { open } = useLt()
  if (typeof source !== "string") fail("Cite", 'needs ref="lt:<captureId>"')
  const { ref, capture, value, status, after } = useClaim(source)
  const text = label ?? children ?? (value === undefined ? nameOf(capture) : showValue(value).slice(0, 120))
  const failed = value === undefined && capture.kind === "cmd" && capture.exitCode !== (capture.expectExit ?? 0)
  const moved = status === "changed" && after !== undefined && typeof after !== "object"
  return (
    <span className="lt-cite" data-ref={source} data-claim={status} title={`${ref.pointer ?? (ref.lines ? `lines ${ref.lines.join("-")}` : "whole capture")} of ${capture.id}`} {...act((from) => open(source, from))}>
      <span>{text}</span>
      {failed && <span className="lt-chip">exit {capture.exitCode}</span>}
      {status && status !== "fresh" && <span className="lt-chip" data-status={status}>{moved ? `now ${showValue(after).slice(0, 40)}` : status}</span>}
    </span>
  )
}

const TONES = { info: Info, warn: TriangleAlert, danger: CircleAlert }

function Callout({ tone = "info", title, children }: { tone?: "info" | "warn" | "danger"; title?: string; children?: ReactNode }) {
  const Icon = TONES[tone] ?? fail("Callout", `tone must be info, warn or danger, not "${tone}"`)
  return <aside className="lt-callout" data-tone={tone}><Icon aria-hidden="true" /><div>{title && <strong>{title}</strong>}{children}</div></aside>
}

/** A choice put to the reader. Picking one opens a note with the pick, so it leaves with the rest of their feedback. */
function Decision({ title, options = [], children }: { title: string; options?: { label: string; detail?: string }[]; children?: ReactNode }) {
  const { note } = useLt()
  const [picked, setPicked] = useState<string>()
  if (typeof title !== "string") fail("Decision", "needs a title")
  if (!Array.isArray(options) || options.some((item) => typeof item?.label !== "string")) fail("Decision", "options must be a list of { label, detail? }")
  return (
    <aside className="lt-callout" data-tone="decision">
      <Split aria-hidden="true" />
      <div><strong>{title}</strong>
      {children}
      {options.length > 0 && <div className="lt-options">{options.map((item) => (
        <button key={item.label} type="button" aria-pressed={picked === item.label} onClick={() => { setPicked(item.label); note({ id: "", label: `Decision: ${title}`, quote: item.label }) }}>
          <b>{item.label}</b>{item.detail && <span>{item.detail}</span>}
        </button>
      ))}</div>}</div>
    </aside>
  )
}

const textOf = (node: ReactNode): string => (typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "")

const heading = (Tag: "h1" | "h2" | "h3" | "h4") => function Heading({ children, ...rest }: ComponentProps<"h2">) {
  return <Tag {...rest}>{children}{rest.id && <NoteButton anchor={{ id: rest.id, label: textOf(children) || "this section" }} />}</Tag>
}

function Pre({ children }: ComponentProps<"pre">) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : undefined
  return <pre className="lt-pre" tabIndex={0}>{code ? <Highlighted text={textOf(code.children)} language={/language-(\S+)/.exec(code.className ?? "")?.[1]} /> : children}</pre>
}

// Cite is called and not mounted, so what it finds wrong still carries this anchor's place in the document.
const Anchor = ({ href = "", children, ...rest }: ComponentProps<"a">) =>
  href.startsWith("lt:") ? Cite({ ref: href, children: textOf(children) ? children : undefined }) : <a href={href} {...(/^https?:/.test(href) && { target: "_blank", rel: "noreferrer" })} {...rest}>{children}</a>

function Image(props: ComponentProps<"img">) {
  if (props.src?.startsWith("lt:")) fail("img", `an image cannot show the capture ${props.src}; use <Code>, <Diff> or <Chart>, or link to it`)
  return <img {...props} />
}

/** What a document can use without an import. Its own components win over these. */
export const components = {
  Cite: located(Cite), Waterfall: located(Waterfall), Chart: located(Chart), Diff: located(Diff), Code: located(Code), UndiscussedFiles: located(UndiscussedFiles), SystemMap: located(SystemMap),
  HtmlFrame: located(HtmlFrame), Html: located(HtmlFrame), Callout: located(Callout), Decision: located(Decision), StatusBadge: located(StatusBadge),
  h1: heading("h1"), h2: heading("h2"), h3: heading("h3"), h4: heading("h4"),
  a: Anchor,
  // Where the compiler sends an <a> or <img> whose address is computed.
  LtAnchor: located(Anchor), LtImage: located(Image),
  table: (props: ComponentProps<"table">) => <div className="lt-table" tabIndex={0}><table {...props} /></div>,
  pre: Pre,
}
