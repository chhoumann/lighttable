import type { IMPORT_KINDS, MAP_VIEWS, MODULE_ROLES } from "./vocab.js"
import type { ArchitectureGraph, ChangeStatus } from "./review.js"

/*
  The whole-repo map `lighttable map` builds and `lighttable map --json`
  prints. Two layers: the ground truth an adapter reads from source (each
  file and each resolved import between files), and projections of it onto
  modules, each with the drawing, the matrix and the structure checks it
  implies. The folder projection is always there; an enrichment file
  (`--enrich`) can add a conceptual one and annotate either. Every number
  comes from the imports themselves, never from the enrichment.
  src/schema/map.ts parses exactly these shapes; test/types/parity.ts fails
  the typecheck when the two drift. Paths are POSIX and relative to the
  mapped folder, so a map never names where it was built.
*/

export type ImportKind = (typeof IMPORT_KINDS)[number]
export type ModuleRole = (typeof MODULE_ROLES)[number]
export type MapView = (typeof MAP_VIEWS)[number]

/** One source file an adapter read. */
export interface RepoFile {
  path: string
  /** Physical lines. */
  loc: number
  /** The file's top-level export names, `default` for a default export. */
  exports: string[]
  moduleId: string
  group: string
}

/** One kind of reference from one file to another: the source file imports the target. */
export interface FileEdge {
  sourceFile: string
  targetFile: string
  kind: ImportKind
  /** What it takes: named symbols, `default`, or `*` for the whole module. Empty for a side-effect import. */
  symbols: string[]
  /** First import line. Each site keeps its own symbols and forwarding path. */
  line?: number
  sites?: ImportSite[]
}

export interface ImportSite {
  line: number
  symbols: string[]
  localDefault?: string
  /** Public name of a re-export, or * for a star. */
  exported?: string
  /** Statically read members of a namespace import, with their use sites. */
  reads?: { line: number; symbol: string }[]
  via?: { file: string; line: number }[]
}

export interface DynamicBoundary {
  file: string
  line: number
  kind: "import" | "require" | "worker" | "namespace" | "escape"
  expression: string
}

export interface Dependent {
  file: string
  line: number
  /** One physical import per hop, with the preceding file toward the change. */
  hop: number
  target: string
  side: "base" | "head"
}

export interface MapDiff {
  base: string
  files: { path: string; status: ChangeStatus; symbols: string[] }[]
  addedEdges: FileEdge[]
  removedEdges: FileEdge[]
  dependents: Dependent[]
  affectedTests: Dependent[]
}

export interface RepoGroup {
  id: string
  label: string
}

export interface RepoModule {
  id: string
  label: string
  group: string
  /** Distinct modules that depend on this one, and that this one depends on, counting type-only imports. */
  fanIn: number
  fanOut: number
  /** It holds an entry file, so nothing needs to import it. */
  entrypoint: boolean
}

/** What a module-level edge is made of, beside the drawn edge with the same id. */
export interface EdgeDetail {
  /** A module edge's id is the JSON pair of its ends, `["src/cli","src/app"]`, so no module id can make two edges share one. */
  id: string
  kinds: ImportKind[]
  /** Every file-level import behind it is `import type` or `export type`, so nothing of it runs. */
  typeOnly: boolean
}

/** The dependency structure matrix: modules in one order for rows (callers) and columns (callees), entry points first and foundations last, so an edge below the diagonal points back up. */
export interface MatrixData {
  order: string[]
}

export interface CycleFinding {
  /** The modules that depend on each other in a loop. */
  modules: string[]
  /** The edges between them. */
  edges: string[]
  /**
   * The cheapest edges whose removal breaks the loop, fewest files and symbols
   * first: any edge for a runtime cycle, which then has no loop left; only
   * type-only imports for a type-only cycle, which then has none of them on
   * any loop, and only its runtime cycles left.
   */
  breakEdges: string[]
}

export interface Hotspot {
  module: string
  fanIn: number
  fanOut: number
  loc: number
  /** The module's share of every mapped line, 0..1. */
  locShare: number
  /** fanOut / (fanIn + fanOut): 0 when only depended on, 1 when it only depends. */
  instability: number
  role: ModuleRole
}

export interface Indirection {
  module: string
  caller: string
  callee?: string
}

export interface StructuralChecks {
  /** Cycles over runtime imports, and the further cycles that exist only through type-only imports. */
  cycles: { runtime: CycleFinding[]; typeOnly: CycleFinding[] }
  /** The longest chain of runtime dependencies, one step per module or cycle. */
  chain: string[][]
  /** Modules where lines start to cross, most coupled first. */
  hotspots: Hotspot[]
  orphans: {
    /** The rules that make a file an entry point, in words. */
    rules: string[]
    /** Modules nothing imports that hold no entry file. */
    modules: string[]
  }
  /**
   * References another path already reaches, each with the modules of that
   * path: a type-only reference through any path, a runtime one only through
   * runtime references. The map's Implied refs switch hides exactly these.
   */
  redundant: { edge: string; via: string[] }[]
  /** Modules with one caller that depend on at most one module: a layer that may only pass through. */
  indirections: Indirection[]
}

