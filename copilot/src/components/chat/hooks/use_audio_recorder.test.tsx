// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import type { TranscribeFnResult } from '../../../lib/voice/error_codes'
import { useAudioRecorder } from './use_audio_recorder'

// --- Fakes for the imperative Web APIs the hook drives -----------------------

const track = { stop: vi.fn() }
const fakeStream = { getTracks: () => [track] }

const audioContexts: FakeAudioContext[] = []
class FakeAudioContext {
  state = 'running'
  close = vi.fn().mockResolvedValue(undefined)
  constructor() {
    audioContexts.push(this)
  }
  createAnalyser() {
    return { fftSize: 0, frequencyBinCount: 128, getByteTimeDomainData: (data: Uint8Array) => data.fill(128) }
  }
  createMediaStreamSource() {
    return { connect: vi.fn() }
  }
}

const recorders: FakeMediaRecorder[] = []
// Like a browser, `stop()` turns the recorder inactive at once and delivers the last data and the stop event later.
class FakeMediaRecorder {
  static isTypeSupported = (): boolean => true
  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(_stream: MediaStream, options: { mimeType: string }) {
    this.mimeType = options.mimeType
    recorders.push(this)
  }
  start(): void {
    this.state = 'recording'
  }
  stop(): void {
    this.state = 'inactive'
    queueMicrotask(() => {
      this.ondataavailable?.({
        data: new Blob([`audio-${recorders.indexOf(this)}`], { type: this.mimeType }),
      })
      this.onstop?.()
    })
  }
}

let getUserMedia: Mock
let transcribe: Mock
let onTranscript: Mock

const renderRecorder = (maxDurationMs = 120_000) =>
  renderHook(() => useAudioRecorder({ transcribe, onTranscript, onTranscriptDelta: () => {}, maxDurationMs }))

