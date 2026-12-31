import { CircleAlert, Info, TriangleAlert } from "lucide-react"
import { isValidElement, type ComponentProps, type ReactNode } from "react"
import { IMAGE_ADDRESSES, imageAddress, nameOf, showValue } from "../model.ts"
import { Chart } from "./Chart"
import { Code, Diff, Highlighted, UndiscussedFiles } from "./code"
import { act, fail, InlineCode, located, NoteButton, StatusBadge, useClaim, useLt } from "./context"
import { ConceptCallout } from "./ConceptCallout"
import { HtmlFrame } from "./HtmlFrame"
import { ImageFigure, MarkdownImage, Zoom } from "./Zoom"
import { OnePageModel } from "./OnePageModel"
import { SchemaView } from "./SchemaView"
import { SequenceDiagram } from "./SequenceDiagram"
import { StateMachine } from "./StateMachine"
import { SystemMap } from "./SystemMap"
import { TrustMatrix } from "./TrustMatrix"
import { Waterfall } from "./Waterfall"

/** A claim in running text. With no label it shows the exact captured value, so the number cannot drift from its source. After a replay that moved it, the newer value leads and the captured one follows. */
function Cite({ ref: source, label, children }: { ref: string; label?: ReactNode; children?: ReactNode }) {
  const { open } = useLt()
  if (typeof source !== "string") fail("Cite", 'needs ref="lt:<captureId>"')
  const { ref, capture, value, status, after } = useClaim(source)
  const own = label ?? children
  const text = own ?? (value === undefined ? nameOf(capture) : showValue(value).slice(0, 120))
  const failed = value === undefined && capture.kind === "cmd" && capture.exitCode !== (capture.expectExit ?? 0)
  const now = status === "changed" && after !== undefined && typeof after !== "object" ? showValue(after).slice(0, 40) : undefined
  const aside = failed ? `exit ${capture.exitCode}` : now === undefined ? (status === "fresh" ? undefined : status) : own ? `now ${now}` : `from ${String(text)}`
  return (
    <span className="lt-cite" data-ref={source} data-claim={status} title={`${ref.pointer ?? (ref.lines ? `lines ${ref.lines.join("-")}` : "whole capture")} of ${capture.id}`} {...act((from) => open(source, from))}>
      <span>{own ? text : (now ?? text)}</span>{aside && <span className="lt-from" data-status={status}> ({aside})</span>}
    </span>
  )
}

const TONES = { info: Info, warn: TriangleAlert, danger: CircleAlert }

function Callout({ tone = "info", title, children }: { tone?: "info" | "warn" | "danger"; title?: string; children?: ReactNode }) {
  const Icon = TONES[tone] ?? fail("Callout", `tone must be info, warn or danger, not "${tone}"`)
  return <aside className="lt-callout" data-tone={tone}><Icon aria-hidden="true" /><div>{title && <strong>{title}</strong>}{children}</div></aside>
}

/** The words of what is drawn, among them the ones that stand for an image. */
const textOf = (node: ReactNode): string => (typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : isValidElement<{ children?: ReactNode; src?: string; alt?: string }>(node) ? (node.props.src ? node.props.alt || "image" : textOf(node.props.children)) : "")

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

/** An <img> whose address is computed. A build copies the files a document names, and it cannot see the name of this one. */
function Image(props: ComponentProps<"img">) {
  const { src } = props
  if (src?.startsWith("lt:")) fail("img", `an image cannot show the capture ${src}; use <Code>, <Diff> or <Chart>, or link to it`)
  // What an imported file becomes.
  if (/^data:/i.test(src ?? "") && !imageAddress(src!)) fail("img", `${src!.slice(0, 40)} is not an image a page can show: that is a PNG, JPEG, WebP, GIF or SVG, from an imported file, ${IMAGE_ADDRESSES}`)
  if (src && !src.startsWith("blob:") && !imageAddress(src)) fail("img", `no build can find the file of the computed address ${src.slice(0, 80)}; write it out as src="...", or import the file and use that`)
  return <img {...props} />
}

/** What a document can use without an import. Its own components win over these. */
export const components = {
  Cite: located(Cite), Waterfall: located(Waterfall), Chart: located(Chart), Diff: located(Diff), Code: located(Code), UndiscussedFiles: located(UndiscussedFiles), SystemMap: located(SystemMap),
  OnePageModel: located(OnePageModel), TrustMatrix: located(TrustMatrix), SequenceDiagram: located(SequenceDiagram), StateMachine: located(StateMachine), SchemaView: located(SchemaView), ConceptCallout: located(ConceptCallout),
  HtmlFrame: located(HtmlFrame), Html: located(HtmlFrame), Callout: located(Callout), StatusBadge: located(StatusBadge),
  h1: heading("h1"), h2: heading("h2"), h3: heading("h3"), h4: heading("h4"),
  a: Anchor,
  // Where the compiler sends an <a> or <img> whose address is computed.
  LtAnchor: located(Anchor), LtImage: located(Image),
  // And an image written in Markdown: on a line of its own, in a sentence, and in a link.
  LtFigure: ImageFigure, LtZoom: Zoom, LtPicture: MarkdownImage,
  table: (props: ComponentProps<"table">) => <div className="lt-table" tabIndex={0}><table {...props} /></div>,
  pre: Pre,
  code: InlineCode,
}
