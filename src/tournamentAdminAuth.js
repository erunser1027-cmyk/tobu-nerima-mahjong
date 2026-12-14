import { useCallback, useEffect, useState } from "react";

export const isTournamentOrganizer = user => user?.app_metadata?.tournament_role === "organizer";

export async function unlockTournamentAdmin(auth, password) {
  let res;
  try {
    res = await fetch("/api/tournament-admin-login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
  } catch {
    throw new Error("運営ログインに接続できません。通信をご確認ください。");
  }
  if (res.status === 429) throw new Error("試行が多すぎます。時間を置いてお試しください。");
  if (res.status === 401 || res.status === 403) throw new Error("管理パスワードを確認してください。");
  if (!res.ok) throw new Error("運営ログインを確認できません。時間を置いてお試しください。");
  const credentials = await res.json().catch(() => null);
  if (!credentials?.access_token || !credentials?.refresh_token) throw new Error("運営セッションを受け取れませんでした。");
  const { data, error } = await auth.setSession(credentials);
  if (error || !isTournamentOrganizer(data?.user)) {
    await auth.signOut({ scope: "local" });
    throw new Error("運営権限を確認できませんでした。");
  }
}

export function useTournamentAdmin(auth) {
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    let timer;
    const { data } = auth.onAuthStateChange((_event, session) => {
      const version = ++sequence;
      clearTimeout(timer);
      if (!session) { setUnlocked(false); return; }
      // 認証イベント内では別の Supabase リクエストを待たない。端末保存の user を権限判定に使わない。
      timer = setTimeout(async () => {
        let organizer = false;
        try {
          const { data: info, error } = await auth.getUser();
          organizer = !error && isTournamentOrganizer(info?.user);
        } catch { /* 確認できない場合はロック */ }
        if (active && version === sequence) setUnlocked(organizer);
      }, 0);
    });
    return () => { active = false; clearTimeout(timer); data.subscription.unsubscribe(); };
  }, [auth]);
  const lock = useCallback(async () => {
    setUnlocked(false);
    try { await auth.signOut({ scope: "local" }); } catch { /* 表示はロックしたままにする */ }
  }, [auth]);
  return { unlocked, lock };
}
