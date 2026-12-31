import { X } from "lucide-react"
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from "react"
import { claimsOf, Inspector, listOf, Prose, Refs, useInspected, type Claim, type RefsProp } from "./atlas"
import { act, Figure, fail, useLt } from "./context"
import { textWidth, wrapText } from "./measure.ts"
import { useWidth } from "./scale"

interface Actor {
  id: string
  label?: string
  /** A quieter line, such as where it runs. */
  sub?: string
}

interface Message {
  from: string
  to: string
  label: string
  /** An answer to an earlier message, drawn dashed. */
  reply?: boolean
  /** It turns something down. */
  refused?: boolean
  detail?: ReactNode
  refs?: RefsProp
}

interface Frame {
  /** What the branches are: one of several ways (alt), a step that may not happen (opt), or one that repeats (loop). */
  frame: "alt" | "opt" | "loop"
  branches: { when: string; steps: Step[] }[]
}

interface Aside {
  note: string
  /** The actors it is about. Everyone, when left out. */
  over?: string[]
}

type Step = Message | Frame | Aside

type Sent = Message & { number: number; claims: Claim[] }
type Checked = Sent | { frame: Frame["frame"]; branches: { when: string; steps: Checked[] }[] } | Aside

const LINE = 17
const SIZE = 13
/** Under this a column is too narrow for a label to read, and the steps become a list. */
const NARROWEST = 148
const WIDEST = 300
const BETWEEN = 20

/** Who says what to whom, in order. Messages are numbered through every branch, and one with more to say opens. */
export function SequenceDiagram({ title, actors: given, steps: listed }: { title?: string; actors: Actor[]; steps: Step[] }) {
  const { bundle } = useLt()
  const [box, width] = useWidth<HTMLDivElement>(1200)
  const { picked, pick, close, trigger } = useInspected<number>()
  const actors = listOf("SequenceDiagram", "actors", given, ["id"]).map((actor) => ({ ...actor, label: actor.label ?? actor.id }))
  if (actors.length < 2) fail("SequenceDiagram", "needs at least two actors: a list of { id, label? }")
  const sent: Sent[] = []
  const known = (id: string, where: string) => actors.some((actor) => actor.id === id) || fail("SequenceDiagram", `${where} names "${id}", which is not an actor`)
  const check = (steps: Step[], path: string): Checked[] => listOf("SequenceDiagram", path, steps).map((step, i): Checked => {
    const where = `${path}[${i}]`
    if ("frame" in step) {
      if (!["alt", "opt", "loop"].includes(step.frame)) fail("SequenceDiagram", `${where}.frame must be alt, opt or loop, not "${step.frame}"`)
      return { frame: step.frame, branches: listOf("SequenceDiagram", `${where}.branches`, step.branches, ["when", "steps"]).map((branch, k) => ({ when: branch.when, steps: check(branch.steps, `${where}.branches[${k}].steps`) })) }
    }
    if ("note" in step) {
      for (const id of step.over ?? []) known(id, where)
      return step
    }
    if (typeof step.label !== "string") fail("SequenceDiagram", `${where} needs { from, to, label }, { frame, branches } or { note }`)
    known(step.from, where)
    known(step.to, where)
    const message = { ...step, number: sent.length + 1, claims: claimsOf(bundle, "SequenceDiagram", `${where} "${step.label}"`, step.refs) }
    sent.push(message)
    return message
  })
  const steps = check(listed, "steps")
  if (!sent.length) fail("SequenceDiagram", "needs steps: a list of { from, to, label }")
  const labelOf = (id: string) => actors.find((actor) => actor.id === id)!.label
  const message = sent.find((item) => item.number === picked)
  // The room between two actors falls away at both ends, so the outer ones stand flush with the figure.
  const column = Math.min(WIDEST, (width + BETWEEN) / actors.length)
  /** What makes a message a button, when it has more to say. */
  const opens = (item: Sent) => (item.detail || item.claims.length ? act((from) => pick(item.number, from)) : undefined)
  const panel = message && (
    <Inspector title={`${message.number}. ${message.label}`} docked trigger={trigger} close={close} meta={<>{labelOf(message.from)} to {labelOf(message.to)}</>}>
      {message.detail && <p><Prose>{message.detail}</Prose></p>}
      <Refs claims={message.claims} />
    </Inspector>
  )
  const props = { actors, steps, labelOf, opens, picked, panel }
  return (
    <Figure kind="sequence" title={title} wide="canvas">
      <div ref={box}>{column >= NARROWEST ? <Lanes {...props} width={width} column={column} name={title ?? "Sequence"} /> : <Listed {...props} />}</div>
    </Figure>
  )
}

interface Drawing {
  actors: (Actor & { label: string })[]
  steps: Checked[]
  labelOf: (id: string) => string
  opens: (item: Sent) => ReturnType<typeof act> | undefined
  picked: number | undefined
  /** More about the picked step. It opens right under it, and the steps after it make room. */
  panel: ReactNode
}

const PANEL = 620

