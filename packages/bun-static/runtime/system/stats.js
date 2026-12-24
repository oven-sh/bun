// The results of node:fs that have classes. "r" is a reply of node_fs_static_tier.rs.

const tagged = (o, value) => Object.defineProperty(o, Symbol.toStringTag, { value, configurable: true });
/** With the kind that a mode has, and the one that an entry of a directory has. */
const KINDS = [
  ["isBlockDevice", 6, 7],
  ["isCharacterDevice", 2, 6],
  ["isDirectory", 4, 2],
  ["isFIFO", 1, 4],
  ["isFile", 8, 1],
  ["isSocket", 12, 5],
  ["isSymbolicLink", 10, 3],
];

function withMembers(C) {
  for (const [name, kind] of KINDS)
    C.prototype[name] = function () {
      if (!$isObject(this)) return;
      const { mode } = this;
      return (((typeof mode === "number" ? mode : Number(mode)) >> 12) & 15) === kind;
    };
  for (const name of ["atime", "mtime", "ctime", "birthtime"]) {
    const key = `${name}Ms`;
    function set(value) {
      if (!$isObject(this)) return;
      const d = { value, writable: true, enumerable: true, configurable: true };
      Reflect.defineProperty(this, name, $prelude.mayInheritOptions() ? { __proto__: null, ...d } : d);
    }
    function get() {
      if (!$isObject(this)) return;
      const date = new Date(Number(this[key]));
      return (this !== C.prototype && !$prelude.partsOfProxy(this) && set.call(this, date), date);
    }
    Object.defineProperty(C.prototype, name, { get, set, enumerable: true, configurable: true });
  }
  return (tagged(C.prototype, C.name), C);
}
function Stats(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs) {
  const s = new.target === Stats ? this : $nativeInstance(this, new.target, Stats);
  ((s.dev = dev), (s.ino = ino), (s.mode = mode), (s.nlink = nlink), (s.uid = uid), (s.gid = gid), (s.rdev = rdev));
  ((s.size = size), (s.blksize = blksize), (s.blocks = blocks));
  ((s.atimeMs = atimeMs), (s.mtimeMs = mtimeMs), (s.ctimeMs = ctimeMs), (s.birthtimeMs = birthtimeMs));
  return s;
}
$standsFor(withMembers(Stats), "node:fs.Stats");
const msAt = (r, n) => r[n] * 1e3 + r[n + 1] / 1e6;
// prettier-ignore
const statsOf = r => new Stats(+r[0], r[2], r[3], r[4], r[5], +r[6], r[8], +r[1], +r[7], +r[9], msAt(r, 10), msAt(r, 12), msAt(r, 14), msAt(r, 16));

const wholeMsAt = (r, n) => BigInt(r[n] * 1e3 + (r[n] < 0 ? Math.ceil : Math.floor)(r[n + 1] / 1e6));
const nsAt = (r, n) => BigInt(r[n]) * 1000000000n + BigInt(r[n + 1]);
function BigIntStats(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks, ...times) {
  const s = $nativeInstance(this, new.target, BigIntStats);
  if (dev === undefined) return s;
  const ms = times.map(ns => Number(ns) / 1e6);
  Object.assign(s, new Stats(dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks, ...ms));
  [s.atimeNs, s.mtimeNs, s.ctimeNs, s.birthtimeNs] = times;
  return s;
}
withMembers(BigIntStats);
function exactStatsOf(r) {
  const s = new BigIntStats();
  ((s.dev = BigInt(r[0])), (s.ino = BigInt(r[1])), (s.mode = BigInt(r[2])), (s.nlink = BigInt(r[3])));
  ((s.uid = BigInt(r[4])), (s.gid = BigInt(r[5])), (s.rdev = BigInt(r[6])), (s.size = BigInt(r[7])));
  ((s.blksize = BigInt(r[8])), (s.blocks = BigInt(r[9])));
  ((s.atimeMs = wholeMsAt(r, 10)), (s.mtimeMs = wholeMsAt(r, 12)));
  ((s.ctimeMs = wholeMsAt(r, 14)), (s.birthtimeMs = wholeMsAt(r, 16)));
  ((s.atimeNs = nsAt(r, 10)), (s.mtimeNs = nsAt(r, 12)), (s.ctimeNs = nsAt(r, 14)), (s.birthtimeNs = nsAt(r, 16)));
  return s;
}

const volumeMaker =
  (convert, name, prototype = tagged({}, name)) =>
  r => {
    const [type, bsize, frsize, blocks, bfree, bavail, files, ffree] = r.map(x => convert(x));
    return { __proto__: prototype, type, bsize, frsize, blocks, bfree, bavail, files, ffree };
  };

class Dirent {
  #kind;
  constructor(name, kind, path) {
    ((this.#kind = kind), (this.name = name), (this.path = path), (this.parentPath = path));
  }
  static {
    for (const [name, , kind] of KINDS)
      this.prototype[name] = function () {
        return $isObject(this) && #kind in this && this.#kind === kind;
      };
  }
}
tagged($standsFor(Dirent, "node:fs.Dirent").prototype, "Dirent");
function entriesOf(r) {
  const entries = [];
  // 0 stands for the path of the one before.
  for (let n = 0, path; n < r.length; n += 3)
    entries.push(new Dirent(r[n], r[n + 1], r[n + 2] === 0 ? path : (path = r[n + 2])));
  return entries;
}

module.exports = {
  Stats,
  BigIntStats,
  Dirent,
  statsOf,
  exactStatsOf,
  entriesOf,
  volumeOf: volumeMaker(Number, "StatFs"),
  exactVolumeOf: volumeMaker(BigInt, "BigIntStatFs"),
};
