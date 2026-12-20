// Shared wire-protocol frame builders for the SQL fault-injection tests.
// Every Postgres / MySQL protocol message the mock servers emit is built
// here so there is exactly one byte-layout to keep in sync with the spec.
// Fault-injection tests import from this module instead of inlining
// Buffer.alloc / writeInt32BE sequences.

import { createHash, createHmac, pbkdf2Sync, randomBytes, X509Certificate } from "node:crypto";
import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import { untilRefused } from "../../_util/until-refused";

// ---------------------------------------------------------------------------
// Server helpers shared by every fault-injection test.
// ---------------------------------------------------------------------------

/**
 * Start a TCP server on `host` (127.0.0.1 unless given) with an ephemeral port. A mock that has to be dialed as
 * "localhost" listens on "::": the client tries ::1 first, and somebody else may hold the same port number there.
 */
export async function listeningServer(
  onSocket: (socket: net.Socket) => void,
  host = "127.0.0.1",
): Promise<{ port: number; server: net.Server }> {
  const server = net.createServer(onSocket);
  server.listen(0, host);
  await once(server, "listening");
  return { port: (server.address() as net.AddressInfo).port, server };
}

/**
 * What was written to a loopback socket of this process before the call has been read when it resolves: a read that
 * is due is done in the next turn of the event loop, and to open and close a connection takes more than one.
 */
export async function loopbackFence(): Promise<void> {
  const { port, server } = await listeningServer(socket => void socket.on("error", () => {}));
  const socket = net.connect(port, "127.0.0.1", () => socket.end());
  await once(socket, "close");
  server.close();
}

/**
 * All that a program writes to `stream`. Once `marker` is in it, and the program has had the time to end if nothing
 * keeps it alive, `then` runs.
 */
export async function outputAround(
  stream: ReadableStream<Uint8Array>,
  marker: string,
  then: () => unknown,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  let ran = false;
  for (;;) {
    if (!ran && output.includes(marker)) {
      ran = true;
      // A program with an empty event loop is gone in fewer turns of it than these take.
      for (let turn = 0; turn < 20; turn++) await loopbackFence();
      await then();
    }
    const { value, done } = await reader.read();
    if (done) return output + decoder.decode();
    output += decoder.decode(value, { stream: true });
  }
}

const heldPorts: net.Socket[] = [];

/**
 * A port with nothing listening on it. The accepted end of a connection that stays open has it, so no other server is
 * given it. It is not the port of the connecting end: the system may give that one to the client that dials it, which
 * is then connected to itself.
 */
export async function closedPort(): Promise<number> {
  const accepted = Promise.withResolvers<net.Socket>();
  const { port, server } = await listeningServer(accepted.resolve);
  const holder = net.connect(port, "127.0.0.1");
  const [peer] = await Promise.all([accepted.promise, once(holder, "connect")]);
  server.unref();
  server.close();
  for (const socket of [holder, peer]) heldPorts.push(socket.on("error", () => {}).unref());
  await untilRefused(port);
  return port;
}

/**
 * A server that accepts the TCP connection and then never writes a byte, so the
 * client stays mid-handshake until it gives up or is forced closed. `accepted`
 * resolves once the first connection has been accepted.
 */
export async function neverAnsweringServer(): Promise<{ port: number; server: net.Server; accepted: Promise<void> }> {
  const first = Promise.withResolvers<void>();
  const { port, server } = await listeningServer(socket => {
    socket.unref();
    first.resolve();
  });
  server.unref();
  return { port, server, accepted: first.promise };
}

// ---------------------------------------------------------------------------
// PostgreSQL frontend/backend protocol — https://www.postgresql.org/docs/current/protocol-message-formats.html
// ---------------------------------------------------------------------------

// PostgreSQL FE/BE protocol §55.4: Int16 / Int32 are network-order (big-endian) signed integers; String is NUL-terminated.
export function pgInt32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n, 0);
  return b;
}
export function pgCString(s: string): Buffer {
  return Buffer.concat([Buffer.from(s, "utf-8"), Buffer.from([0])]);
}

// PostgreSQL FE/BE protocol §55.2.1 SSLRequest: Int32(8) Int32(80877103)
export function pgSSLRequest(): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeInt32BE(8, 0);
  buf.writeInt32BE(80877103, 4); // 0x04d2162f
  return buf;
}

// PostgreSQL FE/BE protocol §55.2.1 SSLRequest response: Byte1('S' = willing, 'N' = unwilling)
export function pgSSLResponse(answer: "S" | "N"): Buffer {
  return Buffer.from(answer, "latin1");
}

// PostgreSQL FE/BE protocol §55.7 CancelRequest: Int32(16) Int32(80877102) Int32(pid) Int32(secret)
export function pgCancelRequest(processId: number, secretKey: number): Buffer {
  return Buffer.concat([pgInt32(16), pgInt32(80877102), pgInt32(processId), pgInt32(secretKey)]);
}

