"use strict";
// What `bun:internal-for-testing` has about the network
const net = binding.net();
const errors = require("internal/errors");

module.exports = {
  canonicalizeIP: ip => require("internal/net-natives").$natives.canonicalizeIP(ip),
  addBlockedSPKIForTesting(hash) {
    if (!ArrayBuffer.isView(hash)) throw errors.ERR_INVALID_ARG_TYPE("hash", ["Buffer", "TypedArray", "DataView"], hash);
    if (hash.byteLength !== 32) throw errors.ERR_OUT_OF_RANGE("hash.byteLength", "32", hash.byteLength);
    net.blockKey(hash);
  },
  clearBlockedSPKIsForTesting: () => net.blockKey(),
  sslCtxLiveCount: net.sslCtxLiveCount,
  sweepSocketTimers: net.sweepSocketTimers,
  duplexTLSInternals: { liveCount: net.upgradedDuplexLiveCount },
  namedPipeInternals: { liveCount: () => 0 },
  storedOutgoingHeaders: message => message[require("internal/bun/http").kOutHeaders],
  dnsCacheSeed: net.teachName,
  dnsIsLocalhostName: net.isLocalhost,
  dnsIsAllLoopbackOfOneFamily: net.areLoopbackOfOneFamily,
  byteStreamInternals: { cancelOnDrain: net.cancelOnDrain },
  dnsGetaddrinfoError(status, hostname) {
    const [code, errno] = { EAI_AGAIN: ["EAI_AGAIN", -3001], EAI_FAIL: ["EBADRESP", 10], EAI_NONAME: ["ENOTFOUND", -3008] }[status] ?? [];
    if (!code) throw binding.coded(new TypeError("unknown getaddrinfo status name: " + status), "ERR_INVALID_ARG_TYPE");
    return Object.assign(new Error(`getaddrinfo ${code} ${hostname}`), { code, syscall: "getaddrinfo", hostname, errno, name: "DNSException" });
  },
  fetchH2Internals: {
    liveCounts() {
      const [sessions, streams] = net.liveInFetch();
      return { sessions, streams };
    },
  },
  fetchH3Internals: {
    liveCounts() {
      const [, , sessions, streams] = net.liveInFetch();
      return { sessions, streams };
    },
  },
  proxyInternals: { noProxyMatches: net.isExempt, proxyFor: net.proxyFor, tunnelLiveCount: net.countOfTunnels },
  lowercaseHeaderNameSIMD: net.lowered,
  setSocketOptions(socket, option, size) {
    socket = socket._socket ?? socket;
    socket = socket[require("internal/bun/http").kHandle] ?? socket._handle ?? socket[Symbol.for("::bunternal::")] ?? socket;
    net.setBufferSize(socket instanceof WebSocket ? require("internal/websocket").wireOf(socket) : socket, option, size);
  },
  getEventLoopStats: () => ({
    activeTasks: net.countOfDuties(),
    concurrentRef: 0,
    tasks: net.countOfTasks(),
    loopActive: net.keepers() > 0,
    eventLoopAlive: net.keepers() > 0,
    numPolls: net.keepers(),
    iteration: net.turns(),
    sweepTimerCount: net.countOfSockets(),
    sweepDeadline: net.sweptAt(),
  }),
  decodeURIComponentSIMD: v => net.looselyDecoded(errors.fitting(v)),
};
