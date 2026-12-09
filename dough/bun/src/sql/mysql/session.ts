"use on demand";
import { Buf, copy16, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, load32, store32, u64, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { write } from "../../model/sql/mysql/protocol/auth.ts";
import {
  AuthMethod,
  type AuthResponse,
  AuthResponseKind,
  Transport,
  authMethodFirstResponse,
  authMethodFromString,
  authMethodFullAuthentication,
  authMethodName,
  authResponseWrite,
} from "./auth-method.ts";
import { Capabilities, MariaDBCapabilities } from "./capabilities.ts";
import { MySQLQueryResult } from "./my-sqlquery-result.ts";
import { executeQuery } from "./my-sqlrequest.ts";
import type { FieldType } from "./my-sqltypes.ts";
import { AnyMysqlErrorError, ThrownAnyMysqlErrorError } from "./protocol/any-my-sqlerror.ts";
import { EncryptedPassword, FAST_AUTH_SUCCESS, PERFORM_FULL_AUTHENTICATION, nonce } from "./protocol/auth.ts";
import { AuthSwitchRequest } from "./protocol/auth-switch-request.ts";
import { Changed, ColumnDefinition41 } from "./protocol/column-definition41.ts";
import { EOFPacket } from "./protocol/eofpacket.ts";
import { ErrorPacket } from "./protocol/error-packet.ts";
import { HandshakeResponse41, writeSslRequest } from "./protocol/handshake-response41.ts";
import { HandshakeV10 } from "./protocol/handshake-v10.ts";
import { OKPacket } from "./protocol/okpacket.ts";
import { PACKET_HEADER_MAX_PAYLOAD_LENGTH, PACKET_HEADER_SIZE, PacketHeader } from "./protocol/packet-header.ts";
import { packetReaderByte, packetReaderEncodedLenInt, packetReaderPeek, packetReaderSkip } from "./protocol/packet-reader.ts";
import {
  PACKET_TYPE_AUTH_SWITCH,
  PACKET_TYPE_EOF,
  PACKET_TYPE_ERROR,
  PACKET_TYPE_LOCAL_INFILE,
  PACKET_TYPE_MORE_DATA,
  PACKET_TYPE_OK,
  type PacketType,
} from "./protocol/packet-type.ts";
import { PacketWriter } from "./protocol/packet-writer.ts";
import { StmtPrepareOKPacket } from "./protocol/stmt-prepare-okpacket.ts";
import { StatusFlag, type StatusFlags, statusFlagsHas } from "./status-flags.ts";
import { SSLMode } from "../shared/sslmode.ts";
import { StackReader } from "../shared/stack-reader.ts";

class ToCursorOfPacket extends Ptr<usize> {
  constructor(private readonly it: Pinned<Packet>) {
    super();
  }

  get(): usize {
    return this.it.cursor;
  }

  set(x: usize): void {
    this.it.cursor = x;
  }
}

function copyState(state: State): State {
  switch (state.kind) {
    case StateKind.Dial:
      return { kind: StateKind.Dial };
    case StateKind.Greeting:
      return { kind: StateKind.Greeting };
    case StateKind.TlsHandshake:
      return { kind: StateKind.TlsHandshake, value: state.value.copy() };
    case StateKind.Verdict:
      return { kind: StateKind.Verdict, value: state.value.copy() };
    case StateKind.PublicKey:
      return { kind: StateKind.PublicKey, value: state.value.copy() };
    case StateKind.SessionSetup:
      return { kind: StateKind.SessionSetup };
    case StateKind.Ready:
      return { kind: StateKind.Ready, value: state.value };
    case StateKind.Failed:
      return { kind: StateKind.Failed };
  }
}

function getColumnsOfReply(reply: Reply): u16 {
  switch (reply.kind) {
    case ReplyKind.Definitions:
      return reply.columns;
    default:
      unreachable();
  }
}

function getCountOfReply(reply: Reply): u64 {
  switch (reply.kind) {
    case ReplyKind.Rows:
      return reply.count;
    default:
      unreachable();
  }
}

function getParamsOfReply(reply: Reply): u16 {
  switch (reply.kind) {
    case ReplyKind.Definitions:
      return reply.params;
    default:
      unreachable();
  }
}

function getReceivedOfReply(reply: Reply): usize {
  switch (reply.kind) {
    case ReplyKind.Columns:
      return reply.received;
    default:
      unreachable();
  }
}

function getValueOfState(state: State): Reply {
  switch (state.kind) {
    case StateKind.Ready:
      return state.value;
    default:
      unreachable();
  }
}

function put20(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  copy16(to, at + 4, from, 4);
  store32(to, at + 0, load32(from, 0));
}

function withColumnsEofDueOfReply(reply: Reply, value: boolean): Reply {
  switch (reply.kind) {
    case ReplyKind.Rows:
      return { kind: ReplyKind.Rows, count: reply.count, columnsEofDue: value };
    default:
      unreachable();
  }
}

function withColumnsOfReply(reply: Reply, value: u16): Reply {
  switch (reply.kind) {
    case ReplyKind.Definitions:
      return { kind: ReplyKind.Definitions, params: reply.params, columns: value };
    default:
      unreachable();
  }
}

function withCountOfReply(reply: Reply, value: u64): Reply {
  switch (reply.kind) {
    case ReplyKind.Rows:
      return { kind: ReplyKind.Rows, count: value, columnsEofDue: reply.columnsEofDue };
    default:
      unreachable();
  }
}

function withParamsOfReply(reply: Reply, value: u16): Reply {
  switch (reply.kind) {
    case ReplyKind.Definitions:
      return { kind: ReplyKind.Definitions, params: value, columns: reply.columns };
    default:
      unreachable();
  }
}

export class Login implements Value {
  constructor(
    public user: Bytes,
    readonly password: Bytes,
    readonly database: Bytes,
    readonly sslMode: SSLMode,
    readonly allowPublicKeyRetrieval: boolean,
    readonly foundRows: boolean,
  ) {}

  moved(): Login {
    return new Login(this.user, this.password, this.database, this.sslMode, this.allowPublicKeyRetrieval, this.foundRows);
  }
}

export class Session implements Value {
  constructor(
    public state: State,
    readonly login: Inline<Pinned<Login>>,
    public transport: Transport,
    /** The one behind the last packet that was read. */
    public sequenceId: u8,
    readonly capabilities: Inline<Pinned<Capabilities>>,
    public mariadbCapabilities: MariaDBCapabilities,
    public statusFlags: StatusFlags,
  ) {}

  moved(): Session {
    return new Session(
      copyState(this.state),
      this.login.moved(),
      this.transport,
      this.sequenceId,
      this.capabilities.copy(),
      this.mariadbCapabilities,
      this.statusFlags,
    );
  }

  static new(login: Pinned<Login>, transport: Transport): Pinned<Session> {
    return new Session(
      { kind: StateKind.Dial },
      login.moved(),
      transport,
      /* sequenceId */ 0,
      Capabilities.getDefaultCapabilities(login.sslMode !== SSLMode.Disable, login.database.length !== 0, login.foundRows).moved(),
      MariaDBCapabilities.getDefaultCapabilities(),
      /* statusFlags */ 0,
    );
  }

  /** As of the last reply that said so: an ERR packet has no status. */
  isInTransaction(this: Pinned<Session>): boolean {
    return statusFlagsHas(this.statusFlags, StatusFlag.SERVER_STATUS_IN_TRANS);
  }

  onOpen(this: Pinned<Session>): void {
    "use inline";
    if (this.state.kind === StateKind.Dial) this.state = { kind: StateKind.Greeting } as State;
  }

  onIdentityAccepted(this: Pinned<Session>, out: Pinned<Buf>): void {
    // The check closed the connection.
    const state = this.state;
    if (state.kind !== StateKind.TlsHandshake) return;
    const auth = pinned(state.value.copy());
    // The SSLRequest took one.
    this.sequenceId = (this.sequenceId + 1) & 255;
    this.transport = Transport.Tls;
    this.sendHandshakeResponse(auth, out);
  }

  fail(this: Pinned<Session>): void {
    this.state = { kind: StateKind.Failed } as State;
  }

  /** Takes a packet off the front of `buffer`. `null`: it has not all arrived. */
  nextPacket(this: Pinned<Session>, buffer: Ref<Bytes>): Pinned<Packet> | null {
    // Plaintext behind the SSLRequest can be a man-in-the-middle's (CVE-2021-23222 class).
    if (this.state.kind === StateKind.TlsHandshake && buffer.value.length !== 0)
      throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnexpectedPacket);
    const decode = PacketHeader.decode(buffer.value);
    if (decode === null) return null;
    const [header, rest] = decode;
    const at = header.length;
    if (at > rest.length) return null;
    const payload = rest.subarray(0, at);
    const rest2 = rest.subarray(at);
    if (payload.length === PACKET_HEADER_MAX_PAYLOAD_LENGTH) return this.joinPackets(buffer, header.sequenceId);
    buffer.value = rest2;
    return new Packet({ kind: CowKind.Borrowed, value: payload }, header.sequenceId, (header.sequenceId + 1) & 255, /* cursor */ 0);
  }

  joinPackets(this: Pinned<Session>, buffer: Ref<Bytes>, sequenceId: u8): Pinned<Packet> | null {
    "use cold";
    if (this.state.kind !== StateKind.Ready) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnexpectedPacket);
    let nextSequenceId: u8 = sequenceId;
    let wireLength: usize = 0;
    let payloadLength: usize = 0;
    let rest = buffer.value;
    for (;;) {
      const decode = PacketHeader.decode(rest);
      if (decode === null) return null;
      const [header, body] = decode;
      if (header.sequenceId !== nextSequenceId) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnexpectedPacket);
      nextSequenceId = (nextSequenceId + 1) & 255;
      wireLength += PACKET_HEADER_SIZE + header.length;
      payloadLength += header.length;
      if (wireLength > 0xffffffff) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.Overflow);
      const at = header.length;
      if (at > body.length) return null;
      const part = body.subarray(0, at);
      const behind = body.subarray(at);
      rest = behind;
      if (part.length < PACKET_HEADER_MAX_PAYLOAD_LENGTH) break;
    }
    const payload = pinned(new Buf());
    payload.reserveExactly(payloadLength);
    const old = buffer.value;
    buffer.value = rest;
    let parts = old;
    while (payload.length < payloadLength) {
      const decode = PacketHeader.decode(parts);
      if (decode === null) break;
      const [header, body] = decode;
      const at = header.length;
      if (at > body.length) break;
      const part = body.subarray(0, at);
      const behind = body.subarray(at);
      payload.add(part);
      parts = behind;
    }
    return new Packet({ kind: CowKind.Owned, value: payload }, sequenceId, nextSequenceId, /* cursor */ 0);
  }

  /** For a packet that no command waits for. */
  onPacket(this: Pinned<Session>, packet: Pinned<Packet>, out: Pinned<Buf>): Event {
    this.sequenceId = packet.nextSequenceId;
    const reader = packet.reader();
    const state = this.state;
    const kind = packet.kind();
    let auth: Pinned<Auth>;
    arm2: {
      switch (state.kind) {
        case StateKind.Dial:
        case StateKind.TlsHandshake:
        case StateKind.Failed:
          throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
        case StateKind.Ready:
          throw new ThrownSessionFailure(packet.unasked());
      }
      if (kind !== null && kind === PACKET_TYPE_ERROR) throw new ThrownSessionFailure(packet.unasked());
      if (kind === null) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.MalformedPacket));
      switch (state.kind) {
        case StateKind.Greeting:
          return this.onGreeting(reader, out);
        case StateKind.Verdict:
          if (kind !== null && kind === PACKET_TYPE_OK) break;
          if (kind !== null && kind === PACKET_TYPE_MORE_DATA) {
            const auth = pinned(state.value.copy());
            return this.onFastAuthStatus(auth, reader, out);
          }
          if (kind !== null && kind === PACKET_TYPE_AUTH_SWITCH) {
            const stateAuth = pinned(state.value.copy());
            auth = stateAuth;
            break arm2;
          }
          throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
        case StateKind.PublicKey:
          if (kind !== null && kind === PACKET_TYPE_OK) break;
          if (kind !== null && kind === PACKET_TYPE_MORE_DATA) {
            const auth = pinned(state.value.copy());
            this.state = { kind: StateKind.Verdict, value: auth.copy() } as State;
            packetReaderSkip<i32>(reader, 1);
            viaAnyMysqlError(() =>
              write(
                new EncryptedPassword(this.login.password, /* publicKey */ packetReaderPeek(reader), auth.nonce.slice(), this.sequenceId),
                out,
              ),
            );
            return Event.Flush;
          }
          if (kind !== null && kind === PACKET_TYPE_AUTH_SWITCH) {
            const stateAuth = pinned(state.value.copy());
            auth = stateAuth;
            break arm2;
          }
          throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
        case StateKind.SessionSetup:
          if (kind !== null && kind === PACKET_TYPE_OK) {
            this.statusFlags = viaAnyMysqlError(() => packet.ok()).statusFlags;
            this.state = { kind: StateKind.Ready, value: { kind: ReplyKind.First } } as State;
            return Event.Connected;
          }
          throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
      }
      this.statusFlags = viaAnyMysqlError(() => packet.ok()).statusFlags;
      this.state = { kind: StateKind.SessionSetup } as State;
      // The Date codec is UTC, and the server converts TIMESTAMP through the session's zone (#40435).
      executeQuery(letters("SET time_zone = '+00:00'"), out);
      return Event.Flush;
    }
    return this.onAuthSwitch(auth, reader, out);
  }

  onGreeting(this: Pinned<Session>, reader: StackReader, out: Pinned<Buf>): Event {
    const handshake = HandshakeV10.default();
    viaAnyMysqlError(() => handshake.decodeInternal(reader));
    this.capabilities.become(this.capabilities.intersect(handshake.capabilityFlags));
    // Always sent, offered or not.
    this.capabilities.CLIENTCONNECTATTRS = true;
    this.mariadbCapabilities = this.mariadbCapabilities.intersect(handshake.mariadbCapabilityFlags);
    this.statusFlags = handshake.statusFlags;
    const name = handshake.authPluginName;
    const auth = pinned(
      new Auth(
        name.length === 0 ? null : pluginNamed(name),
        /* nonce */ handshake.authPluginData.slice(),
        /* switches */ 0,
        /* fullAuthenticationRequested */ false,
      ),
    );
    if (this.capabilities.CLIENTSSL) {
      writeSslRequest(this.capabilities.copy(), this.mariadbCapabilities, out);
      this.state = { kind: StateKind.TlsHandshake, value: auth.copy() } as State;
      return Event.Flush;
    }
    const sslMode = this.login.sslMode;
    if (sslMode === SSLMode.Require || sslMode === SSLMode.VerifyCa || sslMode === SSLMode.VerifyFull)
      throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.AuthenticationFailed));
    viaAnyMysqlError(() => this.sendHandshakeResponse(auth, out));
    return Event.Flush;
  }

  onFastAuthStatus(this: Pinned<Session>, auth: Pinned<Auth>, reader: StackReader, out: Pinned<Buf>): Event {
    const auth2 = pinned(auth.copy());
    const plugin = auth2.plugin;
    if (!(plugin !== null && (plugin === AuthMethod.Sha256Password || plugin === AuthMethod.CachingSha2Password)))
      throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
    packetReaderSkip<i32>(reader, 1);
    // The OK or ERR follows.
    const via$sessionFailureFrom$ThrownAnyMysqlErrorError2: u8 = viaAnyMysqlError(() => packetReaderByte(reader));
    if (via$sessionFailureFrom$ThrownAnyMysqlErrorError2 === FAST_AUTH_SUCCESS) return Event.None;
    if (via$sessionFailureFrom$ThrownAnyMysqlErrorError2 === PERFORM_FULL_AUTHENTICATION) {
      const old = auth2.fullAuthenticationRequested;
      auth2.fullAuthenticationRequested = true;
      if (old) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
      const response = authMethodFullAuthentication(plugin, this.login.password, this.transport);
      this.state = viaAnyMysqlError(() => this.sendAuthResponse(auth2, response, out));
      return Event.Flush;
    }
    throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.AuthenticationFailed));
  }

  onAuthSwitch(this: Pinned<Session>, auth: Pinned<Auth>, reader: StackReader, out: Pinned<Buf>): Event {
    const auth2 = pinned(auth.copy());
    const request = AuthSwitchRequest.default();
    viaAnyMysqlError(() => request.decodeInternal(reader));
    const plugin = pluginNamed(request.pluginName);
    // Bound a hostile server's auth ping-pong.
    if (auth2.switches >= 2 || (auth2.switches > 0 && auth2.plugin === plugin))
      throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
    auth2.switches = (auth2.switches + 1) & 255;
    auth2.plugin = plugin;
    const via$sessionFailureFrom$ThrownAnyMysqlErrorError2: Bytes = viaAnyMysqlError(() => nonce(request.pluginData));
    put20(auth2.nonce, 0, via$sessionFailureFrom$ThrownAnyMysqlErrorError2);
    const scramble = zeros(32);
    const response = authMethodFirstResponse(plugin, this.login.password, auth2.nonce, this.transport, scramble);
    this.state = viaAnyMysqlError(() => this.sendAuthResponse(auth2, response, out));
    return Event.Flush;
  }

  sendHandshakeResponse(this: Pinned<Session>, auth: Pinned<Auth>, out: Pinned<Buf>): void {
    const scramble = zeros(32);
    const plugin = auth.plugin;
    const authResponse: AuthResponse =
      plugin !== null
        ? authMethodFirstResponse(plugin, this.login.password, auth.nonce, this.transport, scramble)
        : { kind: AuthResponseKind.Scramble, value: OF_TEXT_TABLE };
    this.state = this.stateAfter(auth.copy(), authResponse);
    const authMethod = auth.plugin;
    new HandshakeResponse41(
      /* capabilityFlags */ this.capabilities.copy(),
      /* mariadbCapabilityFlags */ this.mariadbCapabilities,
      this.login.user,
      authResponse,
      this.login.database,
      /* authPluginName */ authMethod !== null ? authMethodName(authMethod) : NOTHING,
      this.sequenceId,
    ).write(out);
  }

  sendAuthResponse(this: Pinned<Session>, auth: Pinned<Auth>, response: AuthResponse, out: Pinned<Buf>): State {
    const state = this.stateAfter(auth, response);
    const packet = PacketWriter.withStart(out, this.sequenceId);
    authResponseWrite(response, packet);
    packet.end();
    return copyState(state);
  }

  stateAfter(this: Pinned<Session>, auth: Pinned<Auth>, response: AuthResponse): State {
    switch (response.kind) {
      case AuthResponseKind.Scramble:
      case AuthResponseKind.Password:
        return { kind: StateKind.Verdict, value: auth.copy() };
      case AuthResponseKind.PublicKeyRequest:
        if (this.login.allowPublicKeyRetrieval) return { kind: StateKind.PublicKey, value: auth.copy() };
        // An on-path attacker can answer with a key of their own and recover the password.
        throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.PublicKeyRetrievalNotAllowed);
    }
  }

  /** For a packet of the reply to `command`, the oldest one that is written and not answered. */
  onReply(this: Pinned<Session>, packet: Pinned<Packet>, command: Command, statement: Pinned<Statement>): ReplyEvent {
    const expected = this.sequenceId;
    this.sequenceId = packet.nextSequenceId;
    if (this.state.kind !== StateKind.Ready) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
    if (getValueOfState(this.state).kind !== ReplyKind.First && packet.sequenceId !== expected)
      throw new ThrownSessionFailure(packet.unasked());
    let kind: PacketType;
    try {
      const packetKind = packet.kind();
      if (packetKind === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.MalformedPacket);
      kind = packetKind;
    } catch (e) {
      if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
      throw new ThrownSessionFailure(failureFrom(e.error));
    }
    // A prepare is refused by its first packet only.
    if (kind === PACKET_TYPE_ERROR && getValueOfState(this.state).kind !== ReplyKind.Definitions) {
      this.state = { kind: StateKind.Ready, value: { kind: ReplyKind.First } } as State;
      return { kind: ReplyEventKind.Refused, value: viaAnyMysqlError(() => packet.error()) };
    }
    let reader = packet.reader();
    const hasEofPackets = !this.capabilities.CLIENTDEPRECATEEOF;
    const extendedTypeInfo = this.mariadbCapabilities.MARIADBCLIENTEXTENDEDTYPEINFO;
    const valueOfMysqlSessionState = getValueOfState(this.state);
    let ok: Pinned<OKPacket>;
    let rows: u64 | null;
    matched: {
      arm2: {
        switch (valueOfMysqlSessionState.kind) {
          case ReplyKind.Rows:
            if (!packet.isTerminator()) {
              this.state = {
                kind: StateKind.Ready,
                value: withCountOfReply(getValueOfState(this.state), wrapU64(getCountOfReply(getValueOfState(this.state)) + 1n)),
              } as State;
              return { kind: ReplyEventKind.Row, value: reader };
            }
            if (valueOfMysqlSessionState.columnsEofDue) {
              viaAnyMysqlError(() => packet.eof());
              this.state = { kind: StateKind.Ready, value: withColumnsEofDueOfReply(getValueOfState(this.state), false) } as State;
              return { kind: ReplyEventKind.None };
            }
            if (hasEofPackets) {
              const ok2 = pinned(
                new OKPacket(
                  /* header */ 0,
                  /* affectedRows */ 0n,
                  /* lastInsertId */ 0n,
                  /* statusFlags */ viaAnyMysqlError(() => packet.eof()),
                ),
              );
              ok = ok2;
              rows = getCountOfReply(getValueOfState(this.state));
              break matched;
            }
            ok = viaAnyMysqlError(() => packet.ok());
            rows = getCountOfReply(getValueOfState(this.state));
            break matched;
          case ReplyKind.Columns: {
            const index = getReceivedOfReply(getValueOfState(this.state));
            const column = index < statement.columns.length ? statement.columns.room[index] : null;
            let changed: Changed;
            try {
              let columnDefinition41: Pinned<ColumnDefinition41>;
              try {
                if (column === null) throw new ThrownAnyMysqlErrorError(AnyMysqlErrorError.UnexpectedPacket);
                columnDefinition41 = column;
              } catch (e) {
                if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
                throw new ThrownSessionFailure(failureFrom(e.error));
              }
              const ref = new Ref<StackReader>(reader);
              try {
                changed = columnDefinition41.decode(ref, extendedTypeInfo);
              } finally {
                reader = ref.value;
              }
            } catch (e) {
              if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
              throw new ThrownSessionFailure(failureFrom(e.error));
            }
            this.state = {
              kind: StateKind.Ready,
              value: { kind: ReplyKind.Columns, received: getReceivedOfReply(getValueOfState(this.state)) + 1 },
            } as State;
            if (getReceivedOfReply(getValueOfState(this.state)) === statement.columns.length) {
              this.state = { kind: StateKind.Ready, value: { kind: ReplyKind.Rows, count: 0n, columnsEofDue: hasEofPackets } } as State;
            }
            switch (changed) {
              case Changed.Nothing:
                return { kind: ReplyEventKind.None };
              case Changed.Description:
                return { kind: ReplyEventKind.ColumnRedescribed };
              default:
                return { kind: ReplyEventKind.ColumnRenamed, value: index };
            }
          }
          case ReplyKind.Definitions: {
            const isEof = hasEofPackets && packet.isTerminator();
            const definition = ColumnDefinition41.default();
            if (isEof) {
              viaAnyMysqlError(() => packet.eof());
            } else if (getParamsOfReply(getValueOfState(this.state)) > 0) {
              let changed: Changed;
              try {
                const ref = new Ref<StackReader>(reader);
                try {
                  changed = definition.decode(ref, extendedTypeInfo);
                } finally {
                  reader = ref.value;
                }
              } catch (e) {
                if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
                throw new ThrownSessionFailure(failureFrom(e.error));
              }
              statement.params.push(definition.columnType);
              this.state = {
                kind: StateKind.Ready,
                value: withParamsOfReply(getValueOfState(this.state), (getParamsOfReply(getValueOfState(this.state)) - 1) & 0xffff),
              } as State;
            } else if (getColumnsOfReply(getValueOfState(this.state)) > 0) {
              // Only counted: every execution brings them again.
              let changed: Changed;
              try {
                const ref = new Ref<StackReader>(reader);
                try {
                  changed = definition.decode(ref, extendedTypeInfo);
                } finally {
                  reader = ref.value;
                }
              } catch (e) {
                if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
                throw new ThrownSessionFailure(failureFrom(e.error));
              }
              this.state = {
                kind: StateKind.Ready,
                value: withColumnsOfReply(getValueOfState(this.state), (getColumnsOfReply(getValueOfState(this.state)) - 1) & 0xffff),
              } as State;
            }
            if (
              getParamsOfReply(getValueOfState(this.state)) > 0 ||
              getColumnsOfReply(getValueOfState(this.state)) > 0 ||
              (hasEofPackets && !isEof)
            ) {
              return { kind: ReplyEventKind.None };
            }
            this.state = { kind: StateKind.Ready, value: { kind: ReplyKind.First } } as State;
            return { kind: ReplyEventKind.Prepared };
          }
          case ReplyKind.First:
            if (command === Command.Prepare) {
              if (kind !== PACKET_TYPE_OK) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
              const ok = StmtPrepareOKPacket.default();
              try {
                ok.decode(reader);
              } catch (e) {
                if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
                throw new ThrownSessionFailure(failureFrom(e.error));
              }
              const id = ok.statementId;
              const roomy2 = pinned(roomy<FieldType>(ok.numParams));
              const end = ok.numColumns;
              const all = pinned(new Vec<Pinned<ColumnDefinition41>>());
              all.reserve(end);
              for (let i = 0; i < end; i++) all.push(ColumnDefinition41.default());
              statement.become(new Statement(id, roomy2.moved(), all.moved()));
              if (ok.numParams === 0 && ok.numColumns === 0) return { kind: ReplyEventKind.Prepared };
              this.state = {
                kind: StateKind.Ready,
                value: { kind: ReplyKind.Definitions, params: ok.numParams, columns: ok.numColumns },
              } as State;
              return { kind: ReplyEventKind.None };
            }
            if (kind === PACKET_TYPE_OK) break;
            break arm2;
          case ReplyKind.NextResult:
            if (kind === PACKET_TYPE_OK) break;
            break arm2;
        }
        ok = viaAnyMysqlError(() => packet.ok());
        rows = null;
        break matched;
      }
      // The client never offers CLIENT_LOCAL_FILES.
      if (kind === PACKET_TYPE_LOCAL_INFILE) throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
      // MySQL's MAX_FIELDS. The count sizes an allocation.
      let columnCount2: u64;
      try {
        columnCount2 = packetReaderEncodedLenInt(reader);
      } catch (e) {
        if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
        throw new ThrownSessionFailure(failureFrom(e.error));
      }
      if (!(columnCount2 >= 1n && columnCount2 <= 0x1000n))
        throw new ThrownSessionFailure(failureFrom(AnyMysqlErrorError.UnexpectedPacket));
      const columnCount = usizeOf(columnCount2);
      this.state = { kind: StateKind.Ready, value: { kind: ReplyKind.Columns, received: 0 } } as State;
      if (statement.columns.length === columnCount) return { kind: ReplyEventKind.None };
      statement.columns.become(new Vec<Pinned<ColumnDefinition41>>());
      viaAnyMysqlError(() => statement.columns.reserve(columnCount));
      const x = (): Pinned<ColumnDefinition41> => {
        return ColumnDefinition41.default();
      };
      statement.columns.resizeWith(columnCount, x);
      return { kind: ReplyEventKind.ColumnsReplaced };
    }
    this.statusFlags = ok.statusFlags;
    const isLastResult = !statusFlagsHas(ok.statusFlags, StatusFlag.SERVER_MORE_RESULTS_EXISTS);
    this.state = { kind: StateKind.Ready, value: isLastResult ? { kind: ReplyKind.First } : { kind: ReplyKind.NextResult } } as State;
    return {
      kind: ReplyEventKind.Result,
      value: new MySQLQueryResult(
        /* resultCount */ rows ?? 0n,
        /* hasColumns */ rows !== null,
        ok.lastInsertId,
        ok.affectedRows,
        isLastResult,
      ),
    };
  }
}

