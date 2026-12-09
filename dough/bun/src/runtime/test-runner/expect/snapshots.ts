"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { JestRunner } from "../../../ahead.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { type Utf8Bytes, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowValue } from "../../../jsc/jsglobal-object.ts";
import { jsPromiseResolvedPromiseValue } from "../../../jsc/jspromise.ts";
import { jsStringViewToUtf8 } from "../../../jsc/jsstring.ts";
import { jsValueIsObject, jsValueIsString, jsValueIsStringLiteral } from "../../../jsc/jsvalue.ts";
import type { Rc } from "../../../model/alloc/rcs/rc.ts";
import type { JSStringView } from "../../../model/jsc/js-string.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { received as expectMatcherReceived } from "../../../model/runtime/test-runner/expect/matcher.ts";
import type { BunTest } from "../bun-test.ts";
import { DiffFormatter } from "../diff-format.ts";
import { Expect, type Received, ReceivedKind } from "../expect.ts";
import { type Matcher, type MatcherCall, NO_PARAMS, type Params } from "./matcher.ts";
import type { TestRunner } from "../jest.ts";
import { jestPrettyFormatPrintSnapshot } from "../pretty-format.ts";
import { FileOutcomeKind, Format } from "../snapshot.ts";
import { errorToJs } from "../../../sys-jsc/error-jsc.ts";

const PROPERTIES_HINT: Params = ["properties, hint", "\u001b[32mproperties\u001b[0m\u001b[2m, \u001b[0mhint"];

export function failOutsideOfATest(m: Pinned<Matcher>, signedNot: boolean): JSValue {
  "use cold";
  throw new ThrownJsError(
    enableAnsiColorsStderr()
      ? m
          .withParams(NO_PARAMS)
          .withSignedNot(signedNot)
          .fail("\u001b[1mMatcher error\u001b[0m: Snapshot matchers cannot be used outside of a test\n")
      : m.withParams(NO_PARAMS).withSignedNot(signedNot).fail("Matcher error: Snapshot matchers cannot be used outside of a test\n"),
  );
}

function propertiesArgument(m: Pinned<Matcher>, properties: JSValue): JSValue {
  if (jsValueIsObject(properties)) return properties;
  throw new ThrownJsError(
    enableAnsiColorsStderr()
      ? m.fail("Matcher error: Expected \u001b[32mproperties\u001b[0m must be an object\n")
      : m.fail("Matcher error: Expected properties must be an object\n"),
  );
}

function snapshotsThrown(m: Pinned<Matcher>): Received {
  const thrown = Expect.callToThrow(m, expectMatcherReceived(m));
  if (thrown.kind === ReceivedKind.Value)
    throw new ThrownJsError(
      enableAnsiColorsStderr()
        ? m.withParams(NO_PARAMS).fail("\u001b[1mMatcher error\u001b[0m: Received function did not throw\n")
        : m.withParams(NO_PARAMS).fail("Matcher error: Received function did not throw\n"),
    );
  return thrown;
}

function snapshotsUtf8(text: JSStringView | null): Utf8Bytes | null {
  return text !== null ? jsStringViewToUtf8(text) : null;
}

function beginSnapshot(this_: MatcherCall, name: string, params: Params): Pinned<Matcher> {
  const m = this_.begin(name, params).count();
  if (m.not())
    throw new ThrownJsError(
      enableAnsiColorsStderr()
        ? m.withParams(NO_PARAMS).fail("\u001b[1mMatcher error\u001b[0m: Snapshot matchers cannot be used with \u001b[1mnot\u001b[0m\n")
        : m.withParams(NO_PARAMS).fail("Matcher error: Snapshot matchers cannot be used with not\n"),
    );
  return m;
}

