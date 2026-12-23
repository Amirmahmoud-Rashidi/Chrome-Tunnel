# Architecture

## Request flow

```text
Local application
  -> HTTP proxy or SOCKS5 listener on 127.0.0.1:8765
  -> native host dispatcher and protocol handler
  -> Chrome extension over native messaging
  -> Chrome fetch()/WebSocket APIs and configured network stack
  -> response relayed to the local application
```

The dispatcher identifies SOCKS5 from its initial bytes and routes other
connections to the HTTP handlers. PAC and WPAD responses are generated locally.
Protocol-specific logic lives under `native-host/protocols/`; shared dispatch,
relay, header, CORS, and sniffing logic lives under `native-host/core/`.

## Protocol handling

- **HTTP:** The HTTP handler forwards proxy requests through the extension.
- **HTTPS:** `CONNECT` is terminated locally with a per-domain certificate
  signed by the generated local CA. The host decrypts the HTTP request,
  forwards it through the extension, and returns the response over local TLS.
- **SOCKS5:** Provides `CONNECT` access for supported HTTP, HTTPS, and
  WebSocket traffic; it does not provide general-purpose TCP or UDP forwarding.
- **WebSocket:** The connection is relayed as a live session.
- **PAC/WPAD:** The host serves a local proxy-configuration script. Its
  `DIRECT` fallback means it does not guarantee that traffic always uses the
  proxy.

## Trust and privacy boundaries

The local listener binds to loopback, and the Chrome extension communicates
with the host through native messaging. The generated CA private key is
sensitive: never commit, share, or log it. A client configured to trust the CA
will accept certificates signed by it; HTTPS traffic proxied through Chrome
Tunnel is decrypted by the local host before being relayed. Treat request and
failure logs as potentially sensitive and redact them before sharing.

When changing request handling, keep data flow limited to the destination
requested by the user and the Chrome relay required by the design. Do not add
telemetry or unrelated external endpoints.

For security reports, use the private process in [SECURITY.md](../../SECURITY.md).
