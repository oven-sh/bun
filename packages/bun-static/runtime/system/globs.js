// Bun.Glob, over Bun's own matcher and walker.
// Spelled: \b(Glob|matchesGlob|watch)\b

const { WAITING, newCall, start } = require("./files");
const { constructInEngine, tag } = require("./interfaces");

/** Together with the current directory, a longer one may be an error. */
const MAX_PATH = 1000;
const isUsual = path => !path.includes("\0") && !path.startsWith("/$" + "bunfs");

/** Reads the options once. Undefined if the engine has to complain of them. */
function optionsOf(given) {
  if (given == null || typeof given === "string") return { __proto__: null, cwd: given };
  if (typeof given !== "object" || given instanceof String) return;
  const { onlyFiles, throwErrorOnBrokenSymlink, followSymlinks, absolute, cwd, dot } = $optionsIn(given);
  return { onlyFiles, throwErrorOnBrokenSymlink, followSymlinks, absolute, cwd, dot };
}
/** For "scan" in node_fs_static_tier.rs. */
function callFor(pattern, { onlyFiles, throwErrorOnBrokenSymlink, followSymlinks, absolute, cwd, dot }) {
  if (typeof (cwd ??= "") !== "string" || !isUsual(cwd) || !isUsual(pattern) || cwd.length > MAX_PATH) return;
  const flags = [onlyFiles ?? true, throwErrorOnBrokenSymlink, followSymlinks, absolute, dot];
  const bits = flags.reduce((bits, flag, n) => (flag ? bits | (1 << n) : bits), 0);
  const current = $prelude.directory();
  if (current && current.length <= MAX_PATH)
    return newCall(WAITING, reply => reply.pop() && reply, cwd, pattern + current, Buffer.byteLength(pattern), bits);
}

const inEngine = (key, glob, ...args) => $prelude.engine("call", $inEngine("Bun.Glob").prototype[key], glob, ...args);

class Glob {
  #pattern;
  #bytes;
  constructor(pattern) {
    if (typeof pattern !== "string") return constructInEngine(Glob, new.target, arguments, "Bun.Glob");
    this.#bytes = Buffer.from((this.#pattern = pattern));
    // The engine has to see the methods of a subclass.
    if (new.target === Glob) $prelude.crossesAs(this, Glob.#makeReal);
  }
  /** One that the program has added to crosses as it is. */
  static #makeReal() {
    if (!Reflect.ownKeys(this).length) return Glob.#real(this);
  }
  static #has = o => typeof o === "object" && o !== null && #pattern in o;
  /** A glob never changes, so the engine can have a new one each time. */
  static #real = o => (Glob.#has(o) ? constructInEngine(Glob, Glob, [o.#pattern], "Bun.Glob") : o);

  match(path) {
    if (typeof path === "string" && Glob.#has(this)) return $sys.globMatches(this.#bytes, path);
    return arguments.length ? inEngine("match", Glob.#real(this), path) : inEngine("match", Glob.#real(this));
  }
  scan(given) {
    const options = Glob.#has(this) ? optionsOf(given) : undefined;
    const slowly = () => inEngine("scan", Glob.#real(this), options ?? given);
    const call = options && callFor(this.#pattern, options);
    if (!call) return slowly();
    const paths = new Promise((resolve, reject) => start("glob", call, resolve, reject));
    return (async function* iter() {
      yield* (await paths) ?? slowly();
    })();
  }
  scanSync(given) {
    const options = Glob.#has(this) ? optionsOf(given) : undefined;
    const call = options && callFor(this.#pattern, options);
    let reply, errno;
    do reply = call ? $sys.fileCall("glob", call.file, call.other, call.a, call.b) : [0];
    while ($prelude.mayOpenAgain((errno = reply.pop())));
    if (errno) throw require("./errors").systemError(errno, ...reply);
    if (!call?.convert(reply)) return inEngine("scanSync", Glob.#real(this), options ?? given);
    return (function* iter() {
      yield* reply;
    })();
  }
}
for (const key of ["match", "scan", "scanSync"])
  Object.defineProperty(Glob.prototype, key, { __proto__: null, enumerable: true, configurable: key !== "match" });
for (const key of ["scan", "scanSync"])
  Object.defineProperty(Glob.prototype[key], "name", { __proto__: null, value: "" });
tag(Glob.prototype, "Glob");

$provide("Bun.Glob", $standsFor(Glob, "Bun.Glob"));

const matcher = (name, normalize) =>
  function matchesGlob(path, pattern) {
    if (typeof path !== "string" || typeof pattern !== "string") return $prelude.original(name)(path, pattern);
    return $sys.globMatches(Buffer.from(normalize(pattern)), normalize(path));
  }.bind();
$provide(
  "node:path.matchesGlob",
  matcher("node:path.matchesGlob", text => text),
);
$provide(
  "node:path.win32.matchesGlob",
  matcher("node:path.win32.matchesGlob", text => text.replaceAll("\\", "/")),
);
