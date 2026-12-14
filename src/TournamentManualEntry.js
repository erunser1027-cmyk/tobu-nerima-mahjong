import React, { useRef, useState } from "react";
import { tournamentGamePlayers as players } from "./tournamentManualResult";

const stages = { prelim: "予選", final: "決勝", third: "3位決定戦" };
const rowsLabels = ["1人目", "2人目", "3人目", "4人目"];
const title = g => stages[g.stage] + " 第" + g.round + "回戦・卓" + g.table_no;
const teamName = i => String.fromCharCode(65 + i);
// 予定だけの卓は枠として再利用する。何らかの結果がある行は自動で上書きしない。
const isPlaceholder = g => g.status !== "done" &&
  !Object.keys(g.points || {}).length && !Object.keys(g.raw || {}).length &&
  !Object.keys(g.chips || {}).length && !g.yakuman?.length;
const atSlot = (g, slot) => g.stage === slot.stage &&
  Number(g.round) === Number(slot.round) && Number(g.table_no) === Number(slot.table_no);
const emptySeat = () => ({ id: "", score: "", yakuman: false });
const normalizeScore = value => String(value ?? "").normalize("NFKC").replace(/−/g, "-").trim();
const maxScoreTenths = 1000000;
const parseScore = (value, recordedScore) => {
  const s = normalizeScore(value);
  const integer = /^[+-]?\d+$/.test(s);
  // 小数があった既存の成績は、本人の元の値を変更しない場合に限り保持する。
  const unchangedLegacy = typeof recordedScore === "number" && !Number.isInteger(recordedScore) &&
    /^[+-]?\d+\.\d$/.test(s) && Number(s) === recordedScore;
  if (!integer && !unchangedLegacy) return null;
  const n = Math.round(Number(s) * 10);
  return Number.isSafeInteger(n) && Math.abs(n) <= maxScoreTenths ? n : null;
};
const scoreLabel = n => (n > 0 ? "+" : "") + Number(n);

