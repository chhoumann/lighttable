import { useState } from "react"
import type { AnnotatedEdge, AnnotatedNode, RepoFile } from "../../types/map"
import { countOf, formatCount } from "../Typography"

/*
  What a map's inspector and edge tips add to the drawing: the text an
  enrichment file wrote, under a quiet Annotated label, and the files that
  ground a node, straight from the extraction. The two never mix, so a
  reader always knows which words an agent wrote and which numbers the
  imports prove.
*/

/** A node's largest files first: eight rows fill about one screen of the inspector under its header at the canvas's 420px minimum. */
const FILES_SHOWN = 8

/** An enrichment file's words about a node, then the real files behind it. */
export function NodeNotes({ note, files }: { note: AnnotatedNode | undefined; files: readonly RepoFile[] }) {
  const [all, setAll] = useState(false)
  const sorted = [...files].sort((a, b) => b.loc - a.loc || (a.path < b.path ? -1 : 1))
  const shown = all ? sorted : sorted.slice(0, FILES_SHOWN)
  return (
    <>
      {note && (
        <section className="am-inspector-section rm-note" data-annotated="node">
          <h4>
            <span className="rm-annotated">Annotated</span>
          </h4>
          <p>{note.summary}</p>
          {(note.owns || note.invariants || note.keyTypes) && (
            <dl className="rm-note-facts">
              {note.owns && (
                <div>
                  <dt>Owns</dt>
                  <dd>{note.owns}</dd>
                </div>
              )}
              {note.invariants && (
                <div>
                  <dt>Invariants</dt>
                  <dd>
                    <ul className="rm-note-list">
                      {note.invariants.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
              {note.keyTypes && (
                <div>
                  <dt>Key types</dt>
                  <dd>
                    <ul className="am-tip-symbols" aria-label="Key types">
                      {note.keyTypes.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>
          )}
        </section>
      )}
      {files.length > 0 && (
        <section className="am-inspector-section" data-node-files="">
          <h4>Files</h4>
          <ul className="rm-files">
            {shown.map((file) => (
              <li key={file.path} data-file={file.path}>
                <span className="rm-file-path">{file.path}</span>
                <span className="rm-file-loc">{formatCount(file.loc)}</span>
              </li>
            ))}
          </ul>
          {sorted.length > FILES_SHOWN && (
            <button type="button" className="lt-button rm-files-more" data-variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show the largest" : `Show all ${countOf(sorted.length, "file")}`}
            </button>
          )}
        </section>
      )}
    </>
  )
}

/** An enrichment file's words about an edge: why it exists and what crosses it. */
export function EdgeNote({ note }: { note: AnnotatedEdge }) {
  return (
    <div className="rm-edge-note" data-annotated="edge">
      <p>
        <span className="rm-annotated">Annotated</span>
      </p>
      <p className="rm-edge-why">{note.why}</p>
      {note.dataFlow && (
        <p className="rm-edge-flow">
          <span className="rm-edge-flow-label">Data</span> {note.dataFlow}
        </p>
      )}
    </div>
  )
}
