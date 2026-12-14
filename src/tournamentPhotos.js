export const TOURNAMENT_PHOTO_BUCKET = "tournament-photos";
export const TOURNAMENT_ALBUM_LIMIT = 20;
export const TOURNAMENT_SCORE_SHEET_LIMIT = 20;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_STORED_BYTES = 5 * 1024 * 1024;

// Keep published podium indexes stable so existing numeric photo slots never move.
export function completeTeamRankings(teams = [], podium = [], third = [], prelim = []) {
  const valid = teams.map((team, i) => team?.length ? i : null).filter(i => i !== null);
  const seen = new Set();
  const take = idx => {
    if (!valid.includes(idx) || seen.has(idx)) return null;
    seen.add(idx);
    return idx;
  };
  const places = Array.from({ length: valid.length }, (_, rank) => take(podium[rank]));
  const slots = places.flatMap((idx, rank) => idx === null ? [rank] : []);
  const supplementary = third.map(take).filter(idx => idx !== null);
  // Fourth place in an actual third-place playoff is the runner-up, even
  // if that team's preliminary points were lower than a different team's.
  supplementary.forEach(idx => { places[slots.shift()] = idx; });
  const remaining = valid.filter(idx => !seen.has(idx));
  const standings = remaining.map(idx => prelim.find(r => r.idx === idx));
  const complete = standings.every(r => r && (r.played === undefined || r.played > 0) && Number.isFinite(r.pts) && Number.isFinite(r.chips));
  const tail = remaining.length === 1 ? remaining : !complete ? remaining.map(() => null)
    : standings.sort((a, b) => b.pts - a.pts || b.chips - a.chips)
      .map(row => standings.filter(other => other.pts === row.pts && other.chips === row.chips).length === 1 ? row.idx : null);
  tail.forEach((idx, i) => { places[slots[i]] = idx; });
  return places;
}

export function tournamentPhotoPlaces(tournament, prelimRows = []) {
  const result = tournament.result || {};
  if (result.manual) {
    const ids = result.podiumIds || [], names = result.podiumNames || [];
    return Array.from({ length: Math.max(ids.length, names.length) }, (_, i) => ({
      ids: ids[i] || [], names: names[i] || [], teamIdx: null,
    }));
  }
  const teams = tournament.draw?.teams || [];
  const preliminary = result.prelimSnapshot?.length ? result.prelimSnapshot : prelimRows;
  const third = Array.isArray(result.third) && result.third.length === 2 && result.third.includes(result.podium?.[2]) ? result.third : [];
  const rankCount = teams.filter(team => team?.length).length;
  const order = result.teamRankings?.length === rankCount ? result.teamRankings
    : completeTeamRankings(teams, result.podium || [], third, preliminary);
  return order.map(teamIdx => ({ teamIdx, ids: teams[teamIdx] || [], names: [], unknown: teamIdx == null }));
}

export function getTournamentAlbum(photos) {
  return Array.isArray(photos?.album) ? photos.album.filter(photo => photo?.big) : [];
}

// Read the original single image as well as the new collection.
export function getTournamentScoreSheets(photos) {
  const all = [...(Array.isArray(photos?.scoreSheets) ? photos.scoreSheets : []), photos?.scoreSheet];
  const seen = new Set();
  return all.filter(photo => {
    if (!photo?.big || seen.has(photo.big)) return false;
    seen.add(photo.big);
    return true;
  });
}

export function allTournamentPhotoPaths(photos) {
  return [...new Set(Object.entries(photos || {}).flatMap(([key, value]) =>
    key === "album" ? getTournamentAlbum(photos).flatMap(photo => photo.paths || [])
      : key === "scoreSheets" ? getTournamentScoreSheets(photos).flatMap(photo => photo.paths || [])
        : (value?.paths || []),
  ))];
}

const collectionOf = {
  album: { get: getTournamentAlbum, limit: TOURNAMENT_ALBUM_LIMIT, label: "思い出アルバム" },
  scoreSheets: { get: getTournamentScoreSheets, limit: TOURNAMENT_SCORE_SHEET_LIMIT, label: "スコア表の画像" },
};

export function mergeTournamentPhotos(photos, slot, additions) {
  const collection = Object.prototype.hasOwnProperty.call(collectionOf, slot) ? collectionOf[slot] : null;
  if (collection) {
    const items = [...collection.get(photos), ...additions];
    if (items.length > collection.limit) throw new Error(`${collection.label}は${collection.limit}枚までです。`);
    return { ...(photos || {}), [slot]: items };
  }
  if (!Number.isInteger(slot) || slot < 0) throw new Error("写真の登録先が不明です。");
  return { ...(photos || {}), [slot]: additions[0] };
}

