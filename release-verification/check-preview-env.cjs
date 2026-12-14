// Verification branch only. Never build this branch against production.
const staging = 'https://ykgrrfxinaxhdrcchqfx.supabase.co';
const canonicalHttpsOrigin = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value; }
  catch { return false; }
};
const ok = process.env.VERCEL_ENV === 'preview' &&
  process.env.VERCEL_GIT_COMMIT_REF === 'verify/tournament-photos-20261215' &&
  process.env.REACT_APP_SUPABASE_URL === staging &&
  process.env.TAIKAI_SUPABASE_URL === staging &&
  !!process.env.REACT_APP_SUPABASE_ANON_KEY &&
  process.env.REACT_APP_SUPABASE_ANON_KEY === process.env.TAIKAI_SUPABASE_PUBLISHABLE_KEY &&
  (canonicalHttpsOrigin(process.env.TAIKAI_APP_ORIGIN) || /^[a-z0-9-]+\.vercel\.app$/.test(process.env.VERCEL_URL || '')) &&
  !!process.env.TAIKAI_ORGANIZER_EMAIL &&
  !!process.env.TAIKAI_ORGANIZER_UID;
if (!ok) {
  console.error('Verification build stopped: isolated preview settings are required.');
  process.exitCode = 1;
}