export interface RepoMapMeta {
  /** `owner/repo` from a GitHub origin, else the folder's name. */
  name: string
  branch: string | null
  head: string | null
  /** The HEAD commit's date, ISO 8601. */
  date: string | null
  /** The worktree differs from HEAD, so the map shows uncommitted code. */
  dirty: boolean
  adapters: string[]
  /** The folder whose subfolders became groups: `src`, `app`, `lib`, or `.` for the root. */
  sourceRoot: string
  /** Source files left out as tests, declarations or stories. */
  excludedFiles: number
  /** Relative imports that named no file. */
  unresolvedImports: number
  maxModules: number
}

/** What an enrichment file's text says about one node of a projection, a concept or a folder module, under its id. */
export interface AnnotatedNode extends ModuleExplainer {
  id: string
}

/** What an enrichment file's text says about one module edge, under the edge's id. */
export interface AnnotatedEdge {
  edge: string
  why: string
  dataFlow?: string
}

export interface AnnotatedStep {
  nodeId: string
  /** The module edge the step arrives along, when the code has one: the step's `fromNodeId`, else the step before it, importing `nodeId`. */
  edge?: string
  label: string
  data?: string
}

/** A trace flow checked against the projection it walks: every node exists, and every edge it lights is a real import. */
export interface AnnotatedFlow {
  id: string
  title: string
  summary?: string
  steps: AnnotatedStep[]
}

/** The text an enrichment file adds to one projection, apart from what the imports prove. */
export interface ProjectionAnnotations {
  nodes: AnnotatedNode[]
  edges: AnnotatedEdge[]
  flows: AnnotatedFlow[]
}

/** One projection of the files onto modules, and everything its imports imply. */
export interface MapProjection {
  /** The files the projection maps, each with its module and group in it. */
  files: RepoFile[]
  groups: RepoGroup[]
  modules: RepoModule[]
  graph: ArchitectureGraph
  edgeDetails: EdgeDetail[]
  matrix: MatrixData
  checks: StructuralChecks
  annotations?: ProjectionAnnotations
}

/** A source file no concept claims, so the conceptual projection leaves it out, under the folder module it sits in. */
export interface UnmappedFile {
  path: string
  loc: number
  moduleId: string
}

/** The concepts an enrichment file defines, projected through the same analysis as the folders. */
export interface ConceptualProjection extends MapProjection {
  unmappedFiles: UnmappedFile[]
}

/** The map: provenance, the file-level imports, the folder projection, and the conceptual one when `--enrich` defines concepts. */
export interface RepoMapData extends MapProjection {
  meta: RepoMapMeta
  fileEdges: FileEdge[]
  /** Definitions reached through barrels. These never shorten physical paths. */
  forwardedEdges?: FileEdge[]
  dynamicBoundaries?: DynamicBoundary[]
  diff?: MapDiff
  conceptual?: ConceptualProjection
}

/* The enrichment file `lighttable map --enrich <file>` reads */

/** What a concept or folder module is for, in an agent's words. */
export interface ModuleExplainer {
  /** One line. */
  summary: string
  /** The responsibility it owns. */
  owns?: string
  /** What stays true about it. */
  invariants?: string[]
  /** The exported types and functions a reader should know first. */
  keyTypes?: string[]
}

/** A domain concept: a name for a set of real files, wherever they sit. */
export interface ConceptDef extends ModuleExplainer {
  /** A lowercase slug, unique among the concepts. */
  id: string
  label: string
  /** A cluster of concepts for the group bar; a concept without one is its own group. */
  group?: string
  /** `true` folds the concept into the Foundation Bar, `false` keeps it on the map; unset, the usual rule decides. */
  foundation?: boolean
  /** Repo-relative POSIX paths of source files, or globs over them, such as `src/cli/**` or `src/kit/map/*.tsx`. With a base, files only it has count too. */
  files?: string[]
  /** Folder module ids from `lighttable map --json`, each taking all its files. */
  modules?: string[]
}

/** Why a real module edge exists. `view` defaults to `conceptual` when the file defines concepts, else `folders`. */
export interface EdgeAnnotation {
  view?: MapView
  source: string
  target: string
  why: string
  /** What crosses from source to target. */
  dataFlow?: string
}

export interface TraceStep {
  nodeId: string
  /** The node the step comes from, which must import `nodeId`. */
  fromNodeId?: string
  label: string
  /** What the step hands on. */
  data?: string
}

/** An ordered walk through one view's nodes, such as one command from start to finish. */
export interface TraceFlow {
  id: string
  title: string
  view?: MapView
  summary?: string
  steps: TraceStep[]
}

export interface MapEnrichment {
  schemaVersion: 1
  concepts?: ConceptDef[]
  /** Explainers for folder modules, by module id. */
  modules?: Record<string, ModuleExplainer>
  edges?: EdgeAnnotation[]
  flows?: TraceFlow[]
}
