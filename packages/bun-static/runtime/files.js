// node:fs, for paths that are strings and the usual options.

/** As in `sys_file`. */
const FileCall = { OPEN: 0, CLOSE: 1, ACCESS: 2, MKDIR: 3, RMDIR: 4, UNLINK: 5, RENAME: 6, CHMOD: 7, TRUNCATE: 8 };
const [ENOENT, EFAULT, EEXIST, EINVAL] = [-2, -14, -17, -22];
const [O_DIRECTORY, FILE_ERRORS] = [__data.O_DIRECTORY, __data.errors.split("\n")];
/** As in `sys_status`. */
const [MODE_FIELD, SIZE_FIELD] = [1, 8];
const kindOfLastFile = () => $c_sys_status_field(MODE_FIELD) >> 12;
const FILE_KINDS = {
  isBlockDevice: 6,
  isCharacterDevice: 2,
  isDirectory: 4,
  isFIFO: 1,
  isFile: 8,
  isSocket: 12,
  isSymbolicLink: 10,
};

/** Whether something has been assigned to Object.prototype. Bun's native code takes no options from there. */
const isPolluted = () => false;
const mayInheritOptions = () => false;
/** Whether an object only has that key from there. */
const isAddition = (o, key) => false;
const FILE_OPTIONS = "encoding flag mode signal flush bigint throwIfNoEntry withFileTypes recursive force".split(" ");
const inheritsOptions = () => mayInheritOptions() && FILE_OPTIONS.some(key => key in Object.prototype);
/** Only the engine has the files of the executable, and only it tells inherited options from given ones. */
const isOnDisk = path =>
  typeof path === "string" &&
  !((__open || __mentions.embedded) && path.startsWith("/$" + "bunfs")) &&
  !(__open && inheritsOptions());
function throwFileError(errno, syscall, path, dest) {
  "use shared";
  "use rare";
  if (errno === EFAULT || dest?.includes("\0")) refuse("node:fs", "accessSync", dest?.includes("\0") ? dest : path);
  const meaning = FILE_ERRORS[-errno] || "UNKNOWN: unknown error";
  const error = new Error(`${meaning}, ${syscall}${path ? ` '${path}'` : ""}${path && dest ? ` -> '${dest}'` : ""}`);
  error.code = meaning.slice(0, meaning.indexOf(":"));
  if (path) error.path = path;
  if (dest) error.dest = dest;
  error.syscall = syscall;
  error.errno = errno;
  throw error;
}
const succeeded = (result, syscall, path, dest) => (result < 0 ? throwFileError(result, syscall, path, dest) : result);
const closeFile = fd => $c_sys_file(FileCall.CLOSE, "", "", fd | 0, 0);
function withFile(file, flags, syscall, use, mode = 0o666) {
  if (typeof file === "number") return use(file | 0);
  const fd = succeeded($c_sys_file(FileCall.OPEN, textOnly(file), "", flags, mode), syscall, textOnly(file));
  try {
    return use(fd);
  } finally {
    closeFile(fd);
  }
}
const isDescriptor = x => isUpTo(x, 2 ** 31);
const isOpenFile = x =>
  typeof x === "number" && isDescriptor(x) && !$c_sys_status(x | 0, "", 1) && kindOfLastFile() === FILE_KINDS.isFile;
// prettier-ignore
const openFlags = flag => flag === "r" ? 0 : flag === "r+" ? 2 : flag === "w" ? 0o1101 : flag === "w+" ? 0o1102 : flag === "wx" ? 0o1301 : flag === "a" ? 0o2101 : flag === "a+" ? 0o2102 : undefined;
const isKnownEncoding = name =>
  isUTF8(name) || isLatin1(name) || name === "hex" || name === "base64" || name === "ascii";
const encodingIn = options => ($is(options, "object") ? options.encoding : options);
const hasOnlyEncoding = options =>
  (encodingIn(options) == null || isKnownEncoding(encodingIn(options))) &&
  (!$is(options, "object") || (options.flag ?? options.mode ?? options.signal ?? options.flush) === undefined);
