// 組み合わせの一括保存と「予選中」への変更は別リクエスト。
// 途中で止まったら、次回は保存済みの全卓を検証し、進行状態だけを更新する。
const fail = (code, message) => ({ ok: false, code, message: "⚠️ " + message });
const changed = () => fail("changed", "大会の状態が変わりました。最新の画面を確認してください。");
const conflict = () => fail("conflict", "保存済みの対局と大会設定が一致しません。上書きせずに停止しました。");
const roundsOf = t => Math.max(1, Number(t.settings?.prelimGames) || 3);

// 作り直すたびに乱数で卓・席が変わる。生成し直した席順との一致ではなく、
// 全回の卓番号、チームと対局者の対応、同一回での重複なしを確認する。
function completePlan(t, games) {
  const teams = t.draw?.teams;
  if (!Array.isArray(teams) || teams.length < 2 ||
      !teams.every(team => Array.isArray(team) && team.length === 2)) return false;
  const members = teams.flat();
  if (members.some(id => id == null) || new Set(members).size !== members.length) return false;
  const split = teams.length >= 4 && teams.length % 2 === 0;
  const rounds = roundsOf(t), tables = Math.floor(teams.length / 2);
  if (!Number.isInteger(rounds) || games.length !== rounds * tables) return false;

  const slots = new Set(), played = new Map();
  for (const g of games) {
    const { round, table_no: table, team_idx: indices, seats } = g;
    const slot = round + ":" + table;
    if (g.tournament_id !== t.id || g.stage !== "prelim" ||
        !Number.isInteger(round) || round < 1 || round > rounds ||
        !Number.isInteger(table) || table < 1 || table > tables || slots.has(slot)) return false;
    slots.add(slot);
    if (!Array.isArray(indices) || indices.length !== (split ? 4 : 2) ||
        new Set(indices).size !== indices.length ||
        !indices.every(i => Number.isInteger(i) && teams[i])) return false;
    // 当日くじ・同卓ペアの場合だけ、点数入力までは席順が空でもよい。
    if (seats == null && (split || t.settings?.seatMode !== "manual" || g.status === "done")) return false;
    const players = seats ?? indices.flatMap(i => teams[i]);
    if (!Array.isArray(players) || players.length !== 4 ||
        !indices.every(i => players.filter(id => teams[i].includes(id)).length === (split ? 1 : 2))) return false;
    if (!played.has(round)) played.set(round, new Set());
    const used = played.get(round);
    for (const id of players) {
      if (used.has(id)) return false;
      used.add(id);
    }
  }
  return true;
}

export async function savePrelimSchedule(db, cur, rows) {
  if (!cur?.id || !["closed", "prelim"].includes(cur.status) || cur.result?.manualEntry) return changed();
  const readGames = async () => {
    const { data, count, error } = await db.from("tournament_games")
      .select("tournament_id,stage,round,table_no,team_idx,seats,status", { count: "exact" })
      .eq("tournament_id", cur.id);
    if (error || !Array.isArray(data) || (count != null && count !== data.length)) return null;
    return data;
  };
  const unreadable = () => fail("read", "保存状況を確認できません。再読み込みしてからお試しください。");
  try {
    const { data: t, error } = await db.from("tournaments")
      .select("id,status,draw,settings,result,updated_at").eq("id", cur.id).maybeSingle();
    if (error) return unreadable();
    if (!t || t.id !== cur.id || t.result?.manualEntry || !["closed", "prelim"].includes(t.status) ||
        (t.status === "closed" && (cur.status !== "closed" || t.updated_at !== cur.updated_at)) ||
        JSON.stringify(t.draw?.teams) !== JSON.stringify(cur.draw?.teams) ||
        roundsOf(t) !== roundsOf(cur) || t.settings?.seatMode !== cur.settings?.seatMode) return changed();

    let games = await readGames();
    if (!games) return unreadable();
    let recovered = games.length > 0;
    if (!recovered && t.status === "closed") {
      if (!Array.isArray(rows) || !completePlan(t, rows)) {
        return fail("invalid", "組み合わせを作れません。チームと予選回数を確認してください。");
      }
      // 一括 INSERT のみ。重複時も別抽選の行で穴埋め・上書きしない。
      const { error: insertError } = await db.from("tournament_games").insert(rows);
      if (insertError && insertError.code !== "23505") {
        return fail("insert", "組み合わせの保存を確認できません。再読み込みしてからお試しください。");
      }
      recovered = !!insertError;
      games = await readGames();
      if (!games) return unreadable();
    }
    if (!completePlan(t, games)) return conflict();
    if (t.status === "prelim") {
      return { ok: true, code: "active", recovered: true, message: "すでに予選が始まっています。保存済みの組み合わせを表示します。" };
    }

    let update = db.from("tournaments").update({ status: "prelim", updated_at: new Date().toISOString() })
      .eq("id", t.id).eq("status", "closed");
    update = t.updated_at == null ? update.is("updated_at", null) : update.eq("updated_at", t.updated_at);
    const { data: saved, error: updateError } = await update.select("id,status");
    if (updateError) {
      return fail("transition", "組み合わせは保存済みです。予選開始を確認できません。再読み込み後、受付終了なら再開してください。");
    }
    if (saved?.length !== 1 || saved[0].id !== t.id || saved[0].status !== "prelim") return changed();
    return recovered
      ? { ok: true, code: "resumed", recovered, message: "保存済みの組み合わせと点数をそのまま使って予選を再開しました。" }
      : { ok: true, code: "created", recovered, message: "🀄 予選の組み合わせを作りました" };
  } catch {
    return unreadable();
  }
}
