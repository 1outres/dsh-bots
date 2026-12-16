import type { Translate } from "../types"

export function UnreadLine(props: { readonly t: Translate }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: -
    <div className="dshb-mv-unread" role="separator" data-dshb-main-view-unread="">
      <span>{props.t("mainView.unread")}</span>
    </div>
  )
}
