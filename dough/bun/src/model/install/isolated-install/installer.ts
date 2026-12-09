"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Formatter, displayed } from "../../../../rust/formatting.ts";
import { type Aim, aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { lastingOf } from "dough";
import {
  type Installer,
  type Result,
  ResultKind,
  printLinkError as isolatedInstallInstallerPrintLinkError,
  taskCallback,
} from "../../../install/isolated-install/installer.ts";
import { newIdGet } from "../../../install/isolated-install/store.ts";
import { verboseInstall } from "../../../install/package-manager.ts";
import { Display } from "../../core/fmt.ts";
import { byFirstThread } from "../../threading.ts";
import { Batch, threadPoolSchedule } from "../../threading/thread-pool.ts";
import type { SysErrorError } from "../../../sys/error.ts";
import type { Task } from "../../../threading/thread-pool.ts";

class StringAsDisplay extends Display {
  constructor(readonly it: Aim<string>) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(aimed(this.it));
    return true;
  }
}

/** Where it is called, it is known what `from` is. */
export function printLinkError<D extends Display>(what: string, err: Pinned<SysErrorError>, from: D, to: Bytes): void {
  "use inline";
  if (verboseInstall()) {
    const err2 = pinned(err.clone());
    const fromDisplayed = displayed(from);
    const to2 = pinned(Buf.of(to));
    byFirstThread(() => {
      isolatedInstallInstallerPrintLinkError(what, err2, new StringAsDisplay(lastingOf<string>(1, fromDisplayed)), to2.bytes());
    });
  }
}

export function startTask(it: Installer, id: u32): void {
  const at = newIdGet(id);
  const task = it.tasks[at];
  task.result = { kind: ResultKind.None } as Result;
  task.task.task.owner = task.task;
  task.task.owner = task;
  const task2: Pinned<Task> | null = task.task.task;
  threadPoolSchedule(
    Batch.of((): void => {
      taskCallback(task2);
    }),
  );
}
