import { describe, it, expect, beforeEach } from 'vitest'
import { report, resetForTests } from '@/lib/reportErrors'

describe('browser error reports', () => {
  beforeEach(() => resetForTests())
  it('sends the message, stack and page, not more than 5 per page', () => {
    const sent = []
    const send = (b) => sent.push(JSON.parse(b))
    for (let i = 0; i < 8; i++) report(`boom ${i}`, 'at x', send)
    expect(sent).toHaveLength(5)
    expect(sent[0]).toEqual({ message: 'boom 0', stack: 'at x', where: '/' })
  })
  it('skips harmless browser noise', () => {
    const sent = []
    expect(report('ResizeObserver loop completed with undelivered notifications', '', (b) => sent.push(b))).toBe(false)
    expect(sent).toHaveLength(0)
  })
})
