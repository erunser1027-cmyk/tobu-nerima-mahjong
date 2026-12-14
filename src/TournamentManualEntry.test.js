import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TournamentManualEntry, { TournamentManualResults } from "./TournamentManualEntry";

const teams = [[1, 2], [3, 4], [5, 6], [7, 8]];
const members = teams.flat().map(id => ({ id, name: "選手" + id }));
const tournament = { id: 9, status: "done", draw: { teams }, result: { manualEntry: { active: true } } };
const existing = {
  id: 12, tournament_id: 9, stage: "prelim", round: 1, table_no: 1, team_idx: [0, 1],
  seats: [1, 3, 2, 4], raw: { 1: 40000, 2: 20000, 3: 30000, 4: 10000 }, points: { 1: 30, 3: 10, 2: -10, 4: -30 }, chips: { 1: 2, 2: -2 },
  status: "done", updated_at: "2026-12-01T10:30:00.000Z", yakuman: [3],
};
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /この半荘を登録|この卓の記録を更新/ }));
function fill(ids, scores = [30, 10, -10, -30]) {
  ["1人目", "2人目", "3人目", "4人目"].forEach((w, i) => {
    change(w + "の選手", ids[i]);
    change(w + "のスコア", scores[i]);
  });
}

function setup(games = [], options = {}) {
  const write = { eq: jest.fn().mockReturnThis(), is: jest.fn().mockReturnThis(),
    select: jest.fn().mockResolvedValue(options.write || { data: [{ id: 1 }] }) };
  const db = {
    select: jest.fn(() => ({ eq: jest.fn().mockResolvedValue({ data: options.fresh || games.filter(g => g.tournament_id === tournament.id) }) })),
    insert: jest.fn().mockReturnValue(write),
    update: jest.fn().mockReturnValue(write),
  };
  const supabase = { from: jest.fn(table => {
    if (table === "tournament_games") return db;
    if (table === "tournaments") return { select: () => ({ eq: () => ({ single: async () => ({ data: options.current || tournament }) }) }) };
    throw new Error("Unexpected table: " + table);
  }) };
  const props = {
    isAdmin: true, tournament, games, teams, members, rule: { starting: 25000 },
    calcPoints: jest.fn((raw, seats) => Object.fromEntries(seats.map((id, i) => [id, 30 - i * 20]))),
    supabase, onDone: jest.fn(), showToast: jest.fn(), ...options.props,
  };
  render(<TournamentManualEntry {...props} />);
  return { db, write, ...props };
}

beforeEach(() => jest.spyOn(window, "confirm").mockReturnValue(true));
afterEach(() => jest.restoreAllMocks());

test("運営権限なしでは入力できない", () => {
  setup([], { props: { isAdmin: false } });
  expect(screen.queryByLabelText("1人目の選手")).toBeNull();
});

test("開催後でも精算済みのスコアを直接保存し、素点・チップは作らない", async () => {
  const { db, calcPoints, onDone } = setup([{ ...existing, tournament_id: 10 }]);
  fill([1, 3, 5, 7], [30, 10, -10, -30]);
  fireEvent.click(screen.getByLabelText("1人目の役満"));
  save();
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

  expect(calcPoints).not.toHaveBeenCalled();
  expect(db.insert).toHaveBeenCalledWith({
    tournament_id: 9, stage: "prelim", round: 1, table_no: 1, status: "done", team_idx: [0, 1, 2, 3],
    seats: null, raw: {}, points: { 1: 30, 3: 10, 5: -10, 7: -30 }, yakuman: [1],
  });
  expect(db.update).not.toHaveBeenCalled();
});

test("未入力・重複・端数・合計不一致と確認キャンセルは保存しない", () => {
  const { db } = setup();
  fill([1, 3, 2, 1]);
  expect(screen.getByLabelText("1人目の選手")).toHaveValue("");
  save();
  change("1人目の選手", 4);
  change("1人目のスコア", "30.44");
  save();
  change("1人目のスコア", "30.1");
  save();
  expect(window.confirm).not.toHaveBeenCalled();
  change("1人目のスコア", "30");
  window.confirm.mockReturnValue(false);
  save();
  expect(window.confirm).toHaveBeenCalledTimes(1);
  expect(db.insert).not.toHaveBeenCalled();
});

