import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

/*
  A packet made of JSON and files alone, no index.tsx, over a tiny git repo
  it pins: a refund button, the handler behind it and a new ledger module.
  It holds both kinds of codepath (screens with a timed recording, and a
  backend payload sequence), line notes that link a long trace, a run and a
  decision, and nodes that open their changes from the system map and from
  a walkthrough diagram. The e2e tests build from it.

    const { reviews, repo } = makeCodepathPacket(dir)
*/

const SHOP = path.join(path.dirname(fileURLToPath(import.meta.url)), "reviews", "acme-shop-pr42", "screens")
export const CODEPATH_SLUG = "acme-refunds-pr3"

const BASE: Record<string, string> = {
  "web/refund.js": `export function refundButton(order) {
  return \`<button data-order="\${order.id}">Refund</button>\`
}
`,
  "server/refunds.js": `export function handleRefund(req, store) {
  const order = store.orders.get(req.body.orderId)
  if (!order) return { status: 404 }
  store.refunds.push({ orderId: order.id, amount: req.body.amount })
  return { status: 201 }
}
`,
}

const HEAD: Record<string, string> = {
  "web/refund.js": `export function refundButton(order) {
  const left = order.totalCents - order.refundedCents
  if (left <= 0) return \`<p class="refunded">Fully refunded</p>\`
  return \`<button data-order="\${order.id}">Refund up to \${left / 100}</button>\`
}
`,
  "server/refunds.js": `export function handleRefund(req, store) {
  const order = store.orders.get(req.body.orderId)
  if (!order) return { status: 404 }
  const left = order.totalCents - order.refundedCents
  if (req.body.amount > left) return { status: 422, body: { left } }
  order.refundedCents += req.body.amount
  store.refunds.push({ orderId: order.id, amount: req.body.amount })

\x20
  return { status: 201, body: { left: left - req.body.amount } }
}
`,
  "server/limits.js": `/** The most one refund may return, in minor units, per currency. */
export const LIMITS = {
  aud: 75000,
  brl: 250000,
  cad: 70000,
  chf: 50000,
  cny: 350000,
  czk: 1200000,
  dkk: 350000,
  eur: 50000,
  gbp: 45000,
  hkd: 400000,
  huf: 20000000,
  idr: 800000000,
  ils: 190000,
  inr: 4200000,
  jpy: 7500000,
  krw: 70000000,
  mxn: 900000,
  nok: 550000,
  nzd: 85000,
  php: 2800000,
  pln: 210000,
  sek: 550000,
  sgd: 68000,
  thb: 1800000,
  try: 1600000,
  usd: 50000,
  zar: 950000,
}

export function limitFor(currency) {
  const limit = LIMITS[currency.toLowerCase()]
  if (limit === undefined) throw new Error(\`no refund limit for \${currency}\`)
  return limit
}
`,
  "server/ledger.js": `export function postEntry(ledger, entry) {
  if (entry.amount <= 0) throw new Error("amount must be positive")
  const line = { ...entry, postedAt: Date.now() }
  ledger.lines.push(line)
  return line
}

export function mirror(ledger, entry) {
  const side = entry.side === "debit" ? "credit" : "debit"
  return postEntry(ledger, { ...entry, side, mirrorOf: entry.id })
}
`,
}

/** The quote a line note links, after enough lines of the session that it opens past a phone's first screen. */
export const TRACE_QUOTE = "Clamp the refund to what is left on the order, and answer 422 with the amount left, so a replay of the same request cannot refund twice."
const TRACE =
  [
    ...Array.from({ length: 52 }, (_, i) => JSON.stringify({ line: i + 1, role: "tool", text: `Read server/refunds.js, part ${i + 1} of 52.` })),
    JSON.stringify({ role: "user", text: "A refund retried after a timeout refunds twice. What should the handler do?" }),
    JSON.stringify({ role: "assistant", text: TRACE_QUOTE }),
    JSON.stringify({ role: "user", text: "Agreed. Keep the stored total on the order." }),
  ].join("\n") + "\n"

const TEST_LOG = "ok 1 - a refund over what is left answers 422\nok 2 - a replay of one refund refunds once\n# tests 2\n# pass 2\n# fail 0\n"
const REPLAY_LOG = 'POST /orders/o-1/refunds 201 {"left":2000}\nPOST /orders/o-1/refunds 422 {"left":2000}\n'

