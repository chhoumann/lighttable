import { ArrowUpRight, Info } from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"
import type { WalkthroughBlock, WalkthroughSection } from "../../types/review"
import { domSelector, ltAnchor } from "../anchors"
import { MediaAnnotator } from "../AnchorPopover"
import { ArchitectureMap } from "../ArchitectureMap"
import { CodepathPlayer } from "../CodepathPlayer"
import { DatabaseSchemaDiff } from "../DatabaseSchemaDiff"
import { DataSpecimen, isWideSpecimen } from "../DataSpecimen"
import { useFeedback } from "../feedback"
import { ModelCheck } from "../ModelCheck"
import { NodeDiff } from "../NodeDiff"
import { PeleDiagram } from "../PeleDiagram"
import { usePacket, useNav } from "../ReviewContext"
import type { Route } from "../router"
import { mediaKindOf, ScreenMedia, screenSrc, screenSrcSet, UserJourneyCanvas } from "../UserJourneyCanvas"
import { BRIEF_ANCHORS, sectionAnchor } from "../viewRefs"
import { RichText } from "./RichText"
import "./walkthrough.css"

/*
  The walkthrough: the change explained outside in, from what a user sees
  to where the data lands. Sections hold prose, data, tables, diagrams, the
  system map, the schema, a journey or a recording inline where the reader
  needs them, and the packet's own interactive visuals; skippable model
  checks let a reader test what they took in before moving on.
*/

/** A block's key, unique in the review: its section's id and its place there. A diagram's figure carries it as data-diagram. */
export const blockKey = (sectionId: string, index: number) => `${sectionId}-${index}`

function Caption({ text }: { text?: string }) {
  return text ? (
    <figcaption className="wt-caption">
      <RichText text={text} />
    </figcaption>
  ) : null
}

/** An inline map's heading, and the link to the full view it is cut from. */
function FigureHead({ title, to, label }: { title?: string; to: Route; label: string }) {
  const { href } = useNav()
  return (
    <div className="wt-figure-head">
      {title && <p className="wt-figure-title">{title}</p>}
      <a className="lt-link-button wt-expand" href={href(to)} data-expand="">
        {label}
        <ArrowUpRight aria-hidden="true" />
      </a>
    </div>
  )
}

