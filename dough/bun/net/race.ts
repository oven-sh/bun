"use dough";
// RFC 8305, section 5: an address that does not answer does not hold up the others
import { getenv, load32, sys } from "dough";
import type { Descriptor } from "dough";
import { Address, Family } from "./address.ts";
import { drive, Driver, loop, now, openFor, Ready, Watched } from "./poller.ts";
import type { Owner } from "./poller.ts";

const STREAM = 0o4001;
const REFUSED = -111;
const RESET = -104;
const MOST_PENDING = 6;
const AT_ONCE = 4;
const option = new Uint8Array(4);
let delay: number = -1;

/** 0: several at once */
export function delayOfAttempts(): number {
  if (delay >= 0) return delay;
  try {
    delay = Number(getenv("BUN_CONFIG_CONNECT_ATTEMPT_DELAY_MS") || "250");
  } catch {}
  return (delay = delay >= 0 ? delay : 250);
}

export abstract class Judge {
  abstract won(fd: Own<Descriptor>, address: Address): void;
  abstract allFailed(error: int): void;
}

class Attempt extends Watched {
  constructor(
    fd: Own<Descriptor>,
    readonly address: Address,
    private readonly race: Race,
  ) {
    super(fd);
  }

  ready(events: u32): void {
    const fd = this.descriptor();
    if (fd === null) return;
    const hasFailed = (events & (Ready.Failed | Ready.HungUp)) !== 0;
    this.race.decide(this, !hasFailed ? 0 : sys.getOption(fd, 1, 4, option) < 0 ? RESET : 0 - load32(option, 0) || RESET);
  }

  giveUp(): void {
    this.abandon();
  }
}

const waiting: Race[] = [];
let isDriven = false;

class Clock extends Driver {
  beforePoll(): number {
    let next = Infinity;
    for (const race of waiting) next = Math.min(next, race.dueAt);
    return Math.max(next - now(), 0);
  }

  /** What has connected by the time that the kernel was asked has been heard of. */
  afterPoll(): void {
    if (waiting.length > 0) for (const race of waiting.slice()) if (race.dueAt <= loop.polledAt) race.goOn();
  }

  afterJobs(): boolean {
    return false;
  }

  beforeExit(): void {}
}

export class Race {
  private readonly pending: Attempt[] = [];
  private error: int = 0;
  dueAt: number = Infinity;

  constructor(
    private readonly addresses: Address[],
    private readonly judge: Judge,
    private readonly owner: Owner | null,
  ) {}

  private open(address: Address): int {
    const fd = sys.socket(address.family === Family.V6 ? 10 : 2, STREAM);
    if (typeof fd === "number") return fd;
    if (address.isLoopback) loop.guests--;
    const result = sys.connect(fd, address.bytes), attempt = new Attempt(fd, address, this);
    const trouble = result === 0 || result === -115 || result === -4 ? attempt.want(Ready.ToWrite) : result;
    if (trouble === 0) this.pending.push(attempt);
    else attempt.giveUp();
    return trouble;
  }

  private setClock(at: number): void {
    if (this.dueAt !== Infinity) waiting.splice(waiting.indexOf(this), 1);
    this.dueAt = at;
    if (at === Infinity) return;
    waiting.push(this);
    if (!isDriven) drive(new Clock());
    isDriven = true;
  }

  private launch(count: int): void {
    for (let left = count; left > 0 && this.addresses.length > 0; ) {
      const trouble = openFor<int>(this.owner, () => this.open(this.addresses.shift()!));
      if (trouble === 0) left--;
      else this.error ||= trouble;
    }
    this.setClock(delayOfAttempts() > 0 && this.addresses.length > 0 ? now() + delayOfAttempts() : Infinity);
  }

  /** An error, if none could be begun */
  start(): int {
    this.launch(delayOfAttempts() > 0 ? 1 : AT_ONCE);
    return this.pending.length > 0 ? 0 : this.error || REFUSED;
  }

  goOn(): void {
    if (this.pending.length < MOST_PENDING) this.launch(1);
    else this.setClock(Infinity);
  }

  decide(attempt: Attempt, error: int): void {
    this.pending.splice(this.pending.indexOf(attempt), 1);
    const fd = error === 0 ? attempt.release() : null;
    if (fd !== null) {
      this.callOff();
      return this.judge.won(fd, attempt.address);
    }
    attempt.giveUp();
    if (this.error !== REFUSED) this.error = error;
    this.launch(delayOfAttempts() > 0 || this.pending.length > 0 ? 1 : AT_ONCE);
    if (this.pending.length === 0) this.judge.allFailed(this.error);
  }

  callOff(): void {
    this.setClock(Infinity);
    for (const attempt of this.pending.splice(0)) attempt.giveUp();
  }
}
