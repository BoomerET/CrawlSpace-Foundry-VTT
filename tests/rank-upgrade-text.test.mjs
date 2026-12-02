import test from 'node:test'
import assert from 'node:assert/strict'
import { readableFormula, rankUpgradeHtml, stripRankUpgradeText, withRankUpgradeText } from '../src/rules/rank-upgrade-text.ts'

const spell = {
  description: '<p>Bolt of frost.</p>',
  damage: { formula: '1d4+INT', types: ['Cold'] },
  healing: { formula: '', rank5: '', rank10: '', rank15: '' },
  upgrades: {
    rank5: 'Add 1d4 base damage',
    rank10: 'Add 1d4 base damage. The target gains <Stiff Legs>.',
    rank15: '',
    rank5Damage: '2d4+INT',
    rank10Damage: '3d4+RANK_DIE+INT',
    rank15Damage: '',
    rank10DamageTypes: ['Cold', 'Force'],
    rank15Cooldown: '2 hours',
  },
}

test('Rank upgrades are written as a heading and one line per tier that changes something', () => {
  assert.equal(
    rankUpgradeHtml(spell),
    '<h3 class="rank-upgrades">Rank upgrades</h3><ul class="rank-upgrades">' +
      '<li><strong>Rank 5:</strong> Add 1d4 base damage. Damage 2d4 + INT.</li>' +
      '<li><strong>Rank 10:</strong> Add 1d4 base damage. The target gains &lt;Stiff Legs&gt;. Damage 3d4 + Rank die + INT. Damage type Cold and Force.</li>' +
      '<li><strong>Rank 15:</strong> Cooldown 2 hours.</li></ul>',
  )
})

test('writing the section again replaces it instead of adding another', () => {
  const once = withRankUpgradeText(spell)
  const twice = withRankUpgradeText({ ...spell, description: once })
  assert.equal(twice, once)
  assert.equal(once.match(/Rank upgrades/g).length, 1)
  assert.equal(stripRankUpgradeText(once), '<p>Bolt of frost.</p>')
  // A changed upgrade rewrites the section.
  const changed = withRankUpgradeText({ ...spell, description: once, upgrades: { rank5: 'Faster.' } })
  assert.equal(changed, '<p>Bolt of frost.</p><h3 class="rank-upgrades">Rank upgrades</h3><ul class="rank-upgrades"><li><strong>Rank 5:</strong> Faster.</li></ul>')
})

test('an item without upgrades keeps its description; an edited heading is still found', () => {
  assert.equal(withRankUpgradeText({ description: '<p>Plain.</p>', upgrades: {} }), '<p>Plain.</p>')
  assert.equal(stripRankUpgradeText('<p>A</p><h4>Rank upgrades</h4><ul><li>x</li></ul><p>B</p>'), '<p>A</p><p>B</p>')
})

test('heals, multipliers and thresholds read as what they are', () => {
  assert.match(rankUpgradeHtml({ damage: { formula: '2', healing: true }, upgrades: { rank15Damage: '4' } }), /Rank 15:<\/strong> Heals 4\./)
  assert.match(rankUpgradeHtml({ healing: { rank15: '2' }, upgrades: { rank15: 'Heal one more slot' } }), /Heal one more slot\. Heals 2\./)
  const choke = rankUpgradeHtml({
    damage: { formula: '2' },
    damageEffect: { enabled: true, damageMode: 'multiplyTotal', condition: { type: 'targetHealthAtMost', value: '10', rank5: '20' } },
    upgrades: { rank10Damage: '4' },
  })
  assert.match(choke, /Rank 5:<\/strong> Works on a target at 20% health or less\./)
  assert.match(choke, /Rank 10:<\/strong> Total damage ×4\./)
  // Numbers the text already gives aren't repeated; several lines stay apart.
  assert.match(rankUpgradeHtml({ upgrades: { rank5: 'The cooldown is 10 hours.', rank5Cooldown: '10 hours' } }), /Rank 5:<\/strong> The cooldown is 10 hours\.<\/li>/)
  assert.match(rankUpgradeHtml({ upgrades: { rank5: 'Pick a cost.\n\n3 Mana: −4 damage' } }), /Pick a cost\.<br>3 Mana: −4 damage\./)
  assert.equal(readableFormula('4d2+2*RANK_DIE+STR'), '4d2 + 2 × Rank die + STR')
})
