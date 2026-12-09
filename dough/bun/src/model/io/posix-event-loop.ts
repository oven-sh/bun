"use on demand";
import { systemPoll } from "../../../rust/calls.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { watchAside, whenReady } from "../../../rust/polling.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { runIo } from "../../ahead.ts";
import type { Fd } from "../../bun-core/util.ts";
import type { Owner } from "../../io/owner.ts";
import { FilePoll, Flags } from "../../io/posix-event-loop.ts";
import { EpollEvent } from "../libc/unix/linux-like.ts";
import { LocalKey2 } from "../std/thread/local.ts";
import { Loop } from "../uws-sys/loop-.ts";

let BY_NUMBER_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<Pinned<FilePoll> | null>>>> | null> = null;
function BY_NUMBER(): Pinned<LocalKey2<Pinned<Vec<Pinned<FilePoll> | null>>>> {
  return (BY_NUMBER_HERE ??= pinned(new LocalKey2<Pinned<Vec<Pinned<FilePoll> | null>>>(BY_NUMBER_AT_FIRST().moved())));
}

let OTHERS_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<[i32, () => void]>>>> | null> = null;
function OTHERS(): Pinned<LocalKey2<Pinned<Vec<[i32, () => void]>>>> {
  return (OTHERS_HERE ??= pinned(new LocalKey2<Pinned<Vec<[i32, () => void]>>>(OTHERS_AT_FIRST().moved())));
}

function BY_NUMBER_AT_FIRST(): Pinned<Vec<Pinned<FilePoll> | null>> {
  return new Vec<Pinned<FilePoll> | null>();
}

function OTHERS_AT_FIRST(): Pinned<Vec<[i32, () => void]>> {
  return new Vec<[i32, () => void]>();
}

export function whenReadable(fd: i32, then: () => void): void {
  "use inline";
  const localkey = OTHERS();
  localkey.value.push([fd, then]);
  whenReady(ready);
  watchAside(fd, true);
}

export function lookAtOthers(): void {
  const localkey = OTHERS();
  const list = pinned(localkey.value.clone());
  const all: Lasting<[i32, () => void][]> = list.all();
  for (const [fd, then] of all) if (systemPoll([fd], [1], [0], 0) > 0) then();
}

export function forgetReadable(fd: i32): void {
  "use inline";
  const localkey = OTHERS();
  localkey.value.retain(it => it[0] !== fd);
  watchAside(fd, false);
}

function ready(fd: i32, events: u32): void {
  Loop.get().wakeup();
  const localkey = OTHERS();
  const all = localkey.value;
  const all2: Lasting<[i32, () => void][]> = all.all();
  const found: [i32, () => void] | null = all2.find(item => item[0] === fd) ?? null;
  const result: [i32, () => void] | null = found;
  if (result !== null) {
    const then = result[1];
    then();
    return;
  }
  const localkey2 = BY_NUMBER();
  const poll = localkey2.value.room[usizeOfInt(fd)];
  if (poll === null) return;
  if (!poll.hasFlag(Flags.IgnoreUpdates)) {
    const event = poll.onEpollEvent(new EpollEvent(events));
    runIo(poll.owner, event);
  }
}

export function pollableNumber(poll: Pinned<FilePoll>): u64 {
  const at = usizeOfInt(poll.fd);
  const localkey = BY_NUMBER();
  const all = localkey.value;
  if (all.length === 0) whenReady(ready);
  all.resize(Math.max(all.length, at + 1), null);
  all.room[at] = poll;
  return 0n;
}

export class OwnedFilePoll<FORCE_UNREGISTER extends Exact<boolean>> implements Value {
  constructor(
    public value: Pinned<FilePoll>,
    readonly forceUnregister: FORCE_UNREGISTER,
  ) {}

  static new<FORCE_UNREGISTER extends Exact<boolean>>(
    fd: Fd,
    owner: Owner,
    forceUnregister: FORCE_UNREGISTER,
  ): OwnedFilePoll<FORCE_UNREGISTER> {
    "use inline";
    const flags = 0 as u32;
    return new OwnedFilePoll<FORCE_UNREGISTER>(new FilePoll(fd, flags, owner), forceUnregister);
  }

  drop(this: Pinned<OwnedFilePoll<FORCE_UNREGISTER>>): void {
    "use inline";
    this.value.reset(this.forceUnregister);
    this.value.setFlag(Flags.IgnoreUpdates);
  }

  [Symbol.dispose](this: Pinned<OwnedFilePoll<FORCE_UNREGISTER>>): void {
    "use inline";
    this.drop();
  }
}
