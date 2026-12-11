import { NestClient } from '@nest/sdk'

export const api = new NestClient({
  baseUrl: window.location.origin,
  timeoutMs: 40_000,
})
