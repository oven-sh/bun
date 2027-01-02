// More of node:fs, through Bun's own code. If that fails, the engine tries again and words the error.
// Spelled, without the system library: "(node:)?fs(\/promises)?"

const isPath = x => isOnDisk(x) && x.length > 0 && x.length < 1024 && !x.includes("\0") && isWellFormed(textOnly(x));
const isSwitch = (options, key) =>
  key === "recursive" ? typeof options.recursive === "boolean" : key === "force" && typeof options.force === "boolean";
function works(name, file, other, a = 0, b = 0) {
  "use shared";
  return $c_native_take_number(callNative(Native.fileCall, name, file, other, a, b, 0, 0) - 1) === 0;
}
const namesDirectory = path => !$c_sys_status(-1, path, 0) && kindOfLastFile() === FILE_KINDS.isDirectory;
const changeNow = (name, file, other, a = 0, b = 0) =>
  !(name === "rm" && !a && namesDirectory(textOnly(file))) &&
  !(name === "copyFile" && (mayBlock(file) || mayBlock(other))) &&
  works(name, file, other, a, b);
/** If the arguments are usual, each returns what the function does. */
const CHANGES = {
  rm: (change, path, options = {}) =>
    isPath(path) &&
    $is(options, "object") &&
    !$is(options, "remote") &&
    $prototypeOf(options) === Object.prototype &&
    namesOf(options, false).every(key => isSwitch(options, key)) &&
    change("rm", textOnly(path), "", +(options.recursive === true), +(options.force === true)),
  mkdtemp: (change, path, options) =>
    isPath(path) && !path.endsWith("X") && options === undefined && change("mkdtemp", textOnly(path), "utf8"),
  copyFile: (change, from, to, mode) =>
    isPath(from) && isPath(to) && mode === undefined && change("copyFile", textOnly(from), textOnly(to)),
  symlink: (change, target, path, type) =>
    isPath(target) && isPath(path) && type === undefined && change("symlink", textOnly(path), textOnly(target)),
  link: (change, from, to) => isPath(from) && isPath(to) && change("link", textOnly(from), textOnly(to)),
  truncate: (change, path, length = 0) =>
    isPath(path) && isUpTo(length, 2 ** 31) && change("truncate", textOnly(path), "", numberOnly(length)),
  fsync: (change, fd) => isDescriptor(fd) && change("fsync", numberOnly(fd), ""),
};
for (const [name, attempt] of __mixed ? Object.entries(CHANGES) : []) {
  const narrow = (x, options) =>
    name !== "mkdtemp" ? undefined : options === undefined ? textOnly(x) : textOrHandle(x, options);
  const result = () => (name === "mkdtemp" ? textOnly($c_native_take_text(0)) : undefined);
  HOST[`node:fs.${name}Sync`] = function call(path, ...rest) {
    "use list";
    if (($runtimeOnly(), attempt(changeNow, path, ...rest))) return result();
    return narrow((__open ? forward : onBytes)(call, undefined, path, ...rest), rest[0]);
  };
  if (name !== "fsync")
    HOST[`node:fs/promises.${name}`] = function call(path, ...rest) {
      "use list";
      if (($runtimeOnly(), !engineLeads && inlinesFiles() && attempt(changeNow, path, ...rest)))
        return afterTask(result());
      const promise = newPromise();
      const inEngine = () =>
        followInEngine(promise, hostOnly(forward(call, undefined, path, ...rest)), x => narrow(x, rest[0]), false);
      const done = value => answerLater(() => void resolvePromise(promise, value));
      const change = (_, file, other, a = 0, b = 0) => {
        const unlinked = count => {
          const errno = errnoOfReply(count);
          !errno || (errno === ENOENT && b) ? done(undefined) : inEngine();
        };
        // Bun first asks whether it is a directory, and goes on in a later turn.
        if (name === "rm" && !a) answerLater(() => startChange("unlink", file, "", 0, 0, unlinked));
        // The engine must not try again: by then, the program may have made the file. The error of mkdtemp has the name that was tried.
        else
          changeOnThread(name, file, other, name === "mkdtemp" ? 1 : a, b, rejecterOf(promise), () => done(result()));
        return true;
      };
      return !engineLeads && !inlinesFiles() && attempt(change, path, ...rest) ? promise : inEngine();
    };
}
