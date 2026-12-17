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
} from "./projections/comparison.js"
export { parseEnforce } from "./projections/enforce.js"
export { mapApiComparisonToTable, mapArchitectureComparisonToGraph, mapDatabaseComparisonToErd, type ApiChangeRow, type ApiCompatibilityTable } from "./projections/mappers.js"
