"use dough";
"use on demand";
import { hasRoomFor, int, u64 } from "dough";
import type { Image } from "../../engine/wasm/sandbox.ts";
import { Trap } from "../../engine/wasm/trap.ts";
import type { Possession } from "../net/poller.ts";
import { Rc } from "./codes.ts";
import type { Pointer, Self } from "./library.ts";

const MOST_SANDBOXES = 64;
/** Of those that are not in use, so many keep the pages that every connection needs. */
export const MOST_AT_HAND = 4;
const MOST_GROWN = 16;
const STACK_AT_HAND = 28672;
const SHARED_CACHE = 0x20000;
const TRUNCATE = 3;
const DEFENSIVE = 1010;

/** A connection has one to itself, unless there are too many or it asks for what others have in memory. */
class Home {
  tenants = 0;
  hasCrashed = false;
  constructor(readonly lib: Self) {}
}

class Homes {
  make: (() => Self) | null = null;
  readonly used: Home[] = [];
  readonly cleared: Self[] = [];
  /** They have been left in good order. */
  private readonly tidy: Self[] = [];
  common: Home | null = null;
  /** What SQLite is like when it has started. */
  private image: Image | null = null;
  /** Room for what a call returns through an address. */
  scratch: Pointer = 0;

  get hasTidy(): boolean {
    return this.tidy.length > 0;
  }

  get isFull(): boolean {
    return this.cleared.length + this.tidy.length === 0 && (this.used.length >= MOST_SANDBOXES || !hasRoomFor(2 ** 33));
  }

  /** The stack comes first, and grows downwards. */
  private start(lib: Self): Image {
    lib.start();
    this.scratch = lib.malloc(64);
    return lib.image(int(lib.first - 4096n));
  }

  private fresh(): Home {
    const tidy = this.tidy.pop();
    const home = new Home(tidy ?? this.cleared.pop() ?? this.make!());
    if (tidy === undefined) home.lib.load((this.image ??= this.start(home.lib)));
    this.used.push(home);
    return home;
  }

  enter(shares: boolean): Home | null {
    if (this.isFull && this.used.length === 0) return null;
    const emptiest = (a: Home, b: Home): Home => (b.tenants < a.tenants ? b : a);
    const home = (shares ? this.common : null) ?? (this.isFull ? this.used.reduce(emptiest, this.used[0]) : this.fresh());
    if (shares) this.common = home;
    home.tenants++;
    return home;
  }

  vacate(home: Home): void {
    this.used.splice(this.used.indexOf(home), 1);
    if (this.common === home) this.common = null;
    home.lib.abandon();
    const isSmall = home.lib.pages <= this.image!.pages + MOST_GROWN;
    if (isSmall && !home.hasCrashed && this.tidy.length < MOST_AT_HAND) return void this.tidy.push(home.lib);
    const from = this.image!.from - STACK_AT_HAND;
    home.lib.clear(from, this.cleared.length < MOST_AT_HAND ? this.image!.pages * 65536 : from);
    this.cleared.push(home.lib);
  }
}
export const homes = new Homes();

/** What SQLite has to say about an error. */
export class Failure {
  constructor(
    readonly code: i32,
    readonly message: string,
    readonly offset: int,
    /** For the code alone */
    readonly text: string = message,
  ) {}
}

export class Cursor {
  isOwnedByDatabase = false;
  wasFinalizedByClose = false;
  constructor(public stmt: Pointer) {}
}

/** Of the changes to a database */
export class Recording {
  isInUse = false;
  isForgotten = false;
  /** Its database is not there any more. */
  isStale = false;
  constructor(public session: Pointer) {}
}

export const permissions = { forbidsScript: false };
export const live = new Set<Connection>();
let opened: int = 0;

export class Connection implements Alone {
  readonly lib: Self;
  readonly number: int = opened++;
  readonly cursors = new Set<Cursor>();
  /** Nothing refers to them any more, but finalizing them would call the update hook. */
  private readonly orphans: Pointer[] = [];
  private recordings: Recording[] = [];
  claimed: Possession | null = null;
  /** What is using it sees to that if it is marked as closed meanwhile. */
  closesWhenIdle = false;
  db: Pointer = 0;
  /** The script sees it as closed. Statements may keep it open. */
  isClosed = false;
  /** SQLite is calling the script, and must find everything as it has left it. */
  isInCallback = false;
  hasUpdateHook = false;

  private constructor(private readonly home: Home) {
    this.lib = home.lib;
  }

  static open(name: string, flags: i32): Connection | Failure {
    const shares =
      (flags & SHARED_CACHE) !== 0 || (name.startsWith("file:") && (name.includes("cache=shared") || name.includes("vfs=memdb")));
    const home = homes.enter(shares);
    if (home === null) return new Failure(Rc.NoMemory, "out of memory", -1);
    const c = new Connection(home);
    let failure = new Failure(Rc.Internal, "SQLite has crashed", -1);
    live.add(c);
    c.quietly(() => {
      const rc = c.withText(name, p => c.lib.sqlite3_open_v2(p, homes.scratch, flags, 0));
      c.db = c.lib.get32(homes.scratch);
      if (rc !== Rc.Ok) failure = c.failure(0);
      if (rc !== Rc.Ok) return void c.close(true, false);
      c.lib.sqlite3_extended_result_codes(c.db, 1);
      c.lib.configure(c.db, DEFENSIVE, 1);
    });
    return c.isClosed ? failure : c;
  }

  get scratch(): Pointer {
    return homes.scratch;
  }

  get hasCrashed(): boolean {
    return this.home.hasCrashed;
  }

  get hasOrphans(): boolean {
    return this.orphans.length > 0;
  }

