import { describe, it, expect } from 'vitest'
import { pickRecorderType, extFor, fileName } from '@/lib/audioFormat'
import { micOn, micOff, playbackOn } from '@/lib/audioSession'

const recorder = (supported) => ({ isTypeSupported: (t) => supported.includes(t) })

describe('recording formats', () => {
  it('picks WebM where the browser has it (Chrome, Firefox)', () => {
    expect(pickRecorderType(recorder(['audio/webm;codecs=opus', 'audio/webm']))).toBe('audio/webm;codecs=opus')
  })
  it('picks MP4 on iPhone Safari, which has no WebM recording', () => {
    expect(pickRecorderType(recorder(['audio/mp4']))).toBe('audio/mp4')
  })
  it('lets the browser choose when nothing on the list fits', () => {
    expect(pickRecorderType(recorder([]))).toBe('')
    expect(pickRecorderType(null)).toBe('')
  })
  it('names uploads after what they really are', () => {
    expect(fileName(new Blob([], { type: 'audio/mp4' }), 'riff')).toBe('riff.m4a')
    expect(fileName(new Blob([], { type: 'audio/webm;codecs=opus' }), 'riff')).toBe('riff.webm')
    expect(fileName(new File([], 'take.wav', { type: 'audio/wav' }), 'riff')).toBe('take.wav')
    expect(extFor('audio/aac')).toBe('m4a')
  })
})

describe('iPhone audio session', () => {
  it('records with play-and-record and goes back to playback when every mic is closed', () => {
    const session = { type: 'auto' }
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true })
    playbackOn()
    expect(session.type).toBe('playback')
    micOn()
    micOn()
    playbackOn()
    expect(session.type).toBe('play-and-record')
    micOff()
    expect(session.type).toBe('play-and-record')
    micOff()
    expect(session.type).toBe('playback')
    delete navigator.audioSession
  })
})
