"use on demand";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { type Aim, aim, aimed, boxed } from "../../../rust/pointers.ts";
import { Secrets, Wire, adoptWire, dial, nameServer, secureOf, secureWith } from "../../../rust/sockets.ts";
import { pinned } from "../../../rust/vec.ts";
import { OfPostgresSQLConnection, PostgresSQLConnection, ThrownActiveSocketSlot } from "../../ahead.ts";
import { ThrownExtSlotChannelChannel, ThrownRefPtrJSMySQLConnection } from "../../common/records.ts";
import type { ActiveSocketSlot } from "../../http/httpcontext.ts";
import { SSL } from "../boringssl-sys/boringssl.ts";
import { runSocket } from "../entry.ts";
import { UsSocketT } from "./us-socket.ts";
import { type RefPtr, ThrownRefPtrPostgresSQLConnection } from "../../ptr/index.ts";
import type { Channel } from "../../runtime/cli/test/parallel/channel.ts";
import { JSMySQLConnection } from "../../sql-jsc/mysql/jsmy-sqlconnection.ts";
import { SocketOwnerRef, newHandleCell2 } from "../../uws-sys/index.ts";
import {
  type AnySocket,
  type InternalSocket,
  InternalSocketKind,
  internalSocketGet,
  newSocketHandlerFrom,
  newSocketHandlerFromAny,
  newSocketHandlerTryFrom,
} from "../../uws-sys/socket.ts";
import { type ConnectTarget, ConnectTargetKind } from "../../uws-sys/socket-group.ts";
import type { SocketKind } from "../../uws-sys/socket-kind.ts";

function dropSocketOwnerRefJSMySQLConnectionFalse(socketOwnerRef: SocketOwnerRef<JSMySQLConnection, false>): void {
  socketOwnerRef.dropSelf();
  const x = socketOwnerRef.value;
  if (x !== null && x !== null) x.drop(JSMySQLConnection);
}

function dropSocketOwnerRefPostgresSQLConnectionFalse(socketOwnerRef: SocketOwnerRef<PostgresSQLConnection, false>): void {
  socketOwnerRef.dropSelf();
  const x = socketOwnerRef.value;
  if (x !== null && x !== null) x.drop(OfPostgresSQLConnection);
}

export function socketGroupConnectWithExt<IS_SSL extends Exact<boolean>>(
  kind: SocketKind,
  context: Secrets | null,
  target: ConnectTarget,
  given: i32,
  ext: ActiveSocketSlot,
  isSsl: IS_SSL,
): InternalSocket {
  const wire2: [Wire | null, SSL | null, i32] = [null, null, 0];
  const [wire, ssl, lookupError] = wire2;
  const ext2: ActiveSocketSlot | null = ext;
  const socket = pinned(new UsSocketT(wire, kind, ext2, ssl, lookupError));
  let place: Bytes;
  let port: i32;
  switch (target.kind) {
    case ConnectTargetKind.Host: {
      const { first: host, second: port2 } = target;
      place = host;
      port = port2;
      break;
    }
    case ConnectTargetKind.Unix:
      place = target.value;
      port = -1;
      break;
    case ConnectTargetKind.Fd: {
      const wire: Wire | null = adoptWire(target.fd, (event, code, data) => {
        runSocket(socket, event, code, data);
      });
      if (wire === null) throw new ThrownActiveSocketSlot(ext2);
      let x: true | ThrownWire;
      if (socket.wire === null) {
        socket.wire = wire as Wire | null;
        x = true;
      } else {
        x = new ThrownWire(wire);
      }
      return newSocketHandlerFromAny({ kind: InternalSocketKind.Connected, value: socket });
    }
  }
  const secrets = context !== null && isSsl ? context : null;
  const wire3 = dial(place, port, secrets, (event, code, data) => {
    runSocket(socket, event, code, data);
  });
  let x: true | ThrownWire;
  if (socket.wire === null) {
    socket.wire = wire3 as Wire | null;
    x = true;
  } else {
    x = new ThrownWire(wire3);
  }
  const secure = secureOf(wire3);
  socket.ssl = secure !== null ? SSL.of(secure) : null;
  return newSocketHandlerFromAny({ kind: InternalSocketKind.Connecting, value: boxed<Pinned<UsSocketT>>(socket).value });
}

