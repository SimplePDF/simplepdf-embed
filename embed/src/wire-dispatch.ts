// Lets page-level tools reach an open editor in its wire shape (snake_case, what the tool records
// promise an agent), which the public handle does not carry: its actions speak camelCase.

import type { WireType } from './generated/contract'
import type { BridgeResult, Embed } from './types'

export type WireDispatch = (params: {
  wireType: WireType
  data: unknown
  signal: AbortSignal | undefined
}) => Promise<BridgeResult<unknown>>

const dispatchByEmbed = new WeakMap<Embed, WireDispatch>()

export const setWireDispatch = (embed: Embed, dispatch: WireDispatch): void => {
  dispatchByEmbed.set(embed, dispatch)
}

export const getWireDispatch = (embed: Embed): WireDispatch | undefined => dispatchByEmbed.get(embed)
