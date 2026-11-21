// protocols/socks5/index.js — SOCKS5 connection lifecycle, handshake, and stream relay.

const tls = require("tls");
const parser = require("./parser");
const { logFailedRequest } = require("../../failure-logger");
const { isCorsPreflight, buildCorsPreflightHeaders } = require("../../core/cors");

const MAX_HEADER_BYTES = 64 * 1024;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const MAX_HANDSHAKE_BYTES = 2048;

/**
 * Handles incoming SOCKS5 connection.
 *
 * @param {import('net').Socket} socket
 * @param {Buffer} initialChunk
 * @param {object} options
 * @param {Function} options.relayToExtension
 * @param {Function} options.getCertificateForHost
 * @param {Function} options.handleDecryptedHttpStream
 * @param {Map} [options.wsClientTargets]
 * @param {import('events').EventEmitter} [options.upgrades]
 */
function handleConnection(socket, initialChunk, options) {
  let buffer = initialChunk ? Buffer.from(initialChunk) : Buffer.alloc(0);
  let state = "GREETING"; // GREETING -> REQUEST -> TUNNEL
  let target = null;

  function cleanup() {
    socket.removeListener("data", onData);
    socket.removeListener("error", onError);
  }

  function onError(err) {
    cleanup();
  }
  socket.on("error", onError);

  function onData(chunk) {
    buffer = Buffer.concat([buffer, chunk]);

    if (buffer.length > MAX_HANDSHAKE_BYTES) {
      cleanup();
      socket.destroy();
      return;
    }

    if (state === "GREETING") {
      const greeting = parser.parseGreeting(buffer);
      if (greeting.error) {
        cleanup();
        socket.destroy();
        return;
      }
      if (!greeting.complete) {
        return;
      }

      buffer = buffer.subarray(greeting.consumed);
      const selected = parser.selectAuthMethod(greeting.methods);
      socket.write(parser.buildGreetingReply(selected));

      if (selected === parser.AUTH_METHOD_NO_ACCEPTABLE) {
        cleanup();
        socket.end();
        return;
      }

      state = "REQUEST";
    }

    if (state === "REQUEST") {
      const req = parser.parseRequest(buffer);
      if (req.error === "INVALID_VERSION") {
        cleanup();
        socket.destroy();
        return;
      }
      if (req.error === "UNSUPPORTED_CMD") {
        socket.write(parser.buildReply(parser.REP_COMMAND_NOT_SUPPORTED));
        cleanup();
        socket.end();
        return;
      }
      if (req.error === "UNSUPPORTED_ATYP") {
        socket.write(parser.buildReply(parser.REP_ADDRESS_TYPE_NOT_SUPPORTED));
        cleanup();
        socket.end();
        return;
      }
      if (!req.complete) {
        return;
      }

      buffer = buffer.subarray(req.consumed);
      target = { host: req.host, port: req.port, authority: req.authority };

      socket.write(parser.buildReply(parser.REP_SUCCESS));
      state = "TUNNEL";
      cleanup();

      handleTunnel(socket, buffer, target, options);
    }
  }

  socket.on("data", onData);

  if (buffer.length > 0) {
    onData(Buffer.alloc(0));
  }
}

/**
 * Handles post-handshake tunnel traffic.
 */
function handleTunnel(socket, initialBuffer, target, options) {
  const {
    relayToExtension,
    getCertificateForHost,
    handleDecryptedHttpStream,
    upgrades,
  } = options;

  function startTls(firstChunk) {
    if (firstChunk && firstChunk.length > 0) {
      socket.unshift(firstChunk);
    }
    let cert;
    try {
      cert = getCertificateForHost(target.host);
    } catch (err) {
      console.error("[protocols/socks5] cert generation failed:", err.message);
      socket.destroy();
      return;
    }

    let tlsSocket;
    try {
      tlsSocket = new tls.TLSSocket(socket, {
        isServer: true,
        key: cert.keyPem,
        cert: cert.certPem,
      });
    } catch (err) {
      socket.destroy();
      return;
    }

    const tlsState = { phase: "handshake" };
    tlsSocket.on("secure", () => {
      tlsState.phase = "idle";
    });
    tlsSocket.on("error", (err) => {
      logFailedRequest({
        source: "socks5-tls-socket",
        url: `https://${target.authority}`,
        reason: err.message,
        phase: tlsState.phase,
      });
    });

    handleDecryptedHttpStream(
      tlsSocket,
      target.authority,
      socket,
      relayToExtension,
      tlsState,
      upgrades
    );
  }

  if (target.port === 443) {
    startTls(initialBuffer);
  } else if (initialBuffer && initialBuffer.length > 0) {
    if (initialBuffer[0] === 0x16) {
      startTls(initialBuffer);
    } else {
      handlePlainStream(socket, initialBuffer, target, options);
    }
  } else {
    socket.once("data", (chunk) => {
      if (chunk && chunk.length > 0 && chunk[0] === 0x16) {
        startTls(chunk);
      } else {
        handlePlainStream(socket, chunk, target, options);
      }
    });
  }
}

