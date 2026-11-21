const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { once } = require('node:events');
const { sniff } = require('../../native-host/core/sniffer');

function createMockSocket() {
  const socket = new PassThrough();
  socket.destroyCalled = false;
  socket.destroyError = null;
  const origDestroy = socket.destroy.bind(socket);
  socket.destroy = function (err) {
    socket.destroyCalled = true;
    socket.destroyError = err;
    return origDestroy(err);
  };
  return socket;
}

test('sniffer: detects SOCKS5 greeting (0x05) and calls onSocks5', async () => {
  const socket = createMockSocket();
  let socks5Called = false;
  let httpCalled = false;
  let receivedChunk = null;

  sniff(socket, {
    onSocks5: (s, chunk) => {
      socks5Called = true;
      receivedChunk = chunk;
    },
    onHttp: () => {
      httpCalled = true;
    },
  });

  const greeting = Buffer.from([0x05, 0x01, 0x00]);
  socket.write(greeting);

  assert.equal(socks5Called, true);
  assert.equal(httpCalled, false);
  assert.deepEqual(receivedChunk, greeting);
});

test('sniffer: detects HTTP GET request, unshifts byte, and calls onHttp without pause', async () => {
  const socket = createMockSocket();
  let socks5Called = false;
  let httpCalled = false;

  const dataPromise = new Promise((resolve) => {
    sniff(socket, {
      onSocks5: () => {
        socks5Called = true;
      },
      onHttp: (s) => {
        httpCalled = true;
        s.once('data', (d) => {
          resolve(d);
        });
      },
    });
  });

  const httpRequest = Buffer.from('GET /proxy.pac HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
  socket.write(httpRequest);

  const unshiftedData = await dataPromise;

  assert.equal(socks5Called, false);
  assert.equal(httpCalled, true);
  assert.equal(socket.isPaused(), false);
  assert.deepEqual(unshiftedData, httpRequest);
});

test('sniffer: detects HTTPS CONNECT request (0x43 C) and unshifts to onHttp', async () => {
  const socket = createMockSocket();
  let socks5Called = false;
  let httpCalled = false;

  const dataPromise = new Promise((resolve) => {
    sniff(socket, {
      onSocks5: () => {
        socks5Called = true;
      },
      onHttp: (s) => {
        httpCalled = true;
        s.once('data', (d) => {
          resolve(d);
        });
      },
    });
  });

  const connectReq = Buffer.from('CONNECT example.com:443 HTTP/1.1\r\n\r\n');
  socket.write(connectReq);

  const unshiftedData = await dataPromise;

  assert.equal(socks5Called, false);
  assert.equal(httpCalled, true);
  assert.deepEqual(unshiftedData, connectReq);
});

test('sniffer: idle timeout destroys socket if no data arrives without unhandled error', async () => {
  const socket = createMockSocket();

  sniff(socket, {
    onSocks5: () => {},
    onHttp: () => {},
    timeoutMs: 50,
  });

  // Verify socket has NO custom error listener attached before/during timeout.
  // When idle timeout fires, cleanup() removes onEarlyError and calls socket.destroy().
  // Because no Error argument is passed, it cleanly emits 'close' without an unhandled 'error' event.
  await once(socket, 'close');

  assert.equal(socket.destroyCalled, true);
  assert.equal(socket.destroyError, undefined);
  assert.equal(socket.destroyed, true);
});

test('sniffer: arrival of data cancels idle timeout', async () => {
  const socket = createMockSocket();
  let dataReceived = false;

  sniff(socket, {
    onSocks5: () => {
      dataReceived = true;
    },
    onHttp: () => {},
    timeoutMs: 100,
  });

  socket.write(Buffer.from([0x05, 0x01, 0x00]));

  await new Promise((r) => setTimeout(r, 150));

  assert.equal(dataReceived, true);
  assert.equal(socket.destroyCalled, false);
});

test('sniffer: early socket destroy cleans up sniffer listeners without error', async () => {
  const socket = createMockSocket();

  sniff(socket, {
    onSocks5: () => {},
    onHttp: () => {},
    timeoutMs: 1000,
  });

  const closed = once(socket, 'close');
  socket.destroy();
  await closed;

  assert.equal(socket.listenerCount('data'), 0);
});
