// Fixed experiment layouts for design trials, and the words that say which
// effects each layout mixes together. A layout is a small table: each row is
// one run, each column is a factor, and the number in a cell says which level
// that factor takes in that run. These tables test several factors in far
// fewer runs than trying every combination.

export const TABLES = {
  L4: [[1,1,1],[1,2,2],[2,1,2],[2,2,1]],
  L8: [[1,1,1,1,1,1,1],[1,1,1,2,2,2,2],[1,2,2,1,1,2,2],[1,2,2,2,2,1,1],[2,1,2,1,2,1,2],[2,1,2,2,1,2,1],[2,2,1,1,2,2,1],[2,2,1,2,1,1,2]],
  L9: [[1,1,1,1],[1,2,2,2],[1,3,3,3],[2,1,2,3],[2,2,3,1],[2,3,1,2],[3,1,3,2],[3,2,1,3],[3,3,2,1]],
};

// Checks that every pair of columns shows every pair of levels the same
// number of times. That is what makes the table safe to read effects from.
export function balanced(table) {
  const cols = table[0].length;
  for (let i = 0; i < cols; i++) {
    for (let j = i + 1; j < cols; j++) {
      const levelsI = [...new Set(table.map(r => r[i]))];
      const levelsJ = [...new Set(table.map(r => r[j]))];
      const counts = [];
      for (const a of levelsI) {
        for (const b of levelsJ) {
          counts.push(table.filter(r => r[i] === a && r[j] === b).length);
        }
      }
      if (counts.some(c => c === 0) || counts.some(c => c !== counts[0])) return false;
    }
  }
  return true;
}

// Picks the layout for a list of factors. Fewer than three factors just run
// every combination; more get a table, and too many to fit a table throw.
export function layoutFor(factors) {
  if (!Array.isArray(factors) || factors.length === 0) {
    throw new Error('no factors given: a trial needs at least one factor to vary');
  }
  // Each factor needs its own id, since settings are keyed by id.
  const seenIds = new Set();
  factors.forEach((f, i) => {
    if (!f || typeof f.id !== 'string' || f.id.length === 0) {
      throw new Error('factor ' + (i + 1) + ' has no id');
    }
    if (seenIds.has(f.id)) {
      throw new Error('factor id "' + f.id + '" appears twice');
    }
    seenIds.add(f.id);
  });
  // A repeated level would price two identical arms, so refuse it.
  factors.forEach(f => {
    if (!f || !Array.isArray(f.levels)) return;
    const seen = new Set();
    f.levels.forEach(level => {
      const key = JSON.stringify(level);
      if (seen.has(key)) {
        throw new Error('factor "' + f.id + '" repeats the level ' + key);
      }
      seen.add(key);
    });
  });
  factors.forEach(f => {
    const count = f && Array.isArray(f.levels) ? f.levels.length : 0;
    if (count < 2 || count > 3) {
      throw new Error('factor ' + (f && f.id) + ' has ' + count + ' levels; each factor needs 2 or 3');
    }
  });
  const counts = new Set(factors.map(f => f.levels.length));
  if (counts.size > 1) {
    throw new Error('factors must all have the same number of levels, but this trial mixes 2-level and 3-level factors');
  }
  const n = factors.length;
  const levels = factors[0].levels.length;
  if (n <= 2) return { layout: 'full', columns: [] };
  if (levels === 2 && n <= 7) return { layout: 'L8', columns: [1, 2, 4, 7, 3, 5, 6].slice(0, n) };
  if (levels === 3 && n <= 4) return { layout: 'L9', columns: [1, 2, 3, 4].slice(0, n) };
  throw new Error('the trial varies too many things (' + n + ' factors at ' + levels + ' levels); split it into smaller trials');
}

// Lists the settings to run. Each setting maps every factor id to the level
// it takes in that run, and setting 1 always has every factor at its first level.
export function settings(factors, plan) {
  if (plan.layout === 'full') return fullSettings(factors);
  const rows = TABLES[plan.layout];
  return rows.map((row, r) => {
    const levels = {};
    factors.forEach((f, i) => {
      levels[f.id] = f.levels[row[plan.columns[i] - 1] - 1];
    });
    return { setting: r + 1, levels };
  });
}

function fullSettings(factors) {
  const total = factors.reduce((n, f) => n * f.levels.length, 1);
  const out = [];
  for (let k = 0; k < total; k++) {
    // Work from the last factor back, so the first factor changes slowest.
    const idx = new Array(factors.length);
    let rest = k;
    for (let i = factors.length - 1; i >= 0; i--) {
      const m = factors[i].levels.length;
      idx[i] = rest % m;
      rest = Math.floor(rest / m);
    }
    const levels = {};
    factors.forEach((f, i) => { levels[f.id] = f.levels[idx[i]]; });
    out.push({ setting: k + 1, levels });
  }
  return out;
}

// Says, column by column, which effects an L8 layout mixes together. For each
// pair of factors, the joint effect lands on the column whose level is 1
// exactly when the two factors' levels match.
export function mixingLines(ids, plan) {
  if (plan.layout === 'full') return ['this layout runs every combination, so nothing is mixed'];
  if (plan.layout === 'L9') return ['every two-factor effect is spread over the other columns; read single-factor effects as screening only'];
  const rows = TABLES.L8;
  const byColumn = new Map();
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const ci = plan.columns[i];
      const cj = plan.columns[j];
      let k = 0;
      for (let c = 1; c <= 7 && !k; c++) {
        if (c === ci || c === cj) continue;
        const fits = rows.every(row => (row[c - 1] === 1) === (row[ci - 1] === row[cj - 1]));
        if (fits) k = c;
      }
      if (!k) throw new Error('no column holds the joint effect of ' + ids[i] + ' and ' + ids[j]);
      if (!byColumn.has(k)) byColumn.set(k, []);
      byColumn.get(k).push(ids[i] + ' x ' + ids[j]);
    }
  }
  const factorAt = new Map();
  ids.forEach((id, i) => factorAt.set(plan.columns[i], id));
  return [...byColumn.keys()].sort((a, b) => a - b).map(k => {
    const parts = [];
    if (factorAt.has(k)) parts.push('factor ' + factorAt.get(k));
    parts.push(...byColumn.get(k));
    return 'column ' + k + ': ' + parts.join(' + ');
  });
}
