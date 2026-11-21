const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { handleConnection } = require('../../native-host/protocols/socks5');
const parser = require('../../native-host/protocols/socks5/parser');

function createMockSocket() {
  const written = [];
  let destroyed = false;
  let ended = false;
  const socket = new EventEmitter();

  socket.write = function (chunk) {
    if (chunk) {
      written.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return true;
  };

  socket.end = function (chunk) {
    if (chunk) {
      socket.write(chunk);
    }
    ended = true;
    socket.emit('end');
    socket.emit('close');
  };

  socket.destroy = function (err) {
    destroyed = true;
    socket.emit('close');
  };

  socket.getWritten = function () {
    return Buffer.concat(written);
  };

  socket.getWrittenChunks = function () {
    return written;
  };

  Object.defineProperty(socket, 'destroyed', { get: () => destroyed });
  Object.defineProperty(socket, 'ended', { get: () => ended });

  return socket;
}

function createMockOptions(overrides = {}) {
  return {
    relayToExtension: () => {},
    getCertificateForHost: () => ({ keyPem: 'key', certPem: 'cert' }),
    handleDecryptedHttpStream: () => {},
    upgrades: new EventEmitter(),
    ...overrides,
  };
}

test('socks5-handshake: NO_AUTH accepted when client offers method 0x00', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // Handshake greeting with NO_AUTH
  const greeting = Buffer.from([0x05, 0x01, 0x00]);
  handleConnection(socket, greeting, options);

  const written = socket.getWritten();
  assert.equal(written.length, 2);
  assert.deepEqual(written, Buffer.from([0x05, 0x00]));
  assert.equal(socket.ended, false);
  assert.equal(socket.destroyed, false);
});

test('socks5-handshake: NO_ACCEPTABLE rejected with 0xFF when 0x00 is not offered', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // Client offers only method 0x02 (Username/Password)
  const greeting = Buffer.from([0x05, 0x01, 0x02]);
  handleConnection(socket, greeting, options);

  const written = socket.getWritten();
  assert.equal(written.length, 2);
  assert.deepEqual(written, Buffer.from([0x05, 0xff]));
  assert.equal(socket.ended, true);
});

test('socks5-handshake: invalid version in greeting causes immediate destruction', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // SOCKS4 greeting
  const greeting = Buffer.from([0x04, 0x01, 0x00]);
  handleConnection(socket, greeting, options);

  assert.equal(socket.destroyed, true);
  assert.equal(socket.getWritten().length, 0);
});

test('socks5-handshake: fragmented greeting is buffered until complete', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // Start with no initial chunk
  handleConnection(socket, null, options);
  assert.equal(socket.getWritten().length, 0);

  // Send VER=0x05
  socket.emit('data', Buffer.from([0x05]));
  assert.equal(socket.getWritten().length, 0);
  assert.equal(socket.ended, false);

  // Send NMETHODS=2
  socket.emit('data', Buffer.from([0x02]));
  assert.equal(socket.getWritten().length, 0);

  // Send first method 0x02 (USER/PASS)
  socket.emit('data', Buffer.from([0x02]));
  assert.equal(socket.getWritten().length, 0);

  // Send second method 0x00 (NO_AUTH) - now greeting is complete
  socket.emit('data', Buffer.from([0x00]));
  const written = socket.getWritten();
  assert.equal(written.length, 2);
  assert.deepEqual(written, Buffer.from([0x05, 0x00]));
  assert.equal(socket.ended, false);
});

