import { fireEvent, render, screen, within } from "@testing-library/react";
import { Podium, TournamentPhotoCollections } from "./Taikai";
import { allTournamentPhotoPaths, completeTeamRankings, getTournamentScoreSheets, mergeTournamentPhotos, saveTournamentPhotos, tournamentPhotoPlaces } from "./tournamentPhotos";

jest.mock("./supabase", () => ({ supabase: {} }));
const teams = [[1,2],[3,4],[5,6],[7,8]];
const r = { id: 17, status: "done", draw: { teams }, result: { podium: [1,2,0], photos: { 0: { big: "winner.jpg", thumb: "winner-small.jpg", paths: ["t17/winner.jpg", "t17/winner-small.jpg"] } } } };
const players = teams.flat().map(id => ({ id, name: "選手" + id }));
const Av = () => null;
const fakeImage = () => new File(["photo"], "photo.jpg", { type: "image/jpeg" });

test("four-team legacy podium preserves photo slots and infers exactly the one remaining team as fourth", () => {
  expect(tournamentPhotoPlaces(r).map(x => x.teamIdx)).toEqual([1, 2, 0, 3]);
  const onPhoto = jest.fn();
  const { container } = render(<Podium t={r} members={players} Av={Av} isAdmin onPhoto={onPhoto} onView={jest.fn()} prize={() => ""} />);
  expect(screen.getByAltText("優勝")).toHaveAttribute("src", "winner.jpg");
  const input = within(container).getByLabelText("4位の写真を登録");
  const file = fakeImage();
  fireEvent.change(input, { target: { files: [file] } });
  expect(onPhoto).toHaveBeenCalledWith(r, 3, [file]);
});

test("fifth-plus slots use known scores and do not invent team labels when the scores do not settle a place", () => {
  const six = [...teams,[9,10],[11,12]];
  expect(completeTeamRankings(six, [1,2,0])).toEqual([1,2,0,null,null,null]);
  const tied = [{idx:3,pts:3,chips:0},{idx:4,pts:3,chips:0},{idx:5,pts:1,chips:2}];
  expect(completeTeamRankings(six,[1,2,0],[],tied)).toEqual([1,2,0,null,null,5]);
  expect(completeTeamRankings(six,[1,2,0],[0,5],tied)).toEqual([1,2,0,5,null,null]);
  const rows = [{idx:3,pts:3,chips:0},{idx:4,pts:3,chips:1},{idx:5,pts:1,chips:2}];
  expect(completeTeamRankings(six,[1,2,0],[],rows)).toEqual([1,2,0,4,3,5]);
});

test("album and score sheet are independent of rank images and have separate upload controls", () => {
  const onPhoto = jest.fn(), onView = jest.fn();
  const photos = { ...r.result.photos, album: [{ big: "album-a.jpg" }], scoreSheet: { big: "scores.jpg" } };
  const tournament = { ...r, result: { photos } };
  const { rerender } = render(<TournamentPhotoCollections t={tournament} isAdmin onPhoto={onPhoto} onView={onView} />);
  const album = screen.getByLabelText("思い出アルバムに写真を追加");
  expect(album).toHaveAttribute("multiple");
  const selected = [fakeImage(), fakeImage()];
  fireEvent.change(album, { target: { files: selected } });
  expect(onPhoto).toHaveBeenCalledWith(tournament, "album", selected);
  const score = screen.getByLabelText("スコア表の画像を追加");
  expect(score).toHaveAttribute("multiple");
  fireEvent.change(score, { target: { files: selected } });
  expect(onPhoto).toHaveBeenCalledWith(tournament, "scoreSheets", selected);
  rerender(<TournamentPhotoCollections t={tournament} isAdmin={false} onPhoto={onPhoto} onView={onView} />);
  expect(screen.queryByLabelText("スコア表の画像を追加")).not.toBeInTheDocument();
  fireEvent.click(screen.getByAltText("大会のスコア表 1"));
  expect(onView).toHaveBeenCalledWith("scores.jpg");
  const after = { ...tournament, result: { photos: mergeTournamentPhotos(photos, "scoreSheets", [{ big: "scores2.jpg" }, { big: "scores3.jpg" }]) } };
  rerender(<TournamentPhotoCollections t={after} isAdmin={false} onPhoto={onPhoto} onView={onView} />);
  const scoreSection = screen.getByRole("region", { name: "スコア表の画像" });
  expect(within(scoreSection).getAllByRole("img")).toHaveLength(3);
  fireEvent.click(within(scoreSection).getByAltText("大会のスコア表 3"));
  expect(onView).toHaveBeenCalledWith("scores3.jpg");
});

