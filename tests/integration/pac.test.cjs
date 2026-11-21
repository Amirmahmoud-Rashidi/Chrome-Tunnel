const test = require('node:test');
const assert = require('node:assert/strict');
const { proxy, request } = require('../helpers/network.cjs');

test('pac integration: GET /proxy.pac serves PAC configuration with correct MIME type', async (t) => {
  const p = await proxy(t);
  const result = await request(p.port, { path: '/proxy.pac' });

  assert.equal(result.status, 200);
  assert.equal(
    result.headers['content-type'],
    'application/x-ns-proxy-autoconfig; charset=utf-8'
  );
  assert.equal(result.headers['cache-control'], 'no-cache, no-store, must-revalidate');
  assert.equal(result.headers['pragma'], 'no-cache');
  assert.ok(Number(result.headers['content-length']) > 0);

  const bodyText = result.body.toString('utf8');
  assert.ok(bodyText.includes('function FindProxyForURL(url, host)'));
  assert.ok(bodyText.includes(`127.0.0.1:${p.port}`));
  assert.ok(bodyText.includes('DIRECT'));

  // Ensure request was handled locally without relaying to the extension
  assert.equal(p.jobs.length, 0);
  assert.equal(p.logs.length, 0);
});

test('pac integration: HEAD /proxy.pac returns 200 headers with empty body', async (t) => {
  const p = await proxy(t);
  const result = await request(p.port, { path: '/proxy.pac', method: 'HEAD' });

  assert.equal(result.status, 200);
  assert.equal(
    result.headers['content-type'],
    'application/x-ns-proxy-autoconfig; charset=utf-8'
  );
  assert.ok(Number(result.headers['content-length']) > 0);
  assert.equal(result.body.length, 0);
  assert.equal(p.jobs.length, 0);
});

test('pac integration: GET /wpad.dat also serves PAC configuration', async (t) => {
  const p = await proxy(t);
  const result = await request(p.port, { path: '/wpad.dat' });

  assert.equal(result.status, 200);
  assert.equal(
    result.headers['content-type'],
    'application/x-ns-proxy-autoconfig; charset=utf-8'
  );
  assert.ok(result.body.toString('utf8').includes('FindProxyForURL'));
  assert.equal(p.jobs.length, 0);
});

test('pac integration: zero-regression guard: non-PAC relative requests (/local) return 400', async (t) => {
  const p = await proxy(t);
  const result = await request(p.port, { path: '/local' });

  assert.equal(result.status, 400);
  assert.ok(result.body.toString('utf8').includes('expects absolute-form HTTP requests'));
  assert.equal(p.jobs.length, 0);
});
