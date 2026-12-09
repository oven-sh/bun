// Descriptors that the loop waits for
import { sys } from "dough";

export class Watch {
  isWaitedFor = true;
  /** It comes after the others that are ready. */
  isLate = false;

  constructor(
    readonly fd: i32,
    readonly events: i32,
    readonly run: () => void,
  ) {}

  stop(): void {
    const at = watches.indexOf(this);
    if (at >= 0) watches.splice(at, 1);
  }
}

const watches: Watch[] = [];

/** Once */
export function $watchFor(fd: i32, isForWriting: boolean, run: Own<() => void>): Watch {
  const made = new Watch(fd, isForWriting ? 4 : 1, run);
  watches.push(made);
  return made;
}

export function $isWatching(): boolean {
  return watches.some(it => it.isWaitedFor);
}

/** What `also` can be read from only ends the wait. */
export function $ready(ms: number, also: i32): Watch[] {
  const all = watches.slice(), rows = new Int32Array([...all.flatMap(it => [it.fd, it.events]), also, 1]);
  if ($mentions("polls()")) $takeTurn(rows, ms);
  else sys.pollNumbers(rows, Math.min(Math.ceil(ms), 2147483647) | 0);
  const ready = all.filter((it, i) => rows[i * 2 + 1] >>> 16 !== 0);
  for (const it of ready) it.stop();
  return [...ready.filter(it => !it.isLate), ...ready.filter(it => it.isLate)];
}
