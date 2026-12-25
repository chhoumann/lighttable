import { renderToStaticMarkup } from "react-dom/server"
import { LtContext } from "./context"
import { runtime } from "./runtime"
import { Article } from "./Shell"

/** Runs a document's script in Node as a page would, and renders it once: what throws here would have thrown for a reader. */
export function render(script: string): string {
  let html = ""
  const mount: (typeof globalThis.Lighttable)["mount"] = (Document, bundle) => {
    html = renderToStaticMarkup(<LtContext value={{ bundle, open() {}, note() {} }}><Article document={Document} /></LtContext>)
  }
  new Function("Lighttable", script)({ ...runtime, mount })
  return html
}
