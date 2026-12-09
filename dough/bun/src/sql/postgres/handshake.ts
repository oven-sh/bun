"use on demand";
import { Buf, bytesOf32, concat, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { reversed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import { swapped32 } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters, load32 } from "dough";
import { decodeAlloc, encodeAlloc } from "../../base64/index.ts";
import { ThrownParseIntError, bytesToHexLowerString, parseInt } from "../../bun-core/fmt.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../../common/answers.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { constantTimeEq, pbkdf2Hmac, randBytes } from "../../model/boringssl-sys.ts";
import { EVP_sha256, type SSL, x509TlsServerEndPointHash } from "../../model/boringssl-sys/boringssl.ts";
import { generate } from "../../model/sha-hmac/hmac.ts";
import { md5Final, md5Init, md5Update, sha256Hash } from "../../model/sha-hmac/sha/evp.ts";
import { Algorithm } from "../../sha-hmac/sha.ts";
import { AnyPostgresError, ThrownAnyPostgresError } from "./any-postgres-error.ts";
import { SSL_REQUEST, lengthEndMessage, lengthReserve, message } from "./frontend.ts";
import { SSLMode } from "../shared/sslmode.ts";

const CLIENT_ENCODING_UTF8: Bytes = letters("\u0000client_encoding\u0000UTF8\u0000DateStyle\u0000ISO, MDY\u0000");

function copyAuth(auth: Auth): Auth {
  switch (auth.kind) {
    case AuthKind.Pending:
      return { kind: AuthKind.Pending };
    case AuthKind.PasswordSent:
      return { kind: AuthKind.PasswordSent };
    case AuthKind.ScramFirst:
      return { kind: AuthKind.ScramFirst, value: auth.value };
    case AuthKind.ScramFinal:
      return { kind: AuthKind.ScramFinal, signature: kept(auth.signature), bound: auth.bound };
    case AuthKind.ScramVerified:
      return { kind: AuthKind.ScramVerified, bound: auth.bound };
    case AuthKind.Ok:
      return { kind: AuthKind.Ok };
  }
}

function copyPhase(phase: Phase): Phase {
  switch (phase.kind) {
    case PhaseKind.Dialing:
      return { kind: PhaseKind.Dialing };
    case PhaseKind.SslRequest:
      return { kind: PhaseKind.SslRequest, sent: phase.sent };
    case PhaseKind.TlsHandshake:
      return { kind: PhaseKind.TlsHandshake };
    case PhaseKind.Startup:
      return { kind: PhaseKind.Startup, value: copyAuth(phase.value) };
    case PhaseKind.CancelSent:
      return { kind: PhaseKind.CancelSent };
    case PhaseKind.Ready:
      return { kind: PhaseKind.Ready, announced: phase.announced };
    case PhaseKind.Closed:
      return { kind: PhaseKind.Closed, inSasl: phase.inSasl };
  }
}

function getAnnouncedOfPhase(phase: Phase): boolean {
  switch (phase.kind) {
    case PhaseKind.Ready:
      return phase.announced;
    default:
      unreachable();
  }
}

const PROTOCOL_3_0: u32 = 3 << 16;
const OK: u32 = 0;
const KERBEROS_V5: u32 = 2;
const CLEARTEXT: u32 = 3;
const MD5_HASH: u32 = 5;
const GSS: u32 = 7;
const GSS_CONTINUE: u32 = 8;
const SSPI: u32 = 9;
const SASL: u32 = 10;
const SASL_CONTINUE: u32 = 11;
const SASL_FINAL: u32 = 12;

/** libpq's `channelBinding`. */
export const enum ChannelBinding {
  Disable,
  Prefer,
  Require,
}

/** In the order of the numbers `createConnection` takes. */
export const CHANNEL_BINDING_ALL: [ChannelBinding, ChannelBinding, ChannelBinding] = [
  ChannelBinding.Disable,
  ChannelBinding.Prefer,
  ChannelBinding.Require,
];

export class ConnectionStrings implements Value {
  constructor(
    readonly buf: Bytes,
    /** Where each string ends, in the order of the arguments of `new`. */
    readonly ends: Inline<Lasting<usize[]>, 6>,
  ) {}

  moved(): ConnectionStrings {
    return new ConnectionStrings(this.buf, this.ends.slice());
  }

  static new(user: Bytes, password: Bytes, scramPassword: Bytes, database: Bytes, options: Bytes, path: Bytes): Pinned<ConnectionStrings> {
    let end: usize = 0;
    const all = pinned(new Buf());
    for (const item of [user, password, scramPassword, database, options, path] as const) all.add(item);
    end += user.length;
    const x = end;
    end += password.length;
    const x2 = end;
    end += scramPassword.length;
    const x3 = end;
    end += database.length;
    const x4 = end;
    end += options.length;
    const x5 = end;
    end += path.length;
    return new ConnectionStrings(all.bytes(), [x, x2, x3, x4, x5, end]);
  }

  user(this: Pinned<ConnectionStrings>): Bytes {
    return this.buf.subarray(0, this.ends[0]);
  }

  password(this: Pinned<ConnectionStrings>): Bytes {
    "use inline";
    return this.buf.subarray(this.ends[0], this.ends[1]);
  }

  /** SASLprep(password), which is what SCRAM hashes. */
  scramPassword(this: Pinned<ConnectionStrings>): Bytes {
    "use inline";
    return this.buf.subarray(this.ends[1], this.ends[2]);
  }

  database(this: Pinned<ConnectionStrings>): Bytes {
    "use inline";
    return this.buf.subarray(this.ends[2], this.ends[3]);
  }

  options(this: Pinned<ConnectionStrings>): Bytes {
    "use inline";
    return this.buf.subarray(this.ends[3], this.ends[4]);
  }

  path(this: Pinned<ConnectionStrings>): Bytes {
    "use inline";
    return this.buf.subarray(this.ends[4], this.ends[5]);
  }
}

/** What the connection fails with. */
export class Refusal implements Value {
  constructor(
    readonly error: AnyPostgresError,
    readonly message: Cow<string, string>,
  ) {}

  static from(error: AnyPostgresError): Refusal {
    "use inline";
    return new Refusal(error, { kind: CowKind.Borrowed, value: "Failed to read data" });
  }
}

function refuse<T>(error: AnyPostgresError, message: string): T {
  "use inline";
  const message2: Cow<string, string> = { kind: CowKind.Borrowed, value: message };
  throw new ThrownRefusal(new Refusal(error, message2));
}

function refuse2<T>(error: AnyPostgresError, message: string): T {
  "use inline";
  const message2: Cow<string, string> = { kind: CowKind.Owned, value: message };
  throw new ThrownRefusal(new Refusal(error, message2));
}

export const enum PhaseKind {
  Dialing,
  SslRequest,
  /** Until the identity of the server is accepted. */
  TlsHandshake,
  Startup,
  /** In place of `Startup`, on a connection that only carries a CancelRequest. */
  CancelSent,
  Ready,
  Closed,
}
export type Phase =
  | { readonly kind: PhaseKind.Dialing }
  | { readonly kind: PhaseKind.SslRequest; readonly sent: usize }
  | { readonly kind: PhaseKind.TlsHandshake }
  | { readonly kind: PhaseKind.Startup; readonly value: Auth }
  | { readonly kind: PhaseKind.CancelSent }
  | { readonly kind: PhaseKind.Ready; readonly announced: boolean }
  | { readonly kind: PhaseKind.Closed; readonly inSasl: boolean };

const enum AuthKind {
  Pending,
  PasswordSent,
  ScramFirst,
  ScramFinal,
  ScramVerified,
  Ok,
}
type Auth =
  | { readonly kind: AuthKind.Pending }
  | { readonly kind: AuthKind.PasswordSent }
  | { readonly kind: AuthKind.ScramFirst; readonly value: Gc<Ref<ClientFirst>> }
  | { readonly kind: AuthKind.ScramFinal; readonly signature: Bytes; readonly bound: boolean }
  | { readonly kind: AuthKind.ScramVerified; readonly bound: boolean }
  | { readonly kind: AuthKind.Ok };

export class Handshake implements Value {
  constructor(
    public phase: Phase,
    readonly strings: Inline<Pinned<ConnectionStrings>>,
    readonly sslMode: SSLMode,
    readonly channelBinding: ChannelBinding,
  ) {}

  moved(): Handshake {
    return new Handshake(copyPhase(this.phase), this.strings.moved(), this.sslMode, this.channelBinding);
  }

  static new(strings: Pinned<ConnectionStrings>, sslMode: SSLMode, binding: ChannelBinding): Pinned<Handshake> {
    "use inline";
    return new Handshake({ kind: PhaseKind.Dialing }, strings.moved(), sslMode, binding);
  }

  /** Of the login that is under way or was refused. */
  inSasl(this: Pinned<Handshake>): boolean {
    const phase = this.phase;
    if (
      (phase.kind === PhaseKind.Startup &&
        (phase.value.kind === AuthKind.ScramFirst ||
          phase.value.kind === AuthKind.ScramFinal ||
          phase.value.kind === AuthKind.ScramVerified)) ||
      (phase.kind === PhaseKind.Closed && phase.inSasl)
    )
      return true;
    return false;
  }

  /** Writes as much of the SSLRequest as `write` takes. */
  requestTls(this: Pinned<Handshake>, write: (a: Bytes) => usize): void {
    const phase = this.phase;
    let sent: usize;
    if (phase.kind === PhaseKind.Dialing) {
      sent = 0;
    } else {
      if (phase.kind === PhaseKind.SslRequest && phase.sent < 8) sent = phase.sent;
      else return;
    }
    const sent2 = sent + write(SSL_REQUEST.subarray(sent, 8));
    this.phase = { kind: PhaseKind.SslRequest, sent: sent2 } as Phase;
  }

  /** `true`: the TLS handshake comes next, `false`: the first message. */
  onSslReply(this: Pinned<Handshake>, reply: u8): boolean {
    const sslMode = this.sslMode;
    if (this.phase.kind !== PhaseKind.SslRequest) throw new ThrownRefusal(Refusal.from(AnyPostgresError.UnexpectedMessage));
    if (reply === ch("S")) {
      this.phase = { kind: PhaseKind.TlsHandshake } as Phase;
      return true;
    }
    if (reply === ch("N") && (sslMode === SSLMode.Disable || sslMode === SSLMode.Prefer)) return false;
    if (reply === ch("N")) return refuse<boolean>(AnyPostgresError.TLSNotAvailable, "Server does not support SSL");
    throw new ThrownRefusal(Refusal.from(AnyPostgresError.UnexpectedMessage));
  }

  mayStart(this: Pinned<Handshake>): boolean {
    const { phase: x, sslMode: x2 } = this;
    if (
      (x.kind === PhaseKind.Dialing && x2 === SSLMode.Disable) ||
      (x.kind === PhaseKind.SslRequest && (x2 === SSLMode.Disable || x2 === SSLMode.Prefer)) ||
      x.kind === PhaseKind.TlsHandshake
    )
      return true;
    return false;
  }

  sendStartup(this: Pinned<Handshake>, out: Pinned<Buf>): void {
    if (!this.mayStart()) return;
    this.phase = { kind: PhaseKind.Startup, value: { kind: AuthKind.Pending } } as Phase;
    const strings = this.strings;
    const database2 = strings.database();
    const database = database2.length === 0 ? strings.user() : database2;
    const length = lengthReserve(out);
    const all: Lasting<Bytes[]> = [
      reversed(bytesOf32(PROTOCOL_3_0)),
      letters("user\u0000"),
      strings.user(),
      letters("\u0000database\u0000"),
      database,
      CLIENT_ENCODING_UTF8,
      strings.options(),
      letters("\u0000"),
    ];
    for (const part of all) {
      // A startup parameter outranks the server's defaults: `SQL, DMY` would print `03/04/2026`.
      out.add(part);
    }
    lengthEndMessage(length, out.bytes());
  }

  sendCancel(this: Pinned<Handshake>, packet: Bytes, out: Pinned<Buf>): void {
    "use inline";
    if (this.mayStart()) {
      this.phase = { kind: PhaseKind.CancelSent } as Phase;
      out.add(packet);
    }
  }

  /** `true`: it is the first one. */
  onReadyForQuery(this: Pinned<Handshake>): boolean {
    "use inline";
    const phase = this.phase;
    if (phase.kind === PhaseKind.Ready) return false;
    if (phase.kind === PhaseKind.Startup && phase.value.kind === AuthKind.Ok) {
      this.phase = { kind: PhaseKind.Ready, announced: false } as Phase;
      return true;
    }
    throw new ThrownAnyPostgresError(AnyPostgresError.UnexpectedMessage);
  }

  /** `true` once, for a connection that is ready. */
  announce(this: Pinned<Handshake>): boolean {
    "use inline";
    if (this.phase.kind === PhaseKind.Ready) {
      const old = getAnnouncedOfPhase(this.phase);
      this.phase = { kind: PhaseKind.Ready, announced: true } as Phase;
      return !old;
    }
    return false;
  }

  close(this: Pinned<Handshake>): void {
    "use inline";
    const inSasl = this.inSasl();
    this.phase = { kind: PhaseKind.Closed, inSasl } as Phase;
  }

  /** `body`: of an Authentication message. `true`: `out` has the reply. */
  authenticate(this: Pinned<Handshake>, body: Bytes, tls: SSL | null, out: Pinned<Buf>): boolean {
    const phase = this.phase;
    let auth: Auth;
    if (phase.kind === PhaseKind.Startup) {
      auth = phase.value;
    } else if (phase.kind === PhaseKind.Ready) {
      auth = { kind: AuthKind.Ok };
    } else {
      // Nothing has asked for it, and the server may not be the right one.
      throw new ThrownRefusal(Refusal.from(AnyPostgresError.UnexpectedMessage));
    }
    let bytes: [Bytes, Bytes];
    try {
      if (body.length < 4) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessageLength);
      bytes = [body.subarray(0, 4), body.subarray(4)];
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    const [method, data] = bytes;
    const required = this.channelBinding === ChannelBinding.Require;
    const before = out.length;
    const swapped322 = swapped32(load32(method, 0));
    let next: Auth;
    matched: {
      arm4: {
        arm3: {
          arm2: {
            switch (swapped322) {
              case OK:
                if (data.length >= 1) break;
                if (auth.kind === AuthKind.ScramFirst || auth.kind === AuthKind.ScramFinal) {
                  // RFC 5802 §5: the server proves itself first.
                  try {
                    throw new ThrownAnyPostgresError(AnyPostgresError.UnexpectedMessage);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                  break matched;
                }
                if (auth.kind === AuthKind.ScramVerified && auth.bound) {
                  next = { kind: AuthKind.Ok };
                  break matched;
                }
                if (required) {
                  next = refuse<Auth>(
                    AnyPostgresError.ChannelBindingRequired,
                    "channel binding required, but server authenticated client without channel binding",
                  );
                  break matched;
                }
                next = { kind: AuthKind.Ok };
                break matched;
              case KERBEROS_V5:
                if (data.length >= 1) break;
                next = unsupported("Kerberos V5");
                break matched;
              case CLEARTEXT:
                if (data.length >= 1) break;
                if (auth.kind === AuthKind.Pending && required) break arm2;
                if (auth.kind === AuthKind.Pending) {
                  try {
                    message(out, ch("p"), [this.strings.password(), letters("\u0000")]);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                  next = { kind: AuthKind.PasswordSent };
                  break matched;
                }
                break arm3;
              case GSS:
                if (data.length >= 1) break;
                break arm4;
              case SSPI:
                if (data.length >= 1) break;
                next = unsupported("SSPI");
                break matched;
              case GSS_CONTINUE:
                if (data.length === 0) break;
                break arm4;
              case SASL:
                if (data.length === 0) break;
                if (auth.kind === AuthKind.Pending) {
                  const askedForTls = this.sslMode !== SSLMode.Disable;
                  const binding = gs2Choose(data, this.channelBinding, tls, askedForTls);
                  let clientFirst: ClientFirst;
                  try {
                    clientFirst = ClientFirst.send(binding, out);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                  next = { kind: AuthKind.ScramFirst, value: boxed<ClientFirst>(clientFirst) };
                  break matched;
                }
                break arm3;
              case SASL_CONTINUE: {
                if (data.length === 0) break;
                let serverFirst: ServerFirst;
                try {
                  serverFirst = ServerFirst.parse(data);
                } catch (e) {
                  if (!(e instanceof ThrownAnyPostgresError)) throw e;
                  throw new ThrownRefusal(Refusal.from(e.error));
                }
                if (auth.kind !== AuthKind.ScramFirst) {
                  try {
                    throw new ThrownAnyPostgresError(AnyPostgresError.UnexpectedMessage);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                }
                const clientFirst = auth.value;
                next = clientFirst.value.prove(serverFirst, this.strings.scramPassword(), out);
                break matched;
              }
              case SASL_FINAL:
                if (data.length === 0) break;
                if (auth.kind === AuthKind.ScramFinal) {
                  const signature = auth.signature;
                  const bound = auth.bound;
                  const expected = pinned(encodeAlloc(signature));
                  // After `v=`.
                  done2: {
                    if (2 <= data.length) {
                      const sent = data.subarray(2);
                      if (constantTimeEq(expected.bytes(), sent)) {
                        next = { kind: AuthKind.ScramVerified, bound };
                        break done2;
                      }
                    }
                    next = refuse<Auth>(AnyPostgresError.SASL_SIGNATURE_MISMATCH, "The server did not return the correct signature");
                  }
                  break matched;
                }
                break arm3;
              case MD5_HASH:
                if (data.length !== 4) {
                  try {
                    throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessageLength);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                  break matched;
                }
                if (auth.kind === AuthKind.Pending && required) break arm2;
                if (auth.kind === AuthKind.Pending) {
                  const inner = md5Hex(this.strings.password(), this.strings.user());
                  const outer = md5Hex(bytesOf(inner), data);
                  try {
                    message(out, ch("p"), [letters("md5"), bytesOf(outer), letters("\u0000")]);
                  } catch (e) {
                    if (!(e instanceof ThrownAnyPostgresError)) throw e;
                    throw new ThrownRefusal(Refusal.from(e.error));
                  }
                  next = { kind: AuthKind.PasswordSent };
                  break matched;
                }
                break arm3;
              default:
                next = refuse<Auth>(AnyPostgresError.UNKNOWN_AUTHENTICATION_METHOD, "Unknown authentication method");
                break matched;
            }
            try {
              throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessageLength);
            } catch (e) {
              if (!(e instanceof ThrownAnyPostgresError)) throw e;
              throw new ThrownRefusal(Refusal.from(e.error));
            }
            break matched;
          }
          next = refuse<Auth>(
            AnyPostgresError.ChannelBindingRequired,
            "channel binding required but not supported by server's authentication request",
          );
          break matched;
        }
        try {
          throw new ThrownAnyPostgresError(AnyPostgresError.UnexpectedMessage);
        } catch (e) {
          if (!(e instanceof ThrownAnyPostgresError)) throw e;
          throw new ThrownRefusal(Refusal.from(e.error));
        }
        break matched;
      }
      next = unsupported("GSSAPI");
    }
    if (this.phase.kind === PhaseKind.Startup) this.phase = { kind: PhaseKind.Startup, value: copyAuth(next) } as Phase;
    return out.length !== before;
  }
}

function unsupported(method: string): Auth {
  "use inline";
  const message = `${method} authentication is not supported`;
  return refuse2<Auth>(AnyPostgresError.UNSUPPORTED_AUTHENTICATION_METHOD, message);
}

function md5Hex(first: Bytes, second: Bytes): string {
  const digest = zeros(16);
  let md5 = md5Init();
  md5 = md5Update(md5, first);
  md5 = md5Update(md5, second);
  md5 = md5Final(md5, digest);
  return bytesToHexLowerString(digest);
}

/** The channel binding flag of the GS2 header (RFC 5802 §7). */
const enum Gs2Kind {
  /** The client does not do channel binding. */
  N,
  /** The client does, and thinks the server does not. A server that does refuses this. */
  Y,
  TlsServerEndPoint,
}
type Gs2 =
  { readonly kind: Gs2Kind.N } | { readonly kind: Gs2Kind.Y } | { readonly kind: Gs2Kind.TlsServerEndPoint; readonly value: Pinned<Buf> };

/** As libpq's `pg_SASL_init`, with its messages. */
function gs2Choose(mechanisms: Bytes, binding: ChannelBinding, tls: SSL | null, askedForTls: boolean): Gs2 {
  const offers = (name: Bytes): boolean => {
    const iterator = split(mechanisms, letters("\u0000"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isSame(next, name)) {
        found = true;
        break;
      }
    }
    return found;
  };
  const plus = offers(letters("SCRAM-SHA-256-PLUS")) && binding !== ChannelBinding.Disable;
  const required = binding === ChannelBinding.Require;
  if (tls === null && required) return refuse<Gs2>(AnyPostgresError.ChannelBindingRequired, "channel binding required, but SSL not in use");
  if (tls === null && plus && askedForTls)
    return refuse<Gs2>(
      AnyPostgresError.ChannelBindingFailed,
      'server offered SCRAM-SHA-256-PLUS authentication over a non-SSL connection. channelBinding: "disable" connects without channel binding',
    );
  if (tls !== null && plus) {
    // No fallback: who terminates TLS picks the certificate, and `n` is never refused.
    const hash = zeros(64);
    const certificate = tls.peerLeafCertificate();
    const len = certificate !== null ? x509TlsServerEndPointHash(certificate, hash) : null;
    if (len !== null) return { kind: Gs2Kind.TlsServerEndPoint, value: pinned(Buf.of(hash.subarray(0, len))) };
    // Something took TLS off. Unlike libpq, not if it was never asked for: a proxy may speak TLS for us.
    return refuse<Gs2>(
      AnyPostgresError.ChannelBindingFailed,
      "could not get the hash of the server's certificate for channel binding: its signature algorithm doesn't specify a digest. Pass channelBinding: \"disable\" to connect without channel binding",
    );
  }
  if (tls !== null && required)
    return refuse<Gs2>(
      AnyPostgresError.ChannelBindingRequired,
      "channel binding is required, but server did not offer an authentication method that supports channel binding",
    );
  if (!offers(letters("SCRAM-SHA-256")))
    return refuse<Gs2>(AnyPostgresError.SASLNoKnownMechanism, "none of the server's SASL authentication mechanisms are supported");
  if (tls !== null && binding === ChannelBinding.Prefer) return { kind: Gs2Kind.Y };
  return { kind: Gs2Kind.N };
}

/** The mechanism, the header and the channel binding data. */
function gs2Parts(self: Gs2): [Bytes, Bytes, Bytes] {
  "use inline";
  switch (self.kind) {
    case Gs2Kind.N:
      return [letters("SCRAM-SHA-256"), letters("n,,"), NOTHING];
    case Gs2Kind.Y:
      return [letters("SCRAM-SHA-256"), letters("y,,"), NOTHING];
    case Gs2Kind.TlsServerEndPoint: {
      const hash = self.value;
      return [letters("SCRAM-SHA-256-PLUS"), letters("p=tls-server-end-point,,"), hash.bytes()];
    }
  }
}

class ServerFirst implements Value {
  constructor(
    readonly nonce: Bytes,
    readonly salt: Bytes,
    readonly iterations: Bytes,
  ) {}

  static parse(message: Bytes): ServerFirst {
    let r: Bytes | null = null;
    let s: Bytes | null = null;
    let i: Bytes | null = null;
    const iterator = split(message, letters(","));
    for (let item = iterator.iteratorNext(); item !== null; item = iterator.iteratorNext()) {
      // RFC 5802 §5.1: a mandatory extension, and this client knows none.
      if (item.length >= 2 && item[0] === ch("m") && item[1] === ch("=")) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      if (!(item.length === 0 || item.length === 1 || item.length === 2)) {
        if (item.length >= 2 && item[0] === ch("r")) r = item.subarray(2);
        else if (item.length >= 2 && item[0] === ch("s")) s = item.subarray(2);
        else if (item.length >= 2 && item[0] === ch("i")) i = item.subarray(2);
      }
    }
    if (r === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    if (s === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    if (i === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
    return new ServerFirst(r, s, i);
  }
}

class ClientFirst implements Value {
  constructor(
    readonly nonce: Pinned<Buf>,
    readonly binding: Gs2,
  ) {}

  static send(binding: Gs2, out: Pinned<Buf>): ClientFirst {
    const random = zeros(18);
    randBytes(random);
    const nonce = pinned(encodeAlloc(random));
    const [mechanism, header] = gs2Parts(binding);
    const data = pinned(concat(header, letters("n=*,r="), nonce.bytes()));
    const length = reversed(bytesOf32(data.length >>> 0));
    message(out, ch("p"), [mechanism, letters("\u0000"), length, data.bytes()]);
    return new ClientFirst(nonce, binding);
  }

  prove(server: ServerFirst, password: Bytes, out: Pinned<Buf>): Auth {
    // RFC 5802 §5.1
    if (!startsWith(server.nonce, this.nonce.bytes())) {
      try {
        throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        throw new ThrownRefusal(Refusal.from(e.error));
      }
    }
    let iterations: u32;
    try {
      try {
        iterations = parseInt(server.iterations, 10, u32TryFromTryFrom, u32TryFromWide);
      } catch (e) {
        if (!(e instanceof ThrownParseIntError)) throw e;
        throw new ThrownAnyPostgresError(AnyPostgresError.InvalidCharacter);
      }
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    // The minimum is RFC 7677 §4's. The maximum keeps a server from burning the CPU.
    if (!(iterations >= 0x1000 && iterations <= 0x989680)) {
      refuse2<never>(
        AnyPostgresError.SASLIterationCountOutOfRange,
        `SCRAM-SHA-256 iteration count ${iterations} is out of range: it must be between 4096 and 10000000`,
      );
    }
    if (server.salt.length > 0x800) {
      try {
        throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        throw new ThrownRefusal(Refusal.from(e.error));
      }
    }
    let salt: Pinned<Buf>;
    try {
      salt = decodeAlloc(server.salt);
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    if (!(salt.length >= 1 && salt.length <= 0x400)) {
      try {
        throw new ThrownAnyPostgresError(AnyPostgresError.InvalidMessage);
      } catch (e) {
        if (!(e instanceof ThrownAnyPostgresError)) throw e;
        throw new ThrownRefusal(Refusal.from(e.error));
      }
    }
    let salted: Bytes;
    try {
      const pbkdf22 = pbkdf2(password, salt.bytes(), iterations);
      if (pbkdf22 === null) throw new ThrownAnyPostgresError(AnyPostgresError.PBKDFD2);
      salted = pbkdf22;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    const [, header, hash] = gs2Parts(this.binding);
    const binding = pinned(encodeAlloc(concat(header, hash).bytes()));
    const c = binding.bytes();
    const clientNonce = this.nonce.bytes();
    const { nonce: r, salt: s, iterations: i } = server;
    const authMessage = `n=*,r=${asUtf8(clientNonce)},r=${asUtf8(r)},s=${asUtf8(s)},i=${asUtf8(i)},c=${asUtf8(c)},r=${asUtf8(r)}`;
    let serverKey: Bytes;
    try {
      const saltedHmac = hmac(salted, letters("Server Key"));
      if (saltedHmac === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidServerKey);
      serverKey = saltedHmac;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    let signature: Bytes;
    try {
      const serverKeyHmac = hmac(serverKey, bytesOf(authMessage));
      if (serverKeyHmac === null) throw new ThrownAnyPostgresError(AnyPostgresError.InvalidServerSignature);
      signature = serverKeyHmac;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    let proof2: Bytes;
    try {
      const saltedHmac = hmac(salted, letters("Client Key"));
      if (saltedHmac === null) throw new ThrownAnyPostgresError(AnyPostgresError.OutOfMemory);
      proof2 = saltedHmac;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    const storedKey = zeros(32);
    sha256Hash(proof2, storedKey);
    let clientSignature: Bytes;
    try {
      const storedKeyHmac = hmac(storedKey, bytesOf(authMessage));
      if (storedKeyHmac === null) throw new ThrownAnyPostgresError(AnyPostgresError.OutOfMemory);
      clientSignature = storedKeyHmac;
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    for (let i2 = 0; i2 < 32; i2++) {
      const signature = clientSignature[i2];
      proof2[i2] ^= signature;
    }
    const clientFinal = `c=${asUtf8(c)},r=${asUtf8(r)},p=`;
    const proof = pinned(encodeAlloc(proof2));
    try {
      message(out, ch("p"), [bytesOf(clientFinal), proof.bytes()]);
    } catch (e) {
      if (!(e instanceof ThrownAnyPostgresError)) throw e;
      throw new ThrownRefusal(Refusal.from(e.error));
    }
    const binding2 = this.binding;
    return { kind: AuthKind.ScramFinal, signature: kept(signature), bound: binding2.kind === Gs2Kind.TlsServerEndPoint };
  }
}

function hmac(key: Bytes, data: Bytes): Bytes | null {
  "use inline";
  const out = zeros(64);
  const digest = generate(key, data, Algorithm.Sha256, out);
  if (digest === null) return null;
  return digest.length === 32 ? kept(digest) : null;
}

function pbkdf2(password: Bytes, salt: Bytes, iterations: u32): Bytes | null {
  "use inline";
  const out = zeros(32);
  const digest = EVP_sha256();
  return pbkdf2Hmac(password, salt, iterations, digest, out) ? kept(out) : null;
}

export class ThrownRefusal {
  constructor(readonly error: Refusal) {}
}