test("同じ卓・同じ人の二重記録を防ぎ、対象行の明示選択時のみ初期時刻を条件に更新する", async () => {
  const { db, write, onDone } = setup([existing]);
  change("卓番号", 1);
  fill([1, 3, 2, 4]);
  save();
  expect(screen.getByText(/この卓は登録済み/)).toBeInTheDocument();
  change("卓番号", 2);
  save();
  expect(screen.getByText(/同じ回戦の別の卓/)).toBeInTheDocument();
  expect(window.confirm).not.toHaveBeenCalled();
  change("入力する半荘", existing.id);
  change("1人目の選手", 3);
  expect(screen.getByLabelText("1人目のスコア")).toHaveValue("10");
  expect(screen.getByLabelText("1人目の役満")).toBeChecked();
  save();
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.update.mock.calls[0][0]).not.toHaveProperty("chips");
  expect(write.eq).toHaveBeenCalledWith("id", existing.id);
  expect(write.eq).toHaveBeenCalledWith("tournament_id", tournament.id);
  expect(write.eq).toHaveBeenCalledWith("updated_at", existing.updated_at);
});

test("未入力の予定卓は当日の別メンバーに変更可。競合時は入力内容を残し成功扱いしない", async () => {
  const { write, showToast } = setup([{ ...existing, status: "scheduled", seats: null, raw: null, chips: null, updated_at: null }], { write: { data: [] } });
  change("入力する半荘", existing.id);
  fill([1, 3, 5, 7]);
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent("他の端末");
  expect(write.is).toHaveBeenCalledWith("updated_at", null);
  expect(screen.getByLabelText("1人目のスコア")).toHaveValue("30");
  expect(showToast).not.toHaveBeenCalled();
});

test("決勝と3位決定戦は別の2ペア。登録済みの決勝と異なるチームも拒否", async () => {
  const { db } = setup([{ ...existing, stage: "final" }]);
  change("対局種別", "final");
  change("回戦番号", 2);
  fill([1, 3, 5, 7]);
  expect(screen.getByText(/ペア全員/)).toBeInTheDocument();
  fill([5, 7, 6, 8]);
  expect(screen.getByText(/同じ2チーム/)).toBeInTheDocument();
  change("対局種別", "third");
  fill([1, 5, 2, 6]);
  expect(screen.getByText(/同じチームは出場できません/)).toBeInTheDocument();
  fill([5, 7, 6, 8]);
  save();
  await waitFor(() => expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({ stage: "third", team_idx: [2, 3], table_no: 2 })));
});

test.each([
  { ...tournament, result: { manualEntry: { active: false } } },
  { ...tournament, draw: { teams: [[1, 3], [2, 4], [5, 6], [7, 8]] } },
])("別端末の大会確定・チーム変更後は書き込まない", async current => {
  const { db } = setup([], { current });
  fill([1, 3, 2, 4]);
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent("大会の入力状態またはチームが変わりました");
  expect(db.insert).not.toHaveBeenCalled();
});

test("同時登録の一意制約エラーを上書きせず再読み込みを促す", async () => {
  const { db, onDone, showToast } = setup([], { write: { error: { code: "23505" } } });
  fill([1, 3, 2, 4]);
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent("他の端末");
  expect(db.update).not.toHaveBeenCalled();
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(showToast).not.toHaveBeenCalled();
});

test("既存チップを残すため対象者を別人に変更しない", () => {
  const { db } = setup([existing]);
  change("入力する半荘", existing.id);
  change("1人目の選手", 5);
  change("1人目のスコア", "30");
  expect(screen.getByText(/チップの記録がある人/)).toBeInTheDocument();
  save();
  expect(db.update).not.toHaveBeenCalled();
});

