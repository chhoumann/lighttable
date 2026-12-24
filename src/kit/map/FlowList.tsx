import { Route } from "lucide-react"
import type { FlowProps } from "../architecture/FlowPlayer"

/** The flows an enrichment file walks through the map, by name, the running one marked. */
export function FlowList({ flows, value, onChange }: Pick<FlowProps, "flows" | "value" | "onChange">) {
  return (
    <section className="rm-section" data-trace-flows="" aria-labelledby="tf-label">
      <h2 className="lt-nav-heading" id="tf-label">
        Flows
      </h2>
      <ul>
        {flows.map((item) => (
          <li key={item.id}>
            <button type="button" className="lt-nav-link tf-pick" data-flow={item.id} aria-pressed={item.id === value?.id} title={item.summary} onClick={() => onChange(item.id === value?.id ? undefined : { id: item.id, step: 0 })}>
              <Route aria-hidden="true" />
              <span className="lt-nav-label">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
