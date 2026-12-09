"use on demand";
import { unreachable } from "../../../../rust/core.ts";
import { saturatingAddSignedU32 } from "../../../../rust/integers.ts";
import { isOfType } from "../../../../rust/testing.ts";
import { pinned } from "../../../../rust/vec.ts";
import { CoreString } from "../../../bun-core/string/index.ts";
import { capturedValueGetCached, capturedValueSetCached, expectToJs } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { Link, type Rc, RcWeakBunTest } from "../../alloc/rcs/rc.ts";
import { bunVm } from "../../jsc/js-global-object.ts";
import { type JSValue, jsValueAny } from "../../jsc/js-value.ts";
import { dropAlone } from "./members.ts";
import { LocalKey } from "../../std/thread/local.ts";
import { type RefPtr, refCountRcAssertValid_RefData2, refCountRcRef_RefData2, refCountRef } from "../../../ptr/index.ts";
import {
  BunTest,
  OfRefData,
  Phase,
  type RefData,
  type RefDataValue,
  RefDataValueKind,
  bunTestCloneActiveStrong,
  callingIsVitest,
  equalsRefDataValue,
  refDataValueSequence,
} from "../../../runtime/test-runner/bun-test.ts";
import type { ExecutionSequence } from "../../../runtime/test-runner/execution.ts";
import { Expect, flagsIsPlain, flagsNot } from "../../../runtime/test-runner/expect.ts";
import { type MatcherCall, NO_PARAMS } from "../../../runtime/test-runner/expect/matcher.ts";
import { toBeTypeOf as predicatesToBeTypeOf } from "../../../runtime/test-runner/expect/predicates.ts";
import "../../../runtime/test-runner/jest.ts";

let ALONE_HERE: PerThread<Pinned<LocalKey<Alone | null>> | null> = null;
export function ALONE(): Pinned<LocalKey<Alone | null>> {
  return (ALONE_HERE ??= pinned(new LocalKey<Alone | null>(ALONE_AT_FIRST())));
}

let EXPECT_LAST_HERE: PerThread<Pinned<LocalKey<Pinned<RefPtr<RefData>> | null>> | null> = null;
function LAST(): Pinned<LocalKey<Pinned<RefPtr<RefData>> | null>> {
  return (EXPECT_LAST_HERE ??= pinned(new LocalKey<Pinned<RefPtr<RefData>> | null>(LAST_AT_FIRST())));
}

function ALONE_AT_FIRST(): Alone | null {
  return null;
}

function LAST_AT_FIRST(): Pinned<RefPtr<RefData>> | null {
  return null;
}

/** The test that has the runner to itself */
export class Alone implements Value {
  constructor(
    readonly file: BunTest,
    readonly sequence: Pinned<ExecutionSequence>,
    readonly note: Pinned<RefPtr<RefData>>,
    readonly isVitest: boolean | null,
  ) {}

  isAtIt(): boolean {
    const phase = this.note.value.phase;
    if (!(phase.kind === RefDataValueKind.Execution && phase.entryData !== null)) return false;
    const groupIndex = phase.groupIndex;
    const data = phase.entryData;
    return (
      this.file.phase === Phase.Execution &&
      this.file.execution.groupIndex === groupIndex &&
      this.sequence.activeEntry === data.entry &&
      this.sequence.attempt === data.attempt
    );
  }
}

