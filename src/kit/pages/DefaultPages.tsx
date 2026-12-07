import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import type { ArchitectureTab } from "../../types/review"
import { ArchitectureMap } from "../ArchitectureMap"
import { ComponentStateFlow } from "../ComponentStateFlow"
import { ConceptPrimer } from "../ConceptPrimer"
import { DatabaseSchemaDiff } from "../DatabaseSchemaDiff"
import { FileTreeDiff } from "../FileTreeDiff"
import { RequestSideEffects } from "../RequestSideEffects"
import { useReview } from "../ReviewContext"
import { PageHeader } from "../Typography"
import { UserJourneyCanvas } from "../UserJourneyCanvas"
import { architectureTabs } from "./architectureTabs"
import "./pages.css"

/*
  The pages a finding can lead to: the architecture and change maps, the
  user journeys and a concept primer. Each renders from the
  ReviewDefinition alone. The brief is in BriefPage.tsx.
*/

export function ArchitecturePage() {
  const { review, route, navigate } = useReview()
  const tabs = architectureTabs(review)
  const firstTab = tabs[0]
  if (!firstTab) return null

  const requestedTab = route.page === "architecture" ? route.tab : undefined
  const activeTab: ArchitectureTab = tabs.some((t) => t.id === requestedTab) ? (requestedTab as ArchitectureTab) : firstTab.id

  const renderPanel = (tab: ArchitectureTab) => {
    switch (tab) {
      case "system":
        return review.architecture ? (
          <ArchitectureMap
            graph={review.architecture}
            selectedId={route.page === "architecture" ? route.nodeId : undefined}
            onSelect={(id) => navigate({ page: "architecture", tab: "system", nodeId: id }, { replace: true })}
          />
        ) : null
      case "ui-flow":
        return review.uiComponentFlows?.length ? <ComponentStateFlow flows={review.uiComponentFlows} /> : null
      case "side-effects":
        return review.backendSideEffectPaths?.length ? <RequestSideEffects paths={review.backendSideEffectPaths} /> : null
      case "file-tree":
        return review.fileTree ? <FileTreeDiff root={review.fileTree} /> : null
      case "database":
        return review.databaseSchema ? (
          <DatabaseSchemaDiff
            schema={review.databaseSchema}
            focusId={route.page === "architecture" ? route.nodeId : undefined}
            onFocusChange={(id) => navigate({ page: "architecture", tab: "database", nodeId: id }, { replace: true })}
          />
        ) : null
    }
  }

  return (
    <div className="lt-page">
      <PageHeader title={tabs.length > 1 ? "Architecture and change maps" : firstTab.label} />
      {tabs.length === 1 ? (
        renderPanel(firstTab.id)
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) => value && navigate({ page: "architecture", tab: value as ArchitectureTab }, { replace: true })}
          className="lt-arch-tabs"
        >
          <TabsList aria-label="Architecture and change views">
            {tabs.map((tab) => (
              <TabsTab key={tab.id} value={tab.id} data-arch-tab={tab.id}>
                {tab.label}
              </TabsTab>
            ))}
          </TabsList>
          {tabs.map((tab) => (
            <TabsPanel key={tab.id} value={tab.id} className="lt-arch-panel">
              {activeTab === tab.id ? renderPanel(tab.id) : null}
            </TabsPanel>
          ))}
        </Tabs>
      )}
    </div>
  )
}

export function JourneysPage() {
  const { review, route, navigate } = useReview()
  if (!review.journeys?.screens.length) return null
  return (
    <div className="lt-page">
      <PageHeader title="User journeys" />
      <UserJourneyCanvas
        graph={review.journeys}
        journeyId={route.page === "journeys" ? route.journeyId : undefined}
        screenId={route.page === "journeys" ? route.screenId : undefined}
        onNavigate={(journeyId, screenId) => navigate({ page: "journeys", journeyId, screenId }, { replace: true })}
      />
    </div>
  )
}

export function PrimerPage({ id }: { id: string }) {
  const { index } = useReview()
  const primer = index.primers.get(id)
  if (!primer) return <NotFound />
  return (
    <div className="lt-page">
      <PageHeader title={primer.title} />
      <ConceptPrimer {...primer} />
    </div>
  )
}

export function NotFound() {
  const { navigate } = useReview()
  return (
    <div className="lt-page">
      <PageHeader title="Nothing here" />
      <button type="button" className="lt-button" onClick={() => navigate({ page: "brief" })}>
        Back to the brief
      </button>
    </div>
  )
}
