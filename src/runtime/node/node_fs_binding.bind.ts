import * as b from "../../codegen/bindgen-lib.ts";
import {
  fsOperandUses,
  heapsOfViews,
  readFileLaterOperandUses,
  readFileSyncOperandUses,
} from "../../codegen/builtins/host/fs-operands.ts";
import { callbacksOfFsCell } from "../../codegen/builtins/host/native-cells.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::node::node_fs_binding" });

/** Arguments are parsed in `node_fs.rs`, which throws Node's errors. */
const operation = (length: number, ...returns: readonly (string | table.TableType["spec"])[]) =>
  ({
    args: { args: b.any.variadic },
    returns: b.any.returning(...returns),
    capability: "js",
    throws: true,
    length,
  }) as const;

/** `x` and `xSync` run what an argument names while they parse it, and `readFile` a function under `buffer` of its options: `NodeFS::dispatch` never enters JavaScript. */
const parsesArguments = (length: number, returns: table.TableType, args: readonly table.UseSpec[] = fsOperandUses) =>
  ({
    ...operation(length, returns.spec),
    runsOnlyOperandCode: true,
    uses: { this: table.inspected, args },
    reads: heapsOfViews,
    writes: heapsOfViews,
  }) as const;

/** `FsCompletion::reject` (node_fs.rs) and `reject_before_schedule`: an error of the system, that of a signal that has aborted, or that of a result that cannot be made. */
const error = table.union(table.instance("Error"), table.instance("RangeError"));
const calledLaterWith = (...args: table.TableType[]) =>
  table.called({
    afterwards: "TouchesOnlyWhatRowNames",
    times: "Later",
    this: table.undefined,
    args,
    result: "Ignored",
  });

/**
 * `xCb` keeps its callback (`FsCompletion::Callback`) and calls it once the operation is done: with the error and nothing else, or with `null` and the result.
 * Where it fails before anything is scheduled it queues the callback with the error, and for that it calls process.nextTick.
 */
const callsBack = (length: number, value: table.TableType, args: readonly table.UseSpec[] = fsOperandUses) =>
  ({
    ...operation(length, table.undefined.spec),
    uses: {
      this: table.inspected,
      args: [
        ...args,
        table.storedIn(table.nativeCell(callbacksOfFsCell)),
        calledLaterWith(error),
        calledLaterWith(table.strictNull, value),
      ],
    },
  }) as const;

/** `[length of x, length of xSync]`. `xCb` is `x` with a leading callback. */
const operations: Record<string, readonly [number, number]> = {
  access: [3, 2],
  appendFile: [4, 3],
  chmod: [3, 2],
  chown: [4, 3],
  close: [1, 1],
  copyFile: [4, 3],
  exists: [2, 1],
  fchmod: [3, 2],
  fchown: [4, 3],
  fdatasync: [2, 1],
  fstat: [1, 1],
  fsync: [2, 1],
  ftruncate: [1, 1],
  futimes: [4, 3],
  lchmod: [3, 2],
  lchown: [4, 3],
  link: [3, 2],
  lstat: [1, 1],
  lutimes: [4, 3],
  mkdir: [3, 2],
  mkdtemp: [3, 2],
  open: [4, 3],
  read: [6, 5],
  readdir: [3, 2],
  readFile: [3, 2],
  readlink: [3, 2],
  readv: [4, 3],
  realpath: [3, 2],
  realpathNative: [3, 3],
  rename: [3, 2],
  rm: [3, 2],
  rmdir: [3, 2],
  stat: [1, 1],
  statfs: [2, 2],
  symlink: [4, 3],
  truncate: [3, 2],
  unlink: [2, 1],
  utimes: [4, 3],
  write: [6, 5],
  writeFile: [4, 3],
  writev: [4, 3],
};

/** `StringOrBytes::fs_to_js` of bytes that the operation owns. */
const textOrBytes = table.union(table.string, table.instance("Buffer")).fresh;
/** As `textOrBytes`, or a Buffer over the bytes of the view under `buffer` of the options. */
const textOrSharedBytes = table.union(table.string, table.instance("Buffer"));
const stats = table.union(table.instance("Stats"), table.instance("BigIntStats")).fresh;
const statsIfFound = table.union(table.instance("Stats"), table.instance("BigIntStats"), table.undefined).fresh;

