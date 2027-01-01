import { expect, it, vi } from 'vitest'
import * as S from './storage'

it('keeps the app going when the browser blocks storage', () => {
  const denied = { get localStorage() { throw new DOMException('denied', 'SecurityError') }, sessionStorage: {} } as unknown as Window & typeof globalThis
  Object.defineProperty(denied, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError') } })
  S.guardStorage(denied)
  expect(S.storageBlocked).toBe(true)
  denied.localStorage.setItem('a', '1')
  expect(denied.localStorage.getItem('a')).toBe('1')
  expect(denied.localStorage.getItem('b')).toBeNull()
  denied.localStorage.removeItem('a')
  expect(denied.localStorage.length).toBe(0)
})
it('does not throw when a preference cannot be kept', () => {
  vi.stubGlobal('localStorage', { setItem: () => { throw new DOMException('full', 'QuotaExceededError') } })
  expect(() => S.remember('a', '1')).not.toThrow()
})