/** Named for what the session waits for. */
export const enum StateKind {
  Dial,
  Greeting,
  /** The SSLRequest is written, or being written. */
  TlsHandshake,
  Verdict,
  PublicKey,
  SessionSetup,
  Ready,
  Failed,
}
export type State =
  | { readonly kind: StateKind.Dial }
  | { readonly kind: StateKind.Greeting }
  | { readonly kind: StateKind.TlsHandshake; readonly value: Pinned<Auth> }
  | { readonly kind: StateKind.Verdict; readonly value: Pinned<Auth> }
  | { readonly kind: StateKind.PublicKey; readonly value: Pinned<Auth> }
  | { readonly kind: StateKind.SessionSetup }
  | { readonly kind: StateKind.Ready; readonly value: Reply }
  | { readonly kind: StateKind.Failed };

class Auth implements Value {
  constructor(
    public plugin: AuthMethod | null,
    readonly nonce: Inline<Bytes, 20>,
    public switches: u8,
    public fullAuthenticationRequested: boolean,
  ) {}

  copy(): Auth {
    return new Auth(this.plugin, this.nonce.slice(), this.switches, this.fullAuthenticationRequested);
  }
}

/** How far the reply to the oldest command has come. */
export const enum ReplyKind {
  /** Any sequence id: a server can refuse a command before it has read all of its packets. */
  First,
  /** Of a prepared statement. How many are still to come. */
  Definitions,
  NextResult,
  Columns,
  Rows,
}
type Reply =
  | { readonly kind: ReplyKind.First }
  | { readonly kind: ReplyKind.Definitions; readonly params: u16; readonly columns: u16 }
  | { readonly kind: ReplyKind.NextResult }
  | { readonly kind: ReplyKind.Columns; readonly received: usize }
  | { readonly kind: ReplyKind.Rows; readonly count: u64; readonly columnsEofDue: boolean };