export function TournamentManualResults({ games, members, onEdit }) {
  const records = games.filter(g => g.status === "done").sort((a, b) =>
    Object.keys(stages).indexOf(a.stage) - Object.keys(stages).indexOf(b.stage) ||
    a.round - b.round || a.table_no - b.table_no);
  return (
    <section aria-label="登録済みの試合結果" style={{ marginTop: 16 }}>
      <h4 style={{ margin: "0 0 8px", fontSize: 15 }}>登録済みの試合結果（{records.length}件）</h4>
      {!records.length && <p className="tk-muted">まだ結果は登録されていません。</p>}
      {records.map(game => (
        <article key={game.id} style={{ border: "1px solid rgba(247,205,121,.24)", borderRadius: 10, padding: 9, marginBottom: 8 }}>
          <div className="tk-row" style={{ justifyContent: "space-between", gap: 8, marginBottom: 7 }}>
            <strong style={{ fontSize: 14 }}>{title(game)}</strong>
            {onEdit && <button type="button" className="tk-btn sub" aria-label={title(game) + "を修正"}
              style={{ width: "auto", padding: "8px 12px", margin: 0 }} onClick={() => onEdit(game.id)}>修正</button>}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px 8px" }}>
            {players(game).map(id => {
              const score = game.points?.[id];
              const name = members.find(m => Number(m.id) === Number(id))?.name || "ID " + id;
              return <div key={id} style={{ display: "flex", alignItems: "baseline", gap: 4, minWidth: 0, fontSize: 13 }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{name}</span>
                <strong style={{ whiteSpace: "nowrap", color: Number(score) < 0 ? "#a8d3ef" : "#f7cd79" }}>{score == null ? "—" : scoreLabel(score)}</strong>
              </div>;
            })}
          </div>
        </article>
      ))}
    </section>
  );
}

// 予選は卓数に沿って進め、決勝は卓1・3位決定戦は卓2が既定。
function nextGameSlot(stage, games, teams) {
  const width = stage === "prelim" ? Math.max(1, Math.floor(teams.length / 2)) : 1;
  const firstTable = stage === "third" ? 2 : 1;
  const used = games.filter(g => !isPlaceholder(g) && g.stage === stage && g.round >= 1 && g.table_no >= firstTable && g.table_no < firstTable + width)
    .map(g => (g.round - 1) * width + g.table_no - firstTable).sort((a, b) => a - b);
  let slot = 0;
  for (const n of used) {
    if (n > slot) break;
    if (n === slot) slot += 1;
  }
  return { stage, round: String(Math.floor(slot / width) + 1), table_no: String(firstTable + (slot % width)) };
}

function openSheet(g, teams) {
  const ids = g && !isPlaceholder(g) ? players(g, teams) : [];
  return {
    original: g,
    stage: g?.stage || "prelim", round: String(g?.round || 1), table_no: String(g?.table_no || 1),
    rows: rowsLabels.map((_, i) => {
      const id = ids[i];
      return id == null ? emptySeat() : { id, score: String(g.points?.[id] ?? ""), yakuman: !!g.yakuman?.includes(id) };
    }),
  };
}

// 既存の組み合わせが実際と違った場合は、未入力の卓を1卓ずつ直せるようにする。
// 同一回戦の重複出場と決勝の組み合わせは、確定した記録同士で照合する。
function checkGame(game, original, games, teams) {
  const { stage, round, table_no, team_idx } = game;
  const seats = players(game);
  if (original) {
    const current = games.find(g => g.id === original.id);
    if (!current || current.updated_at !== original.updated_at || current.status !== original.status || (isPlaceholder(original) && !isPlaceholder(current))) {
      return "他の端末で更新されました。最新の記録を開き直してください。";
    }
    if (Object.keys(original.chips || {}).some(id => Number(original.chips[id]) !== 0 && !seats.includes(Number(id)))) {
      return "チップの記録がある人は、別の人に変更できません。";
    }
  }
  const others = games.filter(g => !original || g.id !== original.id);
  const same = others.filter(g => g.stage === stage && g.round === round);
  if (same.some(g => g.table_no === table_no)) return "この卓は登録済みです。修正する場合は一覧から選んでください。";
  if (same.some(g => g.status === "done" && players(g, teams).some(id => seats.includes(id)))) {
    return "同じ回戦の別の卓に登録済みの人がいます。";
  }
  if (stage !== "prelim") {
    const matches = others.filter(g => g.status === "done" && g.stage !== "prelim");
    if (team_idx.length !== 2 || team_idx.some(i => teams[i].length !== 2)) return "2チームのペア全員を選んでください。";
    if (matches.some(g => g.stage === stage && !team_idx.every(i => g.team_idx.includes(i)))) {
      return stages[stage] + "は登録済みの組み合わせと同じ2チームを選んでください。";
    }
    if (matches.some(g => g.stage !== stage && team_idx.some(i => g.team_idx.includes(i)))) {
      return "決勝と3位決定戦に同じチームは出場できません。";
    }
  }
  return "";
}

function previewGame(sheet, teams) {
  const { stage, rows } = sheet;
  const round = Number(sheet.round), table_no = Number(sheet.table_no);
  if (![sheet.round, sheet.table_no].every(n => /^\d+$/.test(n) && Number(n) > 0 && Number(n) <= 2147483647)) return { error: "回戦・卓番号は1以上の整数で入力してください。" };
  const seats = rows.map(r => r.id);
  const team_idx = [...new Set(seats.map(id => teams.findIndex(tm => tm.includes(id))))];
  if (team_idx.includes(-1) || new Set(seats).size !== 4) return { error: "実際に対局した別々の4人を選んでください。" };
  const original = sheet.original;
  const scores = rows.map(r => parseScore(r.score, original?.points?.[r.id]));
  if (scores.some(n => n === null)) return { error: "スコアは整数で入力してください。3人分を入力すると残り1人を自動計算できます。" };
  const total = scores.reduce((n, v) => n + v, 0);
  if (total !== 0) return { error: "4人のスコアの合計は0にしてください（現在 " + scoreLabel(total / 10) + "）。" };
  const samePlayers = original && !isPlaceholder(original) && seats.every(id => players(original, teams).includes(id));
  // 元の素点が残っている同じ4人の記録だけ保持。スコアから素点は捏造しない。
  const raw = samePlayers ? original.raw || {} : {};
  const points = Object.fromEntries(rows.map((r, index) => [r.id, scores[index] / 10]));
  const yakuman = rows.filter(r => r.yakuman).map(r => r.id);
  return { game: { stage, round, table_no, seats: samePlayers ? original.seats ?? null : null, team_idx, raw, points, yakuman, status: "done" } };
}

async function saveGame(supabase, tournamentId, game, original, teams) {
  const table = () => supabase.from("tournament_games");
  const [state, fresh] = await Promise.all([
    supabase.from("tournaments").select("result,draw").eq("id", tournamentId).single(),
    table().select("*").eq("tournament_id", tournamentId),
  ]);
  if (state.error || !state.data) throw new Error("大会の状態を取得できません。通信を確認してください。");
  if (state.data.result?.manualEntry?.active !== true ||
      JSON.stringify(state.data.draw?.teams) !== JSON.stringify(teams)) {
    throw new Error("大会の入力状態またはチームが変わりました。大会を開き直してください。");
  }
  if (fresh.error || !fresh.data) throw new Error("最新の記録を取得できません。通信を確認してください。");
  const conflict = checkGame(game, original, fresh.data, teams);
  if (conflict) throw new Error(conflict);
  // 上書きは明示的に開いた行だけ。チップは大会通算で扱い、既存の卓別データには触れない。
  let query;
  if (original) {
    query = table().update({ ...game, updated_at: new Date().toISOString() })
      .eq("tournament_id", tournamentId).eq("id", original.id).eq("status", original.status);
    query = original.updated_at ? query.eq("updated_at", original.updated_at) : query.is("updated_at", null);
  } else {
    query = table().insert({ tournament_id: tournamentId, ...game });
  }
  const { data, error } = await query.select("id");
  if (error?.code === "23505" || (!error && data?.length !== 1)) throw new Error("他の端末で登録・更新されました。最新の記録を開き直してください。");
  if (error) throw new Error("保存できませんでした：" + error.message);
}

export default function TournamentManualEntry({ tournament, isAdmin, games, teams, members, initialGameId, supabase, showToast, onDone, onClose }) {
  const [sheet, setSheet] = useState(() => {
    const records = games.filter(g => g.tournament_id === tournament.id);
    const selected = initialGameId == null ? undefined : records.find(g => g.id === initialGameId);
    return selected ? openSheet(selected, teams) : { ...openSheet(), ...nextGameSlot("prelim", records, teams || []) };
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const locked = useRef(false);
  if (!isAdmin || !tournament?.id || tournament.result?.manualEntry?.active !== true) return null;
  if (!teams?.length || teams.flat().length < 4 || new Set(teams.flat()).size !== teams.flat().length) {
    return <div className="tk-muted">先にチームのメンバーを確認してください。</div>;
  }
  const records = games.filter(g => g.tournament_id === tournament.id).sort((a, b) =>
    Object.keys(stages).indexOf(a.stage) - Object.keys(stages).indexOf(b.stage) || a.round - b.round || a.table_no - b.table_no);
  const { original, rows } = sheet;
  const placeholder = !original ? records.find(g => atSlot(g, sheet) && isPlaceholder(g)) : undefined;
  const target = original || placeholder;
  const { game, error } = previewGame({ ...sheet, original: target }, teams);
  const blankRows = rows.map((r, i) => normalizeScore(r.score) === "" ? i : -1).filter(i => i >= 0);
  const blankIndex = blankRows.length === 1 ? blankRows[0] : -1;
  const entered = rows.filter((_, i) => i !== blankIndex).map(r => parseScore(r.score));
  const missingScore = blankIndex >= 0 && entered.every(v => v !== null) ? -entered.reduce((sum, v) => sum + v, 0) : null;
  const canCalculate = rows.every(r => r.id !== "") && new Set(rows.map(r => r.id)).size === 4 &&
    missingScore !== null && Math.abs(missingScore) <= maxScoreTenths;
  const warning = error || checkGame(game, target, records, teams);
  const name = id => members.find(m => m.id === id)?.name || "ID " + id;
  const patch = fields => { setFailure(""); setSheet({ ...sheet, ...fields }); };
  const setSeat = (i, fields) => patch({ rows: rows.map((r, k) => k === i ? { ...r, ...fields } : r) });
  const choose = (i, value) => {
    const id = value ? Number(value) : "";
    const j = rows.findIndex(r => id !== "" && r.id === id);
    // 席順の交換時も本人のスコア・役満を一緒に移す。
    if (j >= 0) patch({ rows: rows.map((r, k) => k === i ? rows[j] : k === j ? rows[i] : r) });
    else setSeat(i, { ...emptySeat(), id });
  };

  const save = async () => {
    if (locked.current || warning) return;
    const summary = rows.map(r => name(r.id) + " " + scoreLabel(game.points[r.id]) + "pt" + (r.yakuman ? " ★役満" : "")).join("\n");
    if (!window.confirm(title(game) + "\n" + summary + "\n\n" + (target && isPlaceholder(target) ? "自動作成された予定卓を、上の4人とスコアで登録しますか？" : original ? "この卓の記録を更新しますか？" : "この半荘を登録しますか？"))) return;
    locked.current = true;
    setBusy(true);
    setFailure("");
    try {
      await saveGame(supabase, tournament.id, game, target, teams);
      setSheet({ ...openSheet(), ...nextGameSlot(game.stage, [...records.filter(g => g.id !== target?.id), game], teams) });
      showToast("success", "✅ " + title(game) + "を保存しました");
    } catch (e) {
      setFailure(e.message);
    } finally {
      try { await onDone(); } catch { setFailure("一覧を更新できませんでした。再読み込みして保存結果を確認してください。"); }
      locked.current = false;
      setBusy(false);
    }
  };

  return (
    <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
      <legend style={{ fontSize: 14, fontWeight: 700, padding: "8px 0" }}>📝 半荘の手入力</legend>
      <select className="tk-in" aria-label="入力する半荘" value={original?.id ?? ""} onChange={e => {
        const next = records.find(g => String(g.id) === e.target.value);
        setSheet(next ? openSheet(next, teams) : { ...openSheet(), ...nextGameSlot(sheet.stage, records, teams) });
        setFailure("");
      }}>
        <option value="">＋ 新しい半荘を追加</option>
        {records.map(g => <option key={g.id} value={g.id}>{title(g)}（{isPlaceholder(g) ? "予定のみ・結果を入力" : "記録を修正"}）</option>)}
      </select>
      <div className="tk-row" style={{ margin: "10px 0", flexWrap: "wrap" }}>
        <select aria-label="対局種別" className="tk-in" style={{ minWidth: 0, flex: "1 1 100px" }} disabled={!!original}
          value={sheet.stage} onChange={e => patch(nextGameSlot(e.target.value, records, teams))}>
          {Object.entries(stages).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <strong aria-label="回戦と卓" style={{ fontSize: 14 }}>第{sheet.round}回戦・卓{sheet.table_no}</strong>
      </div>
      {!original && (
        <details style={{ margin: "0 0 10px", fontSize: 13 }}>
          <summary style={{ cursor: "pointer", color: "#f7cd79" }}>回戦・卓を変更</summary>
          <div className="tk-row" style={{ marginTop: 6 }}>
            {[["round", "回戦"], ["table_no", "卓"]].map(([key, label]) =>
              <label key={key} className="tk-row" style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", gap: 4 }}>
                <input aria-label={label + "番号"} className="tk-in" inputMode="numeric" style={{ minWidth: 0, padding: "8px 4px" }}
                  value={sheet[key]} onChange={e => patch({ [key]: e.target.value })} />{label}
              </label>)}
          </div>
        </details>
      )}
      {target && isPlaceholder(target) && <p className="tk-muted">この卓には予定だけが入っています。実際に対局した4人で登録できます。</p>}
      <div className="tk-muted">席順の入力は不要です。ウマ込みのスコアを整数で入力してください（合計0）。3人分を入力すると、空いている1人を自動計算できます。チップは大会通算で別に入力します。</div>
      {rows.map((r, i) => (
        <div key={i} style={{ padding: "8px 0", borderBottom: "1px solid rgba(255,255,255,.1)" }}>
          <div className="tk-row" style={{ marginBottom: 4 }}>
            <strong style={{ color: "#f7cd79" }}>{rowsLabels[i]}</strong>
            <select aria-label={rowsLabels[i] + "の選手"} className="tk-in" style={{ minWidth: 0, flex: 1 }} value={r.id} onChange={e => choose(i, e.target.value)}>
              <option value="">選手を選択</option>
              {teams.map((tm, ti) => tm.map(id => <option key={id} value={id}>{teamName(ti)}・{name(id)}</option>))}
            </select>
            {game && <strong>{scoreLabel(game.points[r.id])}pt</strong>}
          </div>
          <div className="tk-row">
            <input className="tk-in" aria-label={rowsLabels[i] + "のスコア"} disabled={r.id === ""} inputMode="numeric" placeholder="例 +35" style={{ flex: 1, minWidth: 0 }} value={r.score} onChange={e => setSeat(i, { score: e.target.value.normalize("NFKC").replace(/−/g, "-") })} />
            <button type="button" className="tk-btn sub" aria-label={rowsLabels[i] + "の符号を反転"} disabled={r.id === ""} style={{ width: 40, padding: 7 }} onClick={() => setSeat(i, { score: r.score.startsWith("-") ? r.score.slice(1) : "-" + r.score.replace(/^\+/, "") })}>±</button>
            <label className="tk-row" style={{ gap: 3, fontSize: 12 }}>
              <input aria-label={rowsLabels[i] + "の役満"} type="checkbox" disabled={r.id === ""} checked={r.yakuman} onChange={e => setSeat(i, { yakuman: e.target.checked })} />役満
            </label>
          </div>
        </div>
      ))}
      <button type="button" className="tk-btn sub" style={{ marginTop: 6 }} disabled={!canCalculate}
        onClick={() => { if (canCalculate) setSeat(blankIndex, { score: scoreLabel(missingScore / 10) }); }}>未入力の1人を自動計算</button>
      {warning && <div className="tk-muted" style={{ marginTop: 6 }}>{warning}</div>}
      {failure && <div role="alert" style={{ fontSize: 13, color: "#ffab98", marginTop: 6 }}>{failure}</div>}
      <button type="button" className="tk-btn" style={{ marginTop: 8 }} disabled={busy || !!warning} onClick={save}>
        {busy ? "保存中…" : original && !isPlaceholder(original) ? "この卓の記録を更新" : "この半荘を登録"}
      </button>
      {onClose && <button type="button" className="tk-btn sub" style={{ marginTop: 8 }} onClick={onClose}>閉じる</button>}
    </fieldset>
  );
}
