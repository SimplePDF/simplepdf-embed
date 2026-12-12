import { describe, expect, it } from 'vitest'
import { recordChargedDecision, shouldChargeAgainstLimit } from './http'

// The demo pays for every model call; these pin which requests reach the limiter.
const continuation = (ipHash: string): boolean => shouldChargeAgainstLimit({ ipHash, freshUserTurn: false })

describe('demo charge for continuations', () => {
  it('charges a continuation that no admitted turn precedes', () => {
    expect(continuation('ip_no_turn')).toBe(true)
  })

  it('lets an admitted turn carry nine uncharged continuations, then charges the tenth', () => {
    expect(shouldChargeAgainstLimit({ ipHash: 'ip_admitted', freshUserTurn: true })).toBe(true)
    recordChargedDecision({ ipHash: 'ip_admitted', allowed: true })
    const charges = Array.from({ length: 10 }, () => continuation('ip_admitted'))
    expect(charges).toEqual([false, false, false, false, false, false, false, false, false, true])
  })

  it('charges every continuation once the limiter denied the turn (exhausted lifetime)', () => {
    recordChargedDecision({ ipHash: 'ip_exhausted', allowed: true })
    expect(continuation('ip_exhausted')).toBe(false)
    expect(shouldChargeAgainstLimit({ ipHash: 'ip_exhausted', freshUserTurn: true })).toBe(true)
    recordChargedDecision({ ipHash: 'ip_exhausted', allowed: false })
    expect(continuation('ip_exhausted')).toBe(true)
    recordChargedDecision({ ipHash: 'ip_exhausted', allowed: false })
    expect(continuation('ip_exhausted')).toBe(true)
  })
})
