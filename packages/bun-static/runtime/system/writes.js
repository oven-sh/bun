// Bun.write, and the methods of a Blob that change its file, as write_file_internal in Blob.rs.

const { WAITING, binding, moving, newCall, start } = require("./files");
const { IN_ENGINE, bytesIn, invalidState } = require("./interfaces");
const { localFile } = require("./bunfile");
const { Blob, partOf } = require("./blobs");

const [EPERM, ENOENT, O_TRUNC] = [-1, -2, 0o1000];
const [FIFO, REGULAR] = [1, 8];
/** Bun writes less than this before it returns. */
const AT_ONCE = 2 ** 18;
const promised = (name, call) => new Promise((resolve, reject) => start(name, call, resolve, reject));
const isEmbedded = file => typeof file === "string" && file.startsWith("/$" + "bunfs");

function writeLater({ file, range, createsPath }, data, before = 0) {
  // Only the engine has room for so many bytes.
  if (typeof data === "string" ? $isHugeText(data) : $prelude.isHost(data))
    return $inEngine("Bun.write")(file, data, { createPath: createsPath && typeof file !== "number" });
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  const convert = ([count]) => before + count;
  return promised(
    "writeBlob",
    newCall(moving(bytes.length), convert, file, bytes, true, createsPath, range?.store.kind === FIFO),
  );
}
/** Of a string, or of bytes that the program may go on to change. */
function writeBytes(to, data) {
  const { file, range } = to;
  if (typeof data === "string" && data.length >= AT_ONCE) return writeLater(to, data);
  const bytes = typeof data === "string" ? Buffer.from(data) : data;
  let count = 0;
  if (data.length < AT_ONCE && !range?.from && range?.store.kind !== REGULAR) {
    const reply = $sys.fileCall("writeBlob", file, bytes);
    const errno = reply.pop();
    if (errno && errno !== ENOENT)
      return Promise.reject(require("./errors").systemError(errno, reply[0], typeof file === "string" && file));
    if (!errno && (count = reply[0]) === bytes.length) return Promise.resolve(count);
  }
  const rest = bytes.subarray(count);
  return rest.length ? writeLater(to, bytes === data ? Buffer.from(rest) : rest, count) : writeNothing(to);
}
function withParents({ file, createsPath }, open) {
  try {
    return open();
  } catch (error) {
    if (!createsPath || error.errno !== ENOENT) throw error;
  }
  binding.mkdirSync(require("node:path").dirname(file), { recursive: true });
  return open();
}
async function writeNothing(to) {
  if (typeof to.file === "number") return 0;
  try {
    binding.truncateSync(to.file);
  } catch (error) {
    if (error.errno !== ENOENT && error.errno !== EPERM) throw error;
    withParents(to, () => binding.closeSync(binding.openSync(to.file, "w", to.mode ?? 0o666)));
  }
  return 0;
}

/** As in node_fs_static_tier.rs. */
const [HAS_MODE, CREATES_PATH] = [0o1000, 0o2000];
function copyFile(to, range) {
  const { target, from, limit: size } = range.describe();
  const limit = range.endsLikeStream ? Infinity : size;
  const [path, descriptor] = typeof target === "string" ? [target, -1] : ["", target];
  const flags = (to.mode === undefined ? 0 : HAS_MODE | to.mode) | (to.createsPath ? CREATES_PATH : 0);
  const count = Math.min(limit, to.range?.describe().limit ?? Infinity);
  function convert(reply) {
    if (reply.length === 1) return reply[0];
    const [errno, fd, message, code, shown, syscall] = reply;
    // The executable has a file in its place.
    if (errno === ENOENT && shown === path && range.store.status())
      return range.read(bytes => writeLater(to, bytes.subarray(0, count)));
    const facts = [
      code && { code },
      (shown || path) && { path: shown || path },
      fd >= 0 && { fd },
      syscall && { syscall },
    ];
    throw Object.assign(new Error(message || "Failed to copy file"), ...facts, { errno });
  }
  return promised("copyBlob", newCall(WAITING, convert, to.file, path, descriptor, from, count, flags));
}

const HAD_READER =
  "ReadableStream has had a reader, and writing it to the file that it reads would empty the file. Read the file first, for example with `await file.bytes()`";
