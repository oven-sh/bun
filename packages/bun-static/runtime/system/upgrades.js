// The request that opens a client of "ws", as in WebSocketUpgradeClient.rs.

const { optionsFrom, planOf, Handshake } = require("./handshake");

/** A head may take this much more than node:http allows, and so may all interim responses together. */
const ALLOWANCE = 1024;

/** Undefined for what the engine has to do or to refuse. */
function planUpgrade(target, options) {
  const { extensions: offer } = options;
  if (offer !== undefined && (typeof offer !== "string" || /[^\t -~]/.test(offer))) return;
  const plan = planOf(target, optionsFrom(options));
  return plan && { ...plan, compresses: offer !== undefined, offer };
}

/**
 * Returns a connection of sockets.js. The handlers are:
 * - response(status, text, fields, rest), where "rest" is what follows an upgrade. To take that, it replaces the connection's handlers.
 * - body(bytes) and end(isCutShort, isReset), for any other response.
 * - fail(text, code, detail), without a response.
 */
function requestUpgrade(plan, handlers) {
  const { HTTPParser, defaultHeaderSize } = require("./http");
  const parser = new HTTPParser();
  let [size, fields, pieces, isComplete, hasResponse, head] = [0, [], [], false, false];
  const limit = defaultHeaderSize() + ALLOWANCE;
  parser.initialize(HTTPParser.RESPONSE, undefined, limit);
  parser[HTTPParser.kOnHeaders] = more => fields.push(...more);
  parser[HTTPParser.kOnHeadersComplete] = (major, minor, more = [], method, url, ...rest) => {
    fields.push(...more);
    return (head = rest)[0] < 200 ? 2 : 0;
  };
  parser[HTTPParser.kOnBody] = bytes => pieces.push(bytes);
  parser[HTTPParser.kOnMessageComplete] = () => (isComplete = true);
  const stop = () => (parser.close(), connection.close());
  function refuse(isTooLarge) {
    stop();
    isTooLarge
      ? handlers.fail("Response headers too large")
      : handlers.fail("Invalid response", "HPE_INVALID_CONSTANT");
  }
  /** Returns what follows an interim response. */
  function parse(bytes) {
    const used = parser.execute(bytes);
    if (typeof used === "number") size += used;
    if (!head) return void (typeof used === "number" || refuse(used.code === "HPE_HEADER_OVERFLOW"));
    const [status, text, isUpgrade] = head;
    if (status < 200 && status !== 101) {
      if (size > limit) return refuse(true);
      (([fields, isComplete, head] = [[], false]), parser.initialize(HTTPParser.RESPONSE, undefined, limit));
      return used < bytes.length && bytes.subarray(used);
    }
    if (status === 101 && isUpgrade) {
      parser.close();
      connection.handlers = { data() {}, close: () => handlers.end(false, false) };
      return void handlers.response(status, text, fields, bytes.subarray(used));
    }
    if (!hasResponse) ((hasResponse = true), handlers.response(status, text, fields));
    for (const piece of pieces.splice(0)) handlers.body(piece);
    if (isComplete || typeof used !== "number") (stop(), handlers.end(!isComplete, false));
  }
  function data(bytes) {
    while (bytes) bytes = parse(bytes);
  }
  function close(error) {
    if (hasResponse) parser.finish();
    hasResponse ? (stop(), handlers.end(!isComplete, !!error)) : handshake.close(error);
  }
  const handshake = new Handshake(plan, {
    fail: (...failure) => (stop(), handlers.fail(...failure)),
    takeOver: () => void (connection.handlers = { data, close }),
  });
  const { connection, timer } = handshake;
  // The module has its own.
  timer.close();
  return connection;
}

module.exports = { planUpgrade, requestUpgrade };
