import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import Taikai from "./Taikai";
import { supabase } from "./supabase";

jest.mock("./supabase", () => ({ supabase: { from: jest.fn(), channel: jest.fn(), removeChannel: jest.fn(), auth: { onAuthStateChange: jest.fn(), getUser: jest.fn(), setSession: jest.fn(), signOut: jest.fn() } } }));

const organizer = { id: "organizer-fixture", app_metadata: { tournament_role: "organizer" } };
let authChange;
const authenticateFixture = () => supabase.auth.onAuthStateChange.mockImplementation(cb => {
  cb("INITIAL_SESSION", { user: organizer });
  return { data: { subscription: { unsubscribe: jest.fn() } } };
});

const teams = [[1, 2], [3, 4]];
const members = ["りょう", "テスト東", "テスト南", "テスト西"].map((name, i) => ({ id: i + 1, name }));
const game = stage => ({
  id: stage === "final" ? 2 : 1, tournament_id: 99, stage, status: "done", round: 1, table_no: 1,
  seats: null, team_idx: [0, 1], raw: {},
  points: { 1: 40, 2: 10, 3: -20, 4: -30 }, chips: {},
});

function seed(games = [game("prelim"), game("final")]) {
  const writes = [];
  const data = {
    tournaments: [{ id: 99, name: "手入力検証大会", status: "closed", visibility: "public", updated_at: "2026-12-11T00:00:00Z",
      settings: { eventDate: "2020-01-01", carryOver: "none" },
      draw: { teams, method: "manual" }, result: { manualEntry: { active: true } } }],
    tournament_dates: [], tournament_entries: [], tournament_games: games, race_bets: [],
  };
  supabase.from.mockImplementation(table => {
    const query = {};
    const filters = [];
    let patch, single = false;
    query.select = () => query;
    query.single = () => { single = true; return query; };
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
      return Promise.resolve({ data: single ? { ...rows[0] } : rows.map(row => ({ ...row })), error: null }).then(resolve);
    };
    return query;
  });
  supabase.channel.mockImplementation(() => ({ on() { return this; }, subscribe() { return this; } }));
  return { writes };
}

beforeEach(() => {
  jest.clearAllMocks();
  supabase.auth.getUser.mockResolvedValue({ data: { user: organizer } });
  supabase.auth.onAuthStateChange.mockImplementation(cb => {
    authChange = cb;
    cb("INITIAL_SESSION", null);
    return { data: { subscription: { unsubscribe: jest.fn() } } };
  });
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
  authenticateFixture();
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
  authenticateFixture();
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  await screen.findAllByText(/手入力検証大会/);
  expect(screen.queryByText("大会結果の手入力（運営）")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});

test("登録済みの半荘とスコアを一覧し、その卓の修正画面を直接開ける", async () => {
  seed();
  localStorage.setItem("tleague_taikai_self", "1");
  authenticateFixture();
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  const list = await screen.findByRole("region", { name: "登録済みの試合結果" });
  expect(within(list).getByRole("heading")).toHaveTextContent("2件");
  const final = within(list).getByText("決勝 第1回戦・卓1").closest("article");
  expect(within(final).getByText("-20")).toBeVisible();
  fireEvent.click(within(final).getByRole("button", { name: "決勝 第1回戦・卓1を修正" }));
  expect(screen.getByRole("combobox", { name: "対局種別" })).toHaveValue("final");
  expect(screen.getByRole("textbox", { name: "1人目のスコア" })).toHaveValue("40");
});
test("大会タブから、未入力の自動卓を開き、席順なしで実際の結果に置き換えて一覧に確認できる", async () => {
  const planned = { ...game("prelim"), status: "pending", points: {}, raw: {}, seats: [2, 1, 4, 3] };
  const { writes } = seed([planned]);
  localStorage.setItem("tleague_taikai_self", "1");
  authenticateFixture();
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /半荘を追加する/ }));
  expect(screen.getByLabelText("回戦と卓")).toHaveTextContent("第1回戦・卓1");
  expect(screen.queryByLabelText("東の選手")).not.toBeInTheDocument();
  [1, 2, 3, 4].forEach((id, i) => {
    fireEvent.change(screen.getByLabelText((i + 1) + "人目の選手"), { target: { value: String(id) } });
    if (i !== 0) fireEvent.change(screen.getByLabelText((i + 1) + "人目のスコア"), { target: { value: [40, 10, -20, -30][i] } });
  });
  fireEvent.click(screen.getByRole("button", { name: "未入力の1人を自動計算" }));
  expect(screen.getByLabelText("1人目のスコア")).toHaveValue("+40");
  fireEvent.click(screen.getByRole("button", { name: "この半荘を登録" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ table: "tournament_games", patch: { seats: null, status: "done", points: { 1: 40, 2: 10, 3: -20, 4: -30 } } });
  const list = screen.getByRole("region", { name: "登録済みの試合結果" });
  await waitFor(() => expect(within(list).getByRole("heading")).toHaveTextContent("1件"));
  expect(within(list).getByText("+40")).toBeInTheDocument();
});

