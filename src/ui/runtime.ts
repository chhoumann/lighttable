import * as React from "react"
import * as ReactDOM from "react-dom"
import * as jsx from "react/jsx-runtime"
import type { Bundle } from "../model.ts"
import type { Content } from "./context"

declare global {
  /** What app.js gives a document's script: the page's one copy of React, and a place to put the document. */
  var Lighttable: typeof runtime & { mount(document: Content, bundle: Bundle): void }
}

export const runtime = { React, ReactDOM, jsx }
