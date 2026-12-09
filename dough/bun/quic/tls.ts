"use dough";
// RFC 9001, section 4: the messages of TLS without its records
import type { In } from "../crypto/bytes.ts";
import type { Bytes } from "../crypto/reader.ts";
import { ClientHandshake } from "../crypto/tls-client.ts";
import { TlsContext } from "../crypto/tls-context.ts";
import { Protection } from "../crypto/tls-keys.ts";
import { Records } from "../crypto/tls-records.ts";
import { ServerHandshake } from "../crypto/tls-server.ts";
import { Session } from "../crypto/tls-session.ts";
import { Suite } from "../crypto/tls-suites.ts";
import { Keys } from "./keys.ts";
import type { Version } from "./keys.ts";
import type { Space } from "./recovery.ts";

/** What is the same for many handshakes */
export class Security {
  takesEarlyData = true;
  logsKeys = false;
  /** If it is not empty, no others are used. */
  suites: Suite[] = [];
  constructor(readonly context: TlsContext) {}
}

export class Handshaker extends Records {
  readsAt: u8 = 0;
  private writesAt: u8 = 0;
  early: Keys | null = null;

  constructor(
    security: Security,
    isServer: boolean,
    name: string,
    private readonly quic: Version,
    private readonly spaces: Fixed<Space>,
    parameters: Bytes,
  ) {
    super(security.context, isServer, name);
    this.forQuic = parameters;
    this.takesEarlyData = security.takesEarlyData;
    this.keyLog = security.logsKeys ? [] : null;
    if (security.suites.length > 0) this.modern = security.suites.slice();
  }

  get isOver(): boolean {
    return this.handshake === null;
  }

  begin(session: Session | null): void {
    if (this.isServer) return void (this.handshake = new ServerHandshake(this));
    const handshake = new ClientHandshake(this, session);
    this.handshake = handshake;
    try {
      handshake.start();
    } catch (e) {
      this.giveUp(e);
    }
  }

  take(bytes: Uint8Array): void {
    try {
      this.fragment(bytes);
    } catch (e) {
      this.giveUp(e);
    }
  }

  protected record(type: u8, data: Uint8Array): void {}

  sendMessages(messages: Uint8Array): void {
    this.spaces[this.writesAt].crypto.add(messages);
  }

  sendLater(tickets: Uint8Array): void {
    this.sendMessages(tickets);
  }

  readWith(keys: Own<Protection>): void {
    this.spaces[++this.readsAt].reading = Keys.from(this.quic, this.suite!, keys.origin());
    super.readWith(keys);
  }

  writeWith(keys: Own<Protection>): void {
    this.spaces[++this.writesAt].writing = Keys.from(this.quic, this.suite!, keys.origin());
    super.writeWith(keys);
  }

  useEarly(suite: Suite, secret: In): void {
    this.early = Keys.from(this.quic, suite, secret);
  }
}
