"use on demand";
import { Buf, trimAscii } from "../../rust/buf.ts";
import { type Bytes, bytesOf, endsWithText, isText, startsWithText } from "../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, only, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { catchUp, ch, letters, storeLatin1 } from "dough";
import {
  Blob,
  Bun__Macro__onSettled,
  ResolverErrorErrorKind,
  ThrownParsersErrorError,
  ThrownResolverErrorError,
  jsValueAsAnyPromise,
  jsValueAsClassRef,
  jsValueAsNumber,
  jsValueIsAggregateError,
  jsValueIsError,
  jsValueIsException,
  jsValueToBoolean,
  jsValueToBunString,
  resolverErrorErrorName,
  runtimeHooks,
  virtualMachineGetOrNull,
  virtualMachineRunsMacros,
  virtualMachineUncaughtException,
  virtualMachineUnhandledRejection,
} from "../ahead.ts";
import { type Call, EArray, type ENumber, EObject, EString, Null, Undefined, newNumber, ownKeyPropertyFlags } from "../ast/e.ts";
import { ErrorKind as AstErrorErrorKind } from "../ast/error.ts";
import { DataKind, Expr, booleanIntoDataStore, getValueOfData, getValueOfData_2, numberIntoDataStore } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import { ImportKind, LOC_EMPTY, type Loc, type Log, type Range, type Source } from "../ast/index.ts";
import { ThrownToJSError, ToJSError, storeRefAsPtr } from "../ast/nodes.ts";
import { Target } from "../ast/target.ts";
import { MetadataKind } from "../ast/ts.ts";
import { encodeLen } from "../base64/index.ts";
import { astAllocVec } from "../bun-alloc/index.ts";
import { CodeGenerationFromStrings, codeGenerationFromStrings } from "../bun-core/code-generation.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { JsError, ThrownJsError, intoRaw, take } from "../bun-core/global.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { hasPrefix, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { type CoreString, quoteForJson } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { encode } from "../bun-core/util.ts";
import type { Transpiler } from "../bundler/transpiler.ts";
import { vecAppend, vecAppend2, vecInitCapacity, vecSlice } from "../collections/vec-ext.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext8 } from "../collections/zig-hash-map.ts";
import { ThrownSendErrorResultVecMacroNodeMacroFailure, ThrownStopped } from "../common/records.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { CONTEXT_ID_NONE, type ContextId, taskFromBoxed } from "../event-loop/concurrent-task.ts";
import {
  ErrorKind as JsParserJscErrorErrorKind,
  type JsParserJscErrorError,
  ThrownJsParserJscErrorError,
  errorFromResolverErrorError,
  errorFromToJSError,
  errorName as jsParserJscErrorErrorName,
  viaError,
} from "./error.ts";
import { exprExprJscToJs } from "./expr-jsc.ts";
import { ErrorKind as JsParserErrorErrorKind, ThrownJsParserErrorError } from "../js-parser/error.ts";
import type { MacroContext } from "../js-parser/index.ts";
import { anyPromiseResult, anyPromiseSetHandled, anyPromiseStatus } from "../jsc/any-promise.ts";
import { Tag, tagGet, tagPayloadTag } from "../jsc/console-object.ts";
import { JSArrayIterator } from "../jsc/jsarray-iterator.ts";
import { Status } from "../jsc/jspromise.ts";
import { JSPropertyIteratorOptions } from "../jsc/jsproperty-iterator.ts";
import { JSTYPE_DOMWrapper, jsTypeFmt } from "../jsc/jstype.ts";
import { Strong } from "../jsc/strong.ts";
import { reportErrorOrTerminate } from "../jsc/task.ts";
import type { VirtualMachine } from "../jsc/virtual-machine.ts";
import { allocSliceCopy, allocSliceCopy2, allocSliceFillCopy_U8 } from "../model/alloc/mimalloc-arena.ts";
import { initUtf16 } from "../model/ast/e.ts";
import { flush } from "../model/core/output.ts";
import { InvocationLoad, postAndWait, startThread } from "../model/js-parser-jsc.ts";
import { bunVm } from "../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../model/jsc/js-property-iterator.ts";
import { JSVALUE_ZERO, JSValue } from "../model/jsc/js-value.ts";
import { parseForMacro } from "../parsers/json.ts";
import { detachLifetimeRef } from "../ptr/index.ts";
import { Alias } from "../resolve-builtins/hardcoded-module.ts";
import type { ResolverErrorError } from "../resolver/error.ts";
import type { Result } from "../resolver/result.ts";
import { removableBodyDefinition_258ResultJSValueJsErrorFn } from "../trim/removable-features/index.ts";

const A_MACRO_CANNOT: Bytes = letters('A macro cannot synchronously transpile code that calls a macro: use "await transpiler.transform()"');
const MACROS_CANNOT_BE: Bytes = letters("Macros cannot be used with --disallow-code-generation-from-strings=strict");

function getNodeOfContainer(container: Container): usize {
  switch (container.kind) {
    case ContainerKind.Array:
    case ContainerKind.Object:
      return container.node;
  }
}

const NAMESPACE_WITH_COLON: Bytes = bytesOf("macro:");

function isMacroPath(str: Bytes): boolean {
  return hasPrefix(str, NAMESPACE_WITH_COLON);
}

function callMacro(
  ctx: MacroContext,
  importRecordPath: Bytes,
  sourceDir: Bytes,
  log: Log,
  source: Pinned<Source>,
  importRange: Range,
  caller: Expr,
  functionName: Bytes,
): Expr {
  // A macro's entry point is text made here, with names in it from the source that imports the macro, which may be a
  // string. The engine would refuse it, but nothing catches that rejection.
  if (codeGenerationFromStrings() === CodeGenerationFromStrings.Strict) {
    log.addRangeError(source, importRange, MACROS_CANNOT_BE);
    throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
  }
  const virtualMachineVirtualMachine = virtualMachineGetOrNull();
  if (virtualMachineVirtualMachine !== null && virtualMachineRunsMacros(virtualMachineVirtualMachine)) {
    log.addError(source, caller.loc, A_MACRO_CANNOT);
    throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
  }
  const importRecordPathWithoutMacroPrefix = isMacroPath(importRecordPath)
    ? importRecordPath.subarray(NAMESPACE_WITH_COLON.length)
    : importRecordPath;
  const transpiler = ctx.transpiler as Transpiler | null;
  const replacement = Alias.get(importRecordPath, Target.Bun, false);
  let inputSpecifier: Bytes;
  if (replacement !== null) {
    inputSpecifier = replacement.path;
  } else {
    const resolver = transpiler!.resolver;
    const r = caught(
      (): Pinned<Result> => resolver.resolve(sourceDir, importRecordPathWithoutMacroPrefix, ImportKind.Stmt),
      ThrownResolverErrorError,
    );
    if (r instanceof ThrownResolverErrorError) {
      if (r instanceof ThrownResolverErrorError && r.error.kind === ResolverErrorErrorKind.ModuleNotFound) {
        log.addResolveError(source, importRange, `Macro "${asUtf8(importRecordPath)}" not found`, importRecordPath, ImportKind.Stmt, {
          kind: AstErrorErrorKind.ModuleNotFound,
        });
        throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroNotFound });
      }
      if (!(r instanceof ThrownResolverErrorError)) unreachable();
      const e: ResolverErrorError = r.error;
      log.addRangeErrorFmt(source, importRange, `Could not resolve the macro "${asUtf8(importRecordPath)}": ${resolverErrorErrorName(e)}`);
      throw new ThrownJsParserJscErrorError(errorFromResolverErrorError(e));
    }
    inputSpecifier = r.pathPair.primary.text;
  }
  const data = caller.data;
  if (data.kind !== DataKind.ECall) {
    if (data.kind === DataKind.ETemplate) {
      log.addErrorFmt<Pinned<Source> | null>(source, caller.loc, "template literal macro invocations are not supported");
      throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
    }
    unreachable();
  }
  const call = data.value;
  const args = vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<Pinned<Call>>(call)!.args);
  flush();
  makeOnce(THREAD, 0, () => {
    return failureOf(() => startThread(transpiler!.env!.cloneLoaded()), ThrownJsParserJscErrorError);
  });
  catchUp();
  const thread = THREAD[0]!;
  try {
    if (thread instanceof ThrownJsParserJscErrorError) throw thread;
  } catch (e) {
    if (!(e instanceof ThrownJsParserJscErrorError)) throw e;
    throw new ThrownJsParserJscErrorError(e.error);
  }
  let nodes: Pinned<Vec<Node>> | ThrownMacroFailure;
  try {
    nodes = postAndWait(inputSpecifier, functionName, args, ctx.lastArgument);
  } catch (e) {
    if (!(e instanceof ThrownMacroFailure)) throw e;
    nodes = e;
  }
  if (!(nodes instanceof ThrownMacroFailure)) return exprFromNodes(nodes.all(), log, caller);
  if (nodes instanceof ThrownMacroFailure && nodes.error.kind === FailureKind.Error) {
    const err = nodes.error.value;
    throw new ThrownJsParserJscErrorError(err);
  }
  if (!(nodes instanceof ThrownMacroFailure && nodes.error.kind === FailureKind.Message)) unreachable();
  const text = nodes.error.value;
  log.addError<Pinned<Buf>>(source, caller.loc, Buf.ofText(text));
  throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
}

