// Reading the whole of Bun.file or Bun.stdin, and Bun.write. For any other member, the engine makes its own file.
// Spelled, without the system library: ^(?![^]*(\bstructuredClone\b|[dD]eep(Strict)?Equal|\bBlob\.prototype\b|s3:|S3))[^]*\bBun\.(file|write|stdin|argv)\b

const isPlainPath = path =>
  isOnDisk(path) &&
  path.length > 0 &&
  path.length < 1024 &&
  !path.includes("://") &&
  !path.includes("\0") &&
  isWellFormed(textOnly(path));
const blobPrototype = () => Blob.prototype;
function newFile(path) {
  "use shared";
  const file = $create($fold(blobPrototype));
  return ((file.$$isCopied = true), (file.$$file = path), file);
}
const fileIn = blob => ($is(blob, "object") && !$is(blob, "host") ? blob.$$file : undefined);
/** 0 if there is none. */
const kindOfPath = path => ($c_sys_status(-1, path, 1) ? 0 : kindOfLastFile());
/** As in Bun, a file keeps the size that it had when that was first asked for, and goes on existing. */
function examine(file, isForSize) {
  "use shared";
  if ((isForSize ? file.$$fileSize : file.$$seenSize) !== undefined) return FILE_KINDS.isFile;
  const kind = kindOfPath(textOnly(file.$$file));
  if (kind === FILE_KINDS.isFile) file.$$seenSize = $c_sys_status_field(SIZE_FIELD);
  if (isForSize && (kind === FILE_KINDS.isFile || !kind)) file.$$fileSize = file.$$seenSize ?? 0;
  return kind;
}
/** Both end when the program writes to it. */
function forgetSize(file) {
  if ($is(file, "object") && !$is(file, "host") && file.$$file !== undefined)
    file.$$seenSize = file.$$fileSize = undefined;
}
function readInput() {
  "use shared";
  let bytes = $typed("Buffer", 65536);
  for (let length = 0; ;) {
    const count = $c_sys_transfer(0, 0, bytes, length, bytes.length - length, -1);
    if (count === EAGAIN) $c_sys_sleep(1);
    else if (!succeeded(count, "read")) return resized(bytes, length);
    else if ((length = (length + count) >>> 0) === bytes.length) bytes = resized(bytes, 2 * length);
  }
}
/** Undefined if that fails or takes long. */
function readSmall(path, takesText) {
  "use shared";
  try {
    if (
      kindOfPath(path) === FILE_KINDS.isFile &&
      $c_sys_status_field(SIZE_FIELD) < (engineLeads ? 2 ** 20 : __leavesBytes ? 2 ** 29 : MAX_BYTES)
    )
      return (takesText ? readLongText(path) : undefined) ?? withFile(path, 0, "open", readAll);
  } catch {}
}
/** Of a long file, without holding its bytes too. Undefined if it may start with a byte order mark. */
function readLongText(path) {
  "use shared";
  const size = $c_sys_status_field(SIZE_FIELD);
  if (size < 2 ** 20 || size >= TOO_LONG) return;
  const first = $typed("Buffer", 1);
  const isPlain = fd => $c_sys_transfer(0, fd, first, 0, 1, 0) === 1 && first[0] < 0xef;
  return withFile(path, 0, "open", fd => (isPlain(fd) ? $c_sys_file_text(fd, size | 0) : undefined));
}
/** Of the files that have been read at once, and wait for a task to settle their promises. */
let bytesReadAhead = 0;
/** The rest of a burst is left to the threads. Their copies take less time than ever more fresh memory. */
const mayReadAhead = () =>
  bytesReadAhead < 2 ** 22 || (bytesReadAhead < 2 ** 25 && nativeNumber(Native.fileBurstFits, bytesReadAhead) === 1);
/** Undefined unless the kernel has all of it in memory. */
function readCached(path) {
  "use shared";
  const fd = isPlainPath(path) && mayReadAhead() ? $c_sys_open_cached(path) : -1;
  if (fd >= 0) return cachedBytes(fd);
}
/** The second function, if any, makes the same of a text as the first would of its bytes. */
const reader = (convert, convertText) =>
  function read() {
    if (($runtimeOnly(), $is(this, "host") || !$is(this, "object"))) return forward(read, this);
    const file = this.$$file ?? badReceiver();
    const promise = newPromise();
    const narrow = x => convert(ownBytes(x, !!convertText));
    const inEngine = () => followInEngine(promise, hostOnly(onBytes(readBytes, this)), narrow, false);
    const settleWith = make => {
      try {
        fulfill(promise, make());
      } catch (error) {
        if (__open) noteNativeRejection(promise, error);
        rejectPromise(promise, error);
      }
    };
    if (!inlinesFiles() && typeof file === "string" && isPlainPath(file) && !(engineLeads && $c_host_has_server())) {
      const fail = rejecterOf(promise);
      try {
        const takeText = convertText && (text => answerLater(() => settleWith(() => convertText(text))));
        readWhole(file, true, fail, inEngine, bytes => answerLater(() => settleWith(() => convert(bytes))), takeText);
      } catch (error) {
        fail(error);
      }
      return promise;
    }
    // All the clients of a server would wait for a slow disk.
    const mustNotWait = !inlinesFiles() || (engineLeads && $c_host_is_serving());
    const bytes =
      typeof file !== "string" ? undefined : mustNotWait ? readCached(file) : readSmall(file, !!convertText);
    const take = endCopy => {
      const text = $c_native_take_read_text();
      if (convertText && text) return (endCopy(), convertText(text));
      const copy = takeBytesOfFile();
      return (endCopy(), convert(copy));
    };
    if (
      typeof file === "string" &&
      !bytes &&
      (mustNotWait || !isPlainPath(file) || $c_sys_status(-1, file, 1) !== ENOENT)
    )
      return engineLeads && isPlainPath(file) && $c_host_has_server()
        ? readOnThread(promise, textOnly(file), convertText ? "text" : "buffer", take, inEngine)
        : inEngine();
    const size = bytes?.length ?? 0;
    bytesReadAhead += size;
    const finish = () => {
      bytesReadAhead -= size;
      if (file === 0 && (engineLeads || timeouts.length + immediates.length + waitingTasks.length + lateFileJobs > 0))
        return void inEngine();
      settleWith(() =>
        typeof bytes === "string"
          ? convertText?.(bytes)
          : convert(bytes ?? (typeof file === "string" ? throwFileError(ENOENT, "open", file) : readInput())),
      );
    };
    return (soon(finish), promise);
  };
