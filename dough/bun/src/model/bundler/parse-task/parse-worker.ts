"use on demand";
import type { Any, JSObject } from "../../../../../bun/rust/script.ts";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { u8OfFloat } from "../../../../rust/formatting.ts";
import { i32OfFloat } from "../../../../rust/integers.ts";
import { aim, aimed } from "../../../../rust/pointers.ts";
import { arrayOver, bytesIn, callInternal, compileC, functionOf, isVerySame, itemsOf, numberOf } from "../../../../rust/script.ts";
import { isParsingPutOff, putOffParsing } from "../../../../rust/threads.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, isWithThreads, letters } from "dough";
import {
  BundleV2,
  BundlerErrorErrorKind as ErrorKind,
  ResultValueKind,
  ThrownBundlerErrorError,
  getCodeForParseTaskWithoutPlugins,
  onCompleteMini,
} from "../../../ahead.ts";
import { Data, Kind0, Location, type Log, MetadataKind, Msg } from "../../../ast/index.ts";
import { type Loader, loaderShouldCopyForBundling } from "../../../ast/loader.ts";
import { UseDirective } from "../../../ast/use-directive.ts";
import type { OnBeforeParsePlugin, Result, ResultValue } from "../../../bundler/parse-task.ts";
import { dropMaybeOwnedFile, dropParseTaskResult } from "../../../common/members.ts";
import { postToJsPostBoxed_ParseTaskResult } from "../../../event-loop/any-event-loop.ts";
import { CowKind } from "../../alloc/borrow.ts";
import { DROPS_NAMES } from "../aot/assets.ts";
import { AnyEventLoopKind } from "../../event-loop/any-event-loop.ts";
import { threadPoolAfterParsers, threadPoolGiveToLeader } from "../../threading/thread-pool.ts";
import { parentRefGet } from "../../../ptr/index.ts";
import { EntryU8s } from "../../../resolver/index.ts";

export function parseWorkerCompileC(path: Bytes, contents: Bytes, role: u8, about: Pinned<Buf>): Buf {
  "use inline";
  if (!isWithThreads()) {
    const keepsNames = !DROPS_NAMES[0];
    return compileC(path, contents, role, keepsNames, about).moved();
  }
  putOffParsing();
  about.addShort(0x676e6f7277n, 5);
  return new Buf();
}

function needsNoScript(it: BundleV2, result: ResultValue): boolean {
  let isPlain2: boolean;
  switch (result.kind) {
    case ResultValueKind.Success: {
      const it = result.value;
      isPlain2 = it.useDirective === UseDirective.None && !loaderShouldCopyForBundling(it.loader);
      break;
    }
    case ResultValueKind.Empty:
      isPlain2 = true;
      break;
    case ResultValueKind.Err:
      isPlain2 = false;
      break;
  }
  return (isPlain2 || it.framework === null) && !it.transpiler.resolver.usePackageManager();
}

export function postResult(result: Pinned<Result>): void {
  let resultLives = true;
  try {
    const ctx = result.ctx;
    if (!isWithThreads()) {
      resultLives = false;
      post(result);
      return;
    }
    if (isParsingPutOff()) {
      resultLives = false;
      return;
    }
    if (needsNoScript(parentRefGet(ctx), result.value)) {
      resultLives = false;
      threadPoolGiveToLeader(() => {
        BundleV2.onParseTaskComplete(result, ctx);
        return;
      });
      return;
    }
    resultLives = false;
    threadPoolAfterParsers(() => {
      post(result);
      return;
    });
    return;
  } finally {
    if (resultLives) dropParseTaskResult(result);
  }
}

function post(result: Pinned<Result>): void {
  let resultLives = true;
  try {
    const ctx = result.ctx;
    const anyLoop = parentRefGet(ctx).anyLoop();
    if (anyLoop.kind === AnyEventLoopKind.Js) {
      const jsPoster = parentRefGet(ctx).jsPoster!;
      resultLives = false;
      postToJsPostBoxed_ParseTaskResult(jsPoster, result);
      return;
    }
    const mini = anyLoop.value;
    resultLives = false;
    mini.enqueueTaskConcurrentWithExtraCtx(result, onCompleteMini, 0);
    return;
  } finally {
    if (resultLives) dropParseTaskResult(result);
  }
}

