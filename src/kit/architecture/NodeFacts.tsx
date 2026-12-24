import type { ModuleFacts } from "../../types/review"
import { RichText } from "../narrative/RichText"
import { useOptionalNav } from "../ReviewContext"

/*
  The words a map shows about a module and about what crosses an edge, in a
  review's map and a whole-repo one alike. ArchitectureMap.css styles them.
*/

/** A map's text: rich inside a review, where a citation has somewhere to lead, and as written in a whole-repo map. */
export function MapText({ text }: { text: string }) {
  return useOptionalNav() ? <RichText text={text} /> : text
}

export const hasFacts = ({ owns, invariants, keyTypes }: ModuleFacts) => Boolean(owns || invariants?.length || keyTypes?.length)

/** What a module owns, what stays true about it, and the types and functions to know first. */
export function NodeFacts({ facts }: { facts: ModuleFacts }) {
  if (!hasFacts(facts)) return null
  const { owns, invariants, keyTypes } = facts
  return (
    <dl className="am-facts" data-node-facts="">
      {owns && (
        <div>
          <dt>Owns</dt>
          <dd>
            <MapText text={owns} />
          </dd>
        </div>
      )}
      {invariants && invariants.length > 0 && (
        <div>
          <dt>Invariants</dt>
          <dd>
            <ul className="am-facts-list">
              {invariants.map((item) => (
                <li key={item}>
                  <MapText text={item} />
                </li>
              ))}
            </ul>
          </dd>
        </div>
      )}
      {keyTypes && keyTypes.length > 0 && (
        <div>
          <dt>Key types</dt>
          <dd>
            <ul className="am-tip-symbols" aria-label="Key types">
              {keyTypes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </dd>
        </div>
      )}
    </dl>
  )
}
