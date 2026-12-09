"use dough";
// The last argument of what is slow in js/crypto-*.js says whether the result may be a promise.
import { alsoShared, declassify, sharedBytes } from "dough";
import type { In } from "../../bun/crypto/bytes.ts";
import { carrierOf, Labour } from "../../bun/crypto/labours.ts";
import type { Job } from "../../bun/crypto/labours.ts";
import { soon } from "../../bun/net/poller.ts";
import { errand, Op, takeBytes } from "../../bun/sys/errands.ts";
import { compute, runElsewhere } from "../../bun/sys/pool.ts";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { Awaiting, mayWait, PutOff, runWhereItPays } from "./disk-later.ts";
import { newNodeBuffer } from "./net/shared.ts";

type Outcome = (made: Own<Uint8Array | null>) => JS;

export function buffer(bytes: Own<Uint8Array | null>): JS {
  return bytes === null ? null : newNodeBuffer(bytes);
}

export function isSo(answer: Own<Uint8Array | null>): JS {
  return answer !== null;
}

/** From `Labour.Digest` on, it may yet be done here. */
function begin(job: Own<Job>, outcome: Own<Outcome>, isInLocker: boolean): JS {
  const e = errand(Op.Labour, "", ""), promise = E.newPromise(), what = job.what;
  e.job = job;
  const client = new Awaiting(promise, e => {
    if (isInLocker && --locked === 0) used = 0;
    return e.result === -12 ? E.throwRange("Out of memory") : outcome(e.result < 0 ? null : takeBytes(e));
  });
  if (what < Labour.Verify) runElsewhere(e, client);
  else if (what < Labour.Digest) compute(e, client);
  else runWhereItPays(e, client);
  return promise;
}

export function elsewhere(what: Labour, numbers: Own<int[]>, parts: Own<Uint8Array[]>, outcome: Own<Outcome> = buffer): JS {
  return begin({ what, parts, numbers, from: 0, to: 0 }, outcome, false);
}

export function withCarrier(what: Labour, secret: Uint8Array, rest: Uint8Array, numbers: int[], parts: Own<Uint8Array[]> = []): JS {
  E.byteCount(secret.length + rest.length);
  parts.unshift(carrierOf(secret, rest));
  const to = secret.length + (what === Labour.Argon2 ? rest.length : 0);
  return begin({ what, parts, numbers: [secret.length, rest.length, ...numbers], from: 0, to }, buffer, false);
}

/** Where the threads find secrets, which leave no copy behind that way */
let locker: Uint8Array | null = null;
let used = 0;
let locked = 0;

export function withSecret(what: Labour, secret: In, numbers: Own<int[]>, parts: Own<Uint8Array[]>): JS {
  const room = (locker ??= sharedBytes(65536)), from = used, to = from + secret.length;
  if (to > room.length) {
    parts.unshift(carrierOf(secret));
    return begin({ what, parts, numbers, from: 0, to: secret.length }, buffer, false);
  }
  room.set(declassify(secret), from);
  used = (to + 63) & -64;
  locked++;
  parts.unshift(alsoShared(room));
  return begin({ what, parts, numbers, from, to }, buffer, true);
}

class Pending extends PutOff {
  readonly promise: E.JSPromise = E.newPromise();

  constructor(private readonly work: (mayLeave: boolean) => JS) {
    super();
  }

  catchUp(isForHere: boolean): void {
    E.attempt<void>(
      () => this.promise.resolve(this.work(!isForHere)),
      thrown => this.promise.reject(thrown),
    );
  }
}

/** For what takes less than a millisecond or so. Nobody else has the buffers that `work` looks at. */
export function whereItPays(work: Own<(mayLeave: boolean) => JS>): JS {
  if (!mayWait()) return work(true);
  const pending = new Pending(work);
  soon(pending);
  return pending.promise;
}