// PostgreSQL FE/BE protocol §55.7 StartupMessage: Int32(len) Int32(196608) (String(name) String(value))* Byte1(0)
/** The parameters of a frontend StartupMessage and the bytes after it; null until `buffered` holds the whole message. */
export function pgParseStartupMessage<T extends ArrayBufferLike>(
  buffered: Buffer<T>,
): { params: Record<string, string>; rest: Buffer<T> } | null {
  if (buffered.length < 8 || buffered.length < buffered.readInt32BE(0)) return null;
  const len = buffered.readInt32BE(0);
  const words = buffered.toString("utf-8", 8, len - 2).split("\0");
  const params: Record<string, string> = {};
  for (let i = 0; i + 1 < words.length; i += 2) params[words[i]] = words[i + 1];
  return { params, rest: buffered.subarray(len) };
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationOk: Byte1('R') Int32(8) Int32(0)
export function pgAuthenticationOk(): Buffer {
  const buf = Buffer.alloc(9);
  buf.write("R", 0);
  buf.writeInt32BE(8, 1);
  buf.writeInt32BE(0, 5);
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationCleartextPassword: Byte1('R') Int32(8) Int32(3)
export function pgAuthenticationCleartextPassword(): Buffer {
  const buf = Buffer.alloc(9);
  buf.write("R", 0);
  buf.writeInt32BE(8, 1);
  buf.writeInt32BE(3, 5);
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationMD5Password: Byte1('R') Int32(12) Int32(5) Byte4(salt)
export function pgAuthenticationMD5Password(salt: Buffer = Buffer.alloc(4, 0x61)): Buffer {
  const buf = Buffer.alloc(13);
  buf.write("R", 0);
  buf.writeInt32BE(12, 1);
  buf.writeInt32BE(5, 5);
  salt.copy(buf, 9);
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationSASL: Byte1('R') Int32(len) Int32(10) (String mechanism)* Byte1(0)
export function pgAuthenticationSASL(mechanisms: string[] = ["SCRAM-SHA-256"]): Buffer {
  const body = Buffer.concat([pgInt32(10), ...mechanisms.map(m => pgCString(m)), Buffer.from([0])]);
  return pgRaw("R", body);
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationSASLContinue: Byte1('R') Int32(len) Int32(11) Byte[n](server-first-message)
export function pgAuthenticationSASLContinue(serverFirstMessage: string): Buffer {
  return pgRaw("R", Buffer.concat([pgInt32(11), Buffer.from(serverFirstMessage, "utf-8")]));
}

// PostgreSQL FE/BE protocol §55.7 AuthenticationSASLFinal: Byte1('R') Int32(len) Int32(12) Byte[n](server-final-message)
export function pgAuthenticationSASLFinal(serverFinalMessage: string): Buffer {
  return pgRaw("R", Buffer.concat([pgInt32(12), Buffer.from(serverFinalMessage, "utf-8")]));
}

// PostgreSQL FE/BE protocol §55.7 SASLInitialResponse (frontend 'p') body: String(mechanism) Int32(len | -1) Byte[len](client-first-message)
export function pgParseSASLInitialResponse(body: Buffer): { mechanism: string; clientFirstMessage: string } {
  const end = body.indexOf(0);
  const len = Math.max(0, body.readInt32BE(end + 1));
  return {
    mechanism: body.toString("utf-8", 0, end),
    clientFirstMessage: body.toString("utf-8", end + 5, end + 5 + len),
  };
}

// PostgreSQL FE/BE protocol §55.7 ParameterStatus: Byte1('S') Int32(len) String(name) String(value)
export function pgParameterStatus(name: string, value: string): Buffer {
  return pgRaw("S", Buffer.concat([pgCString(name), pgCString(value)]));
}

// PostgreSQL FE/BE protocol §55.7 BackendKeyData: Byte1('K') Int32(12) Int32(pid) Int32(secret)
export function pgBackendKeyData(processId: number, secretKey: number): Buffer {
  return pgRaw("K", Buffer.concat([pgInt32(processId), pgInt32(secretKey)]));
}

// PostgreSQL FE/BE protocol §55.7 ReadyForQuery: Byte1('Z') Int32(5) Byte1(status)
export function pgReadyForQuery(status: "I" | "T" | "E" = "I"): Buffer {
  const buf = Buffer.alloc(6);
  buf.write("Z", 0);
  buf.writeInt32BE(5, 1);
  buf.write(status, 5);
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 ErrorResponse: Byte1('E') Int32(len) (Byte1 field-code, String value)* Byte1(0)
export function pgErrorResponse(fields: { S: string; C: string; M: string; [k: string]: string }): Buffer {
  const entries = Object.entries(fields);
  let len = 4; // Int32 length itself
  for (const [, v] of entries) len += 1 + Buffer.byteLength(v) + 1; // code + value + NUL
  len += 1; // terminating NUL
  const buf = Buffer.alloc(1 + len);
  let o = 0;
  buf.write("E", o++);
  buf.writeInt32BE(len, o);
  o += 4;
  for (const [k, v] of entries) {
    buf.write(k, o++);
    o += buf.write(v, o);
    buf[o++] = 0;
  }
  buf[o] = 0;
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 NotificationResponse: Byte1('A') Int32(len) Int32(pid) String(channel) String(payload)
export function pgNotificationResponse(pid: number, channel: string, payload: string): Buffer {
  return pgRaw("A", Buffer.concat([pgInt32(pid), pgCString(channel), pgCString(payload)]));
}

// PostgreSQL FE/BE protocol §55.7 generic backend message: Byte1(type) Int32(len = 4 + body.length) body
// Low-level escape hatch for fault-injection tests that need a deliberately malformed body,
// or (via `declaredLength`) a length field that lies about the body it precedes.
export function pgRaw(type: string, body: Buffer, declaredLength: number = body.length + 4): Buffer {
  const buf = Buffer.alloc(5 + body.length);
  buf.write(type, 0);
  buf.writeInt32BE(declaredLength, 1);
  body.copy(buf, 5);
  return buf;
}

// PostgreSQL FE/BE protocol §55.7 CommandComplete: Byte1('C') Int32(len) String(tag)
export function pgCommandComplete(tag: string): Buffer {
  return pgRaw("C", Buffer.concat([Buffer.from(tag), Buffer.from([0])]));
}

export type PgRowDescriptionColumn = {
  name: string;
  tableOid?: number;
  columnAttr?: number;
  typeOid: number;
  typeSize?: number;
  typeModifier?: number;
  /** 0 = text, 1 = binary */
  format?: 0 | 1;
};

// PostgreSQL FE/BE protocol §55.7 RowDescription: Byte1('T') Int32(len) Int16(nfields)
//   per field: String(name) Int32(tableOid) Int16(colAttr) Int32(typeOid) Int16(typeSize) Int32(typeMod) Int16(format)
export function pgRowDescription(cols: PgRowDescriptionColumn[]): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)];
  parts[0].writeInt16BE(cols.length, 0);
  for (const c of cols) {
    const name = Buffer.concat([Buffer.from(c.name), Buffer.from([0])]);
    const meta = Buffer.alloc(18);
    meta.writeInt32BE(c.tableOid ?? 0, 0);
    meta.writeInt16BE(c.columnAttr ?? 0, 4);
    meta.writeInt32BE(c.typeOid, 6);
    meta.writeInt16BE(c.typeSize ?? -1, 10);
    meta.writeInt32BE(c.typeModifier ?? -1, 12);
    meta.writeInt16BE(c.format ?? 0, 16);
    parts.push(name, meta);
  }
  return pgRaw("T", Buffer.concat(parts));
}

// PostgreSQL FE/BE protocol §55.7 CopyInResponse ('G'), CopyOutResponse ('H'), CopyBothResponse ('W'):
//   Byte1(type) Int32(len) Int8(overall format) Int16(ncols) Int16[ncols](per-column format)
function pgCopyResponse(type: "G" | "H" | "W", formats: (0 | 1)[], overallFormat: 0 | 1): Buffer {
  return pgRaw(type, Buffer.concat([Buffer.from([overallFormat]), pgInt16List(formats)]));
}
export function pgCopyInResponse(formats: (0 | 1)[], overallFormat: 0 | 1 = 0): Buffer {
  return pgCopyResponse("G", formats, overallFormat);
}
export function pgCopyOutResponse(formats: (0 | 1)[], overallFormat: 0 | 1 = 0): Buffer {
  return pgCopyResponse("H", formats, overallFormat);
}
export function pgCopyBothResponse(formats: (0 | 1)[], overallFormat: 0 | 1 = 0): Buffer {
  return pgCopyResponse("W", formats, overallFormat);
}

// PostgreSQL FE/BE protocol §55.7 CopyData: Byte1('d') Int32(len) Byte[n](data)
export function pgCopyData(data: Buffer): Buffer {
  return pgRaw("d", data);
}

// PostgreSQL FE/BE protocol §55.7 CopyDone: Byte1('c') Int32(4)
export function pgCopyDone(): Buffer {
  return pgRaw("c", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 ParseComplete: Byte1('1') Int32(4)
export function pgParseComplete(): Buffer {
  return pgRaw("1", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 BindComplete: Byte1('2') Int32(4)
export function pgBindComplete(): Buffer {
  return pgRaw("2", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 CloseComplete: Byte1('3') Int32(4)
export function pgCloseComplete(): Buffer {
  return pgRaw("3", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 NoData: Byte1('n') Int32(4)
export function pgNoData(): Buffer {
  return pgRaw("n", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 ParameterDescription: Byte1('t') Int32(len) Int16(nparams) Int32[nparams](typeOid)
export function pgParameterDescription(typeOids: number[]): Buffer {
  const body = Buffer.alloc(2 + 4 * typeOids.length);
  body.writeInt16BE(typeOids.length, 0);
  for (let i = 0; i < typeOids.length; i++) body.writeInt32BE(typeOids[i], 2 + 4 * i);
  return pgRaw("t", body);
}

/**
 * Drain complete PostgreSQL frontend messages from `buffered`, calling
 * onMessage(type, body) for each; returns the leftover bytes. The very first
 * frontend message (StartupMessage) has no type byte: feed it separately.
 */
export function pgReadFrontendMessages<T extends ArrayBufferLike>(
  buffered: Buffer<T>,
  onMessage: (type: number, body: Buffer) => void,
): Buffer<T> {
  while (buffered.length >= 5) {
    const len = buffered.readInt32BE(1);
    if (buffered.length < 1 + len) break;
    onMessage(buffered[0], buffered.subarray(5, 1 + len));
    buffered = buffered.subarray(1 + len);
  }
  return buffered;
}

/** The parameter values of a frontend Bind message body, for a mock that answers with what was bound. */
export function pgBindParameters(body: Buffer): (Buffer | null)[] {
  return pgDecodeBind(body).params;
}

// Frontend messages as a client writes them. The mocks only read these; the builders let a test state the exact
// bytes it expects on the wire.

function pgInt16List(values: number[]): Buffer {
  const b = Buffer.alloc(2 + 2 * values.length);
  b.writeInt16BE(values.length, 0);
  for (let i = 0; i < values.length; i++) b.writeInt16BE(values[i], 2 + 2 * i);
  return b;
}

// PostgreSQL FE/BE protocol §55.7 Parse: Byte1('P') Int32(len) String(statement) String(query) Int16(nparams) Int32[nparams](typeOid)
export function pgParse(statement: string, query: string, typeOids: number[] = []): Buffer {
  const oids = Buffer.alloc(2 + 4 * typeOids.length);
  oids.writeInt16BE(typeOids.length, 0);
  for (let i = 0; i < typeOids.length; i++) oids.writeInt32BE(typeOids[i], 2 + 4 * i);
  return pgRaw("P", Buffer.concat([pgCString(statement), pgCString(query), oids]));
}

// PostgreSQL FE/BE protocol §55.7 Describe: Byte1('D') Int32(len) Byte1('S' = statement | 'P' = portal) String(name)
export function pgDescribe(kind: "S" | "P", name: string): Buffer {
  return pgRaw("D", Buffer.concat([Buffer.from(kind, "latin1"), pgCString(name)]));
}

export type PgBindFrame = {
  portal?: string;
  statement: string;
  /** One format code per parameter: 0 = text, 1 = binary. */
  paramFormats: (0 | 1)[];
  /** One value per parameter, already encoded; null is SQL NULL (length -1, no bytes). */
  params: (Buffer | null)[];
  /** Empty = every result column in text. Otherwise one code per column. */
  resultFormats: (0 | 1)[];
};

// PostgreSQL FE/BE protocol §55.7 Bind: Byte1('B') Int32(len) String(portal) String(statement) Int16(nformats) Int16[nformats]
//   Int16(nparams) per param: Int32(byteLen | -1) Byte[len], Int16(nresultformats) Int16[nresultformats]
export function pgBind(bind: PgBindFrame): Buffer {
  const count = Buffer.alloc(2);
  count.writeInt16BE(bind.params.length, 0);
  const values = bind.params.flatMap(p => (p === null ? [pgInt32(-1)] : [pgInt32(p.length), p]));
  return pgRaw(
    "B",
    Buffer.concat([
      pgCString(bind.portal ?? ""),
      pgCString(bind.statement),
      pgInt16List(bind.paramFormats),
      count,
      ...values,
      pgInt16List(bind.resultFormats),
    ]),
  );
}

/** The inverse of pgBind, from a message body as pgReadFrontendMessages hands it out. The format codes are as sent. */
export function pgDecodeBind(body: Buffer): Required<PgBindFrame> {
  let o = 0;
  const cstring = () => {
    const end = body.indexOf(0, o);
    const s = body.toString("utf-8", o, end);
    o = end + 1;
    return s;
  };
  const formats = () => {
    const codes = Array.from({ length: body.readUInt16BE(o) }, (_, i) => body.readInt16BE(o + 2 + 2 * i) as 0 | 1);
    o += 2 + 2 * codes.length;
    return codes;
  };
  const portal = cstring();
  const statement = cstring();
  const paramFormats = formats();
  const params: (Buffer | null)[] = [];
  const count = body.readUInt16BE(o);
  o += 2;
  for (let i = 0; i < count; i++) {
    const len = body.readInt32BE(o);
    o += 4;
    params.push(len < 0 ? null : body.subarray(o, o + len));
    if (len > 0) o += len;
  }
  return { portal, statement, paramFormats, params, resultFormats: formats() };
}

// PostgreSQL FE/BE protocol §55.7 Execute: Byte1('E') Int32(len) String(portal) Int32(maxRows, 0 = no limit)
export function pgExecute(portal: string = "", maxRows: number = 0): Buffer {
  return pgRaw("E", Buffer.concat([pgCString(portal), pgInt32(maxRows)]));
}

// PostgreSQL FE/BE protocol §55.7 Sync: Byte1('S') Int32(4)
export function pgSync(): Buffer {
  return pgRaw("S", Buffer.alloc(0));
}

// PostgreSQL FE/BE protocol §55.7 DataRow: Byte1('D') Int32(len) Int16(ncols) per col: Int32(byteLen | -1) Byte[len]
export function pgDataRow(cols: (Buffer | null)[]): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)];
  parts[0].writeInt16BE(cols.length, 0);
  for (const c of cols) {
    const hdr = Buffer.alloc(4);
    if (c === null) {
      hdr.writeInt32BE(-1, 0);
      parts.push(hdr);
    } else {
      hdr.writeInt32BE(c.length, 0);
      parts.push(hdr, c);
    }
  }
  return pgRaw("D", Buffer.concat(parts));
}

/** Minimal Postgres mock: on the startup packet, reply AuthenticationOk + ReadyForQuery. */
export async function pgMinimalReadyServer(): Promise<{ port: number; server: net.Server }> {
  return listeningServer(socket => {
    socket.once("data", () => {
      socket.write(Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]));
    });
  });
}

/** In a `pgMockServer` reply: the mock keeps back every later frame of that connection until `release()`. */
export const pgHold = Symbol("pgHold");

/**
 * Postgres mock that answers the StartupMessage with AuthenticationOk +
 * ReadyForQuery and then hands every complete frontend message (type as a
 * one-char string, e.g. "P", "B", "E", "S", "Q", "X") to `respond`; whatever it
 * returns is written back in order after the whole chunk has been parsed.
 * A reply can stop part-way with `pgHold`; `release()` sends what was kept back.
 * `held()` resolves when the client has read what came before the `pgHold`.
 */
export async function pgMockServer(
  respond: (type: string, body: Buffer, socket: net.Socket) => Buffer | (Buffer | typeof pgHold)[] | void,
): Promise<{ port: number; server: net.Server; held(): Promise<void>; release(): void }> {
  const releases = new Set<() => void>();
  let holding = Promise.withResolvers<void>();
  const { port, server } = await listeningServer(socket => {
    let buffered = Buffer.alloc(0);
    let startup = true;
    let held: Buffer[] | undefined;
    const release = () => {
      if (held?.length) socket.write(Buffer.concat(held));
      held = undefined;
    };
    releases.add(release);
    socket.on("close", () => releases.delete(release));
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const out: Buffer[] = [];
      if (startup) {
        if (buffered.length < 4 || buffered.length < buffered.readInt32BE(0)) return;
        buffered = buffered.subarray(buffered.readInt32BE(0));
        startup = false;
        out.push(pgAuthenticationOk(), pgReadyForQuery());
      }
      buffered = pgReadFrontendMessages(buffered, (type, body) => {
        const reply = respond(String.fromCharCode(type), body, socket);
        if (!reply) return;
        for (const frame of Array.isArray(reply) ? reply : [reply]) {
          if (frame === pgHold) held ??= [];
          else (held ?? out).push(frame);
        }
      });
      if (out.length) socket.write(Buffer.concat(out));
      if (held && out.length) holding.resolve();
    });
    socket.on("error", () => {});
  });
  return {
    port,
    server,
    held: () => holding.promise.then(loopbackFence),
    release() {
      holding = Promise.withResolvers();
      releases.forEach(release => release());
    },
  };
}

export type PgScramExchange = {
  startup: Record<string, string>;
  /** null when the client never sent a SASLInitialResponse. */
  initial: { mechanism: string; clientFirstMessage: string } | null;
  /** The client-final-message; null when the client never sent one. */
  clientFinal: string | null;
  /** Whether the proof and the channel binding verified; null when the client never sent them. */
  proofOk: boolean | null;
};

const hmacSha256 = (key: Buffer, data: string) => createHmac("sha256", key).update(data).digest();

/**
 * Postgres mock that runs the server side of SCRAM-SHA-256 and SCRAM-SHA-256-PLUS (RFC 5802, RFC 7677, the
 * tls-server-end-point binding of RFC 5929), then answers AuthenticationOk + ReadyForQuery, or 28P01.
 * `exchanges` gets one entry per StartupMessage. A simple query gets an empty result.
 */
export async function pgScramServer(options: {
  /** What the role's verifier was made from: the password after the server's SASLprep. */
  password: string;
  /** `i=` of the server-first-message. PBKDF2 only runs once a proof arrives. */
  iterations?: number;
  mechanisms?: string[];
  /**
   * Answer SSLRequest with 'S' and go on over TLS. Without it the answer is 'N'.
   * `digest`: what RFC 5929 §4.1 hashes this certificate with, when it is not SHA-256.
   */
  tls?: { key: string; cert: string; digest?: string };
  /** Sent in place of AuthenticationSASL (md5, cleartext, ...); the password message that comes back is accepted. */
  first?: Buffer;
  /** Appended to the server-first-message, e.g. ",m=ext". */
  serverFirstExtra?: string;
  /** What the nth connection gets for its first message in place of a login. The connection ends with it. */
  instead?: (nth: number) => Buffer | undefined;
}): Promise<{ port: number; exchanges: PgScramExchange[]; [Symbol.asyncDispose](): Promise<void> }> {
  const { password, iterations = 4096, mechanisms = ["SCRAM-SHA-256"], serverFirstExtra = "" } = options;
  const salt = randomBytes(16);
  let saltedPassword: Buffer | undefined;
  const certificateHash = options.tls
    ? createHash(options.tls.digest ?? "sha256")
        .update(new X509Certificate(options.tls.cert).raw)
        .digest()
    : Buffer.alloc(0);
  const exchanges: PgScramExchange[] = [];
  const sockets = new Set<net.Socket>();
  let accepted = 0;

  const { port, server } = await listeningServer(raw => {
    sockets.add(raw);
    raw.on("close", () => sockets.delete(raw));
    raw.on("error", () => {});
    const instead = options.instead?.(++accepted);
    if (instead) return void raw.once("data", () => raw.end(instead));
    let stream: net.Socket = raw;
    let buffered = Buffer.alloc(0);
    let exchange: PgScramExchange | undefined;
    let gs2Header = "";
    let clientFirstBare = "";
    let serverFirst = "";

    const onPasswordMessage = (exchange: PgScramExchange, body: Buffer) => {
      if (options.first) {
        stream.write(Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]));
        return;
      }
      if (!exchange.initial) {
        exchange.initial = pgParseSASLInitialResponse(body);
        const message = exchange.initial.clientFirstMessage;
        // RFC 5802 §7: gs2-header = gs2-cbind-flag "," [authzid] ","
        const headerEnd = message.indexOf(",", message.indexOf(",") + 1) + 1;
        gs2Header = message.slice(0, headerEnd);
        clientFirstBare = message.slice(headerEnd);
        const clientNonce = clientFirstBare.split(",").find(attribute => attribute.startsWith("r="))!;
        serverFirst = `${clientNonce}${randomBytes(18).toString("base64")},s=${salt.toString("base64")},i=${iterations}${serverFirstExtra}`;
        stream.write(pgAuthenticationSASLContinue(serverFirst));
        return;
      }
      if (exchange.clientFinal !== null) return;
      const clientFinal = (exchange.clientFinal = body.toString("utf-8"));
      const proofAt = clientFinal.lastIndexOf(",p=");
      const authMessage = `${clientFirstBare},${serverFirst},${clientFinal.slice(0, proofAt)}`;
      saltedPassword ??= pbkdf2Sync(password, salt, iterations, 32, "sha256");
      const clientKey = hmacSha256(saltedPassword, "Client Key");
      const clientSignature = hmacSha256(createHash("sha256").update(clientKey).digest(), authMessage);
      const proof = Buffer.from(clientKey.map((byte, i) => byte ^ clientSignature[i]));
      const binding = Buffer.concat([
        Buffer.from(gs2Header),
        exchange.initial.mechanism.endsWith("-PLUS") ? certificateHash : Buffer.alloc(0),
      ]);
      exchange.proofOk =
        clientFinal.slice(proofAt + 3) === proof.toString("base64") &&
        clientFinal.startsWith(`c=${binding.toString("base64")},`);
      if (!exchange.proofOk) {
        const M = `password authentication failed for user "${exchange.startup.user}"`;
        stream.end(pgErrorResponse({ S: "FATAL", C: "28P01", M }));
        return;
      }
      const serverSignature = hmacSha256(hmacSha256(saltedPassword, "Server Key"), authMessage);
      stream.write(
        Buffer.concat([
          pgAuthenticationSASLFinal(`v=${serverSignature.toString("base64")}`),
          pgAuthenticationOk(),
          pgReadyForQuery(),
        ]),
      );
    };

    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      if (!exchange) {
        if (buffered.length >= 8 && buffered.subarray(0, 8).equals(pgSSLRequest())) {
          const leftover = buffered.subarray(8);
          buffered = Buffer.alloc(0);
          raw.write(pgSSLResponse(options.tls ? "S" : "N"));
          if (!options.tls) return;
          raw.removeListener("data", onData);
          raw.pause();
          if (leftover.length) raw.unshift(leftover);
          stream = new tls.TLSSocket(raw, { isServer: true, key: options.tls.key, cert: options.tls.cert });
          stream.on("error", () => {});
          stream.on("data", onData);
          return;
        }
        const startup = pgParseStartupMessage(buffered);
        if (!startup) return;
        buffered = startup.rest;
        exchanges.push((exchange = { startup: startup.params, initial: null, clientFinal: null, proofOk: null }));
        stream.write(options.first ?? pgAuthenticationSASL(mechanisms));
      }
      const current = exchange;
      buffered = pgReadFrontendMessages(buffered, (type, body) => {
        if (type === 0x70 /* 'p' */) onPasswordMessage(current, body);
        if (type === 0x51 /* 'Q' */) stream.write(Buffer.concat([pgCommandComplete("SELECT 0"), pgReadyForQuery()]));
      });
    };
    raw.on("data", onData);
  });

  return {
    port,
    exchanges,
    async [Symbol.asyncDispose]() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

/**
 * TCP proxy in front of a real PostgreSQL (no TLS). Every byte goes through
 * unchanged and in order; only the segmentation of the backend stream differs.
 * After `holdAfterError()`, the proxy forwards the backend stream up to the end
 * of the next ErrorResponse and keeps back what follows, the ReadyForQuery of
 * the failed query first, until `release()`. `held()` resolves when the client
 * has read that ErrorResponse.
 */
export async function pgHoldingProxy(
  upstreamHost: string,
  upstreamPort: number,
): Promise<{ port: number; server: net.Server; holdAfterError(): void; held(): Promise<void>; release(): void }> {
  let armed = false;
  let holding = Promise.withResolvers<void>();
  const releases = new Set<() => void>();
  const { port, server } = await listeningServer(client => {
    const upstream = net.connect(upstreamPort, upstreamHost);
    let buffered = Buffer.alloc(0);
    let held: Buffer[] | undefined;
    const release = () => {
      if (held?.length) client.write(Buffer.concat(held));
      held = undefined;
    };
    releases.add(release);
    client.on("data", chunk => upstream.write(chunk));
    upstream.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      const out: Buffer[] = [];
      let end = 0;
      while (buffered.length - end >= 5) {
        const frameEnd = end + 1 + buffered.readInt32BE(end + 1);
        if (buffered.length < frameEnd) break;
        (held ?? out).push(buffered.subarray(end, frameEnd));
        if (armed && buffered[end] === 0x45 /* 'E' ErrorResponse */) {
          armed = false;
          held = [];
        }
        end = frameEnd;
      }
      buffered = buffered.subarray(end);
      if (out.length) client.write(Buffer.concat(out));
      if (held && out.length) holding.resolve();
    });
    client.on("close", () => {
      releases.delete(release);
      upstream.destroy();
    });
    upstream.on("close", () => client.destroy());
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  return {
    port,
    server,
    holdAfterError() {
      armed = true;
      holding = Promise.withResolvers();
    },
    held: () => holding.promise.then(loopbackFence),
    release: () => releases.forEach(release => release()),
  };
}

// ---------------------------------------------------------------------------
// MySQL client/server protocol — https://dev.mysql.com/doc/dev/mysql-server/latest/page_protocol_basic_packets.html
// ---------------------------------------------------------------------------

// Capability flags — page_protocol_basic_capability_flags.html (subset used by the mocks).
export const MYSQL_CLIENT_LONG_PASSWORD = 1 << 0; // CLIENT_MYSQL in MariaDB's dialect
export const MYSQL_CLIENT_PROTOCOL_41 = 1 << 9;
export const MYSQL_CLIENT_SSL = 1 << 11;
export const MYSQL_CLIENT_SECURE_CONNECTION = 1 << 15;
export const MYSQL_CLIENT_PLUGIN_AUTH = 1 << 19;
export const MYSQL_CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA = 1 << 21;
export const MYSQL_CLIENT_DEPRECATE_EOF = 1 << 24;
export const MYSQL_DEFAULT_CAPABILITIES =
  MYSQL_CLIENT_PROTOCOL_41 |
  MYSQL_CLIENT_SECURE_CONNECTION |
  MYSQL_CLIENT_PLUGIN_AUTH |
  MYSQL_CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA |
  MYSQL_CLIENT_DEPRECATE_EOF;

// MariaDB extended capability flags (bits 32+ of the combined value, carried in
// a separate 4-byte field): https://mariadb.com/kb/en/connection/#capabilities
export const MARIADB_CLIENT_EXTENDED_TYPE_INFO = 1 << 3;

// MySQL packet framing — page_protocol_basic_packets.html: Int<3>(payload_length) Int<1>(sequence_id) payload
// `declaredLength` is the low-level escape hatch for fault-injection tests that need a
// payload_length field that disagrees with the bytes that follow it (mirrors pgRaw).
export function mysqlRawPacket(seq: number, payload: Buffer, declaredLength: number = payload.length): Buffer {
  const header = Buffer.alloc(4);
  header[0] = declaredLength & 0xff;
  header[1] = (declaredLength >> 8) & 0xff;
  header[2] = (declaredLength >> 16) & 0xff;
  header[3] = seq & 0xff;
  return Buffer.concat([header, payload]);
}

// The auth-plugin-data (scramble seed) mysqlHandshakeV10 advertises. The 20-byte
// nonce every auth plugin scrambles against is PART_1 + the first 12 bytes of
// PART_2; PART_2's 13th byte is the protocol's trailing NUL filler, not nonce data.
export const MYSQL_MOCK_AUTH_DATA_PART_1: Buffer = Buffer.alloc(8, 0x61);
export const MYSQL_MOCK_AUTH_DATA_PART_2: Buffer = Buffer.concat([Buffer.alloc(12, 0x62), Buffer.from([0])]);

// MySQL Protocol::HandshakeV10 — page_protocol_connection_phase_packets_protocol_handshake_v10.html
// Int<1>(10) NulString(server_version) Int<4>(thread_id) String<8>(auth1) Int<1>(0) Int<2>(cap_lo)
// Int<1>(charset) Int<2>(status) Int<2>(cap_hi) Int<1>(auth_len) String<10>(reserved) String<13>(auth2) NulString(plugin)
// A MariaDB 10.2+ server leaves CLIENT_LONG_PASSWORD unset and repurposes the
// last 4 reserved bytes as its extended capability flags
// (`mariadbExtendedCapabilities`): https://mariadb.com/kb/en/connection/
export function mysqlHandshakeV10(
  opts: {
    authPlugin?: string;
    capabilities?: number;
    serverVersion?: string;
    mariadbExtendedCapabilities?: number;
  } = {},
): Buffer {
  const caps = opts.capabilities ?? MYSQL_DEFAULT_CAPABILITIES;
  const reserved = Buffer.alloc(10, 0);
  if (opts.mariadbExtendedCapabilities !== undefined) {
    reserved.writeUInt32LE(opts.mariadbExtendedCapabilities, 6);
  }
  const payload = Buffer.concat([
    Buffer.from([10]),
    Buffer.from(`${opts.serverVersion ?? "mock-5.7.0"}\0`),
    Buffer.from([1, 0, 0, 0]), // thread_id
    MYSQL_MOCK_AUTH_DATA_PART_1,
    Buffer.from([0]), // filler
    Buffer.from([caps & 0xff, (caps >> 8) & 0xff]), // capability_flags_1
    Buffer.from([0x2d]), // character_set (utf8mb4_general_ci)
    Buffer.from([0x02, 0x00]), // status_flags (SERVER_STATUS_AUTOCOMMIT)
    Buffer.from([(caps >> 16) & 0xff, (caps >>> 24) & 0xff]), // capability_flags_2
    Buffer.from([21]), // auth_plugin_data_len
    reserved,
    MYSQL_MOCK_AUTH_DATA_PART_2,
    Buffer.from(`${opts.authPlugin ?? "mysql_native_password"}\0`),
  ]);
  return mysqlRawPacket(0, payload);
}

// Server status flags — SERVER_STATUS_flags_enum in mysql__com_8h.html (subset used by the mocks).
export const MYSQL_SERVER_STATUS_AUTOCOMMIT = 0x0002;
export const MYSQL_SERVER_MORE_RESULTS_EXISTS = 0x0008; // another result set of the same response follows

// MySQL Protocol::OK_Packet — page_protocol_basic_ok_packet.html: Int<1>(header) lenenc(affected_rows) lenenc(last_insert_id) Int<2>(status) Int<2>(warnings)
// The header is 0x00, except for the CLIENT_DEPRECATE_EOF result-set terminator, which is an OK packet with a 0xFE header.
export function mysqlOkPacket(
  seq: number,
  header: 0x00 | 0xfe = 0x00,
  statusFlags: number = MYSQL_SERVER_STATUS_AUTOCOMMIT,
): Buffer {
  return mysqlRawPacket(
    seq,
    Buffer.from([header, 0x00, 0x00, statusFlags & 0xff, (statusFlags >> 8) & 0xff, 0x00, 0x00]),
  );
}

// MySQL EOF_Packet — page_protocol_basic_eof_packet.html: Int<1>(0xfe) Int<2>(warnings) Int<2>(status)
// A server sends it behind the column definitions and behind the rows to a client without CLIENT_DEPRECATE_EOF.
export function mysqlEofPacket(seq: number, statusFlags: number = MYSQL_SERVER_STATUS_AUTOCOMMIT): Buffer {
  return mysqlRawPacket(seq, Buffer.from([0xfe, 0x00, 0x00, statusFlags & 0xff, (statusFlags >> 8) & 0xff]));
}

// MySQL ERR_Packet — page_protocol_basic_err_packet.html:
//   Int<1>(0xff) Int<2>(error_code) '#' String<5>(sql_state) String<EOF>(message)
export function mysqlErrPacket(seq: number, code: number, sqlState: string, message: string): Buffer {
  const codeBuf = Buffer.alloc(2);
  codeBuf.writeUInt16LE(code);
  return mysqlRawPacket(
    seq,
    Buffer.concat([Buffer.from([0xff]), codeBuf, Buffer.from("#"), Buffer.from(sqlState), Buffer.from(message)]),
  );
}

// The driver sends `SET time_zone = '+00:00'` as a COM_QUERY on every new
// connection right after authentication (session setup, src/sql/mysql/Session.rs)
// and waits for its OK before it reports itself connected. A mock server must
// acknowledge it or the client never reaches Connected. Call this first in the
// post-auth dispatcher; it answers OK and returns true when `payload` is that
// query.
export function mysqlAckSessionSetup(socket: { write(data: Buffer): unknown }, payload: Buffer): boolean {
  if (payload[0] !== 0x03 /* COM_QUERY */ || payload.subarray(1).toString("utf8") !== "SET time_zone = '+00:00'") {
    return false;
  }
  socket.write(mysqlOkPacket(1));
  return true;
}

// MySQL Protocol::AuthMoreData — page_protocol_connection_phase_packets_protocol_auth_more_data.html:
//   Int<1>(0x01) String<EOF>(plugin-specific payload)
export function mysqlAuthMoreData(seq: number, data: Buffer): Buffer {
  return mysqlRawPacket(seq, Buffer.concat([Buffer.from([0x01]), data]));
}

// caching_sha2_password fast_auth_success marker carried in an AuthMoreData payload —
// page_caching_sha2_authentication_exchanges.html (its sibling, 0x04, is perform_full_authentication).
export const MYSQL_FAST_AUTH_SUCCESS = 0x03;

// MySQL Protocol::AuthSwitchRequest — page_protocol_connection_phase_packets_protocol_auth_switch_request.html:
//   Int<1>(0xfe) NulString(plugin_name) String<EOF>(plugin_provided_data)
export function mysqlAuthSwitchRequest(seq: number, pluginName: string, pluginData: Buffer): Buffer {
  return mysqlRawPacket(seq, Buffer.concat([Buffer.from([0xfe]), Buffer.from(pluginName + "\0"), pluginData]));
}

// MySQL length-encoded integer — page_protocol_basic_dt_integers.html#sect_protocol_basic_dt_int_le:
//   <0xfb 1B; 0xfc + Int<2>; 0xfd + Int<3>; 0xfe + Int<8>.
export function mysqlLenencInt(n: number | bigint): Buffer {
  const v = typeof n === "bigint" ? n : BigInt(n);
  if (v < 0xfbn) return Buffer.from([Number(v)]);
  if (v < 0x1_0000n) return Buffer.from([0xfc, Number(v) & 0xff, Number(v >> 8n) & 0xff]);
  if (v < 0x1_00_0000n) return Buffer.from([0xfd, Number(v) & 0xff, Number(v >> 8n) & 0xff, Number(v >> 16n) & 0xff]);
  const out = Buffer.alloc(9);
  out[0] = 0xfe;
  out.writeBigUInt64LE(v, 1);
  return out;
}

// MySQL string<lenenc> — page_protocol_basic_dt_strings.html: lenenc-int byte length followed by that many bytes.
export function mysqlLenencStr(s: string | Buffer): Buffer {
  const buf = typeof s === "string" ? Buffer.from(s, "utf-8") : s;
  return Buffer.concat([mysqlLenencInt(buf.length), buf]);
}

// Decode a length-encoded integer at `offset` (inverse of mysqlLenencInt); returns the value and the encoded width.
export function mysqlReadLenencInt(buf: Buffer, offset: number): { value: number; width: number } {
  const first = buf[offset];
  if (first < 0xfb) return { value: first, width: 1 };
  if (first === 0xfc) return { value: buf.readUInt16LE(offset + 1), width: 3 };
  if (first === 0xfd) return { value: buf.readUIntLE(offset + 1, 3), width: 4 };
  if (first === 0xfe) return { value: Number(buf.readBigUInt64LE(offset + 1)), width: 9 };
  throw new Error(`0x${first.toString(16)} is not a lenenc-int prefix`);
}

// The MariaDB extended client capabilities live in the last 4 of HandshakeResponse41's
// 23 filler bytes (a MySQL client leaves them zero): https://mariadb.com/kb/en/connection/
export function mysqlParseHandshakeResponseExtendedCaps(payload: Buffer): number {
  return payload.readUInt32LE(4 + 4 + 1 + 19);
}

// MySQL Protocol::HandshakeResponse41 — page_protocol_connection_phase_packets_protocol_handshake_response.html:
//   Int<4>(client_flag) Int<4>(max_packet) Int<1>(charset) String<23>(filler) NulString(username)
//   then the auth_response as a string<lenenc> (CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA) or Int<1>-prefixed string.
export function mysqlParseHandshakeResponse41(payload: Buffer): { username: string; authResponse: Buffer } {
  let offset = 4 + 4 + 1 + 23;
  const usernameEnd = payload.indexOf(0, offset);
  if (usernameEnd < 0) throw new Error("HandshakeResponse41: unterminated username");
  const username = payload.subarray(offset, usernameEnd).toString("utf-8");
  offset = usernameEnd + 1;
  // MYSQL_DEFAULT_CAPABILITIES always includes CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA, and for the
  // <=250-byte responses every plugin produces, the lenenc and Int<1>-length encodings are identical.
  const { value: authLen, width } = mysqlReadLenencInt(payload, offset);
  offset += width;
  return { username, authResponse: payload.subarray(offset, offset + authLen) };
}

// MySQL Protocol::ColumnDefinition41 — page_protocol_com_query_response_text_resultset_column_definition.html:
//   lenenc("def") lenenc(schema) lenenc(table) lenenc(org_table) lenenc(name) lenenc(org_name)
//   lenenc(0x0c) Int<2>(charset) Int<4>(column_length) Int<1>(type) Int<2>(flags) Int<1>(decimals) Int<2>(0x0000)
// When MARIADB_CLIENT_EXTENDED_TYPE_INFO is negotiated, MariaDB inserts a lenenc
// blob of (Int<1> kind, string<lenenc> value) pairs between org_name and the
// fixed-length fields; pass `extendedTypeInfo` (possibly []) to emit it:
// https://mariadb.com/kb/en/result-set-packets/#column-definition-packet
// A raw Buffer is the fault-injection escape hatch (mirrors `declaredLength`
// above): it becomes the blob's contents verbatim, however malformed.
export function mysqlColumnDefinition(
  seq: number,
  opts: {
    name: string;
    type: number;
    charset?: number;
    flags?: number;
    decimals?: number;
    columnLength?: number;
    schema?: string;
    table?: string;
    orgTable?: string;
    orgName?: string;
    extendedTypeInfo?: { kind: number; value: string }[] | Buffer;
  },
): Buffer {
  const fixed = Buffer.alloc(12);
  fixed.writeUInt16LE(opts.charset ?? 33, 0);
  fixed.writeUInt32LE(opts.columnLength ?? 0, 2);
  fixed[6] = opts.type;
  fixed.writeUInt16LE(opts.flags ?? 0, 7);
  fixed[9] = opts.decimals ?? 0;
  // bytes 10-11 reserved zero
  const extended =
    opts.extendedTypeInfo === undefined
      ? Buffer.alloc(0)
      : mysqlLenencStr(
          Buffer.isBuffer(opts.extendedTypeInfo)
            ? opts.extendedTypeInfo
            : Buffer.concat(opts.extendedTypeInfo.flatMap(e => [Buffer.from([e.kind]), mysqlLenencStr(e.value)])),
        );
  return mysqlRawPacket(
    seq,
    Buffer.concat([
      mysqlLenencStr("def"),
      mysqlLenencStr(opts.schema ?? ""),
      mysqlLenencStr(opts.table ?? ""),
      mysqlLenencStr(opts.orgTable ?? ""),
      mysqlLenencStr(opts.name),
      mysqlLenencStr(opts.orgName ?? ""),
      extended,
      Buffer.from([0x0c]),
      fixed,
    ]),
  );
}

// MySQL text-protocol resultset row — page_protocol_com_query_response_text_resultset_row.html:
//   one string<lenenc> per column. (SQL NULL is the single byte 0xfb; not needed by any mock yet.)
export function mysqlTextResultSetRow(seq: number, cols: (string | Buffer)[]): Buffer {
  return mysqlRawPacket(seq, Buffer.concat(cols.map(c => mysqlLenencStr(c))));
}

// MySQL Textual Resultset — page_protocol_com_query_response_text_resultset.html, in the
// CLIENT_DEPRECATE_EOF framing: lenenc(column_count) packet, one ColumnDefinition41 per
// column, one row packet per row, then an OK packet with the 0xFE header as the terminator.
// A response with several result sets (CALL, multi-statement) is these back to back: every
// terminator but the last carries MYSQL_SERVER_MORE_RESULTS_EXISTS in `statusFlags`, and the
// sequence ids run on (this result set takes 2 + columns.length + rows.length of them).
export function mysqlTextResultSet(
  startSeq: number,
  columns: { name: string; type: number }[],
  rows: string[][],
  statusFlags?: number,
): Buffer {
  let seq = startSeq;
  const parts: Buffer[] = [mysqlRawPacket(seq++, mysqlLenencInt(columns.length))];
  for (const column of columns) parts.push(mysqlColumnDefinition(seq++, column));
  for (const row of rows) parts.push(mysqlTextResultSetRow(seq++, row));
  parts.push(mysqlOkPacket(seq, 0xfe, statusFlags));
  return Buffer.concat(parts);
}

// MySQL Binary Protocol Resultset Row — page_protocol_binary_resultset.html#sect_protocol_binary_resultset_row:
//   Int<1>(0x00) Byte<(column_count + 7 + 2) / 8>(NULL bitmap, first column at bit 2) then every non-NULL value.
// Each value is already in its column type's binary encoding (mysqlBinaryLong, mysqlLenencStr, ...),
// so a fault-injection test can put bytes here that no server sends.
export function mysqlBinaryResultSetRow(seq: number, values: (Buffer | null)[]): Buffer {
  const nullBitmap = Buffer.alloc((values.length + 7 + 2) >> 3);
  values.forEach((value, i) => {
    if (value === null) nullBitmap[(i + 2) >> 3] |= 1 << ((i + 2) & 7);
  });
  return mysqlRawPacket(
    seq,
    Buffer.concat([Buffer.from([0x00]), nullBitmap, ...values.filter((value): value is Buffer => value !== null)]),
  );
}

// Binary protocol value of MYSQL_TYPE_LONG — page_protocol_binary_resultset.html#sect_protocol_binary_resultset_row_value_long: Int<4>
export function mysqlBinaryLong(n: number): Buffer {
  const value = Buffer.alloc(4);
  value.writeInt32LE(n);
  return value;
}

// Binary protocol value of MYSQL_TYPE_DATE — page_protocol_binary_resultset.html#sect_protocol_binary_resultset_row_value_date:
//   Int<1>(length) Int<2>(year) Int<1>(month) Int<1>(day). With a time part (DATETIME, TIMESTAMP) the length is 7 or 11.
// `declaredLength` is the fault-injection escape hatch (mirrors mysqlRawPacket): a server only sends 0, 4, 7 or 11.
export function mysqlBinaryDate(year: number, month: number, day: number, declaredLength: number = 4): Buffer {
  const value = Buffer.alloc(5);
  value[0] = declaredLength;
  value.writeUInt16LE(year, 1);
  value[3] = month;
  value[4] = day;
  return value;
}

// MySQL Binary Protocol Resultset — page_protocol_binary_resultset.html: what COM_STMT_EXECUTE answers with.
// The framing is mysqlTextResultSet's (see there for `statusFlags`); only the rows differ.
export function mysqlBinaryResultSet(
  startSeq: number,
  columns: { name: string; type: number }[],
  rows: (Buffer | null)[][],
  statusFlags?: number,
): Buffer {
  let seq = startSeq;
  const parts: Buffer[] = [mysqlRawPacket(seq++, mysqlLenencInt(columns.length))];
  for (const column of columns) parts.push(mysqlColumnDefinition(seq++, column));
  for (const row of rows) parts.push(mysqlBinaryResultSetRow(seq++, row));
  parts.push(mysqlOkPacket(seq, 0xfe, statusFlags));
  return Buffer.concat(parts);
}

// MySQL COM_STMT_PREPARE_OK — page_protocol_com_stmt_prepare.html#sect_protocol_com_stmt_prepare_response_ok:
//   Int<1>(0x00) Int<4>(statement_id) Int<2>(num_columns) Int<2>(num_params) Int<1>(0x00) Int<2>(warning_count)
export function mysqlStmtPrepareOk(seq: number, stmtId: number, numColumns: number, numParams: number): Buffer {
  const payload = Buffer.alloc(12);
  payload[0] = 0x00;
  payload.writeUInt32LE(stmtId, 1);
  payload.writeUInt16LE(numColumns, 5);
  payload.writeUInt16LE(numParams, 7);
  payload[9] = 0x00;
  payload.writeUInt16LE(0, 10);
  return mysqlRawPacket(seq, payload);
}

/** Drain complete MySQL packets from `buffered`, calling onPacket(seq, payload) for each; returns the leftover bytes. */
export function mysqlReadPackets<T extends ArrayBufferLike>(
  buffered: Buffer<T>,
  onPacket: (seq: number, payload: Buffer) => void,
): Buffer<T> {
  while (buffered.length >= 4) {
    const len = buffered[0] | (buffered[1] << 8) | (buffered[2] << 16);
    if (buffered.length < 4 + len) break;
    onPacket(buffered[3], buffered.subarray(4, 4 + len));
    buffered = buffered.subarray(4 + len);
  }
  return buffered;
}
