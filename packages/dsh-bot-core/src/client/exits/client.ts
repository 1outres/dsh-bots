import type { BotExitsView, BotRoute, ExitAddRequest } from "../../shared/exits"
import type { Observable } from "../observable"
import type { BotExitsRemote, RemoteMount } from "../remote"
import { type FeedState, followed, mountedRemote, unwrap } from "../remote-feed"
import type { RemoteResult } from "../types"

export interface ExitsClient extends Observable<FeedState<BotExitsView>> {
  addExit(request: ExitAddRequest): Promise<BotExitsView>
  replaceExitKey(exitId: string, config: string): Promise<BotExitsView>
  removeExit(exitId: string): Promise<BotExitsView>
  clearExit(exitId: string): Promise<BotExitsView>
  forgetAbandonedGateways(exitId: string): Promise<BotExitsView>
  checkExits(): Promise<BotExitsView>
  setRoute(botId: string, route: BotRoute): Promise<BotExitsView>
}

async function exitsOf(mount: Promise<RemoteMount>): Promise<BotExitsRemote> {
  return (await mountedRemote(mount)).botExits
}

export function createExitsClient(mount: Promise<RemoteMount>): ExitsClient {
  const feed = followed(
    (remote: BotExitsRemote) => remote.watch(),
    () => exitsOf(mount),
  )
  const call = async <T>(run: (remote: BotExitsRemote) => Promise<RemoteResult<T>>) =>
    unwrap(await run(await exitsOf(mount)))
  return {
    getSnapshot: feed.getSnapshot,
    subscribe: feed.subscribe,
    addExit: (request) => call((remote) => remote.addExit(request)),
    replaceExitKey: (exitId, config) => call((remote) => remote.replaceExitKey(exitId, config)),
    removeExit: (exitId) => call((remote) => remote.removeExit(exitId)),
    clearExit: (exitId) => call((remote) => remote.clearExit(exitId)),
    forgetAbandonedGateways: (exitId) => call((remote) => remote.forgetAbandonedGateways(exitId)),
    checkExits: () => call((remote) => remote.checkExits()),
    setRoute: (botId, route) => call((remote) => remote.setRoute(botId, route)),
  }
}
