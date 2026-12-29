import type { ReactNode } from "react"
import { Cell, claimsOf, listOf, Prose, Refs, type RefsProp } from "./atlas"
import { Figure, fail, useLt } from "./context"

interface Idea {
  title: string
  body: ReactNode
  refs?: RefsProp
}

interface SettledDecision {
  choice: ReactNode
  why: ReactNode
  tradeoff?: ReactNode
  refs?: RefsProp
}

interface Updates {
  /** The commit, version or date this is compared with. */
  since?: string
  items: (string | { text: ReactNode; refs?: RefsProp })[]
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven"]

/** A system on one page: what it is, the few ideas that explain it, and what was settled and why. */
export function OnePageModel({ title, summary, children, ideas: given, ideasTitle, decisions: settled, updates }: { title?: string; summary?: ReactNode; children?: ReactNode; ideas: Idea[]; ideasTitle?: string; decisions?: SettledDecision[]; updates?: Updates }) {
  const { bundle } = useLt()
  const claims = (where: string, refs: RefsProp | undefined) => claimsOf(bundle, "OnePageModel", where, refs)
  const ideas = listOf("OnePageModel", "ideas", given, ["title", "body"]).map((idea) => ({ ...idea, claims: claims(`idea "${idea.title}"`, idea.refs) }))
  if (!ideas.length) fail("OnePageModel", "needs ideas: a list of { title, body, refs? }")
  const decisions = listOf("OnePageModel", "decisions", settled, ["choice", "why"]).map((item, i) => ({ ...item, claims: claims(`decisions[${i}]`, item.refs) }))
  if (updates && !Array.isArray(updates.items)) fail("OnePageModel", "updates takes { since?, items: [...] }")
  const news = updates?.items.map((item, i) => (typeof item === "string" ? { text: item, claims: [] } : { text: item.text, claims: claims(`updates.items[${i}]`, item.refs) }))
  const tradeoffs = decisions.some((item) => item.tradeoff)
  return (
    <Figure kind="model" title={title} wide="table">
      {(summary || children) && <div className="lt-summary">{summary && <p><Prose>{summary}</Prose></p>}{children}</div>}
      {(ideasTitle || summary || children) && <h4 className="lt-model-title">{ideasTitle ?? `${COUNT[ideas.length] ?? ideas.length} idea${ideas.length === 1 ? " that explains" : "s that explain"} most of it`}</h4>}
      <ol className="lt-ideas">{ideas.map((idea, i) => <li key={i}><h5>{idea.title}</h5><p><Prose>{idea.body}</Prose></p><Refs claims={idea.claims} /></li>)}</ol>
      {decisions.length > 0 && (
        <table className="lt-grid-table lt-settled" role="table">
          <thead><tr role="row"><th role="columnheader" scope="col">What was decided</th><th role="columnheader" scope="col">Why</th>{tradeoffs && <th role="columnheader" scope="col">What it costs</th>}</tr></thead>
          <tbody role="rowgroup">{decisions.map((item, i) => (
            <tr key={i} role="row">
              <th role="rowheader" scope="row"><Prose>{item.choice}</Prose><Refs claims={item.claims} /></th>
              <Cell label="Why"><Prose>{item.why}</Prose></Cell>
              {tradeoffs && <Cell label="What it costs">{item.tradeoff && <Prose>{item.tradeoff}</Prose>}</Cell>}
            </tr>
          ))}</tbody>
        </table>
      )}
      {news && news.length > 0 && (
        <section className="lt-updates">
          <h4>Changed since <Prose>{updates!.since ?? "the last update"}</Prose></h4>
          <ul>{news.map((item, i) => <li key={i}><Prose>{item.text}</Prose> <Refs claims={item.claims} /></li>)}</ul>
        </section>
      )}
    </Figure>
  )
}
