const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SOCKS_VERSION,
  AUTH_METHOD_NO_AUTH,
  AUTH_METHOD_NO_ACCEPTABLE,
  CMD_CONNECT,
  CMD_BIND,
  CMD_UDP_ASSOCIATE,
  ATYP_IPV4,
  ATYP_DOMAIN,
  ATYP_IPV6,
  REP_SUCCESS,
  REP_GENERAL_FAILURE,
  REP_COMMAND_NOT_SUPPORTED,
  REP_ADDRESS_TYPE_NOT_SUPPORTED,
  parseGreeting,
  selectAuthMethod,
  buildGreetingReply,
  parseRequest,
  buildReply,
} = require('../../native-host/protocols/socks5/parser');

test('socks5-parser: parseGreeting handles incomplete buffers', () => {
  assert.deepEqual(parseGreeting(Buffer.alloc(0)), { complete: false });
  assert.deepEqual(parseGreeting(Buffer.from([0x05])), { complete: false });
  // NMETHODS is 2, but only 1 method provided
  assert.deepEqual(parseGreeting(Buffer.from([0x05, 0x02, 0x00])), { complete: false });
});

test('socks5-parser: parseGreeting rejects invalid SOCKS version', () => {
  const socks4Greeting = Buffer.from([0x04, 0x01, 0x00]);
  const res = parseGreeting(socks4Greeting);
  assert.equal(res.complete, false);
  assert.equal(res.error, 'INVALID_VERSION');
  assert.equal(res.version, 4);
});

test('socks5-parser: parseGreeting successfully parses single and multi-method greetings', () => {
  // Single method (0x00 NO_AUTH)
  const single = parseGreeting(Buffer.from([0x05, 0x01, 0x00]));
  assert.equal(single.complete, true);
  assert.equal(single.version, 0x05);
  assert.deepEqual(single.methods, [0x00]);
  assert.equal(single.consumed, 3);

  // Multi-method ([0x00 NO_AUTH, 0x02 USER_PASS, 0x03 GSSAPI])
  const multi = parseGreeting(Buffer.from([0x05, 0x03, 0x00, 0x02, 0x03]));
  assert.equal(multi.complete, true);
  assert.equal(multi.version, 0x05);
  assert.deepEqual(multi.methods, [0x00, 0x02, 0x03]);
  assert.equal(multi.consumed, 5);

  // Extra trailing data after greeting
  const trailing = parseGreeting(Buffer.from([0x05, 0x01, 0x00, 0x05, 0x01, 0x00]));
  assert.equal(trailing.complete, true);
  assert.equal(trailing.consumed, 3);
});

test('socks5-parser: selectAuthMethod picks NO_AUTH when available or returns NO_ACCEPTABLE', () => {
  assert.equal(selectAuthMethod([0x00]), AUTH_METHOD_NO_AUTH);
  assert.equal(selectAuthMethod([0x02, 0x00]), AUTH_METHOD_NO_AUTH);
  assert.equal(selectAuthMethod([0x01, 0x02, 0x03]), AUTH_METHOD_NO_ACCEPTABLE);
  assert.equal(selectAuthMethod([]), AUTH_METHOD_NO_ACCEPTABLE);
  assert.equal(selectAuthMethod(null), AUTH_METHOD_NO_ACCEPTABLE);
});

test('socks5-parser: buildGreetingReply constructs valid RFC 1928 greeting replies', () => {
  assert.deepEqual(buildGreetingReply(AUTH_METHOD_NO_AUTH), Buffer.from([0x05, 0x00]));
  assert.deepEqual(buildGreetingReply(AUTH_METHOD_NO_ACCEPTABLE), Buffer.from([0x05, 0xff]));
});

test('socks5-parser: parseRequest handles incomplete buffers', () => {
  assert.deepEqual(parseRequest(Buffer.alloc(0)), { complete: false });
  assert.deepEqual(parseRequest(Buffer.from([0x05, 0x01, 0x00])), { complete: false });

  // IPv4 incomplete: requires 10 bytes (VER, CMD, RSV, ATYP, 4-byte IP, 2-byte port)
  const partialIpv4 = Buffer.from([0x05, 0x01, 0x00, ATYP_IPV4, 127, 0, 0]);
  assert.deepEqual(parseRequest(partialIpv4), { complete: false });

  // Domain incomplete: requires domain length + domain bytes + 2-byte port
  const partialDomainHeader = Buffer.from([0x05, 0x01, 0x00, ATYP_DOMAIN]);
  assert.deepEqual(parseRequest(partialDomainHeader), { complete: false });
  const partialDomainBytes = Buffer.from([0x05, 0x01, 0x00, ATYP_DOMAIN, 11, ...Buffer.from('example.com')]); // missing port
  assert.deepEqual(parseRequest(partialDomainBytes), { complete: false });

  // IPv6 incomplete: requires 22 bytes (VER, CMD, RSV, ATYP, 16-byte IP, 2-byte port)
  const partialIpv6 = Buffer.from([0x05, 0x01, 0x00, ATYP_IPV6, 0, 0, 0, 0]);
  assert.deepEqual(parseRequest(partialIpv6), { complete: false });
});

test('socks5-parser: parseRequest rejects invalid SOCKS version', () => {
  const req = Buffer.from([0x04, 0x01, 0x00, ATYP_IPV4, 127, 0, 0, 1, 0x1f, 0x90]);
  const res = parseRequest(req);
  assert.equal(res.complete, false);
  assert.equal(res.error, 'INVALID_VERSION');
  assert.equal(res.version, 4);
});