export function toMatchSnapshot(self: Expect, this_: MatcherCall, first: JSValue, second: JSValue): JSValue {
  const m = beginSnapshot(this_, "toMatchSnapshot", PROPERTIES_HINT);
  const file = self.bunTest();
  if (file === null) return failOutsideOfATest(m, true);
  using file2: Pinned<Rc<BunTest, BunTest>> = file;
  let properties: JSValue | null;
  let hint: JSStringView | null;
  if (!second.isUndefined()) {
    const properties2 = propertiesArgument(m, first);
    if (!jsValueIsString(second)) throw new ThrownJsError(m.failUnsigned("Expected second argument to be a string"));
    properties = properties2;
    hint = second.toJsStringView();
  } else if (jsValueIsString(first)) {
    properties = null;
    hint = first.toJsStringView();
  } else if (jsValueIsObject(first)) {
    properties = first;
    hint = null;
  } else if (first.isUndefined()) {
    properties = null;
    hint = null;
  } else {
    throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string or object"));
  }
  const received2: Received = { kind: ReceivedKind.Value, value: expectMatcherReceived(m) };
  const utf8Bytes = snapshotsUtf8(hint);
  const bytes = utf8Bytes !== null ? utf8BytesSlice(utf8Bytes) : null;
  return Expect.snapshot(m, received2, properties, bytes ?? NOTHING);
}

export function toMatchInlineSnapshot(self: Expect, this_: MatcherCall, args: Lasting<JSValue[]>): JSValue {
  const m = beginSnapshot(this_, "toMatchInlineSnapshot", PROPERTIES_HINT);
  let properties: JSValue | null;
  let saved: JSStringView | null;
  if (args.length === 0) {
    properties = null;
    saved = null;
  } else {
    done2: {
      if (args.length === 1) {
        const jsSliceSaved = args[0];
        if (jsValueIsString(jsSliceSaved)) {
          properties = null;
          saved = jsSliceSaved.toJsStringView();
          break done2;
        }
      }
      done3: {
        if (args.length === 1) {
          const jsSliceProperties = args[0];
          if (jsValueIsObject(jsSliceProperties)) {
            properties = jsSliceProperties;
            saved = null;
            break done3;
          }
        }
        if (args.length === 1) throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string or object"));
        if (args.length < 2) unreachable();
        const jsSliceProperties = args[0];
        const jsSliceSaved = args[1];
        properties = propertiesArgument(m, jsSliceProperties);
        saved = jsValueIsString(jsSliceSaved) ? jsSliceSaved.toJsStringView() : null;
      }
    }
  }
  const received2: Received = { kind: ReceivedKind.Value, value: expectMatcherReceived(m) };
  const utf8Bytes = snapshotsUtf8(saved);
  return Expect.inlineSnapshot(m, received2, properties, utf8Bytes !== null ? utf8BytesSlice(utf8Bytes) : null);
}

export function toThrowErrorMatchingSnapshot(self: Expect, this_: MatcherCall, hint: JSValue): JSValue {
  const m = beginSnapshot(this_, "toThrowErrorMatchingSnapshot", PROPERTIES_HINT);
  const file = self.bunTest();
  if (file === null) return failOutsideOfATest(m, true);
  using file2: Pinned<Rc<BunTest, BunTest>> = file;
  let hint2: JSStringView | null;
  if (jsValueIsString(hint)) hint2 = hint.toJsStringView();
  else if (hint.isUndefined()) hint2 = null;
  else throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string"));
  const hint3 = snapshotsUtf8(hint2);
  const received = snapshotsThrown(m);
  const bytes = hint3 !== null ? utf8BytesSlice(hint3) : null;
  return Expect.snapshot(m, received, null, bytes ?? NOTHING);
}

export function toThrowErrorMatchingInlineSnapshot(self: Expect, this_: MatcherCall, args: Lasting<JSValue[]>): JSValue {
  const m = beginSnapshot(this_, "toThrowErrorMatchingInlineSnapshot", PROPERTIES_HINT);
  let saved: JSStringView | null;
  if (args.length === 0) {
    saved = null;
  } else {
    done2: {
      if (args.length === 1) {
        const jsSliceSaved = args[0];
        if (jsValueIsString(jsSliceSaved)) {
          saved = jsSliceSaved.toJsStringView();
          break done2;
        }
      }
      if (args.length === 1) throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string"));
      throw new ThrownJsError(m.failUnsigned("Expected zero or one arguments"));
    }
  }
  const saved2 = snapshotsUtf8(saved);
  return Expect.inlineSnapshot(m, snapshotsThrown(m), null, saved2 !== null ? utf8BytesSlice(saved2) : null);
}

