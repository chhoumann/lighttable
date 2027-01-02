import { renderToStaticMarkup } from "react-dom/server"
import { LtContext } from "./context"
import { runtime } from "./runtime"
import { Article } from "./Shell"

interface Rendered {
  markup: string
  /** The HTML of each sandboxed frame, which the markup leaves to the browser. */
  frames: string[]
}

/** Runs a document's script in Node as a page would, and renders it once: what throws here would have thrown for a reader. */
export function render(script: string): Rendered {
  const rendered: Rendered = { markup: "", frames: [] }
  const mount: (typeof globalThis.Lighttable)["mount"] = (Document, bundle) => {
    rendered.markup = renderToStaticMarkup(<LtContext value={{ bundle, open() {}, note() {}, frame: (html) => rendered.frames.push(html) }}><Article document={Document} /></LtContext>)
  }
  new Function("Lighttable", script)({ ...runtime, mount })
  return rendered
}