function Lanes({ actors, steps, opens, picked, panel, width, column, name }: Drawing & { width: number; column: number; name: string }) {
  const [arrow, cross] = [useId(), useId()]
  const slot = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    if (!slot.current) return
    const observer = new ResizeObserver(() => slot.current && setRoom(slot.current.offsetHeight))
    setRoom(slot.current.offsetHeight)
    observer.observe(slot.current)
    return () => observer.disconnect()
  }, [picked])
  let opened: { top: number; left: number } | undefined
  const left = (width - column * actors.length) / 2
  const at = (id: string) => left + column * (actors.findIndex((actor) => actor.id === id) + 0.5)
  const edge = actors.at(-1)!.id
  const heads = actors.map((actor) => ({ actor, lines: wrapText(actor.label, column - 44, 13), subs: actor.sub ? wrapText(actor.sub, column - 44, 12) : [] }))
  const tall = Math.max(...heads.map(({ lines, subs }) => 20 + lines.length * 18 + subs.length * 16))

  /** How far to each side a step reaches, so a frame can hold it. */
  const reach = (step: Checked): [number, number] => {
    if ("frame" in step) {
      const inside = step.branches.flatMap((branch) => branch.steps.map(reach))
      return [Math.min(...inside.map(([low]) => low)) - 12, Math.max(...inside.map(([, high]) => high)) + 12]
    }
    if ("note" in step) return over(step)
    const [from, to] = [at(step.from), at(step.to)]
    if (from === to) return step.from === edge ? [from - column + 30, from + 18] : [from - 18, from + column - 30]
    return [Math.min(from, to) - 18, Math.max(from, to) + 18]
  }
  const over = ({ over }: Aside): [number, number] => {
    const ids = over?.length ? over : actors.map((actor) => actor.id)
    const wing = column / 2 - 26
    return [Math.min(...ids.map(at)) - wing, Math.max(...ids.map(at)) + wing]
  }

  const frames: ReactNode[] = []
  const marks: ReactNode[] = []
  let y = 22
  const draw = (step: Checked, depth: number) => {
    const key = marks.length + frames.length
    if ("frame" in step) {
      const [low, high] = reach(step)
      const top = y
      const slot = frames.push(null) - 1
      const parts: ReactNode[] = []
      const kind = textWidth(step.frame, 12) + 14
      step.branches.forEach((branch, i) => {
        const start = low + 12 + (i ? 0 : kind + 8)
        const lines = wrapText(branch.when, high - start - 12, 13)
        const deep = lines.length * 16 + 15
        // A bar of its own, so no lifeline runs through what it says.
        parts.push(<path key={`b${i}`} className="lt-branch" d={i ? `M${low},${y} H${high} v${deep} H${low} z` : `M${low},${y + deep} v${10 - deep} a10,10 0 0 1 10,-10 H${high - 10} a10,10 0 0 1 10,10 v${deep - 10} z`} />, <text key={`t${i}`} className="lt-when">{lines.map((line, k) => <tspan key={k} x={start} y={y + 20 + k * 16}>{line}</tspan>)}</text>)
        y += deep + 12
        for (const inner of branch.steps) draw(inner, depth + 1)
        y += 6
      })
      frames[slot] = <g key={key} className="lt-frame" data-depth={depth % 2}><rect x={low} y={top} width={high - low} height={y - top} rx="10" /></g>
      marks.push(<g key={`f${key}`} className="lt-frame-text" data-depth={depth % 2}>{parts}<rect className="lt-kind" x={low + 8} y={top + 6} width={kind} height="19" rx="5" /><text className="lt-frame-kind" x={low + 8 + kind / 2} y={top + 19.5} textAnchor="middle">{step.frame}</text></g>)
      y += 16
      return
    }
    if ("note" in step) {
      const [low, high] = over(step)
      const lines = wrapText(step.note, high - low - 28, 13)
      marks.push(<g key={key} className="lt-aside"><rect x={low} y={y} width={high - low} height={lines.length * LINE + 16} rx="8" /><text>{lines.map((line, i) => <tspan key={i} x={low + 14} y={y + 21 + i * LINE}>{line}</tspan>)}</text></g>)
      y += lines.length * LINE + 30
      return
    }
    const [from, to] = [at(step.from), at(step.to)]
    const self = from === to
    // The last actor has no column to its right, so its own step loops to the left.
    const side = self ? (step.from === edge ? -1 : 1) : Math.sign(to - from)
    const lines = wrapText(step.label, self ? column - 80 : Math.abs(to - from) - 44, SIZE)
    const line = self ? y + 12 : y + lines.length * LINE + 6
    const d = self ? `M${from + side * 10},${line} h${side * 22} a6,6 0 0 ${side > 0 ? 1 : 0} ${side * 6},6 v8 a6,6 0 0 ${side > 0 ? 1 : 0} ${side * -6},6 h${side * -27}` : `M${from + side * 10},${line} H${to - side * 1}`
    const [x, anchor] = self ? [from + side * 48, side > 0 ? "start" : "end"] as const : [(from + to) / 2 + side * 5, "middle"] as const
    const top = self ? line + 14 - ((lines.length - 1) * LINE) / 2 : y + 12
    const wide = Math.max(...lines.map((text) => textWidth(text, SIZE)))
    const act = opens(step)
    marks.push(
      <g key={key} className="lt-message" data-step={step.number} data-reply={step.reply || undefined} data-refused={step.refused || undefined} data-claim={step.claims[0]?.status} data-cited={step.claims.length > 0 || undefined} data-picked={picked === step.number || undefined} data-depth={depth % 2} aria-label={`${step.number}. ${step.from} to ${step.to}: ${step.label}${step.refused ? ", refused" : ""}`} {...(act ?? { role: "img" })}>
        <rect className="lt-hit" x={self ? Math.min(from, from + side * (52 + wide)) : Math.min(from, to)} y={top - 14} width={self ? 52 + wide : Math.abs(to - from)} height={Math.max(line + 11, top + (lines.length - 1) * LINE + 6) - top + 14} />
        <path className="lt-line" d={d} markerEnd={`url(#${step.refused ? cross : arrow})`} />
        <rect className="lt-chip" x={anchor === "middle" ? x - wide / 2 - 4 : anchor === "end" ? x - wide - 4 : x - 4} y={top - 13} width={wide + 8} height={lines.length * LINE + 1} />
        <text textAnchor={anchor}>{lines.map((text, i) => <tspan key={i} x={x} y={top + i * LINE}>{text}</tspan>)}</text>
        <circle cx={from} cy={line} r="10" /><text className="lt-number" x={from} y={line + 4} textAnchor="middle">{step.number}</text>
      </g>,
    )
    y = self ? Math.max(line + 20, top + (lines.length - 1) * LINE + 6) + 16 : line + 20
    if (picked !== step.number || !panel) return
    opened = { top: y, left: Math.max(0, Math.min(width - PANEL, (from + to - PANEL) / 2)) }
    y += room + 20
  }
  steps.forEach((step) => draw(step, 0))
  const bottom = y
  return (
    <div className="lt-lanes" style={{ "--width": `${width}px` } as CSSProperties}>
    {/* Who is who stays in view, however long the exchange. */}
    <div className="lt-actors"><svg className="lt-sequence" width={width} height={tall + 8} role="group" aria-label={`Who takes part in ${name}`}>{heads.map(({ actor, lines, subs }) => {
      const top = (tall - lines.length * 18 - subs.length * 16) / 2 + 13.5
      return <g key={actor.id} className="lt-actor" data-actor={actor.id}><rect x={at(actor.id) - column / 2 + BETWEEN / 2} y="0.5" width={column - BETWEEN} height={tall - 1} rx="8" /><text textAnchor="middle">{lines.map((line, i) => <tspan key={i} x={at(actor.id)} y={top + i * 18}>{line}</tspan>)}{subs.map((line, i) => <tspan key={`s${i}`} className="lt-sub" x={at(actor.id)} y={top + lines.length * 18 + i * 16 - 1}>{line}</tspan>)}</text></g>
    })}</svg></div>
    <svg className="lt-sequence" width={width} height={bottom} viewBox={`0 0 ${width} ${bottom}`} role="group" aria-label={name}>
      <defs><marker id={arrow} viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0.8 L7.5,4 L0,7.2 z" fill="context-stroke" /></marker><marker id={cross} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse"><path d="M1.5,1.5 L8.5,8.5 M8.5,1.5 L1.5,8.5" fill="none" stroke="context-stroke" strokeWidth="1.8" strokeLinecap="round" /></marker></defs>
      {frames}
      {actors.map((actor) => <line key={actor.id} className="lt-lifeline" x1={at(actor.id)} x2={at(actor.id)} y1={0} y2={bottom} />)}
      {marks}
    </svg>
    {opened && <div ref={slot} className="lt-step-panel" style={{ top: opened.top + tall + 16, left: opened.left, width: PANEL }}>{panel}</div>}
    </div>
  )
}

