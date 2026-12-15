import { test } from 'node:test'
import assert from 'node:assert/strict'
import { examineRole, partyExamineFlag, picksPartyExamine } from '../src/rules/examine.ts'

test('ownership levels map to the examine roles', () => {
  assert.equal(examineRole({ default: 0 }, null, 'u1', false), 'none')
  assert.equal(examineRole({ default: 0, u1: 1 }, null, 'u1', false), 'crawler')
  assert.equal(examineRole({ default: 0, u1: 1 }, { u1: true }, 'u1', false), 'party')
  assert.equal(examineRole({ default: 0, u1: 2 }, { u1: true }, 'u1', false), 'full')
  assert.equal(examineRole({ default: 0, u1: 3 }, null, 'u1', false), 'full')
  assert.equal(examineRole({ default: 0 }, null, 'gm', true), 'full')
})

test("a user without a row of their own gets the Default row's role", () => {
  assert.equal(examineRole({ default: 1 }, null, 'u1', false), 'crawler')
  assert.equal(examineRole({ default: 1 }, { default: true }, 'u1', false), 'party')
  // Their own row wins, Party Examine flag and all.
  assert.equal(examineRole({ default: 1, u1: 1 }, { default: true }, 'u1', false), 'crawler')
  assert.equal(examineRole({ default: 1, u2: 0 }, { default: true }, 'u2', false), 'none')
  assert.equal(examineRole({}, null, 'u1', false), 'none')
})

test('the dialog keeps Party Examine only on Limited rows', () => {
  assert.deepEqual(
    partyExamineFlag({ default: { level: 1, party: true }, u1: { level: 1, party: false }, u2: { level: 2, party: true }, u3: { level: 1, party: true } }),
    { default: true, u3: true },
  )
  assert.equal(picksPartyExamine({ u1: true }, 'u1', 1), true)
  assert.equal(picksPartyExamine({ u1: true }, 'u1', 2), false)
  assert.equal(picksPartyExamine(null, 'u1', 1), false)
})
