import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { webAssets } from "../src/web.ts"

const html = (text: string) => webAssets([text], "")
const css = (text: string) => webAssets([], text)

describe("what a page loads from the web", () => {
  test("every attribute a browser loads from, in either kind of quote or none", () => {
    for (const [text, ...expected] of [
      ['<img src="https://a.example/foo_(bar).png">', "https://a.example/foo_(bar).png"],
      ["<img src='//cdn.example/a.png'>", "//cdn.example/a.png"],
      ["<IMG SRC=HTTP://a.example/a.png>", "HTTP://a.example/a.png"],
      ['<img alt="a > b" src="https://a.example/?a=1&amp;b=2">', "https://a.example/?a=1&b=2"],
      ['<img src="a.png" srcset="a.png 1x, https://a.example/w_1,h_2.png 2x,//b.example/b.png 3x">', "https://a.example/w_1,h_2.png", "//b.example/b.png"],
      ['<svg><image xlink:href="https://a.example/a.png"/><use href="//a.example/b.svg#i"/></svg>', "https://a.example/a.png", "//a.example/b.svg#i"],
      ['<object data="https://a.example/a.pdf"></object><video poster="https://a.example/p.jpg"></video>', "https://a.example/a.pdf", "https://a.example/p.jpg"],
      ['<link href="https://a.example/a.css" rel="stylesheet">', "https://a.example/a.css"],
      ['<p style="background:url(&quot;https://a.example/foo_(bar).png&quot;)">', "https://a.example/foo_(bar).png"],
      ['<style>b { background: url(https://a.example/a.png) }</style><script src="https://a.example/a.js"></script>', "https://a.example/a.png", "https://a.example/a.js"],
      ['<script>import a from "https://a.example/a.js"; await import("//a.example/b.js"); picture.src = `https://a.example/c.png`</script>', "https://a.example/a.js", "//a.example/b.js", "https://a.example/c.png"],
    ] as const) assert.deepEqual(html(text), expected, text)
  })

  test("every way a stylesheet loads", () => {
    assert.deepEqual(css('@import "https://a.example/a.css"; @import url(//a.example/b.css); b { background: url("https://a.example/foo_(bar).png"), url( \'https://a.example/c.png\' ) }'), ["https://a.example/a.css", "//a.example/b.css", "https://a.example/foo_(bar).png", "https://a.example/c.png"])
  })

  test("an address that is only said, or led to, is none", () => {
    for (const text of [
      '<a href="https://a.example">https://a.example</a>', '<link rel="canonical" href="https://a.example">', '<pre>&lt;img src="https://a.example/a.png"&gt; url(https://a.example/b.png)</pre>',
      '<!-- <img src="https://a.example/a.png"> -->', `<img alt='<img src="https://a.example/a.png">' title=' src="https://a.example/a.png"' src="data:,">`, '<p data-src="https://a.example/a.png" data="https://a.example/a.png">',
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<script>// import "https://a.example/a.js"\nconst a = \'import "https://a.example/a.js"\'; location.href = "https://a.example"</script>', '<img src="/local.png"><img src="a//b.png">',
    ]) assert.deepEqual(html(text), [], text)
    assert.deepEqual(css('/* url(https://a.example/a.png) */ @namespace svg url(http://www.w3.org/2000/svg); b::after { content: "url(https://a.example/a.png)" } i { background: url(data:image/svg+xml,%3csvg%20xmlns=\'http://www.w3.org/2000/svg\'/%3e) }'), [])
  })
})
