// Hardcoded module "node:wasi"
// HUGE thanks to:
// - @williamstein and https://github.com/sagemathinc/cowasm/tree/main/core/wasi-js
// - @syrusakbary for wasmer-js https://github.com/wasmerio/wasmer-js
// - Gus Caplan for node-wasi https://github.com/devsnek/node-wasi
//
// Eventually we will implement this in native code, but this is just a quick hack to get WASI working.

const {
  validateArray,
  validateBoolean,
  validateFunction,
  validateInt32,
  validateObject,
  validateString,
} = require("internal/validators");
const { emitExperimentalWarning, kEmptyObject, readOption } = require("internal/shared");

const nodeFsConstants: typeof $processBindingConstants.fs & { O_RSYNC?: number } = $processBindingConstants.fs;
const fillRandom = $bindgen("CryptoInternals.bind.ts", "fillRandom");

/** The calls of `realPathBinding` that follow no symbolic link. */
type RealPathFs = Pick<
  $BunModules["node:fs"],
  `${"link" | "lstat" | "mkdir" | "open" | "readdir" | "readlink" | "rename" | "rmdir" | "symlink" | "unlink" | "utimes"}Sync`
>;
const realPathBinding = $bindgen("node_fs_binding.bind.ts", "realPathBinding") as unknown as RealPathFs;

interface WASIBindings {
  hrtime: () => bigint;
  exit: (code: number) => void;
  kill: (signal: string) => void;
  randomFillSync: <T extends ArrayBufferView>(array: T) => T;
  isTTY: (fd: number) => boolean;
  fs: $BunModules["node:fs"];
  path: $BunModules["node:path"];
}

interface WASIConfig {
  version?: string;
  args?: unknown[];
  env?: Record<string, unknown>;
  preopens?: Record<string, unknown>;
  stdin?: number;
  stdout?: number;
  stderr?: number;
  returnOnExit?: boolean;
  bindings?: WASIBindings;
  sleep?: (ms: number) => void;
  getStdin?: () => Buffer | undefined;
  sendStdout?: (data: Uint8Array) => void;
  sendStderr?: (data: Uint8Array) => void;
}

/** What the `wasiImport` functions catch: a `WASIError`, or a `node:fs` error (possibly chained through `prev`). */
interface WASICaughtError {
  code?: unknown;
  prev?: WASICaughtError | null;
}

interface WASIFileDescriptor {
  real: number;
  filetype?: number;
  rights: { base: bigint; inheriting: bigint };
  /** Without symbolic links when it was opened. The guest can put one in its place, so it is not resolved again. */
  path: string;
  fakePath?: string;
  offset?: bigint;
}

class WASIError extends Error {
  declare errno: number;

  constructor(errno: number) {
    super();
    this.errno = errno;
    Object.setPrototypeOf(this, WASIError.prototype);
  }
}

const WASI_ESUCCESS = 0;
const WASI_E2BIG = 1;
const WASI_EACCES = 2;
const WASI_EADDRINUSE = 3;
const WASI_EADDRNOTAVAIL = 4;
const WASI_EAFNOSUPPORT = 5;
const WASI_EAGAIN = 6;
const WASI_EALREADY = 7;
const WASI_EBADF = 8;
const WASI_EBADMSG = 9;
const WASI_EBUSY = 10;
const WASI_ECANCELED = 11;
const WASI_ECHILD = 12;
const WASI_ECONNABORTED = 13;
const WASI_ECONNREFUSED = 14;
const WASI_ECONNRESET = 15;
const WASI_EDEADLK = 16;
const WASI_EDESTADDRREQ = 17;
const WASI_EDOM = 18;
const WASI_EDQUOT = 19;
const WASI_EEXIST = 20;
const WASI_EFAULT = 21;
const WASI_EFBIG = 22;
const WASI_EHOSTUNREACH = 23;
const WASI_EIDRM = 24;
const WASI_EILSEQ = 25;
const WASI_EINPROGRESS = 26;
const WASI_EINTR = 27;
const WASI_EINVAL = 28;
const WASI_EIO = 29;
const WASI_EISCONN = 30;
const WASI_EISDIR = 31;
const WASI_ELOOP = 32;
const WASI_EMFILE = 33;
const WASI_EMLINK = 34;
const WASI_EMSGSIZE = 35;
const WASI_EMULTIHOP = 36;
const WASI_ENAMETOOLONG = 37;
const WASI_ENETDOWN = 38;
const WASI_ENETRESET = 39;
const WASI_ENETUNREACH = 40;
const WASI_ENFILE = 41;
const WASI_ENOBUFS = 42;
const WASI_ENODEV = 43;
const WASI_ENOENT = 44;
const WASI_ENOEXEC = 45;
const WASI_ENOLCK = 46;
const WASI_ENOLINK = 47;
const WASI_ENOMEM = 48;
const WASI_ENOMSG = 49;
const WASI_ENOPROTOOPT = 50;
const WASI_ENOSPC = 51;
const WASI_ENOSYS = 52;
const WASI_ENOTCONN = 53;
const WASI_ENOTDIR = 54;
const WASI_ENOTEMPTY = 55;
const WASI_ENOTRECOVERABLE = 56;
const WASI_ENOTSOCK = 57;
const WASI_ENOTSUP = 58;
const WASI_ENOTTY = 59;
const WASI_ENXIO = 60;
const WASI_EOVERFLOW = 61;
const WASI_EOWNERDEAD = 62;
const WASI_EPERM = 63;
const WASI_EPIPE = 64;
const WASI_EPROTO = 65;
const WASI_EPROTONOSUPPORT = 66;
const WASI_EPROTOTYPE = 67;
const WASI_ERANGE = 68;
const WASI_EROFS = 69;
const WASI_ESPIPE = 70;
const WASI_ESRCH = 71;
const WASI_ESTALE = 72;
const WASI_ETIMEDOUT = 73;
const WASI_ETXTBSY = 74;
const WASI_EXDEV = 75;
const WASI_ENOTCAPABLE = 76;
const WASI_SIGABRT = 0;
const WASI_SIGALRM = 1;
const WASI_SIGBUS = 2;
const WASI_SIGCHLD = 3;
const WASI_SIGCONT = 4;
const WASI_SIGFPE = 5;
const WASI_SIGHUP = 6;
const WASI_SIGILL = 7;
const WASI_SIGINT = 8;
const WASI_SIGKILL = 9;
const WASI_SIGPIPE = 10;
const WASI_SIGQUIT = 11;
const WASI_SIGSEGV = 12;
const WASI_SIGSTOP = 13;
const WASI_SIGTERM = 14;
const WASI_SIGTRAP = 15;
const WASI_SIGTSTP = 16;
const WASI_SIGTTIN = 17;
const WASI_SIGTTOU = 18;
const WASI_SIGURG = 19;
const WASI_SIGUSR1 = 20;
const WASI_SIGUSR2 = 21;
const WASI_SIGVTALRM = 22;
const WASI_SIGXCPU = 23;
const WASI_SIGXFSZ = 24;
const WASI_FILETYPE_UNKNOWN = 0;
const WASI_FILETYPE_BLOCK_DEVICE = 1;
const WASI_FILETYPE_CHARACTER_DEVICE = 2;
const WASI_FILETYPE_DIRECTORY = 3;
const WASI_FILETYPE_REGULAR_FILE = 4;
const WASI_FILETYPE_SOCKET_STREAM = 6;
const WASI_FILETYPE_SYMBOLIC_LINK = 7;
const WASI_FDFLAG_APPEND = 1;
const WASI_FDFLAG_DSYNC = 2;
const WASI_FDFLAG_NONBLOCK = 4;
const WASI_FDFLAG_RSYNC = 8;
const WASI_FDFLAG_SYNC = 16;
const WASI_RIGHT_FD_DATASYNC = BigInt(1);
const WASI_RIGHT_FD_READ = BigInt(2);
const WASI_RIGHT_FD_SEEK = BigInt(4);
const WASI_RIGHT_FD_FDSTAT_SET_FLAGS = BigInt(8);
const WASI_RIGHT_FD_SYNC = BigInt(16);
const WASI_RIGHT_FD_TELL = BigInt(32);
const WASI_RIGHT_FD_WRITE = BigInt(64);
const WASI_RIGHT_FD_ADVISE = BigInt(128);
const WASI_RIGHT_FD_ALLOCATE = BigInt(256);
const WASI_RIGHT_PATH_CREATE_DIRECTORY = BigInt(512);
const WASI_RIGHT_PATH_CREATE_FILE = BigInt(1024);
const WASI_RIGHT_PATH_LINK_SOURCE = BigInt(2048);
const WASI_RIGHT_PATH_LINK_TARGET = BigInt(4096);
const WASI_RIGHT_PATH_OPEN = BigInt(8192);
const WASI_RIGHT_FD_READDIR = BigInt(16384);
const WASI_RIGHT_PATH_READLINK = BigInt(32768);
const WASI_RIGHT_PATH_RENAME_SOURCE = BigInt(65536);
const WASI_RIGHT_PATH_RENAME_TARGET = BigInt(131072);
const WASI_RIGHT_PATH_FILESTAT_GET = BigInt(262144);
const WASI_RIGHT_PATH_FILESTAT_SET_SIZE = BigInt(524288);
const WASI_RIGHT_PATH_FILESTAT_SET_TIMES = BigInt(1048576);
const WASI_RIGHT_FD_FILESTAT_GET = BigInt(2097152);
const WASI_RIGHT_FD_FILESTAT_SET_SIZE = BigInt(4194304);
const WASI_RIGHT_FD_FILESTAT_SET_TIMES = BigInt(8388608);
const WASI_RIGHT_PATH_SYMLINK = BigInt(16777216);
const WASI_RIGHT_PATH_REMOVE_DIRECTORY = BigInt(33554432);
const WASI_RIGHT_PATH_UNLINK_FILE = BigInt(67108864);
const WASI_SUBSCRIPTION_CLOCK_ABSTIME = 1;
const WASI_EVENT_FD_READWRITE_HANGUP = 1;
const WASI_RIGHT_POLL_FD_READWRITE = BigInt(134217728);
const WASI_RIGHT_SOCK_SHUTDOWN = BigInt(268435456);
const RIGHTS_ALL =
  WASI_RIGHT_FD_DATASYNC |
  WASI_RIGHT_FD_READ |
  WASI_RIGHT_FD_SEEK |
  WASI_RIGHT_FD_FDSTAT_SET_FLAGS |
  WASI_RIGHT_FD_SYNC |
  WASI_RIGHT_FD_TELL |
  WASI_RIGHT_FD_WRITE |
  WASI_RIGHT_FD_ADVISE |
  WASI_RIGHT_FD_ALLOCATE |
  WASI_RIGHT_PATH_CREATE_DIRECTORY |
  WASI_RIGHT_PATH_CREATE_FILE |
  WASI_RIGHT_PATH_LINK_SOURCE |
  WASI_RIGHT_PATH_LINK_TARGET |
  WASI_RIGHT_PATH_OPEN |
  WASI_RIGHT_FD_READDIR |
  WASI_RIGHT_PATH_READLINK |
  WASI_RIGHT_PATH_RENAME_SOURCE |
  WASI_RIGHT_PATH_RENAME_TARGET |
  WASI_RIGHT_PATH_FILESTAT_GET |
  WASI_RIGHT_PATH_FILESTAT_SET_SIZE |
  WASI_RIGHT_PATH_FILESTAT_SET_TIMES |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_FD_FILESTAT_SET_TIMES |
  WASI_RIGHT_FD_FILESTAT_SET_SIZE |
  WASI_RIGHT_PATH_SYMLINK |
  WASI_RIGHT_PATH_UNLINK_FILE |
  WASI_RIGHT_PATH_REMOVE_DIRECTORY |
  WASI_RIGHT_POLL_FD_READWRITE |
  WASI_RIGHT_SOCK_SHUTDOWN;
