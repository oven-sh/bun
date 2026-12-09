"use dough";
// Connections that the kernel knows nothing of, for a process that may not have any others
import { sys } from "dough";
import { Address, Family } from "./address.ts";
import { Line } from "./line.ts";
import type { Acceptor, Listener } from "./listener.ts";
import { Ready, soon, Task } from "./poller.ts";
import { Queue } from "./queue.ts";
import { Err, Socket } from "./socket.ts";

/** What can be under way in one direction */
const ROOM = 131072;
const BROKEN_PIPE = -32;
/** The address of all that has a name */
export const ELSEWHERE = "10.0.0.1";

/** `strangers` answer where nobody listens. Unless it `invites` clients, the program only has those that it brings along. */
export const imagination = { isOn: false, invites: false, strangers: null as Acceptor | null };
const listeners = new Map<Listener, Address>();
let lastPort: u16 = 40000;

/** One end of a connection */
class End extends Line {
  private readonly inbox = new Queue();
  private other: End | null = null;
  private wanted: u32 = 0;
  private isDue = false;
  private sawEnd = false;
  private hasEnded = false;
  private isGone = false;

  constructor(
    private readonly socket: Socket,
    local: Address,
    remote: Address,
  ) {
    super(local, remote);
  }

  join(other: End): void {
    this.other = other;
    other.other = this;
  }

  private get room(): int {
    const other = this.other;
    return other === null || other.isGone ? ROOM : ROOM - other.inbox.length;
  }

  get hasNews(): boolean {
    return this.inbox.length > 0 || this.sawEnd || this.error !== 0;
  }

  private get events(): u32 {
    const isOver = this.error !== 0 || (this.sawEnd && this.hasEnded);
    const asked = this.wanted & ((this.hasNews ? Ready.ToRead : 0) | (this.room > 0 ? Ready.ToWrite : 0));
    return asked | (isOver ? Ready.HungUp : 0) | (this.error !== 0 ? Ready.Failed : 0);
  }

  private wake(): void {
    if (this.isDue || this.isGone || this.events === 0) return;
    this.isDue = true;
    soon(this);
  }

  want(events: u32): void {
    this.wanted = events;
    this.wake();
  }

  run(): void {
    this.isDue = false;
    const events = this.events;
    if (this.isGone || events === 0 || !this.socket.isWatched) return;
    this.socket.ready(events);
    this.wake();
  }

  receive(room: Uint8Array): int {
    const part = this.inbox.waiting().subarray(0, room.length),
      count = part.length;
    if (count === 0) return this.error || (this.sawEnd ? 0 : Err.Again);
    room.set(part);
    this.inbox.drop(count);
    this.other?.wake();
    return count;
  }

  send(first: Uint8Array, second: Uint8Array): int {
    const other = this.other,
      room = this.room;
    if (other === null || this.hasEnded || this.error !== 0) return BROKEN_PIPE;
    if (other.isGone) return (this.fail(), first.length + second.length);
    if (room <= 0) return Err.Again;
    other.inbox.add(first.subarray(0, room));
    other.inbox.add(second.subarray(0, Math.max(room - first.length, 0)));
    other.wake();
    return Math.min(first.length + second.length, room);
  }

  private fail(): void {
    this.error = Err.Reset;
    this.wake();
  }

  stopSending(): void {
    const other = this.other;
    this.hasEnded = true;
    this.wake();
    if (other === null) return;
    other.sawEnd = true;
    other.wake();
  }

  stopReceiving(): void {
    this.sawEnd = true;
    this.wake();
  }

  close(isAbrupt: boolean): void {
    if (this.isGone) return;
    this.isGone = true;
    if (isAbrupt || this.inbox.length > 0) this.other?.fail();
    this.inbox.clear();
    this.stopSending();
  }
}

function isAt(own: Address, wanted: Address): boolean {
  const isUnix = own.family === Family.Unix;
  if (isUnix !== (wanted.family === Family.Unix)) return false;
  return isUnix ? own.bytes.join() === wanted.bytes.join() : own.port === wanted.port && wanted.ip !== ELSEWHERE;
}

/** Where it is going to say that it listens, or null if that is taken */
export function enlist(listener: Listener, wanted: Address): Address | null {
  const address = new Address(wanted.bytes.slice());
  if (address.family !== Family.Unix && address.port === 0) address.bytes.set([++lastPort >> 8, lastPort & 255], 2);
  if ([...listeners.values()].some(each => isAt(each, address))) return null;
  listeners.set(listener, address);
  return address;
}

export function dismiss(listener: Listener): void {
  listeners.delete(listener);
}

class Arrival extends Task {
  constructor(
    private readonly listener: Listener | undefined,
    private readonly socket: Socket,
  ) {
    super();
  }

  run(): void {
    if (this.listener !== undefined) return this.listener.welcome(this.socket);
    this.socket.begin(false);
    imagination.strangers?.accepted(this.socket);
  }
}

/** The end for `caller`, if there is one */
export function call(caller: Socket, to: Address): Line | null {
  const listener = [...listeners.keys()].find(each => isAt(listeners.get(each)!, to));
  const own = listener === undefined ? to : listeners.get(listener)!;
  const ip = own.family === Family.V4 ? "127.0.0.1" : to.family === Family.V4 ? "::ffff:127.0.0.1" : "::1";
  lastPort = lastPort >= 60000 ? 41000 : lastPort + 1;
  const isUnix = own.family === Family.Unix;
  const there = isUnix || own === to ? own : Address.parse(ip, own.port)!,
    here = isUnix ? own : Address.parse(ip, lastPort)!;
  const fd = sys.newEvent(0, 0o4000);
  if (typeof fd === "number") return null;
  const callee = new Socket(fd);
  const line = new End(caller, isUnix ? own : Address.parse(to.family === Family.V4 ? "127.0.0.1" : "::1", lastPort)!, to);
  const far = new End(callee, there, here);
  far.join(line);
  callee.line = far;
  soon(new Arrival(listener, callee));
  return line;
}