/** The same steps where lifelines have no room: each says who speaks to whom. */
function Listed({ steps, labelOf, opens, picked, panel }: Drawing) {
  const draw = (step: Checked, key: number): ReactNode => {
    if ("frame" in step) return <li key={key} className="lt-step-frame">{step.branches.map((branch, i) => <div key={i}><div className="lt-step-when">{!i && <b>{step.frame}</b>}{branch.when}</div><ol>{branch.steps.map(draw)}</ol></div>)}</li>
    if ("note" in step) return <li key={key} className="lt-step-note">{step.note}</li>
    const act = opens(step)
    return (
      <li key={key}>
        <div className="lt-step" data-step={step.number} data-refused={step.refused || undefined} data-claim={step.claims[0]?.status} data-cited={step.claims.length > 0 || undefined} data-picked={picked === step.number || undefined} {...act}>
          <span className="lt-step-number">{step.number}</span>
          <div><small>{labelOf(step.from)} {step.from === step.to ? "" : <>{step.reply ? "answers" : "to"} {labelOf(step.to)}</>}</small><div className="lt-step-label">{step.refused && <X aria-label="Refused:" />}{step.label}</div></div>
        </div>
        {picked === step.number && panel}
      </li>
    )
  }
  return <ol className="lt-steps">{steps.map(draw)}</ol>
}
