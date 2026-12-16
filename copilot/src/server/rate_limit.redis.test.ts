import { createServer, type Socket } from 'node:net'
import Redis from 'ioredis'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { RateLimiter } from './rate_limit'

// The cross-instance suite runs against a real Redis-protocol server: two module
// instances stand for two containers sharing one store. It runs when
// COPILOT_TEST_REDIS_URL is set, e.g. `docker run --rm -p 127.0.0.1:6390:6379
// valkey/valkey:8` and COPILOT_TEST_REDIS_URL=redis://127.0.0.1:6390.
const redisUrl = process.env.COPILOT_TEST_REDIS_URL

const importInstance = async (options?: { url: string }): Promise<RateLimiter> => {
  vi.resetModules()
  process.env.REDIS_URL = options?.url ?? redisUrl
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

  // Credits never expire, and two continuations arriving together at two
  // instances once the allowance ran out are decided one after the other.
  it('keeps the allowance without expiry and decides concurrent continuations atomically, on the last lifetime turn', async () => {
    const ipHash = `ip_concurrent_${Date.now()}`
    const lastTurn = { bucket: 'demo', ipHash, lifetime: 2 }
    const instanceA = await importInstance()
    const instanceB = await importInstance()
    await instanceA.admitChatRequest({ ...lastTurn, freshUserTurn: true })
    if (cleanup.status !== 'ready') {
      await cleanup.connect()
    }
    expect(await cleanup.ttl(`rl:demo:${ipHash}:continuations`)).toBe(-1)
    for (let index = 0; index < 9; index += 1) {
      await instanceB.admitChatRequest({ ...lastTurn, freshUserTurn: false })
    }
    const together = await Promise.all([
      instanceA.admitChatRequest({ ...lastTurn, freshUserTurn: false }),
      instanceB.admitChatRequest({ ...lastTurn, freshUserTurn: false }),
    ])
    expect(together.filter((admission) => admission.charged)).toEqual([
      { charged: true, decision: { allowed: true, remaining: 0 } },
    ])
    expect(together.filter((admission) => !admission.charged)).toHaveLength(1)
    expect(await instanceB.admitChatRequest({ ...lastTurn, freshUserTurn: false })).toEqual({
      charged: false,
    })
    await cleanup.del(`rl:demo:${ipHash}`, `rl:demo:${ipHash}:continuations`)
  })
})

// A Redis-protocol stand-in: it answers the connection handshake (INFO, CLIENT) so the limiter reports ready.
// Its first connection then never answers a command, as an unresponsive Redis does; later connections answer
// every EVAL as a first admitted turn. EVALs are counted per connection.
describe('rate_limit chat admission against an unresponsive Redis', () => {
  it('fails closed instead of hanging, and never replays the failed admission after reconnecting', {
    timeout: 15_000,
  }, async () => {
    const connections: Socket[] = []
    const evalsByConnection: number[] = []
    const redis = createServer((socket) => {
      const index = connections.push(socket) - 1
      evalsByConnection[index] = 0
      const pending = { input: '' }
      socket.on('data', (chunk) => {
        pending.input += chunk.toString('utf8')
        const headers = [...pending.input.matchAll(/\*\d+\r\n\$\d+\r\n(\w+)\r\n/g)]
        const last = headers.at(-1)
        if (last?.index !== undefined) {
          pending.input = pending.input.slice(last.index + last[0].length)
        }
        for (const [, command] of headers) {
          switch (command?.toUpperCase()) {
            case 'INFO':
              socket.write('$11\r\nloading:0\r\n\r\n')
              break
            case 'CLIENT':
              socket.write('+OK\r\n')
              break
            case 'EVAL':
              evalsByConnection[index] = (evalsByConnection[index] ?? 0) + 1
              if (index > 0) {
                socket.write(':1\r\n')
              }
              break
            default:
              break
          }
        }
      })
    })
    await new Promise<void>((resolve) => redis.listen(0, '127.0.0.1', resolve))
    const address = redis.address()
    if (address === null || typeof address === 'string') {
      throw new Error('The Redis stand-in is not listening on a port')
    }
    const turn = { bucket: 'demo', ipHash: 'ip_unresponsive', lifetime: 2, freshUserTurn: true }
    try {
      const limiter = await importInstance({ url: `redis://127.0.0.1:${address.port}` })
      expect(await limiter.admitChatRequest(turn)).toMatchObject({
        charged: true,
        decision: {
          allowed: false,
          reason: 'system_failure',
          detail: expect.stringContaining('Command timed out'),
        },
      })
      connections[0]?.destroy()
      await vi.waitFor(() => expect(connections.length === 2 && limiter.isReady()).toBe(true), {
        timeout: 5_000,
      })
      expect(await limiter.admitChatRequest(turn)).toEqual({
        charged: true,
        decision: { allowed: true, remaining: 1 },
      })
      expect(evalsByConnection).toEqual([1, 1])
    } finally {
      for (const socket of connections) {
        socket.destroy()
      }
      await new Promise<void>((resolve) => redis.close(() => resolve()))
    }
  })
})
