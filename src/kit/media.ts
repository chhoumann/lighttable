import type { MediaKind } from "../types/review"

const VIDEO = /\.(?:mp4|webm)$/i

/** A screen file's kind: what the packet says, or a recording when its extension is mp4 or webm. */
export function mediaKindOf(file: string, kind?: MediaKind): MediaKind {
  return kind ?? (VIDEO.test(file) ? "video" : "image")
}
