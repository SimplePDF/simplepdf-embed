import { isVaultAvailable, readVaultStateUnlocked, sttCredentialKey, VAULT_LOCK_NAME } from './key_vault'
import type { ByokSttConfig } from './providers'

// The authoritative revocation boundary for BYOK provider dispatch (P070-02 V4
// #1). A `forget` takes the vault's EXCLUSIVE lock; every dispatch takes the
// SHARED lock, fresh-reads the credential INSIDE the lock, verifies it still
// matches the frozen selection, and runs the provider call while still holding
// the lock. Web-Locks reader/writer ordering then guarantees: a `forget`
// queued during a dispatch waits for it to finish, and a dispatch queued after
// a `forget` waits behind it — so a forgotten key can never be used by a later
// request. This lock + the fresh-read inside it are the sole revocation
// authority.

// Local (not exported — callers use the inferred return type). `revoked` =
// the frozen credential is no longer the active one under `frozenKey` (removed,
// or — for the single-slot `custom` key — replaced by a different endpoint).
type SttDispatchResult<TResult> =
  | { kind: 'ran'; result: TResult }
  | { kind: 'revoked' }
  | { kind: 'unavailable' } // vault primitives missing
  | { kind: 'cancelled' } // the caller aborted before/at dispatch

// Runs `run` with the CURRENT active STT credential, but only if it still
// matches the provider and endpoint disclosed before recording. `signal`
// cancels a pending lock acquisition too (V5 #2), so a cancelled recording
// leaves no queued provider call.
export const dispatchSttUnderFreshCredential = async <TResult>({
  frozen,
  signal,
  run,
}: {
  frozen: ByokSttConfig
  signal: AbortSignal
  run: (config: ByokSttConfig) => Promise<TResult>
}): Promise<SttDispatchResult<TResult>> => {
  if (!isVaultAvailable()) {
    return { kind: 'unavailable' }
  }
  try {
    const outcome = await navigator.locks.request(
      VAULT_LOCK_NAME,
      { mode: 'shared', signal },
      async (): Promise<SttDispatchResult<TResult>> => {
        const load = await readVaultStateUnlocked()
        const vault = load.kind === 'loaded' ? load.vault : null
        const frozenKey = sttCredentialKey(frozen)
        const fresh =
          vault !== null && vault.sttActive === frozenKey ? (vault.sttCredentials[frozenKey] ?? null) : null
        if (
          fresh === null ||
          fresh.provider !== frozen.provider ||
          fresh.model !== frozen.model ||
          (frozen.provider === 'custom' && fresh.provider === 'custom' && fresh.baseUrl !== frozen.baseUrl)
        ) {
          return { kind: 'revoked' }
        }
        return { kind: 'ran', result: await run(fresh) }
      },
    )
    return outcome
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { kind: 'cancelled' }
    }
    throw error
  }
}
