import type { ConceptPrimerData } from "../types/review"
import { DataSpecimen } from "./DataSpecimen"
import "./ConceptPrimer.css"

/*
  A primer for a concept the reader likely lacks, told the way a colleague
  would at a whiteboard: who is involved, what happens to them step by
  step, and the real data before and after. A review shows one only when a
  finding cites it.
*/

export type ConceptPrimerProps = Omit<ConceptPrimerData, "title"> & { title?: string }

export function ConceptPrimer({ id, intro, scenario, example, analogy }: ConceptPrimerProps) {
  return (
    <article className="cpr" data-concept-primer={id}>
      <p className="cpr-intro">{intro}</p>
      <section className="cpr-section">
        <h2>Who is involved</h2>
        <ul className="cpr-actors">
          {scenario.actors.map((actor) => (
            <li key={actor}>{actor}</li>
          ))}
        </ul>
      </section>
      <section className="cpr-section">
        <h2>What happens</h2>
        <ol className="cpr-steps">
          {scenario.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
      </section>
      <section className="cpr-section">
        <h2>In data</h2>
        <DataSpecimen specimen={{ id: `primer-${id}`, title: "In data", scenarios: [{ id: "example", label: "Example", view: example }] }} showHeader={false} />
      </section>
      {analogy && (
        <p className="cpr-analogy">
          <span className="cpr-analogy-label">Analogy</span> {analogy}
        </p>
      )}
    </article>
  )
}