/** Whether too many bytes stay in the engine. Such a handle makes a closed program's work on the bytes of any file 3 to 12 times slower. */
function leavesBytes() {
  return __open || __leavesBytes;
}
function refuseLargeFile() {
  "use shared";
  "use rare";
  throw new RangeError(
    "Out of memory: text ends at 512 MB, and a file or a pipe at 2 GB unless the build is --without closed",
  );
}
const sizeOfFile = fd => ($c_sys_status(fd, "", 1) ? 0 : $c_sys_status_field(SIZE_FIELD));
/** Of a file that was just opened. */
function readText(fd) {
  "use shared";
  const size = sizeOfFile(fd);
  // The files of the kernel claim to have a page at most, and some of them change by being read.
  const text = size > 2 ** 16 && size < 2 ** 29 ? $c_sys_file_text(fd, size | 0) : undefined;
  if (text !== undefined) return text;
  const bytes = readAll(fd, size) ?? refuseLargeFile();
  return textOfBytes(bytes, 0, bytes.length, "utf8");
}
/** Undefined if no static buffer can be as large. */
function readAll(fd, size = sizeOfFile(fd)) {
  "use shared";
  if (size > (__leavesBytes ? 2 ** 29 : MAX_BYTES)) return;
  if (size > HUGE) needRoomForBytes(size);
  let bytes = $typed("Buffer", size >>> 0);
  const next = $typed("Buffer", 1);
  for (let length = 0, count; ; length = (length + count) >>> 0) {
    const isFull = length === bytes.length;
    count = isFull
      ? $c_sys_transfer(0, fd, next, 0, 1, -1)
      : $c_sys_transfer(0, fd, bytes, length, bytes.length - length, -1);
    if (!succeeded(count, "read")) return isFull ? bytes : resized(bytes, length);
    if (isFull) (bytes = resized(bytes, 2 * length + 8192))[length] = next[0];
  }
}
function resized(bytes, wanted) {
  const length = wanted > bytes.length ? $min(wanted, MAX_BYTES) : wanted;
  if (wanted > bytes.length && length <= bytes.length) refuseLargeFile();
  if (length > HUGE) needRoomForBytes(length);
  const out = $typed("Buffer", length >>> 0);
  return ($c_bytes_move(out, 0, bytes, 0, bytes.length), out);
}
/** A string has to be ASCII. */
function writeAll(fd, bytes) {
  if (typeof bytes === "string") return void succeeded($c_sys_write_text(fd, bytes), "write");
  for (let at = 0; at < bytes.length;)
    at = (at + succeeded($c_sys_transfer(1, fd, bytes, at, bytes.length - at, -1), "write")) >>> 0;
}
/** As in Bun, a file is cut afterwards. One that ext4 has seen emptied and written again goes to the disk when it is closed. */
const OVERWRITING = 0o101;
function overwrite(fd, bytes) {
  let length = 0;
  try {
    (writeAll(fd, bytes), (length = bytes.length));
  } finally {
    $c_sys_file(FileCall.TRUNCATE, "", "", fd, length);
  }
}
const fileFunction = name => __module("node:fs")[name];
const fileClass = name => fileFunction(name).prototype;
function lastStatus() {
  "use shared";
  const [s, field] = [$create($fold(fileClass, "Stats")), n => $c_sys_status_field(n)];
  [s.dev, s.ino, s.mode, s.nlink, s.uid, s.gid, s.rdev] = [
    field(0),
    field(7),
    field(1),
    field(2),
    field(3),
    field(4),
    field(5),
  ];
  [s.size, s.blksize, s.blocks] = [field(8), field(6), field(9)];
  [s.atimeMs, s.mtimeMs, s.ctimeMs, s.birthtimeMs] = [field(10), field(11), field(12), field(13)];
  return s;
}
for (const [name, kind] of Object.entries(FILE_KINDS)) {
  addMembers("node:fs.Stats.prototype", {
    [name]() {
      return ((this.mode >> 12) & 15) === kind;
    },
  });
  addMembers("node:fs.Dirent.prototype", {
    [name]() {
      return this.$$kindOfFile === kind;
    },
  });
}
for (const name of ["atime", "mtime", "ctime", "birthtime"]) {
  const [key, slot] = [`${name}Ms`, `$$dateOf${name}`];
  addMembers("node:fs.Stats.prototype", {
    get [name]() {
      return (this[slot] ??= new Date(+this[key]));
    },
    set [name](date) {
      this[slot] = date;
    },
  });
}
function newEntry(path, name, kind) {
  "use shared";
  const entry = $create($fold(fileClass, "Dirent"));
  [entry.name, entry.path, entry.parentPath] = [name, path, path];
  entry.$$kindOfFile = kind || ($c_sys_status(-1, `${path}/${name}`, 0) ? 0 : kindOfLastFile());
  return entry;
}
/** Returns the first one that it made. */
function makeDirectories(path, whole) {
  "use shared";
  const parent = path.slice(0, $max(path.lastIndexOf("/", beforeSlashes(path) - 1), 0));
  let result = $c_sys_file(FileCall.MKDIR, path, "", 0o777, 0);
  const first = result === ENOENT && parent ? makeDirectories(parent, whole) : undefined;
  if (result === ENOENT) result = $c_sys_file(FileCall.MKDIR, path, "", 0o777, 0);
  if (
    result === EEXIST &&
    (path !== whole || (!$c_sys_status(-1, path, 1) && kindOfLastFile() === FILE_KINDS.isDirectory))
  )
    return first;
  return (succeeded(result, "mkdir", whole), first ?? path);
}
const flagIn = (options, usual) => ($is(options, "object") && options.flag !== undefined ? options.flag : usual);
const modeIn = options => ($is(options, "object") && options.mode !== undefined ? options.mode : 0o666);
const writer = usual => [
  (path, data, options) =>
    isOnDisk(path) &&
    (typeof data === "string" || isBytes(data)) &&
    (hasOnlyEncoding(options) ||
      (usual === "w" &&
        $is(options, "object") &&
        isKnownEncoding(options.encoding ?? "utf8") &&
        (options.signal ?? options.flush) === undefined &&
        (openFlags(flagIn(options, usual)) & 3) === 1 &&
        isUpTo(modeIn(options), 0o777))),
  (path, data, options) => {
    const [flag, encoding] = [flagIn(options, usual) ?? usual, encodingIn(options)];
    const isPlain = typeof data === "string" && isUTF8(encoding ?? "utf8") && $c_str_is_plain(data);
    const bytes = isPlain ? data : bytesOf(data, encoding);
    const write = fd => (flag === "w" ? overwrite(fd, bytes) : writeAll(fd, bytes));
    withFile(
      path,
      flag === "w" ? OVERWRITING : openFlags(flag) | 0,
      "open",
      write,
      numberOnly(modeIn(options) ?? 0o666) | 0,
    );
  },
];
/** BigInts would spoil the types of a program that is inferred. */
const lastExactStatus = undefined;
const statter = (syscall, follows) => [
  (path, options) => isOnDisk(path) && (!options?.bigint || (!!lastExactStatus && options.bigint === true)),
  (path, options) => {
    const result = $c_sys_status(-1, textOnly(path), follows);
    if (options?.throwIfNoEntry === false && result === ENOENT) return;
    return (
      succeeded(result, syscall, textOnly(path)),
      lastExactStatus && options?.bigint ? lastExactStatus() : lastStatus()
    );
  },
];
const onName = (call, syscall) => [
  (path, options) => isOnDisk(path) && options === undefined,
  path => void succeeded($c_sys_file(call, textOnly(path), "", 0, 0), syscall, textOnly(path)),
];
const isRange = (bytes, from, count, position) =>
  isBytes(bytes) &&
  bytes.length > 0 &&
  isOffset(from, bytes.length) &&
  isUpTo(count, bytes.length - from) &&
  (position == null || isUpTo(position, 2 ** 31));