export const enum Command {
  Prepare,
  /** COM_STMT_EXECUTE or COM_QUERY. */
  Execute,
}

/** What the server said about a statement. */
export class Statement implements Value {
  constructor(
    public id: u32,
    readonly params: Inline<Pinned<Vec<FieldType>>>,
    readonly columns: Inline<Pinned<Vec<Pinned<ColumnDefinition41>>>>,
  ) {}

  moved(): Statement {
    return new Statement(this.id, this.params.moved(), this.columns.moved());
  }

  become(this: Pinned<Statement>, other: Statement): void {
    this.id = other.id;
    this.params.become(other.params);
    this.columns.become(other.columns);
  }

  static default(): Pinned<Statement> {
    return Statement.default2();
  }

  static default2(): Pinned<Statement> {
    "use inline";
    return new Statement(0, new Vec<FieldType>(), new Vec<Pinned<ColumnDefinition41>>());
  }
}

/** One whole payload, so nothing reads into the next one. */
export class Packet implements Value {
  constructor(
    readonly payload: Cow<Bytes, Pinned<Buf>>,
    public sequenceId: u8,
    /** The one behind its last part. */
    readonly nextSequenceId: u8,
    public cursor: usize,
  ) {}

  reader(this: Pinned<Packet>): StackReader {
    "use inline";
    return new StackReader(cowDeref_U8s(this.payload), new ToCursorOfPacket(this), new ToCursorOfPacket(this));
  }

