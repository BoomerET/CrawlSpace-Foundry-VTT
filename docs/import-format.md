# CrawlSpace import format

One JSON file imports a single race, class, skill or spell, or a whole batch of them, **with their rules**. The
rules make the entry work at the table: bonuses apply on their own, "of your choice" benefits ask the crawler when
the race or class is applied, and triggered benefits ("after you kill an enemy…") happen when their trigger does.

**To import:** in Foundry, open the Items sidebar and click **Import homebrew** (GMs only). Pick the file. The
window lists what the file holds and anything wrong with it, then imports into a world folder or the homebrew
compendiums. An entry with the same name and type already there is replaced, so you can fix a file and import it
again. From a macro: `game.crawlspace.importHomebrew(json)`.

Examples: [`import-examples/one-class.json`](import-examples/one-class.json) (one class) and
[`import-examples/batch.json`](import-examples/batch.json) (a race, a class, a skill and a spell).

## The file

```json
{
  "crawlspaceImport": 1,
  "source": "My Homebrew Document",
  "entries": [ { "type": "class", "name": "…" }, { "type": "skill", "name": "…" } ]
}
```

- `crawlspaceImport`: the format version (1).
- `source`: where the entries come from. It names the world folder they import into, and each entry's source.
- `entries`: the races, classes, skills and spells.

A file can also be just a list of entries (`[ … ]`) or a single entry (`{ "type": "class", … }`).

Text fields are plain text; blank lines start new paragraphs. Every field except `type` and `name` is optional.

## Races and classes

```json
{
  "type": "class",
  "name": "Arena Showboat",
  "description": "You fight for the crowd.",
  "classTypes": "Barbarian, Bard",
  "stats": { "str": 2, "cha": 2 },
  "dr": 1,
  "skills": [ { "name": "Performance", "ranks": 2 } ],
  "spells": [ { "name": "Shield", "ranks": 1 } ],
  "benefits": [ … ],
  "detriments": [ … ],
  "choices": [ … ]
}
```

| Field | What it is |
| --- | --- |
| `stats` | Stat bonuses (`str`, `int`, `con`, `dex`, `cha`; negative for a penalty). |
| `dr` | DR bonus. |
| `skills`, `spells` | Ranks granted: `{ "name", "ranks", "training" }`. `training` is `standard` (default), `passive`, `unusual` or `unusualPassive`. A plain string means 1 rank. |
| `benefits`, `detriments` | What the race or class gives. Each one becomes an ability on the crawler. |
| `choices` | Choices the race or class makes as a whole, such as "+2 to two of these Skills" (see below). |
| `rules` | Rules for the race or class as a whole, not tied to one benefit. |
| Races | `origin` (`Earth` or another world), `size`, `hobbySkill`, `popularity`. |
| Classes | `classTypes`, `prerequisites`, `earthClass` (true/false). |
| Both | `notes`, `tags`, `img` (an icon path), `pages`. |

Stats, DR, skills and spells already work without rules: they become the race's or class's **Build** effect.

### Benefits and detriments

```json
{
  "name": "Crowd Favorite",
  "description": "Once per combat, after you kill an enemy, roll Performance. On an Amazing Success or better, gain 1 Popularity.",
  "rules": [
    { "rule": "rollCheck", "when": "kill", "limit": "combat", "skill": "Performance", "atLeast": "amazing", "award": "popularity", "amount": 1 }
  ]
}
```

- `name`, `description`: what shows on the ability.
- `rules`: what it does (see **Rules**). A benefit with no rules is a description only. That suits clubs, guilds,
  patrons and other things the GM handles. Damage responses in the description ("Resistance to Fire damage") are
  still picked up from the text.
- `choice`: something the crawler picks when the race or class is applied. Write `{choice}` in a rule where the
  pick goes.
- `choices`: further choices on the same benefit, each with its own rules (`{ "choice": …, "rules": [ … ] }`).
  Use this for "+2 in one Force Spell and one Sonic Spell".
- `pickOne`: a group label (such as `Subrace`). The crawler takes one benefit of each group (see **Pick one**).
- `tier`, `count`, `target`: the build-point fields from the builder, if you use them.

### Choices

```json
{
  "name": "Signature Weapon",
  "description": "+2 in a Weapon Skill of your choice",
  "choice": { "kind": "skill", "filter": "weapon" },
  "rules": [ { "rule": "baseSkillRank", "target": "{choice}", "value": 2 } ]
}
```

| Field | What it is |
| --- | --- |
| `kind` | `skill`, `spell`, `stat`, `damageType`, or `option` (pick from `options`). |
| `filter` | Skills: `weapon` (attack skills), `melee`, `ranged`, `crafting`, or a stat (`cha` for "a Charisma-based Skill"). Spells: `heal`, `passive`, or a damage type (`fire`). Blank for any. |
| `options` | A fixed list to pick from, such as `["Rapier", "Longsword"]`. With a kind, it narrows that kind's list. |
| `count` | How many different picks (default 1). Each pick gets its own copy of the rules that use `{choice}`. |
| `prompt` | The question to ask. Defaults to the benefit's description. |

