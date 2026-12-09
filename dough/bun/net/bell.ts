"use dough";
// News from other threads
import { bell, sys } from "dough";
import { loop, Ready, Task, Watched } from "./poller.ts";

const listeners: Task[] = [];

class Bell extends Watched {
  private readonly count = new Uint8Array(8);

  ready(events: u32): void {
    sys.read(this.descriptor()!, this.count);
    for (const listener of listeners) listener.run();
  }
}

let own: Bell | null = null;
let isHeeded = false;

/** After that the loop has all descriptors that it keeps for itself. It is no reason to ask the system for news. A negative result is an error. */
export function provideBell(): int {
  if (own !== null) return 0;
  const fd = bell();
  if (typeof fd === "number") return fd;
  const made = new Bell(fd);
  made.giveTo(null);
  const result = made.want(Ready.ToRead);
  if (result < 0) return made.release()?.[Symbol.dispose](), result;
  own = made;
  loop.watching--;
  return 0;
}

/** It ends a wait. */
export function hangBell(): int {
  const result = provideBell();
  if (result < 0 || isHeeded) return result;
  isHeeded = true;
  loop.watching++;
  loop.bystanders++;
  return 0;
}

/** Each time */
export function whenItRings(listener: Task): int {
  const result = hangBell();
  if (result === 0 && !listeners.includes(listener)) listeners.push(listener);
  return result;
}

export function watchesNothingUrgent(): boolean {
  return loop.watching === loop.bystanders;
}