  kind(this: Pinned<Packet>): PacketType | null {
    "use inline";
    const all = cowDeref_U8s(this.payload);
    return all.length > 0 ? all[0] : null;
  }

  /** A row starts with 0xFE only for a value of 16 MB or more. */
  isTerminator(this: Pinned<Packet>): boolean {
    return this.kind() === PACKET_TYPE_EOF && cowDeref_U8s(this.payload).length < PACKET_HEADER_MAX_PAYLOAD_LENGTH;
  }

  ok(this: Pinned<Packet>): Pinned<OKPacket> {
    const ok = OKPacket.default();
    ok.decodeInternal(this.reader());
    return ok;
  }

  eof(this: Pinned<Packet>): StatusFlags {
    const eof = EOFPacket.default();
    eof.decodeInternal(this.reader());
    return eof.statusFlags;
  }

  error(this: Pinned<Packet>): Pinned<ErrorPacket> {
    const err = ErrorPacket.default();
    err.decodeInternal(this.reader());
    return err;
  }

  /** An ERR says why the server drops the connection (KILL, wait_timeout, a host it does not take). */
  unasked(this: Pinned<Packet>): Failure {
    if (this.kind() !== PACKET_TYPE_ERROR) return failureFrom(AnyMysqlErrorError.UnexpectedPacket);
    try {
      return { kind: FailureKind.Server, value: this.error() };
    } catch (e) {
      if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
      return { kind: FailureKind.Protocol, value: e.error };
    }
  }
}

