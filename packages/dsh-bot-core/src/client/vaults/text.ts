import type { ConnectorText } from "@loutres/dsh-connectors/contract"
import type { VaultFieldKind, VaultGrantView, VaultProviderStatus } from "../../shared/vaults"
import { localeFormat } from "../locale-format"
import type { Translate } from "../types"
import type { PillTone } from "../ui"

export const kindLabel = (t: Translate, kind: VaultFieldKind) => t(`vaults.kind.${kind}`)

export const kindsLabel = (t: Translate, kinds: readonly VaultFieldKind[]) =>
  kinds.map((kind) => kindLabel(t, kind)).join(", ")

export function removeAccountDescription(t: Translate, grants: number): string {
  return grants === 0
    ? t("vaults.confirm.remove.empty")
    : localeFormat(t).count("vaults.confirm.remove.description", grants)
}

export function grantUseText(
  t: Translate,
  grant: Pick<VaultGrantView, "lastUsedAt">,
  now: number,
): string {
  return grant.lastUsedAt === undefined
    ? t("logins.neverUsed")
    : t("logins.lastUsed", { time: localeFormat(t).relative(grant.lastUsedAt, now, "elapsed") })
}

export function providerPill(
  t: Translate,
  status: VaultProviderStatus,
): { readonly tone: PillTone; readonly label: string } {
  switch (status.state) {
    case "ready":
      return { tone: "success", label: t("vaults.provider.ready") }
    case "preparing":
      return { tone: "busy", label: t("vaults.provider.preparing") }
    case "failed":
      return { tone: "danger", label: t("vaults.provider.failed") }
  }
}

export type ResolveText = (text: ConnectorText) => string
