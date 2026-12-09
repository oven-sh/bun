// From Bun's src/js/node/http by tools/port-node.ts
"use strict";
const { $ERR_PROXY_INVALID_CONFIG } = require("internal/node-natives");
var { validateInteger, validateObject } = require("internal/bun/validators"), httpAgent = require("_http_agent"), { Agent } = httpAgent, { ClientRequest } = require("_http_client"), { validateHeaderName, validateHeaderValue, parsers } = require("_http_common"), { IncomingMessage } = require("_http_incoming"), { OutgoingMessage } = require("_http_outgoing"), { Server, ServerResponse, _connectionListener } = require("_http_server"), { METHODS, STATUS_CODES, setMaxHTTPHeaderSize, getMaxHTTPHeaderSize } = require("internal/bun/http");
if (process.env.NODE_DEBUG)
  require("util").debuglog("http");
function createServer(options, callback) {
  return new Server(options, callback);
}
function request(url, options, cb) {
  return new ClientRequest(url, options, cb);
}
function get(url, options, cb) {
  let req = request(url, options, cb);
  return req.end(), req;
}
var http_exports = {
  _connectionListener,
  Agent,
  Server,
  METHODS,
  STATUS_CODES,
  createServer,
  ServerResponse,
  IncomingMessage,
  request,
  get,
  get maxHeaderSize() {
    return getMaxHTTPHeaderSize();
  },
  set maxHeaderSize(value) {
    setMaxHTTPHeaderSize(value);
  },
  validateHeaderName,
  validateHeaderValue,
  setMaxIdleHTTPParsers(max) {
    validateInteger(max, "max", 1), parsers.max = max;
  },
  setGlobalProxyFromEnv,
  get globalAgent() {
    return httpAgent.globalAgent;
  },
  set globalAgent(value) {
    httpAgent.globalAgent = value;
  },
  ClientRequest,
  OutgoingMessage,
  WebSocket,
  CloseEvent,
  MessageEvent
};
function noopRestore() {}
function setGlobalProxyFromEnv(env = process.env) {
  validateObject(env, "proxyEnv");
  let { parseProxyUrl, redactInvalidProxyUrl } = require("internal/bun/http"), httpProxy = parseProxyUrl(env, "http:"), httpsProxy = parseProxyUrl(env, "https:");
  if (httpProxy === null && httpsProxy === null)
    return noopRestore;
  if (httpProxy !== null && URL.canParse(httpProxy) === !1)
    throw $ERR_PROXY_INVALID_CONFIG(redactInvalidProxyUrl(httpProxy));
  if (httpsProxy !== null && URL.canParse(httpsProxy) === !1)
    throw $ERR_PROXY_INVALID_CONFIG(redactInvalidProxyUrl(httpsProxy));
  let originalHttpsAgent, originalHttpAgent;
  if (httpProxy !== null)
    originalHttpAgent = httpAgent.globalAgent, httpAgent.globalAgent = new Agent({
      keepAlive: !0,
      scheduling: "lifo",
      timeout: 5000,
      proxyEnv: env
    });
  if (httpsProxy !== null) {
    let https = require("https");
    originalHttpsAgent = https.globalAgent, https.globalAgent = new https.Agent({
      keepAlive: !0,
      scheduling: "lifo",
      timeout: 5000,
      proxyEnv: env
    });
  }
  return function restore() {
    if (originalHttpAgent !== void 0)
      httpAgent.globalAgent = originalHttpAgent;
    if (originalHttpsAgent !== void 0)
      require("https").globalAgent = originalHttpsAgent;
  };
}
var in_default = http_exports;
module.exports = in_default;
