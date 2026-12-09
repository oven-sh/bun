"use on demand";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { Formatter, displayed, formatted, tinted } from "../../../../rust/formatting.ts";
import { at2 } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { bitOf, lastingOf } from "dough";
import { JsError, ThrownJsError } from "../../../bun-core/global.ts";
import { enableAnsiColorsStderr } from "../../../bun-core/output.ts";
import { StringStringAsDisplay } from "../../../bun-core/string/index.ts";
import { capturedValueGetCached } from "../../../codegen/generated-bindgen-bun-runtime.ts";
import { StrAsDisplay } from "../../../common/behind.ts";
import { jsGlobalObjectHasException, jsGlobalObjectThrow } from "../../../jsc/jsglobal-object.ts";
import { Display } from "../../../model/core/fmt.ts";
import { JSVALUE_UNDEFINED, type JSValue } from "../../../model/jsc/js-value.ts";
import { received } from "../../../model/runtime/test-runner/expect/matcher.ts";
import { DiffFormatter } from "../diff-format.ts";
import { type Expect, ExpectPromise, type Flags, flagsNot, flagsPromise_189, show } from "../expect.ts";
import { type Settled, SettledKind } from "../expect-deferred.ts";

class MatcherParamsAsDisplay extends Display {
  constructor(readonly it: Gc<Ref<[string, string]>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return paramsFmt(this.it.value, a);
  }
}

class MatcherSignatureAsDisplay extends Display {
  constructor(readonly it: Gc<Ref<Signature>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it.value.fmt(a);
  }
}

/** The parameters in `expect(received).toBe(expected)`, without and with colors. */
export type Params = [string, string];

/** Enough of a matcher call to repeat it. */
export class MatcherCall implements Value {
  constructor(
    readonly expect: Expect,
    readonly this_: JSValue,
    readonly callee: JSValue,
    readonly arguments_: Lasting<JSValue[]>,
    /** As they were on entry: script that the call runs can read `.not` on the same `expect()`. */
    readonly flags: Flags,
    /** What `.resolves` / `.rejects` look at. */
    readonly settled: Settled,
  ) {}

  static new(expect: Expect, this_: JSValue, callee: JSValue, arguments_: Lasting<JSValue[]>): MatcherCall {
    "use inline";
    return new MatcherCall(expect, this_, callee, arguments_, expect.flags, { kind: SettledKind.NotAPromise });
  }

  begin(name: string, params: Params): Pinned<Matcher> {
    return new Matcher(/* call */ this, name, params, /* signedNot */ flagsNot(this.flags));
  }

  /** Reads the received value, then counts the call. */
  start(name: string, params: Params): [Pinned<Matcher>, JSValue] {
    "use inline";
    const call = this.begin(name, params);
    const received = call.received();
    return [call.count(), received];
  }

  /** The value in `expect(value)`, or what it settled with after `.resolves` / `.rejects`. */
  received(name: Display, params: Display): JSValue {
    const value = capturedValueGetCached(this.this_);
    if (value !== null && flagsPromise_189(this.flags) === ExpectPromise.None) return value;
    return this.receivedFromPromise(value, name, params);
  }

  receivedFromPromise(value: JSValue | null, name: Display, params: Display): JSValue {
    "use cold";
    if (value === null)
      throw new ThrownJsError(jsGlobalObjectThrow("Internal error: the expect(value) was garbage collected but it should not have been!"));
    const promise = flagsPromise_189(this.flags);
    const settled = this.settled;
    let expected: string;
    let received: string;
    if (settled.kind === SettledKind.NotAPromise) {
      expected = "Expected promise";
      received = "Received: ";
    } else if (settled.kind === SettledKind.Fulfilled && promise === ExpectPromise.Rejects) {
      expected = "Expected promise that rejects";
      received = "Received promise that resolved: ";
    } else if (settled.kind === SettledKind.Rejected && promise === ExpectPromise.Resolves) {
      expected = "Expected promise that resolves";
      received = "Received promise that rejected: ";
    } else {
      if (!(settled.kind === SettledKind.Fulfilled || settled.kind === SettledKind.Rejected)) unreachable();
      return settled.value;
    }
    const expected2 = expected;
    const received2 = received;
    const signature = new Signature(promise, flagsNot(this.flags), name, params);
    const colors = enableAnsiColorsStderr();
    const body = (f: Formatter): true | null => {
      if (colors) {
        f.add(`${expected2}\u001b[0m\n${received2}\u001b[31m${formatted(f => show(value)(f))}\u001b[0m\n`);
        return true;
      }
      f.add(`${expected2}\n${received2}${formatted(f => show(value)(f))}\n`);
      return true;
    };
    throw new ThrownJsError(
      jsGlobalObjectThrow(
        `${displayed(this.labelOr(new MatcherSignatureAsDisplay(boxed<Signature>(signature))))}\n\n${formatted(f => body(f))}`,
      ),
    );
  }

  labelOr(signature: Display): Display {
    return this.expect.customLabel.isEmpty() ? signature : new StringStringAsDisplay(this.expect.customLabel);
  }
}

export const NO_PARAMS: Params = ["", ""];
export const EXPECTED: Params = ["expected", "\u001b[32mexpected\u001b[0m"];

function paramsFmt(self: Params, f: Formatter): true | null {
  "use inline";
  f.add(at2(self, bitOf(enableAnsiColorsStderr())));
  return true;
}

/** A call that `expect.assertions()` has counted. */
export class Matcher implements Value {
  constructor(
    readonly call: MatcherCall,
    readonly name: string,
    readonly params: Params,
    public signedNot: boolean,
  ) {}

  received(this: Pinned<Matcher>): JSValue {
    return received(this);
  }

