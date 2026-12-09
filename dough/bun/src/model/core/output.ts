"use on demand";
import { systemIsTerminal } from "../../../rust/system.ts";
import { isWithThreads } from "dough";
import { ThrownErrorError } from "../../bun-core/error.ts";
import type { File } from "../../bun-core/output.ts";
import { Writer } from "./util/io.ts";
import { bunThreadingAfterTasks } from "../threading.ts";

const ERR: Pinned<Writer> = Writer.to(2, 0);
const ERR_LATER: Pinned<Writer> = Writer.to(2, 0x1000);
const OUT: Pinned<Writer> = Writer.to(1, 0);
const OUT_LATER: Pinned<Writer> = Writer.to(1, 0x1000);

export function errorWriter(): Pinned<Writer> {
  "use alone";
  "use among threads";
  return ERR;
}

export function errorWriterBuffered(): Pinned<Writer> {
  "use alone";
  "use among threads";
  return ERR_LATER;
}

export function writer(): Pinned<Writer> {
  "use alone";
  "use among threads";
  return OUT;
}

export function writerBuffered(): Pinned<Writer> {
  "use alone";
  "use among threads";
  return OUT_LATER;
}

export function stdioTtyFlag(fd: usize): boolean {
  return systemIsTerminal(fd | 0);
}

export function rawWriter(): File {
  "use alone";
  "use among threads";
  return 1;
}

export function flush(): void {
  "use inline";
  if (isWithThreads()) {
    flushNow();
    return;
  }
  bunThreadingAfterTasks(flushNow);
}

function flushNow(): void {
  let result: true | ThrownErrorError;
  try {
    writerBuffered().flush();
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  let result2: true | ThrownErrorError;
  try {
    errorWriterBuffered().flush();
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result2 = e;
  }
}
