"use dough";
import * as fs from "./fs-sync.ts";

const custom = Symbol.for("nodejs.util.promisify.custom");

/** Wrong arguments are seen at once, what the system says is heard later. */
function later(given, run, count = 2) {
  const done = given.pop();
  if (typeof done !== "function") $$mustBe("cb", "of type function", given.length === 0 || typeof done === "string" ? undefined : done);
  $$check(!given.at(-1)?.signal?.aborted);
  let made, failure;
  try {
    made = run(...given);
  } catch (e) {
    if (e.syscall === undefined) throw e;
    failure = e;
  }
  $$offThread(() => {}).then(() => $$asCallback(() => (failure ? done(failure) : count === 1 ? done(null) : count === 2 ? done(null, made) : done(null, ...made))));
}

export function access(...given) {
  later(given, fs.accessSync, 1);
}

export function appendFile(...given) {
  later(given, fs.appendFileSync);
}

export function chmod(...given) {
  later(given, fs.chmodSync);
}

export function chown(...given) {
  later(given, fs.chownSync);
}

export function copyFile(...given) {
  later(given, fs.copyFileSync);
}

export function lchown(...given) {
  later(given, fs.lchownSync);
}

export function link(...given) {
  later(given, fs.linkSync);
}

export function lstat(...given) {
  later(given, fs.lstatSync);
}

export function lutimes(...given) {
  later(given, fs.lutimesSync);
}

export function mkdir(...given) {
  later(given, fs.mkdirSync);
}

export function mkdtemp(...given) {
  later(given, fs.mkdtempSync);
}

export function open(...given) {
  later(given, fs.openSync);
}

export function opendir(...given) {
  later(given, fs.opendirSync);
}

export function readFile(...given) {
  later(given, fs.readFileSync);
}

export function readdir(...given) {
  later(given, fs.readdirSync);
}

export function readlink(...given) {
  later(given, fs.readlinkSync);
}

export function rename(...given) {
  later(given, fs.renameSync);
}

export function rm(...given) {
  later(given, fs.rmSync);
}

export function rmdir(...given) {
  later(given, fs.rmdirSync);
}

export function stat(...given) {
  later(given, fs.statSync);
}

export function statfs(...given) {
  later(given, fs.statfsSync);
}

export function symlink(...given) {
  later(given, fs.symlinkSync, 1);
}

export function truncate(...given) {
  later(given, fs.truncateSync);
}

export function unlink(...given) {
  later(given, fs.unlinkSync);
}

export function utimes(...given) {
  later(given, fs.utimesSync);
}

export function writeFile(...given) {
  later(given, fs.writeFileSync);
}

export function close(fd, done = () => {}) {
  later([fd, done], fs.closeSync, 1);
}

export function fchmod(...given) {
  later(given, fs.fchmodSync);
}

export function fchown(...given) {
  later(given, fs.fchownSync);
}

export function fdatasync(...given) {
  later(given, fs.fdatasyncSync);
}

export function fstat(...given) {
  later(given, fs.fstatSync);
}

export function fsync(...given) {
  later(given, fs.fsyncSync);
}

export function ftruncate(...given) {
  later(given, fs.ftruncateSync);
}

export function futimes(...given) {
  later(given, fs.futimesSync);
}

export function realpath(...given) {
  later(given, fs.realpathSync);
}
realpath.native = (...given) => later(given, fs.realpathSync.native);

export function cp(...given) {
  later(given, fs.cpSync, 1);
}

export function exists(path, done) {
  later([path, (e, is) => done(is)], fs.existsSync);
}
exists[custom] = path => new Promise(resolve => exists(path, resolve));

function named(f, first, second) {
  f[custom] = (...given) => new Promise((resolve, reject) => f(...given, (e, a, b) => (e ? reject(e) : resolve({ [first]: a, [second]: b }))));
}

export function read(...given) {
  const run = (fd, into = {}, ...rest) => {
    if (!ArrayBuffer.isView(into)) (rest = [into]), (into = into.buffer ?? Buffer.alloc(16384));
    return [fs.readSync(fd, into, ...rest), into];
  };
  later(given, run, 3);
}
named(read, "bytesRead", "buffer");

export function write(...given) {
  later(given, (fd, data, ...rest) => [fs.writeSync(fd, data, ...rest), data], 3);
}
named(write, "bytesWritten", "buffer");

export function readv(...given) {
  later(given, (fd, all, position) => [fs.readvSync(fd, all, position), all], 3);
}
named(readv, "bytesRead", "buffers");

export function writev(...given) {
  later(given, (fd, all, position) => [fs.writevSync(fd, all, position), all], 3);
}
named(writev, "bytesWritten", "buffers");
