import type { ConversationContentInput } from "../dsh/conversation"
import { FACTORY, type RenderFactory } from "../dsh/slots"

export interface ManagedWaitCardFace {
  openWorkspace(workspaceId: string, adopt: (sessionId: string) => void): Promise<void>
}

export interface ManagedWaitCardProps extends ManagedWaitCardFace {
  readonly renderFactorySlot: RenderFactory
}

function NoManagedWaitViews() {
  return null
}

export function ManagedWaitCard(props: ManagedWaitCardProps) {
  const input: ConversationContentInput = {
    variant: "embedded",
    phase: "active",
    hero: false,
    onWorkspaceSelected: props.openWorkspace,
  }
  return props.renderFactorySlot(FACTORY.conversationContent, input, {
    slots: { views: NoManagedWaitViews },
  })
}
