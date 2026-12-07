// Contract for scripts/lib/arrays.mjs, read from the packet and the code.
// R1  layoutFor needs at least one factor, each with 2 or 3 levels, all sharing one level count; otherwise it throws.
// R2  balanced is true only when every pair of levels shows up equally often in every pair of columns.
// E1  layoutFor picks full for one or two factors, L8 for three to seven two-level factors, L9 for three or four three-level factors; anything else throws.
// E2  settings returns one entry per run, numbered from 1, and setting 1 holds every factor at its first level.
// E3  mixingLines names the column carrying each pair's joint effect on an L8 layout.
// I1  no call changes the exported tables.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TABLES, balanced, layoutFor, settings, mixingLines } from '../../scripts/lib/arrays.mjs';

const IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const twoLevel = ids => ids.map(id => ({ id, levels: ['lo', 'hi'] }));
const threeLevel = ids => ids.map(id => ({ id, levels: ['a', 'b', 'c'] }));

test('the tables match the pasted values', () => {
  assert.deepEqual(TABLES.L4, [[1,1,1],[1,2,2],[2,1,2],[2,2,1]]);
  assert.deepEqual(TABLES.L8, [[1,1,1,1,1,1,1],[1,1,1,2,2,2,2],[1,2,2,1,1,2,2],[1,2,2,2,2,1,1],[2,1,2,1,2,1,2],[2,1,2,2,1,2,1],[2,2,1,1,2,2,1],[2,2,1,2,1,1,2]]);
  assert.deepEqual(TABLES.L9, [[1,1,1,1],[1,2,2,2],[1,3,3,3],[2,1,2,3],[2,2,3,1],[2,3,1,2],[3,1,3,2],[3,2,1,3],[3,3,2,1]]);
});

test('R2: all three tables are balanced', () => {
  assert.equal(balanced(TABLES.L4), true);
  assert.equal(balanced(TABLES.L8), true);
  assert.equal(balanced(TABLES.L9), true);
});

test('R2: an L4 table with one cell changed is not balanced', () => {
  const t = TABLES.L4.map(r => r.slice());
  t[0][0] = 2;
  assert.equal(balanced(t), false);
});

test('R2: flipping any single cell of L8 makes it unbalanced', () => {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 7; c++) {
      const t = TABLES.L8.map(row => row.slice());
      t[r][c] = t[r][c] === 1 ? 2 : 1;
      assert.equal(balanced(t), false, 'row ' + (r + 1) + ' column ' + (c + 1));
    }
  }
});

test('packet: a factor with no id, or an empty id, throws with its position', () => {
  assert.throws(() => layoutFor([{ levels: ['lo', 'hi'] }]), /^Error: factor 1 has no id$/);
  assert.throws(() => layoutFor([{ id: 'A', levels: ['lo', 'hi'] }, { id: '', levels: ['lo', 'hi'] }]), /factor 2 has no id/);
});

test('packet: two factors sharing an id throw', () => {
  assert.throws(() => layoutFor([{ id: 'A', levels: ['lo', 'hi'] }, { id: 'A', levels: ['lo', 'hi'] }]), /factor id "A" appears twice/);
});

test('packet: a factor that repeats a level throws, but 1 and "1" are different levels', () => {
  assert.throws(() => layoutFor([{ id: 'A', levels: ['x', 'x'] }]), /factor "A" repeats the level "x"/);
  // A factor with no levels list still gets the old level-count message, not a TypeError.
  assert.throws(() => layoutFor([{ id: 'A' }, { id: 'B', levels: ['x', 'y'] }]), /factor A has 0 levels; each factor needs 2 or 3/);
  assert.doesNotThrow(() => layoutFor([{ id: 'A', levels: [1, '1'] }]));
});

test('R1: no factors throws', () => {
  assert.throws(() => layoutFor([]), /no factors/);
});

test('R1: a factor with one level throws', () => {
  assert.throws(() => layoutFor([{ id: 'A', levels: ['x'] }]), /each factor needs 2 or 3/);
});

test('R1: a factor with four levels throws', () => {
  assert.throws(() => layoutFor([{ id: 'A', levels: [1, 2, 3, 4] }, { id: 'B', levels: [1, 2, 3, 4] }]), /each factor needs 2 or 3/);
});

test('R1: factors with different level counts throw', () => {
  assert.throws(() => layoutFor([...twoLevel(['A']), ...threeLevel(['B'])]), /same number of levels/);
});

test('R1: two and three levels are the accepted boundaries', () => {
  assert.doesNotThrow(() => layoutFor(twoLevel(['A'])));
  assert.doesNotThrow(() => layoutFor(threeLevel(['A', 'B'])));
});

test('E1: one or two factors of any level count give full', () => {
  assert.deepEqual(layoutFor(twoLevel(['A'])), { layout: 'full', columns: [] });
  assert.deepEqual(layoutFor(threeLevel(['A', 'B'])), { layout: 'full', columns: [] });
});

test('E1: three to seven two-level factors give L8 with the column order', () => {
  assert.deepEqual(layoutFor(twoLevel(['A', 'B', 'C'])), { layout: 'L8', columns: [1, 2, 4] });
  assert.deepEqual(layoutFor(twoLevel(IDS)), { layout: 'L8', columns: [1, 2, 4, 7, 3, 5, 6] });
});

