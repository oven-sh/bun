"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { Vec } from "../../../rust/vec.ts";
import { TIMESPEC_EPOCH } from "../../bun-core/util.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { cellWithTaken, cellWithTaken2 } from "../../ptr/index.ts";
import {
  BunTest,
  HandleUncaughtExceptionResult,
  type RefDataValue,
  RefDataValueKind,
  SCOPE_ID_ROOT,
  type ScopeId,
  type StepResult,
  StepResultKind,
} from "./bun-test.ts";

export class Collection implements Value {
  constructor(
    readonly describeCallbackQueue: Inline<Pinned<Vec<QueuedDescribe>>>,
    readonly currentScopeCallbackQueue: Inline<Pinned<Vec<QueuedDescribe>>>,
    public activeScope: u32,
    readonly filterBuffer: Inline<Pinned<Buf>>,
  ) {}

  moved(): Collection {
    return new Collection(
      this.describeCallbackQueue.moved(),
      this.currentScopeCallbackQueue.moved(),
      this.activeScope,
      this.filterBuffer.moved(),
    );
  }

  static init(): Pinned<Collection> {
    "use inline";
    return new Collection(
      /* describeCallbackQueue */ new Vec<QueuedDescribe>(),
      /* currentScopeCallbackQueue */ new Vec<QueuedDescribe>(),
      /* activeScope */ SCOPE_ID_ROOT,
      new Buf(),
    );
  }

  static enqueueDescribeCallback(buntest: BunTest, newScope: ScopeId, callback: JSValue | null): void {
    if (callback !== null) {
      const queued = new QueuedDescribe(callback, buntest.collection.activeScope, newScope);
      cellWithTaken(buntest.collection.currentScopeCallbackQueue, queue => {
        queue.push(queued);
      });
    }
  }

  static runOneCompleted(buntest: BunTest, data: RefDataValue): void {
    "use inline";
    let prevScope: ScopeId;
    if (data.kind === RefDataValueKind.Collection) {
      prevScope = data.activeScope;
    } else {
      // this probably can't happen
      prevScope = buntest.collection.activeScope;
    }
    buntest.collection.activeScope = prevScope;
  }

  static takeNextCallback(buntest: BunTest): QueuedDescribe | null {
    const this_ = buntest.collection;
    return cellWithTaken2<QueuedDescribe | null, QueuedDescribe>(this_.describeCallbackQueue, queue => {
      // append queued callbacks, in reverse order because items will be pop()ed from the end
      cellWithTaken(this_.currentScopeCallbackQueue, current => {
        // if there was an error in the describe callback, don't run any describe callbacks in this scope
        const all = current.drainFrom(0);
        for (let i = all.length - 1; i >= 0; i--) {
          const item = all[i];
          const describescope = buntest.scope(item.newScope);
          if (describescope.failed) continue;
          queue.push(item);
        }
      });
      // do not execute callbacks that came from a failed describe scope
      const next = (): QueuedDescribe | null => (queue.length > 0 ? queue.pop() : null);
      let found: QueuedDescribe | null = null;
      for (let item = next(); item !== null; item = next()) {
        const describescope = buntest.scope(item.activeScope);
        if (!describescope.failed) {
          found = item;
          break;
        }
      }
      return found;
    });
  }

  static step(buntest: Pinned<Rc<BunTest, BunTest>>, data: RefDataValue): StepResult {
    if (data.kind !== RefDataValueKind.Start) Collection.runOneCompleted(buntest.it.value, data);
    const first = Collection.takeNextCallback(buntest.it.value);
    if (first === null) return { kind: StepResultKind.Complete };
    buntest.it.value.collection.activeScope = first.newScope;
    // the result is available immediately; queue
    const cfgData = BunTest.runTestCallback(
      buntest,
      first.callback,
      [],
      false,
      { kind: RefDataValueKind.Collection, activeScope: first.activeScope },
      TIMESPEC_EPOCH,
    );
    if (cfgData !== null) buntest.it.value.addResult(cfgData);
    return { kind: StepResultKind.Waiting, timeout: TIMESPEC_EPOCH };
  }

  static handleUncaughtException(buntest: BunTest, data: RefDataValue): HandleUncaughtExceptionResult {
    "use inline";
    // The error didn't come from a describe() callback, so don't fail whichever scope happens to be active.
    if (data.kind !== RefDataValueKind.Collection || buntest.collection.activeScope === SCOPE_ID_ROOT)
      return HandleUncaughtExceptionResult.ShowUnhandledErrorBetweenTests;
    const describescope = buntest.activeScope();
    describescope.failed = true;
    // unhandled because it needs to exit with code 1
    return HandleUncaughtExceptionResult.ShowUnhandledErrorInDescribe;
  }
}

class QueuedDescribe implements Value {
  constructor(
    readonly callback: JSValue,
    readonly activeScope: ScopeId,
    readonly newScope: ScopeId,
  ) {}
}
