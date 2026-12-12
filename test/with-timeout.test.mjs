import test from 'node:test'
import assert from 'node:assert/strict'
import { TimeoutError, withTimeout } from '../src/utils/withTimeout.ts'

test('a hanging call fails instead of loading forever', async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 20, 'listMessages'),
    (error) => error instanceof TimeoutError && /listMessages/.test(error.message),
  )
})

test('a fast call keeps its value and its error', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000, 'x'), 'ok')
  await assert.rejects(withTimeout(Promise.reject(new Error('boom')), 1000, 'x'), /boom/)
})

test('no timeout means no wrapper overhead', async () => {
  const inner = Promise.resolve(1)
  assert.equal(await withTimeout(inner, 0, 'x'), 1)
})