const THREAD: Lasting<(true | ThrownJsParserJscErrorError | null)[]> = only<true | ThrownJsParserJscErrorError | null>(null);

export function bunMacroContextCall(
  ctx: MacroContext,
  importRecordPath: Bytes,
  sourceDir: Bytes,
  log: Log,
  source: Pinned<Source>,
  importRange: Range,
  caller: Expr,
  functionName: Bytes,
): Expr {
  "use alone";
  const callerLoc = caller.loc;
  try {
    return callMacro(ctx, importRecordPath, sourceDir, log, source, importRange, caller, functionName);
  } catch (e) {
    if (!(e instanceof ThrownJsParserJscErrorError)) throw e;
    const e2 = e.error;
    // visit_expr only prints a fallback "This macro threw an exception" when
    // nothing was added to the log; record the specific cause here so
    // errors like ToJSError's "Cannot convert argument type to JS"
    // reach the user (03830.test.ts snapshot asserts on this).
    if (jsParserJscErrorErrorName(e2) !== "MacroFailed") {
      log.addErrorFmt<Pinned<Source> | null>(source, callerLoc, `The macro failed: ${jsParserJscErrorErrorName(e2)}`);
    }
    throw new ThrownJsParserErrorError({ kind: JsParserErrorErrorKind.MacroFailed });
  }
}

