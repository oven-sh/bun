"use on demand";
import type { Any } from "../../../bun/rust/script.ts";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../rust/bytes.ts";
import { Ref, caught, holdsFor } from "../../rust/core.ts";
import { u8OfFloat, usizeOfFloat } from "../../rust/formatting.ts";
import {
  arrayOver,
  bytesIn,
  callInternal,
  functionOf,
  isHostStarted,
  isTrue,
  itemsOf,
  listOf,
  numberOf,
  startHost,
  stringified,
} from "../../rust/script.ts";
import { goByVariables, willTranspile } from "../../rust/testing.ts";
import { textOfUtf8 } from "../../rust/texts.ts";
import { textOfUnits, wideUnits } from "../../rust/units.ts";
import { Vec, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import {
  INHERITED,
  IS_LOADED,
  IS_WORKER,
  OF_MACROS,
  RUNS_MACROS,
  jsValueAsAnyPromise,
  virtualMachineGet,
  virtualMachineUnhandledRejection,
} from "../ahead.ts";
import type { EArray } from "../ast/e.ts";
import { EXPR_EMPTY, type Expr, dataEArray } from "../ast/expr.ts";
import { Log } from "../ast/index.ts";
import { ThrownToJSError, storeRefAsPtr } from "../ast/nodes.ts";
import { macroEntryPointGenerateId } from "../bundler/entry-points.ts";
import { autoContextEql_I32, autoContextHash_I32 } from "../collections/array-hash-map.ts";
import { i32Eq, i32Hash } from "../common/answers.ts";
import { ThrownSendErrorResultVecMacroNodeMacroFailure } from "../common/records.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { ErrorKind, ThrownJsParserJscErrorError, errorFromToJSError, errorName } from "../js-parser-jsc/error.ts";
import { exprExprJscToJs } from "../js-parser-jsc/expr-jsc.ts";
import {
  Conversion,
  FailureKind,
  InterruptionKind,
  Invocation,
  type Node,
  NodeKind,
  ThrownInterruption,
  ThrownMacroFailure,
  exprFromNodes,
  interruptionFromJsParserJscErrorError,
} from "../js-parser-jsc/macro.ts";
import { anyPromiseResult, anyPromiseStatus } from "../jsc/any-promise.ts";
import { Status } from "../jsc/jspromise.ts";
import { Strong } from "../jsc/strong.ts";
import type { VirtualMachine } from "../jsc/virtual-machine.ts";
import { CowKind } from "./alloc/borrow.ts";
import { fromUtf8Lossy } from "./alloc/string.ts";
import { type JSValue, jsValueAny, jsValueOf } from "./jsc/js-value.ts";
import { vmHandlePost } from "./jsc/vm-handle.ts";
import { ThrownRecvError } from "./records.ts";
import { variablesOf } from "./runtime/cli/run-command.ts";
import { Receiver, ThrownTryRecvError, TryRecvError, channel } from "./std/sync/mpsc.ts";
import { LocalKey, LocalKey2 } from "./std/thread/local.ts";
import { detachLifetime } from "../ptr/index.ts";
import { tryGet } from "../options-types/context.ts";

const AWAITED_AT_FIRST: u32 = 0;

let AWAITED_HERE: PerThread<Pinned<LocalKey<u32>> | null> = null;
export function AWAITED(): Pinned<LocalKey<u32>> {
  return (AWAITED_HERE ??= pinned(new LocalKey<u32>(AWAITED_AT_FIRST)));
}

const IS_THIS_AT_FIRST: boolean = false;

let IS_THIS_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function IS_THIS(): Pinned<LocalKey<boolean>> {
  return (IS_THIS_HERE ??= pinned(new LocalKey<boolean>(IS_THIS_AT_FIRST)));
}

const IS_WANTED_AT_FIRST: boolean = false;

let IS_WANTED_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function IS_WANTED(): Pinned<LocalKey<boolean>> {
  return (IS_WANTED_HERE ??= pinned(new LocalKey<boolean>(IS_WANTED_AT_FIRST)));
}

let THREAD_ASKED_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<[Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>, Any]>>>> | null> = null;
function ASKED(): Pinned<LocalKey2<Pinned<Vec<[Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>, Any]>>>> {
  return (THREAD_ASKED_HERE ??= pinned(new LocalKey2<Pinned<Vec<[Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>, Any]>>>(atFirst())));
}

/** Where there is no program, they run where the bundler does. */
export function startThread(env: Pinned<Loader>): void {
  const localkey = OF_MACROS();
  localkey.value = env;
  const hasProgram = isHostStarted();
  IS_WANTED().value = hasProgram && holdsFor(IS_THIS(), localkey => !localkey.value);
  const localkey2 = IS_LOADED();
  localkey2.value = true;
  if (hasProgram) return void virtualMachineGet();
  const runsMacros = RUNS_MACROS().value;
  RUNS_MACROS().value = true;
  willTranspile();
  const options = INHERITED().value;
  options.become(tryGet()!.args.clone());
  options.external.become(new Vec<Bytes>());
  options.packages = null;
  goByVariables(pinned(variablesOf(virtualMachineGet())).all());
  RUNS_MACROS().value = runsMacros;
  startHost();
}

function sent(node: Node): Any {
  let kind: u8;
  let more: Pinned<Vec<Any>>;
  switch (node.kind) {
    case NodeKind.Caller:
      kind = 0;
      more = new Vec<Any>();
      break;
    case NodeKind.Undefined:
      kind = 1;
      more = new Vec<Any>();
      break;
    case NodeKind.Null:
      kind = 2;
      more = new Vec<Any>();
      break;
    case NodeKind.Boolean: {
      const it = node.value;
      kind = 3;
      more = vecOf([it]);
      break;
    }
    case NodeKind.Number: {
      const it = node.value;
      kind = 4;
      more = vecOf([it]);
      break;
    }
    case NodeKind.String: {
      const it = node.value;
      kind = 5;
      more = vecOf([textOfUnits(it.all())]);
      break;
    }
    case NodeKind.Array: {
      const list = mappedList<usize, Any>(node.value.all(), item => item as number as Any);
      kind = 6;
      more = list;
      break;
    }
    case NodeKind.Object: {
      const bufs = node.value.all();
      const vec = pinned(new Vec<Any>());
      vec.reserve(bufs.length);
      for (const [key, it] of bufs) vec.push(listOf([arrayOver(key.bytes()), it as number as Any]));
      kind = 7;
      more = vec;
      break;
    }
    case NodeKind.Blob: {
      const { bytes, contentType } = node;
      kind = 8;
      more = vecOf([arrayOver(bytes.bytes()), arrayOver(contentType.bytes())]);
      break;
    }
  }
  return listOf([kind, listOf(more.all())]);
}

function received(it: Any): Node {
  const kind = u8OfFloat(numberOf(itemsOf(it)[0]));
  const more = itemsOf(itemsOf(it)[1]);
  const bytes = (it: Any): Pinned<Buf> => Buf.of(bytesIn(it) ?? NOTHING);
  switch (kind) {
    case 0:
      return { kind: NodeKind.Caller };
    case 1:
      return { kind: NodeKind.Undefined };
    case 2:
      return { kind: NodeKind.Null };
    case 3:
      return { kind: NodeKind.Boolean, value: isTrue(more[0]) };
    case 4:
      return { kind: NodeKind.Number, value: numberOf(more[0]) };
    case 5:
      return { kind: NodeKind.String, value: wideUnits(stringified(more[0])) };
    case 6: {
      const all = pinned(new Vec<usize>());
      all.reserve(more.length);
      for (const item of more) all.push(usizeOfFloat(numberOf(item)));
      return { kind: NodeKind.Array, value: all };
    }
    case 7: {
      const all = pinned(new Vec<[Pinned<Buf>, usize]>());
      all.reserve(more.length);
      for (const item of more) all.push([bytes(itemsOf(item)[0]), usizeOfFloat(numberOf(itemsOf(item)[1]))]);
      return { kind: NodeKind.Object, value: all };
    }
    default:
      return { kind: NodeKind.Blob, bytes: bytes(more[0]), contentType: bytes(more[1]) };
  }
}

function atFirst(): Vec<[Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>, Any]> {
  return new Vec<[Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>, Any]>();
}

function ask(path: Bytes, name: Bytes, args: Lasting<Expr[]>, last: Bytes | null): Vec<Node> {
  const given = pinned(new Vec<Any>());
  for (const arg of args) {
    let result: JSValue;
    try {
      virtualMachineGet();
      result = exprExprJscToJs(arg);
    } catch (e) {
      if (!(e instanceof ThrownToJSError)) throw e;
      throw new ThrownMacroFailure({ kind: FailureKind.Error, value: errorFromToJSError(e.error) });
    }
    given.push(jsValueAny(result));
  }
  const nodes = channel<Pinned<Vec<Node>> | ThrownMacroFailure>();
  const [sender, receiver] = nodes;
  const answered = new Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>(receiver.first, true);
  const tell = functionOf(told => {
    let result: true | ThrownSendErrorResultVecMacroNodeMacroFailure;
    try {
      const message = bytesIn(told[0]);
      let nodes: Pinned<Vec<Node>> | ThrownMacroFailure;
      if (message !== null && message.length === 0) {
        nodes = new ThrownMacroFailure({ kind: FailureKind.Error, value: { kind: ErrorKind.MacroFailed } });
      } else if (message !== null) {
        const cow = fromUtf8Lossy(message);
        const x = cow.kind === CowKind.Borrowed ? cow.value : cow.value;
        nodes = new ThrownMacroFailure({ kind: FailureKind.Message, value: x });
      } else {
        const all = itemsOf(told[0]);
        const vec = pinned(new Vec<Node>());
        vec.reserve(all.length);
        for (const item of all) vec.push(received(item));
        nodes = vec;
      }
      sender!.insert(0, nodes);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSendErrorResultVecMacroNodeMacroFailure)) throw e;
      result = e;
    }
    return undefined;
  });
  callInternal("callMacro", [arrayOver(path), arrayOver(name), listOf(given.all()), last !== null ? arrayOver(last) : undefined, tell]);
  const thrownMacroFailure: Pinned<Vec<Node>> | ThrownMacroFailure = new ThrownMacroFailure({
    kind: FailureKind.Error,
    value: { kind: ErrorKind.MacroFailed },
  });
  let nodes2: Pinned<Vec<Node>> | ThrownMacroFailure;
  try {
    nodes2 = answered.recv();
  } catch (e) {
    if (!(e instanceof ThrownRecvError)) throw e;
    nodes2 = thrownMacroFailure;
  }
  if (nodes2 instanceof ThrownMacroFailure) throw nodes2;
  return nodes2.moved();
}

