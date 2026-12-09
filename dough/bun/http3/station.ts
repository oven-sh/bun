"use dough";
// What drives connections of QUIC for HTTP/3
import { load16 } from "dough";
import type { Errno } from "dough";
import type { Bytes } from "../crypto/reader.ts";
import { Address, Family } from "../net/address.ts";
import { DatagramSocket, Receiver } from "../net/datagram.ts";
import { drive, Driver } from "../net/poller.ts";
import { Engine } from "../quic/engine.ts";
import { Http3 } from "../quic/http3.ts";
import { Fate, Path, Settings, Watcher } from "../quic/link.ts";
import { flush, Socket } from "../quic/socket.ts";

export const enum Trouble {
  None = 0x100,
  Internal = 0x102,
  Rejected = 0x10b,
  Cancelled = 0x10c,
  Message = 0x10e,
}

export function settingsFor(isServer: boolean, idleSeconds: int): Settings {
  const settings = new Settings(), p = settings.parameters;
  p.bidiLocal = p.bidiRemote = p.uni = isServer ? 1048576 : 6291456;
  p.data = isServer ? 1572864 : 15728640;
  p.streamsBidi = 100;
  p.streamsUni = isServer ? 3 : 100;
  p.idle = 1000 * idleSeconds;
  p.ids = 8;
  return settings;
}

export function trimmed(value: string): string {
  let start = 0, end = value.length;
  while (start < end && (value[start] === " " || value[start] === "\t")) start++;
  while (end > start && (value[end - 1] === " " || value[end - 1] === "\t")) end--;
  return value.slice(start, end);
}

export function newHttp3(): Http3 {
  const http = new Http3(true);
  http.keepsAll = true;
  return http;
}

/** It takes an interest in little of what happens to a connection. */
export abstract class Party extends Watcher {
  sawHello(): void {}
  failed(): void {}
  confirmed(): void {}
  wentAway(): void {}
  peerClosed(isOfApplication: boolean, code: u64, reason: Bytes): void {}
  newToken(token: Bytes): void {}
  newTicket(ticket: Bytes): void {}
  newKey(line: string): void {}
  nextDatagram(room: int): Bytes | null {
    return null;
  }
  datagram(bytes: Bytes, isEarly: boolean): void {}
  fateOfDatagram(id: int, fate: Fate): void {}
  earlyDataFailed(): void {}
  moved(from: Path, to: Path): void {}
  origins(list: Bytes): void {}
}

const ROOM_IN_KERNEL = 1 << 21;
const MOST_UNANSWERED = 48;

/** A socket of a station */
export class Port extends Receiver {
  private outlet: Socket | null = null;
  private unanswered = 0;

  constructor(private readonly station: Station) {
    super();
  }

  bind(address: Address, how: u32): DatagramSocket | Errno {
    const udp = DatagramSocket.bound(address, how, this);
    if (typeof udp === "number") return udp;
    udp.bufferSize(ROOM_IN_KERNEL, true);
    this.outlet = new Socket(udp, () => {});
    return udp;
  }

  get socket(): Socket | null {
    return this.outlet;
  }

  received(payload: Uint8Array, sender: Uint8Array): void {
    "use alone";
    const outlet = this.outlet, from = sender.slice(0, load16(sender, 0) === Family.V4 ? 16 : 28);
    this.unanswered++;
    if (outlet !== null && payload.length > 0) this.station.receive(payload.slice(), outlet, from, () => false);
  }

  paused(mayGoOn: boolean): void {
    if (mayGoOn && this.unanswered < MOST_UNANSWERED) return;
    this.unanswered = 0;
    this.station.pass();
  }

  drained(): void {
    this.outlet?.drained();
    for (const each of stations) each.wake();
  }

  failed(error: int, isAboutWhatWasSent: boolean): void {}

  close(): void {
    flush();
    this.outlet?.close();
    this.outlet = null;
  }
}

const stations: Station[] = [];
let isDriven = false;

class Passes extends Driver {
  beforePoll(): number {
    let least = Infinity;
    for (const each of stations.slice()) least = Math.min(least, each.pass());
    return least;
  }

  afterPoll(): void {}

  afterJobs(): boolean {
    return false;
  }

  beforeExit(): void {
    for (const each of stations.slice()) each.pass();
  }
}

export abstract class Station extends Engine {
  protected open(): void {
    if (!isDriven) drive(new Passes());
    isDriven = true;
    stations.push(this);
  }

  protected shut(): void {
    if (stations.includes(this)) stations.splice(stations.indexOf(this), 1);
    this.shutDown();
  }

  /** What there was to send is out. */
  protected tidyUp(): void {}

  /** How long it has nothing to do */
  pass(): number {
    "use alone";
    if (this.isProcessing) return Infinity;
    if (this.dueAt <= performance.now()) {
      this.process();
      flush();
    }
    this.tidyUp();
    return Math.max(this.dueAt - performance.now(), 0);
  }
}
