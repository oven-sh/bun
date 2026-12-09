"use dough";
"use on demand";
import { Descriptor, sys } from "dough";
import type { Errno } from "dough";
import { lookUpNow } from "../dns/at-once.ts";
import { Address, atPath, Family, lookUp } from "./address.ts";
import { dismiss, enlist, imagination } from "./imagined.ts";
import { back, expectCrowds, leaving, loop, now, Ready, Watched } from "./poller.ts";
import { Socket } from "./socket.ts";

export class ListenOptions {
  reusesPort = false;
  isOnly6 = false;
  /** The kernel keeps a connection until it has something to read. */
  defersAccept = false;
  backlog: i32 = 512;
}

export abstract class Acceptor {
  abstract accepted(socket: Socket): void;
}

const NOWHERE = new Uint8Array(0);
const option = new Uint8Array(4);
/** After these, nothing is left of the connection that failed. After others it stays, and would wake the loop again and again. */
const HARMLESS = [-11, -4, -103, -71, -100, -92, -112, -64, -113, -95, -101];
const NOT_LISTENING = -22;

/** A batch ends for other things to run. It gets as much time as they have had. */
const LEAST_BATCH = 32;
const LONGEST_BATCH = 50;

function bind(fd: Descriptor, address: Address, options: ListenOptions): int {
  if (address.family !== Family.Unix) sys.setOption(fd, 1, 2, 1);
  let result = options.reusesPort ? sys.setOption(fd, 1, 15, 1) : 0;
  if (result === 0 && address.family === Family.V6) result = sys.setOption(fd, 41, 26, options.isOnly6 ? 1 : 0);
  if (result === 0) result = sys.bind(fd, address.bytes);
  return result === 0 ? sys.listen(fd, options.backlog) : result;
}

export class Listener extends Watched {
  acceptor: Acceptor | null = null;
  acceptsPaused = false;
  /** It is not for somebody who waits for a build. */
  isForCrowds = true;
  private isTcp = true;
  private isDeferred = false;
  /** Connections send without delay if it has been told so itself. The first one shows that. */
  private handsDown: boolean | null = null;
  private pretended: Address | null = null;
  /** How long the loop had done other things than to accept, as of the last time */
  private elsewhere: number = 0;

  protected get isKnownToScripts(): boolean {
    return true;
  }

  static of(fd: Own<Descriptor>): Listener | Errno {
    const listener = new Listener(fd);
    const result = listener.want(Ready.ToRead);
    if (result === 0) return listener;
    listener.close();
    return Math.max(Math.min(result, -1), -4095);
  }

  private static pretend(address: Address): Listener | Errno {
    const fd = sys.newEvent(0, 0o4000);
    const listener = typeof fd === "number" ? fd : Listener.of(fd);
    if (typeof listener === "number") return listener;
    listener.pretended = enlist(listener, address);
    if (listener.pretended !== null) return listener;
    listener.close();
    return -98;
  }

  private static at(address: Address, options: ListenOptions): Listener | Errno {
    if (imagination.isOn) return Listener.pretend(address);
    const fd = sys.socket(address.family === Family.V6 ? 10 : address.family === Family.V4 ? 2 : 1, 0o4001);
    if (typeof fd === "number") return fd;
    const isTcp = address.family !== Family.Unix;
    if (isTcp) sys.setOption(fd, 6, 1, 1);
    const result = bind(fd, address, options);
    if (result < 0) {
      fd[Symbol.dispose]();
      return Math.max(result, -4095);
    }
    const isDeferred = isTcp && options.defersAccept && sys.setOption(fd, 6, 9, 1) === 0;
    const listener = Listener.of(fd);
    if (typeof listener === "number") return listener;
    listener.isTcp = isTcp;
    listener.isDeferred = isDeferred;
    return listener;
  }

  /** An empty `host` stands for all addresses. */
  static tcp(host: string, port: u16, options: ListenOptions): Listener | Errno {
    const found = host === "" ? lookUp("::", port).concat(lookUp("0.0.0.0", port)) : lookUpNow(host, port);
    if (typeof found === "number") return found;
    let result: Listener | Errno = -22;
    for (const address of found) {
      result = Listener.at(address, options);
      if (typeof result !== "number") break;
    }
    return result;
  }

  static unix(path: string, options: ListenOptions): Listener | Errno {
    if (path.includes("\0") && !path.startsWith("\0")) return -22;
    let listener: Listener | Errno = -2;
    const result = atPath(path, address => {
      listener = Listener.at(address, options);
      return 0;
    });
    return result < 0 ? Math.max(result, -4095) : listener;
  }

  address(): Address | null {
    const fd = this.descriptor();
    return fd === null ? null : (this.pretended ?? Address.local(fd));
  }

  ready(events: u32): void {
    const start = now(), elsewhere = start - loop.accepting - this.elsewhere;
    this.elsewhere += elsewhere;
    if (this.isForCrowds && loop.guests >= 0) expectCrowds();
    this.accept(start + Math.min(elsewhere, LONGEST_BATCH), (events & (Ready.Failed | Ready.HungUp)) !== 0);
    loop.accepting += now() - start;
  }

  private accept(deadline: number, isHungUp: boolean): void {
    let lingering = 0;
    for (let fd = this.descriptor(), count = 0; fd !== null && (count++ < LEAST_BATCH || now() < deadline); fd = this.descriptor()) {
      const since = leaving(), accepted = sys.accept(fd, NOWHERE, 0o4000);
      if (typeof accepted === "number") {
        if (accepted !== NOT_LISTENING && (isHungUp || !HARMLESS.includes(accepted))) this.rest();
        if (accepted === NOT_LISTENING || isHungUp) this.ignore();
        return;
      }
      loop.guests++;
      if (this.isTcp) this.handsDown ??= sys.getNoDelay(accepted, 6, 1, option) >= 0 && option[0] !== 0;
      back(since, this.handsDown === false ? sys.setOption(accepted, 6, 1, 1) : 0);
      // Peers that have been answered fill the queue again, and only the next turn gives their descriptors back.
      const isReadAtOnce = this.isDeferred && lingering < LEAST_BATCH;
      const socket = Socket.of(accepted, this.acceptsPaused, isReadAtOnce);
      if (typeof socket === "number") continue;
      this.acceptor?.accepted(socket);
      if (!isReadAtOnce) continue;
      socket.ready(Ready.ToRead);
      Socket.introduceNewcomer();
      if (socket.isLingering) lingering++;
    }
  }

  welcome(socket: Socket): void {
    socket.begin(this.acceptsPaused);
    if (this.acceptor === null) socket.reset();
    else this.acceptor.accepted(socket);
  }

  rested(): void {
    const fd = this.descriptor(), spare = fd === null ? -9 : sys.duplicate(fd.number, 1030, 0);
    if (typeof spare !== "number") spare[Symbol.dispose]();
    else if (spare === -24) Watched.makeRoom();
    this.want(Ready.ToRead);
  }

  abandon(): void {
    this.close();
  }

  close(): void {
    this.acceptor = null;
    dismiss(this);
    this.dispose();
  }
}