export function socketGroupConnectWithExt_ExtSlotChannelChannelFalse(
  kind: SocketKind,
  context: Secrets | null,
  target: ConnectTarget,
  given: i32,
  ext: Channel,
): InternalSocket {
  const wire2: [Wire | null, SSL | null, i32] = [null, null, 0];
  const [wire, ssl, lookupError] = wire2;
  const box = boxed(ext);
  const socket = pinned(new UsSocketT(wire, kind, /* ext */ box, ssl, lookupError));
  let place: Bytes;
  let port: i32;
  switch (target.kind) {
    case ConnectTargetKind.Host: {
      const { first: host, second: port2 } = target;
      place = host;
      port = port2;
      break;
    }
    case ConnectTargetKind.Unix:
      place = target.value;
      port = -1;
      break;
    case ConnectTargetKind.Fd: {
      const wire = adoptWire(target.fd, (event, code, data) => {
        runSocket(socket, event, code, data);
      });
      if (wire === null) throw new ThrownExtSlotChannelChannel(box.value);
      let x: true | ThrownWire;
      if (socket.wire === null) {
        socket.wire = wire as Wire | null;
        x = true;
      } else {
        x = new ThrownWire(wire);
      }
      return newSocketHandlerFromAny({ kind: InternalSocketKind.Connected, value: socket });
    }
  }
  const secrets = context !== null && false ? context : null;
  const wire3 = dial(place, port, secrets, (event, code, data) => {
    runSocket(socket, event, code, data);
  });
  let x: true | ThrownWire;
  if (socket.wire === null) {
    socket.wire = wire3 as Wire | null;
    x = true;
  } else {
    x = new ThrownWire(wire3);
  }
  const secure = secureOf(wire3);
  socket.ssl = secure !== null ? SSL.of(secure) : null;
  return newSocketHandlerFromAny({ kind: InternalSocketKind.Connecting, value: boxed<Pinned<UsSocketT>>(socket).value });
}

function socketGroupConnectWithExt_SocketOwnerRefJSMySQLConnectionFalseFalse(
  kind: SocketKind,
  context: Secrets | null,
  target: ConnectTarget,
  given: i32,
  ext: SocketOwnerRef<JSMySQLConnection, false>,
): InternalSocket {
  const wire2: [Wire | null, SSL | null, i32] = [null, null, 0];
  const [wire, ssl, lookupError] = wire2;
  const ext2: SocketOwnerRef<JSMySQLConnection, false> | null = ext;
  const socket = pinned(new UsSocketT(wire, kind, ext2, ssl, lookupError));
  let place: Bytes;
  let port: i32;
  switch (target.kind) {
    case ConnectTargetKind.Host: {
      const { first: host, second: port2 } = target;
      place = host;
      port = port2;
      break;
    }
    case ConnectTargetKind.Unix:
      place = target.value;
      port = -1;
      break;
    case ConnectTargetKind.Fd: {
      const wire: Wire | null = adoptWire(target.fd, (event, code, data) => {
        runSocket(socket, event, code, data);
      });
      if (wire === null) throw new ThrownSocketOwnerRefJSMySQLConnectionFalse(ext2);
      let x: true | ThrownWire;
      if (socket.wire === null) {
        socket.wire = wire as Wire | null;
        x = true;
      } else {
        x = new ThrownWire(wire);
      }
      return newSocketHandlerFromAny({ kind: InternalSocketKind.Connected, value: socket });
    }
  }
  const secrets = context !== null && false ? context : null;
  const wire3 = dial(place, port, secrets, (event, code, data) => {
    runSocket(socket, event, code, data);
  });
  let x: true | ThrownWire;
  if (socket.wire === null) {
    socket.wire = wire3 as Wire | null;
    x = true;
  } else {
    x = new ThrownWire(wire3);
  }
  const secure = secureOf(wire3);
  socket.ssl = secure !== null ? SSL.of(secure) : null;
  return newSocketHandlerFromAny({ kind: InternalSocketKind.Connecting, value: boxed<Pinned<UsSocketT>>(socket).value });
}

function socketGroupConnectWithExt_SocketOwnerRefPostgresSQLConnectionFalseFalse(
  kind: SocketKind,
  context: Secrets | null,
  target: ConnectTarget,
  given: i32,
  ext: SocketOwnerRef<PostgresSQLConnection, false>,
): InternalSocket {
  const wire2: [Wire | null, SSL | null, i32] = [null, null, 0];
  const [wire, ssl, lookupError] = wire2;
  const ext2: SocketOwnerRef<PostgresSQLConnection, false> | null = ext;
  const socket = pinned(new UsSocketT(wire, kind, ext2, ssl, lookupError));
  let place: Bytes;
  let port: i32;
  switch (target.kind) {
    case ConnectTargetKind.Host: {
      const { first: host, second: port2 } = target;
      place = host;
      port = port2;
      break;
    }
    case ConnectTargetKind.Unix:
      place = target.value;
      port = -1;
      break;
    case ConnectTargetKind.Fd: {
      const wire: Wire | null = adoptWire(target.fd, (event, code, data) => {
        runSocket(socket, event, code, data);
      });
      if (wire === null) throw new ThrownSocketOwnerRefPostgresSQLConnectionFalse(ext2);
      let x: true | ThrownWire;
      if (socket.wire === null) {
        socket.wire = wire as Wire | null;
        x = true;
      } else {
        x = new ThrownWire(wire);
      }
      return newSocketHandlerFromAny({ kind: InternalSocketKind.Connected, value: socket });
    }
  }
  const secrets = context !== null && false ? context : null;
  const wire3 = dial(place, port, secrets, (event, code, data) => {
    runSocket(socket, event, code, data);
  });
  let x: true | ThrownWire;
  if (socket.wire === null) {
    socket.wire = wire3 as Wire | null;
    x = true;
  } else {
    x = new ThrownWire(wire3);
  }
  const secure = secureOf(wire3);
  socket.ssl = secure !== null ? SSL.of(secure) : null;
  return newSocketHandlerFromAny({ kind: InternalSocketKind.Connecting, value: boxed<Pinned<UsSocketT>>(socket).value });
}

