"use dough";
import { load32, load64, store32, store64, utf8Length } from "dough";
import { Sandbox } from "../../engine/wasm/sandbox.ts";
import { outOfBounds, trap } from "../../engine/wasm/trap.ts";
import type { File } from "./files.ts";

/** An address in the sandbox. */
export type Pointer = i32;

export const enum Call {
  Function,
  Step,
  Inverse,
  Value,
  Final,
}

/** What SQLite calls back. None of it may throw, but for a `Trap`. */
export abstract class User {
  abstract called(lib: Self, how: Call, context: Pointer, which: i32, count: i32, values: Pointer): void;
  abstract dropped(which: i32): void;
  abstract updated(operation: i32, schema: string, table: string, row: u64): void;
  abstract authorize(action: i32, names: (string | null)[]): i32;
  abstract finished(stmt: Pointer, nanoseconds: number): void;
  abstract wantsTable(name: string): boolean;
  abstract resolveConflict(conflict: i32): i32;
  /** In seconds. */
  abstract zoneOffset(time: int): i32;
}

/** Of a text or a blob. */
export const LONGEST = 1000000000;
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();

/** tools/sqlite.sh makes the class that has the abstract methods. What they return and what is in the memory can be anything. */
export abstract class Self extends Sandbox {
  readonly files: (File | null)[] = [];
  user: User | null = null;

  abstract malloc(size: i32): Pointer;
  abstract free(p: Pointer): void;
  abstract start(): void;
  abstract configure(db: Pointer, setting: i32, isOn: i32): i32;
  abstract defineFunction(db: Pointer, name: Pointer, count: i32, flags: i32, which: i32): i32;
  abstract defineAggregate(db: Pointer, name: Pointer, count: i32, flags: i32, which: i32, isWindow: i32): i32;
  abstract watchUpdates(db: Pointer, isOn: i32): void;
  abstract watchAccess(db: Pointer, isOn: i32): i32;
  abstract watchQueries(db: Pointer, isOn: i32): void;
  abstract applyChanges(db: Pointer, length: i32, changes: Pointer): i32;
  abstract bindText(s: Pointer, i: i32, p: Pointer, length: i32): i32;
  abstract bindBlob(s: Pointer, i: i32, p: Pointer, length: i32): i32;
  abstract resultText(c: Pointer, p: Pointer, length: i32): void;
  abstract resultBlob(c: Pointer, p: Pointer, length: i32): void;
  abstract sqlite3_aggregate_context(c: Pointer, size: i32): Pointer;
  abstract sqlite3_backup_finish(b: Pointer): i32;
  abstract sqlite3_backup_init(to: Pointer, toSchema: Pointer, from: Pointer, fromSchema: Pointer): Pointer;
  abstract sqlite3_backup_pagecount(b: Pointer): i32;
  abstract sqlite3_backup_remaining(b: Pointer): i32;
  abstract sqlite3_backup_step(b: Pointer, pages: i32): i32;
  abstract sqlite3_bind_double(s: Pointer, i: i32, value: raw64): i32;
  abstract sqlite3_bind_int64(s: Pointer, i: i32, value: u64): i32;
  abstract sqlite3_bind_null(s: Pointer, i: i32): i32;
  abstract sqlite3_bind_parameter_count(s: Pointer): i32;
  abstract sqlite3_bind_parameter_index(s: Pointer, name: Pointer): i32;
  abstract sqlite3_bind_parameter_name(s: Pointer, i: i32): Pointer;
  abstract sqlite3_busy_timeout(db: Pointer, ms: i32): i32;
  abstract sqlite3_changes64(db: Pointer): u64;
  abstract sqlite3_clear_bindings(s: Pointer): i32;
  abstract sqlite3_close_v2(db: Pointer): i32;
  abstract sqlite3_column_count(s: Pointer): i32;
  abstract sqlite3_column_database_name(s: Pointer, i: i32): Pointer;
  abstract sqlite3_column_decltype(s: Pointer, i: i32): Pointer;
  abstract sqlite3_column_name(s: Pointer, i: i32): Pointer;
  abstract sqlite3_column_origin_name(s: Pointer, i: i32): Pointer;
  abstract sqlite3_column_table_name(s: Pointer, i: i32): Pointer;
  abstract sqlite3_column_value(s: Pointer, i: i32): Pointer;
  abstract sqlite3_db_filename(db: Pointer, schema: Pointer): Pointer;
  abstract sqlite3_deserialize(db: Pointer, schema: Pointer, data: Pointer, size: u64, room: u64, flags: i32): i32;
  abstract sqlite3_errcode(db: Pointer): i32;
  abstract sqlite3_errmsg(db: Pointer): Pointer;
  abstract sqlite3_error_offset(db: Pointer): i32;
  abstract sqlite3_errstr(code: i32): Pointer;
  abstract sqlite3_exec(db: Pointer, sql: Pointer, each: Pointer, argument: Pointer, message: Pointer): i32;
  abstract sqlite3_expanded_sql(s: Pointer): Pointer;
  abstract sqlite3_extended_errcode(db: Pointer): i32;
  abstract sqlite3_extended_result_codes(db: Pointer, isOn: i32): i32;
  abstract sqlite3_file_control(db: Pointer, schema: Pointer, op: i32, argument: Pointer): i32;
  abstract sqlite3_finalize(s: Pointer): i32;
  abstract sqlite3_get_autocommit(db: Pointer): i32;
  abstract sqlite3_last_insert_rowid(db: Pointer): u64;
  abstract sqlite3_limit(db: Pointer, id: i32, value: i32): i32;
  abstract sqlite3_open_v2(name: Pointer, result: Pointer, flags: i32, vfs: Pointer): i32;
  abstract sqlite3_prepare_v3(db: Pointer, sql: Pointer, length: i32, flags: i32, result: Pointer, tail: Pointer): i32;
  abstract sqlite3_reset(s: Pointer): i32;
  abstract sqlite3_result_double(c: Pointer, value: raw64): void;
  abstract sqlite3_result_error(c: Pointer, message: Pointer, length: i32): void;
  abstract sqlite3_result_int64(c: Pointer, value: u64): void;
  abstract sqlite3_result_null(c: Pointer): void;
  abstract sqlite3_serialize(db: Pointer, schema: Pointer, size: Pointer, flags: i32): Pointer;
  abstract sqlite3_sql(s: Pointer): Pointer;
  abstract sqlite3_step(s: Pointer): i32;
  abstract sqlite3_stmt_busy(s: Pointer): i32;
  abstract sqlite3_stmt_readonly(s: Pointer): i32;
  abstract sqlite3_stmt_status(s: Pointer, op: i32, resets: i32): i32;
  abstract sqlite3_total_changes64(db: Pointer): u64;
  abstract sqlite3_value_blob(v: Pointer): Pointer;
  abstract sqlite3_value_bytes(v: Pointer): i32;
  abstract sqlite3_value_double(v: Pointer): raw64;
  abstract sqlite3_value_int64(v: Pointer): u64;
  abstract sqlite3_value_text(v: Pointer): Pointer;
  abstract sqlite3_value_type(v: Pointer): i32;
  abstract sqlite3_wal_checkpoint_v2(db: Pointer, schema: Pointer, mode: i32, frames: Pointer, done: Pointer): i32;
  abstract sqlite3session_attach(session: Pointer, table: Pointer): i32;
  abstract sqlite3session_changeset(session: Pointer, length: Pointer, result: Pointer): i32;
  abstract sqlite3session_create(db: Pointer, schema: Pointer, result: Pointer): i32;
  abstract sqlite3session_delete(session: Pointer): void;
  abstract sqlite3session_patchset(session: Pointer, length: Pointer, result: Pointer): i32;

