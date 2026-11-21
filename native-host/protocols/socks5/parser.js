// protocols/socks5/parser.js — Pure RFC 1928 binary frame parsing.

const SOCKS_VERSION = 0x05;

const AUTH_METHOD_NO_AUTH = 0x00;
const AUTH_METHOD_NO_ACCEPTABLE = 0xff;

const CMD_CONNECT = 0x01;
const CMD_BIND = 0x02;
const CMD_UDP_ASSOCIATE = 0x03;

const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;

const REP_SUCCESS = 0x00;
const REP_GENERAL_FAILURE = 0x01;
const REP_COMMAND_NOT_SUPPORTED = 0x07;
const REP_ADDRESS_TYPE_NOT_SUPPORTED = 0x08;

/**
 * Parses client SOCKS5 greeting.
 * Frame: VER (1 byte = 0x05) | NMETHODS (1 byte) | METHODS (1-255 bytes)
 *
 * @param {Buffer} buffer
 * @returns {{ complete: boolean, error?: string, version?: number, methods?: number[], consumed?: number }}
 */
function parseGreeting(buffer) {
  if (!buffer || buffer.length < 2) {
    return { complete: false };
  }

  const version = buffer[0];
  if (version !== SOCKS_VERSION) {
    return { complete: false, error: "INVALID_VERSION", version };
  }

  const nmethods = buffer[1];
  if (buffer.length < 2 + nmethods) {
    return { complete: false };
  }

  const methods = Array.from(buffer.subarray(2, 2 + nmethods));
  return {
    complete: true,
    version,
    methods,
    consumed: 2 + nmethods,
  };
}

/**
 * Selects an authentication method from client methods list.
 * Currently only NO_AUTH (0x00) is supported.
 *
 * @param {number[]} methods
 * @returns {number} 0x00 if supported, 0xFF otherwise
 */
function selectAuthMethod(methods) {
  if (Array.isArray(methods) && methods.includes(AUTH_METHOD_NO_AUTH)) {
    return AUTH_METHOD_NO_AUTH;
  }
  return AUTH_METHOD_NO_ACCEPTABLE;
}

/**
 * Builds greeting response frame.
 * Frame: VER (0x05) | METHOD
 *
 * @param {number} method
 * @returns {Buffer}
 */
function buildGreetingReply(method) {
  return Buffer.from([SOCKS_VERSION, method]);
}

/**
 * Parses SOCKS5 request frame.
 * Frame: VER (0x05) | CMD | RSV (0x00) | ATYP | DST.ADDR | DST.PORT (2 bytes BE)
 *
 * @param {Buffer} buffer
 * @returns {{
 *   complete: boolean,
 *   error?: string,
 *   cmd?: number,
 *   atyp?: number,
 *   host?: string,
 *   port?: number,
 *   authority?: string,
 *   consumed?: number
 * }}
 */
function parseRequest(buffer) {
  if (!buffer || buffer.length < 4) {
    return { complete: false };
  }

  const version = buffer[0];
  if (version !== SOCKS_VERSION) {
    return { complete: false, error: "INVALID_VERSION", version };
  }

  const cmd = buffer[1];
  const atyp = buffer[3];

  let host = "";
  let port = 0;
  let consumed = 0;

  if (atyp === ATYP_IPV4) {
    if (buffer.length < 10) {
      return { complete: false };
    }
    host = `${buffer[4]}.${buffer[5]}.${buffer[6]}.${buffer[7]}`;
    port = buffer.readUInt16BE(8);
    consumed = 10;
  } else if (atyp === ATYP_DOMAIN) {
    if (buffer.length < 5) {
      return { complete: false };
    }
    const domainLen = buffer[4];
    if (buffer.length < 7 + domainLen) {
      return { complete: false };
    }
    host = buffer.toString("utf8", 5, 5 + domainLen);
    port = buffer.readUInt16BE(5 + domainLen);
    consumed = 7 + domainLen;
  } else if (atyp === ATYP_IPV6) {
    if (buffer.length < 22) {
      return { complete: false };
    }
    const groups = [];
    for (let i = 0; i < 8; i++) {
      groups.push(buffer.readUInt16BE(4 + i * 2).toString(16));
    }
    host = groups.join(":");
    port = buffer.readUInt16BE(20);
    consumed = 22;
  } else {
    return {
      complete: true,
      error: "UNSUPPORTED_ATYP",
      atyp,
      consumed: buffer.length,
    };
  }

  if (cmd !== CMD_CONNECT) {
    return {
      complete: true,
      error: "UNSUPPORTED_CMD",
      cmd,
      atyp,
      host,
      port,
      consumed,
    };
  }

  const authority = atyp === ATYP_IPV6 ? `[${host}]:${port}` : `${host}:${port}`;

  return {
    complete: true,
    cmd,
    atyp,
    host,
    port,
    authority,
    consumed,
  };
}

/**
 * Builds SOCKS5 reply frame with BND.ADDR and BND.PORT.
 * Frame: VER (0x05) | REP | RSV (0x00) | ATYP (0x01) | BND.ADDR (4 bytes) | BND.PORT (2 bytes)
 *
 * @param {number} [rep=REP_SUCCESS]
 * @param {number} [bndPort=0]
 * @returns {Buffer}
 */
function buildReply(rep = REP_SUCCESS, bndPort = 0) {
  return Buffer.from([
    SOCKS_VERSION,
    rep,
    0x00,
    ATYP_IPV4,
    0, 0, 0, 0,
    (bndPort >> 8) & 0xff,
    bndPort & 0xff,
  ]);
}

module.exports = {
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
};
