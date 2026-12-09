"use dough";
// process.on("memoryPressure")
import { brief, Descriptor, latin1, sys } from "dough";
import { Ready, Watched } from "../../bun/net/poller.ts";
import * as Disk from "../../bun/sys/disk.ts";
import * as E from "../index.ts";
import type { JS, JSObject } from "../index.ts";
import { Call, checkpoint, enter, leave } from "./loop.ts";
import { readText } from "./resolve.ts";
import { expose, text } from "./system.ts";
import { withGlobal } from "./renewal.ts";

const TRIGGER = "some 150000 2000000\0";
const THRESHOLD = 150000;
const URGENT = 2;

/** For how many microseconds some tasks have had to wait, or -1 */
function totalIn(report: string): number {
  const line = report.split("\n").find(each => each.startsWith("some ")) ?? "";
  const at = line.indexOf("total=");
  const total = at < 0 ? NaN : parseInt(line.slice(at + 6));
  return total >= 0 ? total : -1;
}

class Stalls {
  private total: number;

  constructor(report: string) {
    this.total = Math.max(totalIn(report), 0);
  }

  haveGrown(report: string): boolean {
    const total = totalIn(report);
    if (total >= 0 && total - this.total < THRESHOLD) return false;
    if (total >= 0) this.total = total;
    return true;
  }
}

function reportOf(fd: Descriptor): string {
  const room = new Uint8Array(256);
  return brief(() => latin1(room.subarray(0, Math.max(sys.readAt(fd, room, 0), 0))));
}

class Trigger extends Watched {
  constructor(
    fd: Own<Descriptor>,
    private readonly stalls: Stalls,
    private readonly listener: JS,
  ) {
    super(fd);
  }

  ready(events: u32): void {
    if ((events & (Ready.Failed | Ready.HungUp)) !== 0) return void this.release()?.[Symbol.dispose]();
    if (!this.stalls.haveGrown(reportOf(this.descriptor()!))) return;
    enter();
    new Call(this.listener, ["critical"]).run(undefined);
    leave();
    checkpoint();
  }
}

function arm(path: string, listener: JS): Trigger | null {
  const fd = Disk.open(path, 0o4002, 0);
  if (typeof fd === "number") return null;
  const stalls = new Stalls(reportOf(fd));
  const hasTaken = sys.write(fd, new TextEncoder().encode(TRIGGER)) >= 0;
  const made = new Trigger(fd, stalls, listener);
  if (hasTaken && made.want(URGENT) >= 0) return made;
  made.release()?.[Symbol.dispose]();
  return null;
}

let trigger: Trigger | null = null;
withGlobal(() => watch(undefined));

function watch(listener: JS): void {
  "use standstill";
  trigger?.release()?.[Symbol.dispose]();
  trigger = null;
  if (listener === undefined) return;
  const group = readText("/proc/self/cgroup")?.split("\n").find(line => line.startsWith("0::"));
  trigger = arm("/proc/pressure/memory", listener) ?? (group === undefined ? null : arm("/sys/fs/cgroup" + group.slice(3) + "/memory.pressure", listener));
}

export function exposePressure(b: JSObject): void {
  expose(b, "watchPressure", 1, (self, args) => void watch(args.at(0)));
  expose(b, "seesPressure", 0, () => trigger?.isClosed === false);
  expose(b, "psiTrigger", 0, () => TRIGGER);
  expose(b, "psiFilter", 1, (self, args) => {
    const stalls = new Stalls(text(args.at(0), "armed"));
    return E.arrayOf(args.from(1).toArray().map<JS>(report => stalls.haveGrown(text(report, "report"))));
  });
}
