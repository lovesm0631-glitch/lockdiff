// /api/verify-license — device activation cap (3 devices, GUMROAD_MAX_USES override), fail-closed
// configuration and the signed ld_pro cookie. Gumroad answers are mocked — no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const API_FILE = path.join(ROOT, 'src/api/verify-license.cjs');
const tmp = path.join(os.tmpdir(), `projects-lockdiff-license-${process.pid}.cjs`);
fs.writeFileSync(tmp, fs.readFileSync(API_FILE, 'utf8'));
const api = createRequire(import.meta.url)(tmp);

const PRO_COOKIE = 'ld_pro';
const ENV_KEYS = ['GUMROAD_PRODUCT_ID', 'PRO_COOKIE_SECRET', 'PRO_TEST_KEY', 'PRO_LOCAL_VERIFY', 'VERCEL_ENV', 'VERCEL', 'NODE_ENV', 'GUMROAD_MAX_USES'];
function withEnv(vars, fn) {
  const saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vars || {})) if (v !== undefined) process.env[k] = v;
  const restore = () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

const CONFIGURED = { GUMROAD_PRODUCT_ID: 'prod-lockdiff-test', PRO_COOKIE_SECRET: 'lockdiff-test-secret-0123456789abcdef' };
const GUMROAD_OK = { success: true, purchase: { email: 'buyer@example.com', id: 'pur-1', refunded: false } };
const gumroadResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[String(k).toLowerCase()] = v;
    },
    end(b) {
      this.body = b ? String(b) : '';
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}
function mockReq({ method = 'POST', headers = {}, body = { key: 'KEY-LIMIT' } } = {}) {
  return { method, headers, body };
}

test('activation cap: uses up to 3 lets a key activate', async () => {
  for (const uses of [1, 2, 3]) {
    const verdict = await api.verifyLicense({
      licenseKey: 'KEY-LIMIT',
      productId: 'prod-lockdiff-test',
      fetchImpl: async () => gumroadResponse({ ...GUMROAD_OK, uses }),
    });
    assert.equal(verdict.valid, true, `uses=${uses} must still activate`);
  }
});

test('activation cap: uses=4 (the 4th device) is refused with activation_limit_reached', async () => {
  const verdict = await api.verifyLicense({
    licenseKey: 'KEY-LIMIT',
    productId: 'prod-lockdiff-test',
    fetchImpl: async () => gumroadResponse({ ...GUMROAD_OK, uses: 4 }),
  });
  assert.equal(verdict.valid, false);
  assert.equal(verdict.reason, 'activation_limit_reached');
  assert.equal(verdict.uses, 4);
});

test('activation cap: GUMROAD_MAX_USES overrides the default of 3', async () => {
  assert.equal(api.MAX_LICENSE_ACTIVATIONS, 3);
  await withEnv({ GUMROAD_MAX_USES: '1' }, async () => {
    const two = await api.verifyLicense({
      licenseKey: 'KEY-LIMIT',
      productId: 'prod-lockdiff-test',
      fetchImpl: async () => gumroadResponse({ ...GUMROAD_OK, uses: 2 }),
    });
    assert.equal(two.valid, false);
    assert.equal(two.reason, 'activation_limit_reached');
    const one = await api.verifyLicense({
      licenseKey: 'KEY-LIMIT',
      productId: 'prod-lockdiff-test',
      fetchImpl: async () => gumroadResponse({ ...GUMROAD_OK, uses: 1 }),
    });
    assert.equal(one.valid, true);
  });
});

