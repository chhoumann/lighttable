import type { IMPORT_KINDS, MODULE_ROLES } from "./vocab.js"
import type { ArchitectureGraph } from "./review.js"

/*
  The whole-repo map `lighttable map` builds and `lighttable map --json`
  prints. Two layers: the ground truth an adapter reads from source (each
  file and each resolved import between files), and one projection of it
  onto modules, with the drawing, the matrix and the structure checks that
  projection implies. Every number comes from the imports themselves.
  src/schema/map.ts parses exactly these shapes; test/types/parity.ts fails
  the typecheck when the two drift. Paths are POSIX and relative to the
  mapped folder, so a map never names where it was built.
*/

export type ImportKind = (typeof IMPORT_KINDS)[number]
export type ModuleRole = (typeof MODULE_ROLES)[number]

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

export interface RepoMapData {
  meta: RepoMapMeta
  files: RepoFile[]
  fileEdges: FileEdge[]
  groups: RepoGroup[]
  modules: RepoModule[]
  graph: ArchitectureGraph
  edgeDetails: EdgeDetail[]
  matrix: MatrixData
  checks: StructuralChecks
}