When the race or class is applied, one window asks every choice it makes. The picks fill `{choice}`, and the
ability's description says what was chosen. A skill given ranks is added to the crawler if they don't have it.
A spell picked this way is added from the compendium.

A choice that belongs to the race or class as a whole goes in `choices` at the top level:

```json
"choices": [
  {
    "name": "Two Fighter Skills",
    "choice": { "kind": "option", "options": ["Aiming", "Catcher", "Shield Block"], "count": 2, "prompt": "+2 to two of these Skills" },
    "rules": [ { "rule": "baseSkillRank", "target": "{choice}", "value": 2 } ]
  }
]
```

### Pick one (subraces)

Benefits with the same `pickOne` label form a group, and the crawler takes one of them when the race or class is
applied. Use this for subraces, or "choose one of these paths". Only the picked benefit becomes an ability, with its
rules. A choice on a group member (such as "choose 3 Skills") is asked only when that member is picked.

```json
"benefits": [
  { "name": "Furry", "description": "Soft, fabric-like fur." },
  {
    "name": "Porcine", "pickOne": "Subrace", "description": "+5 Strength and Constitution, Martial Fighting at Level 5.",
    "rules": [
      { "rule": "baseStatBonus", "stat": "STR", "value": 5 },
      { "rule": "baseStatBonus", "stat": "CON", "value": 5 },
      { "rule": "baseSkillRank", "target": "Martial Fighting", "value": 5 }
    ]
  },
  {
    "name": "Humanoid", "pickOne": "Subrace", "description": "+5 to three Skills of your choice.",
    "choice": { "kind": "skill", "count": 3 },
    "rules": [{ "rule": "baseSkillRank", "target": "{choice}", "value": 5 }]
  }
]
```

A group needs at least two benefits. A spell a picked benefit's rules give ranks in is added to the crawler.

## Skills and spells

```json
{
  "type": "skill",
  "name": "Shield Wall",
  "stat": "CON",
  "check": "Unopposed",
  "description": "Plant your shield and hold the line.",
  "cooldown": "1 hour",
  "rank5": "The DR bonus becomes 2.",
  "rules": [ { "rule": "dr", "value": 1 } ],
  "rulesAtRank": { "5": [ { "rule": "dr", "value": 1 } ] }
}
```

| Field | What it is |
| --- | --- |
| `stat` | `STR`, `INT`, `CON`, `DEX` or `CHA`. The default is DEX for skills and INT for spells. |
| `check` | `Unopposed`, `Opposed` or `Passive`. |
| `attack` | true for an attack skill or spell. |
| `unarmed` | true for an unarmed attack. |
| `damage`, `damageTypes`, `armorPiercing` | The damage formula (`1d6+STR`, `RANK_DIE`, `F` for the floor), its types, and whether it pierces armor. |
| `healing` | A healing formula in Health Bar slots, for a healing skill or spell. |
| `rank5`, `rank10`, `rank15` | What it gains at those Ranks, as text. |
| `damageAtRank`, `healingAtRank` | Formulas that replace the damage or healing from a Rank: `{ "5": "2d6", "10": "3d6" }`. |
| `cooldown` | Such as `1 hour`, `30 hours`, `1 day`. |
| `rules` | Rules that apply while the crawler has it. On a spell they apply when it is cast. |
| `rulesAtRank` | Rules that start at a Rank: `{ "5": [ … ] }`. |
| Spells | `mana`, `range`, `duration`. |

## Rules

A rule is `{ "rule": "<id>", …its fields }`. These are the same rules as the **Rules** list on any effect in
Foundry, so anything you can build there you can write here. Unknown rules or fields are reported by name when you
import.

### Bonuses (always on)