test("古い端末の解除情報だけでは大会の手入力を開けない", async () => {
  const { writes } = seed();
  localStorage.setItem("tleague_taikai_self", "1");
  sessionStorage.setItem("tleague_taikai_admin", "1");
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  await screen.findAllByText(/手入力検証大会/);
  expect(screen.queryByText("大会結果の手入力（運営）")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});

test("運営メニューはサーバーが認めたセッションでだけ開く", async () => {
  const planned = { ...game("prelim"), status: "pending", points: {}, raw: {} };
  const { writes } = seed([planned]);
  const showToast = jest.fn();
  localStorage.setItem("tleague_taikai_self", "1");
  const oldFetch = global.fetch;
  const request = jest.fn()
    .mockResolvedValueOnce({ status: 401, ok: false })
    .mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ access_token: "access-fixture", refresh_token: "refresh-fixture" }) });
  global.fetch = request;
  supabase.auth.setSession.mockImplementation(async () => {
    authChange("SIGNED_IN", { user: organizer });
    return { data: { user: organizer } };
  });
  try {
    render(<Taikai members={members} Av={() => null} showToast={showToast} />);
    fireEvent.click(await screen.findByRole("button", { name: /運営メニュー/ }));
    const enter = password => {
      fireEvent.change(screen.getByLabelText("管理パスワード"), { target: { value: password } });
      fireEvent.click(screen.getByRole("button", { name: "開く" }));
    };
    enter("bad-fixture");
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("error", "管理パスワードを確認してください。"));
    expect(supabase.auth.setSession).not.toHaveBeenCalled();
    expect(screen.queryByText("大会結果の手入力（運営）")).not.toBeInTheDocument();
    enter("test-only-fixture");
    await screen.findByText("大会結果の手入力（運営）");
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toBe("/api/tournament-admin-login");
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    fireEvent.click(screen.getByRole("button", { name: /半荘を追加する/ }));
    [1, 2, 3, 4].forEach((id, i) => {
      fireEvent.change(screen.getByLabelText((i + 1) + "人目の選手"), { target: { value: String(id) } });
      if (i < 3) fireEvent.change(screen.getByLabelText((i + 1) + "人目のスコア"), { target: { value: [40, 10, -20][i] } });
    });
    fireEvent.click(screen.getByRole("button", { name: "未入力の1人を自動計算" }));
    fireEvent.click(screen.getByRole("button", { name: "この半荘を登録" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].patch).toMatchObject({ seats: null, status: "done", points: { 1: 40, 2: 10, 3: -20, 4: -30 } });
    const list = screen.getByRole("region", { name: "登録済みの試合結果" });
    await waitFor(() => expect(within(list).getByRole("heading")).toHaveTextContent("1件"));
  } finally { global.fetch = oldFetch; }
});

test("ローカルのユーザー情報が運営を名乗っても認証サービスが認めなければ運営にならない", async () => {
  const { writes } = seed();
  localStorage.setItem("tleague_taikai_self", "1");
  authenticateFixture();
  supabase.auth.getUser.mockResolvedValue({ data: { user: { app_metadata: {} } } });
  render(<Taikai members={members} Av={() => null} showToast={jest.fn()} />);
  await waitFor(() => expect(supabase.auth.getUser).toHaveBeenCalled());
  await screen.findAllByText(/手入力検証大会/);
  expect(screen.queryByText("大会結果の手入力（運営）")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});
