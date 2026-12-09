"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { pinned } from "../../../rust/vec.ts";
import { type Loaded, LoadedKind, type ModuleName } from "../../aot/load/source-provider.ts";
import { INDEX_INVALID } from "../../ast/base.ts";
import { LOC_EMPTY, Log, type Source } from "../../ast/index.ts";
import { type Loader, SideEffects } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { type BuildContext, withAstScope } from "./services.ts";
import { ThrownBundlerErrorError, errorName } from "../error.ts";
import { ContentsOrFdKind, ParseTask, ParseTaskStageKind, getCodeForParseTask, ioTaskCallback, taskCallback } from "../parse-task.ts";
import { dropResolverCacheEntryU8s } from "../../common/members.ts";
import { ThrownFailed } from "../../common/records.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { appendTo } from "../../model/ast.ts";
import { FROZEN, type Frozen } from "../../model/bundler/bundle-v2/bv2-impl/api.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { Pragma } from "../../options-types/jsx.ts";
import { Path } from "../../paths/index.ts";
import { detachLifetime, parentRefFromRawMut } from "../../ptr/index.ts";
import { EXTERNAL_FREE_FUNCTION_NONE, type EntryU8s } from "../../resolver/index.ts";
import { Task } from "../../threading/thread-pool.ts";

export function hasBeforeParsePlugins(context: Pinned<BuildContext>): boolean {
  const pluginsRef = context.getBundle().pluginsRef();
  if (pluginsRef === null) return false;
  const made = FROZEN.lock();
  let frozen: Pinned<Frozen> | null;
  try {
    frozen = made.unsynchronizedValue.all().find(item => item.of === pluginsRef) ?? null;
  } finally {
    made.drop();
  }
  return frozen !== null && frozen.hasNative;
}

export function runBeforeParse(context: Pinned<BuildContext>, module: ModuleName, loaded: Loaded, log: Log): Loaded {
  if (!(loaded.kind === LoadedKind.Source && !loaded.isFromPlugin)) {
    // The bundler parses what `onLoad` yields as it is.
    return loaded;
  }
  const { contents: contents2, loader: loader2 } = loaded;
  const contents = cowDeref_U8s(contents2);
  const loader3 = loader2;
  if (!hasBeforeParsePlugins(context)) return loaded;
  // `getCodeForParseTask` blames the plugin for every error that is already in its log.
  const pluginLog = Log.init();
  let changed: Loaded | null | ThrownFailed;
  try {
    changed = withAstScope<Loaded | null>(() => {
      using task = createTask(context, module, contents, loader3);
      return runPlugins(task, loader3, pluginLog);
    });
  } catch (e) {
    if (!(e instanceof ThrownFailed)) throw e;
    changed = e;
  }
  appendTo(pluginLog, log);
  if (changed instanceof ThrownFailed) throw changed;
  return changed !== null ? changed : loaded;
}

function createTask(context: Pinned<BuildContext>, module: ModuleName, contents: Bytes, loader: Loader): ParseTask {
  const path = detachLifetime(module.path);
  const namespace = detachLifetime(module.namespace);
  const contents2 = detachLifetime(contents);
  const carrier = parentRefFromRawMut(context.bundle);
  return new ParseTask(
    Path.initWithNamespace(path, namespace),
    /* secondaryPathForCommonjsInterop */ null,
    { kind: ContentsOrFdKind.Contents, value: contents2 },
    EXTERNAL_FREE_FUNCTION_NONE,
    SideEffects.HasSideEffects,
    loader,
    /* jsx */ Pragma.default().moved(),
    /* sourceIndex */ INDEX_INVALID,
    new Task(taskCallback),
    new Task(ioTaskCallback),
    { kind: ParseTaskStageKind.NeedsSourceCode },
    Target.Bun,
    ModuleType.Unknown,
    /* emitDecoratorMetadata */ false,
    /* experimentalDecorators */ false,
    /* useDefineForClassFields */ true,
    /* ctx */ carrier,
    /* packageVersion */ NOTHING,
    /* packageName */ NOTHING,
    /* isEntryPoint */ false,
    /* onLoadDecidesHtmlImport */ false,
  );
}

function runPlugins(task: ParseTask, loader: Loader, log: Log): Loaded | null {
  const loader2: Gc<Ref<Loader>> = new Ref<Loader>(loader);
  const filePath = pinned(task.path.copy());
  let fromPlugin: boolean = false;
  let entry2: Pinned<EntryU8s> | ThrownBundlerErrorError;
  try {
    const ref = new Ref<boolean>(fromPlugin);
    try {
      entry2 = getCodeForParseTask(task, log, filePath, new ToRef<Loader>(loader2), ref);
    } finally {
      fromPlugin = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    entry2 = e;
  }
  const entry = entry2;
  let resultLives = true;
  try {
    if (!(entry2 instanceof ThrownBundlerErrorError)) {
      const entry = entry2;
      if (fromPlugin) {
        resultLives = false;
        try {
          return {
            kind: LoadedKind.Source,
            contents: { kind: CowKind.Owned, value: pinned(Buf.of(entry.contents)) },
            loader: loader2.value,
            isFromPlugin: true,
          };
        } finally {
          dropResolverCacheEntryU8s(entry);
        }
      }
    }
    if (!(entry2 instanceof ThrownBundlerErrorError)) return null;
    if (!(entry2 instanceof ThrownBundlerErrorError)) unreachable();
    const error = entry2.error;
    if (!log.hasErrors()) {
      const path = task.path.text;
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${errorName(error)} in a native plugin for "${asUtf8(path)}"`);
    }
    throw new ThrownFailed(true);
  } finally {
    if (resultLives && !(entry instanceof ThrownBundlerErrorError)) dropResolverCacheEntryU8s(entry);
  }
}
