// The rule the ledger lives by, on rows alone: no files and no Node.js, so the product page runs this same code.
export const sumTokens = (rows) => rows.reduce((sum, row) => sum + row.tokens, 0);

function byMachineDay(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.machine}\u0000${row.day}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const orderOf = (row) => [row.day, row.machine, row.provider, row.account, row.source, row.model].join("\u0000");

/** How many tokens the ledger holds for one machine since a day that its fetch no longer reports. */
export function tokensBelow(kept, fresh, machine, sinceDay) {
  const inWindow = (row) => row.machine === machine && row.day >= sinceDay;
  const now = byMachineDay(fresh.filter(inWindow));
  let below = 0;
  for (const [key, rows] of byMachineDay(kept.filter(inWindow))) below += Math.max(0, sumTokens(rows) - sumTokens(now.get(key) ?? []));
  return below;
}

/**
 * A machine's day is replaced as a whole, and only by a fetch with at least as many tokens. A renamed model or folder
 * therefore cannot count twice, and a transcript deleted later cannot lower a day already recorded. `force` accepts a
 * lower fetch, for a day whose recorded figure is known to be wrong.
 */
export function mergeLedger(kept, fresh, { force = false } = {}) {
  const days = byMachineDay(kept);
  let changedDays = 0;
  let keptHigher = 0;
  for (const [key, rows] of byMachineDay(fresh)) {
    const old = days.get(key);
    const before = old ? sumTokens(old) : -1;
    const after = sumTokens(rows);
    if (after < before && !force) {
      keptHigher += 1;
      continue;
    }
    if (after !== before) changedDays += 1;
    days.set(key, rows);
  }
  // Plain code-unit order, so every machine writes the same file and a mirror's diff shows only real changes.
  const rows = [...days.values()].flat().sort((a, b) => {
    const [left, right] = [orderOf(a), orderOf(b)];
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return { rows, changedDays, keptHigher };
}
