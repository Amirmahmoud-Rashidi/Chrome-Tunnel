# Contributing to Chrome Tunnel

Thank you for helping improve Chrome Tunnel. Contributions are made through
forks and pull requests; direct write access to the main repository is not
provided.

## Report a bug

Use the [bug report form](.github/ISSUE_TEMPLATE/bug-report.md) for functional
issues. Chrome Tunnel supports HTTP, HTTPS, and WebSocket application traffic;
SOCKS5 is a connection method for those protocols, not arbitrary TCP or UDP.
Include concise reproduction steps, expected and actual behavior, your OS and
Node.js version, and the relevant test or error output.

Logs can contain URLs, hostnames, request details, or other private data.
Review and redact them before sharing; include only the small excerpt needed to
reproduce the problem. Never post private keys, certificates, credentials, or
unredacted traffic. For suspected vulnerabilities, follow
[SECURITY.md](SECURITY.md) instead of opening a public issue.

## Make a change

1. Fork the repository and clone your fork.
2. Create a focused branch for your change.
3. Install the native-host dependency from the repository root:

   ```sh
   npm ci --prefix native-host --ignore-scripts --no-audit --no-fund
   ```

4. Make the smallest change that addresses the issue. Do not add telemetry,
   analytics, or any data transfer beyond the user's explicitly requested
   destination.
5. Run the relevant checks:

   ```sh
   npm test
   npm run test:syntax
   ```

6. Open a pull request from your fork. Explain the problem, the change, and how
   you tested it. Link any related issue.

The project handles proxied and decrypted traffic, so changes that affect
networking, TLS, certificates, native messaging, or logging should explain
their security and privacy implications. Do not commit generated CA material,
private keys, local configuration, or unredacted logs. The `.gitignore` covers
the usual generated files; check `git status` before submitting.

See the [project wiki](docs/wiki/Home.md) for architecture and development
notes.