| Rule | Fields | Example |
| --- | --- | --- |
| `statBonus` | `stat`, `value` | `{ "rule": "statBonus", "stat": "STR", "value": 2 }`. With a stat choice, `"stat": "{choice}"`. |
| `baseStatBonus` | `stat`, `value` | The stat's base value (what a race or class adds). |
| `statModifier` | `stat`, `value` | The stat's modifier. |
| `statPercent` | `stat`, `value` | A percentage of the stat. |
| `skillRank`, `baseSkillRank` | `target` (skill names, comma-separated), `value` | `{ "rule": "baseSkillRank", "target": "Stealth, Ambush", "value": 2 }`. Use `baseSkillRank` for what a race or class grants. |
| `spellRank`, `baseSpellRank` | `target`, `value` | As above, for spells. |
| `rankCap` | `target`, `value` (20) | `{ "rule": "rankCap", "target": "Dodge", "value": 20 }`. The skill can be raised to Rank 20 (from Floor 7). |
| `dr`, `evade`, `move`, `step`, `mana`, `extraActions`, `hotlist` | `value` | `{ "rule": "move", "value": 5 }` |
| `healthBonus` | `target` (slots, such as `1,2,3`), `value` | Extra health in those Health Bar slots. |
| `resistance`, `vulnerability`, `immunity` | `value` (a damage type) | `{ "rule": "resistance", "value": "Fire" }` |
| `conditionImmunity` | `value` (a condition) | `{ "rule": "conditionImmunity", "value": "Poisoned" }` |
| `rollMode` | `kind` (`checkMode`, `attackMode`, `evadeMode`, `incomingAttackMode`), `target` (skill names, stat codes such as `INT`, or `All`), `value` (`advantage` or `disadvantage`) | `{ "rule": "rollMode", "kind": "checkMode", "target": "Repair", "value": "advantage" }` |
| `damageBonus` | `value` (a formula), `scope` (`melee`, `ranged`, `weapon`, `skills`, `spells`, or blank for the named attacks), `target` (skill, spell or weapon names), `types`, `pierce` (`yes`/`no`) | Rage: `{ "rule": "damageBonus", "value": "@slotsLost", "scope": "melee" }` |
| `armorPiercing`, `areaDamageHalf` | none | |
| `magicDamageCap` | `target` (`Skills`, `Spells`, or blank) | |
| `regenPerRound`, `manaPerRound` | `value`, `interval`, `fastInterval`, `fastStat` | `{ "rule": "regenPerRound", "value": 1, "interval": "1 round" }` |
| `inherentSpell` | `target`, `value` (Rank), `cooldown` | A spell the crawler can cast innately. |
| `conditionShield` | `slots`, `perSlot`, `scope` | Temporary shield slots. |
| `adoptForm` | see the rules editor | Take on another race or class (Changeling). |
| `modLoss` | `stat`, `scope` (`all`, `attack,evade`, `attack`, `evade`, `check`) | The stat's modifier isn't added to those rolls. |
| `cleanupDamage` | `formula`, `types` | Damage taken at Clean Up. |
| `lightOrb` | `bright`, `dim`, `range` | A light the crawler carries. |
| `raiseMinion` | none | Raise a slain foe as a minion. |
| `custom` | `key`, `type`, `value` | Any ActiveEffect change, for anything not covered above. |

Formulas can use `F` (the floor), `STR`/`DEX`/… (that stat's modifier), `RANK`, `RANK_DIE`, and `@slotsLost`
(Health Bar slots the crawler has lost).

### Triggered rules

Any rule can wait for a trigger. Add `when`, and optionally `timing`, `limit`, `uses` and `with`:

| Field | What it is |
| --- | --- |
| `when` | `kill` (your attack dropped a foe to 0), `rollCritSuccess`, `rollAmazing`, `rollSuccess`, `rollAnySuccess`, `rollFail`, `rollMajorFail`, `rollCritFail`, `rollAnyFail` (your own roll), `targeted`, `hitAny`, `hit`, `hitAmazing`, `hitCrit`, `missAny`, `miss`, `missMajor`, `missCrit` (an attack against you), `damaged`, `healed`, `dying`, `cleanUp`. |
| `timing` | `before` or `after` the damage of a hit lands. |
| `limit` | `round`, `combat`, `day` or `floor`: how often it can happen. |
| `uses` | Uses per limit (default 1): `"limit": "combat", "uses": 5` is "up to five per combat". |
| `with` | Only attacks made with these (comma-separated): skill, spell or weapon names, `Weapon` (any weapon), `Melee` or `Ranged`. |

A bonus rule with a trigger is given to the crawler as a condition when the trigger happens. These rules only
make sense triggered:

| Rule | Fields | Example |
| --- | --- | --- |
| `rollCheck` | `skill`, `atLeast` (`success`, `amazing`, `critical`), `award`, `amount` | Roll the skill as an Unopposed Check against the floor's DC; on that result or better, give the reward. Default trigger: `kill`. |
| `reward` | `award` (`popularity`, `gold`, `aiFavor`, `heal`), `amount` (a number or a formula such as `F`) | `{ "rule": "reward", "when": "kill", "with": "Melee", "award": "gold", "amount": "F" }` gives gold equal to the floor for each kill with a melee weapon. |
| `applyCondition` | `condition` (a debuff), `stacks`, `target` (`self` or `other`) | `{ "rule": "applyCondition", "when": "rollAmazing", "condition": "Staggered", "target": "other" }` |
| `note` | `text` | Text added to the chat card when it triggers. |

### What stays a description

Some benefits depend on the story or the GM: club and guild access, patrons, pets and mounts, a free saferoom,
"when dealing with elves", "at night", "against troll-type enemies". Leave those without rules. The ability
still shows their text on the sheet.

## Converting a document

To turn a homebrew document into an import file, go entry by entry:

1. Write the race or class's stats, DR, skills and spells as `stats`, `dr`, `skills` and `spells`.
2. Make each bullet a benefit (or detriment) with its text as the `description`.
3. Give each benefit its rules:
   - A flat bonus ("+2 Stealth", "Resistance to Ice", "Advantage on Repair Checks") gets the matching bonus rule.
   - "Of your choice" gets a `choice`, with `{choice}` in the rule.
   - "When / after / each time X, Y" gets a trigger (`when`), any limit ("once per combat"), and a rule for Y.
   - Anything situational or story-based is left as text.
4. Import the file. The window lists any problems by entry, and the entries without problems still import.
