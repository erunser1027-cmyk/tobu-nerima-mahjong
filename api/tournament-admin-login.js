const { createClient } = require("@supabase/supabase-js");

function makeLoginHandler({ env = process.env, client = createClient } = {}) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({ error: "method_not_allowed" });
    }
    const { TAIKAI_APP_ORIGIN: configuredOrigin, TAIKAI_SUPABASE_URL: url,
      TAIKAI_SUPABASE_PUBLISHABLE_KEY: key, TAIKAI_ORGANIZER_EMAIL: email,
      TAIKAI_ORGANIZER_UID: uid } = env;
    // Verification branch only: use the immutable Vercel deployment URL.
    const managedPreview = env.VERCEL_ENV === 'preview' &&
      url === 'https://ykgrrfxinaxhdrcchqfx.supabase.co' &&
      /^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL || '');
    const origin = configuredOrigin || (managedPreview ? 'https://' + env.VERCEL_URL : '');
    if (!origin || !url || !key || !email || !uid) return res.status(503).json({ error: "not_configured" });
    if (req.headers.origin !== origin) return res.status(403).json({ error: "origin_not_allowed" });
    if ((req.headers["content-type"] || "").split(";")[0].toLowerCase() !== "application/json") {
      return res.status(415).json({ error: "unsupported_media_type" });
    }
    const { password } = req.body || {};
    if (typeof password !== "string" || password.length === 0 || password.length > 256) {
      return res.status(400).json({ error: "invalid_input" });
    }
    try {
      const supabase = client(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error?.status === 429) return res.status(429).json({ error: "rate_limited" });
      if (error && (!error.status || error.status >= 500)) return res.status(503).json({ error: "provider_unavailable" });
      if (error || data?.user?.id !== uid || data?.user?.app_metadata?.tournament_role !== "organizer"
          || !data.session?.access_token || !data.session?.refresh_token) {
        return res.status(401).json({ error: "invalid_credentials" });
      }
      return res.status(200).json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    } catch {
      return res.status(503).json({ error: "provider_unavailable" });
    }
  };
}

module.exports = makeLoginHandler();
module.exports.makeLoginHandler = makeLoginHandler;