/** A part of the value that a macro returned. The first is the value itself, and a `usize` is the index of another. */
export const enum NodeKind {
  /** The call stays in the code. */
  Caller,
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  Array,
  Object,
  Blob,
}
export type Node =
  | { readonly kind: NodeKind.Caller }
  | { readonly kind: NodeKind.Undefined }
  | { readonly kind: NodeKind.Null }
  | { readonly kind: NodeKind.Boolean; readonly value: boolean }
  | { readonly kind: NodeKind.Number; readonly value: number }
  | { readonly kind: NodeKind.String; readonly value: Pinned<Vec<u16>> }
  | { readonly kind: NodeKind.Array; readonly value: Pinned<Vec<usize>> }
  | { readonly kind: NodeKind.Object; readonly value: Pinned<Vec<[Pinned<Buf>, usize]>> }
  | { readonly kind: NodeKind.Blob; readonly bytes: Pinned<Buf>; readonly contentType: Pinned<Buf> };

export const enum FailureKind {
  Error,
  Message,
}
export type Failure =
  | { readonly kind: FailureKind.Error; readonly value: JsParserJscErrorError }
  | { readonly kind: FailureKind.Message; readonly value: string };

/** Why `Invocation.advance` has no value. */
export const enum InterruptionKind {
  Pending,
  Threw,
  Failed,
}
export type Interruption =
  | { readonly kind: InterruptionKind.Pending; readonly value: JSValue }
  | { readonly kind: InterruptionKind.Threw; readonly value: JsError }
  | { readonly kind: InterruptionKind.Failed; readonly value: Failure };