  bytes(p: Pointer, count: i32): Lasting<Uint8Array> {
    const end = (p >>> 0) + (count >>> 0);
    const all = this.view;
    if (end > this.pages * 65536 || end > all.length) outOfBounds();
    return all.subarray(p >>> 0, end);
  }

  /** Up to the zero. */
  terminated(p: Pointer, longest: i32 = LONGEST): Lasting<Uint8Array> {
    const rest = this.bytes(p, Math.min(this.pages * 65536 - (p >>> 0), longest + 1) | 0);
    const length = rest.indexOf(0);
    if (length < 0) outOfBounds();
    return rest.subarray(0, length);
  }

  text(p: Pointer): string {
    return p === 0 ? "" : decoder.decode(this.terminated(p));
  }

  path(p: Pointer): string {
    return p === 0 ? "" : decoder.decode(this.terminated(p, 4096));
  }

  get32(p: Pointer): i32 {
    return load32(this.bytes(p, 4), 0) | 0;
  }

  get64(p: Pointer): u64 {
    return load64(this.bytes(p, 8), 0);
  }

  set32(p: Pointer, value: i32): void {
    store32(this.bytes(p, 4), 0, value >>> 0);
  }

  set64(p: Pointer, value: u64): void {
    store64(this.bytes(p, 8), 0, value);
  }

  /** 0 if there is no room. */
  allocate(size: int): Pointer {
    return size > 0x7fffffff ? 0 : this.malloc(size | 0);
  }

  /** With a zero after it. 0 if there is no room. */
  copyOf(text: string): Pointer {
    const length = utf8Length(text);
    const p = this.allocate(length + 1);
    if (p === 0) return 0;
    const to = this.bytes(p, (length + 1) | 0);
    encoder.encodeInto(text, to);
    to[to.length - 1] = 0;
    return p;
  }

  file(id: i32): File {
    const file = id >= 0 && id < this.files.length ? this.files[id] : null;
    if (file === null) trap("No such file");
    return file;
  }

  /** As if its process had died. */
  abandon(): void {
    for (const file of this.files) file?.close();
    this.files.length = 0;
  }
}
