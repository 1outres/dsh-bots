import { useRef } from "react"
import { IconClose } from "../icons"
import type { Translate } from "../types"
import { Button } from "../ui"
import { useLayer } from "../ui/layers"

export interface ImageViewerProps {
  readonly t: Translate
  readonly src: string
  readonly alt: string
  onClose(): void
}

export function ImageViewer(props: ImageViewerProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer(ref, { active: true, trap: true, onEscape: props.onClose })
  return (
    <div
      ref={ref}
      className="dshb-mv-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={props.alt}
      tabIndex={-1}
      data-dshb-image-viewer=""
    >
      <div className="dshb-mv-viewer-mask" aria-hidden="true" onClick={props.onClose} />
      <img className="dshb-mv-viewer-image" src={props.src} alt={props.alt} draggable={false} />
      <span className="dshb-mv-viewer-close">
        <Button
          variant="icon"
          label={props.t("mainView.closeImage")}
          onClick={props.onClose}
          marks={{ "data-dshb-image-viewer-close": "" }}
        >
          <IconClose size={16} />
        </Button>
      </span>
    </div>
  )
}
