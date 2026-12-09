"use dough";
// RFC 9000, sections 12 to 14, 17 and 19: what goes out
import { NOTHING } from "../crypto/reader.ts";
import { Kind } from "./keys.ts";
import type { Keys } from "./keys.ts";
import { End, Fate, randomBytes } from "./link.ts";
import type { Path } from "./link.ts";
import { Receiving } from "./receiving.ts";
import { Frame, Note, Sent } from "./recovery.ts";
import type { Space } from "./recovery.ts";
import { Code, Out, sizeOfVarint } from "./wire.ts";

const LEAST = 1200;
const AT_ONCE = 48;
/** No frame that is owed takes more. */
const LONGEST_OWED = 48;
const PACKETS_FOR_A_KEY = 1 << 22;

export abstract class Sending extends Receiving {
  protected trial: int = 0;

  private keysAt(level: int): Keys | null {
    return this.spaces[level].writing ?? (level === 2 && !this.isServer ? this.tls!.early : null);
  }

  private hasData(): boolean {
    return this.owed.length > 0 || this.wantsToSendDatagram || this.senders.some(s => s.hasToSend);
  }

  private mayAsk(space: Space): boolean {
    return space.probes > 0 || this.recovery.room >= this.recovery.packetSize;
  }

  private wants(level: int, now: number): boolean {
    const space = this.spaces[level], { crypto } = space;
    if (this.keysAt(level) === null || (level === 2 && this.isServer && !this.isEstablished)) return false;
    if (space.probes > 0 || (space.answerBy <= now && space.writing !== null)) return true;
    return this.mayAsk(space) && (crypto.hasLost || crypto.next < crypto.end || (level === 2 && this.hasData()));
  }

  private shortPackets: int = 0;
  private untoldLosses: int = 0;

  /** One that changes after 64 packets, and one that is set as often as a packet has been lost */
  private lossBits(): u8 {
    const square = (this.shortPackets++ & 64) >> 2;
    if (this.untoldLosses === 0) return square;
    this.untoldLosses--;
    return square | 8;
  }

  /** `fill` writes the frames. False if there are none. */
  private compose(out: Out, level: int, path: Path, now: number, fill: (packet: Sent) => void): boolean {
    const space = this.spaces[level], keys = this.keysAt(level)!, start = out.at;
    const kind = level === 0 ? Kind.Initial : level === 1 ? Kind.Handshake : space.writing === null ? Kind.Early : Kind.Short;
    const size = space.next - space.largestAcked < 128 ? 1 : space.next - space.largestAcked < 32768 ? 2 : 4;
    if (kind === Kind.Short) {
      out.u8(0x40 | (this.writingPhase << 2) | (size - 1));
      out.add(path.id.bytes);
    } else {
      out.u8(0xc0 | (((kind + this.version.shift) & 3) << 4) | (size - 1));
      out.number(4, this.version.number);
      out.id(path.id.bytes);
      out.id(this.own.initialId!);
      if (kind === Kind.Initial) out.sized(this.token);
      out.at += 2;
    }
    const at = out.at, packet = new Sent(space.next, now);
    out.number(size, size === 4 ? 0 + (space.next % 4294967296) : space.next & (size === 1 ? 255 : 65535));
    out.end -= 16;
    packet.isEarly = kind === Kind.Early;
    fill(packet);
    out.end += 16;
    if (out.at === at + size) return (out.at = start), false;
    while (out.at < at + 4) out.u8(0);
    out.at += 16;
    if (kind !== Kind.Short) (out.bytes[at - 2] = 0x40 | ((out.at - at) >> 8)), (out.bytes[at - 1] = out.at - at);
    const showsLoss = kind === Kind.Short && this.peer.lossBits >= 0;
    if (showsLoss) out.bytes[start] |= this.lossBits();
    keys.seal(out.bytes.subarray(start, out.at), at - start, space.next++, showsLoss);
    packet.size = out.at - start;
    this.recovery.sent(space, packet);
    this.packetsSent++;
    if (packet.asksForAck && space.probes > 0) space.probes--;
    if (packet.asksForAck && !this.hasAskedSince) (this.hasAskedSince = true), (this.heardAt = now);
    if (kind === Kind.Handshake && !this.isServer) this.hasSentHandshake = true;
    if (keys.used > PACKETS_FOR_A_KEY && this.mayChangeKeys) this.changeKeys();
    return true;
  }

  private hasSentHandshake = false;

  private post(out: Out, path: Path): void {
    path.via.send(out.at, path.remote);
    path.sent += out.at;
    this.bytesSent += out.at;
    if (this.hasSentHandshake && this.spaces[0].writing !== null) this.recovery.discard(this.spaces[0]);
  }

