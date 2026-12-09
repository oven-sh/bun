"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, endsWithText, isAsciiAlphanumeric, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { i64, letters } from "dough";
import { JestRunner } from "../../ahead.ts";
import { trimRight } from "../../bun-alloc/index.ts";
import { quote } from "../../bun-core/fmt.ts";
import { type JsError, ThrownJsError } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { isJsLineTerminator, isJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { CoreString, endOfRun } from "../../bun-core/string/index.ts";
import { Timespec, TimespecMockMode, fdCwd } from "../../bun-core/util.ts";
import { Bun__TestEnvironment__setupFunction } from "../../codegen/cpp.ts";
import { ThrownBoxU8s } from "../../common/records.ts";
import { anyPromiseResult, anyPromiseSetHandled, anyPromiseStatus } from "../../jsc/any-promise.ts";
import { createUtf8ForJs, stringToJs } from "../../jsc/bun-string-jsc.ts";
import { ThrownJscErrorError } from "../../jsc/error.ts";
import { ThrownTopLevelWaitError, TopLevelWaitError, topLevelWaitErrorFmt } from "../../jsc/event-loop.ts";
import { jsGlobalObjectCreateErrorInstance, jsGlobalObjectTakeException } from "../../jsc/jsglobal-object.ts";
import { Status, jsPromiseRejectedPromiseWithCaughtException, jsPromiseSetHandled, jsPromiseStatus } from "../../jsc/jspromise.ts";
import {
  jsValueAsAnyPromise,
  jsValueFromBoolean,
  jsValueIsCallable,
  jsValueIsString,
  jsValueToBoolean,
  jsValueToBunString,
} from "../../jsc/jsvalue.ts";
import { Strong } from "../../jsc/strong.ts";
import { AfterPreloads, type VirtualMachine } from "../../jsc/virtual-machine.ts";
import { flush } from "../../model/core/output.ts";
import { JSVALUE_FALSE, JSVALUE_TRUE, JSVALUE_UNDEFINED, type JSValue } from "../../model/jsc/js-value.ts";
import { runtimeHooks, virtualMachineGet, virtualMachineUncaughtException } from "../../model/jsc/virtual-machine.ts";
import { virtualMachineEnsureDebugger } from "../../model/runtime/test-runner.ts";
import { TestEnvironment, testEnvironmentFromName, testEnvironmentName } from "../../options-types/context.ts";
import { viaJsError, viaJscError } from "../error.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

class Pragmas implements Value {
  constructor(
    public environment: Bytes | null,
    public options: Bytes | null,
  ) {}

  static default(): Pinned<Pragmas> {
    return new Pragmas(null, null);
  }

  /**
   * Like Vitest, takes the text's first `/@vitest-environment\s+([\w-]+)\b/` and `/@vitest-environment-options\s+(.+)/`.
   * `@jest-` pragmas match the same way but, like Jest, only count inside the file's leading comment.
   */
  static find(source: Bytes): Pinned<Pragmas> {
    const endOfDocblock = endOfLeadingDocblock(source);
    const found = Pragmas.default();
    let at: usize = 0;
    for (;;) {
      const offset = indexOf(source.subarray(at), ENVIRONMENT);
      if (offset === null) break;
      const prefix = source.subarray(0, at + offset);
      at += offset + ENVIRONMENT.length;
      if (!endsWithText(prefix, "@vitest") && !(endsWithText(prefix, "@jest") && at < endOfDocblock)) continue;
      const isOptions = startsWith(source.subarray(at), OPTIONS);
      const first = isOptions ? found.options : found.environment;
      if (first !== null) continue;
      const spaces = isOptions ? at + OPTIONS.length : at;
      const start = endOfRun(source, spaces, c => isJsWhitespace(c >>> 0));
      if (start === spaces) continue;
      if (isOptions) {
        const line = source.subarray(
          start,
          endOfRun(source, start, c => !isJsLineTerminator(c >>> 0)),
        );
        if (line.length !== 0) found.options = stripSuffix(line, "*/") ?? line;
      } else {
        const end = endOfRun(source, start, c => c >= 0 && c <= 255 && (isAsciiAlphanumeric(c) || c === 95 || c === 45));
        const name = trimRight(source.subarray(start, end), letters("-"));
        if (name.length !== 0) found.environment = name;
      }
      if (found.environment !== null && found.options !== null) break;
    }
    return found;
  }
}

/** End of the file's leading comment, matched like jest-docblock's `/^\s*(\/\*\*?(.|\r?\n)*?\*\/)/`. */
function endOfLeadingDocblock(source: Bytes): usize {
  const start = endOfRun(source, 0, c => isJsWhitespace(c >>> 0));
  if (!startsWithText(source.subarray(start), "/*")) return 0;
  const x = indexOf(source.subarray(start + 2), letters("*/"));
  return x !== null ? start + 2 + x : 0;
}

const ENVIRONMENT: Bytes = bytesOf("-environment");
const OPTIONS: Bytes = bytesOf("-options");

export class Environment implements Value {
  constructor(
    /** The environment a pragma names. `Err` holds a name `bun test` doesn't support. */
    readonly comment: TestEnvironment | ThrownBoxU8s | null,
    public options: Bytes | null,
    readonly project: TestEnvironment,
    public isEntered: boolean,
    public teardown: Pinned<Strong> | null,
  ) {}

  static ofFile(path: Bytes, project: TestEnvironment | null): Pinned<Environment> {
    const project2 = project ?? TestEnvironment.Node;
    // Read errors are ignored here because the module loader reports them.
    let source: Pinned<Buf>;
    try {
      source = File.readFromFd(fdCwd(), path);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      source = new Buf();
    }
    const pragmas = Pragmas.find(source.bytes());
    // Vitest does `JSON.parse(text || "null")`.
    const name = pragmas.environment;
    let comment: TestEnvironment | ThrownBoxU8s | null;
    if (name !== null) {
      try {
        const testEnvironment = testEnvironmentFromName(name);
        if (testEnvironment === null) throw new ThrownBoxU8s(kept(name));
        comment = testEnvironment;
      } catch (e) {
        if (!(e instanceof ThrownBoxU8s)) throw e;
        comment = e;
      }
    } else {
      comment = null;
    }
    const options = pragmas.options;
    return new Environment(
      comment,
      options !== null && options.length !== 0 ? kept(options) : null,
      project2,
      /* isEntered */ false,
      /* teardown */ null,
    );
  }

  hasWindow(this: Pinned<Environment>): boolean {
    "use inline";
    const kind = this.comment;
    if (kind === null) return this.project !== TestEnvironment.Node;
    if (kind !== null && !(kind instanceof ThrownBoxU8s)) return kind !== TestEnvironment.Node;
    return false;
  }

  loadEntryPoint(this: Pinned<Environment>, vm: VirtualMachine, path: Bytes): JSObject {
    const old = this.isEntered;
    this.isEntered = true;
    if (!old) {
      const rejected = this.enter(vm, path);
      if (rejected !== null) return rejected;
    } else {
      const function_ = this.teardown;
      if (function_ !== null) {
        // --rerun-each loads the file again. It only needs a new environment if the window was closed.
        let isClosed: JSValue | ThrownJsError;
        try {
          isClosed = function_.get().withCall(JSVALUE_UNDEFINED, [JSVALUE_TRUE]);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          isClosed = e;
        }
        if (!(isClosed instanceof ThrownJsError)) {
          if (jsValueToBoolean(isClosed)) {
            this.withTeardown(vm);
            const rejected = this.enter(vm, path);
            if (rejected !== null) return rejected;
          }
        } else {
          const err = isClosed.error;
          return environmentRejected(vm, err);
        }
      }
    }
    return viaJscError(() => vm.loadEntryPointForTestRunner(path));
  }

  /** An unsupported pragma only warns, so files with pragmas that older `bun test` versions ignored keep running. */
  enter(this: Pinned<Environment>, vm: VirtualMachine, path: Bytes): JSObject | null {
    const kind2 = this.comment;
    let kind: TestEnvironment;
    if (kind2 === null) {
      kind = this.project;
    } else if (kind2 !== null && !(kind2 instanceof ThrownBoxU8s)) {
      kind = kind2;
    } else {
      if (!(kind2 !== null && kind2 instanceof ThrownBoxU8s)) unreachable();
      const name = kind2.error;
      printFileName();
      const p = quote(name);
      const p2 = quote(path);
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} The ${displayed(p)} test environment requested by ${displayed(p2)} is not supported\n`,
      );
      flush();
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} the supported environments are "node", "jsdom" and "happy-dom"\n`,
      );
      flush();
      kind = TestEnvironment.Node;
    }
    // Without --isolate preloads run only once, so run them in the project's environment, not the first file's.
    if (!vm.testIsolationEnabled && vm.preload.length !== 0 && (kind !== this.project || this.options !== null)) {
      const project2 = caught(() => setup(vm, this.project, null, path, false), ThrownJsError);
      if (project2 instanceof ThrownJsError) {
        const err = project2.error;
        return environmentRejected(vm, err);
      }
      const project = project2;
      vm.setMain(path);
      failureOf(() => virtualMachineEnsureDebugger(vm, true), ThrownJscErrorError);
      const hooks = runtimeHooks()!;
      const load2 = viaJscError(() => hooks.loadPreloads(vm, AfterPreloads.Nothing));
      const load = vm.waitForTestRunnerLoad(path) ?? load2;
      if (project !== null) environmentTeardown(vm, project);
      if (jsPromiseStatus(load) === Status.Rejected) return load;
    }
    const options = this.options;
    let teardown: Pinned<Strong> | null | ThrownJsError;
    try {
      teardown = setup(vm, kind, options, path, this.comment !== null);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      teardown = e;
    }
    if (teardown instanceof ThrownJsError) {
      const err = teardown.error;
      return environmentRejected(vm, err);
    }
    this.teardown = teardown;
    return null;
  }

  withTeardown(this: Pinned<Environment>, vm: VirtualMachine): void {
    "use inline";
    const function_ = this.teardown;
    this.teardown = null;
    if (function_ !== null) environmentTeardown(vm, function_);
  }
}

