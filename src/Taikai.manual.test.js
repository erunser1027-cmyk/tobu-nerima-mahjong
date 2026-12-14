import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import Taikai from "./Taikai";
import { supabase } from "./supabase";

jest.mock("./supabase", () => ({ supabase: { from: jest.fn(), channel: jest.fn(), removeChannel: jest.fn() } }));

const teams = [[1, 2], [3, 4]];
const members = ["りょう", "テスト東", "テスト南", "テスト西"].map((name, i) => ({ id: i + 1, name }));
const game = stage => ({
  id: stage === "final" ? 2 : 1, tournament_id: 99, stage, status: "done", round: 1, table_no: 1,
  seats: [1, 3, 2, 4], team_idx: [0, 1], raw: {},
  points: { 1: 40, 2: 10, 3: -20, 4: -30 }, chips: {},
});

function seed() {
  const writes = [];
  const data = {
    tournaments: [{ id: 99, name: "手入力検証大会", status: "closed", visibility: "public", updated_at: "2026-12-11T00:00:00Z",
      settings: { eventDate: "2020-01-01", carryOver: "none" },
      draw: { teams, method: "manual" }, result: { manualEntry: { active: true } } }],
    tournament_dates: [], tournament_entries: [], tournament_games: [game("prelim"), game("final")], race_bets: [],
  };
  supabase.from.mockImplementation(table => {
    const query = {};
    const filters = [];
    let patch;
    query.select = () => query;
    query.order = () => query;
    query.eq = (key, val) => { filters.push(row => row[key] === val); return query; };
    query.is = (key, val) => { filters.push(row => (row[key] ?? null) === val); return query; };
    query.update = payload => { patch = payload; return query; };
    query.then = resolve => {
      const rows = (data[table] || []).filter(row => filters.every(fn => fn(row)));
      if (patch) {
        writes.push({ table, patch });
        rows.forEach(row => Object.assign(row, patch));
      }
      return Promise.resolve({ data: rows.map(row => ({ ...row })), error: null }).then(resolve);
    };
    return query;
  });
  supabase.channel.mockImplementation(() => ({ on() { return this; }, subscribe() { return this; } }));
  return { writes };
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("tleague_taikai_mute", "1");
  window.matchMedia = jest.fn(() => ({ matches: true }));
  jest.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => jest.restoreAllMocks());

test("operators save only totals, review actual matches and use the normal result screen without settling predictions", async () => {
  const { writes } = seed();
  localStorage.setItem("tleague_taikai_self", "1");
  sessionStorage.setItem("tleague_taikai_admin", "1");
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  const chips = await screen.findByRole("button", { name: "大会トータルのチップを入力する" });
  expect(screen.getByRole("button", { name: /大会終了・結果を確定/ })).toBeDisabled();
  fireEvent.click(chips);
  const sheet = screen.getByText("大会トータルのチップ", { selector: "h3" }).parentElement;
  const boxes = within(sheet).getAllByRole("textbox");
  [5, 1, -5, -1].forEach((val, i) => fireEvent.change(boxes[i], { target: { value: String(val) } }));
  fireEvent.click(within(sheet).getByRole("button", { name: "通算チップを保存する" }));
  await screen.findByText(/確定前の集計/);
  expect(writes[0].patch.result.manualEntry.chipTotals).toEqual({ 1: 5, 2: 1, 3: -5, 4: -1 });
  expect(writes[0].patch.status).toEqual("closed");
  fireEvent.click(screen.getByRole("button", { name: /大会終了・結果を確定/ }));
  await screen.findByText("結果発表");
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].patch).toMatchObject({ status: "done", result: { podium: [0, 1, null], manualEntry: { active: false }, awards: { high: null, chip: { ids: [1], value: 5 } } } });
  expect(writes.every(write => write.table === "tournaments")).toBe(true);
});

test("players without unlocked operation never see manual actions", async () => {
  const { writes } = seed();
  localStorage.setItem("tleague_taikai_self", "2");
  sessionStorage.setItem("tleague_taikai_admin", "1");
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  await screen.findAllByText(/手入力検証大会/);
  expect(screen.queryByText("大会結果の手入力（運営）")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});

test("登録済みの半荘とスコアを一覧し、その卓の修正画面を直接開ける", async () => {
  seed();
  localStorage.setItem("tleague_taikai_self", "1");
  sessionStorage.setItem("tleague_taikai_admin", "1");
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  const list = await screen.findByRole("region", { name: "登録済みの試合結果" });
  expect(within(list).getByRole("heading")).toHaveTextContent("2件");
  const final = within(list).getByText("決勝 第1回戦・卓1").closest("article");
  expect(within(final).getByText("-20.0")).toBeVisible();
  fireEvent.click(within(final).getByRole("button", { name: "決勝 第1回戦・卓1を修正" }));
  expect(screen.getByRole("combobox", { name: "対局種別" })).toHaveValue("final");
  expect(screen.getByRole("textbox", { name: "東のスコア" })).toHaveValue("40");
});