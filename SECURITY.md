# Security Policy

Chrome Tunnel runs a local proxy and, for HTTPS requests, terminates TLS using
a locally generated certificate authority. Security reports are welcome and
should be handled privately.

## Supported versions

Security fixes are made against the latest code on the default branch. Update
to that version before reporting an issue when possible.

## Report a vulnerability

**Please do not report security vulnerabilities in public GitHub issues,
discussions, or pull requests.**

If private vulnerability reporting is enabled for this repository, use
**Security → Report a vulnerability** on GitHub. If that option is unavailable,
contact the repository maintainer privately through GitHub and ask for a
private channel. Do not publish details until the maintainer has had a
reasonable opportunity to investigate and prepare a fix.

Include, when safe to do so:

- A concise description of the impact and affected component or version.
- Reproduction steps or a minimal proof of concept.
- Any relevant configuration and environment details.
- Your suggested mitigation, if you have one.

Avoid including real user traffic, credentials, private keys, CA files,
session data, or other sensitive information. Use synthetic data and redact
hostnames, URLs, and logs. Test only against systems and data you own or are
authorized to use.

The maintainer aims to acknowledge a report within seven days and will share
updates as the investigation progresses. Please allow time for a fix and
coordinated disclosure before making the report public.

## Security-sensitive behavior

The native host accepts local proxy connections on loopback, relays requests
through the Chrome extension, and decrypts proxied HTTPS traffic using its
local CA. Keep the generated CA private key secret, trust the CA only where
needed, and remove it from trusted certificate stores when uninstalling. PAC
mode may fall back to `DIRECT`; it is not a fail-closed routing guarantee.
