"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../rust/bytes.ts";
import { caught, orNull } from "../../../rust/core.ts";
import { nameAndVersion } from "../../../rust/identity.ts";
import { foreseeStore, linkTree } from "../../../rust/linking.ts";
import { Records } from "../../../rust/records.ts";
import { Installing, finishInstallers, installAhead } from "../../../rust/threads.ts";
import { Vec, only, pinned } from "../../../rust/vec.ts";
import { Relaxed, ch, int, letters, subarray, u64 } from "dough";
import { ThrownInstallErrorError } from "../../ahead.ts";
import { FileKind, fdCwd } from "../../bun-core/util.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext22, autoHashContextCtxEql_U64 } from "../../collections/zig-hash-map.ts";
import type { Integrity } from "../../install/integrity.ts";
import {
  type InstallResult,
  InstallResultKind,
  LinkBatch,
  type LinkJob,
  type PackageFiles,
  type PackageInstall,
  type Staging,
  makeOpenRealDir,
  openDir,
} from "../../install/package-install.ts";
import { mayFold } from "../../install/package-installer.ts";
import { INBOX } from "../../install/package-manager.ts";
import type { ResolutionType } from "../../install/resolution.ts";
import { wake } from "./package-manager-real.ts";
import { byFirstThread } from "../threading.ts";
import { basename } from "../../paths/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { stringSlice } from "../../semver/index.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { NOFOLLOW, NONBLOCK, O_CLOEXEC, RDONLY, exists, iterate } from "../../sys/index.ts";
import { hashWithSeed } from "../../wyhash/index.ts";

const LEFT: Lasting<usize[]> = only<usize>(0);

/** How many jobs of the next batch have been handed out */
const BEGUN: Lasting<usize[]> = only<usize>(0);