test('E1: eight two-level factors throw and say to split the trial', () => {
  assert.throws(() => layoutFor(twoLevel([...IDS, 'H'])), /split it into smaller trials/);
});

test('E1: three or four three-level factors give L9', () => {
  assert.deepEqual(layoutFor(threeLevel(['A', 'B', 'C'])), { layout: 'L9', columns: [1, 2, 3] });
  assert.deepEqual(layoutFor(threeLevel(['A', 'B', 'C', 'D'])), { layout: 'L9', columns: [1, 2, 3, 4] });
});

test('E1: five three-level factors throw and say to split the trial', () => {
  assert.throws(() => layoutFor(threeLevel(['A', 'B', 'C', 'D', 'E'])), /split it into smaller trials/);
});

test('E2: one three-level factor gives three settings in its level order', () => {
  const f = [{ id: 'A', levels: ['x', 'y', 'z'] }];
  const s = settings(f, layoutFor(f));
  assert.deepEqual(s, [
    { setting: 1, levels: { A: 'x' } },
    { setting: 2, levels: { A: 'y' } },
    { setting: 3, levels: { A: 'z' } },
  ]);
});

test('E2: two factors, 2 x 3, give six settings with the first factor slowest', () => {
  const f = [{ id: 'A', levels: ['x', 'y'] }, { id: 'B', levels: ['1', '2', '3'] }];
  // Mixed level counts are rejected by layoutFor, so this trial gets a full plan built by hand.
  const s = settings(f, { layout: 'full', columns: [] });
  assert.equal(s.length, 6);
  assert.deepEqual(s.map(e => e.levels.A + e.levels.B), ['x1', 'x2', 'x3', 'y1', 'y2', 'y3']);
  assert.deepEqual(s.map(e => e.setting), [1, 2, 3, 4, 5, 6]);
});

test('E2: four factors on L8 give eight settings, setting 1 all first levels', () => {
  const f = ['A', 'B', 'C', 'D'].map(id => ({ id, levels: ['first', 'second'] }));
  const s = settings(f, layoutFor(f));
  assert.equal(s.length, 8);
  assert.deepEqual(s[0].levels, { A: 'first', B: 'first', C: 'first', D: 'first' });
});

test('E2: setting 8 on L8 takes level 2 of every factor from the last row', () => {
  const f = ['A', 'B', 'C', 'D'].map(id => ({ id, levels: ['first', 'second'] }));
  const s = settings(f, layoutFor(f));
  assert.deepEqual(s[7].levels, { A: 'second', B: 'second', C: 'second', D: 'second' });
});

test('E3: mixingLines for three factors', () => {
  const ids = ['A', 'B', 'C'];
  assert.deepEqual(mixingLines(ids, layoutFor(twoLevel(ids))),
    ['column 3: A x B', 'column 5: A x C', 'column 6: B x C']);
});

test('E3: mixingLines for four factors', () => {
  const ids = ['A', 'B', 'C', 'D'];
  assert.deepEqual(mixingLines(ids, layoutFor(twoLevel(ids))),
    ['column 3: A x B + C x D', 'column 5: A x C + B x D', 'column 6: A x D + B x C']);
});

test('E3: mixingLines for five factors', () => {
  const ids = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(mixingLines(ids, layoutFor(twoLevel(ids))), [
    'column 1: factor A + B x E',
    'column 2: factor B + A x E',
    'column 3: factor E + A x B + C x D',
    'column 4: factor C + D x E',
    'column 5: A x C + B x D',
    'column 6: A x D + B x C',
    'column 7: factor D + C x E',
  ]);
});

test('E3: mixingLines for seven factors', () => {
  assert.deepEqual(mixingLines(IDS, layoutFor(twoLevel(IDS))), [
    'column 1: factor A + B x E + C x F + D x G',
    'column 2: factor B + A x E + C x G + D x F',
    'column 3: factor E + A x B + C x D + F x G',
    'column 4: factor C + A x F + B x G + D x E',
    'column 5: factor F + A x C + B x D + E x G',
    'column 6: factor G + A x D + B x C + E x F',
    'column 7: factor D + A x G + B x F + C x E',
  ]);
});

test('E3: a full layout says nothing is mixed', () => {
  const ids = ['A', 'B'];
  assert.deepEqual(mixingLines(ids, layoutFor(twoLevel(ids))),
    ['this layout runs every combination, so nothing is mixed']);
});

test('E3: an L9 layout gives the screening sentence', () => {
  const ids = ['A', 'B', 'C'];
  assert.deepEqual(mixingLines(ids, layoutFor(threeLevel(ids))),
    ['every two-factor effect is spread over the other columns; read single-factor effects as screening only']);
});

test('I1: calls leave the exported tables unchanged', () => {
  const before = JSON.stringify(TABLES);
  balanced(TABLES.L8);
  settings(twoLevel(IDS), layoutFor(twoLevel(IDS)));
  mixingLines(IDS, layoutFor(twoLevel(IDS)));
  assert.equal(JSON.stringify(TABLES), before);
});
