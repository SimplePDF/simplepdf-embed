import { expect, it } from 'vitest'
import { applyDemoPreflight } from './gate'

// srvx wires a request's disconnect watcher on the first read of `signal`. A read after the gate's first await
// misses a visitor who leaves while the gate runs, and the provider call then runs to its deadline.
it('reads the visitor signal before its first await', () => {
  const reads: string[] = []
  class SrvxLikeRequest extends Request {
    get signal(): AbortSignal {
      reads.push('signal')
      return super.signal
    }
  }
  const pending = applyDemoPreflight(new SrvxLikeRequest('http://localhost/api/chat', { method: 'POST' }))
  expect(reads).toEqual(['signal'])
  return pending
})
