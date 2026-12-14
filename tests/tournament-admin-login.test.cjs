const assert = require("node:assert/strict");
const { test } = require("node:test");
const { makeLoginHandler } = require("../api/tournament-admin-login");
const origin = "https://local-test.invalid";
const env = {
  TAIKAI_APP_ORIGIN: origin,
  TAIKAI_SUPABASE_URL: "https://fake-provider.invalid",
  TAIKAI_SUPABASE_PUBLISHABLE_KEY: "fixture-public-key",
  TAIKAI_ORGANIZER_EMAIL: "fixture@example.invalid",
  TAIKAI_ORGANIZER_UID: "fixture-id",
};
const valid = {
  user: { id: env.TAIKAI_ORGANIZER_UID, app_metadata: { tournament_role: "organizer" } },
  session: { access_token: "access-fixture", refresh_token: "refresh-fixture", provider_token: "omit-this" },
};
const calls = () => [];
async function run(req = {}, opts = {}) {
  const received = calls();
  const client = (url, key, options) => {
    received.push([url, key, options.auth.persistSession]);
    return { auth: { signInWithPassword: async (details) => {
      received.push(details);
      if (opts.throws) throw Error("omit-provider-error");
      return opts.provider || { data: valid };
    } } };
  };
  const res = { headers: {}, setHeader(k,v) { this.headers[k] = v; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await makeLoginHandler({ env: opts.env || env, client })({
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: { password: "dummy-test-password" }, ...req,
  }, res);
  return { ...res, received };
}
test("origin, method, missing setup and malformed inputs fail before calling the provider", async () => {
  for (const [req, opts, code] of [
    [{ method: "GET" }, {}, 405],
    [{ headers: { origin: "https://wrong.invalid" } }, {}, 403],
    [{ headers: { origin } }, {}, 415],
    [{ body: { password: 123 } }, {}, 400],
    [{}, { env: {} }, 503],
  ]) {
    const res = await run(req, opts);
    assert.equal(res.code, code);
    assert.equal(res.headers["Cache-Control"], "no-store");
    assert.deepEqual(res.received, []);
  }
});
test("wrong password, wrong account and non-admin account never get a session", async () => {
  for (const provider of [
    { error: { status: 401 } },
    { data: { ...valid, user: { ...valid.user, id: "wrong-uid" } } },
    { data: { ...valid, user: { ...valid.user, app_metadata: {}, user_metadata: { tournament_role: "organizer" } } } },
  ]) {
    const res = await run({}, { provider });
    assert.equal(res.code, 401);
    assert.equal(res.body.access_token, undefined);
  }
});
test("only the verified organizer gets tokens; the password does not come back", async () => {
  const res = await run({ body: { password: "dummy-test-password", email: "ignored@example.invalid" } });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { access_token: "access-fixture", refresh_token: "refresh-fixture" });
  assert.deepEqual(res.received[1], { email: env.TAIKAI_ORGANIZER_EMAIL, password: "dummy-test-password" });
  assert.equal(res.received[0][2], false);
});
test("provider rate limit and outages return safe errors", async () => {
  assert.equal((await run({}, { provider: { error: { status: 429 } } })).code, 429);
  assert.equal((await run({}, { provider: { error: { status: 500 } } })).code, 503);
  const res = await run({}, { throws: true });
  assert.equal(res.code, 503);
  assert.equal(JSON.stringify(res.body).includes("omit-provider-error"), false);
});
