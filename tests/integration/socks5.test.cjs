const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const tls = require('node:tls');
const { once } = require('node:events');
const { proxy } = require('../helpers/network.cjs');
const parser = require('../../native-host/protocols/socks5/parser');

function readExact(socket, size) {
  return new Promise((resolve, reject) => {
    function tryRead() {
      const chunk = socket.read(size);
      if (chunk) {
        socket.removeListener('readable', onReadable);
        socket.removeListener('error', onError);
        resolve(chunk);
        return true;
      }
      return false;
    }
    function onReadable() {
      tryRead();
    }
    function onError(err) {
      socket.removeListener('readable', onReadable);
      reject(err);
    }
    socket.on('readable', onReadable);
    socket.on('error', onError);
    tryRead();
  });
}

test('socks5 integration: HTTPS request via CONNECT to port 443 with TLS MITM and extension relay', async (t) => {
  let receivedUrl = null;
  let receivedMethod = null;

  const p = await proxy(t, async (url, options) => {
    receivedUrl = url;
    receivedMethod = options.method;
    return new Response(JSON.stringify({ status: 'secure-ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const clientSocket = net.connect({ host: '127.0.0.1', port: p.port });
  t.after(() => clientSocket.destroy());
  await once(clientSocket, 'connect');

  // 1. SOCKS5 greeting
  clientSocket.write(Buffer.from([0x05, 0x01, 0x00]));
  const greetingReply = await readExact(clientSocket, 2);
  assert.deepEqual(greetingReply.subarray(0, 2), Buffer.from([0x05, 0x00]));

  // 2. SOCKS5 connect to example.test:443
  const host = 'example.test';
  const hostBuf = Buffer.from(host);
  const connectReq = Buffer.concat([
    Buffer.from([0x05, parser.CMD_CONNECT, 0x00, parser.ATYP_DOMAIN, hostBuf.length]),
    hostBuf,
    Buffer.from([0x01, 0xbb]), // port 443
  ]);
  clientSocket.write(connectReq);

  const connectReply = await readExact(clientSocket, 10);
  assert.equal(connectReply[0], 0x05);
  assert.equal(connectReply[1], parser.REP_SUCCESS);

  // 3. Negotiate TLS with MITM CA over the established SOCKS5 tunnel
  const tlsClient = tls.connect({
    socket: clientSocket,
    servername: 'example.test',
    ca: p.cert.caCertPem,
    rejectUnauthorized: true,
  });
  t.after(() => tlsClient.destroy());
  await once(tlsClient, 'secureConnect');

  // 4. Send HTTP request inside the TLS session
  const httpRequest = 'GET /api/secure-data HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n';
  tlsClient.write(httpRequest);

  const chunks = [];
  tlsClient.on('data', (c) => chunks.push(c));
  await once(tlsClient, 'end');

  const rawResponse = Buffer.concat(chunks).toString('utf8');
  assert.ok(rawResponse.startsWith('HTTP/1.1 200 OK') || rawResponse.startsWith('HTTP/1.1 200'));
  assert.ok(rawResponse.includes('{"status":"secure-ok"}'));
  assert.equal(receivedUrl, 'https://example.test/api/secure-data');
  assert.equal(receivedMethod, 'GET');
  assert.equal(p.jobs.length, 1);
});

test('socks5 integration: plain HTTP request forwards reconstructed URL to extension relay', async (t) => {
  let receivedUrl = null;
  let receivedMethod = null;

  const p = await proxy(t, async (url, options) => {
    receivedUrl = url;
    receivedMethod = options.method;
    return new Response('plain-response-content', {
      status: 200,
      headers: { 'content-type': 'text/plain' },
    });
  });

  const clientSocket = net.connect({ host: '127.0.0.1', port: p.port });
  t.after(() => clientSocket.destroy());
  await once(clientSocket, 'connect');

  // 1. SOCKS5 greeting
  clientSocket.write(Buffer.from([0x05, 0x01, 0x00]));
  const greetingReply = await readExact(clientSocket, 2);
  assert.deepEqual(greetingReply.subarray(0, 2), Buffer.from([0x05, 0x00]));

  // 2. SOCKS5 connect to example.test:80
  const host = 'example.test';
  const hostBuf = Buffer.from(host);
  const connectReq = Buffer.concat([
    Buffer.from([0x05, parser.CMD_CONNECT, 0x00, parser.ATYP_DOMAIN, hostBuf.length]),
    hostBuf,
    Buffer.from([0x00, 0x50]), // port 80
  ]);
  clientSocket.write(connectReq);

  const connectReply = await readExact(clientSocket, 10);
  assert.equal(connectReply[0], 0x05);
  assert.equal(connectReply[1], parser.REP_SUCCESS);

  // 3. Send plain HTTP request directly through the tunnel
  const httpRequest = 'GET /items/42?filter=active HTTP/1.1\r\nHost: example.test\r\nConnection: close\r\n\r\n';
  clientSocket.write(httpRequest);

  const chunks = [];
  clientSocket.on('data', (c) => chunks.push(c));
  await once(clientSocket, 'end');

  const rawResponse = Buffer.concat(chunks).toString('utf8');
  assert.ok(rawResponse.includes('200 OK') || rawResponse.includes('HTTP/1.1 200'));
  assert.ok(rawResponse.includes('plain-response-content'));
  assert.equal(receivedUrl, 'http://example.test/items/42?filter=active');
  assert.equal(receivedMethod, 'GET');
  assert.equal(p.jobs.length, 1);
});

test('socks5 integration: connection to unsupported command returns REP 0x07', async (t) => {
  const p = await proxy(t);

  const clientSocket = net.connect({ host: '127.0.0.1', port: p.port });
  t.after(() => clientSocket.destroy());
  await once(clientSocket, 'connect');

  // 1. SOCKS5 greeting
  clientSocket.write(Buffer.from([0x05, 0x01, 0x00]));
  const greetingReply = await readExact(clientSocket, 2);
  assert.deepEqual(greetingReply.subarray(0, 2), Buffer.from([0x05, 0x00]));

  // 2. SOCKS5 BIND request (CMD 0x02)
  const bindReq = Buffer.from([
    0x05,
    parser.CMD_BIND,
    0x00,
    parser.ATYP_IPV4,
    127, 0, 0, 1,
    0x1f, 0x90,
  ]);
  clientSocket.write(bindReq);

  const reply = await readExact(clientSocket, 10);
  assert.equal(reply[0], 0x05);
  assert.equal(reply[1], parser.REP_COMMAND_NOT_SUPPORTED); // 0x07

  // Server should end connection
  await once(clientSocket, 'close');
  assert.equal(p.jobs.length, 0);
});
