/*
  The public API of lighttable: what a review packet's index.tsx imports,
  and the pure githubnext/projections importer the CLI runs.
  The shell, hub, router, command palette, evidence drawer and default pages
  stay internal; a packet reaches them through defineReview's options, and
  its own pages and playgrounds reach the review they render in through
  useReview, or useOptionalReview when they also render outside one.
*/
import "./styles/global.css"

export { defineReview, fromDataPack, type DataPack, type ReviewPacket } from "./kit/packet"

export { ArchitectureMap, type ArchitectureMapProps, type ArchitectureMode } from "./kit/ArchitectureMap"
export { Cite } from "./kit/Cite"
export { CodeViewer, type CodeViewerProps } from "./kit/CodeViewer"
export { ComponentStateFlow, type ComponentStateFlowProps } from "./kit/ComponentStateFlow"
export { ConceptPrimer, type ConceptPrimerProps } from "./kit/ConceptPrimer"
export { DatabaseSchemaDiff, type DatabaseSchemaDiffProps } from "./kit/DatabaseSchemaDiff"
export { DataSpecimen, type DataSpecimenProps } from "./kit/DataSpecimen"
export { ErdDiagram, type ErdDiagramProps, type ErdMode } from "./kit/ErdDiagram"
export { FileTreeDiff, type FileTreeDiffProps } from "./kit/FileTreeDiff"
export { InteractiveStepper, type InteractiveStepperProps, type StepperStep } from "./kit/InteractiveStepper"
export { MigrationTimeline, type MigrationTimelineProps } from "./kit/MigrationTimeline"
export { PanZoomCanvas, type PanZoomCanvasHandle, type PanZoomCanvasProps } from "./kit/canvas/PanZoomCanvas"
export { PeleDiagram, type PeleDiagramProps } from "./kit/PeleDiagram"
export { RequestSideEffects, type RequestSideEffectsProps } from "./kit/RequestSideEffects"
export { useOptionalReview, useReview } from "./kit/ReviewContext"
export { PageHeader, Prose, Section, StatusMark } from "./kit/Typography"
export { UserJourneyCanvas, type JourneyMode, type UserJourneyCanvasProps } from "./kit/UserJourneyCanvas"

export {
  changeCounts,
  changeRows,
  fieldDiff,
  parseComparison,
  ProjectionsFormatError,
  stripComparison,
  type ChangeCounts,
  type ChangeRow,
  type ComparisonDocument,
  type EnforceResult,
  type FieldChange,
} from "./projections/comparison"
export { parseEnforce } from "./projections/enforce"
export { mapApiComparisonToTable, mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd, type ApiChangeRow, type ApiCompatibilityTable } from "./projections/mappers"

export type * from "./types/review"
/** The database-schema.json shape. The data model calls it DatabaseSchemaDiff, a name the component above takes. */
export type { DatabaseSchemaDiff as DatabaseSchema } from "./types/review"
