import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Just enough IndexedDB to say when the phone commits a save, undoes it, or loses the connection. */
type Tx = { oncomplete?: () => void; onabort?: () => void; error: Error | null; objectStore: () => object; options?: object }
let txs: Tx[], opens: number, openFails: boolean, closed: boolean

function open() {
  opens++
  const fails = openFails
  const req: Record<string, unknown> = { error: new Error('blocked') }
  req.result = {
    transaction: (_s: string, _m: string, options?: object) => {
      if (closed) { closed = false; throw new DOMException('closing', 'InvalidStateError') }
      const r = { result: 'id', error: null }
      const t: Tx = { error: null, options, objectStore: () => ({ put: () => r, getAll: () => r, delete: () => r }) }
      txs.push(t)
      return t
    },
  }
  queueMicrotask(() => (req[fails ? 'onerror' : 'onsuccess'] as () => void)())
  return req
}

const settle = () => new Promise((r) => setTimeout(r))
let db: typeof import('./db')
let events: string[]
beforeEach(async () => {
  txs = []; opens = 0; openFails = false; closed = false; events = []
  vi.stubGlobal('indexedDB', { open })
  vi.stubGlobal('window', { dispatchEvent: (e: Event) => events.push(e.type) })
  vi.resetModules()
  db = await import('./db')
})

describe('saving on the phone', () => {
  it('reports a save only once the phone has committed it', async () => {
    let saved = false
    const p = db.dbPut('tours', { id: 'a' }).then(() => { saved = true })
    await settle()
    expect([saved, events]).toEqual([false, []])
    txs[0].oncomplete!()
    await p
    expect([saved, events]).toEqual([true, ['tours-changed']])
    expect(txs[0].options).toEqual({ durability: 'strict' })
  })

  it('reports a save the phone undid because it is full', async () => {
    const p = db.dbPut('notes', { id: 'a' })
    const failed = expect(p).rejects.toThrow('full')
    await settle()
    txs[0].error = new Error('full')
    txs[0].onabort!()
    await failed
  })

  it('tries again after the storage failed to open', async () => {
    openFails = true
    await expect(db.dbAll('tours')).rejects.toThrow('blocked')
    openFails = false
    const p = db.dbAll('tours')
    await settle()
    txs[0].oncomplete!()
    expect(await p).toBe('id')
    expect(opens).toBe(2)
  })

  it('reconnects when the phone has closed the connection', async () => {
    closed = true
    const p = db.dbPut('notes', { id: 'a' })
    await settle()
    txs[0].oncomplete!()
    await p
    expect(opens).toBe(2)
  })
})