function noteOf(file: Pinned<Rc<BunTest, BunTest>>, given: RefDataValue | null): RefPtr<RefData> {
  "use noinline";
  const state = given ?? file.it.value.getCurrentStateData();
  const localkey = LAST();
  const it = localkey.value;
  let note2: Pinned<RefPtr<RefData>>;
  done: {
    if (it !== null && equalsRefDataValue(it.value.phase, state)) {
      if (file.it.link === null) file.it.link = new Link<BunTest, BunTest>(file.it);
      if (it.value.buntestWeak.link === new RcWeakBunTest(file.it.link).link) {
        note2 = it.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2);
        break done;
      }
    }
    localkey.value = BunTest.ref(file, state);
    note2 = localkey.value.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2);
  }
  const note = note2;
  let xLives = true;
  try {
    if (given === null) {
      const file2 = file.it.value;
      const localkey = ALONE();
      const executionSequence = refDataValueSequence(state, file2);
      let alone: Alone | null;
      if (executionSequence !== null) {
        const note = note2.clone_2(refCountRcAssertValid_RefData2, refCountRcRef_RefData2);
        const testEntry = executionSequence.testEntry;
        alone = new Alone(file2, executionSequence, note, testEntry !== null ? callingIsVitest(file2.entryOf(testEntry).calling) : null);
      } else {
        alone = null;
      }
      const old = localkey.value;
      if (old !== null) dropAlone(old);
      localkey.value = alone;
    }
    xLives = false;
    return note2.moved();
  } finally {
    if (xLives) note.drop(OfRefData);
  }
}

export function addToExpectCallCounter(it: Expect, count: i32): void {
  const localkey = ALONE();
  const f = (alone: Alone | null): Pinned<ExecutionSequence> | null => {
    const alone2 = alone !== null ? (it.parent !== null && it.parent.asPtr() === alone.note.asPtr() ? alone : null) : null;
    if (alone2 === null) return null;
    return alone2.sequence;
  };
  const sequence = f(localkey.value);
  if (sequence !== null) {
    sequence.expectCallCount = saturatingAddSignedU32(sequence.expectCallCount, count);
    return;
  }
  it.addToExpectCallCounter(count);
}

export function isVitest(it: Expect): boolean {
  const localkey = ALONE();
  const f = (alone: Alone | null): boolean | null => {
    const alone2 = alone !== null ? (it.parent !== null && it.parent.asPtr() === alone.note.asPtr() ? alone : null) : null;
    if (alone2 === null) return null;
    return alone2.isVitest;
  };
  return f(localkey.value) ?? it.isVitest();
}

export function toBeTypeOf(it: Expect, this_: MatcherCall, expected: JSValue): JSValue {
  const value = capturedValueGetCached(this_.this_);
  if (value !== null && flagsIsPlain(this_.flags) && !flagsNot(this_.flags) && isOfType(jsValueAny(value), jsValueAny(expected)))
    return this_.start("toBeTypeOf", NO_PARAMS)[0].pass();
  return predicatesToBeTypeOf(it, this_, expected);
}

/** Those of one test share the note of which it is. */
let noLabel: PerThread<CoreString | null> = null;
export function call_in(value2: JSValue, message: JSValue, state: RefDataValue | null): JSValue {
  if (!message.isUndefined()) return Expect.callIn(value2, message, state);
  let x: Pinned<RefPtr<RefData>> | null;
  if (state !== null) {
    x = null;
  } else {
    const localkey = ALONE();
    const f = (it: Alone | null): Pinned<RefPtr<RefData>> | null => {
      if (!(it !== null && it.isAtIt())) return null;
      refCountRef<RefData, typeof OfRefData>(it.note.value, OfRefData);
      return it.note;
    };
    x = f(localkey.value);
  }
  let parent = x;
  let parentLives = true;
  try {
    if (parent === null) {
      const file = bunTestCloneActiveStrong();
      if (file === null) return Expect.callIn(value2, message, state);
      try {
        const next = pinned(noteOf(file, state));
        parent = next;
        parentLives = true;
      } finally {
        file.drop();
      }
    }
    const x2 = (noLabel ??= CoreString.EMPTY());
    parentLives = false;
    const it = expectToJs(new Expect(/* flags */ 0, /* matcherRan */ false, parent, /* customLabel */ x2));
    capturedValueSetCached(it, value2);
    bunVm().autoGarbageCollect();
    return it;
  } finally {
    if (parentLives && parent !== null) parent.drop<typeof OfRefData>(OfRefData);
  }
  unreachable();
}
