import type { ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { claimsOf, Refs, type RefsProp } from "./atlas"
import { fail, useFigureId, useLt } from "./context"

/** Teaches one idea where the reader needs it: a question or a name, then the mechanics behind it. */
export function ConceptCallout({ title, refs, collapsible = false, open = false, children }: { title: string; refs?: RefsProp; collapsible?: boolean; open?: boolean; children?: ReactNode }) {
  const { bundle } = useLt()
  const id = useFigureId("concept", String(title))
  if (typeof title !== "string") fail("ConceptCallout", 'needs a title, such as "Why bind a verdict to a revision?"')
  const claims = claimsOf(bundle, "ConceptCallout", `"${title}"`, refs)
  const body = <div className="lt-concept-body">{children}<Refs claims={claims} /></div>
  if (!collapsible) return <aside className="lt-concept" id={id} aria-label={title}><h4>{title}</h4>{body}</aside>
  return <details className="lt-concept" id={id} open={open}><summary><ChevronRight aria-hidden="true" /><h4>{title}</h4></summary>{body}</details>
}