test.each([0, 1, 2, 3])("空欄がどの枠（%i）でも、他の3人から自動計算", async missing => {
  const { db } = setup();
  const ids = [1, 3, 2, 4];
  const scores = [35, 12, -8, -39];
  fill(ids, scores.map((value, i) => i === missing ? "" : String(value)));
  expect(screen.getByRole("button", { name: "この半荘を登録" })).toBeDisabled();
  const calculate = screen.getByRole("button", { name: "未入力の1人を自動計算" });
  fireEvent.click(calculate);
  expect(screen.getByLabelText((missing + 1) + "人目のスコア")).toHaveValue((scores[missing] > 0 ? "+" : "") + scores[missing]);
  expect(calculate).toBeDisabled();
  save();
  await waitFor(() => expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({ points: { 1: 35, 3: 12, 2: -8, 4: -39 }, raw: {} })));
});

test("空欄が2つ以上または入力済みの値が小数なら自動計算できず、ゼロは整数で入る", () => {
  setup();
  fill([1, 3, 2, 4], ["1.1", "", "-3", ""]);
  const calculate = screen.getByRole("button", { name: "未入力の1人を自動計算" });
  expect(calculate).toBeDisabled();
  change("2人目のスコア", "2");
  expect(calculate).toBeDisabled();
  change("1人目のスコア", "1");
  fireEvent.click(calculate);
  expect(screen.getByLabelText("4人目のスコア")).toHaveValue("0");
  expect(screen.getByLabelText("4人目のスコア")).toHaveAttribute("inputmode", "numeric");
});

test("過去の小数を勝手に丸めず、以前の値のまま他の項目だけ修正できる", async () => {
  const fractions = { 1: 30.5, 3: 10, 2: -10, 4: -30.5 };
  const { db } = setup([{ ...existing, points: fractions }], { props: { initialGameId: existing.id } });
  expect(screen.getByLabelText("1人目のスコア")).toHaveValue("30.5");
  change("1人目のスコア", "30.6");
  expect(screen.getByRole("button", { name: "この卓の記録を更新" })).toBeDisabled();
  change("1人目のスコア", "30.5");
  fireEvent.click(screen.getByLabelText("1人目の役満"));
  save();
  await waitFor(() => expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ points: fractions, yakuman: [1, 3] })));
});

test("登録済み一覧の整数に .0 を足さず、過去の小数は表示する", () => {
  render(<TournamentManualResults members={members} games={[{ ...existing, points: { 1: 30.5, 3: 10, 2: -10, 4: -30.5 } }]} />);
  expect(screen.getByText("+10")).toBeInTheDocument();
  expect(screen.getByText("+30.5")).toBeInTheDocument();
  expect(screen.queryByText("+10.0")).not.toBeInTheDocument();
});

test("登録済みの卓を避けて次の番号を提案し、区分を変えると卓を切り替える", () => {
  setup([existing, { ...existing, id: 50, table_no: 2 }]);
  expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第2回戦・卓1");
  change("対局種別", "final");
  expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第1回戦・卓1");
  change("対局種別", "third");
  expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第1回戦・卓2");
});

const planned = { ...existing, status: "scheduled", raw: {}, points: {}, chips: {}, yakuman: [] };
test("自動作成済みの卓を同じ番号で再利用し、予定とは別の実際の4人を席順なしで記録する", async () => {
  const { db, write } = setup([planned, { ...planned, id: 13, table_no: 2, seats: [5, 7, 6, 8] }]);
  expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第1回戦・卓1");
  expect(screen.getByText(/予定だけが入っています/)).toBeInTheDocument();
  expect(screen.getByLabelText("1人目の選手")).toHaveValue("");
  expect(screen.queryByLabelText("東の選手")).not.toBeInTheDocument();
  fill([1, 3, 6, 8], ["40", "10", "-20", "-30"]);
  save();
  await waitFor(() => expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
    status: "done", stage: "prelim", round: 1, table_no: 1, seats: null,
    team_idx: [0, 1, 2, 3], points: { 1: 40, 3: 10, 6: -20, 8: -30 },
  })));
  expect(db.insert).not.toHaveBeenCalled();
  expect(write.eq).toHaveBeenCalledWith("id", planned.id);
  expect(write.eq).toHaveBeenCalledWith("status", planned.status);
  await waitFor(() => expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第1回戦・卓2"));
});

test("画面を開いた後に確定された卓は、予定卓として上書きしない", async () => {
  const { db } = setup([planned], { fresh: [existing] });
  fill([1, 3, 5, 7]);
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent("他の端末");
  expect(db.update).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
});
