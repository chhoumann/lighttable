import type { ParsedMapEnrichment, ParsedRepoMap } from "../../src/schema/map.ts"
import type { PacketData, ParsedFileTreeNode, ParsedHunkFields } from "../../src/schema/packet.ts"
import type { MapEnrichment, RepoMapData } from "../../src/types/map.ts"
import type {
  Brief,
  CodeHunkBase,
  ConceptPrimer,
  DatabaseSchemaDiff,
  DataSpecimenItem,
  DecisionItem,
  FileTreeNode,
  JourneyGraph,
  Json,
  OpenQuestion,
  Receipt,
  ReviewMeta,
  StructuralData,
  SubsystemEntry,
  TraceExcerpt,
  WalkthroughSection,
  ArchitectureGraph,
} from "../../src/types/review.ts"

/*
  The parsers in src/schema/packet.ts and the types in src/types/review.ts
  describe one packet twice: the parser for what loads, the types for what
  packet authors and visuals read. `npm run typecheck` fails here the day
  they disagree on any field, its type, or whether it is optional, so a
  field added to one and not the other cannot ship. Fields lighttable
  derives at load (structural tags, journey asset URLs) are on the types
  only, and named below. src/schema/map.ts and src/types/map.ts describe
  a whole-repo map, and the enrichment file it reads, the same way.
*/

/** Flattens intersections and nested objects so two spellings of one shape compare equal. JSON values compare as they are. */
type Deep<T> = [T] extends [Json] ? ([Json] extends [T] ? T : Shape<T>) : Shape<T>
type Shape<T> = T extends string | number | boolean | null | undefined ? T : T extends readonly (infer U)[] ? Deep<U>[] : { [K in keyof T]: Deep<T[K]> }
type Same<A, B> = (<T>() => T extends Deep<A> ? 1 : 2) extends <T>() => T extends Deep<B> ? 1 : 2 ? true : false
type Assert<T extends true> = T

type Core = PacketData["core"]
type Item<T> = NonNullable<T> extends readonly (infer U)[] ? U : never
type Derived = "structuralTags" | "structuralBreakdown" | "semJiffSupported" | "children"

export type Parity = [
  Assert<Same<Core["meta"], Omit<ReviewMeta, "structuralSummary">>>,
  Assert<Same<Core["brief"], Brief>>,
  Assert<Same<Item<Core["subsystems"]>, SubsystemEntry>>,
  Assert<Same<ParsedHunkFields, CodeHunkBase & { code?: string; diff?: string }>>,
  Assert<Same<Item<Core["openQuestions"]>, OpenQuestion>>,
  Assert<Same<Item<NonNullable<PacketData["receipts"]>["receipts"]>, Receipt>>,
  Assert<Same<Item<NonNullable<PacketData["primers"]>["primers"]>, ConceptPrimer>>,
  Assert<Same<Item<NonNullable<PacketData["decisions"]>["decisions"]>, DecisionItem>>,
  Assert<Same<Item<NonNullable<PacketData["traces"]>["traces"]>, TraceExcerpt>>,
  Assert<Same<Item<NonNullable<PacketData["walkthrough"]>["sections"]>, WalkthroughSection>>,
  Assert<Same<Item<NonNullable<PacketData["specimens"]>["specimens"]>, DataSpecimenItem>>,
  Assert<Same<NonNullable<PacketData["architecture"]>, ArchitectureGraph>>,
  Assert<Same<NonNullable<PacketData["databaseSchema"]>, DatabaseSchemaDiff>>,
  Assert<Same<NonNullable<PacketData["journeys"]>, Omit<JourneyGraph, "assets">>>,
  Assert<Same<ParsedFileTreeNode, Omit<FileTreeNode, Derived>>>,
  Assert<Same<NonNullable<PacketData["structural"]>, StructuralData>>,
  Assert<Same<ParsedRepoMap, RepoMapData>>,
  Assert<Same<ParsedMapEnrichment, MapEnrichment>>,
]
