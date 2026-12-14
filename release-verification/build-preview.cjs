// Verification only; statically verifies the correct database before any build.
require('./check-preview-env.cjs');
if (process.exitCode) process.exit(process.exitCode);
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const app = 'src/App.js';
const data = fs.readFileSync(app);
if (data.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) fs.writeFileSync(app, data.subarray(3));
const result = spawnSync(process.execPath, [require.resolve('react-scripts/bin/react-scripts.js'), 'build'], { stdio: 'inherit' });
fs.writeFileSync(app, data);
process.exitCode = result.status ?? 1;
