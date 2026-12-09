"use dough";
// From JSNodeSqliteSession, JSNodeSqliteLimits, JSNodeSqliteTagStore and jsNodeSqliteBackup in jsc/bindings/sqlite/NodeSqlite.cpp
import { sleep } from "dough";
import { Rc } from "../../../bun/sqlite/codes.ts";
import { Recording } from "../../../bun/sqlite/connection.ts";
import type { Pointer } from "../../../bun/sqlite/library.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, O, P, Prop } from "../../index.ts";
import type { JS, Key } from "../../index.ts";
import { Trap } from "../../wasm/trap.ts";
import { newUint8Array, typeErrorWith } from "../net/shared.ts";
import { whenCollected } from "../system.ts";
import { DatabaseSync, isInt32, LIMITS, Opened, outOfRange, wrongState } from "./node-database.ts";
import { StatementSync } from "./node-statement.ts";

/** It frees them. */
export function takeBytes(d: Opened, data: Pointer, length: i32): JSObject {
  const copy = d.connection.lib.bytes(data, data === 0 ? 0 : length).slice();
  d.connection.lib.free(data);
  return newUint8Array(copy);
}

export class Session extends Loose {
  constructor(
    shape: E.Shape,
    private readonly database: DatabaseSync,
    private readonly recording: Recording,
  ) {
    super(shape);
    whenCollected(this, () => void (recording.isForgotten = true));
  }

  get isOver(): boolean {
    return !this.database.isOpen || this.recording.isStale || this.recording.session === 0;
  }

  private expectOpen(): Pointer {
    if (!this.database.isOpen || this.recording.isStale) wrongState("database is not open");
    return this.recording.session || wrongState("session is not open");
  }

  changes(isPatch: boolean): JS {
    return this.database.busy(null, () => {
      const session = this.expectOpen(), d = this.database.expectOpen();
      const { lib, scratch } = d.connection;
      if (this.recording.isInUse) wrongState("session is already generating a changeset");
      this.recording.isInUse = true;
      try {
        const at = (scratch + 4) | 0;
        const rc = isPatch ? lib.sqlite3session_patchset(session, scratch, at) : lib.sqlite3session_changeset(session, scratch, at);
        const made = takeBytes(d, lib.get32(at), lib.get32(scratch));
        d.rethrow();
        d.expectOk(rc);
        return made;
      } finally {
        this.recording.isInUse = false;
      }
    });
  }

  close(): void {
    this.expectOpen();
    if (this.recording.isInUse) wrongState("session is currently in use");
    if (this.database.isBusy || this.database.isPublishing) wrongState("session cannot be closed while in a callback");
    this.database.with(d => d.connection.endRecording(this.recording));
  }
}

function limitNamed(key: Key): i32 {
  return typeof key === "string" ? LIMITS.indexOf(key) | 0 : -1;
}

export class Limits extends Loose {
  constructor(
    shape: E.Shape,
    private readonly database: DatabaseSync,
  ) {
    super(shape);
    this.flags = O.Exotic | O.Extensible;
  }

  getOwn(key: Key): Prop {
    const id = limitNamed(key);
    if (id < 0) return super.getOwn(key);
    return new Prop(this.database.with<JS>((d, lib, db) => lib.sqlite3_limit(db, id, -1)), P.Writable | P.Enumerable);
  }

  has(key: Key): boolean {
    return limitNamed(key) >= 0 || super.has(key);
  }

  get(key: Key, receiver: JS): JS {
    return limitNamed(key) >= 0 ? (this.getOwn(key).value as JS) : super.get(key, receiver);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    const id = limitNamed(key);
    if (id < 0) return super.set(key, value, receiver);
    return this.database.with((d, lib, db) => {
      if (typeof value !== "number" || (value !== Infinity && !isInt32(value)))
        throw typeErrorWith("ERR_INVALID_ARG_TYPE", "Limit value must be a non-negative integer or Infinity.");
      if (value < 0) outOfRange("Limit value must be non-negative.");
      lib.sqlite3_limit(db, id, Math.min(value, 2147483647) | 0);
      return true;
    });
  }

  delete(key: Key): boolean {
    return limitNamed(key) < 0 && super.delete(key);
  }

  ownKeys(): Key[] {
    return [...LIMITS, ...super.ownKeys()];
  }
}

const PERSISTENT = 1;

