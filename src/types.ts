import type { PacketData } from "./schema/packet.js"
import type { WalkthroughBlock } from "./types/review.js"

export type * from "./types/review.js"
export type { DatabaseSchemaDiff as DatabaseSchema } from "./types/review.js"

/** JSON imports widen strings, leave diagram refs raw and infer absent keys in a union of records as optional. */
type Imported<T> = T extends string ? string
  : T extends readonly (infer U)[] ? Imported<U>[]
  : T extends WalkthroughBlock ? { kind: string; [field: string]: unknown }
  : T extends object ? { [K in keyof T]: Imported<T[K]> | (string extends K ? undefined : never) }
  : T

/** The data files accepted by fromDataPack, with only review-core.json required. */
export interface DataPack extends Imported<PacketData> {}
