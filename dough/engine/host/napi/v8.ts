"use dough";
// V8's API, from V8Isolate.cpp, V8HandleScope.cpp, v8_api_internal.cpp and node.cpp
import { callForeignWith } from "dough/foreign";
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { newError } from "../system.ts";
import { local, textOf } from "./env.ts";
import { at, low, peek, peek32, poke, Word } from "./memory.ts";
import { closeScope, currentLimit, cutBack, dispose, escape, extend, isolate, Isolate, lastingOf, localOf, openEscapable, openScope, untagged } from "./v8-handles.ts";
import { valueIn } from "./v8-handles.ts";
import { defineProfiler } from "./v8-profiler.ts";
import { fallible, misuse, plain, textIn, thrower } from "./v8-rows.ts";
import { defineTemplates, inFrame } from "./v8-templates.ts";
import { called, defineV8Values } from "./v8-values.ts";

const parameters = new Map<u64, u64>();

function takeParameter(cell: u64): u64 {
  const was = parameters.get(cell) ?? 0n;
  parameters.delete(cell);
  return was;
}

function defineHandles(): void {
  plain("_ZN2v811HandleScope10InitializeEPNS_7IsolateE _ZN2v811HandleScopeC1EPNS_7IsolateE _ZN2v811HandleScopeC2EPNS_7IsolateE", openScope);
  plain("_ZN2v811HandleScopeD1Ev _ZN2v811HandleScopeD2Ev _ZN2v820EscapableHandleScopeD1Ev _ZN2v820EscapableHandleScopeD2Ev", closeScope);
  plain(
    "_ZN2v820EscapableHandleScopeC1EPNS_7IsolateE _ZN2v820EscapableHandleScopeC2EPNS_7IsolateE " +
      "_ZN2v824EscapableHandleScopeBaseC1EPNS_7IsolateE _ZN2v824EscapableHandleScopeBaseC2EPNS_7IsolateE",
    openEscapable,
  );
  plain(
    "_ZN2v824EscapableHandleScopeBase10EscapeSlotEPm",
    (self, slot) => escape(self, slot) || misuse("EscapableHandleScope::Escape called multiple times"),
  );
  plain(
    "_ZN2v811HandleScope12CreateHandleEPNS_7IsolateEm _ZN2v811HandleScope12CreateHandleEPNS_8internal7IsolateEm",
    (it, word) => localOf(untagged(word)),
  );
  plain("_ZN2v811HandleScope16DeleteExtensionsEPNS_7IsolateE", () => (cutBack(currentLimit()), 0n));
  plain("_ZN2v811HandleScope6ExtendEPNS_7IsolateE", extend);
  plain("_ZN2v812api_internal12ToLocalEmptyEv", () => misuse("Attempt to unwrap an empty v8::MaybeLocal"));
  plain("_ZN2v812api_internal17FromJustIsNothingEv", () => misuse("Attempt to call FromJust on an empty v8::Maybe"));
  plain("_ZN2v812api_internal18GlobalizeReferenceEPNS_8internal7IsolateEm", (it, word) => lastingOf(untagged(word)));
  plain("_ZN2v812api_internal13DisposeGlobalEPm", cell => (cell === 0n || (takeParameter(cell), dispose(cell)), 0n));
  plain(
    "_ZN2v812api_internal8MakeWeakEPmPvPFvRKNS_16WeakCallbackInfoIvEEENS_16WeakCallbackTypeE",
    (cell, parameter) => (parameters.set(cell, parameter), 0n),
  );
  plain("_ZN2v812api_internal9ClearWeakEPm", takeParameter);
}

class Interruption extends E.Reaction {
  constructor(
    private readonly code: u64,
    private readonly data: u64,
  ) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    E.attempt(
      () => void inFrame(0, () => void callForeignWith(this.code, isolate, this.data, 0n, 0n)),
      thrown => E.host.report(thrown),
    );
  }
}

function raise(thrown: JS): u64 {
  thrower().schedule(thrown);
  return localOf(thrown);
}