const RIGHTS_BLOCK_DEVICE_BASE = RIGHTS_ALL;
const RIGHTS_BLOCK_DEVICE_INHERITING = RIGHTS_ALL;
const RIGHTS_CHARACTER_DEVICE_BASE = RIGHTS_ALL;
const RIGHTS_CHARACTER_DEVICE_INHERITING = RIGHTS_ALL;
const RIGHTS_REGULAR_FILE_BASE =
  WASI_RIGHT_FD_DATASYNC |
  WASI_RIGHT_FD_READ |
  WASI_RIGHT_FD_SEEK |
  WASI_RIGHT_FD_FDSTAT_SET_FLAGS |
  WASI_RIGHT_FD_SYNC |
  WASI_RIGHT_FD_TELL |
  WASI_RIGHT_FD_WRITE |
  WASI_RIGHT_FD_ADVISE |
  WASI_RIGHT_FD_ALLOCATE |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_FD_FILESTAT_SET_SIZE |
  WASI_RIGHT_FD_FILESTAT_SET_TIMES |
  WASI_RIGHT_POLL_FD_READWRITE;
const RIGHTS_REGULAR_FILE_INHERITING = BigInt(0);
const RIGHTS_DIRECTORY_BASE =
  WASI_RIGHT_FD_FDSTAT_SET_FLAGS |
  WASI_RIGHT_FD_SYNC |
  WASI_RIGHT_FD_ADVISE |
  WASI_RIGHT_PATH_CREATE_DIRECTORY |
  WASI_RIGHT_PATH_CREATE_FILE |
  WASI_RIGHT_PATH_LINK_SOURCE |
  WASI_RIGHT_PATH_LINK_TARGET |
  WASI_RIGHT_PATH_OPEN |
  WASI_RIGHT_FD_READDIR |
  WASI_RIGHT_PATH_READLINK |
  WASI_RIGHT_PATH_RENAME_SOURCE |
  WASI_RIGHT_PATH_RENAME_TARGET |
  WASI_RIGHT_PATH_FILESTAT_GET |
  WASI_RIGHT_PATH_FILESTAT_SET_SIZE |
  WASI_RIGHT_PATH_FILESTAT_SET_TIMES |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_FD_FILESTAT_SET_TIMES |
  WASI_RIGHT_PATH_SYMLINK |
  WASI_RIGHT_PATH_UNLINK_FILE |
  WASI_RIGHT_PATH_REMOVE_DIRECTORY |
  WASI_RIGHT_POLL_FD_READWRITE;
const RIGHTS_DIRECTORY_INHERITING = RIGHTS_DIRECTORY_BASE | RIGHTS_REGULAR_FILE_BASE;
const RIGHTS_SOCKET_BASE =
  WASI_RIGHT_FD_READ |
  WASI_RIGHT_FD_FDSTAT_SET_FLAGS |
  WASI_RIGHT_FD_WRITE |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_POLL_FD_READWRITE |
  WASI_RIGHT_SOCK_SHUTDOWN;
const RIGHTS_SOCKET_INHERITING = RIGHTS_ALL;
const RIGHTS_TTY_BASE =
  WASI_RIGHT_FD_READ |
  WASI_RIGHT_FD_FDSTAT_SET_FLAGS |
  WASI_RIGHT_FD_WRITE |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_POLL_FD_READWRITE;
const RIGHTS_TTY_INHERITING = BigInt(0);
const WASI_CLOCK_REALTIME = 0;
const WASI_CLOCK_MONOTONIC = 1;
const WASI_CLOCK_PROCESS_CPUTIME_ID = 2;
const WASI_CLOCK_THREAD_CPUTIME_ID = 3;
const WASI_EVENTTYPE_CLOCK = 0;
const WASI_EVENTTYPE_FD_READ = 1;
const WASI_EVENTTYPE_FD_WRITE = 2;
const WASI_FILESTAT_SET_ATIM = 1 << 0;
const WASI_FILESTAT_SET_ATIM_NOW = 1 << 1;
const WASI_FILESTAT_SET_MTIM = 1 << 2;
const WASI_FILESTAT_SET_MTIM_NOW = 1 << 3;
const WASI_O_CREAT = 1 << 0;
const WASI_O_DIRECTORY = 1 << 1;
const WASI_O_EXCL = 1 << 2;
const WASI_O_TRUNC = 1 << 3;
const WASI_PREOPENTYPE_DIR = 0;
const WASI_STDIN_FILENO = 0;
const WASI_STDOUT_FILENO = 1;
const WASI_STDERR_FILENO = 2;
const WASI_WHENCE_SET = 0;
const WASI_WHENCE_CUR = 1;
const WASI_WHENCE_END = 2;
const ERROR_MAP = {
  E2BIG: WASI_E2BIG,
  EACCES: WASI_EACCES,
  EADDRINUSE: WASI_EADDRINUSE,
  EADDRNOTAVAIL: WASI_EADDRNOTAVAIL,
  EAFNOSUPPORT: WASI_EAFNOSUPPORT,
  EALREADY: WASI_EALREADY,
  EAGAIN: WASI_EAGAIN,
  EBADF: WASI_EBADF,
  EBADMSG: WASI_EBADMSG,
  EBUSY: WASI_EBUSY,
  ECANCELED: WASI_ECANCELED,
  ECHILD: WASI_ECHILD,
  ECONNABORTED: WASI_ECONNABORTED,
  ECONNREFUSED: WASI_ECONNREFUSED,
  ECONNRESET: WASI_ECONNRESET,
  EDEADLOCK: WASI_EDEADLK,
  EDESTADDRREQ: WASI_EDESTADDRREQ,
  EDOM: WASI_EDOM,
  EDQUOT: WASI_EDQUOT,
  EEXIST: WASI_EEXIST,
  EFAULT: WASI_EFAULT,
  EFBIG: WASI_EFBIG,
  EHOSTDOWN: WASI_EHOSTUNREACH,
  EHOSTUNREACH: WASI_EHOSTUNREACH,
  EIDRM: WASI_EIDRM,
  EILSEQ: WASI_EILSEQ,
  EINPROGRESS: WASI_EINPROGRESS,
  EINTR: WASI_EINTR,
  EINVAL: WASI_EINVAL,
  EIO: WASI_EIO,
  EISCONN: WASI_EISCONN,
  EISDIR: WASI_EISDIR,
  ELOOP: WASI_ELOOP,
  EMFILE: WASI_EMFILE,
  EMLINK: WASI_EMLINK,
  EMSGSIZE: WASI_EMSGSIZE,
  EMULTIHOP: WASI_EMULTIHOP,
  ENAMETOOLONG: WASI_ENAMETOOLONG,
  ENETDOWN: WASI_ENETDOWN,
  ENETRESET: WASI_ENETRESET,
  ENETUNREACH: WASI_ENETUNREACH,
  ENFILE: WASI_ENFILE,
  ENOBUFS: WASI_ENOBUFS,
  ENODEV: WASI_ENODEV,
  ENOENT: WASI_ENOENT,
  ENOEXEC: WASI_ENOEXEC,
  ENOLCK: WASI_ENOLCK,
  ENOLINK: WASI_ENOLINK,
  ENOMEM: WASI_ENOMEM,
  ENOMSG: WASI_ENOMSG,
  ENOPROTOOPT: WASI_ENOPROTOOPT,
  ENOSPC: WASI_ENOSPC,
  ENOSYS: WASI_ENOSYS,
  ENOTCONN: WASI_ENOTCONN,
  ENOTDIR: WASI_ENOTDIR,
  ENOTEMPTY: WASI_ENOTEMPTY,
  ENOTRECOVERABLE: WASI_ENOTRECOVERABLE,
  ENOTSOCK: WASI_ENOTSOCK,
  ENOTTY: WASI_ENOTTY,
  ENXIO: WASI_ENXIO,
  EOVERFLOW: WASI_EOVERFLOW,
  EOWNERDEAD: WASI_EOWNERDEAD,
  EPERM: WASI_EPERM,
  EPIPE: WASI_EPIPE,
  EPROTO: WASI_EPROTO,
  EPROTONOSUPPORT: WASI_EPROTONOSUPPORT,
  EPROTOTYPE: WASI_EPROTOTYPE,
  ERANGE: WASI_ERANGE,
  EROFS: WASI_EROFS,
  ESPIPE: WASI_ESPIPE,
  ESRCH: WASI_ESRCH,
  ESTALE: WASI_ESTALE,
  ETIMEDOUT: WASI_ETIMEDOUT,
  ETXTBSY: WASI_ETXTBSY,
  EXDEV: WASI_EXDEV,
};
const SIGNAL_MAP = {
  [WASI_SIGHUP]: "SIGHUP",
  [WASI_SIGINT]: "SIGINT",
  [WASI_SIGQUIT]: "SIGQUIT",
  [WASI_SIGILL]: "SIGILL",
  [WASI_SIGTRAP]: "SIGTRAP",
  [WASI_SIGABRT]: "SIGABRT",
  [WASI_SIGBUS]: "SIGBUS",
  [WASI_SIGFPE]: "SIGFPE",
  [WASI_SIGKILL]: "SIGKILL",
  [WASI_SIGUSR1]: "SIGUSR1",
  [WASI_SIGSEGV]: "SIGSEGV",
  [WASI_SIGUSR2]: "SIGUSR2",
  [WASI_SIGPIPE]: "SIGPIPE",
  [WASI_SIGALRM]: "SIGALRM",
  [WASI_SIGTERM]: "SIGTERM",
  [WASI_SIGCHLD]: "SIGCHLD",
  [WASI_SIGCONT]: "SIGCONT",
  [WASI_SIGSTOP]: "SIGSTOP",
  [WASI_SIGTSTP]: "SIGTSTP",
  [WASI_SIGTTIN]: "SIGTTIN",
  [WASI_SIGTTOU]: "SIGTTOU",
  [WASI_SIGURG]: "SIGURG",
  [WASI_SIGXCPU]: "SIGXCPU",
  [WASI_SIGXFSZ]: "SIGXFSZ",
  [WASI_SIGVTALRM]: "SIGVTALRM",
};

var warnedAboutSleep = false;
var SC_OPEN_MAX = 32768;

var STDIN_DEFAULT_RIGHTS =
  WASI_RIGHT_FD_DATASYNC |
  WASI_RIGHT_FD_READ |
  WASI_RIGHT_FD_SYNC |
  WASI_RIGHT_FD_ADVISE |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_POLL_FD_READWRITE;
var STDOUT_DEFAULT_RIGHTS =
  WASI_RIGHT_FD_DATASYNC |
  WASI_RIGHT_FD_WRITE |
  WASI_RIGHT_FD_SYNC |
  WASI_RIGHT_FD_ADVISE |
  WASI_RIGHT_FD_FILESTAT_GET |
  WASI_RIGHT_POLL_FD_READWRITE;
