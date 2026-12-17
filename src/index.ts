/*
  The public API of lighttable: what a review packet's index.tsx imports,
  and the pure githubnext/projections importer the CLI runs.
  The shell, hub, router, command palette, evidence drawer and default pages
  stay internal; a packet reaches them through definePacket's options, and
  its own visuals reach the review they render in through useReview, or
  useOptionalReview when they also render outside one. lighttable loads a
  packet's data/ itself, so there is one way to define a packet.
*/
import "./styles/global.css"

export { definePacket, type PacketOptions } from "./kit/packet"

export { ArchitectureMap, type ArchitectureMapProps, type ArchitectureMode } from "./kit/ArchitectureMap"
export { Cite } from "./kit/Cite"
export { CodeViewer, type CodeViewerProps } from "./kit/CodeViewer"
export { DatabaseSchemaDiff, type DatabaseSchemaDiffProps } from "./kit/DatabaseSchemaDiff"
export { DataSpecimen, type DataSpecimenProps } from "./kit/DataSpecimen"
export { ErdDiagram, type ErdDiagramProps, type ErdMode } from "./kit/ErdDiagram"
export { FileTreeDiff, type FileTreeDiffProps } from "./kit/FileTreeDiff"
export { InteractiveStepper, type InteractiveStepperProps, type StepperStep } from "./kit/InteractiveStepper"
export { MigrationTimeline, type MigrationTimelineProps } from "./kit/MigrationTimeline"
export { PanZoomCanvas, type PanZoomCanvasHandle, type PanZoomCanvasProps } from "./kit/canvas/PanZoomCanvas"
export { PeleDiagram, type PeleDiagramProps } from "./kit/PeleDiagram"
export { useOptionalReview, useReview } from "./kit/ReviewContext"
export { PageHeader, Prose, Section, StatusMark } from "./kit/Typography"
export { UserJourneyCanvas, type JourneyMode, type UserJourneyCanvasProps } from "./kit/UserJourneyCanvas"

export * from "./projections"
export * from "./feedback"

export type * from "./types/ui"
