"use dough";
import { drive, Driver, loop, now, Task } from "./poller.ts";

const set: Alarm[] = [];
let isDriven = false;

class Clock extends Driver {
  beforePoll(): number {
    let next = Infinity;
    for (const alarm of set) next = Math.min(next, alarm.dueAt);
    return Math.max(next - now(), 0);
  }

  afterPoll(): void {
    if (set.length > 0) for (const alarm of set.filter(each => each.dueAt <= loop.polledAt)) alarm.ring();
  }

  afterJobs(): boolean {
    return false;
  }

  beforeExit(): void {}
}

/** For who watches a descriptor while it is set */
export class Alarm {
  dueAt: number = Infinity;

  constructor(private readonly task: Task) {}

  /** Unless it goes off sooner */
  set(ms: number): void {
    if (!isDriven) drive(new Clock());
    isDriven = true;
    if (this.dueAt === Infinity) set.push(this);
    this.dueAt = Math.min(this.dueAt, now() + ms);
  }

  clear(): void {
    if (this.dueAt !== Infinity) set.splice(set.indexOf(this), 1);
    this.dueAt = Infinity;
  }

  ring(): void {
    this.clear();
    this.task.run();
  }
}