async function resizeToBlob(file, maxSide, quality) {
  let source, objectUrl;
  try {
    try { source = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
    if (!source) {
      objectUrl = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("画像を読み込めません。JPEG・PNGなどの写真を選び直してください。"));
        image.src = objectUrl;
      });
    }
    const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("写真を変換できません。");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("写真を変換できません。"));
    }, "image/jpeg", quality));
  } finally {
    source?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export async function saveTournamentPhotos(supabase, tournament, slot, selection, resize = resizeToBlob) {
  const files = Array.from(selection || []);
  if (!files.length) return;
  if (files.some(file => file.size > MAX_FILE_BYTES || (file.type && !file.type.startsWith("image/")))) {
    throw new Error("1枚20MB以下の画像ファイルを選んでください。");
  }
  const collection = Object.prototype.hasOwnProperty.call(collectionOf, slot) ? collectionOf[slot] : null;
  if (collection && files.length + collection.get(tournament.result?.photos).length > collection.limit) {
    throw new Error(`${collection.label}は${collection.limit}枚までです。`);
  }
  if (!collection && files.length !== 1) throw new Error("写真は1枚ずつ選んでください。");
  mergeTournamentPhotos(tournament.result?.photos, slot, []);
  const bucket = supabase.storage.from(TOURNAMENT_PHOTO_BUCKET);
  const uploaded = [], entries = [];
  let writeInFlight = false;
  const removeOwned = async paths => {
    try { if (paths.length) await bucket.remove(paths); } catch {}
  };
  try {
    for (const file of files) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, "0")).join("");
      const base = `t${tournament.id}/p${slot === "scoreSheets" ? "scoreSheet" : slot}-${Date.now()}-${id}`;
      const edge = slot === "scoreSheets" ? 2600 : 1600;
      let big = await resize(file, edge, 0.9);
      if (big.size > MAX_STORED_BYTES) big = await resize(file, edge, 0.75);
      const thumb = await resize(file, 480, 0.82);
      if (big.size > MAX_STORED_BYTES || thumb.size > MAX_STORED_BYTES) throw new Error("この写真は縮小しても5MBを超えます。より小さい画像を選んでください。");
      for (const [path, blob] of [[`${base}.jpg`, big], [`${base}-s.jpg`, thumb]]) {
        const { error } = await bucket.upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
        if (error) throw error;
        uploaded.push(path);
      }
      const paths = [`${base}.jpg`, `${base}-s.jpg`];
      entries.push({ id, big: bucket.getPublicUrl(paths[0]).data.publicUrl, thumb: bucket.getPublicUrl(paths[1]).data.publicUrl, paths });
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { data: fresh, error: readError } = await supabase.from("tournaments")
        .select("result,status,updated_at,deleted_at").eq("id", tournament.id).single();
      if (readError) throw readError;
      if (fresh?.status !== "done" || fresh.deleted_at != null) throw new Error("大会が確定済みか確認してから登録してください。");
      const oldPhotos = fresh.result?.photos;
      const photos = mergeTournamentPhotos(oldPhotos, slot, entries);
      const nextTimestamp = new Date(Math.max(Date.now(), (Date.parse(fresh.updated_at) || 0) + 1)).toISOString();
      let query = supabase.from("tournaments").update({
        result: { ...(fresh.result || {}), photos }, updated_at: nextTimestamp,
      }).eq("id", tournament.id).eq("status", "done").is("deleted_at", null);
      query = fresh.updated_at ? query.eq("updated_at", fresh.updated_at) : query.is("updated_at", null);
      // If the connection drops while saving, leave the new objects intact:
      // they may already be referenced in the saved result.
      writeInFlight = true;
      const { data, error } = await query.select("id");
      if (error) throw error;
      writeInFlight = false;
      if (data?.length === 1) {
        const oldPaths = collection ? [] : oldPhotos?.[slot]?.paths || [];
        const stillUsed = new Set(allTournamentPhotoPaths(photos));
        const ownPrefix = `t${tournament.id}/`;
        await removeOwned(oldPaths.filter(path => typeof path === "string" && path.startsWith(ownPrefix) && !stillUsed.has(path)));
        return;
      }
    }
    throw new Error("別の端末で大会が更新されました。もう一度登録してください。");
  } catch (error) {
    if (!writeInFlight) await removeOwned(uploaded);
    throw error;
  }
}