  /** Before anything that can `Pass.waitFor`: `matcherThrew` takes the count back. */
  count(this: Pinned<Matcher>): Pinned<Matcher> {
    "use inline";
    this.call.expect.incrementExpectCallCounter();
    return this;
  }

  received2(this: Pinned<Matcher>): JSValue {
    "use inline";
    return this.call.received(new StrAsDisplay(lastingOf(1, this.name)), new MatcherParamsAsDisplay(boxed(this.params)));
  }

  promise(this: Pinned<Matcher>): ExpectPromise {
    "use inline";
    return flagsPromise_189(this.call.flags);
  }

  not(this: Pinned<Matcher>): boolean {
    return flagsNot(this.call.flags);
  }

  notWord(this: Pinned<Matcher>): string {
    "use inline";
    if (this.not()) return "not ";
    return "";
  }

  passes(this: Pinned<Matcher>, matched: boolean): boolean {
    return matched !== this.not();
  }

  pass(this: Pinned<Matcher>): JSValue {
    return this.passWith(JSVALUE_UNDEFINED);
  }

  /** For the `chainable` matchers of expect.bind.ts. */
  passThis(this: Pinned<Matcher>): JSValue {
    return this.passWith(this.call.this_);
  }

  passWith(this: Pinned<Matcher>, returned: JSValue): JSValue {
    return returned;
  }

  show(this: Pinned<Matcher>, value: JSValue): (a: Formatter) => true | null {
    return show(value);
  }

  /** For a failure whose signature has other parameters. */
  withParams(this: Pinned<Matcher>, params: Params): Pinned<Matcher> {
    "use inline";
    return new Matcher(this.call, this.name, params, this.signedNot);
  }

  /** For a failure whose signature has `.not`, or lacks it, whatever the call has. */
  withSignedNot(this: Pinned<Matcher>, signedNot: boolean): Pinned<Matcher> {
    "use inline";
    return new Matcher(this.call, this.name, this.params, signedNot);
  }

  /** Throws `body` under the label or the signature. */
  fail(this: Pinned<Matcher>, body: string): JsError {
    "use cold";
    return this.failUnder(
      new MatcherSignatureAsDisplay(
        boxed(
          new Signature(
            ExpectPromise.None,
            this.signedNot,
            new StrAsDisplay(lastingOf(1, this.name)),
            new MatcherParamsAsDisplay(boxed(this.params)),
          ),
        ),
      ),
      body,
    );
  }

  /** An argument error that has the label, but no signature. */
  failUnsigned(this: Pinned<Matcher>, error: string): JsError {
    "use cold";
    return this.failUnder(new StrAsDisplay(lastingOf(1, "")), `Matcher error: ${error}\n`);
  }

  failUnder(this: Pinned<Matcher>, signature: Display, body: string): JsError {
    "use cold";
    let message: string = "";
    message = message + `${displayed(this.call.labelOr(signature))}\n\n${body}`;
    const rendered: true | null = true as true | null;
    // If printing a value threw (a getter, a Proxy trap), propagate that error like Jest does.
    if (rendered === null && jsGlobalObjectHasException()) return JsError.Thrown;
    return jsGlobalObjectThrow(message);
  }

  failReceived(this: Pinned<Matcher>, received: JSValue): JSValue {
    "use cold";
    throw new ThrownJsError(
      this.fail(tinted(enableAnsiColorsStderr(), c => `Received: ${c.red}${formatted(f => this.show(received)(f))}${c.r}\n`)),
    );
  }

  failExpected(this: Pinned<Matcher>, expected: JSValue, received: JSValue): JSValue {
    "use cold";
    const error = this.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected: ${this.notWord()}${c.green}${formatted(f => this.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => this.show(received)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }

  failExpectedTo(this: Pinned<Matcher>, verb: string, expected: JSValue, received: JSValue): JSValue {
    "use cold";
    const error = this.fail(
      tinted(
        enableAnsiColorsStderr(),
        c =>
          `Expected to ${this.notWord()}${verb}: ${c.green}${formatted(f => this.show(expected)(f))}${c.r}\nReceived: ${c.red}${formatted(f => this.show(received)(f))}${c.r}\n`,
      ),
    );
    throw new ThrownJsError(error);
  }

  failDiff(this: Pinned<Matcher>, expected: JSValue, received: JSValue): JSValue {
    "use cold";
    const diff = DiffFormatter.new(received, expected, this.not());
    throw new ThrownJsError(this.fail(`${displayed(diff)}\n`));
  }
}

/** `expect(received).resolves.not.toBe(expected)` */
class Signature implements Value {
  constructor(
    readonly promise: ExpectPromise,
    readonly not: boolean,
    readonly name: Display,
    readonly params: Display,
  ) {}

  fmt(f: Formatter): true | null {
    const colors = enableAnsiColorsStderr();
    f.add(tinted(colors, c => `${c.d}expect(${c.r}${c.red}received${c.r}${c.d}).${c.r}`));
    if (true === null) return null;
    switch (this.promise) {
      case ExpectPromise.None:
        break;
      case ExpectPromise.Resolves:
        f.add(tinted(colors, c => `resolves${c.d}.${c.r}`));
        if (true === null) return null;
        break;
      default:
        f.add(tinted(colors, c => `rejects${c.d}.${c.r}`));
        if (true === null) return null;
        break;
    }
    if (this.not) {
      f.add(tinted(colors, c => `not${c.d}.${c.r}`));
      if (true === null) return null;
    }
    if (colors) {
      f.add(`${displayed(this.name)}\u001b[2m(\u001b[0m${displayed(this.params)}\u001b[2m)\u001b[0m`);
      return true;
    }
    f.add(`${displayed(this.name)}(${displayed(this.params)})`);
    return true;
  }
}
