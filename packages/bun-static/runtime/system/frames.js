// The frames of one side of a WebSocket, over StaticFrames.h.

const [TEXT, BINARY, CLOSE, PING, PONG] = [1, 2, 8, 9, 10];
const [MAX_LENGTH, NO_STATUS] = [2 ** 31 - 1, 1005];
const releaser = id => () => $sys.framesFree(id);

class Frames {
  #id;
  #token;
  hasSentClose = false;
  constructor(owner, isServer, maxLength, validatesText, deflate) {
    const server = deflate ? [deflate.serverMaxWindowBits, deflate.serverNoContextTakeover] : [0, false];
    const client = deflate ? [deflate.clientMaxWindowBits, deflate.clientNoContextTakeover] : [0, false];
    const [ours, theirs] = isServer ? [server, client] : [client, server];
    this.#id = $sys.framesOpen(
      isServer,
      !!owner.isServed,
      validatesText,
      maxLength || (owner.isServed ? 2 ** 32 - 1 : MAX_LENGTH),
      ours[0],
      theirs[0],
      ours[1],
      theirs[1],
    );
    this.#token = $prelude.whenUnused(releaser(this.#id));
  }
  /** See framesRead. A negative kind is a failure, and the payload is its detail. */
  read(bytes) {
    return $sys.framesRead(this.#id, bytes);
  }
  /** Takes a string or a view. */
  write(payload, opcode, isFinal, compresses) {
    if (!$sys.framesWrite(this.#id, payload, opcode, isFinal, compresses)) throw new RangeError("Out of memory");
  }
  writeClose(code, reason) {
    if (this.hasSentClose) return;
    this.hasSentClose = true;
    const parts = code === NO_STATUS ? [] : [Buffer.from([code >> 8, code]), Buffer.from(reason)];
    this.write(Buffer.concat(parts), CLOSE, true, false);
  }
  /** What has to be written to the channel, if anything. A socket with room takes it at once. */
  outputFor(channel) {
    require("./loop").noteSent();
    const rest = $sys.framesOutput(this.#id, channel?.isReady ? channel.fd : -1);
    if (rest === false) throw new RangeError("Out of memory");
    return rest;
  }
  close() {
    ($sys.framesFree(this.#id), (this.#token.release = undefined));
  }
}

/** In the order of Failure::for_ws_package, with the texts of websocket_client.rs. */
const FAILURES = [
  ["Protocol error - unexpected mask from server", "WS_ERR_UNEXPECTED_MASK"],
  ["Protocol error - RSV1 must be clear", "WS_ERR_UNEXPECTED_RSV_1"],
  ["Protocol error - RSV2 and RSV3 must be clear", "WS_ERR_UNEXPECTED_RSV_2_3"],
  ["Protocol error - unexpected opcode", "WS_ERR_INVALID_OPCODE"],
  ["Protocol error - control frame is fragmented", "WS_ERR_EXPECTED_FIN"],
  ["Protocol error - invalid control frame", "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"],
  ["Protocol error - invalid close code", "WS_ERR_INVALID_CLOSE_CODE"],
  ["Server sent invalid UTF8", "WS_ERR_INVALID_UTF8"],
  ["Message too big", "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"],
  ["Payload length over 2^53 - 1", "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"],
  ["Invalid compressed data", "Z_DATA_ERROR"],
  ["Failed to allocate memory", "ERR_MEMORY_ALLOCATION_FAILED"],
];
/** A text, a code and a detail. */
function failureOf(kind, payload, isServer) {
  const [[text, code], detail] = [FAILURES[-kind - 1], payload.toString()];
  if (isServer && kind === -1) return ["Protocol error - expected mask from client", "WS_ERR_EXPECTED_MASK", detail];
  const isReserved = code === "WS_ERR_INVALID_OPCODE" && detail > BINARY;
  return [isReserved ? "Protocol error - unsupported control frame" : text, code, detail];
}
function errorOf(url, text, code, detail) {
  const error = new Error(`WebSocket connection to '${url}' failed: ${text}${detail ? `: ${detail}` : ""}`);
  return Object.assign(error, code && { code });
}
/** An error of the engine has it under a private name. */
const detailOf = error => /' failed: .*?: ([^]*)/.exec(error.message)?.[1];

module.exports = { TEXT, BINARY, CLOSE, PING, PONG, NO_STATUS, Frames, errorOf, detailOf, failureOf };