function handOut(some: Lasting<LinkJob[]>, staging: Staging): void {
  let was: usize = LEFT[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(LEFT, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  const task = (given: Installing): void => {
    const it = pinned(new LinkBatch(new Records<LinkJob>(), staging));
    for (const item of some) it.link(item);
    byFirstThread(() => {
      let was: usize = LEFT[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(LEFT, 0, was, was - 1);
        isDone = old === was;
        was = old;
      }
      if (was === 1) {
        wake(INBOX);
        return;
      }
    });
  };
  installAhead(task);
}

/** What has begun has to stay in its place. */
export function makeRoom(jobs: Pinned<Records<LinkJob>>, most: usize): void {
  "use inline";
  if (BEGUN[0] > 0) finishInstallers();
  if (INBOX.pendingTasksAt[0] === 0) jobs.reserve(most);
}

export function LinkBatchBegin(jobs: Lasting<LinkJob[]>, staging: Staging): void {
  "use inline";
  const some = subarray(jobs, BEGUN[0]);
  if (some.length >= 4 && INBOX.pendingTasksAt[0] === 0) {
    const given = jobs.length;
    BEGUN[0] = given;
    handOut(some, staging);
  }
}

export function giveUp(): void {
  "use inline";
  if (LEFT[0] > 0) finishInstallers();
  BEGUN[0] = 0;
}

export function run(it: Pinned<LinkBatch>, runTasks: (a: Lasting<usize[]>) => void): void {
  const begun = Relaxed.exchange(BEGUN, 0, 0);
  if (it.jobs.length === 1) {
    const job = it.jobs.room[0];
    it.link(job);
    return;
  }
  const size = Math.min(Math.max(Math.trunc(it.jobs.length / 64), 1), 4);
  const count = Math.trunc((it.jobs.length - begun + size - 1) / size);
  for (let i = 0; i < count; i++) {
    const from = begun + i * size;
    const to = Math.min(begun + i * size + size, it.jobs.length);
    const some = subarray(it.jobs.room, from, to);
    handOut(some, it.staging);
  }
  if (INBOX.pendingTasksAt[0] === 0) {
    finishInstallers();
    return;
  }
  runTasks(LEFT);
}

export function installWithHardlink(
  it: Pinned<PackageFiles>,
  to: Pinned<Dir>,
  skipDirs: Lasting<Bytes[]>,
): InstallResult | ThrownInstallErrorError {
  if (skipDirs.length === 0) {
    const result = openDir(it.cacheDir, it.cacheDirSubpath);
    if (!(result instanceof ThrownInstallErrorError)) {
      using from = result;
      const result2 = caught((): Pinned<Dir> => makeOpenRealDir(to, it.destinationDirSubpath), ThrownSysErrorError);
      if (!(result2 instanceof ThrownSysErrorError)) {
        using to = result2;
        if (linkTree(from.fd, to.fd, 0xfff)) return { kind: InstallResultKind.Success };
      }
    }
  }
  const installWithHardlink2 = it.installWithHardlink(to, skipDirs);
  if (installWithHardlink2 instanceof ThrownInstallErrorError) return installWithHardlink2;
  return installWithHardlink2;
}

/** What was in `node_modules` when the command began */
class Installed implements Value {
  constructor(
    public found: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>> | null,
    public tasks: usize,
  ) {}
}

const ROOT: Bytes = bytesOf("node_modules");

const INSTALLED: Pinned<Installed> = new Installed(null, 0);

function PackageInstallInstalled(): Pinned<Installed> {
  return INSTALLED;
}

function key(folder: Bytes, name: Bytes, version: Bytes): u64 {
  "use inline";
  let seed: u64 = 0n;
  for (const item of [folder, name, version] as const) seed = hashWithSeed(seed, item);
  return seed;
}

/** A link may be taken away. */
function foldersIn(path: Bytes): Vec<Pinned<Buf>> {
  const names = pinned(new Vec<Pinned<Buf>>());
  let kept: Pinned<Dir> | null = null;
  try {
    let result: Pinned<Dir> | ThrownSysErrorError;
    try {
      const made = Dir.cwd();
      kept = made;
      result = made.openAtWith(path, RDONLY | O_CLOEXEC | NOFOLLOW);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) {
      using dir = result;
      const entries = iterate(dir.fd);
      for (;;) {
        const entry = caught(() => entries.next(), ThrownSysErrorError);
        if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
        if (entry.kind === FileKind.Directory && !mayFold(entry.name)) names.push(concat(path, letters("/"), entry.name));
      }
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  return names.moved();
}

function lookAt(folder: Bytes, text: Bytes, found: Pinned<Vec<u64>>): void {
  if (basename(folder)[0] === ch("@")) {
    for (const item of foldersIn(folder).all()) lookAt(item.bytes(), text, found);
    return;
  }
  const file = caught(
    (): Pinned<File> => File.openat(fdCwd(), concat(folder, letters("/package.json")).bytes(), RDONLY | NONBLOCK, 0),
    ThrownSysErrorError,
  );
  if (!!(file instanceof ThrownSysErrorError)) return;
  let fileLives = true;
  try {
    const orNull2: usize | null = orNull(() => file.read(text), ThrownSysErrorError);
    const places: u64 = orNull2 !== null && orNull2 < text.length ? nameAndVersion(text.subarray(0, orNull2)) : 0n;
    fileLives = false;
    file.drop();
    if (places !== 0n) {
      const part = (it: u64): Bytes => text.subarray(int(it & 0xffffn), int(it & 0xffffn) + int((it >> 16n) & 0xffffn));
      found.push(key(folder.subarray(ROOT.length + 1), part(places), part(places >> 32n)));
    }
    for (const item of foldersIn(concat(folder, letters("/"), ROOT).bytes()).all()) lookAt(item.bytes(), text, found);
    return;
  } finally {
    if (fileLives) file.drop();
  }
}

/** While this thread finds out what ought to be there */
export function lookAtWhatIsInstalled(): void {
  finishInstallers();
  PackageInstallInstalled().found = null;
  if (exists(letters("node_modules/.bun"))) {
    foreseeStore(concat(FileSystem.get().topLevelDirWithoutTrailingSlash(), letters("/")).bytes());
    return;
  }
  const next = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
  PackageInstallInstalled().found = next;
  const list = pinned(foldersIn(ROOT));
  const count = Math.trunc((list.length + 32 - 1) / 32);
  for (let i = 0; i < count; i++) {
    const from = i * 32;
    const to = Math.min(i * 32 + 32, list.length);
    const some = subarray(list.room, from, to);
    PackageInstallInstalled().tasks++;
    installAhead(given => {
      const text = pinned(Buf.filled(0x8000, 0));
      const found = pinned(new Vec<u64>());
      for (const item of some) lookAt(item.bytes(), text.bytes(), found);
      byFirstThread(() => {
        PackageInstallInstalled().tasks--;
        const installed2 = PackageInstallInstalled();
        const all = installed2.found;
        if (all !== null) {
          for (const item of found.all()) all.insertTrue(item, true, autoHashContextCtxEql_U64);
          return;
        }
      });
    });
  }
}

export function verifyPackageJsonNameAndVersion(it: Pinned<PackageInstall>, root: Pinned<Dir>): boolean {
  if (PackageInstallInstalled().tasks > 0) finishInstallers();
  const name = stringSlice(it.packageName, it.lockfile.buffers.stringBytes.bytes());
  const folder = it.destinationDirSubpath;
  const wanted = (): u64 => {
    if (it.nodeModules.treeId === 0) return key(folder, name, it.packageVersion);
    const self = pinned(it.nodeModules.pathFromRoot(folder));
    return key(self.asSlice(), name, it.packageVersion);
  };
  const installed = PackageInstallInstalled();
  const all = installed.found;
  const wasFound = all !== null && all.remove_2(wanted()) !== null;
  return wasFound || it.verifyPackageJsonNameAndVersion(root);
}

/** Another folder may be meant by that name. */
export function verify(
  it: Pinned<PackageInstall>,
  resolution: Pinned<ResolutionType<u64>>,
  integrity: Pinned<Integrity>,
  skipsVerify: boolean,
  root: Pinned<Dir>,
): boolean {
  "use inline";
  const isRight = it.verify(resolution, integrity, skipsVerify, root);
  if (!isRight && mayFold(it.destinationDirSubpath)) PackageInstallInstalled().found = null;
  return isRight;
}