const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")
const added = (file: string, from: number, to: number) =>
  `@@ -0,0 +${from},${to - from + 1} @@\n` + HEAD[file]!.split("\n").slice(from - 1, to).map((line) => `+${line}`).join("\n")

function git(repo: string, args: string[]): string {
  const result = spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "Acme Bot", GIT_AUTHOR_EMAIL: "bot@acme.example", GIT_COMMITTER_NAME: "Acme Bot", GIT_COMMITTER_EMAIL: "bot@acme.example" },
  })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}

function write(root: string, file: string, content: string | Buffer) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), content)
}

/** Writes the repo at `<dir>/repo` and the packet at `<dir>/reviews/acme-refunds-pr3`. */
export function makeCodepathPacket(dir: string) {
  const repo = path.join(dir, "repo")
  mkdirSync(repo, { recursive: true })
  git(repo, ["init", "-q", "-b", "main"])
  for (const [file, text] of Object.entries(BASE)) write(repo, file, text)
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "base"])
  const base = git(repo, ["rev-parse", "HEAD"])
  for (const [file, text] of Object.entries(HEAD)) write(repo, file, text)
  git(repo, ["add", "."])
  git(repo, ["commit", "-q", "-m", "head"])
  const head = git(repo, ["rev-parse", "HEAD"])

  const reviews = path.join(dir, "reviews")
  const packet = path.join(reviews, CODEPATH_SLUG)
  const json = (name: string, value: unknown) => write(packet, `data/${name}.json`, JSON.stringify(value, null, 2) + "\n")
  const screens: Record<string, string> = {
    "order.png": "j1-01-order-page.png",
    "order@2x.png": "j1-01-order-page@2x.png",
    "done.png": "j1-03-refund-sent.png",
    "done@2x.png": "j1-03-refund-sent@2x.png",
    "dialog.webm": "refund-recording.webm",
  }
  for (const [name, from] of Object.entries(screens)) {
    mkdirSync(path.join(packet, "screens"), { recursive: true })
    copyFileSync(path.join(SHOP, from), path.join(packet, "screens", name))
  }
  const screenSha = (name: string) => sha256(readFileSync(path.join(packet, "screens", name)))
  write(packet, "receipts/refund-tests.log", TEST_LOG)
  write(packet, "receipts/replay.log", REPLAY_LOG)
  write(packet, "traces/why-clamp.jsonl", TRACE)

  json("review-core", {
    meta: { repository: "acme/refunds", pullRequest: 3, title: "Refund only what is left on an order", base, head, fileCount: 4, additions: 56, deletions: 2 },
    brief: {
      touches: "The refund button on an order and the handler that records each refund.",
      before: "A refund retried after a timeout was recorded twice, and the customer got back more than they paid.",
      after: "Each order keeps what was refunded, and a refund larger than what is left is refused with the amount left.",
      example: { kind: "specimen", specimenId: "refund-wire", scenarioId: "first" },
      judgment: "Decide whether refusing a replayed refund with an error is right, or whether it should answer like the first one.",
    },
    subsystems: [
      { id: "web", label: "Order page", summary: "The button says how much is left.", fileCount: 1, additions: 3, deletions: 1 },
      { id: "server", label: "Refund handler and ledger", summary: "The handler clamps a refund and the ledger posts it.", fileCount: 3, additions: 53, deletions: 1 },
    ],
    hunks: [
      {
        id: "web-button",
        title: "The button names what is left",
        anchor: `${head}:web/refund.js:1-5`,
        diff: '@@ -1,3 +1,5 @@\n export function refundButton(order) {\n-  return `<button data-order="${order.id}">Refund</button>`\n+  const left = order.totalCents - order.refundedCents\n+  if (left <= 0) return `<p class="refunded">Fully refunded</p>`\n+  return `<button data-order="${order.id}">Refund up to ${left / 100}</button>`\n }',
        annotations: [
          { line: 2, side: "old", kind: "note", text: "The old button offered a refund even when nothing was left." },
          { line: 3, kind: "boundary", text: "A fully refunded order shows no button at all." },
        ],
      },
      {
        id: "refunds-handler",
        title: "The handler refunds only what is left",
        anchor: `${head}:server/refunds.js:2-11`,
        diff: "@@ -2,5 +2,10 @@ export function handleRefund(req, store) {\n   const order = store.orders.get(req.body.orderId)\n   if (!order) return { status: 404 }\n+  const left = order.totalCents - order.refundedCents\n+  if (req.body.amount > left) return { status: 422, body: { left } }\n+  order.refundedCents += req.body.amount\n   store.refunds.push({ orderId: order.id, amount: req.body.amount })\n-  return { status: 201 }\n+\n+ \n+  return { status: 201, body: { left: left - req.body.amount } }\n }",
        annotations: [
          { line: 4, endLine: 6, kind: "invariant", text: "A second refund of the same request finds nothing left, so it cannot pay out twice.", traceId: "why-clamp", receiptId: "replay", decisionId: "clamp-left" },
        ],
      },
      { id: "limits-table", title: "Each currency has a refund limit", anchor: `${head}:server/limits.js:1-36`, diff: added("server/limits.js", 1, 36) },
      { id: "ledger-post", title: "The ledger posts one entry", anchor: `${head}:server/ledger.js:1-6`, diff: added("server/ledger.js", 1, 6) },
      { id: "ledger-mirror", title: "A reversal posts the mirror entry", anchor: `${head}:server/ledger.js:8-11`, diff: added("server/ledger.js", 8, 11) },
    ],
  })
  json("receipts", {
    receipts: [
      { id: "refund-tests", label: "Refund tests at head", command: "node --test", exitCode: 0, sha: head, excerpt: "# pass 2", log: "receipts/refund-tests.log", logSha256: sha256(TEST_LOG), durationMs: 380 },
      { id: "replay", label: "One refund sent twice", command: "node probes/replay.mjs", exitCode: 0, sha: head, excerpt: "POST /orders/o-1/refunds 422", log: "receipts/replay.log", logSha256: sha256(REPLAY_LOG), durationMs: 210 },
    ],
  })
  json("traces", {
    traces: [{ id: "why-clamp", title: "Why a refund is clamped", sourceLabel: "Stand-in session excerpt", file: "traces/why-clamp.jsonl", sha256: sha256(TRACE), excerpt: TRACE_QUOTE }],
  })
  json("decisions", {
    decisions: [
      {
        id: "clamp-left",
        title: "Refuse a refund larger than what is left",
        kind: "judgment",
        summary: "The handler refuses a refund over what is left instead of capping it silently.",
        choice: "Answer 422 with the amount left.",
        alternatives: ["Cap the refund at what is left and answer 201."],
        why: "A client that retries learns the first refund went through.",
        evidence: [{ kind: "hunk", id: "refunds-handler" }, { kind: "receipt", id: "replay" }],
      },
    ],
  })
  json("data-specimens", {
    specimens: [
      {
        id: "refund-wire",
        title: "One refund, then the same request again",
        scenarios: [
          { id: "first", label: "First request", view: { kind: "http", request: { line: "POST /orders/o-1/refunds", body: { amount: 3000 } }, response: { line: "HTTP/1.1 201 Created", body: { left: 2000 } } } },
          { id: "replay", label: "Replayed request", view: { kind: "http", request: { line: "POST /orders/o-1/refunds", body: { amount: 3000 } }, response: { line: "HTTP/1.1 422 Unprocessable Entity", body: { left: 2000 } } } },
        ],
      },
    ],
  })
  json("journey-graph", {
    journeys: [{ id: "refund", title: "Refund an order", screenIds: ["order", "dialog", "done"] }],
    screens: [
      {
        id: "order",
        journeyId: "refund",
        title: "Order page",
        caption: "The order page with its refund button.",
        assetFile: "order.png",
        assetSha256: screenSha("order.png"),
        asset2xFile: "order@2x.png",
        asset2xSha256: screenSha("order@2x.png"),
        pins: [{ id: "button", x: 70, y: 40, label: "Refund button", explanation: "It names what is left." }],
      },
      { id: "dialog", journeyId: "refund", title: "Refund dialog", caption: "The refund dialog, recorded.", assetFile: "dialog.webm", assetSha256: screenSha("dialog.webm"), pins: [] },
      { id: "done", journeyId: "refund", title: "Refund sent", caption: "The order after the refund.", assetFile: "done.png", assetSha256: screenSha("done.png"), asset2xFile: "done@2x.png", asset2xSha256: screenSha("done@2x.png"), pins: [] },
    ],
    transitions: [
      { id: "t-open", source: "order", target: "dialog", kind: "next", label: "Refund" },
      { id: "t-send", source: "dialog", target: "done", kind: "next", label: "Send" },
    ],
  })
  json("architecture-diff", {
    layers: [
      { id: "client", label: "Client" },
      { id: "server", label: "Server" },
    ],
    nodes: [
      // First and folded into the Foundation Bar, so qa zooms into, selects and returns to a hub.
      { id: "ledger", label: "Ledger", layer: "server", status: "added", foundation: true, fileCount: 1, additions: 11, deletions: 0, hunkIds: ["ledger-post", "ledger-mirror"] },
      { id: "browser", label: "Browser", layer: "client", status: "unchanged" },
      { id: "button", label: "Refund button", layer: "client", status: "modified", fileCount: 1, additions: 3, deletions: 1, hunkIds: ["web-button"] },
      { id: "handler", label: "Refund handler", layer: "server", status: "modified", fileCount: 2, additions: 42, deletions: 1, hunkIds: ["refunds-handler", "limits-table"] },
    ],
    edges: [
      { id: "e-click", source: "browser", target: "button", label: "Click", status: "unchanged" },
      { id: "e-post", source: "button", target: "handler", label: "POST refund", status: "modified", specimenId: "refund-wire" },
      { id: "e-ledger", source: "handler", target: "ledger", label: "Post entry", status: "added" },
    ],
  })
  json("walkthrough", {
    sections: [
      {
        id: "page",
        title: "What the customer sees",
        lead: "The button now says how much is left, and the dialog sends one refund.",
        blocks: [
          {
            kind: "codepath",
            title: "Refund from the order page",
            steps: [
              { id: "open", label: "The order page names what is left", kind: "screen", screenId: "order", hunkId: "web-button", lineRange: { start: 2, end: 4 } },
              { id: "type", label: "The customer types an amount", kind: "screen", screenId: "dialog", atMs: 0, hunkId: "refunds-handler", lineRange: { start: 4, end: 5 } },
              { id: "send", label: "The handler records what is left", kind: "screen", screenId: "dialog", atMs: 1000, hunkId: "refunds-handler", lineRange: { start: 6, end: 10 }, receiptId: "refund-tests" },
              { id: "after", label: "The old button is gone", kind: "screen", screenId: "done", hunkId: "web-button", lineRange: { start: 2, end: 2, side: "old" } },
            ],
          },
        ],
      },
      {
        id: "wire",
        title: "What the server records",
        lead: "A replay of the same request finds nothing left to refund.",
        blocks: [
          {
            kind: "codepath",
            title: "One refund, then its replay",
            steps: [
              { id: "first", label: "The first request leaves two thousand cents", kind: "payload", specimenId: "refund-wire", scenarioId: "first", receiptId: "replay", hunkId: "refunds-handler", lineRange: { start: 4, end: 6 } },
              { id: "limit", label: "The amount stays under the currency limit", kind: "payload", specimenId: "refund-wire", scenarioId: "first", receiptId: "replay", hunkId: "limits-table", lineRange: { start: 33, end: 35 } },
              { id: "post", label: "The ledger posts the entry", kind: "payload", specimenId: "refund-wire", scenarioId: "first", receiptId: "replay", hunkId: "ledger-post" },
              { id: "replay", label: "The replay is refused with what is left", kind: "payload", specimenId: "refund-wire", scenarioId: "replay", receiptId: "replay", hunkId: "refunds-handler", lineRange: { start: 5, end: 5 } },
            ],
          },
          {
            kind: "diagram",
            title: "Where a refund goes",
            source: "flowchart LR\n  B[Button] --> H[Handler]\n  H --> L[Ledger]",
            nodeLinks: { B: "hunk:web-button" },
            nodeHunks: { H: ["refunds-handler"], L: ["ledger-post", "ledger-mirror"] },
          },
          { kind: "system-map", caption: "The button, the handler and the new ledger." },
        ],
      },
    ],
  })
  return { reviews, repo, base, head, packet }
}
