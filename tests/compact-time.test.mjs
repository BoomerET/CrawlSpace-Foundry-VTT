import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compactTime } from '../src/rules/time.ts'

test('zero units are left out', () => {
  assert.equal(compactTime(60, 30), '1m')
  assert.equal(compactTime(90, 30), '1m 30s')
  assert.equal(compactTime(7200 + 300, 30), '2h 5m')
  assert.equal(compactTime(30 * 3600 + 3, 30), '1d 3s')
})
test('a finished cooldown reads 0s', () => assert.equal(compactTime(-5, 30), '0s'))