function interruptionFromJsError(err: JsError): Interruption {
  return { kind: InterruptionKind.Threw, value: err };
}

export function interruptionFromJsParserJscErrorError(err: JsParserJscErrorError): Interruption {
  "use inline";
  return { kind: InterruptionKind.Failed, value: { kind: FailureKind.Error, value: err } };
}

function interruptionFromString(message: string): Interruption {
  "use inline";
  return { kind: InterruptionKind.Failed, value: { kind: FailureKind.Message, value: message } };
}

export class Invocation {
  constructor(
    readonly path: Bytes,
    readonly functionName: Bytes,
    readonly args: Lasting<Expr[]>,
    readonly lastArgument: Bytes | null,
    readonly answer: Pinned<Vec<Pinned<Vec<Node>> | ThrownMacroFailure>> | null,
    /** `null` until the macro has been called. */
    public conversion: Pinned<Conversion> | null,
    /** The promise of the last `Interruption.Pending`. */
    public awaited: Pinned<Strong> | null,
  ) {}

  static get TAG(): 33 {
    return 33;
  }

  context(): ContextId {
    return CONTEXT_ID_NONE;
  }

  static run(self: Invocation, vm: VirtualMachine): void {
    const nodes = caught((): Pinned<Vec<Node>> => self.advance(vm), ThrownInterruption);
    let answer: Pinned<Vec<Node>> | ThrownMacroFailure;
    if (!(nodes instanceof ThrownInterruption)) {
      answer = nodes;
    } else if (nodes instanceof ThrownInterruption && nodes.error.kind === InterruptionKind.Failed) {
      const failure = nodes.error.value;
      answer = new ThrownMacroFailure(failure);
    } else if (nodes instanceof ThrownInterruption && nodes.error.kind === InterruptionKind.Threw) {
      const err = nodes.error.value;
      failureOf(() => reportErrorOrTerminate(err), ThrownStopped);
      answer = new ThrownMacroFailure({ kind: FailureKind.Error, value: { kind: JsParserJscErrorErrorKind.MacroFailed } });
    } else {
      if (!(nodes instanceof ThrownInterruption && nodes.error.kind === InterruptionKind.Pending)) unreachable();
      const promise = nodes.error.value;
      self.awaited = Strong.create(promise);
      promise.withThen(intoRaw(self), Bun__Macro__onSettled, Bun__Macro__onSettled);
      return;
    }
    // The caller may exit as soon as it has the answer.
    vm.drainMicrotasks();
    flush();
    let result2: true | ThrownSendErrorResultVecMacroNodeMacroFailure;
    try {
      self.answer!.insert(0, answer);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownSendErrorResultVecMacroNodeMacroFailure)) throw e;
      result2 = e;
    }
  }

  advance(vm: VirtualMachine): Vec<Node> {
    const awaited = this.awaited;
    const settled = awaited !== null ? awaited.get() : null;
    const conversion = this.conversion;
    if (conversion !== null) return conversion.run(vm, settled!);
    const function_ = InvocationLoad(this, vm, settled);
    if (function_ === null) return vecOf<Node>([{ kind: NodeKind.Caller }]);
    if (IS_MAC) {
      const p = this.functionName;
      printTintedTo(Destination.Stdout, c => `${c.r}${c.d}[macro]${c.r} call ${c.d}${c.b}${asUtf8(p)}${c.r}\n`);
    }
    const args = pinned(roomy<Pinned<Strong>>(this.args.length + 1));
    for (const arg of this.args) {
      let value: JSValue;
      try {
        value = exprExprJscToJs(arg);
      } catch (e) {
        if (!(e instanceof ThrownToJSError)) throw e;
        const err = e.error;
        throw new ThrownInterruption(
          err === ToJSError.JSError
            ? { kind: InterruptionKind.Threw, value: JsError.Thrown }
            : interruptionFromJsParserJscErrorError(errorFromToJSError(err)),
        );
      }
      args.push(Strong.create(value));
    }
    const bytes = this.lastArgument;
    if (bytes !== null) {
      const value = viaJsError(() => removableBodyDefinition_258ResultJSValueJsErrorFn(() => JSValue.deserialize(bytes)));
      args.push(Strong.create(value));
    }
    const strongs = args.all();
    const argsValues = pinned(new Vec<JSValue>());
    argsValues.reserve(strongs.length);
    for (const strong of strongs) argsValues.push(strong.get());
    const value = viaJsError(() => function_.withCall(JSVALUE_ZERO, argsValues.all()));
    if (this.conversion === null) this.conversion = Conversion.default();
    return this.conversion.run(vm, value);
  }
}

