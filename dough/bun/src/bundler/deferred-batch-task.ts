"use on demand";
"use among threads";
import { type BundleV2, pluginDrainDeferred } from "./bundle-v2.ts";
import { CONTEXT_ID_NONE, type ContextId } from "../event-loop/concurrent-task.ts";
import { AnyEventLoopKind, postTask } from "../model/event-loop/any-event-loop.ts";

/** The bundle that waits for the hop to come back. */
export class DeferredBatch implements Value {
  constructor(readonly value: BundleV2 | null) {}

  static get TAG(): 2 {
    return 2;
  }

  /**
   * The plugins' VM released the hop unrun (it is shutting down; its stop phase has answered what the
   * plugins held): nothing to resolve, but the pass is waiting for the hop to come back.
   */
  static releaseUnrun(batch: DeferredBatch): void {
    batch.comeBack();
  }

  /**
   * A step of the bundle, which is waiting for it to come back: what the build reports is its
   * completion's to decide.
   */
  static context(given: DeferredBatch): ContextId {
    return CONTEXT_ID_NONE;
  }

  /** SAFETY: `bv2` is not moved or dropped, and no other hop is scheduled, until this one has come back. */
  static schedule(bv: BundleV2): void {
    const batch = new DeferredBatch(bv);
    // Refused: the VM was torn down mid-bundle, the hop never runs.
    postTask(bv.jsLoopForPlugins(), batch);
  }

  /** Plugins' (JS) thread. */
  runOnJsThread(): void {
    const bv = this.value!;
    // A cancelled pass rejects the promises. Not `graph.cancelled`: that flag is the bundle thread's.
    const completion = bv.completion;
    const rejected = completion !== null && completion.isCancelled();
    pluginDrainDeferred(bv.pluginsRef()!, rejected);
    this.comeBack();
  }

  /** Plugins' (JS) thread → bundle thread: the hop's pending item is consumed there. */
  comeBack(): void {
    const bv = this.value!;
    const waiter = bv.drainDeferTask.waiter;
    bv.drainDeferTask.waiter = null;
    if (waiter !== null) {
      waiter.value.answerDrained();
      return;
    }
    const anyLoop = bv.anyLoop();
    if (anyLoop.kind === AnyEventLoopKind.Js) {
      // bake: the plugins run on the loop that runs the bundle; already there.
      this.value!.decrementScanCounter();
      return;
    }
    const mini = anyLoop.value;
    mini.enqueueTaskConcurrentWithExtraCtx(
      this.value!.drainDeferTask,
      (given, bv22) => {
        bv22!.decrementScanCounter();
      },
      0,
    );
  }
}
