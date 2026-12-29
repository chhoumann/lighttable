import { createRoot } from "react-dom/client"
import { runtime } from "./runtime"
import { Shell } from "./Shell"
import "./fonts.css"
import "./tokens.css"
import "./app.css"
import "./atlas.css"

globalThis.Lighttable = {
  ...runtime,
  mount(Document, bundle) {
    const render = () => createRoot(document.getElementById("root")!).render(<Shell bundle={bundle} document={Document} />)
    // The page is blank until this runs, so waiting briefly for its fonts costs nothing and saves a reflow under the reader.
    const fonts = ["16px 'Inter Variable'", "16px 'JetBrains Mono Variable'"].map((font) => document.fonts.load(font))
    void Promise.race([Promise.allSettled(fonts), new Promise((resolve) => setTimeout(resolve, 400))]).then(render)
  },
}