test('POST: a 4th device gets 403 activation_limit_reached in Korean and English, and no cookie', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => gumroadResponse({ ...GUMROAD_OK, uses: 4 });
  try {
    await withEnv(CONFIGURED, async () => {
      const ko = mockRes();
      await api(mockReq({ headers: { 'accept-language': 'ko-KR,ko;q=0.9' } }), ko);
      assert.equal(ko.statusCode, 403);
      assert.equal(ko.json().error, 'activation_limit_reached');
      assert.match(ko.json().message, /최대 3대/);
      assert.equal(ko.headers['set-cookie'], undefined);

      const en = mockRes();
      await api(mockReq({ headers: { 'accept-language': 'en-US,en;q=0.9' } }), en);
      assert.equal(en.statusCode, 403);
      assert.match(en.json().message, /up to 3 devices/);
      assert.equal(en.headers['set-cookie'], undefined);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POST failure mapping: not_found 422, refunded 422, chargebacked 422, ended 422, server error 502', async () => {
  const cases = [
    [{ success: false, message: 'That license does not exist for the provided product.' }, 200, 422, 'not_found'],
    [{ success: true, purchase: { email: 'a@b.c', id: 'p', refunded: true } }, 200, 422, 'refunded'],
    [{ success: true, purchase: { email: 'a@b.c', id: 'p', chargebacked: true } }, 200, 422, 'chargebacked'],
    [{ success: true, purchase: { email: 'a@b.c', id: 'p', subscription_ended_at: '2026-01-01' } }, 200, 422, 'ended'],
    [{}, 500, 502, 'failed'],
  ];
  const originalFetch = globalThis.fetch;
  try {
    for (const [payload, remoteStatus, wantStatus, wantError] of cases) {
      globalThis.fetch = async () => gumroadResponse(payload, remoteStatus);
      await withEnv(CONFIGURED, async () => {
        const res = mockRes();
        await api(mockReq({ body: { key: 'KEY-BAD' } }), res);
        assert.equal(res.statusCode, wantStatus, wantError);
        assert.equal(res.json().error, wantError);
        assert.equal(res.headers['set-cookie'], undefined);
      });
    }
    // network failure → 502 failed
    globalThis.fetch = async () => {
      throw new Error('offline');
    };
    await withEnv(CONFIGURED, async () => {
      const res = mockRes();
      await api(mockReq({ body: { key: 'KEY-BAD' } }), res);
      assert.equal(res.statusCode, 502);
      assert.equal(res.json().error, 'failed');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('POST success: 200 pro cookie (http-only, SameSite=Lax, 1 year) and no key in the cookie', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => gumroadResponse({ ...GUMROAD_OK, uses: 1 });
  try {
    await withEnv(CONFIGURED, async () => {
      const res = mockRes();
      await api(mockReq({ body: { key: 'KEY-GOOD-SECRET-VALUE' } }), res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().pro, true);
      assert.equal(res.json().email, 'buyer@example.com');
      const cookie = res.headers['set-cookie'];
      assert.match(cookie, new RegExp(`^${PRO_COOKIE}=`));
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Lax/);
      assert.match(cookie, /Max-Age=31536000/);
      assert.equal(cookie.includes('KEY-GOOD-SECRET-VALUE'), false, 'the license key never enters the cookie');
      assert.equal(cookie.includes('KEY-GOOD-SECRET-VALUE'.toLowerCase()), false);

      // that cookie reads back as Pro, and GET answers without calling Gumroad
      const value = decodeURIComponent(cookie.split(';')[0].slice(PRO_COOKIE.length + 1));
      const get = mockRes();
      await api({ method: 'GET', headers: { cookie: `${PRO_COOKIE}=${encodeURIComponent(value)}` } }, get);
      assert.equal(get.statusCode, 200);
      assert.equal(get.json().pro, true);
      assert.equal(get.json().email, 'buyer@example.com');
      assert.equal(get.json().configured, true);

      // a browser holding a valid cookie re-activating does not spend another Gumroad use
      let called = 0;
      globalThis.fetch = async () => {
        called++;
        return gumroadResponse({ ...GUMROAD_OK, uses: 9 });
      };
      const again = mockRes();
      await api(mockReq({ headers: { cookie: `${PRO_COOKIE}=${encodeURIComponent(value)}` }, body: { key: 'KEY-GOOD-SECRET-VALUE' } }), again);
      assert.equal(again.statusCode, 200);
      assert.equal(again.json().alreadyActive, true);
      assert.equal(called, 0);
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fail closed: without GUMROAD_PRODUCT_ID or PRO_COOKIE_SECRET nothing activates and cookies are not trusted', async () => {
  await withEnv({}, async () => {
    assert.equal(api.isConfigured(), false);
    const post = mockRes();
    await api(mockReq({ body: { key: 'ANY-KEY' } }), post);
    assert.equal(post.statusCode, 422);
    assert.equal(post.json().error, 'not_configured');
    assert.equal(post.headers['set-cookie'], undefined);

    // a cookie signed with a guessed secret is not trusted when the deployment has no secret
    const token = api.signProToken({ email: 'x@y.z', purchaseId: 'p' }, Date.now(), { PRO_COOKIE_SECRET: 'some-secret' });
    const get = mockRes();
    await api({ method: 'GET', headers: { cookie: `${PRO_COOKIE}=${encodeURIComponent(token)}` } }, get);
    assert.equal(get.statusCode, 200);
    assert.equal(get.json().pro, false);
    assert.equal(get.json().configured, false);
  });
  await withEnv({ GUMROAD_PRODUCT_ID: 'only-product-id' }, async () => {
    assert.equal(api.isConfigured(), false);
    const post = mockRes();
    await api(mockReq({ body: { key: 'ANY-KEY' } }), post);
    assert.equal(post.statusCode, 422);
    assert.equal(post.json().error, 'not_configured');
  });
});

test('bad requests: empty key 400, oversized key 422, wrong method 405, tampered cookie stays free', async () => {
  await withEnv(CONFIGURED, async () => {
    const empty = mockRes();
    await api(mockReq({ body: { key: '   ' } }), empty);
    assert.equal(empty.statusCode, 400);
    assert.equal(empty.json().error, 'empty');

    const big = mockRes();
    await api(mockReq({ body: { key: 'x'.repeat(129) } }), big);
    assert.equal(big.statusCode, 422);
    assert.equal(big.json().error, 'not_found');

    const put = mockRes();
    await api(mockReq({ method: 'PUT', body: {} }), put);
    assert.equal(put.statusCode, 405);
    assert.equal(put.headers.allow, 'GET, POST, DELETE');

    const token = api.signProToken({ email: 'buyer@example.com', purchaseId: 'p1' });
    const tampered = token.slice(0, -2) + (token.endsWith('aa') ? 'bb' : 'aa');
    const get = mockRes();
    await api({ method: 'GET', headers: { cookie: `${PRO_COOKIE}=${encodeURIComponent(tampered)}` } }, get);
    assert.equal(get.json().pro, false);

    // expired token
    const old = api.signProToken({ email: 'buyer@example.com', purchaseId: 'p1' }, Date.now() - 400 * 24 * 3600 * 1000);
    const get2 = mockRes();
    await api({ method: 'GET', headers: { cookie: `${PRO_COOKIE}=${encodeURIComponent(old)}` } }, get2);
    assert.equal(get2.json().pro, false);

    const del = mockRes();
    await api({ method: 'DELETE', headers: {} }, del);
    assert.equal(del.statusCode, 200);
    assert.match(del.headers['set-cookie'], /Max-Age=0/);
  });
});

test('PRO_TEST_KEY works locally only — never on a Vercel production deployment', async () => {
  await withEnv({ ...CONFIGURED, PRO_TEST_KEY: 'LD-TEST-KEY-2026' }, async () => {
    const local = mockRes();
    await api(mockReq({ body: { key: 'LD-TEST-KEY-2026' } }), local);
    assert.equal(local.statusCode, 200);
    assert.equal(local.json().pro, true);
    assert.equal(local.json().test, true);
  });
  await withEnv({ ...CONFIGURED, PRO_TEST_KEY: 'LD-TEST-KEY-2026', VERCEL_ENV: 'production' }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => gumroadResponse({ success: false, message: 'That license does not exist for the provided product.' });
    try {
      const prod = mockRes();
      await api(mockReq({ body: { key: 'LD-TEST-KEY-2026' } }), prod);
      assert.equal(prod.statusCode, 422);
      assert.equal(prod.json().pro, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test('PRO_LOCAL_VERIFY answers a wrong key without network (non-production only)', async () => {
  await withEnv({ ...CONFIGURED, PRO_LOCAL_VERIFY: 'not_found' }, async () => {
    const res = mockRes();
    await api(mockReq({ body: { key: 'WRONG' } }), res);
    assert.equal(res.statusCode, 422);
    assert.equal(res.json().error, 'not_found');
  });
  await withEnv({ ...CONFIGURED, PRO_LOCAL_VERIFY: 'not_found', VERCEL_ENV: 'production' }, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => gumroadResponse({ success: false, message: 'nope' });
    try {
      const res = mockRes();
      await api(mockReq({ body: { key: 'WRONG' } }), res);
      assert.equal(res.statusCode, 422);
      assert.equal(res.json().error, 'not_found');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