export function onSettled(given: JSValue, invocation: Invocation | null): void {
  const invocation2 = take(invocation);
  bunVm().enqueueTask(taskFromBoxed(invocation2));
}

/** `JSValue` to `Node`s. It stops at a pending promise and goes on from there. */
export class Conversion implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    /** Keyed by cell address. `roots` keeps every key alive so the GC can't reuse an address. */
    readonly visited: Inline<Pinned<HashMap<JSValue, usize, AutoHashContext, typeof OfAutoHashContext8>>>,
    readonly roots: Inline<Pinned<Vec<Pinned<Strong>>>>,
    /** The cells that the next node stands for. */
    readonly nextCells: Inline<Pinned<Vec<Pinned<Strong>>>>,
    readonly open: Inline<Pinned<Vec<Container>>>,
  ) {}

  static default(): Pinned<Conversion> {
    "use inline";
    return new Conversion(
      /* nodes */ new Vec<Node>(),
      /* visited */ HashMap.default2(OfAutoHashContext8),
      /* roots */ new Vec<Pinned<Strong>>(),
      /* nextCells */ new Vec<Pinned<Strong>>(),
      /* open */ new Vec<Container>(),
    );
  }

  run(this: Pinned<Conversion>, vm: VirtualMachine, value: JSValue): Vec<Node> {
    for (;;) {
      const inner = this.visit(vm, value);
      if (inner !== null) {
        value = inner;
        continue;
      }
      for (;;) {
        const last = this.open.length - 1;
        const x = this.open.length > 0 ? this.open.room[last] : null;
        if (x === null) return this.nodes.taken().moved();
        let next: JSValue | null;
        if (x !== null && x.kind === ContainerKind.Array) {
          const items = x.items;
          next = viaJsError(() => items.next());
        } else {
          if (!(x !== null && x.kind === ContainerKind.Object)) unreachable();
          const { properties, key } = x;
          const via$interruptionFromJsError$ThrownJsError2: [CoreString, JSValue] | null = viaJsError(() => properties.next());
          if (via$interruptionFromJsError$ThrownJsError2 !== null) {
            const name = via$interruptionFromJsError$ThrownJsError2[0];
            const value = via$interruptionFromJsError$ThrownJsError2[1];
            key.become(name.toOwnedSlice());
            next = value;
          } else {
            next = null;
          }
        }
        if (next !== null) {
          value = next;
          break;
        }
        if (this.open.length > 0) this.open.pop();
      }
    }
  }

  /** Returns the value to visit in place of `value`, if it wraps one. */
  visit(this: Pinned<Conversion>, vm: VirtualMachine, value: JSValue): JSValue | null {
    if (this.open.length + this.nextCells.length > CONVERSION_MAX_DEPTH)
      throw new ThrownInterruption(interruptionFromString("The value returned by this macro is nested too deeply"));
    const node = this.visited.get_2(value);
    if (node !== null) {
      this.attach(node);
      return null;
    }
    const tag2 = tagPayloadTag(viaJsError(() => tagGet(value)).tag);
    let node2: Node;
    switch (tag2) {
      case Tag.Error:
        virtualMachineUncaughtException(vm, value, false);
        throw new ThrownInterruption(interruptionFromJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed }));
      case Tag.Undefined:
        node2 = { kind: NodeKind.Undefined };
        break;
      case Tag.Null:
        node2 = { kind: NodeKind.Null };
        break;
      case Tag.Boolean:
        node2 = { kind: NodeKind.Boolean, value: jsValueToBoolean(value) };
        break;
      case Tag.Integer:
      case Tag.Double:
        node2 = { kind: NodeKind.Number, value: jsValueAsNumber(value) };
        break;
      case Tag.String: {
        const string_ = viaJsError(() => jsValueToBunString(value));
        // JS-sourced WTF strings are never UTF-8-tagged.
        let x: Pinned<Vec<u16>>;
        if (string_.isUtf16()) {
          x = vecOf(string_.utf16().slice());
        } else {
          const all = string_.latin1();
          const vec = pinned(new Vec<u16>());
          vec.reserve(all.length);
          for (const item of all) vec.push(item);
          x = vec;
        }
        node2 = { kind: NodeKind.String, value: x };
        break;
      }
      case Tag.Private:
        if (value.jsType() === JSTYPE_DOMWrapper) {
          const hooks = runtimeHooks()!;
          const via$interruptionFromJsError$ThrownJsError2: JSValue | null = viaJsError(() => hooks.bodyMixinGetBlob(value));
          if (via$interruptionFromJsError$ThrownJsError2 !== null) {
            const bodyBlob = via$interruptionFromJsError$ThrownJsError2;
            return bodyBlob;
          }
          const blob = jsValueAsClassRef<Blob, typeof Blob>(value, Blob);
          if (blob !== null) {
            node2 = {
              kind: NodeKind.Blob,
              bytes: pinned(Buf.of(blob.native.sharedView())),
              contentType: pinned(Buf.of(blob.native.contentTypeSlice())),
            };
          } else {
            if (value.isResolveMessage() || value.is()) {
              virtualMachineUncaughtException(vm, value, false);
              throw new ThrownInterruption(interruptionFromJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed }));
            }
            node2 = { kind: NodeKind.String, value: new Vec<u16>() };
          }
          break;
        }
        node2 = { kind: NodeKind.String, value: new Vec<u16>() };
        break;
      case Tag.Array: {
        const items = viaJsError(() => JSArrayIterator.init(value));
        this.nextCells.push(Strong.create(value));
        const node = this.add({ kind: NodeKind.Array, value: new Vec<usize>() });
        this.open.push({ kind: ContainerKind.Array, node, items });
        return null;
      }
      case Tag.Object: {
        const object = value.getObject()!;
        const object2 = detachLifetimeRef(object);
        const options = JSPropertyIteratorOptions.new(false, true);
        const properties: Pinned<JSPropertyIterator> = viaJsError(() => JSPropertyIterator.init(object2, options));
        this.nextCells.push(Strong.create(value));
        const node = this.add({ kind: NodeKind.Object, value: new Vec<[Pinned<Buf>, usize]>() });
        this.open.push({ kind: ContainerKind.Object, node, properties, key: new Buf() });
        return null;
      }
      case Tag.Promise: {
        const promise = jsValueAsAnyPromise(value)!;
        if (anyPromiseStatus(promise) === Status.Pending) throw new ThrownInterruption({ kind: InterruptionKind.Pending, value });
        const jsValue = anyPromiseResult(promise);
        if (
          anyPromiseStatus(promise) === Status.Rejected ||
          jsValueIsError(jsValue) ||
          jsValueIsAggregateError(jsValue) ||
          jsValueIsException(jsValue)
        ) {
          anyPromiseSetHandled(promise);
          virtualMachineUnhandledRejection(vm, jsValue, value);
          throw new ThrownInterruption(interruptionFromJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed }));
        }
        this.nextCells.push(Strong.create(value));
        return jsValue;
      }
      case Tag.ToJSON:
      case Tag.JSON:
        throw new ThrownInterruption(
          interruptionFromString(
            `A macro cannot return a ${formatted(f => jsTypeFmt(value.jsType(), f))}: return a simpler value, such as a string, number, array or plain object`,
          ),
        );
      default:
        throw new ThrownInterruption(
          interruptionFromString(
            `A macro cannot return a ${asUtf8(value.getClassInfoName() ?? letters("unknown"))} (${formatted(f => jsTypeFmt(value.jsType(), f))}): return a simpler value, such as a string, number, array or plain object`,
          ),
        );
    }
    this.add(node2);
    return null;
  }

  add(this: Pinned<Conversion>, node: Node): usize {
    "use inline";
    this.nodes.push(node);
    this.attach(this.nodes.length - 1);
    return this.nodes.length - 1;
  }

  attach(this: Pinned<Conversion>, node: usize): void {
    for (const cell of this.nextCells.drainFrom(0)) {
      this.visited.insert_4(cell.get(), node);
      this.roots.push(cell);
    }
    const last = this.open.length - 1;
    const x = this.open.length > 0 ? this.open.room[last] : null;
    if (x === null) return;
    let parent: usize;
    let key: Pinned<Buf>;
    if (x !== null && x.kind === ContainerKind.Array) {
      parent = getNodeOfContainer(this.open.room[last]);
      key = new Buf();
    } else {
      if (!(x !== null && x.kind === ContainerKind.Object)) unreachable();
      const key2 = x.key;
      const nodeOfMacroContainer = getNodeOfContainer(this.open.room[last]);
      const x2 = pinned(key2.taken());
      parent = nodeOfMacroContainer;
      key = x2;
    }
    const node2 = this.nodes.room[parent];
    if (node2.kind === NodeKind.Array) {
      node2.value.push(node);
      return;
    }
    if (node2.kind === NodeKind.Object) {
      node2.value.push([key, node]);
      return;
    }
    unreachable();
  }
}

