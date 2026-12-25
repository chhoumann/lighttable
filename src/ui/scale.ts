import { useLayoutEffect, useRef, useState } from "react"

const COLORS = 5

/** One chart token per name, in order of first appearance. Past five, names share a neutral: a repeated color would claim two things are one. */
export function colorsFor(names: readonly string[]): (name: string) => string {
  const order = [...new Set(names)]
  return (name) => {
    const at = order.indexOf(name)
    return at < (order.length > COLORS ? COLORS - 1 : COLORS) ? `var(--chart-${at + 1})` : "var(--muted-foreground)"
  }
}

/** Round axis values from at or below `min` to at or above `max`. */
export function ticks(min: number, max: number, count: number): number[] {
  const rough = (max - min || 1) / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].find((item) => item * power >= rough)! * power
  const first = Math.floor(min / step)
  return Array.from({ length: Math.ceil(max / step) - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
}

/** An element's width, before paint and as it changes. Node renders at `initial`. */
export function useWidth<T extends Element>(initial: number) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const measure = () => ref.current && setWidth(Math.max(160, Math.floor(ref.current.getBoundingClientRect().width)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}
