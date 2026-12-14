import { manualResultLineup, validateTournamentChipTotals } from "./tournamentManualResult";

const teams = [[1, 2], [3, 4], [5, 6], [7, 8]];
const game = (stage, team_idx) => {
  const seats = team_idx.flatMap(i => teams[i]);
  return { stage, team_idx, status: "done", seats,
    raw: Object.fromEntries(seats.map(id => [id, 25000])),
    points: Object.fromEntries(seats.map(id => [id, 0])) };
};

test("accepts signed tournament totals, including an explicit zero", () => {
  expect(validateTournamentChipTotals([1, 2, 3], { 1: "-4", 2: "+4", 3: "0" })).toEqual({ 1: -4, 2: 4, 3: 0 });
});
test.each(["", " ", "1.5", "1e3", null, 1000001])("rejects a missing or invalid total: %s", value => {
  expect(validateTournamentChipTotals([1], { 1: value })).toBeNull();
});
test("uses actual finalists and third-place teams, not a fabricated prelim ranking", () => {
  expect(manualResultLineup(teams, [game("prelim", [0, 1]), game("final", [3, 0]), game("third", [1, 2])]))
    .toEqual({ finalists: [0, 3], third: [1, 2] });
});
test("blocks missing, unfinished and inconsistent records", () => {
  expect(manualResultLineup(teams, [game("prelim", [0, 1])]).error).toBeTruthy();
  expect(manualResultLineup(teams, [game("prelim", [0, 1]), { ...game("final", [0, 2]), status: "pending" }]).error).toBeTruthy();
  expect(manualResultLineup(teams, [game("prelim", [0, 1]), game("final", [0, 2]), game("final", [0, 3])]).error).toBeTruthy();
});