/** For each function: whether it takes these arguments, and what it does. */
const FILE_FUNCTIONS = {
  readFile: [
    (file, options) =>
      (isOnDisk(file) || ((file === 0 || isOpenFile(file)) && !(__open && inheritsOptions()))) &&
      hasOnlyEncoding(options),
    (file, options) => {
      const encoding = encodingIn(options);
      if (encoding != null && typeof file === "string" && isUTF8(encoding)) return withFile(file, 0, "open", readText);
      const bytes = withFile(file, 0, "open", readAll);
      if (!bytes)
        return encoding == null && leavesBytes()
          ? hostOnly(onBytes($fold(fileFunction, "readFileSync"), undefined, file))
          : refuseLargeFile();
      return encoding == null ? bytes : textOfBytes(bytes, 0, bytes.length, textOnly(encoding));
    },
  ],
  writeFile: writer("w"),
  appendFile: writer("a"),
  stat: statter("stat", 1),
  lstat: statter("lstat", 0),
  readdir: [
    (path, options) => isOnDisk(path) && isUTF8(encodingIn(options) ?? "utf8") && !options?.recursive,
    (path, options) => {
      const text = withFile(
        path,
        O_DIRECTORY,
        "scandir",
        fd => $c_sys_entries(fd) ?? throwFileError(-5, "scandir", textOnly(path)),
      );
      const out = [];
      for (const entry of text.split("/"))
        if (entry)
          $push(
            out,
            options?.withFileTypes
              ? newEntry(textOnly(path), entry.slice(1), entry.charCodeAt(0) - 65)
              : entry.slice(1),
          );
      return out;
    },
  ],
  mkdir: [
    (path, options) =>
      isOnDisk(path) &&
      (options === undefined ||
        (typeof options?.recursive === "boolean" && (options.mode === undefined || options.mode === 0o777))),
    (path, options) =>
      options?.recursive
        ? makeDirectories(textOnly(path), textOnly(path))
        : void succeeded($c_sys_file(FileCall.MKDIR, textOnly(path), "", 0o777, 0), "mkdir", textOnly(path)),
  ],
  readlink: [
    (path, options) => isOnDisk(path) && isUTF8(encodingIn(options) ?? "utf8"),
    path =>
      $c_sys_link(textOnly(path)) ??
      throwFileError($c_sys_status(-1, textOnly(path), 0) || EINVAL, "readlink", textOnly(path)),
  ],
  chmod: [
    (path, mode) => isOnDisk(path) && isUpTo(mode, 0o777),
    (path, mode) =>
      void succeeded($c_sys_file(FileCall.CHMOD, textOnly(path), "", mode | 0, 0), "chmod", textOnly(path)),
  ],
  rmdir: onName(FileCall.RMDIR, "rmdir"),
  unlink: onName(FileCall.UNLINK, "unlink"),
  access: [
    (path, mode = 0) => isOnDisk(path) && isUpTo(mode, 7),
    (path, mode) => (
      succeeded($c_sys_file(FileCall.ACCESS, textOnly(path), "", mode | 0, 0), "access", textOnly(path)),
      null
    ),
  ],
  rename: [
    (from, to) => isOnDisk(from) && isOnDisk(to),
    (from, to) =>
      void succeeded(
        $c_sys_file(FileCall.RENAME, textOnly(from), textOnly(to), 0, 0),
        "rename",
        textOnly(from),
        textOnly(to),
      ),
  ],
};
const SYNCHRONOUS_FILE_FUNCTIONS = {
  exists: [path => isOnDisk(path), path => !$c_sys_file(FileCall.ACCESS, textOnly(path), "", 0, 0)],
  realpath: [
    (path, options) => isOnDisk(path) && options === undefined,
    given => {
      // A ".." would take it out before the check that every call makes.
      if (textOnly(given).includes("\0")) throwFileError(EFAULT, "lstat", textOnly(given));
      const path = `/${absoluteParts(textOnly(given)).join("/")}`;
      return $c_sys_real_path(path) ?? throwFileError($c_sys_status(-1, path, 1), "lstat", textOnly(given));
    },
  ],
  open: [
    (path, flag = "r", mode = 0) => isOnDisk(path) && openFlags(flag) !== undefined && isUpTo(mode, 0o7777),
    (path, flag = "r", mode = 0o666) =>
      succeeded($c_sys_file(FileCall.OPEN, textOnly(path), "", openFlags(flag) | 0, mode | 0), "open", textOnly(path)),
  ],
  close: [fd => isDescriptor(fd) && fd > 2, fd => void succeeded(closeFile(fd), "close")],
  fstat: [
    (fd, options) => isDescriptor(fd) && (options === undefined || (!!lastExactStatus && options?.bigint === true)),
    (fd, options) => (
      succeeded($c_sys_status(fd | 0, "", 1), "fstat"),
      lastExactStatus && options ? lastExactStatus() : lastStatus()
    ),
  ],
  read: [
    (fd, bytes, ...rest) => isDescriptor(fd) && (rest.length ? isRange(bytes, ...rest) : isRange(bytes, 0, 0)),
    (fd, bytes, from, count, position) =>
      count === 0
        ? 0
        : succeeded(
            $c_sys_transfer(
              0,
              fd | 0,
              bytesOf(bytes),
              from >>> 0,
              (count ?? bytesOf(bytes).length) >>> 0,
              +(position ?? -1),
            ),
            "read",
          ),
  ],
  write: [
    (fd, data, ...rest) =>
      isDescriptor(fd) && (rest.length ? isRange(data, ...rest) : typeof data === "string" || isBytes(data)),
    (fd, data, from, count, position) => {
      const bytes = bytesOf(data);
      return succeeded(
        $c_sys_transfer(1, fd | 0, bytes, from >>> 0, (count ?? bytes.length) >>> 0, +(position ?? -1)),
        "write",
      );
    },
  ],
};
/** A copy of new bytes of the engine. */
function ownBytes(x, isForText) {
  const bytes = localBytes(hostOnly(x));
  return $is(bytes, "typed") ? bytes : (isForText ? __open : leavesBytes()) ? hostOnly(x) : refuseLargeFile();
}
// A result that may be anything would spoil the types of a closed program, even if the engine is never asked.
const textOrHandle = (x, options) =>
  isKnownEncoding(encodingIn(options)) || typeof x === "string" ? textOnly(x) : hostOnly(x);
