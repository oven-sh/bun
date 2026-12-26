// How generated code gets at the marks of promises and at the records of their reactions. See static_tier/promises.h.

import {
  add,
  and,
  below,
  bitAnd,
  bitOr,
  choose,
  eq,
  int,
  likely,
  low,
  ne,
  NO,
  once,
  or,
  seq,
  set,
  shl,
  shr,
  sub,
  unlikely,
  unsigned,
  variable,
  when,
  YES,
  type Code,
  type Node,
} from "../lir";
import {
  DATA,
  EXTRA,
  HEADER,
  increase,
  isReference,
  LENGTH,
  lengthOf,
  load,
  native,
  newCell,
  place,
  store,
} from "../primitives";
import { RUNTIME } from "../runtime";
import type { Key } from "../snapshot";
import { word } from "./caches";
import { TAG } from "./image";
import { STATE, WAITER } from "./natives";

const [IS_PENDING, IS_FULFILLED, IS_REJECTED, STATE_MARKS, CALLS, HANDLES_VALUE, KIND_MARKS] = [1, 2, 3, 3, 4, 16, 28];
const [HAS_WAITER, IS_HANDLED, IS_COPIED] = [32, 64, 128];
const [DETAIL_AT, TARGET_AT, WAITER_AT, REACTION_CONTEXT] = [20, 24, 28, 4];
const CELL_TAG = 11;

const inHeader = (marks: number) => marks << RUNTIME.STRUCT_SHIFT;
const bitsOf = (o: Node, bits: number) => bitAnd(low(load(HEADER(o))), bits);
const hasMark = (o: Node, marks: number) => ne(bitsOf(o, inHeader(marks)), 0);
const isMarked = (o: Node, marks: number) =>
  and(likely(isReference(o)), eq(bitsOf(o, RUNTIME.PACKED_BITS | 0xffff), TAG.object), hasMark(o, marks));

export const headerOfPromise = (hasWaiter: boolean) => TAG.object | inHeader(IS_PENDING | (hasWaiter ? HAS_WAITER : 0));
export const isPromise = (o: Node) => isMarked(o, STATE_MARKS);

/** Each of the functions takes one form of the result. */
export function readMarked(
  o: Node,
  key: Key,
  value: (v: Node) => Code,
  integer: (n: Node) => Code,
  constant: (x: unknown) => Code,
) {
  if (key === WAITER) return when(isMarked(o, HAS_WAITER), value(load(word(o, WAITER_AT, "R"))), constant(null));
  const found =
    key === STATE
      ? integer(sub(shr(unsigned(bitsOf(o, inHeader(STATE_MARKS))), RUNTIME.STRUCT_SHIFT), IS_PENDING))
      : when(hasMark(o, IS_HANDLED), constant(true), when(hasMark(o, IS_COPIED), constant(1), constant(false)));
  return when(likely(isPromise(o)), found, constant(undefined));
}
export function writeMarked(o: Node, key: Key, v: Node, refusal: Code) {
  if (key === STATE) return refusal;
  if (key === WAITER) return when(likely(isMarked(o, HAS_WAITER)), store(word(o, WAITER_AT, "R"), v), refusal);
  const marks = choose(eq(v, 3), int(inHeader(IS_HANDLED)), choose(eq(v, 2), int(0), inHeader(IS_COPIED)));
  const header = bitOr(bitsOf(o, ~inHeader(IS_HANDLED | IS_COPIED)), low(marks));
  return when(likely(isPromise(o)), store(HEADER(o), header), refusal);
}

const isPromiseWith = (o: Node, marks: number, among = STATE_MARKS | KIND_MARKS) =>
  and(
    likely(isReference(o)),
    eq(bitsOf(o, RUNTIME.PACKED_BITS | inHeader(among) | 0xffff), TAG.object | inHeader(marks)),
  );
const slotOf = (promise: Node) => word(load(word(promise, 12, "slots")), 0, "V");
const replaceMarks = (o: Node, all: number, added: number) =>
  store(HEADER(o), bitOr(bitsOf(o, ~inHeader(all)), inHeader(added)));