export function isInPreload(): boolean {
  "use inline";
  const virtualmachine = virtualMachineGet();
  return virtualmachine.isInPreload;
}

function environmentRejected(vm: VirtualMachine, err: JsError): JSObject {
  const promise = viaJsError(() => jsPromiseRejectedPromiseWithCaughtException(err));
  jsPromiseSetHandled(promise);
  return promise;
}

/** The reporter prints the file name lazily, so force it out before printing a warning about the file. */
function printFileName(): void {
  "use inline";
  const runner = JestRunner();
  if (runner !== null) runner.bunTestRoot.onBeforePrint();
}

function setup(
  vm: VirtualMachine,
  kind: TestEnvironment,
  options: Bytes | null,
  path: Bytes,
  isFromComment: boolean,
): Pinned<Strong> | null {
  const testRunner = JestRunner();
  let isLeft: boolean;
  if (testRunner !== null) {
    const old = testRunner.environmentIsLeft;
    testRunner.environmentIsLeft = false;
    isLeft = old;
  } else {
    isLeft = false;
  }
  if (kind === TestEnvironment.Node && !isLeft && !vm.testIsolationState.sharesGlobal) return null;
  const teardown = Bun__TestEnvironment__setupFunction().withCall(JSVALUE_UNDEFINED, [
    stringToJs(CoreString.staticString(testEnvironmentName(kind))),
    options !== null ? createUtf8ForJs(options) : JSVALUE_UNDEFINED,
    createUtf8ForJs(path),
    jsValueFromBoolean(!vm.testIsolationEnabled),
    jsValueFromBoolean(isFromComment),
    jsValueFromBoolean(vm.testIsolationState.sharesGlobal),
  ]);
  if (jsValueIsString(teardown)) {
    printFileName();
    const p = jsValueToBunString(teardown);
    printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${formatted(f => p.fmt2(f))}\n`);
    flush();
    flush();
    return null;
  }
  return jsValueIsCallable(teardown) ? Strong.create(teardown) : null;
}

function environmentTeardown(vm: VirtualMachine, function_: Pinned<Strong>): void {
  let jsValue: JSValue | ThrownJsError;
  try {
    jsValue = function_.get().withCall(JSVALUE_UNDEFINED, [JSVALUE_FALSE]);
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    jsValue = e;
  }
  let error: JSValue;
  if (!(jsValue instanceof ThrownJsError)) {
    const promise = jsValueAsAnyPromise(jsValue);
    if (promise === null) {
      const eq2 = jsValue.eq2(JSVALUE_TRUE);
      const runner = JestRunner();
      if (eq2 && runner !== null) runner.environmentIsLeft = true;
      return;
    }
    anyPromiseSetHandled(promise);
    // Same time limit as a hook. No timer is armed for it, so it's only checked when the event loop wakes up.
    const testRunner = JestRunner();
    const timeout = testRunner !== null ? testRunner.defaultTimeoutMs : 0;
    const deadline = Timespec.msFromNow(TimespecMockMode.ForceRealTime, i64(timeout));
    const waited = failureOf(
      () =>
        vm.eventLoop.waitAtTopLevel(
          () =>
            anyPromiseStatus(promise) !== Status.Pending ||
            (timeout !== 0 && Timespec.now(TimespecMockMode.ForceRealTime).greater(deadline)),
        ),
      ThrownTopLevelWaitError,
    );
    if (waited instanceof ThrownTopLevelWaitError && waited.error === TopLevelWaitError.NothingLeft) {
      const nothingLeft = waited.error;
      error = jsGlobalObjectCreateErrorInstance(
        `The test environment never finished closing\nnote: ${formatted(f => topLevelWaitErrorFmt(nothingLeft, f))}`,
      );
    } else if (!(waited instanceof ThrownTopLevelWaitError) && anyPromiseStatus(promise) === Status.Pending) {
      error = jsGlobalObjectCreateErrorInstance(`The test environment did not finish closing within ${timeout}ms`);
    } else if (anyPromiseStatus(promise) === Status.Rejected) {
      error = anyPromiseResult(promise);
    } else {
      return;
    }
  } else {
    const err = jsValue.error;
    error = jsGlobalObjectTakeException(err);
  }
  virtualMachineUncaughtException(vm, error, false);
}
