import Redis from 'ioredis'
import { afterAll, describe, expect, it, vi } from 'vitest'

// Against a real Redis-protocol server: two module instances stand for two
// containers sharing one store. Runs when COPILOT_TEST_REDIS_URL is set, e.g.
// `docker run --rm -p 127.0.0.1:6390:6379 valkey/valkey:8` and
// COPILOT_TEST_REDIS_URL=redis://127.0.0.1:6390.
const redisUrl = process.env.COPILOT_TEST_REDIS_URL

const importInstance = async () => {
  vi.resetModules()
  process.env.REDIS_URL = redisUrl
  process.env.IP_HASH_SALT = 'test-salt'
  const module = await import('./rate_limit')
  await vi.waitFor(() => expect(module.rateLimiter.isReady()).toBe(true))
  return module.rateLimiter
}

describe.skipIf(redisUrl === undefined)('rate_limit chat admission across instances (Redis)', () => {
  const cleanup = new Redis(redisUrl ?? '', { lazyConnect: true })
  afterAll(async () => {
    await cleanup.quit()
  })

  it('shares an admitted turn continuations across instances, up to the lifetime boundary', async () => {
    const ipHash = `ip_${Date.now()}`
    const request = { bucket: 'demo', ipHash, lifetime: 2 }
    const instanceA = await importInstance()
    const instanceB = await importInstance()

    expect(await instanceA.admitChatRequest({ ...request, freshUserTurn: true })).toEqual({
      charged: true,
      decision: { allowed: true, remaining: 1 },
    })
    expect(await instanceB.admitChatRequest({ ...request, freshUserTurn: false })).toEqual({ charged: false })

    expect(await instanceB.admitChatRequest({ ...request, freshUserTurn: true })).toEqual({
      charged: true,
      decision: { allowed: true, remaining: 0 },
    })
    expect(await instanceA.admitChatRequest({ ...request, freshUserTurn: false })).toEqual({ charged: false })

    expect(await instanceA.admitChatRequest({ ...request, freshUserTurn: true })).toEqual({
      charged: true,
      decision: { allowed: false, reason: 'lifetime' },
    })
    expect(await instanceB.admitChatRequest({ ...request, freshUserTurn: false })).toEqual({
      charged: true,
      decision: { allowed: false, reason: 'lifetime' },
    })
    await cleanup.connect()
    await cleanup.del(`rl:demo:${ipHash}`, `rl:demo:${ipHash}:continuations`)
  })
})
