"use on demand";
import { NOTHING, startsWithText } from "../../../../rust/bytes.ts";
import { failureOf, unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { callInternal } from "../../../../rust/script.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Target } from "../../../ast/target.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { crash } from "../../../bun-core/global.ts";
import { CoreString, utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { ThrownStopped } from "../../../common/records.ts";
import { stoppedThrow } from "../../../jsc/event-loop.ts";
import { fromJsHostCall } from "../../../jsc/host-fn.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowValue } from "../../../jsc/jsglobal-object.ts";
import { UnwrapMode, UnwrappedKind, jsPromiseSetHandled, jsPromiseUnwrap } from "../../../jsc/jspromise.ts";
import type { VirtualMachine } from "../../../jsc/virtual-machine.ts";
import { JSValue } from "../../../model/jsc/js-value.ts";
import { virtualMachineWaitForPromise } from "../../../model/jsc/virtual-machine.ts";
import { isPackagePath } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { Alias } from "../../../resolve-builtins/hardcoded-module.ts";
import { jsErr, viaJsError } from "./index.ts";
import type { PerThreadPerThread } from "./per-thread.ts";
import { ThrownRuntimeErrorError } from "../../error.ts";

/**
 * unsafe function, must be run outside of the event loop
 * fails with `JSError` on exception
 */
export function loadModule(vm: VirtualMachine, key: JSValue): JSValue {
  const promiseValue = viaJsError(() => fromJsHostCall(() => JSValue.taken(callInternal("BakeLoadModuleByKey", [key.given()]))));
  const promise = promiseValue.asPromise()!;
  jsPromiseSetHandled(promise);
  try {
    virtualMachineWaitForPromise(vm, promise);
  } catch (e) {
    if (!(e instanceof ThrownStopped)) throw e;
    throw new ThrownRuntimeErrorError(jsErr(stoppedThrow()));
  }
  // TODO: Specially draining microtasks here because `waitForPromise` has a
  //       bug which forgets to do it, but I don't want to fix it right now as it
  //       could affect a lot of the codebase. This should be removed.
  const result = failureOf(() => vm.eventLoop.drainMicrotasks(), ThrownStopped);
  if (result instanceof ThrownStopped) crash();
  const unwrapped = jsPromiseUnwrap(promise, UnwrapMode.MarkHandled);
  switch (unwrapped.kind) {
    case UnwrappedKind.Pending:
      unreachable();
    case UnwrappedKind.Fulfilled:
      return viaJsError(() => fromJsHostCall(() => JSValue.taken(callInternal("BakeGetModuleNamespace", [key.given()]))));
    case UnwrappedKind.Rejected: {
      const err = unwrapped.value;
      throw new ThrownRuntimeErrorError(jsErr(jsGlobalObjectThrowValue(err)));
    }
  }
}

export function bakeGetDefaultExportFromModule(key: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("BakeGetDefaultExportFromModule", [key.given()])));
}

export function BakeProdResolve(aStr: CoreString, specifierStr: CoreString): CoreString {
  const specifier = specifierStr.toUtf8();
  const alias = Alias.get(utf8BytesSlice(specifier), Target.Bun, false);
  if (alias !== null) return CoreString.static(alias.path);
  const referrer = aStr.toUtf8();
  if (isPackagePath(utf8BytesSlice(specifier))) {
    jsGlobalObjectThrow(
      `Non-relative import ${displayed(quote(utf8BytesSlice(specifier)))} from ${displayed(quote(utf8BytesSlice(referrer)))} are not allowed in production assets. This is a bug in Bun's bundler`,
    );
    return CoreString.DEAD();
  }
  // A key is the path of a URL, so nothing in it is a drive or a share.
  const specifier2 = utf8BytesSlice(specifier);
  const importer = startsWithText(specifier2, "/") ? NOTHING : utf8BytesSlice(referrer).subarray("bake:".length);
  const key = pinned(GenericPath.fromU8(letters("/")));
  const self = pinned(GenericPath.join([letters("."), importer, letters(".."), specifier2]));
  key.pushInside(self.asSlice());
  key.copyTrailingSepFrom(specifier2);
  const key2 = pinned(key.intoPortable());
  return CoreString.createFormat(`bake:${asUtf8(key2.asSlice())}`);
}

/** Given a key, returns the source code to load. */
export function BakeProdLoad(pt: Pinned<PerThreadPerThread> | null, key: CoreString): CoreString {
  const pt2 = pt!;
  const utf82 = key.toUtf8();
  const source = pt2.moduleMap.get(utf8BytesSlice(utf82));
  if (source !== null) return source.clone();
  return CoreString.DEAD();
}