const BROKEN: Bytes = bytesOf(
  "Native plugin set the `free_plugin_source_code_context` field without setting the `plugin_source_code_context` field.",
);

function note(log: Log, kind: Kind0, text: Bytes, location: Location | null): void {
  log.errors = (log.errors + bitOf(kind === Kind0.Err)) >>> 0;
  log.warnings = (log.warnings + bitOf(kind === Kind0.Warn)) >>> 0;
  const data = new Data({ kind: CowKind.Owned, value: pinned(Buf.of(text)) }, location);
  log.addMsg(new Msg(kind, data, { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false));
}

function answer(it: OnBeforeParsePlugin, all: Lasting<Any[]>): Any {
  const message = bytesIn(all[0]);
  if (message !== null) {
    const lineText = bytesIn(all[2])!;
    const number = (at: usize): i32 => i32OfFloat(numberOf(all[at]));
    const length = Math.max((number(6) - number(5)) | 0, 0);
    const file = kept(bytesIn(all[1])!);
    const namespace = kept(it.filePath.namespace);
    const line = Math.max(number(4), -1);
    const column = Math.max(number(5), -1);
    const lineText2 = lineText.length !== 0 ? kept(lineText) : null;
    const location = new Location(file, namespace, lineText2, length, /* offset */ length, line, column);
    const number2 = number(3);
    let kind: Kind0;
    switch (number2) {
      case 0:
        kind = Kind0.Verbose;
        break;
      case 1:
        kind = Kind0.Debug;
        break;
      case 3:
        kind = Kind0.Warn;
        break;
      default:
        kind = Kind0.Err;
    }
    note(it.log, kind, message, location);
    return it.log.errors > 0;
  }
  const entry = caught(
    (): Pinned<EntryU8s> => getCodeForParseTaskWithoutPlugins(it.task, it.log, it.filePath, aimed(it.loader)),
    ThrownBundlerErrorError,
  );
  if (!(entry instanceof ThrownBundlerErrorError)) {
    const next = entry.file;
    const old = it.originalFile;
    if (old !== null) dropMaybeOwnedFile(old);
    it.originalFile = next;
    return arrayOver(entry.contents);
  }
  it.deferredError = entry.error;
  return undefined;
}

export function run(it: OnBeforeParsePlugin, plugin: JSObject, fromPlugin: Ref<boolean>): EntryU8s {
  const namespace = it.filePath.namespace.length === 0 ? letters("file") : it.filePath.namespace;
  const namespace2 = arrayOver(namespace);
  const path = arrayOver(it.filePath.text);
  const loader = aimed<Loader>(it.loader) as Any;
  const made = callInternal("beforeParse", [plugin, namespace2, path, loader, functionOf(all => answer(it, all))]);
  const e = it.deferredError;
  if (e !== null) throw new ThrownBundlerErrorError(e);
  if (isVerySame(made, false)) {
    note(it.log, Kind0.Err, BROKEN, null);
    throw new ThrownBundlerErrorError({ kind: ErrorKind.InvalidNativePlugin });
  }
  if (it.log.errors > 0) throw new ThrownBundlerErrorError({ kind: ErrorKind.SyntaxError });
  if (isVerySame(made, undefined)) return getCodeForParseTaskWithoutPlugins(it.task, it.log, it.filePath, aimed(it.loader));
  fromPlugin.value = true;
  const next = u8OfFloat(numberOf(itemsOf(made)[1])) as Loader;
  aim<Loader>(it.loader, next);
  const contents = bytesIn(itemsOf(made)[0])!;
  const old = it.originalFile;
  it.originalFile = null;
  return new EntryU8s(contents, old);
}