function writeStream(to, body) {
  const source = body.source();
  // Opening the file empties it.
  if (source.state === require("./readable").ERRORED) return Promise.reject(source.error);
  if (source.store?.hasContentOf(to.file)) {
    if (source.feed) return writeBody({ ...to, mode: undefined }, body, true);
    if (typeof to.file === "string") return Promise.reject(invalidState(HAD_READER));
  }
  return new Promise((resolve, reject) => {
    const { writerOf, StreamSink } = require("./sinks");
    const writer = withParents(to, () => writerOf(to.file, O_TRUNC, to.mode));
    body.take();
    new StreamSink(writer, resolve, reject).take(source);
  });
}
function writePart(to, { range, bytes }) {
  return range ? copyFile(to, range) : bytes.length ? writeLater(to, bytes) : writeNothing(to);
}
function writeBody(to, body, isOfMessage) {
  const { BLOB, STREAM, FAILED, alreadyUsed } = require("./body");
  if (body.isForeign) return IN_ENGINE;
  if (!body.isUsable) return Promise.reject(alreadyUsed("Body already used"));
  // What has been appended would be lost.
  if (isOfMessage && body.stream && body.source().store?.hasContentOf(to.file)) body.source().feed?.extendToEnd();
  if (isOfMessage) body.lift();
  const { kind } = body;
  if (kind === STREAM) return writeStream(to, body);
  const content = body.take();
  if (kind === FAILED) return Promise.reject(content);
  if (kind === BLOB) return writePart(to, content);
  if (!content?.length) return writeNothing(to);
  return writeLater(to, content);
}

/** To a path or a descriptor, which has a range if it is that of a Blob. */
function writeTo(file, range, data, createPath, mode) {
  if (file === undefined || isEmbedded(file) || typeof (createPath ?? true) !== "boolean") return IN_ENGINE;
  if (createPath && typeof range?.store.target === "number") return IN_ENGINE;
  if (mode != null && (typeof mode !== "number" || (mode & 0o777) !== mode)) return IN_ENGINE;
  const to = { file, range, createsPath: createPath ?? true, mode: mode ?? undefined };
  range?.store.forgetTime();
  const plain = typeof data === "string" ? data : bytesIn(data);
  if (plain !== undefined) return writeBytes(to, plain);
  if (typeof data === "number" || typeof data === "boolean") return writeLater(to, Buffer.from(`${data}`));
  if (!$isObject(data)) return IN_ENGINE;
  const part = partOf(Array.isArray(data) && !$prelude.partsOfProxy(data) ? new Blob(data) : data);
  if (part) return writePart(to, part);
  const source = $readableStateOf?.(data);
  source?.feed?.extendToEnd?.();
  const body = source ? require("./body").Body.ofSource(source, data) : require("./bodies").bodyOf(data);
  return body ? writeBody(to, body, !source) : IN_ENGINE;
}
const areOptions = x => x === undefined || typeof x === "object";

$provide("Bun.write", function write(destination, data = undefined, options = undefined) {
  const part = typeof destination === "object" ? partOf(destination) : undefined;
  const file = part ? part.range?.store.target : localFile(destination);
  if (file === undefined || !areOptions(options)) return $inEngine("Bun.write")(destination, data, options);
  const { createPath, mode } = $optionsIn(options ?? {});
  const result = writeTo(file, part?.range, data, createPath, mode);
  part?.range.forgetSize();
  return result === IN_ENGINE ? $inEngine("Bun.write")(destination, data, { createPath, mode }) : result;
});

function write(blob, data, options) {
  const part = partOf(blob);
  if (!part.range || data == null || !areOptions(options)) return IN_ENGINE;
  const { createPath, type } = $optionsIn(options ?? {});
  if (typeof (type ?? "") !== "string") return IN_ENGINE;
  const mime = type && require("./contents").typeOfScript(type);
  if (mime) part.typed(require("./contents").newType(mime.header, mime.header, mime.isCustom));
  const result = writeTo(part.range.store.target, part.range, data, createPath);
  return (part.range.forgetSize(), result);
}
function writer(blob, options) {
  const file = partOf(blob).range?.store.target;
  if (file === undefined || isEmbedded(file) || !areOptions(options)) return IN_ENGINE;
  const { FileSink, fileIn, writerOf } = require("./sinks");
  // Bun only checks it.
  fileIn(options);
  partOf(blob).range.forgetSize();
  return new FileSink(writerOf(file));
}
function unlink(blob) {
  const path = partOf(blob).range?.store.path;
  return path === undefined ? IN_ENGINE : binding.unlink(path);
}

module.exports = { write, writer, unlink };