export function toMatchFileSnapshot(self: Expect, this_: MatcherCall, path: JSValue, hint: JSValue): JSValue {
  const m = beginSnapshot(this_, "toMatchFileSnapshot", ["path, hint", "\u001b[32mpath\u001b[0m\u001b[2m, \u001b[0mhint"]);
  const held = self.bunTest();
  const held2 = JestRunner();
  const held3: [Pinned<Rc<BunTest, BunTest>> | null, Pinned<TestRunner> | null] = [held, held2];
  try {
    if (!(held3[0] !== null && held3[1] !== null)) return failOutsideOfATest(m, true);
    const runner = held3[1];
    if (!jsValueIsString(path)) throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string"));
    if (!hint.isUndefined() && !jsValueIsString(hint)) throw new ThrownJsError(m.failUnsigned("Expected second argument to be a string"));
    const path2 = path.toJsStringView();
    if (path2.view.indexOfAsciiChar(0) !== null)
      throw new ThrownJsError(m.failUnsigned("Expected first argument to be a string without null bytes"));
    const hint2 = jsValueIsString(hint) ? hint.toJsStringView() : null;
    const jsValue = expectMatcherReceived(m);
    const received = pinned(new Buf());
    if (jsValueIsStringLiteral(jsValue)) {
      received.add(utf8BytesSlice(jsStringViewToUtf8(jsValue.toJsStringView())));
    } else {
      jestPrettyFormatPrintSnapshot(jsValue, null, received, Format.Vitest);
      if (received.length > 2 && startsWithText(received.bytes(), "\n") && endsWithText(received.bytes(), "\n")) {
        if (received.length > 0) received.pop();
        received.remove(0);
      }
    }
    const path3 = jsStringViewToUtf8(path2);
    const hint3 = snapshotsUtf8(hint2);
    const fileOutcome = runner.withSnapshots(snapshots => {
      const bytes = utf8BytesSlice(path3);
      const bytes2 = hint3 !== null ? utf8BytesSlice(hint3) : null;
      return snapshots.matchOrWriteFile(self, bytes, received.bytes(), bytes2 ?? NOTHING);
    });
    switch (fileOutcome.kind) {
      case FileOutcomeKind.Passed:
      case FileOutcomeKind.Written:
        return m.passWith(jsPromiseResolvedPromiseValue(JSVALUE_UNDEFINED));
      case FileOutcomeKind.Mismatch: {
        const saved = fileOutcome.saved;
        const diff = DiffFormatter.fromStrings(received.bytes(), saved, false);
        throw new ThrownJsError(m.withParams(["path", "\u001b[32mpath\u001b[0m"]).fail(`${displayed(diff)}\n`));
      }
      case FileOutcomeKind.IsSnapshotFile:
        throw new ThrownJsError(
          jsGlobalObjectThrow(`toMatchFileSnapshot() can't write to the test file's own .snap file: ${asUtf8(utf8BytesSlice(path3))}`),
        );
      case FileOutcomeKind.NotAllowedInCI:
        throw new ThrownJsError(
          jsGlobalObjectThrow(
            `Snapshot creation is disabled in CI environments unless --update-snapshots is used\nTo override, set the environment variable CI=false.\n\nSnapshot file: "${asUtf8(utf8BytesSlice(path3))}"\nReceived: ${asUtf8(received.bytes())}`,
          ),
        );
      case FileOutcomeKind.NoTest: {
        const err = fileOutcome.value;
        throw new ThrownJsError(self.throwSnapshotError(err, received.bytes()));
      }
      case FileOutcomeKind.Failed: {
        const err = fileOutcome.value;
        throw new ThrownJsError(jsGlobalObjectThrowValue(errorToJs(err)));
      }
    }
    unreachable();
  } finally {
    const x = held3[0];
    if (x !== null) x.drop();
  }
  unreachable();
}