/** What `FsReturn::fs_to_js` makes of the `ret::*` of the operation (node_fs.rs), where that is not `undefined`. */
const results: Record<string, table.TableType> = {
  access: table.strictNull,
  exists: table.bool,
  fstat: stats,
  lstat: statsIfFound,
  mkdir: table.union(table.string, table.undefined),
  mkdtemp: textOrBytes,
  open: table.i32,
  read: table.f64,
  readdir: table
    .instance("Array")
    .holding({ element: table.union(table.string, table.instance("Buffer"), table.instance("Dirent")).fresh }).fresh,
  readFile: textOrSharedBytes,
  readlink: textOrBytes,
  readv: table.f64,
  realpath: textOrBytes,
  realpathNative: textOrBytes,
  stat: statsIfFound,
  // NodeFSStatFSBinding.cpp: an ordinary object with eight numbers or bigints. Its prototype is an object that nothing else leads to.
  statfs: table.instance("Object"),
  write: table.f64,
  writev: table.f64,
};
const resultOf = (name: string) => results[name] ?? table.undefined;
/** The operations that do more with an argument than `fsOperandUses` says: `[x and xCb, xSync]`. */
const operandUses: Record<string, readonly [readonly table.UseSpec[], readonly table.UseSpec[]]> = {
  readFile: [readFileLaterOperandUses("args"), readFileSyncOperandUses],
};
/** `FsCompletion::Promise`: a promise of its own for each call. */
const promiseOf = (value: table.TableType) => table.instance("Promise").holding({ value, reason: error }).fresh;

const constructorOf = (path: string) =>
  ({ getter: b.any.returning(table.builtin(path).spec), capability: "js" }) as const;

/** The default export of `src/js/internal/fs/binding.ts`. */
export const NodeJSFS = b.class({
  rustPath: "crate::node::node_fs_binding::Binding",
  types: [table.exactType("$Node.NodeJSFS"), table.exactType("$Bindgen.NodeJSFS")],
  proto: Object.fromEntries(
    [
      ...Object.entries(operations).flatMap(([name, [length, syncLength]]) => [
        [name, parsesArguments(length, promiseOf(resultOf(name)), operandUses[name]?.[0])] as const,
        [`${name}Cb`, callsBack(length + 1, resultOf(name), operandUses[name]?.[0])] as const,
        [`${name}Sync`, parsesArguments(syncLength, resultOf(name), operandUses[name]?.[1])] as const,
      ]),
      ["cp", parsesArguments(2, promiseOf(table.undefined))] as const,
      ["cpSync", parsesArguments(2, table.undefined)] as const,
      ["watch", operation(3, "FSWatcher", "undefined")] as const,
      ["watchFile", operation(3, "StatWatcher", "undefined")] as const,
      ["Dirent", constructorOf("%Dirent%")] as const,
      ["Stats", constructorOf("%Stats%")] as const,
      ["BigIntStats", constructorOf("%BigIntStats%")] as const,
    ].sort(([x], [y]) => x.localeCompare(y)),
  ),
});

export const binding = b.value({ returns: NodeJSFS, capability: "js" });

/** `fs.xSync` for compiled code (src/js/ahead-of-time/node/fs.ts). `bun run` binds a method of the binding instead. */
const syncFunction = (name: string) => {
  const { uses, ...method } = parsesArguments(operations[name][1], resultOf(name), operandUses[name]?.[1]);
  return b.fn({ ...method, name: `${name}Sync`, uses: { args: uses.args }, replacesBoundFunction: true });
};
export const appendFileSync = syncFunction("appendFile");
export const chmodSync = syncFunction("chmod");
export const closeSync = syncFunction("close");
export const existsSync = syncFunction("exists");
export const fstatSync = syncFunction("fstat");
export const fsyncSync = syncFunction("fsync");
export const lstatSync = syncFunction("lstat");
export const openSync = syncFunction("open");
export const readdirSync = syncFunction("readdir");
export const readFileSync = syncFunction("readFile");
export const statSync = syncFunction("stat");
export const unlinkSync = syncFunction("unlink");

/** For the walk of `fs.realpathSync` on Windows, which has asked `--permission` about the whole path. */
export const lstatSyncUnchecked = b.fn({
  args: { args: b.any.variadic },
  returns: b.any,
  capability: "js",
  throws: true,
  length: 2,
});

/** For paths that `realpath` has returned: the calls that `node:wasi` makes follow no symbolic link that has appeared since. Windows follows it. */
export const realPathBinding = b.value({ returns: NodeJSFS, capability: "js" });

/** For a path under which the system finds no file: the bytes that the executable holds, or the path on disk that the program means. */
export const findEmbeddedFile = b.fn({
  args: { path: b.string.utf8 },
  returns: b.any.returning("Buffer", "string", "undefined"),
  capability: "js",
  throws: true,
});

/** `fs.createReadStream` / `fs.createWriteStream`'s `windowsHandle`. Windows only. */
export const windowsHandleToFd = b.fn({ args: { handle: b.any }, returns: b.i32, capability: "js", throws: true });

export const RmOptions = b.dictionary({
  retryDelay: b.u32,
  maxRetries: b.u32,
  recursive: b.bool,
  force: b.bool,
});
/** `(path, options)`, parsed as `fs.rm` parses them. */
export const rmOptionsForTesting = b.fn({
  args: { args: b.any.variadic },
  returns: RmOptions,
  capability: "js",
  throws: true,
  length: 2,
});
export const stringToFlagsForTesting = b.fn({ args: { flags: b.any }, returns: b.i32, capability: "js", throws: true });
/** Without `size` it makes nothing. */
export const createMemfdForTesting = b.fn({
  args: { size: b.f64.optional },
  returns: b.i32.optional,
  capability: "js",
  throws: true,
  length: 1,
});
