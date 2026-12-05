import { createViewport, css, definePrimitive, live } from "@ui-sdk/core"

/*
  A pan and zoom surface built from @ui-sdk/core's createViewport. The root
  is the frame and the world holds everything drawn on it; one transform on
  the world moves it all. Dragging empty space pans, Ctrl or Cmd with the
  wheel (and a trackpad pinch) zooms, and +, - and 0 work while the frame has
  focus. A plain wheel is left to the page, so a canvas in a long review
  never traps scrolling.
*/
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
        style: css({ position: "relative", overflow: "clip", "touch-action": "none" }),
      }),
      on: {
        wheel: (event, { api }) => {
          const wheel = event as WheelEvent
          if (wheel.ctrlKey || wheel.metaKey) api.viewport.wheel(wheel)
        },
        pointerdown: (event, { el, api }) => {
          const target = event.target as HTMLElement
          if (target === el || target.closest("[data-canvas-pan]")) api.viewport.pointerdown(event as PointerEvent)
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
