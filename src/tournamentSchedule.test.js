import { savePrelimSchedule } from "./tournamentSchedule";

const cur = {
  id: 17, status: "closed", updated_at: "2026-12-11T03:00:00Z",
  draw: { teams: [[1, 2], [3, 4], [5, 6], [7, 8]] },
  settings: { prelimGames: 2, seatMode: "auto" },
};
const plan = [[1, 3, 5, 7], [2, 4, 6, 8], [8, 1, 5, 4], [7, 2, 6, 3]].map((seats, i) => ({
  tournament_id: cur.id, stage: "prelim", round: i < 2 ? 1 : 2, table_no: i % 2 + 1,
  team_idx: seats.map(id => Math.floor((id - 1) / 2)), seats,
}));
const scored = [
  { ...plan[0], seats: [3, 7, 1, 5], status: "done", raw: { 1: 35000, 3: 20000, 5: 15000, 7: 30000 } },
  ...plan.slice(1),
];

// Supabase の読み書きのうち、この操作で許可するものだけ。削除・上書きは用意しない。
function database(t = cur, games = []) {
  const db = {
    t: { ...t }, games: [...games],
    insert: jest.fn(async rows => {
      db.games.push(...rows);
      return { error: null };
    }),
    read: jest.fn(async () => ({ data: [...db.games], count: db.games.length })),
    transition: jest.fn(async (patch, guards) => {
      if (!Object.entries(guards).every(([k, v]) => db.t[k] === v)) return { data: [] };
      Object.assign(db.t, patch);
      return { data: [{ ...db.t }] };
    }),
    from(table) {
      if (table === "tournament_games") return {
        insert: db.insert,
        select: () => ({ eq: (key, id) => db.read(key, id) }),
      };
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...db.t } }) }) }),
        update: patch => {
          const guards = {};
          return {
            eq(k, v) { guards[k] = v; return this; },
            is(k, v) { guards[k] = v; return this; },
            select: () => db.transition(patch, guards),
          };
        },
      };
    },
  };
  return db;
}

test("新規作成は一括登録・全卓再読込・受付終了からの条件付き更新の順", async () => {
  const db = database();
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: true, code: "created" });
  expect(db.insert).toHaveBeenCalledWith(plan);
  expect(db.read).toHaveBeenCalledTimes(2);
  expect(db.read).toHaveBeenCalledWith("tournament_id", cur.id);
  expect(db.transition).toHaveBeenCalledWith(
    { status: "prelim", updated_at: expect.any(String) },
    { id: cur.id, status: "closed", updated_at: cur.updated_at },
  );
});

test("組み合わせだけ保存済みでも、再実行で同じ卓と点数のまま進める", async () => {
  const db = database();
  db.transition.mockResolvedValueOnce({ error: { code: "42501" } });
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: false, code: "transition" });
  db.games = [...scored];
  const before = JSON.stringify(db.games);
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: true, code: "resumed" });
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: true, code: "active" });
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.transition).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(db.games)).toBe(before);
});

test("別端末の先行保存で23505になったら再読込し、先に保存した組み合わせを採用", async () => {
  const db = database();
  db.insert.mockImplementationOnce(async () => {
    db.games = [scored[1], scored[0], ...scored.slice(2)];
    return { error: { code: "23505" } };
  });
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: true, code: "resumed" });
  expect(db.games[1]).toEqual(scored[0]);
  expect(db.insert).toHaveBeenCalledTimes(1);
});

test.each([
  ["卓不足", plan.slice(1)],
  ["重複卓", [plan[0], ...plan.slice(0, 3)]],
  ["決勝あり", [...plan, { ...plan[0], stage: "final" }]],
  ["知らない人", [{ ...plan[0], seats: [1, 3, 5, 9] }, ...plan.slice(1)]],
  ["同一回に二重出場", [{ ...plan[0], seats: plan[1].seats }, ...plan.slice(1)]],
  ["同じチームが同卓", [{ ...plan[0], team_idx: [0, 0, 2, 3] }, ...plan.slice(1)]],
  ["設定外の回戦", [{ ...plan[0], round: 3 }, ...plan.slice(1)]],
])("%s：一部だけの再抽選や上書き、進行をしない", async (_, games) => {
  const db = database(cur, games);
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: false, code: "conflict" });
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.transition).not.toHaveBeenCalled();
});

test.each([
  { status: "done" }, { status: "final" }, { result: { manualEntry: {} } },
  { updated_at: "newer" }, { draw: { teams: [...cur.draw.teams].reverse() } },
])("表示後に状態が変わった場合は触らない：%j", async change => {
  const db = database({ ...cur, ...change });
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: false, code: "changed" });
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.transition).not.toHaveBeenCalled();
});

test("予選中で対局がない時は勝手に再抽選しない", async () => {
  const db = database({ ...cur, status: "prelim" });
  expect((await savePrelimSchedule(db, cur, plan)).ok).toBe(false);
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.transition).not.toHaveBeenCalled();
});

test.each(["23505", "42501"])("登録失敗 %s かつ保存確認できない場合は進めない", async code => {
  const db = database();
  db.insert.mockResolvedValueOnce({ error: { code } });
  expect((await savePrelimSchedule(db, cur, plan)).ok).toBe(false);
  expect(db.transition).not.toHaveBeenCalled();
});

test("通信断、読み取り失敗、更新0件を成功扱いしない", async () => {
  const db = database();
  db.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ error: { code: "42501" } });
  for (let i = 0; i < 2; i++) {
    expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: false, code: "read" });
  }
  expect(db.insert).not.toHaveBeenCalled();
  db.transition.mockResolvedValueOnce({ data: [] });
  expect(await savePrelimSchedule(db, cur, plan)).toMatchObject({ ok: false, code: "changed" });
  expect(db.t.status).toBe("closed");
});

test("奇数チームの休みと、当日くじの席未確定を許容", async () => {
  const t = { ...cur, settings: { prelimGames: 1, seatMode: "manual" }, draw: { teams: cur.draw.teams.slice(0, 3) } };
  const db = database(t);
  const rows = [{ ...plan[0], team_idx: [0, 2], seats: null }];
  expect(await savePrelimSchedule(db, t, rows)).toMatchObject({ ok: true, code: "created" });
});
