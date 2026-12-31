import type { ConnectorText } from "@loutres/dsh-connectors/contract"

export interface HandoffWording {
  readonly thing: string
  readonly requestTool: string
  readonly operating: ConnectorText
  readonly waiting: ConnectorText
  readonly idle: ConnectorText
}