  private pad(out: Out, size: int): void {
    const end = Math.min(size - 16, out.end);
    if (end <= out.at) return;
    out.bytes.fill(0, out.at, end);
    out.at = end;
  }

  private acknowledge(out: Out, space: Space, now: number): void {
    const all = space.received.all;
    const more = Math.min((all.length >> 1) - 1, (out.room - 32) >> 4, 24);
    if (more < 0) return;
    let at = all.length - 2;
    out.u8(Frame.Ack);
    out.varint(space.largest);
    out.varint(Math.trunc(Math.min(now - space.largestAt, 1e6) * 125));
    out.varint(more);
    out.varint(all[at + 1] - 1 - all[at]);
    for (let i = 0; i < more; i++, at -= 2) {
      out.varint(all[at] - all[at - 1] - 1);
      out.varint(all[at - 1] - 1 - all[at - 2]);
    }
    space.unanswered = 0;
    space.answerBy = Infinity;
  }

  private payDebt(out: Out, note: Note): boolean {
    const { frame, stream } = note;
    const id = frame === Frame.NewId ? this.ownIds.find(each => each.number === note.from) : undefined;
    if (stream !== null ? !stream.owes(frame) : frame === Frame.NewId && id === undefined) return false;
    out.u8(frame);
    if (stream !== null) out.varint(stream.id);
    if (frame === Frame.Reset) out.wide(stream!.resetCode), out.varint(stream!.out.next);
    else if (frame === Frame.Stop) out.wide(stream!.stopCode);
    else if (frame === Frame.MaxStreamData) out.varint(stream!.granted);
    else if (frame === Frame.StreamBlocked) out.varint(stream!.limit);
    else if (frame === Frame.MaxData) out.varint(this.granted);
    else if (frame === Frame.MaxBidi || frame === Frame.MaxUni) out.varint(this.quotas[frame - Frame.MaxBidi].granted);
    else if (frame === Frame.BidiBlocked || frame === Frame.UniBlocked) out.varint(this.quotas[frame - Frame.BidiBlocked].blockedAt);
    else if (frame === Frame.Blocked) out.varint(this.peer.data);
    else if (frame === Frame.RetireId) out.varint(note.from);
    else if (frame === Frame.Token) out.sized(randomBytes(32));
    else if (id !== undefined) out.varint(id.number), out.u8(0), out.id(id.bytes), out.add(id.token);
    return true;
  }

  private sendCrypto(out: Out, space: Space, packet: Sent): void {
    for (const { crypto } = space; ; ) {
      const from = crypto.from, count = Math.min(crypto.to(crypto.end) - from, out.room - 3 - sizeOfVarint(from));
      if (count <= 0) return;
      out.u8(Frame.Crypto);
      out.varint(from);
      out.sized(crypto.take(count));
      packet.notes.push(new Note(Frame.Crypto, null, from, from + count, false));
    }
  }

  private sendDatagrams(out: Out, packet: Sent): void {
    if (this.watcher === null) this.wantsToSendDatagram = false;
    while (this.wantsToSendDatagram && out.room > 3) {
      this.wantsToSendDatagram = false;
      const bytes = this.watcher?.nextDatagram(out.room - 3) ?? null;
      if (bytes === null) return;
      out.u8(Frame.SizedDatagram);
      out.sized(bytes);
      packet.notes.push(new Note(Frame.Datagram, null, this.datagramId, 0, false));
    }
  }

  private sendStreams(out: Out, packet: Sent): void {
    for (let i = 0; i < this.senders.length; ) {
      const stream = this.senders[i];
      if (stream.hasToSend) {
        if (!stream.send(out, packet)) return;
        if (stream.isIncremental) this.senders.splice(i, 1), (stream.isSending = false), this.sendFrom(stream);
      } else if (stream.out.next < stream.out.end && stream.out.next < stream.limit) {
        i++;
      } else {
        this.senders.splice(i, 1);
        stream.isSending = false;
      }
    }
  }

  private fill(out: Out, level: int, packet: Sent, now: number): void {
    const space = this.spaces[level];
    if (space.unanswered > 0 && !packet.isEarly) this.acknowledge(out, space, now);
    if (!this.mayAsk(space)) return;
    const before = out.at;
    while (level === 2 && this.owed.length > 0 && out.room >= LONGEST_OWED) {
      const note = this.owed.shift()!;
      if (this.payDebt(out, note)) packet.notes.push(note);
    }
    this.sendCrypto(out, space, packet);
    if (level === 2) this.sendDatagrams(out, packet), this.sendStreams(out, packet);
    if (out.at === before && space.probes > 0) out.u8(Frame.Ping);
    packet.asksForAck = out.at > before;
  }

  private headerRoom(): int {
    return 96 + this.token.length;
  }

