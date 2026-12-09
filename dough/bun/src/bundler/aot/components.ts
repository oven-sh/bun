"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { type ComponentFile, applyJsxSettings } from "../../aot/load/source-provider.ts";
import { indexInit } from "../../ast/base.ts";
import type { Log } from "../../ast/index.ts";
import { SideEffects } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import { type BuildContext, withAstScope } from "./services.ts";
import type { BundleV2 } from "../bundle-v2.ts";
import { ThrownBundlerErrorError } from "../error.ts";
import {
  ContentsOrFdKind,
  ParseTask,
  ParseTaskStageKind,
  Step,
  type Success,
  ioTaskCallback,
  runWithSourceCode,
  taskCallback,
} from "../parse-task.ts";
import { Worker } from "../thread-pool.ts";
import { dropWorkerGuard } from "../../common/members.ts";
import {
  type ExpandedImportMetaGlob,
  leaveImportMetaGlobsAsWritten,
  recordImportMetaGlobs,
} from "../../js-parser/lower/import-meta-glob.ts";
import { guard } from "../../model/scopeguard.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { Path } from "../../paths/index.ts";
import { detachLifetime, parentRefFromRawMut } from "../../ptr/index.ts";
import { type Observer, observe } from "../../react-compiler/observer.ts";
import { EXTERNAL_FREE_FUNCTION_NONE } from "../../resolver/index.ts";
import { Task } from "../../threading/thread-pool.ts";

/** Index 0 is the runtime, and the hashbang of index 1 picks the target. Nothing looks this index up in the graph. */
const SOURCE_INDEX: u32 = 2;

const TARGET: Target = Target.Bun;

/**
 * Parses `file` through `ParseTask`, so the parser gets exactly the options a bundle gives it. Returns false if the
 * file has an error, such as a macro call.
 */
export function compileComponents(context: Pinned<BuildContext>, file: Pinned<ComponentFile>, observer: Observer, log: Log): boolean {
  // An expanded `import.meta.glob()` refers to imports that exist only in the parser's tree.
  return leaveImportMetaGlobsAsWritten(() => observe(observer, () => parse(context, file, log)));
}

/** Every call of `import.meta.glob()` in `file` as a bundle expands it. */
export function expandGlobs(context: Pinned<BuildContext>, file: Pinned<ComponentFile>, log: Log): Vec<Pinned<ExpandedImportMetaGlob>> {
  const expanded = pinned(new Vec<Pinned<ExpandedImportMetaGlob>>());
  recordImportMetaGlobs(expanded, () => parse(context, file, log));
  return expanded.moved();
}

function parse(context: Pinned<BuildContext>, file: Pinned<ComponentFile>, log: Log): boolean {
  const worker = pinned(Worker.get(context.getBundle()));
  let workerLives = true;
  try {
    return withAstScope<boolean>(() => {
      const contents = detachLifetime(file.contents);
      const worker2 = pinned(
        guard<Worker>(worker.value, worker3 => {
          const inlinesMain = context.options().inlineEntrypointImportMetaMain;
          setMainInlining(worker3, inlinesMain);
        }),
      );
      try {
        // Load fails the build on a macro import, so nothing is lost by disabling macros here.
        const worker = worker2.value;
        if (worker === null) unreachable();
        const transpiler = worker.transpilerForTarget(TARGET);
        transpiler.options.noMacros = true;
        const worker3 = worker2.value;
        if (worker3 === null) unreachable();
        setMainInlining(worker3, false);
        using task = createTask(context, file);
        let step = Step.Pending;
        let parsed: Pinned<Success> | ThrownBundlerErrorError;
        try {
          const this_ = worker2.value;
          if (this_ === null) unreachable();
          const room = pinned(new Vec<Pinned<Buf>>());
          const ref = new Ref<Step>(step);
          try {
            parsed = runWithSourceCode(task, this_, ref, log, contents, room);
          } finally {
            step = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          parsed = e;
        }
        return !(parsed instanceof ThrownBundlerErrorError) && !parsed.log.hasErrors();
      } finally {
        worker2.drop_2();
      }
    });
  } finally {
    if (workerLives) dropWorkerGuard(worker);
  }
  unreachable();
}

/** A worker may run an entry point too, so the load folds `import.meta.main` there, not the parser. */
function setMainInlining(worker: Worker, inlinesMain: boolean): void {
  "use inline";
  const transpiler = worker.transpilerForTarget(TARGET);
  transpiler.options.inlineEntrypointImportMetaMain = inlinesMain;
}

function createTask(context: Pinned<BuildContext>, file: Pinned<ComponentFile>): ParseTask {
  const path = detachLifetime<Bytes>(file.module.path);
  const namespace = detachLifetime<Bytes>(file.module.namespace);
  const carrier = parentRefFromRawMut<BundleV2>(context.bundle);
  const jsx = pinned(context.options().jsx.clone());
  applyJsxSettings(jsx, file.settings.jsx);
  return new ParseTask(
    Path.initWithNamespace(path, namespace),
    /* secondaryPathForCommonjsInterop */ null,
    { kind: ContentsOrFdKind.Contents, value: NOTHING },
    EXTERNAL_FREE_FUNCTION_NONE,
    SideEffects.HasSideEffects,
    file.loader,
    jsx.moved(),
    indexInit<u32>(SOURCE_INDEX),
    new Task(taskCallback),
    new Task(ioTaskCallback),
    { kind: ParseTaskStageKind.NeedsSourceCode },
    TARGET,
    ModuleType.Unknown,
    /* emitDecoratorMetadata */ file.settings.emitsDecoratorMetadata,
    file.settings.experimentalDecorators,
    file.settings.useDefineForClassFields !== false,
    /* ctx */ carrier,
    /* packageVersion */ NOTHING,
    /* packageName */ NOTHING,
    file.isEntryPoint,
    /* onLoadDecidesHtmlImport */ false,
  );
}