test('socks5-parser: parseRequest parses IPv4 destinations correctly', () => {
  // 127.0.0.1:8080 (0x1f90)
  const buf = Buffer.from([0x05, CMD_CONNECT, 0x00, ATYP_IPV4, 127, 0, 0, 1, 0x1f, 0x90]);
  const req = parseRequest(buf);
  assert.equal(req.complete, true);
  assert.equal(req.cmd, CMD_CONNECT);
  assert.equal(req.atyp, ATYP_IPV4);
  assert.equal(req.host, '127.0.0.1');
  assert.equal(req.port, 8080);
  assert.equal(req.authority, '127.0.0.1:8080');
  assert.equal(req.consumed, 10);
});

test('socks5-parser: parseRequest parses Domain destinations correctly', () => {
  // example.test:443 (0x01bb)
  const domain = Buffer.from('example.test');
  const buf = Buffer.concat([
    Buffer.from([0x05, CMD_CONNECT, 0x00, ATYP_DOMAIN, domain.length]),
    domain,
    Buffer.from([0x01, 0xbb]),
  ]);
  const req = parseRequest(buf);
  assert.equal(req.complete, true);
  assert.equal(req.cmd, CMD_CONNECT);
  assert.equal(req.atyp, ATYP_DOMAIN);
  assert.equal(req.host, 'example.test');
  assert.equal(req.port, 443);
  assert.equal(req.authority, 'example.test:443');
  assert.equal(req.consumed, 5 + domain.length + 2);
});

test('socks5-parser: parseRequest parses IPv6 destinations correctly', () => {
  // ::1:8443 (port 8443 = 0x20fb)
  const ipv6Bytes = Buffer.alloc(16, 0);
  ipv6Bytes[15] = 1; // ::1
  const buf = Buffer.concat([
    Buffer.from([0x05, CMD_CONNECT, 0x00, ATYP_IPV6]),
    ipv6Bytes,
    Buffer.from([0x20, 0xfb]),
  ]);
  const req = parseRequest(buf);
  assert.equal(req.complete, true);
  assert.equal(req.cmd, CMD_CONNECT);
  assert.equal(req.atyp, ATYP_IPV6);
  assert.equal(req.host, '0:0:0:0:0:0:0:1');
  assert.equal(req.port, 8443);
  assert.equal(req.authority, '[0:0:0:0:0:0:0:1]:8443');
  assert.equal(req.consumed, 22);
});

test('socks5-parser: parseRequest flags unsupported commands (BIND, UDP_ASSOCIATE)', () => {
  // BIND
  const bindBuf = Buffer.from([0x05, CMD_BIND, 0x00, ATYP_IPV4, 10, 0, 0, 1, 0x00, 0x50]);
  const bindRes = parseRequest(bindBuf);
  assert.equal(bindRes.complete, true);
  assert.equal(bindRes.error, 'UNSUPPORTED_CMD');
  assert.equal(bindRes.cmd, CMD_BIND);

  // UDP ASSOCIATE
  const udpBuf = Buffer.from([0x05, CMD_UDP_ASSOCIATE, 0x00, ATYP_IPV4, 10, 0, 0, 1, 0x00, 0x50]);
  const udpRes = parseRequest(udpBuf);
  assert.equal(udpRes.complete, true);
  assert.equal(udpRes.error, 'UNSUPPORTED_CMD');
  assert.equal(udpRes.cmd, CMD_UDP_ASSOCIATE);
});

test('socks5-parser: parseRequest flags unsupported address type', () => {
  const badAtypBuf = Buffer.from([0x05, CMD_CONNECT, 0x00, 0x09, 1, 2, 3, 4]);
  const res = parseRequest(badAtypBuf);
  assert.equal(res.complete, true);
  assert.equal(res.error, 'UNSUPPORTED_ATYP');
  assert.equal(res.atyp, 0x09);
});

test('socks5-parser: buildReply builds RFC 1928 compliant replies', () => {
  // Default success reply
  const successReply = buildReply();
  assert.equal(successReply.length, 10);
  assert.equal(successReply[0], SOCKS_VERSION);
  assert.equal(successReply[1], REP_SUCCESS);
  assert.equal(successReply[2], 0x00); // RSV
  assert.equal(successReply[3], ATYP_IPV4);
  assert.deepEqual(successReply.subarray(4, 8), Buffer.from([0, 0, 0, 0])); // 0.0.0.0
  assert.equal(successReply.readUInt16BE(8), 0);

  // Error reply: COMMAND NOT SUPPORTED
  const cmdNotSupp = buildReply(REP_COMMAND_NOT_SUPPORTED);
  assert.equal(cmdNotSupp[1], REP_COMMAND_NOT_SUPPORTED);

  // Error reply: ADDRESS TYPE NOT SUPPORTED
  const atypNotSupp = buildReply(REP_ADDRESS_TYPE_NOT_SUPPORTED);
  assert.equal(atypNotSupp[1], REP_ADDRESS_TYPE_NOT_SUPPORTED);

  // Bound port serialization
  const boundReply = buildReply(REP_SUCCESS, 8765);
  assert.equal(boundReply.readUInt16BE(8), 8765);
});
