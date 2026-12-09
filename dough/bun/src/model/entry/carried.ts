"use on demand";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, i64, int, letters, wrapI64 } from "dough";
import { fdCwd } from "../../bun-core/util.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { isBunStandaloneFilePath } from "../../options-types/index.ts";
import {
  FLAGS_OF_WRITES,
  changeInExecutable,
  creationInExecutable,
  creationOverEmbeddedFile,
  folderCreationError,
  forgetInExecutable,
  forgetRenamedFile,
  forgetUnaskedFiles,
  graphBeforeDisk,
  holdsMoreThanDisk,
  isInExecutable,
  isOnDiskAt,
  isSourcePathInExecutable,
  liesBelowEmbeddedFile,
  noteFoundOnDisk,
  noteProcessStart,
  noteWrittenFile,
  refuseEmbeddedWrite,
  refuseOpenForWrite,
  refusesRenameOver,
} from "../../runtime/node/node-fs.ts";
import { SourcePathKind, StandaloneModuleGraph, findWrittenFile } from "../../standalone-graph/compiled-program.ts";
import { SysErrorError } from "../../sys/error.ts";
import { TAG_open, exists } from "../../sys/index.ts";

export function graphFor(path: Bytes): Pinned<StandaloneModuleGraph> | null {
  "use inline";
  const ref = StandaloneModuleGraph.getRef();
  return ref !== null && ref.mayAnswerFor(path) ? ref : null;
}

export function mayBeHeld(path: Bytes): boolean {
  return graphFor(path) !== null;
}

/** 0 nothing, 1 a file, 2 a folder, 3 and 4 the same if it can only be asked about */
export function whatIsHeld(path: Bytes): u8 {
  const graph = graphFor(path);
  if (graph === null) return 0;
  if (graph.containsFile(path)) return 1;
  if (graph.findDir(path)) return 2;
  if (!isBunStandaloneFilePath(path) && isOnDiskAt(fdCwd(), path)) return 0;
  const kind = graph.sourcePathKind(path);
  const x = kind !== null ? (kind === SourcePathKind.File ? 3 : 4) : 0;
  return x;
}

export function nameOfHeldData(path: Bytes): Bytes | null {
  const graph = graphFor(path);
  if (graph === null) return null;
  const data = graph.findData(path);
  return data !== null ? data.name : null;
}

export function nameOfWrittenFile(path: Bytes): Bytes | null {
  return findWrittenFile(path);
}

/** Folders end in a slash. */
export function namesHeldIn(path: Bytes, goesDown: boolean): Pinned<Vec<Bytes>> | null {
  const graph = graphFor(path);
  if (graph === null) return null;
  const listed = graph.readdir(path, goesDown);
  if (listed === null) return null;
  const all = listed.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(all.length);
  for (const item of all) {
    const buffer = pinned(concat(item[0], item[1] ? letters("/") : NOTHING));
    vec.push(buffer.bytes());
  }
  return vec;
}

/** As `statx` has it */
export function factsOfHeld(path: Bytes): Pinned<Vec<i64>> | null {
  const graph = graphFor(path);
  if (graph === null) return null;
  const it = graph.stat(path) ?? graph.sourcePathStat(path);
  if (it === null) return null;
  const device = int(it.stDev & 0xffffffffn);
  const wrapI642 = (low: u32, high: u32): i64 => i64(low) | wrapI64(i64(high) << 32n);
  const owner = wrapI642(int(it.stNlink & 0xffffffffn), it.stUid);
  const mode = wrapI642(it.stGid, it.stMode);
  const facts = pinned(
    vecOf<i64>([wrapI642(0xfff, int(it.stBlksize & 0xffffffffn)), 0n, owner, mode, wrapI64(it.stIno), it.stSize, it.stBlocks, 0n]),
  );
  for (let item = 0; item < 4; item++) facts.pushAll(it.stMtime, it.stMtimeNsec);
  facts.push(0n);
  facts.push(wrapI642((device >>> 8) & 0xfff, (device & 255) | ((device >>> 12) & 0xfff00)));
  return facts;
}