var STDERR_DEFAULT_RIGHTS = STDOUT_DEFAULT_RIGHTS;
var msToNs = (ms: number) => {
  const msInt = Math.trunc(ms);

  const decimal = BigInt(Math.round((ms - msInt) * 1e6));
  const ns = BigInt(msInt) * BigInt(1e6);
  return ns + decimal;
};
var nsToMs = (ns: number | bigint) => {
  if (typeof ns === "number") {
    ns = Math.trunc(ns);
  }
  const nsInt = BigInt(ns);
  return Number(nsInt / BigInt(1e6));
};
var wrap =
  <A extends unknown[]>(f: (...args: A) => number) =>
  (...args: A): number => {
    try {
      return f(...args);
    } catch (err) {
      let e = err as WASICaughtError;
      while (e.prev != null) {
        e = e.prev;
      }
      if (e?.code && typeof e?.code === "string") {
        return ERROR_MAP[e.code] || WASI_EINVAL;
      }
      if (e instanceof WASIError) {
        return e.errno;
      }
      throw e;
    }
  };
// https://github.com/nodejs/node/blob/v26.3.0/deps/uvwasi/include/wasi_serdes.h#L105-L126
const SIZE_U32 = 4;
const SIZE_U64 = 8;
const SIZE_IOVEC = 8;
const SIZE_PRESTAT = 8;
const SIZE_DIRENT = 24;
const SIZE_FDSTAT = 24;
const SIZE_EVENT = 32;
const SIZE_SUBSCRIPTION = 48;
const SIZE_FILESTAT = 64;
// A wasm i32 arrives as a signed number. Like node, EINVAL for anything else: https://github.com/nodejs/node/blob/1d5f8e6cba0cd5a7f939165a0bd0ca6c09e13ad1/src/node_wasi.cc#L300-L304
var isU32 = (value: unknown): value is number =>
  typeof value === "number" && (value === (value | 0) || value === value >>> 0);
var toU32 = (value: unknown) => {
  if (!isU32(value)) {
    throw new WASIError(WASI_EINVAL);
  }
  return value >>> 0;
};
// As in uvwasi, but an empty range at the end of memory is in bounds, as it is for memory.fill: https://github.com/nodejs/node/blob/v26.3.0/deps/uvwasi/src/wasi_serdes.c#L254-L256
var boundsErrno = (size: number, ptr: unknown, len: number) =>
  !isU32(ptr) ? WASI_EINVAL : len <= size - (ptr >>> 0) ? WASI_ESUCCESS : WASI_EOVERFLOW;
var stat = (wasi: WASI, fd: number) => {
  const entry = wasi.FD_MAP.get(fd);
  if (!entry) {
    throw new WASIError(WASI_EBADF);
  }
  if (entry.filetype === void 0) {
    const stats = wasi.fstatSync(entry.real);
    const { filetype, rightsBase, rightsInheriting } = translateFileAttributes(wasi, fd, stats as $Node.Stats);
    entry.filetype = filetype;
    if (!entry.rights) {
      entry.rights = {
        base: rightsBase,
        inheriting: rightsInheriting,
      };
    }
  }
  return entry;
};
var translateFileAttributes = (wasi: WASI, fd: number | undefined, stats: $Node.Stats) => {
  switch (true) {
    case stats.isBlockDevice():
      return {
        filetype: WASI_FILETYPE_BLOCK_DEVICE,
        rightsBase: RIGHTS_BLOCK_DEVICE_BASE,
        rightsInheriting: RIGHTS_BLOCK_DEVICE_INHERITING,
      };
    case stats.isCharacterDevice(): {
      const filetype = WASI_FILETYPE_CHARACTER_DEVICE;
      if (fd !== void 0 && wasi.bindings.isTTY(fd)) {
        return {
          filetype,
          rightsBase: RIGHTS_TTY_BASE,
          rightsInheriting: RIGHTS_TTY_INHERITING,
        };
      }
      return {
        filetype,
        rightsBase: RIGHTS_CHARACTER_DEVICE_BASE,
        rightsInheriting: RIGHTS_CHARACTER_DEVICE_INHERITING,
      };
    }
    case stats.isDirectory():
      return {
        filetype: WASI_FILETYPE_DIRECTORY,
        rightsBase: RIGHTS_DIRECTORY_BASE,
        rightsInheriting: RIGHTS_DIRECTORY_INHERITING,
      };
    case stats.isFIFO():
      return {
        filetype: WASI_FILETYPE_SOCKET_STREAM,
        rightsBase: RIGHTS_SOCKET_BASE,
        rightsInheriting: RIGHTS_SOCKET_INHERITING,
      };
    case stats.isFile():
      return {
        filetype: WASI_FILETYPE_REGULAR_FILE,
        rightsBase: RIGHTS_REGULAR_FILE_BASE,
        rightsInheriting: RIGHTS_REGULAR_FILE_INHERITING,
      };
    case stats.isSocket():
      return {
        filetype: WASI_FILETYPE_SOCKET_STREAM,
        rightsBase: RIGHTS_SOCKET_BASE,
        rightsInheriting: RIGHTS_SOCKET_INHERITING,
      };
    case stats.isSymbolicLink():
      return {
        filetype: WASI_FILETYPE_SYMBOLIC_LINK,
        rightsBase: BigInt(0),
        rightsInheriting: BigInt(0),
      };
    default:
      return {
        filetype: WASI_FILETYPE_UNKNOWN,
        rightsBase: BigInt(0),
        rightsInheriting: BigInt(0),
      };
  }
};

// `fds` holds pairs of a file descriptor and 1 to wait until it is writable or 0 until it is readable.
// The second of each pair becomes 0 if that has not happened, or else 1 along with these bits.
const POLL_HANGUP = 2;
const POLL_ERROR = 4;
const POLL_INVALID = 8;
const pollFileDescriptors: (fds: Int32Array, timeoutMs: number) => number = $newCppFunction(
  "NodeWASI.cpp",
  "Bun::jsFunctionWASIPoll",
  2,
);

var defaultConfig: Required<Pick<WASIConfig, "bindings" | "sleep">> | undefined;
function getDefaults() {
  if (defaultConfig) return defaultConfig;

  const defaultBindings: WASIBindings = {
    hrtime: () => process.hrtime.bigint(),
    exit: code => {
      process.exit(code);
    },
    kill: signal => {
      process.kill(process.pid, signal);
    },
    randomFillSync: array => {
      fillRandom(array);
      return array;
    },
    isTTY: fd => require("node:tty").isatty(fd),
    fs: require("node:fs"),
    path: {
      __proto__: require("node:path"),
      join: $bindgen("node_path.bind.ts", "joinWithOriginalNormalize"),
      resolve: $bindgen("node_path.bind.ts", "resolveWithRealCwd"),
    } as unknown as WASIBindings["path"],
  };

  return (defaultConfig = {
    bindings: defaultBindings,
    sleep: ms => {
      Bun.sleepSync(ms);
    },
  });
}

const kExitCode = Symbol("kExitCode");
const kSetMemory = Symbol("kSetMemory");
const kStarted = Symbol("kStarted");
const kInstance = Symbol("kInstance");
const kBindingName = Symbol("kBindingName");

// The getter is the brand check that holds for a memory of another realm.
const memoryBufferGetter = Object.getOwnPropertyDescriptor(WebAssembly.Memory.prototype, "buffer")!.get!;
function isWebAssemblyMemory(memory: unknown): memory is WebAssembly.Memory {
  try {
    memoryBufferGetter.$call(memory);
    return true;
  } catch {
    return false;
  }
}

function validateUndefined(value: unknown, name: string) {
  if (value !== undefined) throw $ERR_INVALID_ARG_TYPE(name, ["undefined"], value);
}

// WebAssembly cannot catch this value, so it unwinds to start(), which returns the exit code.
function wasiReturnOnProcExit(this: WASI, rval: number) {
  this[kExitCode] = rval;
  throw kExitCode;
}

type WASIInstance = { exports: { memory?: WebAssembly.Memory; _start?: () => void; _initialize?: () => void } };

// https://github.com/nodejs/node/blob/v26.12.1/lib/wasi.js
class WASI {
  declare [kExitCode]: number;
  declare [kSetMemory]: (memory: unknown) => void;
  declare [kStarted]: boolean;
  declare [kInstance]: WASIInstance | undefined;
  declare [kBindingName]: string;
  declare lastStdin: number;
  declare sleep: (ms: number) => void;
  declare getStdin: ((this: WASI) => Buffer | undefined) | undefined;
  declare sendStdout: ((data: Uint8Array) => void) | undefined;
  declare sendStderr: ((data: Uint8Array) => void) | undefined;
  declare env: Record<string, string>;
  declare memory: WebAssembly.Memory;
  declare view: DataView;
  declare bindings: WASIBindings;
  declare FD_MAP: Map<number, WASIFileDescriptor>;
  declare wasiImport: Record<string, (...args: any[]) => any>;
  declare stdinBuffer: Buffer | undefined;

