import { describe, expect, it } from 'vitest'

import { resolveApiBaseUrlForProtocol } from './api'

describe('resolveApiBaseUrlForProtocol', () => {
  it('uses configured base URL when provided', () => {
    expect(resolveApiBaseUrlForProtocol('file:', 'https://api.example.com/')).toBe(
      'https://api.example.com',
    )
  })

  it('uses local desktop API endpoint for file protocol', () => {
    expect(resolveApiBaseUrlForProtocol('file:', undefined)).toBe('http://127.0.0.1:8787')
  })

  it('uses desktop API port from renderer query parameter when provided', () => {
    expect(resolveApiBaseUrlForProtocol('file:', undefined, '8799')).toBe('http://127.0.0.1:8799')
  })

  it('falls back to default desktop API port for invalid renderer query values', () => {
    expect(resolveApiBaseUrlForProtocol('file:', undefined, 'abc')).toBe('http://127.0.0.1:8787')
  })

  it('keeps relative API paths for web contexts', () => {
    expect(resolveApiBaseUrlForProtocol('http:', undefined)).toBe('')
  })
})