const textOf = bytes =>
  textOnly(
    bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xfe
      ? bytes.toString("utf16le", 2)
      : bytes.toString("utf8", bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0),
  );
const readBytes = reader(bytes => new Uint8Array(bytes.buffer));
/** The program may go on to change them. */
const copyToWrite = bytes => resized(bytes, bytes.length);
/** The engine gets what is not a regular file. */
function writeOnThread(write, path, data) {
  const [promise, size] = [newPromise(), data.length];
  const receive = replyTaker(rejecterOf(promise), () => answerLater(() => fulfill(promise, size)));
  startChange("writeRegular", path, data, 0, 0, count => {
    if (errnoOfReply(count) !== EINVAL) return receive(count);
    followInEngine(promise, hostOnly(forward(write, undefined, path, data)), x => numberOnly(x), false);
  });
  return promise;
}

if (__mixed) {
  classOfFiles = () => Blob;
  provide("Blob.prototype", {
    bytes: readBytes,
    arrayBuffer: reader(bytes => bytes.buffer),
    text: reader(textOf, text => text),
    json: reader(
      bytes => {
        const text = textOf(bytes);
        if (!text && bytes[0] !== 0xff) throw new SyntaxError("Unexpected end of JSON input");
        return JSON.parse(text);
      },
      text => JSON.parse(text),
    ),
    exists: function exists() {
      const file = ($runtimeOnly(), fileIn(this));
      if (typeof file !== "string" || !isPlainPath(file))
        return followInEngine(newPromise(), hostOnly(onBytes(exists, this)), x => !!x, false);
      const kind = examine(this, false);
      return Promise.resolve(kind === FILE_KINDS.isFile || kind === FILE_KINDS.isFIFO);
    },
    write: function write(data, options) {
      const result = ($runtimeOnly(), hostOnly(forward(write, this, data, options)));
      return (forgetSize(this), result);
    },
    writer: function writer(options) {
      return ($runtimeOnly(), forgetSize(this), hostOnly(forward(writer, this, options)));
    },
  });
  addMembers("Blob.prototype", {
    get size() {
      const file = ($runtimeOnly(), fileIn(this));
      const size = isPlainPath(file) && !$is(this, "host") ? (examine(this, true), this.$$fileSize) : undefined;
      return numberOnly(size ?? onBytes(Reflect.get, undefined, Blob.prototype, "size", this));
    },
  });
  addUnlisted("Blob.prototype", "$$send", function () {
    "use reserve";
    sendCopy("file", this.$$file, this.$$fileSize, this.$$hasCrossed);
    this.$$hasCrossed = true;
  });
  let input;
  addMembers("Bun", {
    get stdin() {
      return ($runtimeOnly(), (input ??= newFile(0)));
    },
    get argv() {
      return process.argv;
    },
  });
  provide("Bun", {
    file: function file(path, options) {
      $runtimeOnly();
      // The engine words the error. For all that inference knows, an argument of the program may be one of these, and a file of the engine would spoil the types of what is read.
      if (path == null || typeof path === "boolean" || $is(path, "array"))
        throw forward(file, undefined, path, options);
      if (typeof path !== "string" || options !== undefined) return hostOnly(forward(file, undefined, path, options));
      // The engine may refuse it.
      if (!isPlainPath(path)) onBytes(file, undefined, path);
      return newFile(path);
    },
    write: function write(path, data, options) {
      const isUsual = ($runtimeOnly(), isPlainPath(path) && options === undefined);
      if (
        isUsual &&
        (typeof data === "string" || ($is(data, "typed") && isBytes(data))) &&
        data.length &&
        !engineLeads
      ) {
        // Bun writes fewer at once too.
        if (!inlinesFiles() && data.length >= 2 ** 18)
          return writeOnThread(
            write,
            textOnly(path),
            typeof data === "string" ? dataToWrite(data) : copyToWrite(bytesOf(data)),
          );
        const bytes = bytesOf(data);
        const fd = mayBlock(path) ? -1 : $c_sys_file(FileCall.OPEN, textOnly(path), "", OVERWRITING, 0o664);
        try {
          if (fd >= 0) return (overwrite(fd, bytes), Promise.resolve(bytes.length));
        } catch {
          // The engine words it.
        } finally {
          if (fd >= 0) closeFile(fd);
        }
      }
      const result = hostOnly(forward(write, undefined, path, data, options));
      return (forgetSize(path), result);
    },
  });
}
