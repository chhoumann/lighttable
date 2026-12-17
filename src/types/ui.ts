import type { ComponentType } from "react"
import type * as Data from "../types.js"

export type * from "../types.js"
export interface VisualSlot extends Data.VisualSlot<ComponentType> {}
export interface AuthoredReview extends Data.AuthoredReview<ComponentType> {}
export interface LoadedReview extends Data.LoadedReview<ComponentType> {}