test('socks5-handshake: fragmented request is buffered until full destination is received', () => {
  let tunnelStarted = false;
  const socket = createMockSocket();
  const options = createMockOptions({
    handleDecryptedHttpStream: () => {
      tunnelStarted = true;
    },
  });

  // Handshake greeting in initial chunk
  handleConnection(socket, Buffer.from([0x05, 0x01, 0x00]), options);
  assert.deepEqual(socket.getWritten(), Buffer.from([0x05, 0x00]));

  // Request: CONNECT to 127.0.0.1:443 (VER=5, CMD=1, RSV=0, ATYP=1, 127, 0, 0, 1, 0x01, 0xbb)
  const reqBytes = [0x05, 0x01, 0x00, 0x01, 127, 0, 0, 1, 0x01, 0xbb];

  // Feed bytes one by one except the last byte
  for (let i = 0; i < reqBytes.length - 1; i++) {
    socket.emit('data', Buffer.from([reqBytes[i]]));
    // Should still only have greeting reply
    assert.equal(socket.getWritten().length, 2);
  }

  // Feed the final byte
  socket.emit('data', Buffer.from([reqBytes[reqBytes.length - 1]]));

  // Now should have greeting reply (2 bytes) + request success reply (10 bytes)
  const written = socket.getWritten();
  assert.equal(written.length, 12);
  const reqReply = written.subarray(2);
  assert.equal(reqReply[0], 0x05); // VER
  assert.equal(reqReply[1], 0x00); // REP_SUCCESS
  assert.equal(reqReply[3], 0x01); // ATYP_IPV4
  assert.equal(socket.ended, false);
});

test('socks5-handshake: unsupported command returns REP 0x07 and closes socket', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // Send greeting
  handleConnection(socket, Buffer.from([0x05, 0x01, 0x00]), options);
  assert.deepEqual(socket.getWritten(), Buffer.from([0x05, 0x00]));

  // Send BIND request (CMD 0x02)
  const bindReq = Buffer.from([0x05, 0x02, 0x00, 0x01, 10, 0, 0, 1, 0x00, 0x50]);
  socket.emit('data', bindReq);

  const written = socket.getWritten();
  assert.equal(written.length, 12);
  const rep = written.subarray(2);
  assert.equal(rep[0], 0x05);
  assert.equal(rep[1], parser.REP_COMMAND_NOT_SUPPORTED); // 0x07
  assert.equal(socket.ended, true);
});

test('socks5-handshake: unsupported address type returns REP 0x08 and closes socket', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  handleConnection(socket, Buffer.from([0x05, 0x01, 0x00]), options);

  // Send request with ATYP 0x09
  const badAtypReq = Buffer.from([0x05, 0x01, 0x00, 0x09, 1, 2, 3, 4]);
  socket.emit('data', badAtypReq);

  const written = socket.getWritten();
  assert.equal(written.length, 12);
  const rep = written.subarray(2);
  assert.equal(rep[0], 0x05);
  assert.equal(rep[1], parser.REP_ADDRESS_TYPE_NOT_SUPPORTED); // 0x08
  assert.equal(socket.ended, true);
});

test('socks5-handshake: invalid version in request destroys socket', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  handleConnection(socket, Buffer.from([0x05, 0x01, 0x00]), options);

  // Send request with VER 0x04
  const badVerReq = Buffer.from([0x04, 0x01, 0x00, 0x01, 127, 0, 0, 1, 0x00, 0x50]);
  socket.emit('data', badVerReq);

  assert.equal(socket.destroyed, true);
});

test('socks5-handshake: buffer exceeding 2048 bytes prior to tunnel destroys socket', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  handleConnection(socket, null, options);

  // Send 2049 bytes of incomplete/junk greeting
  const oversizedChunk = Buffer.alloc(2049, 0x05);
  socket.emit('data', oversizedChunk);

  assert.equal(socket.destroyed, true);
  assert.equal(socket.listenerCount('data'), 0);
});

test('socks5-handshake: request buffer exceeding 2048 bytes destroys socket', () => {
  const socket = createMockSocket();
  const options = createMockOptions();

  // Complete greeting
  handleConnection(socket, Buffer.from([0x05, 0x01, 0x00]), options);
  assert.equal(socket.destroyed, false);

  // Send 2049 bytes of incomplete request
  const oversizedChunk = Buffer.alloc(2049, 0x01);
  socket.emit('data', oversizedChunk);

  assert.equal(socket.destroyed, true);
  assert.equal(socket.listenerCount('data'), 0);
});
