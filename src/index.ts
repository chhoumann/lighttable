/*
  The public API of lighttable: what a review packet's index.tsx imports.
  The shell, hub, router, command palette, evidence drawer and default pages
  stay internal; a packet reaches them through defineReview's options, and
  its own pages and playgrounds reach the review they render in through
  useReview.
*/
import "./styles/global.css"

export { defineReview, fromDataPack, type DataPack, type ReviewPacket } from "./kit/packet"

export { ArchitectureMap, type ArchitectureMapProps, type ArchitectureMode } from "./kit/ArchitectureMap"
export { Cite } from "./kit/Cite"
export { CodeViewer, type CodeViewerProps } from "./kit/CodeViewer"
export { ComponentStateFlow, type ComponentStateFlowProps } from "./kit/ComponentStateFlow"
export { ConceptPrimer, type ConceptGroup, type ConceptItem, type ConceptPrimerProps, type ConceptWalkthrough } from "./kit/ConceptPrimer"
export { DatabaseSchemaDiff, type DatabaseSchemaDiffProps } from "./kit/DatabaseSchemaDiff"
export { DataSpecimen, type DataSpecimenProps } from "./kit/DataSpecimen"
export { ErdDiagram, type ErdDiagramProps, type ErdMode } from "./kit/ErdDiagram"
export { FileTreeDiff, type FileTreeDiffProps } from "./kit/FileTreeDiff"
export { ImplicationsDashboard, type ImplicationsDashboardProps } from "./kit/ImplicationsDashboard"
export { InteractiveStepper, type InteractiveStepperProps, type StepperStep } from "./kit/InteractiveStepper"
export { MigrationTimeline, type MigrationTimelineProps } from "./kit/MigrationTimeline"
export { PanZoomCanvas, type PanZoomCanvasHandle, type PanZoomCanvasProps } from "./kit/canvas/PanZoomCanvas"
export { PeleDiagram, type PeleDiagramProps } from "./kit/PeleDiagram"
export { RequestSideEffects, type RequestSideEffectsProps } from "./kit/RequestSideEffects"
export { useReview } from "./kit/ReviewContext"
export {
  SubsystemExplainer,
  type ExplainerEdgeCase,
  type ExplainerPoint,
  type ExplainerRef,
  type ExplainerSection,
  type SubsystemExplainerProps,
} from "./kit/SubsystemExplainer"
export { AuditMark, PageHeader, Prose, Section, StatusMark } from "./kit/Typography"
export { UserJourneyCanvas, type JourneyMode, type UserJourneyCanvasProps } from "./kit/UserJourneyCanvas"

export type * from "./types/review"
/** The database-schema.json shape. The data model calls it DatabaseSchemaDiff, a name the component above takes. */
export type { DatabaseSchemaDiff as DatabaseSchema } from "./types/review"
