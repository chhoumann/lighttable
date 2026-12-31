import { useId, useState } from "react"
import { pointerKey, showValue } from "../model.ts"
import { act, Figure, fail, rowsOf, useLt, useSource } from "./context"
import { colorsFor, ticks, useWidth } from "./scale"

const compact = (value: number) => (Math.abs(value) >= 10_000 ? value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 }) : value.toLocaleString("en-US", { maximumFractionDigits: 2 }))
/** About how wide a label is at the chart's 12px. */
const textWidth = (text: string) => text.length * 6.8

/** What is drawn over each series after the first, so that its color is not all that tells it apart. There are as many as there are colors: past five, names share a neutral. */
const TEXTURES = ["", "M-2,2 L2,-2 M0,8 L8,0 M6,10 L10,6", "M-2,6 L2,10 M0,0 L8,8 M6,-2 L10,2", "M0,0 L8,8 M0,8 L8,0", "M2,0 V8 M6,0 V8"]

/** Bars from captured rows. Columns while every label fits under its own, sideways once one would not. */
export function Chart({ capture: name, type = "bar", xKey, yKey, title, pointer }: { capture: string; type?: "bar" | "stacked"; xKey: string; yKey: string | string[]; title?: string; pointer?: string }) {
  const { open } = useLt()
  const [ref, width] = useWidth<HTMLDivElement>(680)
  const [over, setOver] = useState<{ i: number; k: number }>()
  const { capture, status } = useSource("Chart", name)
  if (type !== "bar" && type !== "stacked") fail("Chart", `type must be bar or stacked, not "${type}"`)
  const keys = (Array.isArray(yKey) ? yKey : String(yKey ?? "").split(",")).map((key) => key.trim()).filter(Boolean)
  if (typeof xKey !== "string" || !keys.length) fail("Chart", "needs xKey and yKey")
  const { rows, at } = rowsOf("Chart", capture, "rows", pointer)
  if (!rows.length) fail("Chart", `capture "${capture.id}" has no rows`)
  const values = rows.map((row, i) => {
    if (row[xKey] === undefined) fail("Chart", `row ${i} of "${capture.id}" has no "${xKey}"`)
    return keys.map((key) => {
      const value = row[key]
      if (typeof value !== "number" || !Number.isFinite(value)) fail("Chart", `"${key}" in row ${i} of "${capture.id}" is not a number`)
      if (type === "stacked" && value < 0) fail("Chart", `"${key}" in row ${i} is negative, which a stack cannot show`)
      return value
    })
  })
  const labels = rows.map((row) => showValue(row[xKey]))
  const extents = type === "stacked" ? values.map((row) => row.reduce((sum, value) => sum + value, 0)) : values.flat()
  const marks = ticks(Math.min(0, ...extents), Math.max(0, ...extents), 4)
  const [low, high] = [marks[0]!, marks.at(-1)!]

  const widest = Math.max(...labels.map(textWidth))
  const gutter = Math.max(...marks.map((mark) => textWidth(compact(mark)))) + 12
  const upright = widest + 8 <= (width - gutter) / rows.length
  const perBand = type === "stacked" ? 1 : keys.length
  const left = upright ? gutter : Math.min(widest + 12, width * 0.4)
  const right = upright ? 0 : 48
  const band = upright ? (width - left) / rows.length : Math.max(26, perBand * 16 + 10)
  const length = upright ? 200 : width - left - right
  const thick = Math.min(24, (band - 8) / perBand - 2)
  const height = (upright ? length : band * rows.length) + 44
  const pos = (value: number) => ((value - low) / (high - low)) * length
  const fits = Math.floor((left - 12) / 6.8)
  const color = colorsFor(keys)
  const texture = useId()
  /** A shape in the color and the texture of a series. */
  const fill = (k: number, box: object) => <><rect {...box} fill={color(keys[k]!)} />{k > 0 && k < TEXTURES.length && <rect {...box} fill={`url(#${texture}${k})`} />}</>
  const swatch = (k: number) => <svg className="lt-swatch" width="12" height="12" aria-hidden="true">{fill(k, { width: 12, height: 12, rx: 2 })}</svg>

  const bars = rows.flatMap((_, i) => {
    let total = 0
    return keys.map((key, k) => {
      const value = values[i]![k]!
      const base = type === "stacked" ? total : 0
      total += value
      const [a, b] = [pos(Math.min(base, base + value)), pos(Math.max(base, base + value))]
      const across = band * i + (band - perBand * (thick + 2)) / 2 + (type === "stacked" ? 0 : k * (thick + 2))
      // A stack's segments part by a 2px gap in the surface color.
      const long = Math.max(value ? 1 : 0, b - a - (type === "stacked" && k < keys.length - 1 && value ? 2 : 0))
      return { i, k, key, value, end: b, box: upright ? { x: left + across, y: 16 + length - a - long, width: thick, height: long } : { x: left + a, y: 8 + across, width: long, height: thick } }
    })
  })

  const tip = over && bars.find((bar) => bar.i === over.i && bar.k === over.k)

  return (
    <Figure kind="chart" title={title ?? capture.label ?? keys.join(", ")} source={`lt:${capture.id}`} status={status}>
      <div className="lt-panel">
      {keys.length > 1 && <ul className="lt-legend">{keys.map((key, k) => <li key={key}>{swatch(k)}{key}</li>)}</ul>}
      <div ref={ref} className="lt-chart">
        <svg width={width} height={height} role="group" aria-label={title ?? `${keys.join(", ")} by ${xKey}`}>
          <defs>{keys.slice(1, TEXTURES.length).map((key, k) => <pattern key={key} id={`${texture}${k + 1}`} width="8" height="8" patternUnits="userSpaceOnUse"><path className="lt-texture" d={TEXTURES[k + 1]} /></pattern>)}</defs>
          {marks.map((mark) => upright
            ? <g key={mark}><line x1={left} x2={width} y1={16 + length - pos(mark)} y2={16 + length - pos(mark)} data-zero={mark === 0 || undefined} /><text x={left - 8} y={20 + length - pos(mark)} textAnchor="end">{compact(mark)}</text></g>
            : <g key={mark}><line y1={4} y2={height - 28} x1={left + pos(mark)} x2={left + pos(mark)} data-zero={mark === 0 || undefined} /><text x={left + pos(mark)} y={height - 10} textAnchor="middle">{compact(mark)}</text></g>)}
          {labels.map((label, i) => upright
            ? <text key={i} x={left + band * (i + 0.5)} y={height - 8} textAnchor="middle">{label}</text>
            : <text key={i} x={left - 8} y={12 + band * (i + 0.5)} textAnchor="end"><title>{label}</title>{label.length > fits ? `${label.slice(0, fits - 2)}..` : label}</text>)}
          {bars.map((bar) => (
            // Closing the evidence gives focus back to the bar, which lights it only for the keyboard.
            <g key={`${bar.i}-${bar.k}`} className="lt-mark" data-bar={bar.key} aria-label={`${labels[bar.i]}, ${bar.key}: ${showValue(bar.value)}. Open the source`} data-dim={(over && (over.i !== bar.i || over.k !== bar.k)) || undefined} onPointerEnter={() => setOver(bar)} onPointerLeave={() => setOver(undefined)} onFocus={(event) => event.currentTarget.matches(":focus-visible") && setOver(bar)} onBlur={() => setOver(undefined)} {...act((from) => open(`lt:${capture.id}#${at}${pointerKey(bar.i)}${pointerKey(bar.key)}`, from))}>
              {/* The whole band is the target, so a short bar is as easy to hit as a long one. */}
              {type === "bar" && <rect className="lt-hit" {...(upright ? { x: bar.box.x - 1, y: 16, width: thick + 2, height: length } : { x: left, y: bar.box.y - 1, width: length, height: thick + 2 })} />}
              {fill(bar.k, { ...bar.box, rx: Math.min(3, bar.box.width / 2, bar.box.height / 2) })}
              {type === "bar" && keys.length === 1 && (upright
                ? rows.length <= 16 && <text className="lt-value" x={bar.box.x + thick / 2} y={bar.box.y - 5} textAnchor="middle">{compact(bar.value)}</text>
                : <text className="lt-value" x={left + bar.end + 6} y={bar.box.y + thick / 2 + 4}>{compact(bar.value)}</text>)}
            </g>
          ))}
        </svg>
        {tip && <div className="lt-tip" style={{ left: Math.min(width - 70, Math.max(70, tip.box.x + tip.box.width / 2)), top: tip.box.y }}><span>{labels[tip.i]}</span>{swatch(tip.k)}{tip.key}<b>{showValue(tip.value)}</b></div>}
      </div>
      </div>
    </Figure>
  )
}