function defineIsolate(): void {
  plain("_ZN2v87Context10GetIsolateEv", () => isolate);
  plain("_ZN2v87Isolate17GetCurrentContextEv _ZN2v87Isolate28GetEnteredOrMicrotaskContextEv _ZN2v87Context6GlobalEv", () => localOf(realm.global));
  plain("_ZN2v87Isolate36GetContinuationPreservedEmbedderDataEv", () => localOf(undefined));
  plain("_ZN2v87Isolate21LowMemoryNotificationEv", () => (E.collectAll(), 0n));
  plain("_ZN2v87Isolate14ThrowExceptionENS_5LocalINS_5ValueEEE", (self, thrown) => raise(valueIn(thrown)));
  plain("_ZN2v87Isolate10ThrowErrorENS_5LocalINS_6StringEEE", (self, message) => raise(newError(textIn(message))));
  plain("_ZN2v87Isolate16RequestInterruptEPFvPS0_PvES2_", (self, code, data) => (E.enqueue(new Interruption(code, data), undefined, false), 0n));
  plain("_ZN2v87Isolate15GetHeapProfilerEv", () => at(isolate, Isolate.HeapProfiler));
  plain("_ZN2v812HeapProfiler25StartSamplingHeapProfilerEmiNS0_13SamplingFlagsE", self => {
    const was = peek(self);
    poke(self, 0, 1n);
    return 1n - was;
  });
  plain("_ZN2v812HeapProfiler24StopSamplingHeapProfilerEv", self => (poke(self, 0, 0n), 0n));
  plain("_ZN2v820HeapObjectStatisticsC1Ev _ZN2v820HeapObjectStatisticsC2Ev", self => {
    for (const offset of [0, 8, 16, 24]) poke(self, offset, 0n);
    return 0n;
  });
  plain(
    "_ZN2v88internal35IsolateFromNeverReadOnlySpaceObjectEm",
    () => misuse("Unimplemented V8 function: v8::internal::IsolateFromNeverReadOnlySpaceObject"),
  );
  plain("_ZN4node19GetCurrentEventLoopEPN2v87IsolateE", () => local.box);
  plain("_ZN4node13EmitAsyncInitEPN2v87IsolateENS0_5LocalINS0_6ObjectEEENS3_INS0_6StringEEEd _ZN4node29AsyncHooksGetExecutionAsyncIdEN2v85LocalINS0_7ContextEEE", (a, b, c, d, registers) => {
    poke(registers, Word.Float, 0n);
    poke(registers, Word.OtherFloat, 0n);
    return 0n;
  });
  fallible("_ZN4node12MakeCallbackEPN2v87IsolateENS0_5LocalINS0_6ObjectEEENS3_INS0_8FunctionEEEiPNS3_INS0_5ValueEEENS_13async_contextE", (it, self, f, count, registers) =>
    called(f, self, count, peek(registers, Word.Fifth), "node::MakeCallback"),
  );
  for (const names of IDLE) plain(names, () => 0n);
}

const IDLE = [
  "_ZN2v811CpuProfiler19SetSamplingIntervalEi",
  "_ZN2v812HeapProfiler20GetAllocationProfileEv",
  "_ZN2v812api_internal19MoveGlobalReferenceEPPmS2_",
  "_ZN2v820ToExternalPointerTagEt",
  "_ZN2v87Isolate21AddGCEpilogueCallbackEPFvPS0_NS_6GCTypeENS_15GCCallbackFlagsEPvES4_S2_",
  "_ZN2v87Isolate21AddGCPrologueCallbackEPFvPS0_NS_6GCTypeENS_15GCCallbackFlagsEPvES4_S2_",
  "_ZN2v87Isolate24AddNearHeapLimitCallbackEPFmPvmmES1_",
  "_ZN2v87Isolate24RemoveGCEpilogueCallbackEPFvPS0_NS_6GCTypeENS_15GCCallbackFlagsEPvES4_",
  "_ZN2v87Isolate24RemoveGCPrologueCallbackEPFvPS0_NS_6GCTypeENS_15GCCallbackFlagsEPvES4_",
  "_ZN2v87Isolate27RemoveNearHeapLimitCallbackEPFmPvmmEm",
  "_ZN2v87Isolate30NumberOfTrackedHeapObjectTypesEv",
  "_ZN2v87Isolate31GetHeapObjectStatisticsAtLastGCEPNS_20HeapObjectStatisticsEm",
  "_ZN2v87Isolate36AutomaticallyRestoreInitialHeapLimitEd",
  "_ZN4node16EmitAsyncDestroyEPN2v87IsolateENS_13async_contextE",
  "_ZN4node25AddEnvironmentCleanupHookEPN2v87IsolateEPFvPvES3_",
  "_ZN4node28RemoveEnvironmentCleanupHookEPN2v87IsolateEPFvPvES3_",
  "_ZNK2v812ScriptOrigin24VerifyHostDefinedOptionsEv",
];

export function defineV8(): void {
  defineHandles();
  defineIsolate();
  defineTemplates();
  defineV8Values();
  defineProfiler();
}

/** `node_module` */
const enum NodeModule {
  Version = 0,
  Register = 24,
  RegisterWithContext = 32,
  Name = 40,
  Private = 48,
}

const ABI = 147;

/** It cannot serve two isolates at a time. */
export function isForOneIsolate(description: u64): boolean {
  return peek(description, NodeModule.RegisterWithContext) === 0n && peek(description, NodeModule.Register) !== 0n && peek32(description) === ABI;
}

export function executeForV8(description: u64, module: JSObject): void {
  const [name, version] = [textOf(peek(description, NodeModule.Name)), peek32(description, NodeModule.Version) | 0];
  if (version !== ABI) {
    throw newError(
      "The module '" + name + "' was compiled against a different Node.js ABI version using NODE_MODULE_VERSION " + version +
        ". This version of Bun requires NODE_MODULE_VERSION " + ABI + ". Please try re-compiling or re-installing the module.",
    );
  }
  const exports = E.toObject(module.getProp("exports"));
  const [simple, withContext, data] = [peek(description, NodeModule.Register), peek(description, NodeModule.RegisterWithContext), peek(description, NodeModule.Private)];
  if (simple === 0n && withContext === 0n) throw newError("The module '" + name + "' has no declared entry point.");
  inFrame(0, () => {
    if (withContext !== 0n) callForeignWith(withContext, localOf(exports), localOf(module), localOf(realm.global), data);
    else callForeignWith(simple, localOf(exports), localOf(module), data, 0n);
  });
}
