# Architecture

Chrome Tunnel has two cooperating pieces: a Node.js native-messaging host
accepts local proxy connections, and a Manifest V3 extension uses Chrome's
network stack to make upstream requests. The extension does not open the
client-facing proxy socket; the native host does not make the upstream
`fetch()` itself.

## End-to-end request flow

```text
Local app
  -> TCP listener on 127.0.0.1:8765
  -> protocol detection and handler in native-host/
  -> request message over Chrome Native Messaging
  -> extension/background.js
  -> Chrome fetch() or WebSocket API
  -> response message(s) over Native Messaging
  -> native host relays bytes to the local app
```

`native-host/host.js` starts both the Native Messaging bridge and the local
dispatcher. `native-host/core/dispatcher.js` accepts sockets and calls
`core/sniffer.js`: the first byte distinguishes SOCKS5 from HTTP-family
traffic. The dispatcher wires the selected protocol handler to shared relay
functions. HTTP request IDs correlate the response with the waiting local
connection. Large messages are split and reassembled by matching helpers in
`native-host/chunking.js` and `extension/background.js`.

## Protocol handling

- **HTTP proxy:** `protocols/http/` accepts absolute-form HTTP requests and
  sends them through the shared relay. It also serves PAC/WPAD locally.
- **HTTPS:** `protocols/https/` handles `CONNECT`. The host creates a TLS
  connection with a per-domain certificate signed by the generated local CA,
  parses the decrypted HTTP request, and relays it through the extension.
- **SOCKS5:** `protocols/socks5/` implements the greeting and `CONNECT`
  handshake. It carries supported HTTP, HTTPS, and WebSocket traffic; it does
  not implement arbitrary TCP forwarding or UDP association.
- **WebSocket:** `protocols/ws/` handles HTTP Upgrade and frames. It asks the
  extension to open the upstream WebSocket and relays messages and close
  events in both directions.
- **PAC/WPAD:** `protocols/pac/` generates a local proxy-configuration script.
  Its `DIRECT` fallback means routing is not fail-closed.

See the [code guide](Code-Guide.md) for the role of individual modules and how
to choose where a change belongs.

## Trust and privacy boundaries

The listener binds to loopback, and the extension communicates with the host
through Chrome Native Messaging. The generated CA private key is sensitive:
never commit, share, or log it. A client configured to trust this CA will
accept certificates signed by it; HTTPS traffic proxied through Chrome Tunnel
is decrypted by the local host before being relayed.

`native-host/failure-logger.js` records failures rather than successful
requests, but a failed-request entry can still include a URL, hostname, and
error detail. Treat logs as private and redact them before sharing.

When changing request handling, keep data flow limited to the destination
requested by the user and the Chrome relay required by the design. Do not add
telemetry or unrelated external endpoints.

For security reports, use the private process in [SECURITY.md](../../SECURITY.md).