export function serve(given: Lasting<Any[]>): Any {
  RUNS_MACROS().value = true;
  willTranspile();
  const vm = virtualMachineGet();
  const localkey = IS_THIS();
  localkey.value = true;
  const localkey2 = IS_WORKER();
  localkey2.value = false;
  const localkey3 = IS_LOADED();
  localkey3.value = true;
  let nodes: Pinned<Vec<Node>>;
  try {
    nodes = Conversion.default().run(vm, jsValueOf(given[2]));
  } catch (e) {
    if (!(e instanceof ThrownInterruption)) throw e;
    nodes = new Vec<Node>();
  }
  let all: Expr | ThrownJsParserJscErrorError;
  try {
    const room = Log.init();
    all = exprFromNodes(nodes.all(), room, EXPR_EMPTY);
  } catch (e) {
    if (!(e instanceof ThrownJsParserJscErrorError)) throw e;
    all = e;
  }
  let expr: Expr | null;
  try {
    if (all instanceof ThrownJsParserJscErrorError) throw all;
    expr = all;
  } catch (e) {
    if (!(e instanceof ThrownJsParserJscErrorError)) throw e;
    expr = null;
  }
  const x = expr !== null ? dataEArray(expr.data) : null;
  const exprs: Lasting<Expr[]> = x !== null ? vecOf(storeRefAsPtr<EArray>(x)!.items.all().slice()).all() : [];
  const [sender, receiver] = channel<Pinned<Vec<Node>> | ThrownMacroFailure>();
  const answered = new Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>(receiver.first, true);
  const path: Bytes = bytesIn(given[0]) ?? NOTHING;
  const functionName: Bytes = bytesIn(given[1]) ?? NOTHING;
  const localkey5 = ASKED();
  localkey5.value.push([answered, given[4]]);
  const lastArgument = bytesIn(given[3]);
  vmHandlePost(new Invocation(path, functionName, exprs, lastArgument, /* answer */ sender, /* conversion */ null, /* awaited */ null));
  return undefined;
}