  private sendOne(now: number): boolean {
    const { path } = this;
    const hasInitial = this.wants(0, now);
    const size = path.allowance(this.recovery.packetSize);
    if (size < (hasInitial ? LEAST : this.headerRoom())) return false;
    if (!hasInitial && !this.wants(1, now) && !this.wants(2, now)) return false;
    const out = new Out(path.via.room(size));
    if (out.room === 0) return false;
    for (let level = 0; level < 3 && out.room >= this.headerRoom(); level++) {
      if (!this.wants(level, now)) continue;
      this.compose(out, level, path, now, packet => {
        this.fill(out, level, packet, now);
        const isLast = out.room < this.headerRoom() || !((level < 1 && this.wants(1, now)) || (level < 2 && this.wants(2, now)));
        if (hasInitial && isLast) this.pad(out, LEAST);
      });
    }
    if (out.at > 0) this.post(out, path);
    return out.at > 0;
  }

  private sendAlone(path: Path, size: int, now: number, fill: (out: Out, packet: Sent) => void): void {
    const out = new Out(size < this.headerRoom() ? NOTHING : path.via.room(size));
    if (out.room === 0) return;
    this.compose(out, 2, path, now, packet => (fill(out, packet), this.pad(out, size)));
    this.post(out, path);
  }

  private test(path: Path, now: number): void {
    if (path.response.length === 0 && path.challengeAt > now) return;
    this.sendAlone(path, path.allowance(LEAST), now, out => {
      if (path.response.length > 0) out.u8(Frame.Response), out.add(path.response);
      if (path.challengeAt <= now) out.u8(Frame.Challenge), out.add(path.challenge);
    });
    path.response = NOTHING;
    if (path.challengeAt <= now) path.challengeAt = now + (this.recovery.patience + this.peer.ackDelay) * 2 ** path.tries++;
  }

  protected sendAll(now: number): void {
    if (this.isEstablished) for (const path of [this.other, this.path]) if (path !== null) this.test(path, now);
    let count = 0;
    while (count < AT_ONCE && this.sendOne(now)) count++;
    if (count === AT_ONCE) this.isDue = true;
    if (this.trial === 0 || this.written === this.sent || this.recovery.room < this.trial) return;
    this.sendAlone(this.path, this.trial, now, (out, packet) => {
      out.u8(Frame.Ping);
      packet.asksForAck = packet.isTrial = true;
    });
    this.trial = 0;
  }

  /** With all the keys that the peer may have */
  protected sendClose(now: number): void {
    const { path } = this;
    const out = new Out(path.via.room(LEAST));
    const levels = [0, 1, 2].filter(level => this.spaces[level].writing !== null && (level < 2 || this.isEstablished));
    const reason = new TextEncoder().encode(this.endReason.slice(0, 256));
    if (out.room === 0 || path.allowance(LEAST) < this.headerRoom()) return;
    for (const level of levels) {
      this.compose(out, level, path, now, () => {
        const isHidden = this.endsApplication && level < 2;
        if (this.spaces[level].unanswered > 0 && (level < 2 || this.end !== End.ByError)) this.acknowledge(out, this.spaces[level], now);
        out.u8(this.endsApplication && !isHidden ? Frame.CloseApplication : Frame.Close);
        if (isHidden) out.u8(Code.Application);
        else out.wide(this.endCode);
        if (isHidden || !this.endsApplication) out.u8(0);
        out.sized(level === levels.at(-1) && !isHidden ? reason : NOTHING);
        if (levels[0] === 0 && !this.isServer && level === levels.at(-1)) this.pad(out, LEAST);
      });
    }
    if (out.at > 0) this.post(out, path);
  }

  arrived(space: Space, packet: Sent): void {
    if (packet.isTrial) this.recovery.packetSize = packet.size;
    for (const note of packet.notes) {
      if (note.stream !== null) note.stream.arrived(note);
      else if (note.frame === Frame.Crypto) space.crypto.acknowledge(note.from, note.to);
      else if (note.frame === Frame.Datagram) this.watcher?.fateOfDatagram(note.from, Fate.Acknowledged);
    }
  }

  protected repeat(space: Space, packet: Sent): void {
    this.isDue = true;
    for (const note of packet.notes) {
      if (note.stream !== null) note.stream.lost(note);
      else if (note.frame === Frame.Crypto) space.crypto.lose(note.from, note.to);
      else if (note.frame !== Frame.Datagram && note.frame !== Frame.Ping) this.owe(note.frame, null, note.from);
    }
  }

  lost(space: Space, packet: Sent): void {
    if (space === this.spaces[2]) this.untoldLosses++;
    this.repeat(space, packet);
    for (const note of packet.notes) if (note.frame === Frame.Datagram) this.watcher?.fateOfDatagram(note.from, Fate.Lost);
  }
}
