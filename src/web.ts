/*
  Finds what a page loads from the web as it opens. It reads only the places
  a browser loads from: a comment, a text, an alt or a link can quote any
  address. Code that puts an address together as it runs is out of reach.
*/

const isOnTheWeb = (address: string) => /^(?:https?:)?\/\/[^/]/i.test(address.trim())

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", "#39": "'", "#x27": "'", lt: "<", gt: ">" }
const decoded = (text: string) => text.replace(/&(amp|quot|apos|#39|#x27|lt|gt);/g, (_, name: string) => ENTITIES[name]!)

/** Comments, other strings and namespaces are matched so that nothing inside them is. */
const CSS = /\/\*[^]*?\*\/|@namespace[^;]*;|(?:\burl\(\s*|@import\s*)(?:"([^"]*)"|'([^']*)')|\burl\(\s*([^\s"')]+)|"[^"\\]*(?:\\[^][^"\\]*)*"|'[^'\\]*(?:\\[^][^'\\]*)*'/gi
const inCss = (css: string) => [...css.matchAll(CSS)].map(([, double, single, bare]) => double ?? single ?? bare ?? "")

/** A module it imports, or the source it gives an element. */
const JS = /\/\*[^]*?\*\/|(?<!:)\/\/[^\n]*|(?:\bfrom\s*|\bimport\s*\(?\s*|\.(?:src|poster)\s*=\s*)(["'`])(.*?)\1|"[^"\\]*(?:\\[^][^"\\]*)*"|'[^'\\]*(?:\\[^][^'\\]*)*'|`[^`\\]*(?:\\[^][^`\\]*)*`/g
const inJs = (js: string) => [...js.matchAll(JS)].map(([, , address]) => address ?? "")

const ATTRIBUTES = String.raw`(?:"[^"]*"|'[^']*'|[^'">])*`
const TAGS = new RegExp(String.raw`<!--[^]*?-->|<(script|style)\b(${ATTRIBUTES})>([^]*?)</\1\s*>|<([a-z][^\s/>]*)(${ATTRIBUTES})>`, "gi")
const ATTRIBUTE = /([^\s=/"'>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g

/** The addresses one attribute loads from. */
function inAttribute(tag: string, name: string, value: string, rel: string): string[] {
  if (name === "src" || name === "poster" || (name === "data" && tag === "object")) return [value]
  // A candidate is an address and then its size, and an address can hold a comma of its own.
  if (name === "srcset" || name === "imagesrcset") return value.split(/\s+|,(?=\s|(?:https?:)?\/\/)/i)
  if (name === "style") return inCss(value)
  if (name === "href" || name === "xlink:href") return ["image", "use", "feimage"].includes(tag) || (tag === "link" && /stylesheet|icon|preload|prefetch/i.test(rel)) ? [value] : []
  return []
}

function inHtml(html: string): string[] {
  return [...html.matchAll(TAGS)].flatMap(([, raw, rawAttributes, body, name, tagAttributes]) => {
    const tag = (raw ?? name)?.toLowerCase()
    if (!tag) return []
    const attributes = [...(rawAttributes ?? tagAttributes ?? "").matchAll(ATTRIBUTE)].map(([, key, double, single, bare]) => [key!.toLowerCase(), decoded(double ?? single ?? bare ?? "")] as const)
    const rel = attributes.find(([key]) => key === "rel")?.[1] ?? ""
    return [...attributes.flatMap(([key, value]) => inAttribute(tag, key, value, rel)), ...(tag === "style" ? inCss(body!) : tag === "script" ? inJs(body!) : [])]
  })
}

/** The addresses on the web that these documents and styles load from. */
export const webAssets = (html: string[], css: string): string[] => [...new Set([...html.flatMap(inHtml), ...inCss(css)].filter(isOnTheWeb).map((address) => address.trim()))]