export function tellAnswers(): void {
  const localkey = ASKED();
  localkey.value.retain(([answered, tell]) => {
    let nodes2: Pinned<Vec<Node>> | ThrownMacroFailure | ThrownTryRecvError;
    try {
      const list = answered.first!;
      if (list.length === 0) throw new ThrownTryRecvError(TryRecvError.Empty);
      const nodes = list.pop();
      nodes2 = nodes;
    } catch (e) {
      if (!(e instanceof ThrownTryRecvError)) throw e;
      nodes2 = e;
    }
    let told: Any;
    if (!(nodes2 instanceof ThrownTryRecvError) && !(nodes2 instanceof ThrownMacroFailure)) {
      told = listOf(mappedList<Node, Any>(nodes2.all(), item => sent(item)).all());
    } else if (
      !(nodes2 instanceof ThrownTryRecvError) &&
      nodes2 instanceof ThrownMacroFailure &&
      nodes2.error.kind === FailureKind.Message
    ) {
      const text = nodes2.error.value;
      told = arrayOver(bytesOf(text));
    } else if (
      !(nodes2 instanceof ThrownTryRecvError) &&
      nodes2 instanceof ThrownMacroFailure &&
      nodes2.error.kind === FailureKind.Error &&
      nodes2.error.value.kind === ErrorKind.MacroFailed
    ) {
      told = arrayOver(NOTHING);
    } else if (!(nodes2 instanceof ThrownTryRecvError) && nodes2 instanceof ThrownMacroFailure && nodes2.error.kind === FailureKind.Error) {
      const err = nodes2.error.value;
      told = arrayOver(bytesOf(`The macro failed: ${errorName(err)}`));
    } else {
      return true;
    }
    callInternal("answerForMacro", [tell, told]);
    return false;
  });
}

