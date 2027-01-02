// Bun.write, and the methods of a Blob that change its file, as write_file_internal in Blob.rs.

const { WAITING, binding, moving, newCall, start } = require("./files");
const { IN_ENGINE, bytesIn, callInEngine, piecesOf } = require("./interfaces");
const { Store, errorOfBlob, localFile } = require("./bunfile");
const { Blob, partOf, forgetSize } = require("./blobs");

const [EPERM, ENOENT, O_WRONLY, O_CREAT, O_TRUNC, O_NONBLOCK] = [-1, -2, 1, 0o100, 0o1000, 0o4000];
const [FIFO, REGULAR] = [1, 8];
/** Bun writes less than this before it returns. */
const AT_ONCE = 2 ** 18;
const promised = (name, call) => new Promise((resolve, reject) => start(name, call, resolve, reject));
const isEmbedded = file => typeof file === "string" && file.startsWith("/$" + "bunfs");

/** Of bytes that only the engine has room for. Its Bun.write would copy all of them first. */
async function writeInPieces(to, bytes) {
  const open = () => binding.openSync(to.file, O_WRONLY | O_CREAT | O_TRUNC | O_NONBLOCK, 0o666);
  const fd = typeof to.file === "number" ? to.file : withParents(to, open);
  try {
    for (const piece of piecesOf(bytes)) await writeLater({ ...to, file: fd }, piece);
    return bytes.length;
  } finally {
    if (fd !== to.file) binding.closeSync(fd);
  }
}
function writeLater(to, data, before = 0) {
  const { file, range, createsPath } = to;
  if ($prelude.isHost(data)) return writeInPieces(to, data);
  // Only the engine has room for so many bytes.
  if (typeof data === "string" && $isHugeText(data))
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
  let [count, opened] = [0, undefined];
  if (data.length < AT_ONCE && !range?.from && range?.store.kind !== REGULAR) {
    const reply = $sys.fileCall("writeBlob", file, bytes);
    const errno = reply.pop();
    if ($prelude.mayOpenAgain(errno)) return writeBytes(to, data);
    if (errno && errno !== ENOENT)
      return Promise.reject(require("./errors").systemError(errno, reply[0], typeof file === "string" && file));
    if (!errno && (count = reply[0]) === bytes.length) return Promise.resolve(count);
    if (!errno) opened = reply[1];
  }
  if (count === bytes.length) return writeNothing(to);
  const rest = bytes === data ? Buffer.from(bytes.subarray(count)) : bytes.subarray(count);
  if (opened === undefined) return writeLater(to, rest, count);
  return writeLater({ ...to, file: opened }, rest, count).finally(() => binding.closeSync(opened));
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
const [HAS_MODE, CREATES_PATH, KNOWN_KIND] = [0o1000, 0o2000, 0o170000];
function copyFile(to, range) {
  const { target, from, limit } = range.describe(true);
  const [path, descriptor] = typeof target === "string" ? [target, -1] : ["", target];
  const flags =
    (to.mode === undefined ? 0 : HAS_MODE | to.mode) |
    (to.createsPath ? CREATES_PATH : 0) |
    (to.range?.store.mode & KNOWN_KIND);
  const count = Math.min(limit, to.range?.isSlice ? to.range.sizeOfRead : Infinity);
  function convert(reply) {
    if (reply.length === 1) return reply[0];
    const [errno, , , , shown] = reply;
    // The executable has a file in its place.
    if (errno === ENOENT && shown === path && range.store.status())
      return range.read(bytes => writeLater(to, bytes.subarray(0, count)));
    reply[2] ||= "Failed to copy file";
    throw errorOfBlob(reply, path);
  }
  return promised("copyBlob", newCall(WAITING, convert, to.file, path, descriptor, from, count, flags));
}

/** Whether a stream has yet to read the file, and writing to that would lose something. */
function readsDestination(source, file) {
  const read = (source.feed ?? source.onCancel)?.statusOfFile?.();
  const written = read?.kind === REGULAR && new Store(file).status();
  // The first two are the device and the inode.
  if (!written || !read.reply[1] || [0, 1].some(n => read.reply[n] !== written.reply[n])) return false;
  try {
    return (
      typeof file === "number" ||
      (written.size > 0 && !binding.closeSync(binding.openSync(file, O_WRONLY | O_NONBLOCK)))
    );
  } catch {
    return false;
  }
}
function writeStream(to, body, message) {
  const { ERRORED, refusal } = require("./readable");
  const source = body.source();
  source.origin?.showFailure();
  if (source.state === ERRORED) return Promise.reject(source.error);
  if (readsDestination(source, to.file)) {
    if (source.feed)
      return (source.feed.extendToEnd(), body.lift(), writePart({ ...to, mode: undefined }, body.take()));
    if (typeof to.file === "string")
      return refusal(
        "ReadableStream has had a reader, and writing it to the file that it reads would empty the file. Read the file first, for example with `await file.bytes()`",
      );
  }
  return new Promise((resolve, reject) => {
    const { writerOf, StreamSink } = require("./sinks");
    const writer = withParents(to, () => writerOf(to.file, O_TRUNC, to.mode));
    (source.feed?.extendToEnd?.(), body.take());
    if (message && require("./bodies").stateOfResponse(message)?.url) source.origin?.noteWrite?.();
    new StreamSink(writer, resolve, reject).take(source);
  });
}
function writePart(to, { range, bytes }) {
  return range ? copyFile(to, range) : bytes.length ? writeLater(to, bytes) : writeNothing(to);
}
function writeBody(to, body, message) {
  const { BLOB, STREAM, FAILED, alreadyUsed } = require("./body");
  if (body.isForeign) return IN_ENGINE;
  if (!body.isUsable) return Promise.reject(alreadyUsed("Body already used"));
  if (message) body.lift();
  const { kind } = body;
  if (kind === STREAM) return writeStream(to, body, message);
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
  const body = source ? require("./body").Body.ofSource(source, data) : require("./bodies").bodyOf(data);
  return body ? writeBody(to, body, source ? undefined : data) : IN_ENGINE;
}
const areOptions = x => x === undefined || typeof x === "object";

function writeAnywhere(destination, data, options) {
  const part = typeof destination === "object" ? partOf(destination) : undefined;
  const file = part ? part.range?.store.target : localFile(destination);
  if (file === undefined || !areOptions(options)) return $inEngine("Bun.write")(destination, data, options);
  const { createPath, mode } = $optionsIn(options ?? {});
  const result = writeTo(file, part?.range, data, createPath, mode);
  return result === IN_ENGINE ? $inEngine("Bun.write")(destination, data, { createPath, mode }) : result;
}
$provide("Bun.write", function write(destination, data = undefined, options = undefined) {
  const result = writeAnywhere(destination, data, options);
  return (forgetSize(destination), result);
});

function write(blob, ...args) {
  let result = writeToBlob(blob, ...args);
  if (result === IN_ENGINE) result = callInEngine("Blob", "write", blob, args);
  return (forgetSize(blob), result);
}
function writeToBlob(blob, data, options) {
  const part = partOf(blob);
  if (!part.range || data == null || !areOptions(options)) return IN_ENGINE;
  const { createPath, type } = $optionsIn(options ?? {});
  if (typeof (type ?? "") !== "string") return IN_ENGINE;
  const mime = type && require("./contents").typeOfScript(type);
  if (mime) part.typed(require("./contents").newType(mime.header, mime.header, mime.isCustom));
  return writeTo(part.range.store.target, part.range, data, createPath);
}
function writer(blob, options) {
  forgetSize(blob);
  const file = partOf(blob).range?.store.target;
  if (file === undefined || isEmbedded(file) || !areOptions(options)) return IN_ENGINE;
  const { FileSink, fileIn, writerOf } = require("./sinks");
  // Bun only checks it.
  fileIn(options);
  return new FileSink(writerOf(file));
}
function unlink(blob) {
  const path = partOf(blob).range?.store.path;
  return path === undefined ? IN_ENGINE : binding.unlink(path);
}

module.exports = { write, writer, unlink };