const [NEW, JOB] = [variable("new"), variable("job")];
const newRecord = (marks: number, values: Node[]): Code => [
  newCell(NEW, 8 + 8 * values.length),
  store(HEADER(NEW), CELL_TAG | inHeader(marks)),
  store(LENGTH(NEW), values.length),
  values.map((v, n) => store(word(NEW, 8 + 8 * n, "V"), v)),
];
const hasRoomForJob = (jobs: Node) => likely(below(lengthOf(jobs), shr(load(EXTRA(jobs)), 2)));
const appendJob = (jobs: Node, job: Node) =>
  once(lengthOf(jobs), end => [
    store(place("V", add(load(DATA(jobs)), shl(end, 3)), 0, "element"), job),
    store(LENGTH(jobs), add(end, 1)),
  ]);

/** As `dyn_run_jobs`, it leaves the room of the last job to the next one. There has to be one. */
const takeJob = (jobs: Node) => {
  const first = place("V", load(DATA(jobs)), 0, "element");
  return seq(
    set(JOB, load(first)),
    store(first, 0),
    store(LENGTH(jobs), sub(lengthOf(jobs), 1)),
    // One less of capacity, and SHIFTED.
    when(ne(lengthOf(jobs), 0), [increase(DATA(jobs), 8), store(EXTRA(jobs), bitOr(sub(load(EXTRA(jobs)), 4), 2))]),
    JOB,
  );
};

/** As `dyn_subscribe`, which is only called for what an `await` seldom meets. */
export const subscribe = (jobs: Node, promise: Node, f: Node) =>
  choose(
    isPromiseWith(promise, IS_PENDING),
    seq(store(slotOf(promise), f), replaceMarks(promise, 0, CALLS | IS_HANDLED), NO),
    choose(
      and(isPromiseWith(promise, IS_FULFILLED), hasRoomForJob(jobs)),
      seq(replaceMarks(promise, 0, IS_HANDLED), appendJob(jobs, f), NO),
      native("dyn_subscribe", promise, f),
    ),
  );
/** The same for `dyn_then`. */
export function addHandlers(operands: Node[], isCallable: Node) {
  const [promise, next, onValue, onError, context] = operands;
  return choose(
    and(isPromiseWith(promise, IS_PENDING), eq(bitOr(onError, context), 0), isCallable),
    seq(
      store(word(promise, DETAIL_AT, "R"), onValue),
      store(word(promise, TARGET_AT, "R"), next),
      replaceMarks(promise, 0, HANDLES_VALUE | IS_HANDLED),
      NO,
    ),
    native("dyn_then", ...operands),
  );
}
/** The same for `dyn_settle`. */
export function fulfill(jobs: Node, promise: Node, value: Node) {
  const queuesReaction = and(
    isPromiseWith(promise, IS_PENDING | CALLS),
    hasRoomForJob(jobs),
    seq(appendJob(jobs, load(slotOf(promise))), YES),
  );
  const pair = [TARGET_AT, DETAIL_AT].map(offset => load(word(promise, offset, "R")));
  const queuesHandler = and(
    isPromiseWith(promise, IS_PENDING | HANDLES_VALUE),
    seq(newRecord(IS_FULFILLED | HANDLES_VALUE, [value, ...pair]), hasRoomForJob(jobs)),
    seq(appendJob(jobs, NEW), YES),
  );
  return when(
    or(isPromiseWith(promise, IS_PENDING), queuesReaction, queuesHandler),
    [store(slotOf(promise), value), replaceMarks(promise, STATE_MARKS | KIND_MARKS | HAS_WAITER, IS_FULFILLED)],
    native("dyn_settle", promise, 0, value),
  );
}

const recorded = (record: Node, n: Node) => word(add(record, shl(n, 3)), 8, "V");
/** These natives only exist here. */
export const INLINE_NATIVES: Record<string, (...operands: Node[]) => Node> = {
  dyn_is_rejected: promise => unlikely(isPromiseWith(promise, IS_REJECTED, STATE_MARKS)),
  dyn_take_job: takeJob,
  dyn_job_marks: job => shr(unsigned(bitsOf(job, inHeader(RUNTIME.STRUCT_BIAS - 1))), RUNTIME.STRUCT_SHIFT),
  dyn_is_long_job: job => below(int(REACTION_CONTEXT), lengthOf(job)),
  dyn_recorded: (record, n) => load(recorded(record, n)),
  dyn_record: (record, n, v) => store(recorded(record, n), v),
  dyn_record_of: (...values) => seq(newRecord(0, values), NEW),
};
