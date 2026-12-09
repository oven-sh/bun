"use on demand";
import { displayed } from "../../../rust/formatting.ts";
import { i64 } from "dough";
import { ConnTimeoutKind, fmtConnTimeout } from "../../bun-core/fmt.ts";
import { Timespec, TimespecMockMode } from "../../bun-core/util.ts";
import { OwnedTimer, State, type Tag } from "../../event-loop/event-loop-timer.ts";
import { node } from "../../model/event-loop.ts";
import { virtualMachineGet, virtualMachineTimerInsert } from "../../model/jsc/virtual-machine.ts";
import type { RefPtr } from "../../ptr/index.ts";
import type { JSMySQLConnection } from "../mysql/jsmy-sqlconnection.ts";
import type { PostgresSQLConnection } from "../postgres/postgres-sqlconnection.ts";

export class ConnectionTimers {
  owner: unknown = null;

  constructor(
    readonly idleTimeoutMs: u32,
    readonly connectionTimeoutMs: u32,
    readonly maxLifetimeMs: u32,
    /** The connection timeout until the connection is established, the idle timeout after. */
    readonly timer: OwnedTimer,
    readonly maxLifetimeTimer: OwnedTimer,
    /** `maxLifetime` ran out while busy; the connection closes when it stops being busy. */
    public lifetimeExceeded: boolean,
    /** The pool handed it to a reservation or a transaction: busy even when nothing is on the wire. */
    public checkedOut: boolean,
  ) {}

  static new(idleTimeoutMs: u32, connectionTimeoutMs: u32, maxLifetimeMs: u32, timerTag: Tag, maxLifetimeTag: Tag): ConnectionTimers {
    return new ConnectionTimers(
      idleTimeoutMs,
      connectionTimeoutMs,
      maxLifetimeMs,
      OwnedTimer.initPaused(timerTag),
      /* maxLifetimeTimer */ OwnedTimer.initPaused(maxLifetimeTag),
      /* lifetimeExceeded */ false,
      /* checkedOut */ false,
    );
  }

  setCheckedOut(checkedOut: boolean): void {
    this.checkedOut = checkedOut;
  }

  stop(): void {
    this.timer.owner = this;
    this.timer.value.owner = this.timer;
    this.timer.value.disarm();
    this.maxLifetimeTimer.owner = this;
    this.maxLifetimeTimer.value.owner = this.maxLifetimeTimer;
    this.maxLifetimeTimer.value.disarm();
  }
}

function start(timer: OwnedTimer, ms: u32): void {
  timer.value.owner = timer;
  timer.value.next = Timespec.msFromNow(TimespecMockMode.ForceRealTime, i64(ms));
  virtualMachineTimerInsert(virtualMachineGet(), node(timer));
}

export const enum PhaseKind {
  /** With what the timeout's message says about how far it got. */
  Connecting,
  Connected,
  Failed,
}
export type Phase =
  | { readonly kind: PhaseKind.Connecting; readonly value: string }
  | { readonly kind: PhaseKind.Connected }
  | { readonly kind: PhaseKind.Failed };

export function isBusy_JSMySQLConnection(self: JSMySQLConnection): boolean {
  return self.timedConnectionTimers().checkedOut || self.hasRequests();
}

export function isBusy(self: PostgresSQLConnection): boolean {
  "use inline";
  return self.timedConnectionTimers().checkedOut || self.hasRequests();
}

/** The timeout that counts now. 0 ms: none. */
function timeout<Self extends { timedConnectionTimers(): ConnectionTimers; phase(): Phase }>(
  self: Self,
  isBusy: (self: Self) => boolean,
): [ConnTimeoutKind, u32, string] {
  const timers = self.timedConnectionTimers();
  const phase = self.phase();
  if (phase.kind === PhaseKind.Connecting) {
    const stage = phase.value;
    return [ConnTimeoutKind.Connection, timers.connectionTimeoutMs, stage];
  }
  if (phase.kind === PhaseKind.Connected && !isBusy(self)) return [ConnTimeoutKind.Idle, timers.idleTimeoutMs, ""];
  return [ConnTimeoutKind.Idle, 0, ""];
}

