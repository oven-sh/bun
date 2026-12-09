"use dough";
"use on demand";
// What scripts let go of
import { collectGarbage, collectYoung, weak } from "dough";
import { claim } from "../../../bun/net/poller.ts";
import { Connection, Cursor, Failure, homes, live, MOST_AT_HAND } from "../../../bun/sqlite/connection.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import { newError, whenCollected } from "../system.ts";
import { Database, unattended } from "./database.ts";

export class Leftover {
  constructor(
    readonly connection: Connection,
    /** Null for the database itself. */
    readonly cursor: Cursor | null,
  ) {}
}

let owners: Weak<JSObject> = weak<JSObject>(0);
let leftovers: Leftover[] = [];
let isWatching = false;
/** With so many connections it is time to look for those that are not needed any more. */
let tooMany = 0;
/** So many are opened before it looks whether there is a home that takes no work. */
let patience: int = MOST_AT_HAND;
let waited = 0;
/** The collector does not see what SQLite holds for them. */
const WORTH_A_LOOK = 2048;

export function sweepSqlite(): void {
  const before = owners;
  const all = leftovers.splice(0);
  const isKept = (l: Leftover, i: int): boolean => before[i] !== null && l.cursor?.stmt !== 0;
  owners = weak<JSObject>(all.filter(isKept).length * 2 + 64);
  for (let i = 0; i < all.length; i++) {
    const { connection, cursor } = all[i];
    if (isKept(all[i], i)) owners[leftovers.push(all[i]) - 1] = before[i];
    else if (before[i] === null && connection.db !== 0)
      unattended(connection, () => void (cursor === null ? connection.close(true, false) : connection.forget(cursor)));
  }
}

function afterEachCollection(): void {
  isWatching = leftovers.length > 0;
  if (isWatching) whenCollected(E.newObject(), () => (sweepSqlite(), afterEachCollection()));
}

export function cleanUpAfter(owner: JSObject, leftover: Leftover): void {
  if (leftovers.length === owners.length) {
    if (owners.length >= WORTH_A_LOOK) collectYoung();
    sweepSqlite();
  }
  owners[leftovers.push(leftover) - 1] = owner;
  if (!isWatching) afterEachCollection();
}

export function countDatabases(): int {
  return leftovers.filter((l, i) => l.cursor === null && owners[i] !== null).length;
}

export function connect<D extends Database>(name: string, flags: i32, make: (c: Connection) => D): D | Failure {
  if (homes.make === null) throw newError("SQLite is not part of this build. See tools/sqlite.sh");
  if (!homes.hasTidy && ++waited > patience) {
    collectYoung();
    sweepSqlite();
    patience = homes.hasTidy ? MOST_AT_HAND : patience * 2;
    waited = 0;
  }
  if (homes.isFull && live.size >= tooMany) {
    collectGarbage();
    sweepSqlite();
    tooMany = live.size * 2;
  }
  const c = Connection.open(name, flags);
  if (c instanceof Failure) return c;
  const d = make(c);
  c.claimed = claim(() => void (c.isInCallback ? (c.isClosed ||= c.closesWhenIdle) : unattended(c, () => void c.close(true, false))));
  cleanUpAfter(d, new Leftover(c, null));
  return d;
}
