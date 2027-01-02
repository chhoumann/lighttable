import path from "node:path"
import type { Plugin } from "vite"
import { publishable } from "./capture.ts"
import { BuildError, leaksInFile } from "./resolve.ts"

/*
  Bundles a document that imports components of its own. Whatever they bring
  in is published with the page, so each file answers to the same rules as
  the document: it is in the document folder, and holds no secret. Packages
  are their own authors' business.

  Nothing here reads the source for references: any reading of CSS or
  JavaScript but the bundler's own can be led astray by a comment or an
  escape. The files come from the steps that open them, as they do.
*/

export interface Bundled {
  js: string
  css: string
  /** What could not travel in the script or the stylesheet, by name. */
  files: Map<string, Uint8Array | string>
}

/** Vite hands these to another program, which reads files of its own. */
const PREPROCESSED = /\.(?:s[ac]ss|less|styl(?:us)?|pcss|postcss|sss)$/i
/** The steps of Vite that publish files which are no modules: what a stylesheet imports, composes or shows, and new URL(...). */
const REPORTING = ["vite:css", "vite:asset-import-meta-url"]

type Transform = (this: { addWatchFile(file: string): void }, ...args: unknown[]) => unknown

/**
 * Tells `inspect` of every file a bundle opens: each module as it loads, and what the steps above ask to have watched,
 * which is their own full account of what they read. A step that is gone would leave a hole, so that stops the build.
 */
function reporter(inspect: (file: string) => void): Plugin {
  return {
    name: "lighttable:published",
    enforce: "pre",
    load(id) {
      if (path.isAbsolute(id)) inspect(id.split("?", 1)[0]!)
    },
    configResolved({ plugins }) {
      for (const name of REPORTING) {
        const step = plugins.find((plugin) => plugin.name === name)?.transform as { handler: Transform } | undefined
        if (!step) throw new Error(`This version of Vite has no ${name} step to ask which files it reads`)
        const { handler } = step
        step.handler = function (...args) {
          const watched = (file: string) => {
            inspect(file)
            this.addWatchFile(file)
          }
          return handler.apply(new Proxy(this, {
            get: (target, key) => {
              const value = Reflect.get(target, key, target)
              return key === "addWatchFile" ? watched : typeof value === "function" ? value.bind(target) : value
            },
          }), args)
        }
      }
    },
  }
}

/** Bundles the compiled document into a script that leaves it in `Lighttable.document`. */
export async function bundleDocument(entry: string, code: string): Promise<Bundled> {
  // Only a document with imports needs a bundler, so only one waits for it to load.
  const { build } = await import("vite")
  const START = "\0lighttable:start"
  const doc = path.dirname(entry)
  const problems = new Set<string>()
  const seen = new Set([entry])
  const inspect = (file: string) => {
    if (seen.has(file) || file.includes("/node_modules/")) return
    seen.add(file)
    const name = path.relative(doc, file)
    const found = publishable(doc, file)
    if ("problem" in found) {
      if (found.problem === "outside") problems.add(`${name} is outside the document folder, so the page cannot publish it`)
      return
    }
    if (PREPROCESSED.test(file)) problems.add(`${name} needs a preprocessor, which a build does not run; write plain CSS, which nests too`)
    for (const leak of leaksInFile(found.file, name)) problems.add(leak)
  }
  const result = await build({
    configFile: false,
    root: doc,
    base: "./",
    publicDir: false,
    logLevel: "silent",
    // Vite would write any VITE_ variable a component names into the page, from the shell or a .env file.
    envDir: false,
    envPrefix: [],
    css: { postcss: { plugins: [{
      postcssPlugin: "lighttable:published",
      OnceExit(root) {
        root.walk((node) => {
          if (node.source?.input.file) inspect(node.source.input.file)
        })
      },
    }] } },
    define: { "process.env.NODE_ENV": '"production"' },
    oxc: { jsx: { runtime: "automatic", development: false } },
    plugins: [{
      name: "lighttable:document",
      enforce: "pre",
      // The document keeps its own path, so its imports resolve beside it.
      resolveId: (id) => (id === START || id === entry ? id : undefined),
      load: (id) => (id === START ? { code: `import Document from ${JSON.stringify(entry)}\nLighttable.document = Document`, moduleType: "js" as const } : id === entry ? { code, moduleType: "js" as const } : undefined),
    }, reporter(inspect)],
    worker: { plugins: () => [reporter(inspect)] },
    build: {
      write: false,
      target: "es2023",
      cssCodeSplit: false,
      // Assets travel in the script or the stylesheet.
      assetsInlineLimit: (file) => (inspect(file), true),
      // A plain name, because CSS and JavaScript each write a space or a bracket in their own way.
      rolldownOptions: { input: START, external: ["react", "react-dom", "react/jsx-runtime"], output: { format: "iife", assetFileNames: "asset-[hash][extname]", globals: { react: "Lighttable.React", "react-dom": "Lighttable.ReactDOM", "react/jsx-runtime": "Lighttable.jsx" } } },
    },
  }).catch((error: Error) => {
    // A file Vite could not read or run may be one it should never have reached, and that says more.
    throw new BuildError(problems.size ? [...problems].join("\n") : `${path.basename(entry)}: its imports do not bundle: ${error.message.trim().split("\n").slice(0, 4).join(" ")}`)
  })
  if (!("output" in result)) throw new Error("Expected one bundle")
  const [script, ...rest] = result.output
  // And from the other end: whatever came out beside the script and the styles names the file it was.
  for (const file of rest) if (file.type === "asset" && !file.fileName.endsWith(".css")) for (const name of file.originalFileNames) inspect(path.resolve(doc, name))
  if (problems.size) throw new BuildError([...problems].join("\n"))
  const files = new Map(rest.map((file) => [file.fileName, file.type === "asset" ? file.source : file.code]))
  const styles = [...files.keys()].find((name) => name.endsWith(".css"))
  const css = styles ? String(files.get(styles)) : ""
  if (styles) files.delete(styles)
  return { js: script.code, css, files }
}