test("score sheets append without replacing the legacy image, rank photos, or album", () => {
  const original = r.result.photos[0];
  const photo = { big: "album.jpg", paths: ["t17/album.jpg"] };
  const score = { big: "score.jpg", paths: ["t17/score.jpg"] };
  let photos = mergeTournamentPhotos(r.result.photos, "album", [photo]);
  const legacyScore = { big: "old-score.jpg", paths: ["t17/old-score.jpg"] };
  photos = mergeTournamentPhotos({ ...photos, scoreSheet: legacyScore }, "scoreSheets", [score]);
  expect(getTournamentScoreSheets(photos)).toEqual([legacyScore, score]);
  expect(photos.scoreSheet).toBe(legacyScore);
  expect(photos[0]).toBe(original);
  expect(photos.album).toEqual([photo]);
  expect(allTournamentPhotoPaths(photos)).toEqual([...original.paths, ...photo.paths, ...legacyScore.paths, ...score.paths]);
  expect(() => mergeTournamentPhotos(photos, "scoreSheets", Array(19).fill(score))).toThrow("20枚");
  expect(() => mergeTournamentPhotos(photos, "album", Array(20).fill(photo))).toThrow("20枚");
});

test("upload retries an overlapping save without losing a new album image or other result data", async () => {
  const now = "2026-12-11T00:00:00.000Z", later = "2026-12-11T00:00:01.000Z";
  const concurrent = { id: "new", big: "new.jpg", paths: ["t17/new.jpg"] };
  const legacy = { big: "legacy.jpg", paths: ["t17/legacy.jpg"] };
  const newerSheet = { big: "parallel-score.jpg", paths: ["t17/parallel-score.jpg"] };
  const initial = { result: { ...r.result, photos: { ...r.result.photos, scoreSheet: legacy } }, deleted_at: null, status: "done", updated_at: now };
  const updated = { ...initial, updated_at: later, result: { ...r.result, newerField: true, photos: { ...initial.result.photos, album: [concurrent], scoreSheets: [legacy, newerSheet] } } };
  const storage = { upload: jest.fn(async () => ({})), remove: jest.fn(async () => ({})), getPublicUrl: path => ({ data: { publicUrl: path } }) };
  const saved = [];
  const read = jest.fn().mockResolvedValueOnce({ data: initial }).mockResolvedValueOnce({ data: updated });
  const db = {
    storage: { from: () => storage },
    from: () => ({
      select: () => ({ eq: () => ({ single: read }) }),
      update: patch => {
        const applied = {};
        const q = {
          eq: (k, v) => { applied[k] = v; return q; },
          is: (k, v) => { applied[k] = v; return q; },
          select: async () => {
            saved.push({ patch, applied });
            return { data: saved.length === 1 ? [] : [{ id: r.id }] };
          },
        };
        return q;
      },
    }),
  };
  const resize = jest.fn(async () => fakeImage());
  const originalCrypto = Object.getOwnPropertyDescriptor(window, "crypto");
  let seed = 39;
  Object.defineProperty(window, "crypto", { configurable: true, value: { getRandomValues: out => out.fill(seed++) } });
  try { await saveTournamentPhotos(db, r, "scoreSheets", [fakeImage(), fakeImage()], resize); }
  finally {
    if (originalCrypto) Object.defineProperty(window, "crypto", originalCrypto);
    else delete window.crypto;
  }
  expect(saved).toHaveLength(2);
  expect(saved[0].applied.updated_at).toBe(now);
  expect(saved[1].applied.updated_at).toBe(later);
  expect(saved[1].patch.result.photos.album).toEqual([concurrent]);
  expect(saved[1].patch.result.photos[0]).toEqual(r.result.photos[0]);
  expect(saved[1].patch.result.newerField).toBe(true);
  expect(saved[1].patch.result.photos.scoreSheet).toEqual(legacy);
  const scores = getTournamentScoreSheets(saved[1].patch.result.photos);
  expect(scores.slice(0, 2)).toEqual([legacy, newerSheet]);
  expect(scores.slice(2).map(img => img.big)).toHaveLength(2);
  expect(scores.slice(2).every(img => /^t17\/pscoreSheet-/.test(img.big))).toBe(true);
  expect(storage.upload).toHaveBeenCalledTimes(4);
  expect(resize.mock.calls[0][1]).toBe(2600);
  expect(storage.remove).not.toHaveBeenCalled();
});
