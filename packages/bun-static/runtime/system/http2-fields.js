// The fields and the settings of HTTP/2, as in outbound_fields.rs, inbound_fields.rs and h2_frame_parser.rs.

const { kSingleValueFields } = require("internal/quic/http2util");
const { codedError } = require("./errors");

/** The pseudo-headers that each kind of block may have. */
const [OF_REQUEST, OF_RESPONSE, OF_TRAILERS] = [
  [":path", ":method", ":scheme", ":protocol", ":authority"],
  [":status"],
  [],
];
const [MAX_NAME_LENGTH, MAX_CUSTOM_SETTINGS] = [4096, 10];
const SENSITIVE = Symbol.for("nodejs.http2.sensitiveHeaders");

/** A string with a character for each byte that is sent. */
const asBytes = text => (/[^\0-\xff]/.test(text) ? Buffer.from(text).toString("latin1") : text);

function lowerName(name, allowed) {
  const lower = name.length <= MAX_NAME_LENGTH && /^:?[\w!#$%&'*+.^`|~-]*$/.test(name) && name.toLowerCase();
  if (name[0] === ":" && !allowed.includes(lower)) throw $ERR_HTTP2_INVALID_PSEUDOHEADER(name);
  if (!lower) throw $ERR_INVALID_HTTP_TOKEN("Header name", name);
  return lower;
}
function encodeField(name, given, sensitive) {
  let value = `${given}`;
  if (/[^ -\xff]/.test(value) && /[\0\n\r]/.test((value = asBytes(value))))
    throw codedError(TypeError, "ERR_HTTP2_INVALID_HEADER_VALUE", `Invalid value for header "${name}"`);
  return `${sensitive[name] && /\D/.test(name) && Object.hasOwn(sensitive, name) ? "!" : " "}${name}\0${value}\0`;
}
/** Each field is "!" if it is sensitive or else a space, its name, a zero, its value and a zero. Without "sensitive", this only checks the names. */
function encodeFields(headers, allowed, isStrict, sensitive) {
  if (!$isObject(headers)) return "";
  const keys = Array.isArray(headers) ? undefined : Object.keys(headers);
  const [count, seen] = [keys ? keys.length : headers.length >> 1, []];
  let [first, others] = ["", ""];
  for (let n = 0; n < count; n++) {
    const [key, value] = keys ? [keys[n], headers[keys[n]]] : [`${headers[2 * n] ?? ""}`, headers[2 * n + 1]];
    if (!key || value === undefined) continue;
    const [name, isList] = [lowerName(key, allowed), Array.isArray(value)];
    if (isList && !value.length) continue;
    if (isStrict && kSingleValueFields.has(name)) {
      if ((isList && value.length > 1) || seen.includes(name))
        throw $ERR_HTTP2_HEADER_SINGLE_VALUE(`Header field "${name}" must only have a single value`);
      seen.push(name);
    }
    if (!sensitive) continue;
    let text = isList ? "" : encodeField(name, value, sensitive);
    for (let at = 0; isList && at < value.length; at++) text += encodeField(name, value[at], sensitive);
    name[0] === ":" ? (first += text) : (others += text);
  }
  return first + others;
}

function decodeFields(raw, sensitive) {
  const headers = { __proto__: null };
  for (let n = 0; n < raw.length; n += 2) {
    const [name, value] = [raw[n], raw[n + 1]];
    if (name === "set-cookie") (headers[name] ??= []).push(value);
    else if (headers[name] === undefined) headers[name] = name === ":status" ? value | 0 : value;
    else if (!kSingleValueFields.has(name)) headers[name] += (name === "cookie" ? "; " : ", ") + value;
  }
  headers[SENSITIVE] = sensitive;
  return [raw, headers, sensitive.length ? sensitive : undefined];
}

/** The name, the id, and the range if it is not a boolean. */
const SETTINGS = [
  ["headerTableSize", 1, 0, 2 ** 32 - 1],
  ["enablePush", 2],
  ["maxConcurrentStreams", 3, 0, 2 ** 32 - 1],
  ["initialWindowSize", 4, 0, 2 ** 31 - 1],
  ["maxFrameSize", 5, 2 ** 14, 2 ** 24 - 1],
  ["maxHeaderListSize", 6, 0, 2 ** 32 - 1],
  ["maxHeaderSize", 6, 0, 2 ** 32 - 1],
  ["enableConnectProtocol", 8],
];
function settingValue(name, value, min, max) {
  if (typeof value === "number" && value >= min && value <= max) return Math.trunc(value);
  throw $ERR_HTTP2_INVALID_SETTING_VALUE_RangeError(`Invalid value for setting "${name}"`);
}
/** The payload of a frame, how many of its entries are standard, and the others. */
function encodeSettings(options) {
  const [standard, custom, { customSettings }] = [new Map(), [], options];
  for (const [name, id, min, max] of SETTINGS) {
    const value = options[name];
    if (max ? value !== undefined : typeof value === "boolean")
      standard.set(id, max ? settingValue(name, value, min, max) : +value);
  }
  for (const [name, value] of $isObject(customSettings) ? Object.entries(customSettings) : []) {
    if (!/^\+?\d+$/.test(name) || name > 65535) continue;
    if (custom.length === MAX_CUSTOM_SETTINGS) throw $ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS();
    custom.push([+name, settingValue(name, value, 0, 2 ** 32 - 1)]);
  }
  const payload = Buffer.alloc(6 * (standard.size + custom.length));
  [...standard, ...custom].forEach(([id, value], n) => payload.writeUInt32BE(value, payload.writeUInt16BE(id, 6 * n)));
  return [payload, standard.size, custom];
}
function decodeSettings(values, custom) {
  const settings = {
    headerTableSize: values[0],
    enablePush: !!values[1],
    maxConcurrentStreams: values[2],
    initialWindowSize: values[3],
    maxFrameSize: values[4],
    maxHeaderListSize: values[5],
    maxHeaderSize: values[5],
    enableConnectProtocol: !!values[6],
  };
  if (custom) settings.customSettings = Object.fromEntries(custom);
  return settings;
}

module.exports = {
  MAX_CUSTOM_SETTINGS,
  OF_REQUEST,
  OF_RESPONSE,
  OF_TRAILERS,
  asBytes,
  decodeFields,
  decodeSettings,
  encodeFields,
  encodeSettings,
};
