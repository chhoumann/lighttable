import type { ConceptPrimer } from "../types/review"
import { ltAnchor } from "./anchors"
import { DataSpecimen, isWideSpecimen } from "./DataSpecimen"
import { ModelCheck } from "./ModelCheck"
import { RefLinks, RichText } from "./narrative/RichText"
import { BRIEF_ANCHORS, primerAnchor } from "./viewRefs"
import "./Primers.css"

/*
  "Key concepts": a crisp zero-context TLDR right before "How it works" of
  the domain rules a reader needs, each explained in plain words, made
  concrete with a short scenario or a real data example, and tied to why
  this change depends on it. Sources stay behind quiet citations.
*/

function Primer({ primer }: { primer: ConceptPrimer }) {
  const example = primer.example && { id: `primer-${primer.id}`, title: "Example", scenarios: [{ id: "example", label: "Example", view: primer.example }] }
  return (
    <li className="pr" id={primerAnchor(primer.id)} data-primer={primer.id} data-lt-anchor={ltAnchor.primer(primer.id)}>
      <h3 className="pr-title">{primer.title}</h3>
      <p className="pr-summary">
        <RichText text={primer.summary} />
      </p>
      <p className="pr-text">
        <RichText text={primer.explanation} />
      </p>
      {primer.scenario && (
        <div className="pr-scenario" data-primer-scenario="">
          <p className="pr-text">
            <RichText text={primer.scenario.setup} />
          </p>
          <ol className="pr-steps">
            {primer.scenario.steps.map((step, i) => (
              <li key={i}>
                <RichText text={step} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {example && (
        <figure className="pr-example" data-wide={isWideSpecimen(example) ? "" : undefined}>
          <DataSpecimen specimen={example} showHeader={false} />
        </figure>
      )}
      <p className="pr-why">
        <span className="pr-label">Why it matters here</span> <RichText text={primer.whyItMatters} />
      </p>
      {primer.evidence && <RefLinks refs={primer.evidence} label={`Sources for ${primer.title}`} />}
      {primer.checks?.map((check) => (
        <ModelCheck key={check.id} check={check} />
      ))}
    </li>
  )
}

export function Primers({ primers }: { primers: ConceptPrimer[] }) {
  return (
    <section className="prs" id={BRIEF_ANCHORS.primers} data-primers="" aria-labelledby="prs-title">
      <h2 className="lt-block-title" id="prs-title">
        Key concepts
      </h2>
      <ol className="prs-list">
        {primers.map((primer) => (
          <Primer key={primer.id} primer={primer} />
        ))}
      </ol>
    </section>
  )
}
