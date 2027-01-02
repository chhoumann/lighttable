import { X } from "lucide-react"
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react"
import { createPortal } from "react-dom"

/** An image as the document names it. A build knows the size of each file it copies, and of none on the web. */
interface Picture {
  src: string
  alt?: string
  title?: string
  width?: string
  height?: string
}

/** Every image written in Markdown, wherever it is drawn. A page's address is its owner's business, not that of whoever hosts an image. */
export const MarkdownImage = (image: ComponentProps<"img">) => <img {...image} className="lt-picture" referrerPolicy="no-referrer" />

/** As tall as an image in the article gets, so that a phone's screenshot leaves room for the text about it. */
const TALLEST = 640

/** Shown large over the page until Escape, the button or a click beside it closes it. */
function Lightbox({ of: { title, ...image }, close }: { of: Picture; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  // The width at which one pixel of the image is one of the screen, when it is shown smaller than that.
  const [sharp, setSharp] = useState<number>()
  const [full, setFull] = useState(false)
  // A modal dialog keeps the focus inside and gives it back when it closes.
  useLayoutEffect(() => dialog.current!.showModal(), [])
  // A drawing is sharp at any size, so it takes all the room there is.
  const fit = /\.svg$|^data:image\/svg\+xml/.test(image.src) && image.width ? { width: `min(100vw - 48px, (100dvh - 144px) * ${Number(image.width) / Number(image.height)})` } : undefined
  const measure = () => {
    const { naturalWidth, clientWidth } = picture.current!
    const width = naturalWidth / devicePixelRatio
    // At full size there is nothing to compare it with, and the way back stays open.
    setSharp(full || width > clientWidth + 1 ? width : undefined)
  }
  useLayoutEffect(() => {
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [full])
  return createPortal(
    <dialog
      ref={dialog} className="lt-lightbox" aria-label={image.alt || "Image"} onClose={close}
      onClick={(event) => { if (!(event.target as Element).closest("button, figcaption")) dialog.current!.close() }}
      // An open drawer behind it listens for the same key.
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation() }}
    >
      <button type="button" className="lt-icon" aria-label="Close" onClick={() => dialog.current!.close()}><X aria-hidden="true" /></button>
      <figure>
        <button type="button" aria-label="Full size" aria-pressed={full} disabled={!sharp} onClick={() => setFull(!full)}>
          <MarkdownImage ref={picture} {...image} decoding="sync" style={full ? { width: sharp } : fit} onLoad={measure} />
        </button>
        {title && <figcaption>{title}</figcaption>}
      </figure>
    </dialog>,
    document.body,
  )
}

export function Zoom({ captioned, ...picture }: Picture & { captioned?: boolean }) {
  const [open, setOpen] = useState(false)
  const { title, ...image } = picture
  const [width, height] = [Number(image.width), Number(image.height)]
  return (
    <>
      <button type="button" className="lt-zoom" title={captioned ? undefined : title} aria-label={image.alt ? `Enlarge: ${image.alt}` : "Enlarge the image"} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <MarkdownImage {...image} style={width && height ? { width: Math.min(width, (TALLEST * width) / height) } : undefined} />
      </button>
      {open && <Lightbox of={picture} close={() => setOpen(false)} />}
    </>
  )
}

/** An image on a line of its own. Its title is the caption. */
export const ImageFigure = (picture: Picture) => (
  <figure className="lt-image">
    <Zoom {...picture} captioned />
    {picture.title && <figcaption>{picture.title}</figcaption>}
  </figure>
)