/** An error, 0 if there is nothing to do, or 1 if it is up to the system */
export function beforeDeed(deed: u8, path: Bytes, other: Bytes, how: i32): i32 {
  const refused = (is: boolean, errno: SystemErrno): Pinned<SysErrorError> | null => (is ? SysErrorError.fromCode(errno, TAG_open) : null);
  const change = (): Pinned<SysErrorError> | null => changeInExecutable(path, TAG_open);
  const create = (at: Bytes, ifThere: SystemErrno): Pinned<SysErrorError> | null => creationInExecutable(at, TAG_open, ifThere);
  const over = (at: Bytes): Pinned<SysErrorError> | null => creationOverEmbeddedFile(at, TAG_open);
  const hasNames = (): boolean => {
    const beforeDisk = graphBeforeDisk(path);
    const bytess = beforeDisk !== null ? beforeDisk.readdir(path, false) : null;
    return bytess !== null && bytess.length !== 0;
  };
  let error: Pinned<SysErrorError> | null;
  switch (deed) {
    case ch("c"):
    case ch("u"):
    case ch("z"):
      error = change();
      break;
    case ch("d"):
      error = refused(holdsMoreThanDisk(path) || hasNames(), SystemErrno.ENOTEMPTY) ?? change();
      break;
    case ch("x"): {
      const change2 = change();
      if (change2 !== null) {
        error = change2;
      } else {
        noteFoundOnDisk();
        error = null;
      }
      break;
    }
    case ch("r"): {
      const change2 = change();
      error =
        change2 ??
        create(other, SystemErrno.EROFS) ??
        refused(holdsMoreThanDisk(path), SystemErrno.EROFS) ??
        refused(refusesRenameOver(other) && exists(path), SystemErrno.ENOTEMPTY);
      break;
    }
    case ch("l"):
      error =
        create(other, SystemErrno.EEXIST) ??
        over(other) ??
        refused(isInExecutable(path) || isSourcePathInExecutable(path), SystemErrno.EXDEV);
      break;
    case ch("s"):
      error = create(other, SystemErrno.EEXIST) ?? over(other);
      break;
    case ch("y"):
      error = create(other, SystemErrno.EROFS) ?? ((how & 1) !== 0 ? over(other) : null);
      break;
    case ch("Y"):
      error = create(other, SystemErrno.EROFS);
      break;
    case ch("m"):
      error = create(path, SystemErrno.EEXIST) ?? folderCreationError(path);
      break;
    case ch("M"): {
      const graph = graphBeforeDisk(path);
      if (graph !== null && graph.findDir(path)) return 0;
      if (graph !== null) error = refused(true, graph.containsFile(path) ? SystemErrno.EEXIST : SystemErrno.EROFS);
      else error = folderCreationError(path);
      break;
    }
    case ch("o"):
      error = refuseOpenForWrite(path, how);
      break;
    case ch("t"):
      error = create(path, SystemErrno.EROFS);
      break;
    case ch("w"):
      error = refuseEmbeddedWrite(path);
      break;
    case ch("p"):
      noteProcessStart();
      error = null;
      break;
    default:
      error = null;
  }
  return error !== null ? 0 - error.errno : 1;
}

/** What is to be its result */
export function afterDeed(deed: u8, path: Bytes, other: Bytes, how: i32, result: i32): i32 {
  matched: {
    if (result === -2 && (liesBelowEmbeddedFile(path) || liesBelowEmbeddedFile(other))) return -20;
    if (result < 0) break matched;
    switch (deed) {
      case ch("x"):
        if (how === 0) {
          forgetUnaskedFiles(path);
          break matched;
        }
        forgetInExecutable(path);
        break matched;
      case ch("u"):
      case ch("d"):
        forgetInExecutable(path);
        break matched;
      case ch("r"):
        forgetRenamedFile(path, other);
        break matched;
      case ch("o"):
        if ((how & FLAGS_OF_WRITES) === 0) break matched;
        noteWrittenFile(path);
        break matched;
      case ch("z"):
      case ch("w"):
        noteWrittenFile(path);
        break matched;
      case ch("y"):
      case ch("Y"):
        noteWrittenFile(other);
        break matched;
    }
  }
  return result;
}