function Block({ block, at, anchor }: { block: WalkthroughBlock; at: string; anchor: string }) {
  const { review, index } = usePacket()
  switch (block.kind) {
    case "prose":
      return (
        <p className="wt-p" data-lt-anchor={anchor}>
          <RichText text={block.text} />
        </p>
      )
    case "callout":
      return (
        <aside className="wt-aside" data-block="callout" data-lt-anchor={anchor}>
          <p className="wt-aside-label">
            <Info aria-hidden="true" />
            {block.title}
          </p>
          <p className="wt-aside-text">
            <RichText text={block.text} />
          </p>
        </aside>
      )
    case "specimen":
    case "payload": {
      const specimen =
        block.kind === "payload"
          ? { id: at, title: block.title, scenarios: [{ id: "payload", label: block.title, view: block.view }] }
          : index.specimens.get(block.specimenId)
      if (!specimen) return null
      const scenario = block.kind === "specimen" && block.scenarioId ? specimen.scenarios.find((item) => item.id === block.scenarioId) : undefined
      const shown = scenario ? { ...specimen, scenarios: [scenario] } : specimen
      return (
        <figure className="wt-figure" data-block={block.kind} data-wide={isWideSpecimen(shown) ? "" : undefined} data-lt-anchor={anchor}>
          <DataSpecimen specimen={shown} />
          <Caption text={block.caption} />
        </figure>
      )
    }
    case "table":
      return (
        <figure className="wt-figure" data-block="table" data-lt-anchor={anchor}>
          <div className="wt-table-scroll">
            <table className="wt-table">
              <thead>
                <tr>
                  {block.columns.map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) =>
                      c === 0 ? (
                        <th key={c} scope="row">
                          <RichText text={cell} />
                        </th>
                      ) : (
                        <td key={c}>
                          <RichText text={cell} />
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Caption text={block.caption} />
        </figure>
      )
    case "diagram":
      return <DiagramFigure block={block} at={at} anchor={anchor} />
    case "visual": {
      const Visual = review.visuals?.find((visual) => visual.id === block.slot)?.component
      if (!Visual) return null
      return (
        <figure className="wt-figure wt-visual" data-visual={block.slot} data-lt-anchor={anchor}>
          <div className="wt-visual-frame" style={block.heightHint ? { minHeight: block.heightHint } : undefined}>
            <Visual />
          </div>
          <Caption text={block.caption} />
        </figure>
      )
    }
    case "system-map":
      if (!review.architecture) return null
      return (
        <figure className="wt-figure wt-map" data-block="system-map" data-inline-map="system" data-inline-map-key={at} data-wide="" data-lt-anchor={anchor}>
          <FigureHead title={block.title} to={{ page: "architecture", tab: "system" }} label="Full map" />
          <ArchitectureMap graph={review.architecture} inline focus={block.focus} height={block.height} />
          <Caption text={block.caption} />
        </figure>
      )
    case "schema":
      if (!review.databaseSchema) return null
      return (
        <figure className="wt-figure wt-map" data-block="schema" data-inline-map="database" data-inline-map-key={at} data-wide="" data-lt-anchor={anchor}>
          <FigureHead title={block.title} to={{ page: "architecture", tab: "database" }} label="Full schema" />
          <DatabaseSchemaDiff schema={review.databaseSchema} inline mode={block.mode} focus={block.focus} height={block.height} />
          <Caption text={block.caption} />
        </figure>
      )
    case "journey": {
      if (!review.journeys) return null
      return (
        <figure className="wt-figure wt-map" data-block="journey" data-inline-map="journey" data-inline-map-key={at} data-wide="" data-lt-anchor={anchor}>
          <FigureHead title={block.title} to={{ page: "journeys", journeyId: block.journeyId, screenId: block.screenId }} label="Full journey" />
          <UserJourneyCanvas graph={review.journeys} inline journeyId={block.journeyId} screenId={block.screenId} height={block.height} />
          <Caption text={block.caption} />
        </figure>
      )
    }
    case "media": {
      const screen = block.screenId ? index.screens.get(block.screenId) : undefined
      const graph = review.journeys
      const src = screen && graph ? screenSrc(graph, screen.assetFile) : block.src ? review.screenFiles[block.src] : undefined
      if (!src) return null
      const file = screen?.assetFile ?? block.src!
      const kind = mediaKindOf(file, block.mediaKind ?? screen?.mediaKind)
      return (
        <figure className="wt-figure" data-block="media" data-media={kind} data-lt-anchor={anchor}>
          {block.title && <p className="wt-figure-title">{block.title}</p>}
          <div className="wt-media-frame">
            <MediaAnnotator name={ltAnchor.media(screen?.id ?? file)} path={`screens/${file}`} video={kind === "video"}>
              <ScreenMedia src={src} srcSet={screen && graph ? screenSrcSet(graph, screen) : undefined} file={file} kind={block.mediaKind ?? screen?.mediaKind} alt={block.alt} controls />
            </MediaAnnotator>
          </div>
          <Caption text={block.caption} />
        </figure>
      )
    }
    case "codepath":
      return (
        <figure className="wt-figure" data-block="codepath" data-wide="" data-lt-anchor={anchor}>
          <CodepathPlayer block={block} />
        </figure>
      )
    default:
      block satisfies never
      return null
  }
}

/**
 * A diagram whose nodes open what they cite, the way an inline citation does, or zoom into the hunks they map, over
 * the diagram, which stays mounted so Back finds it, its node focused and the page where it was.
 */
function DiagramFigure({ block, at, anchor }: { block: Extract<WalkthroughBlock, { kind: "diagram" }>; at: string; anchor: string }) {
  const { go } = useNav()
  const feedback = useFeedback()
  const links = block.nodeLinks ?? {}
  const hunks = block.nodeHunks ?? {}
  const [zoom, setZoom] = useState<{ id: string; label: string; origin: Element; scrollY: number } | null>(null)
  const returning = useRef<typeof zoom>(null)
  const open = (id: string, node: Element) => {
    if (hunks[id]) setZoom({ id, label: node.getAttribute("aria-label") ?? id, origin: node, scrollY: window.scrollY })
    else if (links[id]) go(links[id], node)
  }
  useLayoutEffect(() => {
    const left = returning.current
    returning.current = null
    if (zoom || !left) return
    // pele can draw the node again; find it by its anchor.
    const node = left.origin.isConnected ? left.origin : document.querySelector(`[data-diagram="${at}"] [data-lt-anchor="${ltAnchor.node(at, left.id)}"]`)
    if (node instanceof SVGElement || node instanceof HTMLElement) node.focus({ preventScroll: true })
    window.scrollTo(0, left.scrollY)
  }, [zoom])
  return (
    <figure className="wt-figure" data-block="diagram" data-diagram={at} data-lt-anchor={anchor}>
      <div className="nd-host" data-zoomed={zoom ? "" : undefined}>
        <div inert={Boolean(zoom)}>
          <PeleDiagram
            source={block.source}
            title={block.title}
            linked={[...Object.keys(links), ...Object.keys(hunks)]}
            onNodeClick={open}
            anchorId={at}
            onNodeAnnotate={(node, el) => {
              const rect = el.getBoundingClientRect()
              feedback.offer({ anchor: { ltAnchor: el.getAttribute("data-lt-anchor")!, domSelector: domSelector(el), diagramNode: node }, returnFocus: el, rect: { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right } })
            }}
          />
        </div>
        {zoom && (
          <NodeDiff
            parent={block.title ?? "Diagram"}
            label={zoom.label}
            hunkIds={hunks[zoom.id] ?? []}
            host={at}
            nodeId={zoom.id}
            origin={zoom.origin}
            onBack={() => {
              returning.current = zoom
              setZoom(null)
            }}
          />
        )}
      </div>
      <Caption text={block.caption} />
    </figure>
  )
}

function Section({ section }: { section: WalkthroughSection }) {
  const titleId = `${sectionAnchor(section.id)}-title`
  return (
    <section className="wt-section" id={sectionAnchor(section.id)} data-walkthrough-section={section.id} aria-labelledby={titleId} data-lt-anchor={ltAnchor.section(section.id)}>
      <h3 className="wt-title" id={titleId}>
        {section.title}
      </h3>
      {section.lead && (
        <p className="wt-lead">
          <RichText text={section.lead} />
        </p>
      )}
      {section.blocks.map((block, i) => (
        <Block key={i} block={block} at={blockKey(section.id, i)} anchor={ltAnchor.block(section.id, i)} />
      ))}
      {section.checks?.map((check) => (
        <ModelCheck key={check.id} check={check} />
      ))}
    </section>
  )
}

export function Walkthrough({ sections }: { sections: WalkthroughSection[] }) {
  return (
    <section className="wt" id={BRIEF_ANCHORS.walkthrough} data-walkthrough="" aria-labelledby="wt-heading">
      <h2 className="lt-block-title" id="wt-heading">
        How it works
      </h2>
      {sections.map((section) => (
        <Section key={section.id} section={section} />
      ))}
    </section>
  )
}
