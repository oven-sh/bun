// Port of Node v26.3.0 lib/internal/inspector/network.js: shared helpers for
// the Network-domain instrumentation of the http/http2/fetch clients.
const { MIMEType } = require("internal/util/mime");

const kInspectorRequestId = Symbol("kInspectorRequestId");

// Monotonic seconds since an arbitrary origin, the timestamp unit CDP uses.
function getMonotonicTime() {
  return performance.now() / 1000;
}

const kMaxSafeInteger = Number.MAX_SAFE_INTEGER;
let requestId = 0;
function getNextRequestId() {
  if (requestId === kMaxSafeInteger) {
    requestId = 0;
  }
  return `node-network-event-${++requestId}`;
}

function sniffMimeType(contentType: string) {
  let mimeType: string;
  let charset: string;
  try {
    const mimeTypeObj = new MIMEType(contentType);
    mimeType = (mimeTypeObj.essence || "").toLowerCase();
    charset = (mimeTypeObj.params.get("charset") || "").toLowerCase();
  } catch {
    mimeType = "";
    charset = "";
  }

  return {
    __proto__: null,
    mimeType,
    charset,
  };
}

function headerValueToString(lowerCasedKey: string, value: unknown) {
  if (!$isArray(value)) return String(value);
  // ChromeDevTools frontend treats 'set-cookie' as a special case
  // https://github.com/ChromeDevTools/devtools-frontend/blob/4275917f84266ef40613db3c1784a25f902ea74e/front_end/core/sdk/NetworkRequest.ts#L1368
  return value.join(lowerCasedKey === "cookie" ? "; " : lowerCasedKey === "set-cookie" ? "\n" : ", ");
}

type ListenerPair = [string, (message: unknown) => void];

function registerDiagnosticChannels(listenerPairs: ListenerPair[]) {
  const dc = require("node:diagnostics_channel");
  function enable() {
    for (const { 0: channel, 1: listener } of listenerPairs) {
      dc.subscribe(channel, listener);
    }
  }

  function disable() {
    for (const { 0: channel, 1: listener } of listenerPairs) {
      dc.unsubscribe(channel, listener);
    }
  }

  return {
    enable,
    disable,
  };
}

export default {
  kInspectorRequestId,
  getMonotonicTime,
  getNextRequestId,
  headerValueToString,
  registerDiagnosticChannels,
  sniffMimeType,
};
