import test from 'node:test'
import assert from 'node:assert/strict'
import { SELECT_AFTER_SCREEN_CHANGE_MS, shouldIgnoreSelect } from '../src/glasses/inputGuards.ts'

test('a click replayed right after a screen change is ignored', () => {
  assert.equal(shouldIgnoreSelect(1000, 1000), true)
  assert.equal(shouldIgnoreSelect(1000 + SELECT_AFTER_SCREEN_CHANGE_MS - 1, 1000), true)
  assert.equal(shouldIgnoreSelect(1000 + SELECT_AFTER_SCREEN_CHANGE_MS, 1000), false)
})

test('a deliberate tap later in the same screen is kept', () => {
  assert.equal(shouldIgnoreSelect(5000, 1000), false)
  assert.equal(shouldIgnoreSelect(500, 0), false, 'no screen change yet')
  assert.equal(shouldIgnoreSelect(500, 900), false, 'clock before the change is not a ghost click')
})