export function initializedGroupConnect(
  context: Secrets | null,
  target: ConnectTarget,
  options: i32,
  owner: Pinned<RefPtr<JSMySQLConnection>>,
): void {
  let ownerLives = true;
  try {
    const socket = caught(
      () =>
        socketGroupConnectWithExt_SocketOwnerRefJSMySQLConnectionFalseFalse(
          JSMySQLConnection.KIND,
          context,
          target,
          options,
          SocketOwnerRef.new<JSMySQLConnection, false, typeof JSMySQLConnection>(owner.clone(JSMySQLConnection), JSMySQLConnection),
        ),
      ThrownSocketOwnerRefJSMySQLConnectionFalse,
    );
    if (!(socket instanceof ThrownSocketOwnerRefJSMySQLConnectionFalse)) {
      const to = owner.value.socket2();
      aim<AnySocket>(to, newHandleCell2(socket, false));
      return;
    }
    const rest = socket.error;
    try {
      ownerLives = false;
      throw new ThrownRefPtrJSMySQLConnection(owner);
    } finally {
      dropSocketOwnerRefJSMySQLConnectionFalse(rest);
    }
  } finally {
    if (ownerLives) owner.drop(JSMySQLConnection);
  }
}

export function initializedGroupConnect_PostgresSQLConnectionFalse(
  context: Secrets | null,
  target: ConnectTarget,
  options: i32,
  owner: Pinned<RefPtr<PostgresSQLConnection>>,
): void {
  let ownerLives = true;
  try {
    const socket = caught(
      () =>
        socketGroupConnectWithExt_SocketOwnerRefPostgresSQLConnectionFalseFalse(
          PostgresSQLConnection.KIND,
          context,
          target,
          options,
          SocketOwnerRef.new<PostgresSQLConnection, false, typeof OfPostgresSQLConnection>(
            owner.clone(OfPostgresSQLConnection),
            OfPostgresSQLConnection,
          ),
        ),
      ThrownSocketOwnerRefPostgresSQLConnectionFalse,
    );
    if (!(socket instanceof ThrownSocketOwnerRefPostgresSQLConnectionFalse)) {
      const to = owner.value.socket2();
      aim<AnySocket>(to, newHandleCell2(socket, false));
      return;
    }
    const rest = socket.error;
    try {
      ownerLives = false;
      throw new ThrownRefPtrPostgresSQLConnection(owner);
    } finally {
      dropSocketOwnerRefPostgresSQLConnectionFalse(rest);
    }
  } finally {
    if (ownerLives) owner.drop(OfPostgresSQLConnection);
  }
}

export function initializedGroupAdoptTls<
  O extends { socket2(): Aim<AnySocket>; socket3(): Aim<AnySocket> },
  OClass extends { readonly KIND2: SocketKind; rcDeref(this_: O | null): void },
>(owner: O, context: Secrets, name: Bytes | null, classOfO: OClass): true | null {
  const to = owner.socket2();
  const plain = newSocketHandlerTryFrom(aimed<AnySocket>(to));
  if (plain === null) return null;
  const original = internalSocketGet(plain);
  if (original === null) return null;
  const wire = original.wire;
  if (wire === null) return null;
  secureWith(wire, context);
  const secureOf2 = secureOf(wire);
  original.ssl = secureOf2 !== null ? SSL.of(secureOf2) : null;
  original.kind = classOfO.KIND2;
  const before = original.extPtr<SocketOwnerRef<O, false>>()!;
  const old = before.value;
  before.value = null as Pinned<RefPtr<O>> | null;
  original.ext = SocketOwnerRef.new<O, true, OClass>(old, classOfO);
  const ssl = original.ssl;
  if (ssl === null) return null;
  nameServer(ssl.value, name ?? NOTHING);
  const to2 = owner.socket3();
  aim<AnySocket>(to2, newHandleCell2(newSocketHandlerFrom(original), true));
  return true;
}

class ThrownSocketOwnerRefJSMySQLConnectionFalse {
  constructor(readonly error: SocketOwnerRef<JSMySQLConnection, false>) {}
}

class ThrownSocketOwnerRefPostgresSQLConnectionFalse {
  constructor(readonly error: SocketOwnerRef<PostgresSQLConnection, false>) {}
}

class ThrownWire {
  constructor(readonly error: Wire) {}
}
