import { AuditMark, Cite, CodeViewer, ErdDiagram, PageHeader, PanZoomCanvas, PeleDiagram, Prose, Section, type CodeHunk, type DatabaseSchema } from "lighttable"

const SEQUENCE = `sequenceDiagram
  participant Agent
  participant API
  participant Provider
  Agent->>API: POST /orders/ord_51/refunds
  API->>API: lock order, check balance
  API->>Provider: refund 2000 cents
  Provider-->>API: re_8Ks2
  API-->>Agent: 201 Created`

/** The lock held by each request, in canvas units: one lane per agent. */
const LANES = [
  { id: "a", label: "Agent A holds the order lock", left: 0, top: 0, width: 360, held: true },
  { id: "b", label: "Agent B waits", left: 120, top: 64, width: 240, held: false },
  { id: "b2", label: "Agent B is refused", left: 380, top: 64, width: 200, held: true },
]

export function RefundWalkthrough({ hunk, schema }: { hunk: CodeHunk; schema: DatabaseSchema }) {
  return (
    <div className="lt-page">
      <PageHeader eyebrow="acme/shop #42" title="One refund, end to end" lead="The request, the lock it takes, and the rows it writes." />
      <Section title="The request" aside="Rendered from Mermaid">
        <PeleDiagram source={SEQUENCE} title="A refund request" caption="The API holds the order lock across the provider call." />
      </Section>
      <Section title="Who waits on whom">
        <PanZoomCanvas label="Lock timeline" bounds={{ left: 0, top: 0, right: 600, bottom: 108 }} autoHeight={{ min: 160, max: 260 }}>
          {LANES.map((lane) => (
            <div key={lane.id} className="acme-timeline-lane" data-held={lane.held ? "" : undefined} style={{ left: lane.left, top: lane.top, width: lane.width }}>
              {lane.label}
            </div>
          ))}
        </PanZoomCanvas>
      </Section>
      <Section title="The code that takes the lock">
        <Prose>
          <p>
            The decision to lock is <AuditMark status="CONFIRMED_IN_CODE" />; the <Cite specimen="refund-request">request and its answer</Cite> show what the dialog sees.
          </p>
        </Prose>
        <CodeViewer hunk={hunk} />
      </Section>
      <Section title="The tables it writes">
        <ErdDiagram schema={schema} defaultMode="after" maxHeight={520} />
      </Section>
    </div>
  )
}
