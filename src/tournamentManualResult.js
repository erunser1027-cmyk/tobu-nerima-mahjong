export function validateTournamentChipTotals(ids, values = {}) {
  const totals = Object.create(null);
  for (const id of ids) {
    const raw = values[id];
    if (raw == null || !/^[+-]?\d+$/.test(String(raw).trim())) return null;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || Math.abs(n) > 1000000) return null;
    totals[id] = n;
  }
  return totals;
}

export function tournamentGamePlayers(game, teams = []) {
  if (game.seats?.length === 4) return game.seats.map(Number);
  const recorded = Object.keys(game.points || {}).map(Number);
  if (game.status === "done" && recorded.length === 4 && recorded.every(Number.isSafeInteger)) return recorded;
  return (game.team_idx || []).flatMap(i => teams[i] || []).map(Number);
}

export function manualResultLineup(teams, games) {
  const complete = g => {
    const ids = tournamentGamePlayers(g);
    return g.status === "done" && ids.length === 4 && new Set(ids).size === 4 &&
      ids.every(id => g.points?.[id] != null && Number.isFinite(Number(g.points[id])));
  };
  const prelim = games.filter(g => g.stage === "prelim");
  const final = games.filter(g => g.stage === "final");
  const thirdGames = games.filter(g => g.stage === "third");
  if (!prelim.length || !final.length) return { error: "予選・決勝の記録を入力してください。" };
  if (![...prelim, ...final, ...thirdGames].every(complete)) return { error: "スコアが未確定の卓があります。" };
  const pair = records => {
    const first = [...new Set((records[0]?.team_idx || []).map(Number))].sort((a, b) => a - b);
    if (first.length !== 2 || first.some(i => !teams[i] || teams[i].length !== 2)) return null;
    const seatSet = first.flatMap(i => teams[i].map(Number)).sort((a, b) => a - b).join(",");
    return records.every(g => [...new Set((g.team_idx || []).map(Number))].sort((a, b) => a - b).join(",") === first.join(",") &&
      tournamentGamePlayers(g).slice().sort((a, b) => a - b).join(",") === seatSet) ? first : null;
  };
  const finalists = pair(final);
  const third = thirdGames.length ? pair(thirdGames) : null;
  if (!finalists || (thirdGames.length && (!third || third.some(i => finalists.includes(i))))) {
    return { error: "決勝・3位決定戦の出場チームと実際に対局した4人を確認してください。" };
  }
  return { finalists, third };
}