  /** 0 if it is closed. */
  get handle(): Pointer {
    return this.isClosed ? 0 : this.db;
  }

  withText(text: string, use: (p: Pointer) => i32): i32 {
    const p = this.lib.copyOf(text);
    const result = p === 0 ? Rc.NoMemory : use(p);
    this.lib.free(p);
    return result;
  }

  failure(offsetBase: int): Failure {
    const offset = this.lib.sqlite3_error_offset(this.db), code = this.lib.sqlite3_extended_errcode(this.db);
    return new Failure(code, this.lib.text(this.lib.sqlite3_errmsg(this.db)), offset < 0 ? offset : offset + offsetBase, this.textOf(code));
  }

  textOf(code: i32): string {
    return this.lib.text(this.lib.sqlite3_errstr(code));
  }

  deserialize(bytes: Uint8Array, flags: i32, name: string = "main"): i32 {
    const slack = 20;
    const data = this.lib.allocate(bytes.length + slack);
    if (data === 0) return Rc.NoMemory;
    const into = this.lib.bytes(data, (bytes.length + slack) | 0);
    into.set(bytes);
    into.fill(0, bytes.length);
    return this.withText(
      name,
      schema => this.lib.sqlite3_deserialize(this.db, schema, data, u64(bytes.length), u64(bytes.length + slack), flags),
    );
  }

  record(session: Pointer): Recording {
    const made = new Recording(session);
    this.recordings.push(made);
    return made;
  }

  endRecording(r: Recording): void {
    this.recordings = this.recordings.filter(other => other !== r);
    this.lib.sqlite3session_delete(r.session);
    r.session = 0;
  }

  forgetRecordings(): void {
    for (const r of this.recordings.filter(r => r.isForgotten)) this.endRecording(r);
  }

  endRecordings(): void {
    for (const r of this.recordings.slice()) {
      r.isStale = true;
      this.endRecording(r);
    }
  }

  private finalizeNow(stmt: Pointer, mayCallScript: boolean): void {
    const before = permissions.forbidsScript;
    permissions.forbidsScript = !mayCallScript;
    this.lib.sqlite3_finalize(stmt);
    permissions.forbidsScript = before;
  }

  finalize(cursor: Cursor, mayCallScript: boolean): void {
    const stmt = cursor.stmt;
    if (stmt === 0) return;
    cursor.stmt = 0;
    this.cursors.delete(cursor);
    this.finalizeNow(stmt, mayCallScript);
    this.closeIfDrained();
  }

  /** The collector has taken the object that it belongs to. */
  forget(cursor: Cursor): void {
    const stmt = cursor.stmt;
    if (stmt === 0) return;
    const commits = this.hasUpdateHook && this.lib.sqlite3_stmt_busy(stmt) !== 0 && this.lib.sqlite3_stmt_readonly(stmt) === 0;
    if (!commits && !this.isInCallback) return this.finalize(cursor, false);
    this.cursors.delete(cursor);
    this.orphans.push(stmt);
    this.closeIfDrained();
  }

  finalizeOrphans(mayCallScript: boolean): void {
    for (let stmt = this.orphans.pop(); stmt !== undefined; stmt = this.orphans.pop()) this.finalizeNow(stmt, mayCallScript);
  }

  private release(): void {
    this.db = 0;
    this.claimed?.delist();
    live.delete(this);
    if (--this.home.tenants === 0) homes.vacate(this.home);
  }

  closeIfDrained(): void {
    if (!this.isClosed || this.db === 0 || this.cursors.size > 0) return;
    this.finalizeOrphans(false);
    this.lib.sqlite3_close_v2(this.db);
    this.release();
  }

  finalizeAll(force: boolean, mayCallScript: boolean): void {
    for (const cursor of [...this.cursors]) {
      if (!force && !cursor.isOwnedByDatabase) continue;
      this.orphans.push(cursor.stmt);
      this.cursors.delete(cursor);
      cursor.stmt = 0;
      cursor.wasFinalizedByClose = true;
    }
    this.finalizeOrphans(mayCallScript);
  }

  /** Without `force`, the statements that the script has prepared stay usable. */
  close(force: boolean, mayCallScript: boolean): i32 {
    this.finalizeAll(force, mayCallScript);
    this.endRecordings();
    this.isClosed = true;
    if (!force) {
      this.closeIfDrained();
      return Rc.Ok;
    }
    const rc = this.lib.sqlite3_close_v2(this.db);
    this.release();
    return rc;
  }

  /** All that live with it are gone, as if their process had died. The journals are left for whoever opens the files next. */
  crashed(): void {
    permissions.forbidsScript = false;
    if (this.home.hasCrashed) return;
    this.home.hasCrashed = true;
    homes.vacate(this.home);
    for (const c of [...live]) {
      if (c.home !== this.home) continue;
      for (const cursor of c.cursors) {
        cursor.stmt = 0;
        cursor.wasFinalizedByClose = true;
      }
      c.cursors.clear();
      c.orphans.length = 0;
      for (const r of c.recordings.splice(0)) r.isStale = true;
      c.isClosed = true;
      c.db = 0;
      c.claimed?.delist();
      live.delete(c);
    }
  }

  /** For when there is nobody to tell. */
  quietly(act: () => void): void {
    try {
      act();
    } catch (e) {
      if (!(e instanceof Trap)) throw e;
      this.crashed();
    }
  }
}

export function closeAllAtExit(): void {
  for (const c of [...live]) {
    if (c.isInCallback || c.db === 0) continue;
    c.quietly(() => {
      c.lib.sqlite3_busy_timeout(c.db, 0);
      c.lib.sqlite3_wal_checkpoint_v2(c.db, 0, TRUNCATE, 0, 0);
      c.close(true, false);
    });
  }
}
