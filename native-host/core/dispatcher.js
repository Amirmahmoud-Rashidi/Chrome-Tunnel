// core/dispatcher.js — the single entry point clients connect to.
//
// This module owns the listening socket and the port-retry/backoff
// housekeeping, and multiplexes incoming connections:
//   1. Accept incoming TCP connection on the outer net.Server.
//   2. Sniff initial bytes via core/sniffer:
//      - SOCKS5 (0x05): routed to protocols/socks5/
//      - HTTP / HTTPS CONNECT / WebSockets: unshifted and emitted to internal http.Server
//   3. Hand it to the matching protocol module in protocols/<name>/.
//
// Adding support for a new request type later means adding a new
// protocols/<name>/ folder and registering it below — this file and
// everything in extension/ stay untouched.

const net = require("net");
const http = require("http");
const { EventEmitter } = require("events");
const { createRelay } = require("./relay");
const { sniff } = require("./sniffer");
const httpProtocol = require("../protocols/http");
const httpsProtocol = require("../protocols/https");
const wsProtocol = require("../protocols/ws");
const socks5Protocol = require("../protocols/socks5");

/**
 * @param {object} opts
 * @param {number} opts.port - local port to listen on
 * @param {(job: object) => void} opts.sendToExtension - called with
 *        {id, url, method, headers, body} to forward to the extension.
 * @returns {{ server: net.Server, handleExtensionResponse: (msg: object) => void }}
 */
function createDispatcher({ port, sendToExtension }) {
  const {
    relayToExtension,
    relayWsOpen,
    relayWsMessage,
    relayWsControl,
    onWsInbound,
    handleExtensionResponse,
  } = createRelay({ sendToExtension });

  // WebSocket client sockets, keyed by the relay id. protocols/ws
  // registers itself in this map after a successful 101, so inbound
  // extension→client frames (and closes) can be routed to the right
  // socket. protocols/ws reads/writes it via the helpers it exports.
  const wsClientTargets = new Map();
  const upgrades = new EventEmitter();

  // Internal http.Server for handling standard HTTP, HTTPS CONNECT,
  // and WebSocket upgrade events without owning the TCP port directly.
  const httpServer = http.createServer();

  httpProtocol.attach(httpServer, { relayToExtension });
  httpsProtocol.attach(httpServer, {
    relayToExtension,
    relayWsOpen,
    relayWsMessage,
    relayWsControl,
    wsTargets: wsClientTargets,
  });
  wsProtocol.attach(httpServer, {
    relayWsOpen,
    relayWsMessage,
    relayWsControl,
    wsTargets: wsClientTargets,
  });

  const getCertificateForHost =
    httpsProtocol.getCertificateForHost ||
    require("../protocols/https/tls-mitm").getCertificateForHost;
  const handleDecryptedHttpStream = httpsProtocol.handleDecryptedHttpStream;

  // Outer TCP server multiplexes connections between SOCKS5 and HTTP protocols.
  const server = net.createServer((socket) => {
    sniff(socket, {
      onSocks5: (sock, chunk) => {
        socks5Protocol.handleConnection(sock, chunk, {
          relayToExtension,
          getCertificateForHost,
          handleDecryptedHttpStream,
          wsClientTargets,
          upgrades,
        });
      },
      onHttp: (sock) => {
        httpServer.emit("connection", sock);
      },
    });
  });

  // Wire inbound (extension → client) WebSocket traffic to the protocol
  // module so the right client socket gets the bytes/close.
  onWsInbound((evt) => {
    if (evt.kind === "message") {
      // evt.payload is base64-encoded — decode for the protocol module.
      const payload = Buffer.from(evt.payload, "base64");
      wsProtocol.handleExtensionWsMessage(
        wsClientTargets,
        evt.id,
        payload,
        evt.isBinary
      );
    } else if (evt.kind === "close") {
      wsProtocol.handleExtensionWsClose(
        wsClientTargets,
        evt.id,
        evt.code,
        evt.reason
      );
    }
  });

  // If a previous host.js instance just exited (e.g. after Chrome's
  // service worker died and we detected the broken pipe), Windows/Node
  // may take a brief moment to fully release the port. Retry a few times
  // with backoff instead of giving up immediately on the first
  // EADDRINUSE, which previously caused a hard crash-loop.
  let listenAttempts = 0;
  const MAX_LISTEN_ATTEMPTS = 5;

  function tryListen() {
    listenAttempts++;
    server.listen(port, "127.0.0.1");
  }
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE" && listenAttempts < MAX_LISTEN_ATTEMPTS) {
      const delayMs = 500 * listenAttempts;
      console.error(
        `[dispatcher] port ${port} still in use (attempt ${listenAttempts}/${MAX_LISTEN_ATTEMPTS}), ` +
          `retrying in ${delayMs}ms...`
      );
      setTimeout(tryListen, delayMs);
    }
    // If retries are exhausted or it's some other error, let it propagate
    // to whatever error listener the caller (host.js) attaches, which
    // logs it and exits — that's still the right behavior for anything
    // that isn't a transient post-exit port hold.
  });
  server.once("listening", () => {
    console.error(`[dispatcher] listening on http://127.0.0.1:${port}`);
  });

  tryListen();

  return { server, handleExtensionResponse };
}

module.exports = { createDispatcher };
