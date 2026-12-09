"use strict";
// What the modules in bun/ that have to do with the network find in native code in Bun
const net = binding.net();
const general = require("internal/node-natives");
const natives = Object.create(general.$natives);
const $putByIdDirectPrivate = (o, name, value) => void (o[net[name]] = value);
module.exports = Object.create(general, { $natives: { __proto__: null, value: natives }, $putByIdDirectPrivate: { __proto__: null, value: $putByIdDirectPrivate } });
const lazily = (name, get) => Object.defineProperty(natives, name, { __proto__: null, get, enumerable: true });

// -- sockets --

const AS_THEY_ARE =
  "writeAll getBytesRead hasPendingRead isNamedPipeSocket httpConnectionOf setBunServerSocketHandlers setServerAppFlags setServerCustomOptions " +
  "setServerMaxHeadersCount SecureContext addServerName setSecureContext upgradeDuplexToTLS releaseHeldFlight protocolVersionCode " +
  "closedWithAllDataSent upgradeSocketToWebSocket H2FrameParser sendWebSocketFrame";
for (const name of AS_THEY_ARE.split(" ")) natives[name] = net[name];
Object.assign(natives, {
  newDetachedSocket: net.newSocket,
  doConnect: net.reconnect,
  functionSetImmediate: binding.originalSetImmediate(),
  timerClockMs: binding.timerClock,
  canonicalizeIP: v => net.canonicalAddress(`${v}`.replace(/\0.*/s, "").replace(/(?<=:.*)%.*/s, "")),
});
lazily("BlockList", () => require("internal/addresses").BlockList);
lazily("SocketAddress", () => require("internal/addresses").SocketAddress);

// -- HTTP --

Object.assign(natives, {
  createNodeHTTPInternalBinding: net,
  insecureHTTPParser: binding.execArgv.includes("--insecure-http-parser"),
  getMaxHTTPHeaderSize: net.longestHead,
  setMaxHTTPHeaderSize: net.setLongestHead,
});

// -- TLS --

function selectServerName(contexts, name) {
  const labels = text => text.toLowerCase().split(".").filter(Boolean);
  const wanted = labels(name);
  const fits = [...contexts].filter(([pattern]) => labels(pattern).length === wanted.length && labels(pattern).every((label, i) => label === "*" || label === wanted[i]));
  return (fits.findLast(([pattern]) => !pattern.includes("*")) ?? fits.at(-1))?.[1];
}

let authorities = null;
let hasExtra;
let ciphers =
  "ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-SHA256:" +
  "ECDHE-RSA-AES256-SHA384:HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA";
Object.assign(natives, {
  upgradeTLSDeferred: net.upgradeDeferringName,
  checkServerIdentityInHandshake: net.checkName,
  selectServerName,
  getBundledRootCertificates: () => Object.freeze(net.bundledRoots()),
  getSystemCACertificates: () => Object.freeze(net.rootsOfSystem()),
  getExtraCACertificates: () => Object.freeze(net.extraRoots()),
  parseCACertificates: all => [...new Set(all.flatMap(pem => require("internal/certificates").checkedPemsIn(typeof pem === "string" ? Buffer.from(pem) : pem)))],
  loadExtraCACertificates: () => void (hasExtra ||= net.extraRoots()),
  getDefaultCACertificateTypes: net.usualKindsOfRoots,
  getOpenSSLDefaultCertificates: () => Object.freeze(net.rootsOfOpenSsl()),
  getDefaultCA: () => authorities,
  setDefaultCA: all => net.setUsualAuthorities((authorities = all).map(pem => pem + "\0").join("")),
  getTLSDefaultCiphers: () => ciphers,
  setTLSDefaultCiphers: v => net.setUsualCiphers((ciphers = v)),
  firstFlightBeforeFin: net.firstFlightBeforeFin,
});

// -- ws --

natives.createWebSocketBindingForWs = {
  createWebSocket: (url, options, owner, handlers) => require("internal/websocket").dialForWs(url, options, owner, handlers),
  createWebSocketOverStream: net.newWsEngine,
  detach: client => client.detach(),
  feed: (engine, chunk) => engine.feed(chunk),
  remoteAddress: client => client.remoteAddress(),
  sendFrame: (engine, data, opcode, isFinal, compresses) => engine.sendFrame(data, opcode, isFinal, compresses),
  setRef: (client, yes) => client.reference(yes),
  streamClosed: engine => engine.terminate(),
};
