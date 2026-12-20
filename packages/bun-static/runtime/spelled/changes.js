// More of node:fs, through Bun's own code. If that fails, the engine tries again and words the error.
// Spelled, without the system library: "(node:)?fs(\/promises)?"

const isPath = x => isOnDisk(x) && x.length > 0 && x.length < 1024 && !x.includes("\0") && isWellFormed(textOnly(x));
const isSwitch = (options, key) =>
  key === "recursive" ? typeof options.recursive === "boolean" : key === "force" && typeof options.force === "boolean";
function works(name, file, other, a = 0, b = 0) {
  "use shared";
  return $c_native_take_number(callNative(Native.fileCall, name, file, other, a, b, 0, 0) - 1) === 0;
}
/** Each returns true or a path if it has worked. */
const CHANGES = {
  rm: (path, options = {}) =>
    isPath(path) &&
    $is(options, "object") &&
    !$is(options, "remote") &&
    $prototypeOf(options) === Object.prototype &&
    namesOf(options, false).every(key => isSwitch(options, key)) &&
    (options.recursive === true ||
      $c_sys_status(-1, textOnly(path), 0) !== 0 ||
      kindOfLastFile() !== FILE_KINDS.isDirectory) &&
    works("rm", textOnly(path), "", +(options.recursive === true), +(options.force === true)),
  mkdtemp: (path, options) =>
    isPath(path) &&
    !path.endsWith("X") &&
    options === undefined &&
    works("mkdtemp", textOnly(path), "utf8") &&
    textOnly($c_native_take_text(0)),
  copyFile: (from, to, mode) =>
    isPath(from) &&
    isPath(to) &&
    mode === undefined &&
    !mayBlock(from) &&
    !mayBlock(to) &&
    works("copyFile", textOnly(from), textOnly(to)),
  symlink: (target, path, type) =>
    isPath(target) && isPath(path) && type === undefined && works("symlink", textOnly(path), textOnly(target)),
  link: (from, to) => isPath(from) && isPath(to) && works("link", textOnly(from), textOnly(to)),
  truncate: (path, length = 0) =>
    isPath(path) && isUpTo(length, 2 ** 31) && works("truncate", textOnly(path), "", numberOnly(length)),
  fsync: fd => isDescriptor(fd) && works("fsync", numberOnly(fd), ""),
};
for (const [name, attempt] of __mixed ? Object.entries(CHANGES) : []) {
  const narrow = (x, options) =>
    name !== "mkdtemp" ? undefined : options === undefined ? textOnly(x) : textOrHandle(x, options);
  HOST[`node:fs.${name}Sync`] = function call(path, ...rest) {
    "use list";
    const done = ($runtimeOnly(), attempt(path, ...rest));
    return narrow(done || (__open ? forward : onBytes)(call, undefined, path, ...rest), rest[0]);
  };
  if (name !== "fsync")
    HOST[`node:fs/promises.${name}`] = function call(path, ...rest) {
      "use list";
      const done = ($runtimeOnly(), !engineLeads && attempt(path, ...rest));
      if (done) return later(-1, narrow(done));
      return followInEngine(
        newPromise(),
        hostOnly(forward(call, undefined, path, ...rest)),
        x => narrow(x, rest[0]),
        false,
      );
    };
}
