"use dough";

export const enum Rc {
  Ok = 0,
  Error = 1,
  Internal = 2,
  Permission = 3,
  Abort = 4,
  Busy = 5,
  Locked = 6,
  NoMemory = 7,
  Full = 13,
  NotFound = 12,
  CantOpen = 14,
  Row = 100,
  Done = 101,
  Read = 10 | (1 << 8),
  ShortRead = 10 | (2 << 8),
  Write = 10 | (3 << 8),
  Sync = 10 | (4 << 8),
  Truncate = 10 | (6 << 8),
  Stat = 10 | (7 << 8),
  Unlock = 10 | (8 << 8),
  ReadLock = 10 | (9 << 8),
  Delete = 10 | (10 << 8),
  CheckReserved = 10 | (14 << 8),
  Lock = 10 | (15 << 8),
  IndexOpen = 10 | (18 << 8),
  IndexSize = 10 | (19 << 8),
  IndexLock = 10 | (20 << 8),
  DeleteMissing = 10 | (23 << 8),
  ReadOnly = 8,
  ReadOnlyCantInit = 8 | (5 << 8),
  ReadOnlyDirectory = 8 | (6 << 8),
  OkSymlink = 2 << 8,
}

export const enum Type {
  Integer = 1,
  Float,
  Text,
  Blob,
  Null,
}

/** By the low byte, and after it by the others. */
const NAMES = [
  "OK LOAD_PERMANENTLY SYMLINK|ERROR MISSING_COLLSEQ RETRY SNAPSHOT|INTERNAL|PERM|ABORT  ROLLBACK|BUSY RECOVERY SNAPSHOT TIMEOUT|LOCKED SHAREDCACHE VTAB|NOMEM",
  "READONLY RECOVERY CANTLOCK ROLLBACK DBMOVED CANTINIT DIRECTORY|INTERRUPT",
  "IOERR READ SHORT_READ WRITE FSYNC DIR_FSYNC TRUNCATE FSTAT UNLOCK RDLOCK DELETE BLOCKED NOMEM ACCESS CHECKRESERVEDLOCK LOCK CLOSE DIR_CLOSE SHMOPEN " +
    "SHMSIZE SHMLOCK SHMMAP SEEK DELETE_NOENT MMAP GETTEMPPATH CONVPATH VNODE AUTH BEGIN_ATOMIC COMMIT_ATOMIC ROLLBACK_ATOMIC DATA CORRUPTFS IN_PAGE",
  "CORRUPT VTAB SEQUENCE INDEX|NOTFOUND|FULL|CANTOPEN NOTEMPDIR ISDIR FULLPATH CONVPATH DIRTYWAL SYMLINK|PROTOCOL|EMPTY|SCHEMA|TOOBIG",
  "CONSTRAINT CHECK COMMITHOOK FOREIGNKEY FUNCTION NOTNULL PRIMARYKEY TRIGGER UNIQUE VTAB ROWID PINNED DATATYPE|MISMATCH|MISUSE|NOLFS|AUTH USER|FORMAT",
  "RANGE|NOTADB|NOTICE RECOVER_WAL RECOVER_ROLLBACK RBU|WARNING AUTOINDEX",
];

/** Empty if it has none. */
export function nameOfCode(code: i32): string {
  const family = (NAMES.join("|").split("|").at(code & 255) ?? "").split(" ");
  const member = family.at(code >>> 8) ?? "";
  return member === "" || code === 0 ? "" : "SQLITE_" + (code < 256 ? "" : family[0] + "_") + member;
}
