const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { generatePacScript, isPacUrl, handlePacRequest } = require('../../native-host/protocols/pac');

function createMockResponse() {
  return {
    statusCode: null,
    headers: {},
    body: [],
    writableEnded: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
      );
    },
    end(chunk) {
      if (chunk) this.body.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      this.writableEnded = true;
    },
    getBody() {
      return Buffer.concat(this.body).toString('utf8');
    },
  };
}

test('pac: generatePacScript produces valid JS and defines FindProxyForURL', () => {
  const script = generatePacScript('127.0.0.1', 8765);
  assert.ok(script.includes('function FindProxyForURL(url, host)'));
  assert.ok(script.includes('SOCKS5 127.0.0.1:8765; SOCKS 127.0.0.1:8765; PROXY 127.0.0.1:8765; DIRECT'));
  assert.ok(script.includes('127.*'));
  assert.ok(script.includes('localhost'));
  assert.ok(script.includes('::1'));
  assert.ok(script.includes('10.0.0.0'));
  assert.ok(script.includes('172.16.0.0'));
  assert.ok(script.includes('192.168.0.0'));

  // Test JS syntax validity via vm.Script
  assert.doesNotThrow(() => {
    new vm.Script(script);
  });
});

test('pac: generatePacScript respects custom host and port', () => {
  const script = generatePacScript('proxy.corp.internal', 9999);
  assert.ok(script.includes('SOCKS5 proxy.corp.internal:9999; SOCKS proxy.corp.internal:9999; PROXY proxy.corp.internal:9999; DIRECT'));
});

test('pac: isPacUrl accurately identifies PAC and WPAD URLs', () => {
  assert.equal(isPacUrl('/proxy.pac'), true);
  assert.equal(isPacUrl('/proxy.pac?version=1.0'), true);
  assert.equal(isPacUrl('/wpad.dat'), true);
  assert.equal(isPacUrl('/wpad.dat?key=val'), true);

  assert.equal(isPacUrl('/'), false);
  assert.equal(isPacUrl('/local'), false);
  assert.equal(isPacUrl('/api/proxy.pac'), false);
  assert.equal(isPacUrl(''), false);
  assert.equal(isPacUrl(null), false);
  assert.equal(isPacUrl(undefined), false);
});

test('pac: handlePacRequest serves GET with 200, correct MIME type and script body', () => {
  const req = { method: 'GET', url: '/proxy.pac', headers: { host: '127.0.0.1:8765' } };
  const res = createMockResponse();

  handlePacRequest(req, res, { proxyHost: '127.0.0.1', proxyPort: 8765 });

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/x-ns-proxy-autoconfig; charset=utf-8');
  assert.ok(Number(res.headers['content-length']) > 0);
  assert.equal(res.headers['cache-control'], 'no-cache, no-store, must-revalidate');
  assert.equal(res.headers['pragma'], 'no-cache');
  assert.equal(res.writableEnded, true);

  const body = res.getBody();
  assert.ok(body.includes('FindProxyForURL'));
  assert.ok(body.includes('SOCKS5 127.0.0.1:8765'));
});

test('pac: handlePacRequest serves HEAD with 200, matching headers, and empty body', () => {
  const req = { method: 'HEAD', url: '/proxy.pac', headers: { host: '127.0.0.1:8765' } };
  const res = createMockResponse();

  handlePacRequest(req, res, { proxyHost: '127.0.0.1', proxyPort: 8765 });

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/x-ns-proxy-autoconfig; charset=utf-8');
  assert.ok(Number(res.headers['content-length']) > 0);
  assert.equal(res.writableEnded, true);
  assert.equal(res.getBody(), '');
});

test('pac: handlePacRequest rejects POST with 405 Method Not Allowed', () => {
  const req = { method: 'POST', url: '/proxy.pac', headers: { host: '127.0.0.1:8765' } };
  const res = createMockResponse();

  handlePacRequest(req, res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.headers['allow'], 'GET, HEAD');
  assert.equal(res.writableEnded, true);
});