/** If such a text could be any value, all that an open program makes of its lines would be dynamic. */
const asksForText = options =>
  (!$is(options, "object") || (Object.hasOwn(options, "encoding") && !$hasOwn(options, "$$primitive"))) &&
  isKnownEncoding(encodingIn(options)) &&
  hasOnlyEncoding(options);
const narrowerFor = name =>
  name === "readFile"
    ? (x, options) => (encodingIn(options) == null ? ownBytes(x) : textOrHandle(x, options))
    : /^(readlink|realpath)$/.test(name)
      ? (x, options) => (options === undefined ? textOnly(x) : textOrHandle(x, options))
      : /^([lf]?stat|readdir)$/.test(name)
        ? x => (x === undefined ? x : hostOnly(x))
        : /^(open|read|write)$/.test(name)
          ? x => numberOnly(x)
          : x => (typeof x === "string" || typeof x === "boolean" || x === null ? x : undefined);
for (const [name, [takes, run]] of Object.entries({ ...FILE_FUNCTIONS, ...SYNCHRONOUS_FILE_FUNCTIONS })) {
  const [key, narrow] = [`${name}Sync`, narrowerFor(name)];
  const refuser = name === "read" || name === "write" ? "closeSync" : key;
  HOST[`node:fs.${key}`] = function call(file, ...rest) {
    $runtimeOnly();
    if (file == null) return name === "exists" ? false : refuse("node:fs", refuser, file);
    // Spreading would mix the types of the path and the encoding.
    if (takes(file, ...rest)) return name === "readFile" ? run(file, rest[0]) : run(file, ...rest);
    if (!__open) return narrow(onBytes(call, undefined, file, ...rest), rest[0]);
    if (name === "readFile" && asksForText(rest[0]))
      return textOnly(forward(call, undefined, file, encodingIn(rest[0])));
    return forward(call, undefined, file, ...rest);
  };
}
/** For a server. `take` makes the value from the first result of a native. `inEngine` settles the promise if the file is unusual. */
function readOnThread(promise, path, encoding, take, inEngine) {
  const offer = isWellFormed(path) && nativeNumber(Native.fileOfferRead, path, encoding);
  if (!offer) return inEngine();
  const settled = (_, number) => {
    if (!number) return void inEngine();
    const size = callNative(Native.fileTakeRead, numberOnly(number)) ? $c_native_take_number(1) : 0;
    // A large file must not stay until the engine collects the follower, or until the next call of a native.
    const release = () =>
      void (size > 4096 && ((follower.$$onSettled = undefined), callNative(Native.fileTakeRead, 0)));
    let value;
    try {
      if (number === ENOENT) throwFileError(ENOENT, "open", path);
      if (size > HUGE) needRoom(size + 16);
      value = take();
    } catch (error) {
      if (__open) noteNativeRejection(promise, error);
      return (release(), settleNow(promise, false, error));
    }
    // As in followInEngine.
    if ((release(), __open)) settleNow(promise, true, value);
    else ($store(promise, "value", value), settleNow(promise, true));
  };
  const follower = sendFollower(hostOnly(engine("offered", offer)), settled, false);
  return promise;
}
function takeBytesOfFile() {
  const bytes = $typed("Buffer", $c_native_take_number(1) >>> 0);
  return ($c_native_take_bytes(0, bytes), bytes);
}
function readForServer(readFile, path, encoding) {
  const promise = newPromise();
  const take = () => (encoding == null ? takeBytesOfFile() : textOnly($c_native_take_text(0)));
  const narrow = x => (encoding == null ? ownBytes(x) : textOnly(x));
  const inEngine = () => followInEngine(promise, hostOnly(forward(readFile, undefined, path, encoding)), narrow, false);
  return readOnThread(promise, path, encoding == null ? "buffer" : textOnly(encoding), take, inEngine);
}
// Until the engine leads, there is no other input to wait for, so these do the work at once and only answer later.
const mayBlock = path =>
  typeof path !== "string" ||
  (!$c_sys_status(-1, path, 1) &&
    kindOfLastFile() !== FILE_KINDS.isFile &&
    kindOfLastFile() !== FILE_KINDS.isDirectory);