const enum ContainerKind {
  Array,
  Object,
}
type Container =
  | { readonly kind: ContainerKind.Array; readonly node: usize; readonly items: Pinned<JSArrayIterator> }
  | {
      readonly kind: ContainerKind.Object;
      readonly node: usize;
      readonly properties: Pinned<JSPropertyIterator>;
      readonly key: Pinned<Buf>;
    };

const CONVERSION_MAX_DEPTH: usize = 1 << 13;

/** Containers are filled once every node has its `Expr`, because they can form cycles. */
export function exprFromNodes(nodes: Lasting<Node[]>, log: Log, caller: Expr): Expr {
  const loc = caller.loc;
  const exprs = pinned(roomy<Expr>(nodes.length));
  for (const node of nodes) {
    let expr: Expr;
    switch (node.kind) {
      case NodeKind.Caller:
        expr = caller;
        break;
      case NodeKind.Undefined:
        expr = Expr.init(new Undefined(), loc, ownIntoDataStore);
        break;
      case NodeKind.Null:
        expr = Expr.init(new Null(), loc, ownIntoDataStore);
        break;
      case NodeKind.Boolean:
        expr = Expr.init<boolean>(node.value, loc, booleanIntoDataStore);
        break;
      case NodeKind.Number:
        expr = Expr.init<ENumber>(newNumber(node.value), loc, numberIntoDataStore);
        break;
      case NodeKind.String: {
        const text = node.value;
        // As UTF-16, the printer escapes it correctly.
        expr = Expr.init(pinned(initUtf16(allocSliceCopy(text.all()))), loc, ownIntoDataStore);
        break;
      }
      case NodeKind.Array:
        expr = Expr.init(
          new EArray(
            /* items */ astAllocVec<Expr>(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ true,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      case NodeKind.Object:
        expr = Expr.init(
          new EObject(
            /* properties */ astAllocVec<Pinned<Property>>(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ true,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
        break;
      case NodeKind.Blob: {
        const { bytes, contentType } = node;
        try {
          expr = exprFromBlob(bytes.bytes(), contentType.bytes(), log, loc);
        } catch (e) {
          if (!(e instanceof ThrownJsParserJscErrorError)) throw e;
          throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
        }
        break;
      }
    }
    exprs.push(expr);
  }
  const all = exprs.all();
  const count = Math.min(nodes.length, all.length);
  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    const expr = all[i];
    const data = expr.data;
    if (node.kind === NodeKind.Array && data.kind === DataKind.EArray) {
      const items = node.value;
      const array = data.value;
      const next = pinned(vecInitCapacity<Expr>(items.length));
      storeRefAsPtr<EArray>(array)!.items.become(next);
      for (const item of items.all()) vecAppend(storeRefAsPtr<EArray>(array)!.items, exprs.room[item]);
    } else if (node.kind === NodeKind.Object && data.kind === DataKind.EObject) {
      const properties = node.value;
      const object = data.value;
      const next = pinned(vecInitCapacity<Pinned<Property>>(properties.length));
      storeRefAsPtr<EObject>(object)!.properties.become(next);
      const bufs = properties.all();
      for (const [key, value] of bufs) {
        const key2 = Expr.init(pinned(EString.init(allocSliceCopy2(key.bytes()))), loc, ownIntoDataStore);
        const properties = storeRefAsPtr<EObject>(object)!.properties;
        const flags = ownKeyPropertyFlags(key2);
        const expr = exprs.room[value];
        vecAppend2(
          properties,
          pinned(
            new Property(
              /* initializer */ null,
              PropertyKind.Normal,
              flags,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key2,
              /* value */ expr,
              { kind: MetadataKind.MNone },
            ),
          ),
        );
      }
    }
  }
  return exprs.room[0];
}

/**
 * Lives here, not on `Expr`, because it parses JSON via `bun_parsers`
 * — `bun_ast` is a
 * leaf below both.
 */
function exprFromBlob(bytes: Bytes, contentType: Bytes, log: Log, loc: Loc): Expr {
  // MIME essence: `type/subtype` with the parameters cut off.
  const semicolon = indexOfCharUsize(contentType, ch(";"));
  const essence = trimAscii(semicolon !== null ? contentType.subarray(0, semicolon) : contentType);
  // `+json` is the RFC 6839 structured syntax suffix: `application/ld+json`.
  const isJson = endsWithText(essence, "/json") || endsWithText(essence, "+json");
  if (isJson) {
    const result = parseForMacro(bytes, log);
    if (result instanceof ThrownParsersErrorError) throw new ThrownJsParserJscErrorError({ kind: JsParserJscErrorErrorKind.MacroFailed });
    let outExpr = result;
    outExpr = outExpr.withLoc(loc);
    const data = outExpr.data;
    if (data.kind === DataKind.EObject) storeRefAsPtr<EObject>(getValueOfData(outExpr.data))!.wasOriginallyMacro = true;
    else if (data.kind === DataKind.EArray) storeRefAsPtr<EArray>(getValueOfData_2(outExpr.data))!.wasOriginallyMacro = true;
    return outExpr;
  }
  const isTextLike =
    startsWithText(essence, "text/") ||
    isText(essence, "application/javascript") ||
    isText(essence, "application/x-javascript") ||
    isText(essence, "application/ecmascript") ||
    isText(essence, "application/xml");
  if (isTextLike) {
    const output = MutableString.initEmpty();
    viaError(() => quoteForJson(bytes, output, true));
    const owned = output.toOwnedSlice();
    // strip the surrounding quotes; copy into the bump arena so the
    // `E.String` data outlives `owned`.
    const unquoted = owned.length >= 2 ? owned.subarray(1, owned.length - 1) : owned;
    const data = allocSliceCopy2(unquoted);
    return Expr.init(
      pinned(
        new EString(
          data,
          /* next */ null,
          /* end */ null,
          /* ropeLen */ 0,
          /* preferTemplate */ false,
          /* isUtf16 */ false,
          /* tomlDatetime */ null,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
  }
  // Fallback: base64 data URL.
  const encodedLen = encodeLen(bytes);
  const total = 5 + contentType.length + 8 + encodedLen;
  const buf = allocSliceFillCopy_U8(total, 0);
  let i: usize = 0;
  storeLatin1(buf, i, "data:");
  i += 5;
  buf.set(contentType, i);
  i += contentType.length;
  storeLatin1(buf, i, ";base64,");
  i += 8;
  const n = encode(buf.subarray(i), bytes);
  const data = buf.subarray(0, i + n);
  return Expr.init(
    pinned(
      new EString(
        data,
        /* next */ null,
        /* end */ null,
        /* ropeLen */ 0,
        /* preferTemplate */ false,
        /* isUtf16 */ false,
        /* tomlDatetime */ null,
      ),
    ),
    loc,
    ownIntoDataStore,
  );
}

export class ThrownInterruption {
  constructor(readonly error: Interruption) {}
}

export class ThrownMacroFailure {
  constructor(readonly error: Failure) {}
}

function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownInterruption(interruptionFromJsError(e.error));
  }
}