  constructor(wasiConfig: WASIConfig = kEmptyObject) {
    // Here and not on load, because `bun -e` and the REPL load this module by looking at globalThis.
    if (!Bun.main.endsWith(".wasm")) emitExperimentalWarning("WASI");
    validateObject(wasiConfig, "options");
    const { version } = wasiConfig;
    validateString(version, "options.version");
    switch (version) {
      case "unstable":
        this[kBindingName] = "wasi_unstable";
        break;
      case "preview1":
        this[kBindingName] = "wasi_snapshot_preview1";
        break;
      default:
        throw $ERR_INVALID_ARG_VALUE("options.version", version, "unsupported WASI version");
    }

    const { args: argsOption, env: envOption, preopens: preopensOption } = wasiConfig;
    if (argsOption !== undefined) validateArray(argsOption, "options.args");
    const args: string[] = (argsOption || []).map(String);

    const env: Record<string, string> = { __proto__: null } as any;
    if (envOption !== undefined) {
      validateObject(envOption, "options.env");
      for (const [key, value] of Object.entries(envOption)) {
        if (value !== undefined) env[key] = `${value}`;
      }
    }

    if (preopensOption !== undefined) validateObject(preopensOption, "options.preopens");
    const preopens = Object.entries(preopensOption ?? kEmptyObject).map(([key, value]) => [key, String(value)]);

    const {
      stdin = 0,
      stdout = 1,
      stderr = 2,
    } = {
      stdin: readOption(wasiConfig, "stdin"),
      stdout: readOption(wasiConfig, "stdout"),
      stderr: readOption(wasiConfig, "stderr"),
    };
    validateInt32(stdin, "options.stdin", 0);
    validateInt32(stdout, "options.stdout", 0);
    validateInt32(stderr, "options.stderr", 0);
    if (!IS_COMPILED_AHEAD_OF_TIME) require("internal/process/permission").check("wasi");

    const defaultConfig = getDefaults();
    this.lastStdin = 0;
    this.sleep = wasiConfig.sleep || defaultConfig.sleep;
    this.getStdin = wasiConfig.getStdin;
    this.sendStdout = wasiConfig.sendStdout;
    this.sendStderr = wasiConfig.sendStderr;
    this.env = env;
    this.memory = void 0 as unknown as WebAssembly.Memory;
    this.view = void 0 as unknown as DataView;
    this.bindings = wasiConfig.bindings || defaultConfig.bindings;
    const bindings = this.bindings;
    const fs = bindings.fs;
    this.FD_MAP = /* @__PURE__ */ new Map([
      [
        WASI_STDIN_FILENO,
        {
          real: stdin,
          filetype: WASI_FILETYPE_CHARACTER_DEVICE,
          rights: {
            base: STDIN_DEFAULT_RIGHTS,
            inheriting: BigInt(0),
          },
          path: "/dev/stdin",
        },
      ],
      [
        WASI_STDOUT_FILENO,
        {
          real: stdout,
          filetype: WASI_FILETYPE_CHARACTER_DEVICE,
          rights: {
            base: STDOUT_DEFAULT_RIGHTS,
            inheriting: BigInt(0),
          },
          path: "/dev/stdout",
        },
      ],
      [
        WASI_STDERR_FILENO,
        {
          real: stderr,
          filetype: WASI_FILETYPE_CHARACTER_DEVICE,
          rights: {
            base: STDERR_DEFAULT_RIGHTS,
            inheriting: BigInt(0),
          },
          path: "/dev/stderr",
        },
      ],
    ]);
    const path = bindings.path;
    for (const [k, v] of preopens) {
      let real: number;
      let realPath: string;
      try {
        realPath = fs.realpathSync(v);
        real = fs.openSync(v, nodeFsConstants.O_RDONLY | (nodeFsConstants.O_DIRECTORY || 0));
      } catch (openError: any) {
        for (const [fd, opened] of this.FD_MAP) {
          if (fd > WASI_STDERR_FILENO) fs.closeSync(opened.real);
        }
        const code = `UVWASI_${openError?.code || "EIO"}`;
        const err: any = new Error(`${code}, uvwasi_init`);
        err.code = code;
        err.syscall = "uvwasi_init";
        throw err;
      }
      const newfd = this.getUnusedFileDescriptor();
      this.FD_MAP.set(newfd, {
        real,
        filetype: WASI_FILETYPE_DIRECTORY,
        rights: {
          base: RIGHTS_DIRECTORY_BASE,
          inheriting: RIGHTS_DIRECTORY_INHERITING,
        },
        fakePath: k,
        path: realPath,
      });
    }
    // The buffer that this.view is a view of.
    let viewBuffer: ArrayBuffer;
    const MEMORY_SIZE = () => {
      const { buffer } = this.memory;
      if (buffer !== viewBuffer || !this.view) {
        this.refreshMemory();
        viewBuffer = buffer;
      }
      return buffer.byteLength;
    };
    // What node checks before a hostcall does anything: https://github.com/nodejs/node/blob/v26.3.0/src/node_wasi.cc#L22-L27
    const CHECK_BOUNDS = (size: number, ptr: number, len: number) => {
      const errno = boundsErrno(size, ptr, len);
      if (errno !== WASI_ESUCCESS) {
        throw new WASIError(errno);
      }
      return ptr >>> 0;
    };
    const getiovs = (size: number, iovs: number, iovsLen: number) => {
      iovsLen = toU32(iovsLen);
      iovs = CHECK_BOUNDS(size, iovs, iovsLen * SIZE_IOVEC);
      const { view, memory } = this;
      const { buffer } = memory;

      if (iovsLen === 1) {
        const buf = view.getUint32(iovs, true);
        const bufLen = view.getUint32(iovs + 4, true);
        CHECK_BOUNDS(size, buf, bufLen);
        return [new Uint8Array(buffer, buf, bufLen)];
      }

      // Avoid referencing Array because materializing the Array constructor can show up in profiling
      const buffers: Uint8Array[] = [];
      buffers.length = iovsLen;

      for (let i = 0, ptr = iovs; i < iovsLen; i++, ptr += SIZE_IOVEC) {
        const buf = view.getUint32(ptr, true);
        const bufLen = view.getUint32(ptr + 4, true);
        CHECK_BOUNDS(size, buf, bufLen);
        buffers[i] = new Uint8Array(buffer, buf, bufLen);
      }
      return buffers;
    };
    const writeStringTable = (strings: string[], tablePtr: number, bufPtr: number) => {
      let bufSize = 0;
      for (const string of strings) {
        bufSize += Buffer.byteLength(string);
      }
      const size = MEMORY_SIZE();
      const errno = boundsErrno(size, bufPtr, bufSize) || boundsErrno(size, tablePtr, strings.length * SIZE_U32);
      if (errno) return errno;
      bufPtr >>>= 0;
      tablePtr >>>= 0;
      const bytes = Buffer.from(this.memory.buffer);
      for (const string of strings) {
        this.view.setUint32(tablePtr, bufPtr, true);
        tablePtr += SIZE_U32;
        bufPtr += bytes.write(string, bufPtr);
      }
      return WASI_ESUCCESS;
    };
    const CHECK_FD = (fd: number, rights: bigint) => {
      const stats = stat(this, fd);
      if (rights !== BigInt(0) && (stats.rights.base & rights) === BigInt(0)) {
        throw new WASIError(WASI_EPERM);
      }
      return stats;
    };
    const isContained = (parent: string, child: string) =>
      child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
    const isNative = process.platform !== "win32" && fs === require("node:fs");
    // Every path of the guest is used through this: another thread or process can put a link in it after the check.
    const realFs: RealPathFs = isNative ? realPathBinding : fs;
    // A real path need not be UTF-8. As a string it has one character for each byte.
    const encoding = isNative ? "latin1" : "utf8";
    const toByteString = (text: string | Buffer) => (isNative ? Buffer.from(text) : text).toString(encoding);
    const toHostPath = (bytes: string) => (isNative ? Buffer.from(bytes, encoding) : bytes);
    // How many directories a link climbs. After a name, which can be a link, ".." leads anywhere. The host follows it.
    const countParentSteps = (target: string) => {
      const names = target.split(/[\\/]/).filter(name => name !== "" && name !== ".");
      const count = names.lastIndexOf("..") + 1;
      return names.slice(0, count).every(name => name === "..") ? count : Infinity;
    };
    // A link that climbs out of what is moved leads elsewhere afterwards.
    const CHECK_MOVE = (source: string | Buffer, destination: string | Buffer) => {
      const from = source.toString(encoding);
      if (path.dirname(from) === path.dirname(destination.toString(encoding))) return;
      const pending: [string, number][] = [[from, -1]];
      while (pending.length) {
        const [at, depth] = pending.pop()!;
        const entry = realFs.lstatSync(toHostPath(at));
        if (entry.isSymbolicLink() && countParentSteps(realFs.readlinkSync(toHostPath(at))) > Math.max(depth, 0)) {
          throw new WASIError(WASI_ENOTCAPABLE);
        }
        if (!entry.isDirectory()) continue;
        for (const child of realFs.readdirSync(toHostPath(at), { withFileTypes: true, encoding })) {
          if (!child.isFile()) pending.push([path.join(at, child.name), depth + 1]);
        }
      }
    };
    // `verifiedPath` is a path that was found to have no link in it, and so neither has a directory above it.
    const REAL_PATH = (base: string, resolved: string, verifiedPath?: string): string => {
      if (verifiedPath !== undefined && isContained(resolved, verifiedPath)) return toByteString(resolved);
      let real: string;
      try {
        // A wrapper of the host can drop the encoding and return a string.
        real = toByteString(fs.realpathSync(resolved, isNative ? "buffer" : "utf8"));
      } catch (error) {
        // Some systems open the file to resolve it. What is no link is where its parent is.
        if (resolved === base || fs.lstatSync(resolved).isSymbolicLink()) throw error;
        return REAL_ENTRY(base, resolved);
      }
      if (!isContained(toByteString(base), real)) {
        throw new WASIError(WASI_ENOTCAPABLE);
      }
      return real;
    };
    // Only the last name can be a link, or be missing.
    const REAL_ENTRY = (base: string, resolved: string, verifiedPath?: string) =>
      resolved === base ? toByteString(base) : REAL_CHILD(base, resolved, verifiedPath);
    // The name of `base` itself is in the directory above, which the guest may not change.
    const REAL_CHILD = (base: string, resolved: string, verifiedPath?: string) => {
      if (resolved === base) throw new WASIError(WASI_EINVAL);
      return path.join(REAL_PATH(base, path.dirname(resolved), verifiedPath), toByteString(path.basename(resolved)));
    };
    // Resolve a guest-supplied path against the directory backing `stats` and
    // verify the result cannot escape that directory, either lexically
    // ("..", absolute paths) or through a symlink that already exists on the
    // host filesystem.
    const RESOLVE_PATH = (
      stats: WASIFileDescriptor,
      guestPath: string,
    ): { resolved: string; verifiedPath?: string } => {
      if (!stats.path) {
        throw new WASIError(WASI_EINVAL);
      }
      // WASI paths are always interpreted relative to the directory fd.
      // Re-root absolute guest paths under the preopen instead of letting
      // them name an arbitrary host path.
      let rel = String(guestPath);
      while (rel.length !== 0 && (rel.charCodeAt(0) === 47 /* "/" */ || rel.charCodeAt(0) === 92) /* "\\" */) {
        rel = rel.slice(1);
      }
      const base = stats.path;
      const resolved = path.resolve(base, rel);
      if (!isContained(base, resolved)) {
        throw new WASIError(WASI_ENOTCAPABLE);
      }
      // A symlink that already exists inside the sandbox can still point
      // outside of it. Resolve the closest existing ancestor with realpath
      // and re-check containment.
      for (let probe = resolved; ; probe = path.dirname(probe)) {
        try {
          return { resolved, verifiedPath: REAL_PATH(base, probe) === toByteString(probe) ? probe : undefined };
        } catch (error) {
          // Where the system cannot follow the path either.
          const code = (error as WASICaughtError | null | undefined)?.code;
          if (probe === base || (code !== "ENOENT" && code !== "ENOTDIR" && code !== "ELOOP")) throw error;
        }
      }
    };
    const RESOLVE_ENTRY = (stats: WASIFileDescriptor, guestPath: string, toReal = REAL_ENTRY) => {
      const { resolved, verifiedPath } = RESOLVE_PATH(stats, guestPath);
      const real = toReal(stats.path, resolved, verifiedPath);
      return isNative ? toHostPath(real) : resolved;
    };
    const CPUTIME_START = Bun.nanoseconds();
    const timeOrigin = Math.trunc(performance.timeOrigin * 1e6);
    const now = (clockId: number) => {
      switch (clockId) {
        case WASI_CLOCK_MONOTONIC:
          return Bun.nanoseconds();
        case WASI_CLOCK_REALTIME:
          return Bun.nanoseconds() + timeOrigin;
        case WASI_CLOCK_PROCESS_CPUTIME_ID:
        case WASI_CLOCK_THREAD_CPUTIME_ID:
          return Bun.nanoseconds() - CPUTIME_START;
        default:
          return null;
      }
    };
    this.wasiImport = {
      args_get: (argv: number, argvBuf: number) => {
        const strings = args.map(a => `${a}\0`);
        return writeStringTable(strings, argv, argvBuf);
      },
      args_sizes_get: (argc: number, argvBufSize: number) => {
        const memorySize = MEMORY_SIZE();
        const errno = boundsErrno(memorySize, argc, SIZE_U32) || boundsErrno(memorySize, argvBufSize, SIZE_U32);
        if (errno) return errno;
        argc >>>= 0;
        argvBufSize >>>= 0;
        this.view.setUint32(argc, args.length, true);
        const size = args.reduce((acc, a) => acc + Buffer.byteLength(a) + 1, 0);
        this.view.setUint32(argvBufSize, size, true);
        return WASI_ESUCCESS;
      },
      environ_get: (environ: number, environBuf: number) => {
        const strings = Object.entries(this.env).map(([key, value]) => `${key}=${value}\0`);
        return writeStringTable(strings, environ, environBuf);
      },
      environ_sizes_get: (environCount: number, environBufSize: number) => {
        const memorySize = MEMORY_SIZE();
        const errno =
          boundsErrno(memorySize, environCount, SIZE_U32) || boundsErrno(memorySize, environBufSize, SIZE_U32);
        if (errno) return errno;
        environCount >>>= 0;
        environBufSize >>>= 0;
        const envProcessed = Object.entries(this.env).map(([key, value]) => `${key}=${value}\0`);
        const size = envProcessed.reduce((acc, e) => acc + Buffer.byteLength(e), 0);
        this.view.setUint32(environCount, envProcessed.length, true);
        this.view.setUint32(environBufSize, size, true);
        return WASI_ESUCCESS;
      },
      clock_res_get: (clockId: number, resolution: number) => {
        const errno = boundsErrno(MEMORY_SIZE(), resolution, SIZE_U64);
        if (errno) return errno;
        resolution >>>= 0;
        let res;
        switch (clockId) {
          case WASI_CLOCK_MONOTONIC:
          case WASI_CLOCK_PROCESS_CPUTIME_ID:
          case WASI_CLOCK_THREAD_CPUTIME_ID: {
            res = BigInt(1);
            break;
          }
          case WASI_CLOCK_REALTIME: {
            res = BigInt(1e3);
            break;
          }
        }
        if (!res) {
          throw Error("invalid clockId");
        }
        this.view.setBigUint64(resolution, res);
        return WASI_ESUCCESS;
      },
      clock_time_get: (clockId: number, _precision: bigint, time: number) => {
        const errno = boundsErrno(MEMORY_SIZE(), time, SIZE_U64);
        if (errno) return errno;
        time >>>= 0;
        const n = now(clockId);
        if (n === null) {
          return WASI_EINVAL;
        }
        this.view.setBigUint64(time, BigInt(n), true);
        return WASI_ESUCCESS;
      },
      fd_advise: wrap((fd: number, _offset: bigint, _len: bigint, _advice: number) => {
        CHECK_FD(fd, WASI_RIGHT_FD_ADVISE);
        return WASI_ENOSYS;
      }),
      fd_allocate: wrap((fd: number, _offset: bigint, _len: bigint) => {
        CHECK_FD(fd, WASI_RIGHT_FD_ALLOCATE);
        return WASI_ENOSYS;
      }),
      fd_close: wrap((fd: number) => {
        const stats = CHECK_FD(fd, BigInt(0));
        fs.closeSync(stats.real);
        this.FD_MAP.delete(fd);
        return WASI_ESUCCESS;
      }),
      fd_datasync: wrap((fd: number) => {
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_DATASYNC);
        fs.fdatasyncSync(stats.real);
        return WASI_ESUCCESS;
      }),
      fd_fdstat_get: wrap((fd: number, bufPtr: number) => {
        bufPtr = CHECK_BOUNDS(MEMORY_SIZE(), bufPtr, SIZE_FDSTAT);
        const stats = CHECK_FD(fd, BigInt(0));
        if (stats.filetype == null) {
          throw Error("stats.filetype must be set");
        }
        this.view.setUint8(bufPtr, stats.filetype);
        this.view.setUint16(bufPtr + 2, 0, true);
        this.view.setUint16(bufPtr + 4, 0, true);
        this.view.setBigUint64(bufPtr + 8, BigInt(stats.rights.base), true);
        this.view.setBigUint64(bufPtr + 8 + 8, BigInt(stats.rights.inheriting), true);
        return WASI_ESUCCESS;
      }),
      fd_fdstat_set_flags: wrap((fd: number, flags: number) => {
        CHECK_FD(fd, WASI_RIGHT_FD_FDSTAT_SET_FLAGS);
        if (this.wasiImport.sock_fcntlSetFlags(fd, flags) == 0) {
          return WASI_ESUCCESS;
        }
        return WASI_ENOSYS;
      }),
      fd_fdstat_set_rights: wrap((fd: number, fsRightsBase: bigint, fsRightsInheriting: bigint) => {
        const stats = CHECK_FD(fd, BigInt(0));
        fsRightsBase = BigInt.asUintN(64, fsRightsBase);
        fsRightsInheriting = BigInt.asUintN(64, fsRightsInheriting);
        const nrb = stats.rights.base | fsRightsBase;
        if (nrb > stats.rights.base) {
          return WASI_EPERM;
        }
        const nri = stats.rights.inheriting | fsRightsInheriting;
        if (nri > stats.rights.inheriting) {
          return WASI_EPERM;
        }
        stats.rights.base = fsRightsBase;
        stats.rights.inheriting = fsRightsInheriting;
        return WASI_ESUCCESS;
      }),
      fd_filestat_get: wrap((fd: number, bufPtr: number) => {
        bufPtr = CHECK_BOUNDS(MEMORY_SIZE(), bufPtr, SIZE_FILESTAT);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_FILESTAT_GET);
        const rstats = this.fstatSync(stats.real);
        // fstatSync is a binding of the host, and it may have grown the memory.
        this.refreshMemory();
        this.view.setBigUint64(bufPtr, BigInt(rstats.dev), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.ino), true);
        bufPtr += 8;
        if (stats.filetype == null) {
          throw Error("stats.filetype must be set");
        }
        this.view.setUint8(bufPtr, stats.filetype);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.nlink), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.size), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, msToNs(rstats.atimeMs), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, msToNs(rstats.mtimeMs), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, msToNs(rstats.ctimeMs), true);
        return WASI_ESUCCESS;
      }),
      fd_filestat_set_size: wrap((fd: number, stSize: bigint) => {
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_FILESTAT_SET_SIZE);
        fs.ftruncateSync(stats.real, Number(stSize));
        return WASI_ESUCCESS;
      }),
      fd_filestat_set_times: wrap((fd: number, stAtim: bigint, stMtim: bigint, fstflags: number) => {
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_FILESTAT_SET_TIMES);
        const rstats = this.fstatSync(stats.real);
        let atim: Date | number = rstats.atime;
        let mtim: Date | number = rstats.mtime;
        const n = nsToMs(now(WASI_CLOCK_REALTIME)!);
        const atimflags = WASI_FILESTAT_SET_ATIM | WASI_FILESTAT_SET_ATIM_NOW;
        if ((fstflags & atimflags) === atimflags) {
          return WASI_EINVAL;
        }
        const mtimflags = WASI_FILESTAT_SET_MTIM | WASI_FILESTAT_SET_MTIM_NOW;
        if ((fstflags & mtimflags) === mtimflags) {
          return WASI_EINVAL;
        }
        if ((fstflags & WASI_FILESTAT_SET_ATIM) === WASI_FILESTAT_SET_ATIM) {
          atim = nsToMs(stAtim);
        } else if ((fstflags & WASI_FILESTAT_SET_ATIM_NOW) === WASI_FILESTAT_SET_ATIM_NOW) {
          atim = n;
        }
        if ((fstflags & WASI_FILESTAT_SET_MTIM) === WASI_FILESTAT_SET_MTIM) {
          mtim = nsToMs(stMtim);
        } else if ((fstflags & WASI_FILESTAT_SET_MTIM_NOW) === WASI_FILESTAT_SET_MTIM_NOW) {
          mtim = n;
        }
        fs.futimesSync(stats.real, new Date(atim), new Date(mtim));
        return WASI_ESUCCESS;
      }),
      fd_prestat_get: wrap((fd: number, bufPtr: number) => {
        bufPtr = CHECK_BOUNDS(MEMORY_SIZE(), bufPtr, SIZE_PRESTAT);
        const stats = CHECK_FD(fd, BigInt(0));
        this.view.setUint8(bufPtr, WASI_PREOPENTYPE_DIR);
        this.view.setUint32(bufPtr + 4, Buffer.byteLength(stats.fakePath ?? stats.path ?? ""), true);
        return WASI_ESUCCESS;
      }),
      fd_prestat_dir_name: wrap((fd: number, pathPtr: number, pathLen: number) => {
        pathLen = toU32(pathLen);
        pathPtr = CHECK_BOUNDS(MEMORY_SIZE(), pathPtr, pathLen);
        const stats = CHECK_FD(fd, BigInt(0));
        Buffer.from(this.memory.buffer).write(stats.fakePath ?? stats.path ?? "", pathPtr, pathLen, "utf8");
        return WASI_ESUCCESS;
      }),
      fd_pwrite: wrap((fd: number, iovs: number, iovsLen: number, offset: bigint, nwritten: number) => {
        const size = MEMORY_SIZE();
        nwritten = CHECK_BOUNDS(size, nwritten, SIZE_U32);
        const buffers = getiovs(size, iovs, iovsLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_WRITE | WASI_RIGHT_FD_SEEK);
        let written = 0;
        buffers.forEach(iov => {
          let w = 0;
          while (w < iov.byteLength) {
            w += fs.writeSync(stats.real, iov, w, iov.byteLength - w, Number(offset) + written + w);
          }
          written += w;
        });
        this.view.setUint32(nwritten, written, true);
        return WASI_ESUCCESS;
      }),
      fd_write: wrap((fd: number, iovs: number, iovsLen: number, nwritten: number) => {
        const size = MEMORY_SIZE();
        nwritten = CHECK_BOUNDS(size, nwritten, SIZE_U32);
        const buffers = getiovs(size, iovs, iovsLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_WRITE);
        const IS_STDOUT = fd == WASI_STDOUT_FILENO;
        const IS_STDERR = fd == WASI_STDERR_FILENO;
        let written = 0;
        buffers.forEach(iov => {
          if (iov.byteLength == 0) return;
          if (IS_STDOUT && this.sendStdout != null) {
            this.sendStdout(iov);
            written += iov.byteLength;
          } else if (IS_STDERR && this.sendStderr != null) {
            this.sendStderr(iov);
            written += iov.byteLength;
          } else {
            let w = 0;
            while (w < iov.byteLength) {
              const i = fs.writeSync(
                stats.real,
                iov,
                w,
                iov.byteLength - w,
                stats.offset ? Number(stats.offset) : null,
              );
              if (stats.offset) stats.offset += BigInt(i);
              w += i;
            }
            written += w;
          }
        });
        this.view.setUint32(nwritten, written, true);
        return WASI_ESUCCESS;
      }),
      fd_pread: wrap((fd: number, iovs: number, iovsLen: number, offset: bigint, nread: number) => {
        const size = MEMORY_SIZE();
        nread = CHECK_BOUNDS(size, nread, SIZE_U32);
        const buffers = getiovs(size, iovs, iovsLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_READ | WASI_RIGHT_FD_SEEK);
        let read = 0;
        outer: for (const iov of buffers) {
          let r = 0;
          while (r < iov.byteLength) {
            const length = iov.byteLength - r;
            const rr = fs.readSync(stats.real, iov, r, iov.byteLength - r, Number(offset) + read + r);
            r += rr;
            read += rr;
            if (rr === 0 || rr < length) {
              break outer;
            }
          }
        }
        this.view.setUint32(nread, read, true);
        return WASI_ESUCCESS;
      }),
      fd_read: wrap((fd: number, iovs: number, iovsLen: number, nread: number) => {
        const size = MEMORY_SIZE();
        nread = CHECK_BOUNDS(size, nread, SIZE_U32);
        const buffers = getiovs(size, iovs, iovsLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_READ);
        const IS_STDIN = fd == WASI_STDIN_FILENO;
        let read = 0;
        outer: for (const iov of buffers) {
          let r = 0;
          while (r < iov.byteLength) {
            let length = iov.byteLength - r;
            let position = IS_STDIN || stats.offset === void 0 ? null : Number(stats.offset);
            let rr = 0;
            if (IS_STDIN) {
              const getStdin = this.getStdin;
              if (getStdin != null) {
                if (this.stdinBuffer == null) {
                  this.stdinBuffer = getStdin.$call(this);
                }
                if (this.stdinBuffer != null) {
                  rr = this.stdinBuffer.copy(iov);
                  if (rr == this.stdinBuffer.length) {
                    this.stdinBuffer = void 0;
                  } else {
                    this.stdinBuffer = this.stdinBuffer.slice(rr);
                  }
                  if (rr > 0) {
                    this.lastStdin = new Date().valueOf();
                  }
                }
              } else {
                if (this.sleep == null && !warnedAboutSleep) {
                  warnedAboutSleep = true;
                  console.log("(cpu waiting for stdin: please define a way to sleep!) ");
                }
                try {
                  rr = fs.readSync(stats.real, iov, r, length, position);
                } catch {}
                if (rr == 0) {
                  this.shortPause();
                } else {
                  this.lastStdin = new Date().valueOf();
                }
              }
            } else {
              rr = fs.readSync(stats.real, iov, r, length, position);
            }
            if (stats.filetype == WASI_FILETYPE_REGULAR_FILE) {
              stats.offset = (stats.offset ? stats.offset : BigInt(0)) + BigInt(rr);
            }
            r += rr;
            read += rr;
            if (rr === 0 || rr < length) {
              break outer;
            }
          }
        }
        this.view.setUint32(nread, read, true);
        return WASI_ESUCCESS;
      }),
      fd_readdir: wrap((fd: number, bufPtr: number, bufLen: number, cookie: bigint, bufusedPtr: number) => {
        const size = MEMORY_SIZE();
        bufLen = toU32(bufLen);
        bufPtr = CHECK_BOUNDS(size, bufPtr, bufLen);
        bufusedPtr = CHECK_BOUNDS(size, bufusedPtr, SIZE_U32);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_READDIR);
        const entries = realFs.readdirSync(RESOLVE_PATH(stats, ".").resolved, { withFileTypes: true });
        const bytes = Buffer.from(this.memory.buffer);
        const startPtr = bufPtr;
        const endPtr = bufPtr + bufLen;
        for (let i = Number(cookie); i < entries.length; i += 1) {
          // A header that does not fit fills the buffer and a name is cut: https://github.com/nodejs/node/blob/v26.3.0/deps/uvwasi/src/uvwasi.c#L1511-L1530
          if (endPtr - bufPtr < SIZE_DIRENT) {
            bufPtr = endPtr;
            break;
          }
          const entry = entries[i];
          const name = Buffer.from(entry.name);
          // Node leaves d_ino 0, and wasi-libc then calls path_filestat_get for each entry: https://github.com/nodejs/node/blob/v26.3.0/deps/uvwasi/src/uvwasi.c#L1480-L1482
          const rstats = realFs.lstatSync(path.resolve(stats.path, entry.name));
          this.view.setBigUint64(bufPtr, BigInt(i + 1), true);
          bufPtr += 8;
          this.view.setBigUint64(bufPtr, BigInt(rstats.ino), true);
          bufPtr += 8;
          this.view.setUint32(bufPtr, name.length, true);
          bufPtr += 4;
          let filetype;
          switch (true) {
            case rstats.isBlockDevice():
              filetype = WASI_FILETYPE_BLOCK_DEVICE;
              break;
            case rstats.isCharacterDevice():
              filetype = WASI_FILETYPE_CHARACTER_DEVICE;
              break;
            case rstats.isDirectory():
              filetype = WASI_FILETYPE_DIRECTORY;
              break;
            case rstats.isFIFO():
              filetype = WASI_FILETYPE_SOCKET_STREAM;
              break;
            case rstats.isFile():
              filetype = WASI_FILETYPE_REGULAR_FILE;
              break;
            case rstats.isSocket():
              filetype = WASI_FILETYPE_SOCKET_STREAM;
              break;
            case rstats.isSymbolicLink():
              filetype = WASI_FILETYPE_SYMBOLIC_LINK;
              break;
            default:
              filetype = WASI_FILETYPE_UNKNOWN;
              break;
          }
          this.view.setUint8(bufPtr, filetype);
          bufPtr += 1;
          bufPtr += 3;
          bufPtr += name.copy(bytes, bufPtr, 0, endPtr - bufPtr);
        }
        this.view.setUint32(bufusedPtr, bufPtr - startPtr, true);
        return WASI_ESUCCESS;
      }),
      fd_renumber: wrap((from: number, to: number) => {
        const fromEntry = CHECK_FD(from, BigInt(0));
        const toEntry = CHECK_FD(to, BigInt(0));
        if (from === to) return WASI_ESUCCESS;
        fs.closeSync(toEntry.real);
        this.FD_MAP.set(to, fromEntry);
        this.FD_MAP.delete(from);
        return WASI_ESUCCESS;
      }),
      fd_seek: wrap((fd: number, offset: bigint, whence: number, newOffsetPtr: number) => {
        newOffsetPtr = CHECK_BOUNDS(MEMORY_SIZE(), newOffsetPtr, SIZE_U64);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_SEEK);
        switch (whence) {
          case WASI_WHENCE_CUR:
            stats.offset = (stats.offset ? stats.offset : BigInt(0)) + BigInt(offset);
            break;
          case WASI_WHENCE_END:
            const { size } = this.fstatSync(stats.real);
            stats.offset = BigInt(size) + BigInt(offset);
            break;
          case WASI_WHENCE_SET:
            stats.offset = BigInt(offset);
            break;
        }
        if (stats.offset == null) {
          throw Error("stats.offset must be defined");
        }
        this.view.setBigUint64(newOffsetPtr, stats.offset, true);
        return WASI_ESUCCESS;
      }),
      fd_tell: wrap((fd: number, offsetPtr: number) => {
        offsetPtr = CHECK_BOUNDS(MEMORY_SIZE(), offsetPtr, SIZE_U64);
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_TELL);
        if (!stats.offset) {
          stats.offset = BigInt(0);
        }
        this.view.setBigUint64(offsetPtr, stats.offset, true);
        return WASI_ESUCCESS;
      }),
      fd_sync: wrap((fd: number) => {
        const stats = CHECK_FD(fd, WASI_RIGHT_FD_SYNC);
        fs.fsyncSync(stats.real);
        return WASI_ESUCCESS;
      }),
      path_create_directory: wrap((fd: number, pathPtr: number, pathLen: number) => {
        pathLen = toU32(pathLen);
        pathPtr = CHECK_BOUNDS(MEMORY_SIZE(), pathPtr, pathLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_PATH_CREATE_DIRECTORY);
        if (!stats.path) {
          return WASI_EINVAL;
        }
        const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
        realFs.mkdirSync(RESOLVE_ENTRY(stats, p));
        return WASI_ESUCCESS;
      }),
      path_filestat_get: wrap((fd: number, flags: number, pathPtr: number, pathLen: number, bufPtr: number) => {
        const size = MEMORY_SIZE();
        pathLen = toU32(pathLen);
        pathPtr = CHECK_BOUNDS(size, pathPtr, pathLen);
        bufPtr = CHECK_BOUNDS(size, bufPtr, SIZE_FILESTAT);
        const stats = CHECK_FD(fd, WASI_RIGHT_PATH_FILESTAT_GET);
        if (!stats.path) {
          return WASI_EINVAL;
        }
        const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
        const resolved = RESOLVE_ENTRY(stats, p, flags ? REAL_PATH : REAL_ENTRY);
        const rstats: $Node.Stats = flags && !isNative ? fs.statSync(resolved) : realFs.lstatSync(resolved);
        this.view.setBigUint64(bufPtr, BigInt(rstats.dev), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.ino), true);
        bufPtr += 8;
        this.view.setUint8(bufPtr, translateFileAttributes(this, void 0, rstats).filetype);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.nlink), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.size), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.atime.getTime() * 1e6), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.mtime.getTime() * 1e6), true);
        bufPtr += 8;
        this.view.setBigUint64(bufPtr, BigInt(rstats.ctime.getTime() * 1e6), true);
        return WASI_ESUCCESS;
      }),
      path_filestat_set_times: wrap(
        (
          fd: number,
          _dirflags: number,
          pathPtr: number,
          pathLen: number,
          stAtim: bigint,
          stMtim: bigint,
          fstflags: number,
        ) => {
          pathLen = toU32(pathLen);
          pathPtr = CHECK_BOUNDS(MEMORY_SIZE(), pathPtr, pathLen);
          const stats = CHECK_FD(fd, WASI_RIGHT_PATH_FILESTAT_SET_TIMES);
          if (!stats.path) {
            return WASI_EINVAL;
          }
          const rstats = this.fstatSync(stats.real);
          let atim: Date | number = rstats.atime;
          let mtim: Date | number = rstats.mtime;
          const n = nsToMs(now(WASI_CLOCK_REALTIME)!);
          const atimflags = WASI_FILESTAT_SET_ATIM | WASI_FILESTAT_SET_ATIM_NOW;
          if ((fstflags & atimflags) === atimflags) {
            return WASI_EINVAL;
          }
          const mtimflags = WASI_FILESTAT_SET_MTIM | WASI_FILESTAT_SET_MTIM_NOW;
          if ((fstflags & mtimflags) === mtimflags) {
            return WASI_EINVAL;
          }
          if ((fstflags & WASI_FILESTAT_SET_ATIM) === WASI_FILESTAT_SET_ATIM) {
            atim = nsToMs(stAtim);
          } else if ((fstflags & WASI_FILESTAT_SET_ATIM_NOW) === WASI_FILESTAT_SET_ATIM_NOW) {
            atim = n;
          }
          if ((fstflags & WASI_FILESTAT_SET_MTIM) === WASI_FILESTAT_SET_MTIM) {
            mtim = nsToMs(stMtim);
          } else if ((fstflags & WASI_FILESTAT_SET_MTIM_NOW) === WASI_FILESTAT_SET_MTIM_NOW) {
            mtim = n;
          }
          const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
          realFs.utimesSync(RESOLVE_ENTRY(stats, p, REAL_PATH), new Date(atim), new Date(mtim));
          return WASI_ESUCCESS;
        },
      ),
      path_link: wrap(
        (
          oldFd: number,
          _oldFlags: number,
          oldPath: number,
          oldPathLen: number,
          newFd: number,
          newPath: number,
          newPathLen: number,
        ) => {
          const size = MEMORY_SIZE();
          oldPathLen = toU32(oldPathLen);
          oldPath = CHECK_BOUNDS(size, oldPath, oldPathLen);
          newPathLen = toU32(newPathLen);
          newPath = CHECK_BOUNDS(size, newPath, newPathLen);
          const ostats = CHECK_FD(oldFd, WASI_RIGHT_PATH_LINK_SOURCE);
          const nstats = CHECK_FD(newFd, WASI_RIGHT_PATH_LINK_TARGET);
          if (!ostats.path || !nstats.path) {
            return WASI_EINVAL;
          }
          const op: string = Buffer.from(this.memory.buffer, oldPath, oldPathLen).toString();
          const np: string = Buffer.from(this.memory.buffer, newPath, newPathLen).toString();
          const from = RESOLVE_ENTRY(ostats, op);
          const to = RESOLVE_ENTRY(nstats, np);
          CHECK_MOVE(from, to);
          realFs.linkSync(from, to);
          return WASI_ESUCCESS;
        },
      ),
      path_open: wrap(
        (
          dirfd: number,
          _dirflags: number,
          pathPtr: number,
          pathLen: number,
          oflags: number,
          fsRightsBase: bigint | number,
          fsRightsInheriting: bigint | number,
          fsFlags: number,
          fdPtr: number,
        ) => {
          try {
            const size = MEMORY_SIZE();
            pathLen = toU32(pathLen);
            pathPtr = CHECK_BOUNDS(size, pathPtr, pathLen);
            fdPtr = CHECK_BOUNDS(size, fdPtr, SIZE_U32);
            const stats = CHECK_FD(dirfd, WASI_RIGHT_PATH_OPEN);
            fsRightsBase = BigInt.asUintN(64, BigInt(fsRightsBase));
            fsRightsInheriting = BigInt.asUintN(64, BigInt(fsRightsInheriting));
            const read = (fsRightsBase & (WASI_RIGHT_FD_READ | WASI_RIGHT_FD_READDIR)) !== BigInt(0);
            const write =
              (fsRightsBase &
                (WASI_RIGHT_FD_DATASYNC |
                  WASI_RIGHT_FD_WRITE |
                  WASI_RIGHT_FD_ALLOCATE |
                  WASI_RIGHT_FD_FILESTAT_SET_SIZE)) !==
              BigInt(0);
            let noflags;
            if (write && read) {
              noflags = nodeFsConstants.O_RDWR;
            } else if (read) {
              noflags = nodeFsConstants.O_RDONLY;
            } else if (write) {
              noflags = nodeFsConstants.O_WRONLY;
            }
            let neededBase = fsRightsBase | WASI_RIGHT_PATH_OPEN;
            let neededInheriting = fsRightsBase | fsRightsInheriting;
            if ((oflags & WASI_O_CREAT) !== 0) {
              noflags |= nodeFsConstants.O_CREAT;
              neededBase |= WASI_RIGHT_PATH_CREATE_FILE;
            }
            if ((oflags & WASI_O_DIRECTORY) !== 0) {
              noflags |= nodeFsConstants.O_DIRECTORY;
            }
            if ((oflags & WASI_O_EXCL) !== 0) {
              noflags |= nodeFsConstants.O_EXCL;
            }
            if ((oflags & WASI_O_TRUNC) !== 0) {
              noflags |= nodeFsConstants.O_TRUNC;
              neededBase |= WASI_RIGHT_PATH_FILESTAT_SET_SIZE;
            }
            if ((fsFlags & WASI_FDFLAG_APPEND) !== 0) {
              noflags |= nodeFsConstants.O_APPEND;
            }
            if ((fsFlags & WASI_FDFLAG_DSYNC) !== 0) {
              const O_DSYNC = nodeFsConstants.O_DSYNC;
              noflags |= O_DSYNC ? O_DSYNC : nodeFsConstants.O_SYNC;
              neededInheriting |= WASI_RIGHT_FD_DATASYNC;
            }
            if ((fsFlags & WASI_FDFLAG_NONBLOCK) !== 0) {
              noflags |= nodeFsConstants.O_NONBLOCK;
            }
            if ((fsFlags & WASI_FDFLAG_RSYNC) !== 0) {
              const O_RSYNC = nodeFsConstants.O_RSYNC;
              noflags |= O_RSYNC ? O_RSYNC : nodeFsConstants.O_SYNC;
              neededInheriting |= WASI_RIGHT_FD_SYNC;
            }
            if ((fsFlags & WASI_FDFLAG_SYNC) !== 0) {
              noflags |= nodeFsConstants.O_SYNC;
              neededInheriting |= WASI_RIGHT_FD_SYNC;
            }
            if (write && (noflags & (nodeFsConstants.O_APPEND | nodeFsConstants.O_TRUNC)) === 0) {
              neededInheriting |= WASI_RIGHT_FD_SEEK;
            }
            const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
            if (p == "dev/tty") {
              this.view.setUint32(fdPtr, WASI_STDIN_FILENO, true);
              return WASI_ESUCCESS;
            }
            if (p.startsWith("proc/")) {
              throw new WASIError(WASI_EBADF);
            }
            const { resolved: fullUnresolved, verifiedPath } = RESOLVE_PATH(stats, p);
            let full;
            try {
              full = verifiedPath === fullUnresolved ? verifiedPath : fs.realpathSync(fullUnresolved);
            } catch (e) {
              if ((e as WASICaughtError | null | undefined)?.code === "ENOENT") {
                // The final component may legitimately not exist yet (e.g.
                // O_CREAT), but the rest of the path must not be redirected
                // by symlinks: resolve the parent directory and re-attach
                // the final component. A dangling symlink as the final
                // component would still redirect the create, so reject it.
                const parentDir = path.dirname(fullUnresolved);
                const lastComponent = path.basename(fullUnresolved);
                let realParent = parentDir;
                try {
                  realParent = fs.realpathSync(parentDir);
                } catch (e2) {
                  if ((e2 as WASICaughtError | null | undefined)?.code !== "ENOENT") throw e2;
                }
                full = path.join(realParent, lastComponent);
                let finalIsLink = false;
                try {
                  finalIsLink = fs.lstatSync(full).isSymbolicLink();
                } catch {}
                if (finalIsLink) {
                  throw new WASIError(WASI_ENOTCAPABLE);
                }
              } else {
                throw e;
              }
            }
            // It becomes the base of a descriptor, and another thread may have moved a link since RESOLVE_PATH.
            if (!isContained(stats.path, full)) {
              throw new WASIError(WASI_ENOTCAPABLE);
            }
            // Windows has no O_DIRECTORY.
            if (process.platform === "win32" && (oflags & WASI_O_DIRECTORY) !== 0 && !fs.statSync(full).isDirectory()) {
              throw new WASIError(WASI_ENOTDIR);
            }
            let isDirectory;
            if (write) {
              try {
                isDirectory = fs.statSync(full).isDirectory();
              } catch {}
            }
            let realfd;
            if (!write && isDirectory) {
              realfd = realFs.openSync(full, nodeFsConstants.O_RDONLY);
            } else {
              realfd = realFs.openSync(full, noflags);
            }
            const newfd = this.getUnusedFileDescriptor();
            this.FD_MAP.set(newfd, {
              real: realfd,
              filetype: void 0,
              rights: {
                base: neededBase,
                inheriting: neededInheriting,
              },
              path: full,
            });
            stat(this, newfd);
            this.view.setUint32(fdPtr, newfd, true);
          } catch (e) {
            if (e instanceof WASIError) {
              return e.errno;
            }
            throw e;
          }
          return WASI_ESUCCESS;
        },
      ),
      path_readlink: wrap(
        (fd: number, pathPtr: number, pathLen: number, buf: number, bufLen: number, bufused: number) => {
          const size = MEMORY_SIZE();
          pathLen = toU32(pathLen);
          pathPtr = CHECK_BOUNDS(size, pathPtr, pathLen);
          bufLen = toU32(bufLen);
          buf = CHECK_BOUNDS(size, buf, bufLen);
          bufused = CHECK_BOUNDS(size, bufused, SIZE_U32);
          const stats = CHECK_FD(fd, WASI_RIGHT_PATH_READLINK);
          if (!stats.path) {
            return WASI_EINVAL;
          }
          const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
          const full = RESOLVE_ENTRY(stats, p);
          let r = realFs.readlinkSync(full);
          if (process.platform === "win32") r = r.replaceAll("\\", "/");
          const used = Buffer.from(this.memory.buffer).write(r, buf, bufLen);
          this.view.setUint32(bufused, used, true);
          return WASI_ESUCCESS;
        },
      ),
      path_remove_directory: wrap((fd: number, pathPtr: number, pathLen: number) => {
        pathLen = toU32(pathLen);
        pathPtr = CHECK_BOUNDS(MEMORY_SIZE(), pathPtr, pathLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_PATH_REMOVE_DIRECTORY);
        if (!stats.path) {
          return WASI_EINVAL;
        }
        const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
        realFs.rmdirSync(RESOLVE_ENTRY(stats, p, REAL_CHILD));
        return WASI_ESUCCESS;
      }),
      path_rename: wrap(
        (oldFd: number, oldPath: number, oldPathLen: number, newFd: number, newPath: number, newPathLen: number) => {
          const size = MEMORY_SIZE();
          oldPathLen = toU32(oldPathLen);
          oldPath = CHECK_BOUNDS(size, oldPath, oldPathLen);
          newPathLen = toU32(newPathLen);
          newPath = CHECK_BOUNDS(size, newPath, newPathLen);
          const ostats = CHECK_FD(oldFd, WASI_RIGHT_PATH_RENAME_SOURCE);
          const nstats = CHECK_FD(newFd, WASI_RIGHT_PATH_RENAME_TARGET);
          if (!ostats.path || !nstats.path) {
            return WASI_EINVAL;
          }
          const op: string = Buffer.from(this.memory.buffer, oldPath, oldPathLen).toString();
          const np: string = Buffer.from(this.memory.buffer, newPath, newPathLen).toString();
          const from = RESOLVE_ENTRY(ostats, op, REAL_CHILD);
          const to = RESOLVE_ENTRY(nstats, np, REAL_CHILD);
          CHECK_MOVE(from, to);
          realFs.renameSync(from, to);
          return WASI_ESUCCESS;
        },
      ),
      path_symlink: wrap((oldPath: number, oldPathLen: number, fd: number, newPath: number, newPathLen: number) => {
        const size = MEMORY_SIZE();
        oldPathLen = toU32(oldPathLen);
        oldPath = CHECK_BOUNDS(size, oldPath, oldPathLen);
        newPathLen = toU32(newPathLen);
        newPath = CHECK_BOUNDS(size, newPath, newPathLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_PATH_SYMLINK);
        if (!stats.path) {
          return WASI_EINVAL;
        }
        const op: string = Buffer.from(this.memory.buffer, oldPath, oldPathLen).toString();
        const np: string = Buffer.from(this.memory.buffer, newPath, newPathLen).toString();
        // "C:name" has a root and is not absolute.
        if (path.parse(op).root) {
          return WASI_EPERM;
        }
        if (countParentSteps(op)) {
          return WASI_ENOTCAPABLE;
        }
        const link = RESOLVE_ENTRY(stats, np);
        RESOLVE_PATH(stats, path.join(np, "..", op));
        realFs.symlinkSync(op, link);
        return WASI_ESUCCESS;
      }),
      path_unlink_file: wrap((fd: number, pathPtr: number, pathLen: number) => {
        pathLen = toU32(pathLen);
        pathPtr = CHECK_BOUNDS(MEMORY_SIZE(), pathPtr, pathLen);
        const stats = CHECK_FD(fd, WASI_RIGHT_PATH_UNLINK_FILE);
        if (!stats.path) {
          return WASI_EINVAL;
        }
        const p: string = Buffer.from(this.memory.buffer, pathPtr, pathLen).toString();
        realFs.unlinkSync(RESOLVE_ENTRY(stats, p, REAL_CHILD));
        return WASI_ESUCCESS;
      }),
      poll_oneoff: (sin: number, sout: number, nsubscriptions: number, neventsPtr: number) => {
        if (!isU32(nsubscriptions)) return WASI_EINVAL;
        nsubscriptions >>>= 0;
        const size = MEMORY_SIZE();
        const errno =
          boundsErrno(size, sin, nsubscriptions * SIZE_SUBSCRIPTION) ||
          boundsErrno(size, sout, nsubscriptions * SIZE_EVENT) ||
          boundsErrno(size, neventsPtr, SIZE_U32);
        if (errno) return errno;
        sin >>>= 0;
        sout >>>= 0;
        neventsPtr >>>= 0;
        if (nsubscriptions === 0) return WASI_EINVAL;
        const startNs = BigInt(bindings.hrtime());
        let clock: { userdata: bigint; waitNs: bigint } | undefined;
        const ready: { userdata: bigint; errno: number; type: number; flags: number }[] = [];
        const waiting: { userdata: bigint; type: number; real: number }[] = [];
        for (let i = 0; i < nsubscriptions; i++, sin += SIZE_SUBSCRIPTION) {
          const userdata = this.view.getBigUint64(sin, true);
          const type = this.view.getUint8(sin + 8);
          switch (type) {
            case WASI_EVENTTYPE_CLOCK: {
              const t = now(this.view.getUint32(sin + 16, true));
              if (t == null) {
                ready.push({ userdata, errno: WASI_EINVAL, type, flags: 0 });
                break;
              }
              const timeout = this.view.getBigUint64(sin + 24, true);
              const isAbsolute = this.view.getUint16(sin + 40, true) === WASI_SUBSCRIPTION_CLOCK_ABSTIME;
              const waitNs = isAbsolute ? timeout - BigInt(t) : timeout;
              if (clock === undefined || waitNs < clock.waitNs) clock = { userdata, waitNs };
              break;
            }
            case WASI_EVENTTYPE_FD_READ:
            case WASI_EVENTTYPE_FD_WRITE: {
              const fd = this.view.getUint32(sin + 16, true);
              const entry = this.FD_MAP.get(fd);
              if (!entry) {
                ready.push({ userdata, errno: WASI_EBADF, type, flags: 0 });
              } else if ((entry.rights.base & WASI_RIGHT_POLL_FD_READWRITE) === BigInt(0)) {
                ready.push({ userdata, errno: WASI_ENOTCAPABLE, type, flags: 0 });
              } else if (
                (fd === WASI_STDIN_FILENO && this.getStdin) ||
                (fd === WASI_STDOUT_FILENO && this.sendStdout) ||
                (fd === WASI_STDERR_FILENO && this.sendStderr)
              ) {
                ready.push({ userdata, errno: WASI_ESUCCESS, type, flags: 0 });
              } else if (process.platform === "win32") {
                ready.push({ userdata, errno: WASI_ENOSYS, type, flags: 0 });
              } else {
                waiting.push({ userdata, type, real: entry.real });
              }
              break;
            }
            default:
              return WASI_EINVAL;
          }
        }

        const remainingNs = () => clock!.waitNs - (BigInt(bindings.hrtime()) - startNs);
        const waitingCount = waiting.length;
        if (process.platform !== "win32" && waitingCount > 0) {
          const fds = new Int32Array(waitingCount * 2);
          for (;;) {
            for (let i = 0; i < waitingCount; i++) {
              fds[i * 2] = waiting[i].real;
              fds[i * 2 + 1] = waiting[i].type === WASI_EVENTTYPE_FD_WRITE ? 1 : 0;
            }
            let timeoutMs = -1;
            if (ready.length > 0) timeoutMs = 0;
            else if (clock) timeoutMs = Math.min(Math.max(Math.ceil(Number(remainingNs()) / 1e6), 0), 0x7fffffff);
            const count = pollFileDescriptors(fds, timeoutMs);
            if (count < 0) return WASI_EIO;
            if (count > 0 || ready.length > 0 || (clock && remainingNs() <= 0)) break;
          }
          for (let i = 0; i < waiting.length; i++) {
            const result = fds[i * 2 + 1];
            if (result === 0) continue;
            const { userdata, type } = waiting[i];
            ready.push({
              userdata,
              errno: result & POLL_INVALID ? WASI_EBADF : result & POLL_ERROR ? WASI_EIO : WASI_ESUCCESS,
              type,
              flags: result & POLL_HANGUP ? WASI_EVENT_FD_READWRITE_HANGUP : 0,
            });
          }
        } else if (ready.length === 0) {
          const waitTimeNs = remainingNs();
          if (waitTimeNs >= 1e6) this.sleep.$call(this, nsToMs(waitTimeNs));
        }
        if (ready.length === 0) {
          ready.push({ userdata: clock!.userdata, errno: WASI_ESUCCESS, type: WASI_EVENTTYPE_CLOCK, flags: 0 });
        }

        // sleep is a binding of the host, and it may have grown the memory.
        this.refreshMemory();
        for (const { userdata, errno, type, flags } of ready) {
          new Uint8Array(this.memory.buffer, sout, SIZE_EVENT).fill(0);
          this.view.setBigUint64(sout, userdata, true);
          this.view.setUint16(sout + 8, errno, true);
          this.view.setUint8(sout + 10, type);
          this.view.setUint16(sout + 24, flags, true);
          sout += SIZE_EVENT;
        }
        this.view.setUint32(neventsPtr, ready.length, true);
        return WASI_ESUCCESS;
      },
      proc_exit: (rval: number) => {
        bindings.exit(rval);
        return WASI_ESUCCESS;
      },
      proc_raise: (sig: number) => {
        if (!(sig in SIGNAL_MAP)) {
          return WASI_EINVAL;
        }
        bindings.kill(SIGNAL_MAP[sig]);
        return WASI_ESUCCESS;
      },
      random_get: (bufPtr: number, bufLen: number) => {
        if (!isU32(bufLen)) return WASI_EINVAL;
        bufLen >>>= 0;
        const errno = boundsErrno(MEMORY_SIZE(), bufPtr, bufLen);
        if (errno) return errno;
        bufPtr >>>= 0;
        // Not `crypto.getRandomValues`: a system call does not take the argument rules of a Web API.
        fillRandom(new Uint8Array(this.memory.buffer, bufPtr, bufLen));
        return WASI_ESUCCESS;
      },
      sched_yield() {
        return WASI_ESUCCESS;
      },
      sock_accept: wrap((fd: number, _flags: number, fdPtr: number) => {
        CHECK_BOUNDS(MEMORY_SIZE(), fdPtr, SIZE_U32);
        CHECK_FD(fd, BigInt(0));
        return WASI_ENOTSUP;
      }),
      sock_recv() {
        return WASI_ENOSYS;
      },
      sock_send() {
        return WASI_ENOSYS;
      },
      sock_shutdown() {
        return WASI_ENOSYS;
      },
      sock_fcntlSetFlags(_fd: number, _flags: number) {
        return WASI_ENOSYS;
      },
    };

    const { wasiImport } = this;
    const self = this;
    for (const key of Object.keys(wasiImport)) {
      const hostFunction = wasiImport[key];
      wasiImport[key] = function () {
        if (self.memory === undefined) throw $ERR_WASI_NOT_STARTED("wasi.start() has not been called");
        return hostFunction.$apply(undefined, arguments);
      };
    }

    let returnOnExit = readOption(wasiConfig, "returnOnExit");
    if (returnOnExit === undefined) returnOnExit = true;
    validateBoolean(returnOnExit, "options.returnOnExit");
    if (returnOnExit) wasiImport.proc_exit = wasiReturnOnProcExit.bind(this);

    this[kSetMemory] = memory => {
      if (!isWebAssemblyMemory(memory)) {
        const err: any = new TypeError(`"instance.exports.memory" property must be a WebAssembly.Memory object`);
        err.code = "ERR_INVALID_ARG_TYPE";
        throw err;
      }
      this.setMemory(memory);
    };
    this[kStarted] = false;
    this[kExitCode] = 0;
    this[kInstance] = undefined;
  }
  fstatSync(real_fd: number) {
    if (real_fd <= 2) {
      try {
        return this.bindings.fs.fstatSync(real_fd);
      } catch {
        const now = new Date();
        return {
          dev: 0,
          mode: 8592,
          nlink: 1,
          uid: 0,
          gid: 0,
          rdev: 0,
          blksize: 65536,
          ino: 0,
          size: 0,
          blocks: 0,
          atimeMs: now.valueOf(),
          mtimeMs: now.valueOf(),
          ctimeMs: now.valueOf(),
          birthtimeMs: 0,
          atime: new Date(),
          mtime: new Date(),
          ctime: new Date(),
          birthtime: new Date(0),
        };
      }
    }
    return this.bindings.fs.fstatSync(real_fd);
  }
  shortPause() {
    if (this.sleep == null) return;
    const now = new Date().valueOf();
    if (now - this.lastStdin > 2e3) {
      this.sleep(50);
    }
  }
  getUnusedFileDescriptor(start = 3) {
    let fd = start;
    while (this.FD_MAP.has(fd)) {
      fd += 1;
    }
    if (fd > SC_OPEN_MAX) {
      throw Error("no available file descriptors");
    }
    return fd;
  }
  refreshMemory() {
    const buffer = this.memory.buffer;
    if (!this.view || this.view.buffer !== buffer) {
      this.view = new DataView(buffer);
    }
  }
  setMemory(memory: WebAssembly.Memory) {
    this.memory = memory;
  }
  finalizeBindings(
    instance: WASIInstance,
    { memory = instance?.exports?.memory }: { memory?: WebAssembly.Memory } = kEmptyObject,
  ) {
    if (this[kStarted]) throw $ERR_WASI_ALREADY_STARTED("WASI instance has already started");

    validateObject(instance, "instance");
    validateObject(instance.exports, "instance.exports");

    this[kSetMemory](memory);

    this[kInstance] = instance;
    this[kStarted] = true;
  }
  start(instance: WASIInstance, memory?: WebAssembly.Memory | null) {
    this.finalizeBindings(instance, memory == null ? undefined : { memory });

    const { _start, _initialize } = this[kInstance]!.exports;

    validateFunction(_start, "instance.exports._start");
    validateUndefined(_initialize, "instance.exports._initialize");

    try {
      _start!();
    } catch (err) {
      if (err !== kExitCode) throw err;
    }

    return this[kExitCode];
  }
  initialize(instance: WASIInstance) {
    this.finalizeBindings(instance);

    const { _start, _initialize } = this[kInstance]!.exports;

    validateUndefined(_start, "instance.exports._start");
    if (_initialize !== undefined) {
      validateFunction(_initialize, "instance.exports._initialize");
      _initialize();
    }
  }
  getImportObject() {
    return { [this[kBindingName]]: this.wasiImport };
  }
  getImports(module2: WebAssembly.Module) {
    let namespace: string | null = null;
    const imports: { module: string; name: string; kind: string }[] = WebAssembly.Module.imports(module2);

    for (let imp of imports) {
      if (imp.kind !== "function") {
        continue;
      }
      if (!imp.module.startsWith("wasi_")) {
        continue;
      }

      namespace = imp.module;
      break;
    }

    switch (namespace) {
      case "wasi_unstable":
        return {
          wasi_unstable: this.wasiImport,
        };
      case "wasi_snapshot_preview1":
        return {
          wasi_snapshot_preview1: this.wasiImport,
        };
      default: {
        throw new Error(
          "No WASI namespace found. Only wasi_unstable and wasi_snapshot_preview1 are supported.\n\nList of imports:\n\n" +
            imports.map(({ name, kind, module }) => `${module}:${name} (${kind})`).join("\n") +
            "\n",
        );
      }
    }
  }
}

export default { WASI };
