// core/sniffer.js — Protocol sniffer and multiplexer.
//
// Inspects the first byte of incoming TCP connections to differentiate
// between SOCKS5 (0x05) and HTTP/HTTPS/WebSocket traffic (ASCII methods).

const SNIFFER_TIMEOUT_MS = 10_000;

/**
 * Sniffs the protocol of an incoming TCP connection.
 *
 * @param {import('net').Socket} socket - incoming TCP connection
 * @param {object} opts
 * @param {(socket: import('net').Socket, chunk: Buffer) => void} opts.onSocks5 - called when SOCKS5 is detected
 * @param {(socket: import('net').Socket) => void} opts.onHttp - called when HTTP is detected
 * @param {number} [opts.timeoutMs=10000] - idle timeout before closing socket
 */
function sniff(socket, { onSocks5, onHttp, timeoutMs = SNIFFER_TIMEOUT_MS }) {
  if (socket.destroyed) return;

  let timeoutId = null;

  function cleanup() {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    socket.removeListener("error", onEarlyError);
    socket.removeListener("close", onEarlyClose);
    socket.removeListener("end", onEarlyEnd);
    socket.removeListener("data", onData);
  }

  function onEarlyError() {
    cleanup();
  }

  function onEarlyClose() {
    cleanup();
  }

  function onEarlyEnd() {
    cleanup();
  }

  function onData(chunk) {
    cleanup();

    if (!chunk || chunk.length === 0) {
      socket.destroy();
      return;
    }

    if (chunk[0] === 0x05) {
      onSocks5(socket, chunk);
    } else {
      // Synchronously unshift the chunk back into socket buffer.
      // Do NOT call socket.pause() — leaving stream flowing ensures Node's
      // internal HTTPParser immediately consumes chunk and keeps pipeline alive.
      socket.unshift(chunk);
      onHttp(socket);
    }
  }

  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      cleanup();
      socket.destroy();
    }, timeoutMs);
  }

  socket.once("error", onEarlyError);
  socket.once("close", onEarlyClose);
  socket.once("end", onEarlyEnd);
  socket.once("data", onData);
}

module.exports = {
  sniff,
  SNIFFER_TIMEOUT_MS,
};