beforeEach(() => {
  track.stop.mockClear()
  audioContexts.length = 0
  recorders.length = 0
  getUserMedia = vi.fn().mockResolvedValue(fakeStream)
  transcribe = vi
    .fn()
    .mockResolvedValue({ success: true, data: { text: 'hello world' } } satisfies TranscribeFnResult)
  onTranscript = vi.fn()
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('useAudioRecorder', () => {
  it('record() → stop() transcribes and lands back on idle with the draft text', async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    expect(result.current.status).toBe('recording')
    await act(async () => {
      result.current.stop()
    })
    expect(transcribe).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      signal: expect.any(AbortSignal),
      onDelta: expect.any(Function),
    })
    expect(onTranscript).toHaveBeenCalledWith('hello world')
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBeNull()
    // Teardown: mic track stopped + AudioContext closed.
    expect(track.stop).toHaveBeenCalled()
    expect(audioContexts[0]?.close).toHaveBeenCalled()
  })

  it('maps a denied permission to permission_denied and stays on idle', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBe('permission_denied')
  })

  it('maps a missing device to microphone_unavailable', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('none'), { name: 'NotFoundError' }))
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    expect(result.current.lastError).toBe('microphone_unavailable')
  })

  it('a server transcription failure lands on idle with lastError set', async () => {
    transcribe.mockResolvedValue({
      success: false,
      error: { code: 'service_unavailable', message: 'down' },
    } satisfies TranscribeFnResult)
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      result.current.stop()
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBe('service_unavailable')
    expect(onTranscript).not.toHaveBeenCalled()
  })

  it('cancel() during recording discards without transcribing and tears down', async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    act(() => result.current.cancel())
    expect(transcribe).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBeNull()
    expect(track.stop).toHaveBeenCalled()
  })

  it('cancel() during transcribing drops a late-resolving result (never overwrites the draft)', async () => {
    let resolveTranscribe: (value: TranscribeFnResult) => void = () => {}
    transcribe.mockReturnValue(
      new Promise<TranscribeFnResult>((resolve) => {
        resolveTranscribe = resolve
      }),
    )
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      result.current.stop()
    })
    expect(result.current.status).toBe('transcribing')
    act(() => result.current.cancel())
    expect(result.current.status).toBe('idle')
    await act(async () => {
      resolveTranscribe({ success: true, data: { text: 'late' } })
      await Promise.resolve()
    })
    expect(onTranscript).not.toHaveBeenCalled()
    expect(result.current.lastError).toBeNull()
  })

  // copilot/README.md: audio is sent only when the visitor confirms the recording, never automatically.
  it('stops capturing at maxDurationMs and sends nothing until the visitor confirms', async () => {
    vi.useFakeTimers()
    const { result } = renderRecorder(1_000)
    await act(async () => {
      await result.current.record()
    })
    expect(result.current.status).toBe('recording')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(result.current.status).toBe('limit_reached')
    expect(track.stop).toHaveBeenCalled()
    expect(transcribe).not.toHaveBeenCalled()
    await act(async () => {
      result.current.stop()
    })
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(onTranscript).toHaveBeenCalledWith('hello world')
    expect(result.current.status).toBe('idle')
  })

  it('discarding at the limit sends nothing', async () => {
    vi.useFakeTimers()
    const { result } = renderRecorder(1_000)
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_100)
    })
    act(() => result.current.cancel())
    act(() => result.current.stop())
    expect(transcribe).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
  })

  it('a transcription that throws lands on idle with an error instead of staying on transcribing', async () => {
    transcribe.mockRejectedValue(new Error('lock request failed'))
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      result.current.stop()
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBe('service_unavailable')
  })

  it('is acquiring while the permission prompt stays open, and a prompt answered after cancel changes nothing', async () => {
    vi.useFakeTimers()
    const answers: Array<(reason: unknown) => void> = []
    getUserMedia.mockReturnValueOnce(
      new Promise<MediaStream>((_resolve, reject) => {
        answers.push(reject)
      }),
    )
    const { result } = renderRecorder()
    const recordings: Promise<void>[] = []
    act(() => {
      recordings.push(result.current.record())
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(result.current.status).toBe('acquiring')
    act(() => result.current.cancel())
    await act(async () => {
      answers[0]?.(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
      await recordings[0]
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBeNull()
  })

  // A permission already answered must not flash the recording view (focus would leave the mic button).
  it('a denied permission answered at once goes straight from idle to the error', async () => {
    vi.useFakeTimers()
    // The browser answers a remembered denial after an IPC round trip, a few milliseconds.
    getUserMedia.mockReturnValueOnce(
      new Promise<MediaStream>((_resolve, reject) => {
        setTimeout(() => reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' })), 150)
      }),
    )
    const rendered: string[] = []
    const { result } = renderHook(() => {
      const recorder = useAudioRecorder({
        transcribe,
        onTranscript,
        onTranscriptDelta: () => {},
        maxDurationMs: 120_000,
      })
      rendered.push(recorder.status)
      return recorder
    })
    const recordings: Promise<void>[] = []
    act(() => {
      recordings.push(result.current.record())
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(result.current.status).toBe('idle')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
      await recordings[0]
    })
    expect(rendered).not.toContain('acquiring')
    expect(result.current.lastError).toBe('permission_denied')
  })

  it("a new recording opens on a fresh timer and waveform, not the previous recording's", async () => {
    vi.useFakeTimers()
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000)
    })
    await act(async () => {
      result.current.stop()
    })
    getUserMedia.mockReturnValueOnce(new Promise<MediaStream>(() => {}))
    act(() => {
      void result.current.record()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(result.current.status).toBe('acquiring')
    expect(result.current.elapsedMs).toBe(0)
    expect(result.current.level).toEqual([])
  })

  // Injected browser events: a recorder also stops when its microphone track ends, with no ✓.
  it('a stop the visitor did not confirm holds the audio until ✓', async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      recorders[0]?.stop()
    })
    expect(result.current.status).toBe('interrupted')
    expect(transcribe).not.toHaveBeenCalled()
    await act(async () => {
      result.current.stop()
    })
    expect(transcribe).toHaveBeenCalledTimes(1)
  })

  it('a recorder error followed by its last data and stop sends nothing', async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    const recorder = recorders[0]
    await act(async () => {
      recorder?.onerror?.()
      recorder?.stop()
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBe('recording_failed')
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('a ✓ while a stop is already under way sends the capture once', async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      recorders[0]?.stop()
      result.current.stop()
    })
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('idle')
  })

  it("a discarded recording's late data and error never reach the next recording", async () => {
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    const discarded = recorders[0]
    act(() => result.current.cancel())
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      discarded?.ondataavailable?.({ data: new Blob(['discarded-audio']) })
      discarded?.onerror?.()
    })
    expect(result.current.status).toBe('recording')
    await act(async () => {
      result.current.stop()
    })
    const sent = transcribe.mock.calls[0]?.[0]?.blob
    if (!(sent instanceof Blob)) {
      throw new Error('Nothing was sent for the second recording')
    }
    expect(await sent.text()).toBe('audio-1')
  })

  it('a transcription that never settles ends at the deadline with an error, and its late deltas are dropped', async () => {
    vi.useFakeTimers()
    transcribe.mockReturnValue(new Promise<TranscribeFnResult>(() => {}))
    const drafts: string[] = []
    const { result } = renderHook(() =>
      useAudioRecorder({
        transcribe,
        onTranscript,
        onTranscriptDelta: (text) => drafts.push(text),
        maxDurationMs: 120_000,
      }),
    )
    await act(async () => {
      await result.current.record()
    })
    await act(async () => {
      result.current.stop()
    })
    expect(result.current.status).toBe('transcribing')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000)
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.lastError).toBe('service_unavailable')
    const sent = transcribe.mock.calls[0]?.[0]
    expect(sent?.signal instanceof AbortSignal && sent.signal.aborted).toBe(true)
    act(() => sent?.onDelta('late words'))
    expect(drafts).toEqual([])
  })

  it('a discard before the acquiring view appears keeps the composer idle', async () => {
    vi.useFakeTimers()
    getUserMedia.mockReturnValueOnce(new Promise<MediaStream>(() => {}))
    const { result } = renderRecorder()
    act(() => {
      void result.current.record()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    act(() => result.current.cancel())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(result.current.status).toBe('idle')
  })

  it('a permission granted after a discard releases the microphone and starts nothing', async () => {
    const grants: Array<(stream: typeof fakeStream) => void> = []
    getUserMedia.mockReturnValueOnce(
      new Promise<typeof fakeStream>((resolve) => {
        grants.push(resolve)
      }),
    )
    const { result } = renderRecorder()
    const recordings: Promise<void>[] = []
    act(() => {
      recordings.push(result.current.record())
    })
    act(() => result.current.cancel())
    await act(async () => {
      grants[0]?.(fakeStream)
      await recordings[0]
    })
    expect(track.stop).toHaveBeenCalled()
    expect(recorders).toHaveLength(0)
    expect(result.current.status).toBe('idle')
  })

  it('dismissError() clears lastError', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    const { result } = renderRecorder()
    await act(async () => {
      await result.current.record()
    })
    expect(result.current.lastError).toBe('permission_denied')
    act(() => result.current.dismissError())
    expect(result.current.lastError).toBeNull()
  })
})
