"use strict";
// Blobs that stand for files.
const errors = require("internal/errors");
const net = binding.net();
const invalid = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");

function placeFrom(v, complain) {
  if (typeof v === "number") return errors.expectInteger(v, "fd", 0, 2147483647);
  if (v instanceof URL && v.protocol !== "file:") throw binding.coded(new TypeError('URL must be a non-empty "file:" path'), "ERR_INVALID_URL_SCHEME");
  const path = v instanceof URL ? require("internal/whatwg-url").fileURLToPath(v) : ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? (ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v)).toString() : v instanceof String ? `${v}` : v;
  if (typeof path !== "string") throw complain();
  if (path === "" && ArrayBuffer.isView(v)) throw invalid("Invalid path buffer: can't be empty");
  if (!path.includes("\0")) return path;
  throw binding.coded(new TypeError(`The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received ${JSON.stringify(path)}`), "ERR_INVALID_ARG_VALUE");
}

exports.placeOf = (v, isTarget) =>
  placeFrom(v, () => (isTarget ? errors.ERR_INVALID_ARG_TYPE("destination", "of type path, file descriptor, or Blob", v) : invalid("Expected file path string or file descriptor")));

exports.pathOrNothing = function (v) {
  const nothing = {};
  try {
    return placeFrom(v, () => nothing);
  } catch (e) {
    if (e !== nothing) throw e;
  }
};

exports.isDirectory = path => Object.assign(new Error("Directories cannot be read like files"), { code: "EISDIR", path, syscall: "read", errno: 0 });

function writable(blob) {
  const place = net.placeOf(blob);
  if (place === undefined && net.isDetachedBlob(blob)) throw new Error("Cannot write to a detached Blob");
  if (place === undefined) throw invalid("Cannot write to a Blob backed by bytes, which are always read-only");
  return place;
}

exports.stat = function (blob) {
  const place = net.placeOf(blob);
  return place === undefined ? undefined : typeof place === "number" ? (async () => binding.fs().fstatSync(place))() : binding.fs().stat(place);
};

exports.unlink = function (blob) {
  const place = writable(blob);
  if (typeof place === "number") return Promise.resolve(invalid("Is not possible to unlink a file descriptor"));
  return binding.fs().unlink(place);
};

exports.typeOfData = function (type) {
  try {
    return new (require("util").MIMEType)(type.startsWith(";") ? "text/plain" + type : type).toString();
  } catch {
    return "text/plain;charset=US-ASCII";
  }
};

/** The blob for a `file:` or `blob:` URL, and the URL as it is shown. */
exports.resolve = function (href) {
  const url = new URL(href);
  const refuse = (code, message) => binding.coded(new TypeError(message), code);
  if (url.protocol === "blob:") {
    const blob = require("buffer").resolveObjectURL(href);
    if (!blob) throw refuse("ERR_INVALID_ARG_VALUE", `Failed to resolve ${href}`);
    return { blob, url: href };
  }
  if (url.hostname !== "") throw refuse("ERR_INVALID_FILE_URL_HOST", 'File URL host must be "localhost" or empty on linux');
  if (/%2f/i.test(url.pathname)) throw refuse("ERR_INVALID_FILE_URL_PATH", "File URL path must not include encoded / characters");
  const path = decodeURIComponent(url.pathname);
  return { blob: net.file(path), url: require("internal/whatwg-url").pathToFileURL(path).href };
};

exports.compress = function (bytes, encoding, level) {
  const zlib = require("zlib");
  const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT, ZSTD_c_compressionLevel } = zlib.constants;
  if (encoding === "br") return zlib.brotliCompressSync(bytes, { params: { [BROTLI_PARAM_QUALITY]: level ?? 6, [BROTLI_PARAM_SIZE_HINT]: bytes.length } });
  return zlib.zstdCompressSync(bytes, { params: { [ZSTD_c_compressionLevel]: level ?? 3 } });
};

const tint = (code, text) => (Bun.enableANSIColors ? `\x1b[0m\x1b[${code}m${text}\x1b[0m` : text);
const prefix = () => (Bun.enableANSIColors ? tint(2, "[fetch]") + " " : "");
const harmless = text => text.replace(/[\0-\x08\n-\x1f\x7f-\x9f]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const asText = bytes => Buffer.from(bytes, "latin1").toString();
const shown = ([name, value]) => tint(36, harmless(name)) + tint(2, ": ") + harmless(value);

function fieldsIn(head) {
  const [first, ...lines] = asText(head).trimEnd().split("\r\n");
  return [first, lines.map(line => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()])];
}

function curl(method, url, fields, body, isCareless) {
  const apart = c => `"\\${c}"`;
  const quoted = text => harmless(text.replace(/["\\]/g, "\\$&").replace(/[$`!]/g, apart));
  const address = url.replace(/["\\$`!]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  let line = `${Bun.enableANSIColors ? tint(2, "[fetch] $") + " " : ""}${tint(36, "curl")} ${tint(2, "--http1.1")} ${tint(1, `"${address}"`)}`;
  if (/[[\]{}]/.test(url)) line += " --globoff";
  if (method !== "GET") line += /^[a-z]+$/i.test(method) ? ` -X ${method}` : ` -X "${quoted(method)}"`;
  if (isCareless) line += " -k";
  for (const [name, value] of fields) {
    line += ` -H "${quoted(name)}${value && ": " + quoted(value)}"${/^accept-encoding$/i.test(name) ? " --compressed" : ""}`;
  }
  const type = fields.find(([name]) => /^content-type$/i.test(name))?.[1] ?? "";
  if (body.length === 0 || !/^text\/|json|^application\/x-www-form-urlencoded/.test(type)) return line + "\n";
  return `${line} --data-raw ${JSON.stringify(Buffer.from(body).toString()).replace(/[$`!]/g, apart)}\n`;
}

const SECRETS = /(?<=[a-z][a-z\d+.-]*:\/\/)(?!git@[^/?#@\s]*(?:[/?#\s]|$))[^/?#\s]+(?=@)|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|npms?_[a-z\d]{36,48}/gi;

/** With a body it begins with a command for curl. */
exports.showRequest = function (head, target, body) {
  const [first, fields] = fieldsIn(head);
  const [method] = first.split(" ");
  const [version, url, isCareless] = target.split(" ");
  const hidden = ([name, value]) =>
    /^(proxy-)?authorization$/i.test(name) ? shown([name, value.slice(0, value.indexOf(" ") + 1)]) + tint(2, "[redacted]") : shown([name, value]);
  const lines = [`${version} ${method} ${harmless(url.replace(SECRETS, "***"))}`, ...fields.map(hidden)];
  return (body ? curl(method, url, fields, body, isCareless) : "") + lines.map(line => `${prefix()}> ${line}\n`).join("");
};

exports.showResponse = function (head) {
  const [first, fields] = fieldsIn(head);
  const [, status, text] = /^\S+ +(\d+) *(.*)$/s.exec(first);
  const color = status === "101" || status[0] === "2" ? 32 : status[0] === "3" ? 33 : 31;
  return [`${tint(color, status)} ${harmless(text)}`, ...fields.map(shown)].map(line => `${prefix()}< ${line}\n`).join("") + "\n";
};