for (const [name, [takes, run]] of Object.entries(FILE_FUNCTIONS)) {
  const [opens, narrow] = [name.endsWith("File"), narrowerFor(name)];
  HOST[`node:fs/promises.${name}`] = function call(path, ...rest) {
    "use list";
    if (($runtimeOnly(), engineLeads || !takes(path, ...rest) || (opens && mayBlock(path)))) {
      if (__mixed && !__open && name === "readFile" && isOnDisk(path) && engineLeads && $c_host_has_server())
        if ((rest[0] == null || typeof rest[0] === "string" || $is(rest[0], "object")) && hasOnlyEncoding(rest[0]))
          return readForServer(call, textOnly(path), encodingIn(rest[0]));
      const promise = fallBack(call, undefined, path, ...rest);
      if (__open && (name !== "readFile" || rest.length)) return promise;
      return followInEngine(newPromise(), hostOnly(promise), x => narrow(x, rest[0]), false);
    }
    try {
      return afterTask(run(path, rest[0], rest[1]));
    } catch (error) {
      const promise = afterTask().then(() => {
        if (__open) noteNativeRejection(promise, error);
        throw error;
      });
      return promise;
    }
  };
}
HOST["node:fs"] = {
  get promises() {
    return __module("node:fs/promises");
  },
};
