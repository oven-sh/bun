import * as fs from "./node-fs.ts";
import { $asCallback, $offThread } from "./timers.ts";

/** Wrong arguments are seen at once. */
function failed(done, e: unknown): void {
  check(!(e instanceof TypeError || e instanceof RangeError));
  $asCallback(() => void $calledLoosely(done, [e as Error]));
}

function later(run, done): void {
  $offThread(run).then(
    made => $asCallback(() => void done(null, made)),
    (e: unknown) => failed(done, e),
  );
}

function after(run, done): void {
  $offThread(run).then(
    () => $asCallback(() => void $calledLoosely(done, [null, undefined])),
    (e: unknown) => failed(done, e),
  );
}

function barely(run, done, nothing): void {
  $offThread(run).then(
    () => $asCallback(() => void $calledLoosely(done, [nothing])),
    (e: unknown) => failed(done, e),
  );
}

export function exists(path, done): void {
  $offThread(() => fs.existsSync(path)).then(is => $asCallback(() => void $calledLoosely(done, [is])));
}

export function access(a, b, done?): void {
  if (typeof b === "function") return barely(() => fs.accessSync(a), b, null);
  barely(() => fs.accessSync(a, b), done, null);
}

export function appendFile(a, b, c, done?): void {
  if (typeof c === "function") return after(() => fs.appendFileSync(a, b), c);
  after(() => (fs.$heed(c), fs.appendFileSync(a, b, c)), done);
}

export function chmod(a, b, done): void {
  after(() => fs.chmodSync(a, b), done);
}

export function close(a, done): void {
  barely(() => fs.closeSync(a), done, null);
}

export function copyFile(a, b, c, done?): void {
  if (typeof c === "function") return after(() => fs.copyFileSync(a, b), c);
  after(() => fs.copyFileSync(a, b, c), done);
}

export function fstat(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.fstatSync(a), b);
  later(() => fs.fstatSync(a, b), done);
}

export function fsync(a, done): void {
  after(() => fs.fsyncSync(a), done);
}

export function ftruncate(a, b, done?): void {
  if (typeof b === "function") return after(() => fs.ftruncateSync(a), b);
  after(() => fs.ftruncateSync(a, b), done);
}

export function link(a, b, done): void {
  after(() => fs.linkSync(a, b), done);
}

export function lstat(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.lstatSync(a), b);
  later(() => fs.lstatSync(a, b), done);
}

export function mkdir(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.mkdirSync(a), b);
  later(() => fs.mkdirSync(a, b), done);
}

export function mkdtemp(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.mkdtempSync(a), b);
  later(() => fs.mkdtempSync(a, b), done);
}

export function open(a, b, c?, done?): void {
  if (typeof b === "function") return later(() => fs.openSync(a), b);
  if (typeof c === "function") return later(() => fs.openSync(a, b), c);
  later(() => fs.openSync(a, b, c), done);
}

export function readFile(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.readFileSync(a), b);
  later(() => (fs.$heed(b), fs.readFileSync(a, b)), done);
}

export function readdir(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.readdirSync(a), b);
  later(() => fs.readdirSync(a, b), done);
}

export function readlink(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.readlinkSync(a), b);
  later(() => fs.readlinkSync(a, b), done);
}

export function realpath(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.realpathSync(a), b);
  later(() => fs.realpathSync(a, b), done);
}

export function rename(a, b, done): void {
  after(() => fs.renameSync(a, b), done);
}

export function rm(a, b, done?): void {
  if (typeof b === "function") return after(() => fs.rmSync(a), b);
  after(() => fs.rmSync(a, b), done);
}

export function rmdir(a, b, done?): void {
  if (typeof b === "function") return after(() => fs.rmdirSync(a), b);
  after(() => fs.rmdirSync(a, b), done);
}

export function stat(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.statSync(a), b);
  later(() => fs.statSync(a, b), done);
}

export function symlink(a, b, c, done?): void {
  if (typeof c === "function") return barely(() => fs.symlinkSync(a, b), c, undefined);
  barely(() => fs.symlinkSync(a, b, c), done, undefined);
}

export function truncate(a, b, done?): void {
  if (typeof b === "function") return after(() => fs.truncateSync(a), b);
  after(() => fs.truncateSync(a, b), done);
}

export function unlink(a, done): void {
  after(() => fs.unlinkSync(a), done);
}

export function writeFile(a, b, c, done?): void {
  if (typeof c === "function") return after(() => fs.writeFileSync(a, b), c);
  after(() => (fs.$heed(c), fs.writeFileSync(a, b, c)), done);
}

export function chown(a, b, c, done): void {
  after(() => fs.chownSync(a, b, c), done);
}

export function lchown(a, b, c, done): void {
  after(() => fs.lchownSync(a, b, c), done);
}

export function fchown(a, b, c, done): void {
  after(() => fs.fchownSync(a, b, c), done);
}

export function fchmod(a, b, done): void {
  after(() => fs.fchmodSync(a, b), done);
}

export function fdatasync(a, done): void {
  after(() => fs.fdatasyncSync(a), done);
}

export function utimes(a, b, c, done): void {
  after(() => fs.utimesSync(a, b, c), done);
}

export function lutimes(a, b, c, done): void {
  after(() => fs.lutimesSync(a, b, c), done);
}

export function futimes(a, b, c, done): void {
  after(() => fs.futimesSync(a, b, c), done);
}

export function statfs(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.statfsSync(a), b);
  later(() => fs.statfsSync(a, b), done);
}

export function opendir(a, b, done?): void {
  if (typeof b === "function") return later(() => fs.opendirSync(a), b);
  later(() => fs.opendirSync(a, b), done);
}

export function cp(a, b, c, done?): void {
  if (typeof c === "function") return barely(() => fs.cpSync(a, b), c, null);
  barely(() => fs.cpSync(a, b, c), done, null);
}

function counted(run: Own<() => number>, what, done): void {
  $offThread(run).then(
    count => void $calledLoosely(done, [null, count, what]),
    (e: unknown) => void $calledLoosely(done, [e as Error]),
  );
}

export function read(fd, into, a?, b?, c?, done?): void {
  if (typeof into === "function" || $kindOf(into) !== $Kind.Typed) $leaveClosed("This is there for programs without types");
  if (typeof a === "function") return counted(() => fs.readSync(fd, into), into, a);
  if (typeof b === "function") return counted(() => fs.readSync(fd, into, a), into, b);
  counted(() => fs.readSync(fd, into, a, b, c), into, done);
}

export function write(fd, data, a?, b?, c?, done?): void {
  if (typeof a === "function") return counted(() => fs.writeSync(fd, data), data, a);
  if (typeof b === "function") return counted(() => fs.writeSync(fd, data, a), data, b);
  if (typeof c === "function") return counted(() => fs.writeSync(fd, data, a, b), data, c);
  counted(() => fs.writeSync(fd, data, a, b, c), data, done);
}

export function readv(fd, all, a, done?): void {
  if (typeof a === "function") return counted(() => fs.readvSync(fd, all), all, a);
  counted(() => fs.readvSync(fd, all, a), all, done);
}

export function writev(fd, all, a, done?): void {
  if (typeof a === "function") return counted(() => fs.writevSync(fd, all), all, a);
  counted(() => fs.writevSync(fd, all, a), all, done);
}