/** The connection cannot go on. */
export const enum FailureKind {
  Protocol,
  Server,
  UnsupportedPlugin,
}
export type Failure =
  | { readonly kind: FailureKind.Protocol; readonly value: AnyMysqlErrorError }
  | { readonly kind: FailureKind.Server; readonly value: Pinned<ErrorPacket> }
  | { readonly kind: FailureKind.UnsupportedPlugin; readonly value: Bytes };

export function failureFrom(err: AnyMysqlErrorError): Failure {
  return { kind: FailureKind.Protocol, value: err };
}

export const enum Event {
  None,
  /** Something was written to `out`. */
  Flush,
  Connected,
}

export const enum ReplyEventKind {
  None,
  Prepared,
  /** Ends the reply. */
  Refused,
  ColumnsReplaced,
  ColumnRedescribed,
  ColumnRenamed,
  Row,
  Result,
}
export type ReplyEvent =
  | { readonly kind: ReplyEventKind.None }
  | { readonly kind: ReplyEventKind.Prepared }
  | { readonly kind: ReplyEventKind.Refused; readonly value: Pinned<ErrorPacket> }
  | { readonly kind: ReplyEventKind.ColumnsReplaced }
  | { readonly kind: ReplyEventKind.ColumnRedescribed }
  | { readonly kind: ReplyEventKind.ColumnRenamed; readonly value: usize }
  | { readonly kind: ReplyEventKind.Row; readonly value: StackReader }
  | { readonly kind: ReplyEventKind.Result; readonly value: MySQLQueryResult };

function pluginNamed(name: Bytes): AuthMethod {
  "use inline";
  const authMethod = authMethodFromString(name);
  if (authMethod === null) throw new ThrownSessionFailure({ kind: FailureKind.UnsupportedPlugin, value: name });
  return authMethod;
}

export class ThrownSessionFailure {
  constructor(readonly error: Failure) {}
}

function viaAnyMysqlError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownAnyMysqlErrorError)) throw e;
    throw new ThrownSessionFailure(failureFrom(e.error));
  }
}
