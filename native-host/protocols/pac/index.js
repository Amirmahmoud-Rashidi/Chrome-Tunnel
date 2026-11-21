// protocols/pac/index.js — PAC (Proxy Auto-Configuration) file generator and handler.

/**
 * Generates standard PAC script content with direct bypass for loopback and private IPs,
 * and a fallback proxy chain for external destinations.
 *
 * @param {string} [proxyHost="127.0.0.1"]
 * @param {number|string} [proxyPort=8765]
 * @returns {string}
 */
function generatePacScript(proxyHost = "127.0.0.1", proxyPort = 8765) {
  return `function FindProxyForURL(url, host) {
    // 1. Direct connection for localhost & loopback
    if (isPlainHostName(host) ||
        shExpMatch(host, "*.local") ||
        shExpMatch(host, "127.*") ||
        shExpMatch(host, "localhost") ||
        host === "::1") {
        return "DIRECT";
    }

    // 2. Direct connection for private intranet networks (RFC 1918)
    if (isInNet(dnsResolve(host), "10.0.0.0", "255.0.0.0") ||
        isInNet(dnsResolve(host), "172.16.0.0", "255.240.0.0") ||
        isInNet(dnsResolve(host), "192.168.0.0", "255.255.0.0")) {
        return "DIRECT";
    }

    // 3. Multi-protocol fallback route to Chrome-Tunnel
    return "SOCKS5 ${proxyHost}:${proxyPort}; SOCKS ${proxyHost}:${proxyPort}; PROXY ${proxyHost}:${proxyPort}; DIRECT";
}
`;
}

/**
 * Checks if the given URL corresponds to the PAC configuration endpoint.
 *
 * @param {string} url
 * @returns {boolean}
 */
function isPacUrl(url) {
  if (!url) return false;
  return (
    url === "/proxy.pac" ||
    url.startsWith("/proxy.pac?") ||
    url === "/wpad.dat" ||
    url.startsWith("/wpad.dat?")
  );
}

/**
 * Handles incoming HTTP GET or HEAD request for the PAC file.
 *
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {object} [opts]
 * @param {string} [opts.proxyHost="127.0.0.1"]
 * @param {number|string} [opts.proxyPort=8765]
 */
function handlePacRequest(req, res, { proxyHost = "127.0.0.1", proxyPort = 8765 } = {}) {
  const method = (req.method || "GET").toUpperCase();

  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, {
      "Content-Type": "text/plain",
      Allow: "GET, HEAD",
    });
    res.end("Method Not Allowed\n");
    return;
  }

  const pacContent = generatePacScript(proxyHost, proxyPort);
  const pacBuffer = Buffer.from(pacContent, "utf8");

  res.writeHead(200, {
    "Content-Type": "application/x-ns-proxy-autoconfig; charset=utf-8",
    "Content-Length": String(pacBuffer.length),
    "Cache-Control": "no-cache, no-store, must-revalidate",
    Pragma: "no-cache",
    Expires: "0",
  });

  if (method === "HEAD") {
    res.end();
  } else {
    res.end(pacBuffer);
  }
}

module.exports = {
  generatePacScript,
  isPacUrl,
  handlePacRequest,
};