export function resetConnectionTimeout<
  Self extends { isProcessingData(): boolean; timedConnectionTimers(): ConnectionTimers; phase(): Phase },
>(self: Self, isBusy: (self: Self) => boolean): void {
  // A read resets the idle timeout at its end, and leaves the connection timeout running.
  if (self.isProcessingData()) return;
  const owner = self.timedConnectionTimers();
  owner.timer.owner = owner;
  const timer = owner.timer;
  timer.value.owner = timer;
  timer.value.disarm();
  const ms = timeout(self, isBusy)[1];
  if (ms !== 0) start(timer, ms);
}

export function onConnectionTimeout<
  Self extends { failTimeout(kind: ConnTimeoutKind, message: string): void; timedConnectionTimers(): ConnectionTimers; phase(): Phase },
  TClass extends { rcDeref(this_: Self | null): void },
>(self: Pinned<RefPtr<Self>>, classOfT: TClass, isBusy: (self: Self) => boolean): void {
  try {
    const [kind, ms, stage]: [ConnTimeoutKind, u32, string] = timeout(self.value, isBusy);
    if (ms !== 0) {
      self.value.failTimeout(kind, displayed(fmtConnTimeout(kind, ms, stage)));
      return;
    }
    return;
  } finally {
    self.drop(classOfT);
  }
}

export function startMaxLifetimeTimer<Self extends { timedConnectionTimers(): ConnectionTimers }>(self: Self): void {
  const timers = self.timedConnectionTimers();
  if (timers.maxLifetimeMs !== 0) {
    timers.maxLifetimeTimer.owner = timers;
    timers.maxLifetimeTimer.value.owner = timers.maxLifetimeTimer;
    if (timers.maxLifetimeTimer.value.state !== State.ACTIVE) {
      timers.maxLifetimeTimer.owner = timers;
      start(timers.maxLifetimeTimer, timers.maxLifetimeMs);
    }
  }
}

export function onMaxLifetimeTimeout<
  Self extends {
    timedConnectionTimers(): ConnectionTimers;
    phase(): Phase;
    notifyRetiring(): void;
    failTimeout(kind: ConnTimeoutKind, message: string): void;
  },
  TClass extends { rcDeref(this_: Self | null): void },
>(self: Pinned<RefPtr<Self>>, classOfT: TClass, isBusy: (self: Self) => boolean): void {
  try {
    const timers = self.value.timedConnectionTimers();
    const phase = self.value.phase();
    if (phase.kind === PhaseKind.Failed) return;
    if (phase.kind === PhaseKind.Connected && isBusy(self.value)) {
      timers.lifetimeExceeded = true;
      self.value.notifyRetiring();
      return;
    }
    failLifetimeTimeout(self.value);
    return;
  } finally {
    self.drop(classOfT);
  }
}

/** Called wherever the connection can stop being busy. Returns whether it closed. */
export function retireIfIdle(self: JSMySQLConnection): boolean {
  "use inline";
  const isDue =
    self.timedConnectionTimers().lifetimeExceeded && self.phase().kind === PhaseKind.Connected && !isBusy_JSMySQLConnection(self);
  if (isDue) failLifetimeTimeout(self);
  return isDue;
}

/** Called wherever the connection can stop being busy. Returns whether it closed. */
export function retireIfIdle_PostgresSQLConnection(self: PostgresSQLConnection): boolean {
  const isDue = self.timedConnectionTimers().lifetimeExceeded && self.phase().kind === PhaseKind.Connected && !isBusy(self);
  if (isDue) failLifetimeTimeout(self);
  return isDue;
}

function failLifetimeTimeout<
  Self extends { timedConnectionTimers(): ConnectionTimers; failTimeout(kind: ConnTimeoutKind, message: string): void },
>(self: Self): void {
  const ms = self.timedConnectionTimers().maxLifetimeMs;
  self.failTimeout(ConnTimeoutKind.MaxLifetime, displayed(fmtConnTimeout(ConnTimeoutKind.MaxLifetime, ms, "")));
}