/** 0 if there is no statement */
export function prepare(d: Opened, sql: string, flags: i32): Pointer {
  const { lib, db, scratch } = d.connection;
  const rc = d.connection.withText(sql, p => lib.sqlite3_prepare_v3(db, p, -1, flags, scratch, 0));
  const stmt = rc === Rc.Ok ? lib.get32(scratch) : 0;
  if (d.thrown !== null) lib.sqlite3_finalize(stmt);
  if (rc !== Rc.Ok) d.fail();
  d.rethrow();
  return stmt;
}

export class TagStore extends Loose {
  /** The one that was used last comes last. */
  readonly statements = new Map<string, StatementSync>();

  constructor(
    shape: E.Shape,
    readonly database: DatabaseSync,
    readonly capacity: number,
    private readonly statementShape: E.Shape,
  ) {
    super(shape);
  }

  className(): string {
    return "SQLTagStore";
  }

  private statementFor(sql: string): StatementSync {
    const known = this.statements.get(sql);
    this.statements.delete(sql);
    if (known !== undefined && !known.isFinalized) return this.statements.set(sql, known), known;
    const d = this.database.expectOpen();
    const stmt = prepare(d, sql, PERSISTENT) || wrongState("The supplied SQL string contains no statements");
    const made = new StatementSync(this.statementShape, this.database, d, stmt);
    this.statements.set(sql, made);
    for (const oldest of this.statements.keys()) {
      if (this.statements.size <= this.capacity) break;
      this.statements.delete(oldest);
    }
    return made;
  }

  start(args: Args, how: (s: StatementSync) => JS): JS {
    return this.database.busy<JS>(null, () => {
      this.database.expectOpen();
      const parts = args.at(0);
      if (!(parts instanceof JSObject) || !E.isArray(parts))
        throw typeErrorWith("ERR_INVALID_ARG_TYPE", "First argument must be an array of strings (template literal).");
      let sql = "";
      for (let i = 0, count = E.lengthOf(parts); i < count; i++) {
        const part = E.getIndex(parts, i);
        if (typeof part !== "string") throw typeErrorWith("ERR_INVALID_ARG_TYPE", "Template literal parts must be strings.");
        sql = E.concat(sql, i + 1 < args.length ? part + "?" : part);
      }
      const s = this.statementFor(sql);
      s.expectIdle();
      s.reset();
      const stmt = s.cursor.stmt;
      s.lib.sqlite3_clear_bindings(stmt);
      for (let i = 1, count = s.lib.sqlite3_bind_parameter_count(stmt); i < args.length && i <= count; i++)
        s.opened.bind(stmt, i | 0, args.at(i));
      return how(s);
    });
  }
}

const READ_WRITE_CREATE_URI = 0x46;

function copyPages(d: Opened, target: Pointer, backup: Pointer, rate: i32, progress: JS): int {
  const lib = d.connection.lib;
  for (;;) {
    const rc = lib.sqlite3_backup_step(backup, rate);
    const isBlocked = rc === Rc.Busy || rc === Rc.Locked;
    if (rc !== Rc.Ok && rc !== Rc.Done && !isBlocked) throw d.errorFor(rc);
    const total = lib.sqlite3_backup_pagecount(backup), remaining = lib.sqlite3_backup_remaining(backup);
    if (remaining === 0 && rc === Rc.Done) return total;
    if (remaining === 0) throw d.errorOf(target);
    const state = E.objectWith("totalPages", total);
    state.append("remainingPages", remaining, P.All);
    if (progress !== undefined) E.call1(progress, null, state);
    if (isBlocked) sleep(25);
  }
}

/** The number of pages. The copy is made in the sandbox of the original. */
export function backUp(d: Opened, path: string, source: string, name: string, rate: i32, progress: JS): int {
  const c = d.connection, lib = c.lib;
  const opened = c.withText(path, p => lib.sqlite3_open_v2(p, c.scratch, READ_WRITE_CREATE_URI, 0));
  const target = lib.get32(c.scratch);
  let backup: Pointer = 0;
  try {
    if (opened !== Rc.Ok) throw d.errorOf(target);
    backup = c.withText(name, to => c.withText(source, from => lib.sqlite3_backup_init(target, to, c.db, from)));
    if (backup === 0) throw d.errorOf(target);
    const total = copyPages(d, target, backup, rate, progress);
    const rc = lib.sqlite3_backup_finish(backup);
    backup = 0;
    if (rc !== Rc.Ok) throw d.errorFor(rc);
    lib.sqlite3_close_v2(target);
    return total;
  } catch (e) {
    if (e instanceof Trap || c.db === 0) throw e;
    lib.sqlite3_backup_finish(backup);
    lib.sqlite3_close_v2(target);
    throw e;
  }
}
