export type ChannelTargets =
  | { readonly kind: "all" }
  | { readonly kind: "channels"; readonly channelIds: readonly string[] }

export const ALL_CHANNELS: ChannelTargets = { kind: "all" }

export const someChannels = (channelIds: Iterable<string>): ChannelTargets => ({
  kind: "channels",
  channelIds: [...new Set(channelIds)],
})

export const targetsChannel = (targets: ChannelTargets, channelId: string): boolean =>
  targets.kind === "all" || targets.channelIds.includes(channelId)
