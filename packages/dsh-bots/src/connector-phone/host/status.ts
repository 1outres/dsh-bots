import type { ConnectorStatus, ConnectorStatusSource } from "@loutres/dsh-connectors/contract"
import type { HumanControl } from "../../handoff"
import type { PhoneView } from "../shared/pool"
import type { PhoneDesk } from "./desk"

const STAGES: Record<PhoneView["stage"], ConnectorStatus> = {
  setup: { tone: "warning", text: { en: "The phone must be set up", ja: "端末の準備待ち" } },
  reset: { tone: "warning", text: { en: "The phone must be reset", ja: "端末の初期化待ち" } },
  free: { tone: "neutral", text: { en: "No phone", ja: "端末なし" } },
  leased: { tone: "neutral", text: { en: "Phone", ja: "端末" } },
  kept: { tone: "neutral", text: { en: "Released, data kept", ja: "解放済み（データあり）" } },
  broken: { tone: "warning", text: { en: "The phone is broken", ja: "端末が故障中" } },
  retired: { tone: "warning", text: { en: "The phone is retired", ja: "端末は廃止済み" } },
}

function statusOf(desk: PhoneDesk, botId: string): ConnectorStatus {
  const phone = desk.phoneOf(botId)
  if (phone === undefined) {
    return desk.waits(botId)
      ? { tone: "neutral", text: { en: "Waiting for a phone", ja: "端末の空き待ち" } }
      : STAGES.free
  }
  if (phone.stage !== "leased") return STAGES[phone.stage]
  if (phone.exit && !phone.routed) {
    return {
      tone: "warning",
      text: { en: "The phone waits for its VPN exit", ja: "端末は VPN の出口を待っています" },
    }
  }
  if (!phone.routed) {
    return {
      tone: "warning",
      text: { en: "Confirm the phone's network", ja: "端末の通信経路の確認待ち" },
    }
  }
  if (phone.problem !== null) {
    return { tone: "warning", text: { en: "The phone has a problem", ja: "端末に問題あり" } }
  }
  const model = phone.model ?? phone.id
  return { tone: "neutral", text: { en: model, ja: model } }
}

export function phoneStatus(desk: PhoneDesk, control: HumanControl): ConnectorStatusSource {
  return {
    read(target) {
      if (target.kind !== "bot") return undefined
      const { controller, request } = control.view(target.id)
      return controller === "human" || request !== undefined
        ? control.status(target.id)
        : statusOf(desk, target.id)
    },
    subscribe(listener) {
      const offs = [
        desk.subscribe(() => {
          for (const id of desk.botIds()) listener({ kind: "bot", id })
        }),
        control.subscribe((id) => listener({ kind: "bot", id })),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  }
}