export function postAndWait(path: Bytes, functionName: Bytes, args: Lasting<Expr[]>, lastArgument: Bytes | null): Vec<Node> {
  const localkey = IS_WANTED();
  if (localkey.value) return ask(path, functionName, args, lastArgument);
  const [sender, receiver] = channel<Pinned<Vec<Node>> | ThrownMacroFailure>();
  const answered = new Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>(receiver.first, true);
  const path2 = detachLifetime(path);
  const functionName2 = detachLifetime(functionName);
  const args2 = detachLifetime(args);
  const lastArgument2 = lastArgument !== null ? detachLifetime<Bytes>(lastArgument) : null;
  vmHandlePost(new Invocation(path2, functionName2, args2, lastArgument2, /* answer */ sender, /* conversion */ null, /* awaited */ null));
  const awaited = AWAITED();
  const localkey2 = AWAITED();
  awaited.value = (localkey2.value + 1) >>> 0;
  const answer = caught(() => answered.recv(), ThrownRecvError);
  const awaited2 = AWAITED();
  const localkey3 = AWAITED();
  awaited2.value = (localkey3.value - 1) >>> 0;
  const thrownMacroFailure: Pinned<Vec<Node>> | ThrownMacroFailure = new ThrownMacroFailure({
    kind: FailureKind.Error,
    value: { kind: ErrorKind.MacroFailed },
  });
  let nodes2: Pinned<Vec<Node>> | ThrownMacroFailure;
  try {
    if (answer instanceof ThrownRecvError) throw answer;
    nodes2 = answer;
  } catch (e) {
    if (!(e instanceof ThrownRecvError)) throw e;
    nodes2 = thrownMacroFailure;
  }
  if (nodes2 instanceof ThrownMacroFailure) throw nodes2;
  return nodes2.moved();
}

export function InvocationLoad(it: Invocation, vm: VirtualMachine, settled: JSValue | null): JSValue | null {
  const room = zeros(64);
  const ref: Gc<Ref<u32>> = new Ref<u32>(0);
  const id = macroEntryPointGenerateId(it.path, it.functionName, room, ref);
  const strong = vm.macros.get(id, i32Hash, i32Eq);
  const registered = strong !== null ? strong.get() : null;
  if (settled === null) {
    const register = functionOf(all => {
      vm.macros.insert(id, Strong.create(jsValueOf(all[0])), autoContextHash_I32, autoContextEql_I32);
      return undefined;
    });
    const load = (): Any => callInternal("loadMacro", [textOfUtf8(it.path), textOfUtf8(it.functionName), register]);
    if (registered === null) throw new ThrownInterruption({ kind: InterruptionKind.Pending, value: jsValueOf(load()) });
    return registered;
  }
  const promise = jsValueAsAnyPromise(settled)!;
  if (anyPromiseStatus(promise) === Status.Rejected) {
    virtualMachineUnhandledRejection(vm, anyPromiseResult(promise), settled);
    throw new ThrownInterruption(interruptionFromJsParserJscErrorError({ kind: ErrorKind.MacroLoadError }));
  }
  return registered;
}