function parsePlainHttpRequest(buffer) {
  const headerEnd = buffer.indexOf("\r\n\r\n");
  if (headerEnd === -1) {
    if (buffer.length > MAX_HEADER_BYTES) throw new Error("Request headers too large");
    return null;
  }
  if (headerEnd > MAX_HEADER_BYTES) throw new Error("Request headers too large");

  const lines = buffer.subarray(0, headerEnd).toString("latin1").split("\r\n");
  const match = /^([!#$%&'*+.^_`|~0-9a-z-]+) ([^\x00-\x20\x7f]+) HTTP\/1\.[01]$/i.exec(lines.shift());
  if (!match) throw new Error("Malformed HTTP request line");

  const headers = Object.create(null);
  for (const line of lines) {
    const field = /^([!#$%&'*+.^_`|~0-9a-z-]+):([\t\x20-\x7e\x80-\xff]*)$/i.exec(line);
    if (!field) throw new Error("Malformed HTTP header");
    const name = field[1].toLowerCase();
    const value = field[2].trim();
    if (headers[name] !== undefined && ["content-length", "transfer-encoding", "host"].includes(name)) {
      throw new Error("Duplicate framing/authority header");
    }
    headers[name] = headers[name] === undefined ? value : `${headers[name]}, ${value}`;
  }

  const lengthText = headers["content-length"];
  if (lengthText !== undefined && !/^\d+$/.test(lengthText)) throw new Error("Invalid Content-Length");
  const length = Number(lengthText || 0);
  const bodyStart = headerEnd + 4;
  if (!Number.isSafeInteger(length) || length > MAX_BODY_BYTES) throw new Error("Request body exceeds limit");

  if (buffer.length < bodyStart + length) {
    return { waiting: true, expectContinue: (headers.expect || "").toLowerCase() === "100-continue" };
  }

  return {
    method: match[1],
    path: match[2],
    headers,
    bodyBuffer: buffer.subarray(bodyStart, bodyStart + length),
    consumed: bodyStart + length,
  };
}

function handlePlainStream(socket, initialChunk, target, options) {
  const { relayToExtension, upgrades } = options;
  let buffer = initialChunk ? Buffer.from(initialChunk) : Buffer.alloc(0);
  let handled = false;
  let continued = false;
  const clientOrigin = `${socket.remoteAddress}:${socket.remotePort}`;

  function fail(err) {
    handled = true;
    buffer = Buffer.alloc(0);
    socket.removeListener("data", onData);
    logFailedRequest({
      source: "socks5-plain-request",
      url: `http://${target.authority}`,
      reason: err.message,
      phase: "request",
    });
    if (!socket.destroyed) {
      const body = `Proxy error: ${err.message}\n`;
      socket.end(
        `HTTP/1.1 400 Bad Request\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
      );
    }
  }

  function onData(chunk) {
    if (handled) return;
    try {
      if (buffer.length + chunk.length > MAX_BODY_BYTES + MAX_HEADER_BYTES) {
        throw new Error("Request wire size exceeds limit");
      }
      buffer = Buffer.concat([buffer, chunk]);
      const request = parsePlainHttpRequest(buffer);
      if (!request) return;
      if (request.waiting) {
        if (request.expectContinue && !continued) {
          continued = true;
          socket.write("HTTP/1.1 100 Continue\r\n\r\n");
        }
        return;
      }

      const { method, path, headers, bodyBuffer, consumed } = request;
      const parsedUrl = new URL(path === "*" ? "/" : path, `http://${target.authority}`);
      const url = parsedUrl.href;
      handled = true;
      socket.removeListener("data", onData);

      const head = Buffer.from(buffer.subarray(consumed));
      buffer = Buffer.alloc(0);

      if (String(headers.upgrade || "").toLowerCase() === "websocket") {
        if (!upgrades || !upgrades.listenerCount("upgrade")) {
          throw new Error("WebSocket relay unavailable");
        }
        upgrades.emit(
          "upgrade",
          {
            method,
            url: parsedUrl.pathname + parsedUrl.search,
            headers,
            socket,
            tunnelAuthority: target.authority,
          },
          socket,
          head
        );
        return;
      }

      const context = { method, url, origin: clientOrigin, requestHeaders: headers };
      if (isCorsPreflight(url, method, headers)) {
        const fields = { ...buildCorsPreflightHeaders(headers), connection: "close" };
        socket.end(
          `HTTP/1.1 204 No Content\r\n${Object.entries(fields)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\r\n")}\r\n\r\n`
        );
        return;
      }

      let started = false;
      let ended = false;

      Promise.resolve(
        relayToExtension({
          url,
          method,
          headers,
          bodyBuffer,
          onResponseStart(start) {
            started = true;
            writePlainStreamStart(socket, start, context);
          },
          onResponseChunk(chunk) {
            if (!socket.destroyed && chunk.length > 0) {
              socket.write(chunk);
            }
          },
          onResponseEnd() {
            if (!socket.destroyed && !ended) {
              ended = true;
              socket.end();
            }
          },
        })
      )
        .then((result) => {
          if (!started && (!result || !result.streamed)) {
            writePlainResult(socket, result, context);
          }
        })
        .catch((err) => {
          logFailedRequest({
            source: "proxy-server",
            method,
            url,
            reason: err.message,
            phase: "request",
          });
          if (started) {
            if (!ended && !socket.destroyed) {
              ended = true;
              socket.end();
            }
          } else if (!socket.destroyed) {
            const body = `Extension fetch failed: ${err.message}\n`;
            socket.end(
              `HTTP/1.1 502 Bad Gateway\r\nContent-Length: ${Buffer.byteLength(
                body
              )}\r\nConnection: close\r\n\r\n${body}`
            );
          }
        });
    } catch (err) {
      fail(err);
    }
  }

  socket.on("data", onData);
  if (buffer.length > 0) {
    onData(Buffer.alloc(0));
  }
}

function writePlainStreamStart(socket, start, context) {
  const status = start.status || 200;
  const statusText = start.statusText || "OK";
  const headers = { ...(start.headers || {}) };
  delete headers["transfer-encoding"];
  delete headers["connection"];
  delete headers["content-length"];
  delete headers["content-encoding"];
  headers["connection"] = "close";

  const statusLine = `HTTP/1.1 ${status} ${statusText}`.trimEnd();
  const headerLines = Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\r\n");
  socket.write(`${statusLine}\r\n${headerLines}\r\n\r\n`);
}

function writePlainResult(socket, result, context) {
  if (!result || result.error) {
    const errorMsg = result ? result.error : "Unknown error";
    const body = `Extension fetch failed: ${errorMsg}\n`;
    socket.end(
      `HTTP/1.1 502 Bad Gateway\r\nContent-Length: ${Buffer.byteLength(
        body
      )}\r\nConnection: close\r\n\r\n${body}`
    );
    return;
  }

  const responseBody = result.body
    ? Buffer.from(result.body, "base64")
    : Buffer.alloc(0);
  const headers = { ...(result.headers || {}) };
  delete headers["content-encoding"];
  delete headers["transfer-encoding"];
  headers["content-length"] = String(responseBody.length);
  headers["connection"] = "close";

  const statusLine = `HTTP/1.1 ${result.status || 200} ${
    result.statusText || ""
  }`.trimEnd();
  const headerLines = Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\r\n");

  socket.write(`${statusLine}\r\n${headerLines}\r\n\r\n`);
  socket.end(responseBody);
}

module.exports = {
  handleConnection,
  parser,
};
