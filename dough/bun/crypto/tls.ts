"use dough";
// TLS as a layer that takes and gives bytes. It does no input or output, runs no JavaScript, and nothing that the peer sends makes it throw or trap.
//
//   readable socket:  n = read(fd, tls.room()); tls.received(n);  then look at `state`, `plain()` and `outgoing()`
//   decrypted data:   use(tls.plain()); tls.consumed(count)
//   data to send:     tls.send(bytes)
//   writable socket:  n = write(fd, tls.outgoing()); tls.sent(n)
import { ClientHandshake } from "./tls-client.ts";
import { TlsContext } from "./tls-context.ts";
import { Records } from "./tls-records.ts";
import { ServerHandshake } from "./tls-server.ts";
import { Session, seconds } from "./tls-session.ts";

export { Credentials, Refusal, TlsContext, TlsError, TlsOptions } from "./tls-context.ts";
export { Namer, Question, TlsState } from "./tls-records.ts";
export { Session, TICKET_KEYS, Tickets } from "./tls-session.ts";

export class Tls extends Records {
  private renegotiations: int = 0;
  private countedSince: u32 = 0;

  /** `outgoing()` has the first message, unless the options leave nothing to offer. */
  static client(context: TlsContext, serverName: string, session: Session | null = null, logsKeys: boolean = false): Tls {
    "use no throw";
    const tls = new Tls(context, false, serverName);
    const handshake = new ClientHandshake(tls, session);
    tls.keyLog = logsKeys ? [] : null;
    tls.handshake = handshake;
    try {
      handshake.start();
    } catch (e) {
      tls.giveUp(e);
    }
    return tls;
  }

  /** One that resumes what the last connection to the same place has left. */
  static returning(context: TlsContext, serverName: string, place: string): Tls {
    "use no throw if short";
    const tls = Tls.client(context, serverName, context.shared.recall(serverName + " " + place));
    tls.rememberedAs = serverName + " " + place;
    return tls;
  }

  static server(context: TlsContext, logsKeys: boolean = false, asksFirst: boolean = false): Tls {
    "use no throw";
    const tls = new Tls(context, true, "");
    tls.asksFirst = asksFirst;
    tls.keyLog = logsKeys ? [] : null;
    tls.handshake = new ServerHandshake(tls);
    return tls;
  }

  /** Also for a second time, in the state `Open` */
  get isShakingHands(): boolean {
    return this.handshake !== null;
  }

  refuseToRenegotiate(): void {
    this.isSafeToRenegotiate = false;
  }

  protected renegotiate(): void {
    const { renegotiationLimit, renegotiationWindow } = this.context.options, now = seconds();
    if (this.renegotiations === 0 || (renegotiationWindow > 0 && now - this.countedSince >= renegotiationWindow)) {
      this.renegotiations = 0;
      this.countedSince = now;
    }
    if (this.isServer || !this.isSafeToRenegotiate || (this.hasEnded && !this.staysSilent) || this.renegotiations++ >= renegotiationLimit) super.renegotiate();
    const handshake = new ClientHandshake(this, null);
    this.handshake = handshake;
    handshake.start();
  }
}
