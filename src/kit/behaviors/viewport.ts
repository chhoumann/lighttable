import { createViewport, css, definePrimitive, live } from "@ui-sdk/core"

/*
  A pan and zoom surface built from @ui-sdk/core's createViewport. The root
  is the frame and the world holds everything drawn on it; one transform on
  the world moves it all. Dragging empty space pans, Ctrl or Cmd with the
  wheel (and a trackpad pinch) zooms, and +, - and 0 work while the frame has
  focus. A plain wheel is left to the page, so a canvas in a long review
  never traps scrolling. Touch works the same way: one finger scrolls the
  page past the canvas, and two fingers pan and pinch the drawing.
*/

/** Touches down on each canvas, kept until a second finger makes them a gesture of the drawing's. */
const touches = new WeakMap<Element, Map<number, PointerEvent>>()
const touchesOn = (el: Element) => {
  if (!touches.has(el)) touches.set(el, new Map())
  return touches.get(el)!
}

export const canvasViewport = definePrimitive({
  name: "canvas",
  state: () => ({ viewport: { x: 0, y: 0, zoom: 1 } }),
  live: ["viewport"],
  api: (context) => ({
    viewport: createViewport(context, {
      key: "viewport",
      surface: () => context.element("root"),
      minZoom: () => 0.15,
      maxZoom: () => 3,
      message: (zoom) => `Zoom ${Math.round(zoom * 100)} percent`,
    }),
  }),
  slots: (slot) => ({
    root: slot({
      attrs: () => ({
        tabindex: "0",
        style: css({ position: "relative", overflow: "clip", "touch-action": "pan-x pan-y" }),
      }),
      on: {
        wheel: (event, { api }) => {
          const wheel = event as WheelEvent
          if (wheel.ctrlKey || wheel.metaKey) api.viewport.wheel(wheel)
        },
        pointerdown: (event, { el, api }) => {
          const pointer = event as PointerEvent
          if (pointer.pointerType === "touch") {
            const down = touchesOn(el!).set(pointer.pointerId, pointer)
            if (down.size === 2) for (const each of down.values()) api.viewport.pointerdown(each)
            return
          }
          const target = event.target as HTMLElement
          if (target === el || target.closest("[data-canvas-pan]")) api.viewport.pointerdown(pointer)
        },
        pointerup: (event, { el }) => touchesOn(el!).delete((event as PointerEvent).pointerId),
        pointercancel: (event, { el }) => touchesOn(el!).delete((event as PointerEvent).pointerId),
        // Two fingers belong to the drawing, so the page must not scroll under them.
        touchmove: (event) => {
          if ((event as TouchEvent).touches.length > 1) event.preventDefault()
        },
        keydown: (event, { el, api }) => {
          if (event.target === el) api.viewport.keydown(event as KeyboardEvent)
        },
      },
    }),
    world: slot({
      attrs: () => ({ style: css({ position: "absolute", left: "0", top: "0", "transform-origin": "0 0" }) }),
      live: live((state, { api }) => ({ style: api.viewport.style(state) })),
    }),
  }),
})
