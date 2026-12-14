const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
if (process.env.VERCEL_ENV === 'production') {
  const e = process.env;
  if (!e.TAIKAI_APP_ORIGIN || !e.TAIKAI_SUPABASE_URL || e.REACT_APP_SUPABASE_URL !== e.TAIKAI_SUPABASE_URL ||
      !e.REACT_APP_SUPABASE_ANON_KEY || !e.TAIKAI_SUPABASE_PUBLISHABLE_KEY ||
      !e.TAIKAI_ORGANIZER_EMAIL || !e.TAIKAI_ORGANIZER_UID) {
    console.error('Organizer authentication configuration is incomplete; refusing to deploy.');
    process.exit(1);
  }
}
const app = 'src/App.js';
const data = fs.readFileSync(app);
const bom = data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
if (bom) fs.writeFileSync(app, data.subarray(3));
try {
  const result = spawnSync(process.execPath, [require.resolve('react-scripts/bin/react-scripts.js'), 'build'], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  if (bom) fs.writeFileSync(app, data);
}
