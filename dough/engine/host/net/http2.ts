"use dough";
// What node:http2 finds in native code in Bun
import { latin1 } from "dough";
import { live } from "../../../bun/http2/asking.ts";
import { live as overQuic } from "../../../bun/http3/asking.ts";
import { Code, LAST_ID } from "../../../bun/http2/outbound.ts";
import { State } from "../../../bun/http2/stream.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { bytesOf, errorWithCode, expose, integer } from "../system.ts";
import { byteText, Purpose } from "./http2-fields.ts";
import { Callback, Exchange, Session } from "./http2-session.ts";
import { encoded } from "./node-response.ts";
import { copyOf, Native, option, refuse, typeErrorWith } from "./shared.ts";

class Parser extends Loose {
  constructor(
    shape: E.Shape,
    readonly session: Session,
  ) {
    super(shape);
  }
}

function record(names: string, values: number[]): JS {
  const o = E.newObject();
  names.split(" ").forEach((name, i) => o.create(E.keyOfString(name), values[i]));
  return o;
}

function originsFrom(given: JS): string[] {
  const origins = (given instanceof E.JSArray ? E.listFrom(given) : typeof given === "string" ? [given] : []).map(byteText);
  if (origins.reduce<int>((sum, origin) => sum + origin.length + 2, 0) <= 16384) return origins;
  throw typeErrorWith("ERR_HTTP2_ORIGIN_LENGTH", "HTTP/2 ORIGIN frames are limited to 16382 bytes");
}

function idFrom(v: JS, name: string): u32 {
  if (typeof v !== "number") throw typeErrorWith("ERR_INVALID_ARG_TYPE", name + " must be a number");
  if (!Number.isInteger(v)) throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", name + " must be an integer (received " + E.toStr(v) + ")");
  return E.toUint32(v);
}

export function defineHttp2(into: JSObject): void {
  expose(into, "liveInFetch", 0, () => E.newArray([live.sessions, live.streams, overQuic.sessions, overQuic.streams]));
  const c = new Native<Parser>("H2FrameParser", v => (v instanceof Parser ? v : null));
  const method = (name: Atom, arity: u8, body: Own<(s: Session, args: Args) => JS>): void =>
    c.method(name, arity, (p, args) => body(p.session, args));
  /** The first argument is the number of a stream. */
  const about = (name: Atom, arity: u8, otherwise: JS, body: Own<(s: Session, x: Exchange, args: Args) => JS>): void =>
    c.method(name, arity, (p, args) => {
      const x = p.session.streams.get(E.toUint32(args.at(0)));
      return x === undefined ? otherwise : body(p.session, x, args);
    });
  method("altsvc", 3, (s, args) => {
    const origin = byteText(args.at(0)),
      value = byteText(args.at(1)),
      id = E.toUint32(args.at(2));
    if (origin.length + value.length > 16382)
      throw typeErrorWith("ERR_HTTP2_ALTSVC_LENGTH", "HTTP/2 ALTSVC frames are limited to 16382 bytes");
    return id === 0 || s.streams.has(id) ? void s.sendAlternative(id, origin, value) : undefined;
  });
  method("bufferSize", 0, s => s.buffered);
  method("detach", 1, (s, args) => void s.detach(E.toBoolean(args.at(0))));
  method("emitErrorToAllStreams", 1, (s, args) => {
    const code = E.toUint32(args.at(0));
    return void s.those.forEach(x => s.reset(x, code, false));
  });
  method("flush", 1, (s, args) => s.flushFor(args.at(0) === true));
  method("forEachStream", 2, (s, args) => void s.forEach(args.at(0), args.at(1) === true));
  method("getCurrentState", 0, s =>
    record(
      "effectiveLocalWindowSize effectiveRecvDataLength nextStreamID lastProcStreamID remoteWindowSize localWindowSize " +
        "deflateDynamicTableSize inflateDynamicTableSize outboundQueueSize",
      [
        s.window,
        s.window,
        s.nextId,
        s.lastId,
        s.remote.window,
        s.intake.size,
        s.local.tableSize,
        s.local.tableSize,
        s.waitingFrames,
      ],
    ),
  );
  method("getFrameCounters", 0, s => record("framesReceived framesSent", [s.framesReceived, s.framesSent]));
  method("getNextStream", 0, s => s.openNext());
  about("getStreamContext", 1, undefined, (s, x) => x.context);
  about("getStreamState", 1, undefined, (s, { intake, state }) =>
    record("localWindowSize state localClose remoteClose sumDependencyWeight weight", [
      intake.size,
      state,
      [State.HalfClosedLocal, State.ReservedRemote, State.Closed].includes(state) ? 1 : 0,
      [State.HalfClosedRemote, State.ReservedLocal, State.Closed].includes(state) ? 1 : 0,
      0,
      16,
    ]),
  );
  method("goaway", 3, (s, args) => {
    const code = E.toUint32(args.at(0)),
      id = E.toInt32(args.at(1)),
      why = latin1(bytesOf(args.at(2), "opaqueData").subarray(0, 16777208));
    return why.length + 8 > 16777215 ? undefined : void s.goAway(code, id > 0 ? id : s.lastPeerId, why);
  });
  method("hasOpenStreams", 0, s => s.openLocal + s.openByPeer > 0);
  method("hasRejectedSend", 0, s => s.hasRejectedSend);
  about("isStreamClosed", 1, true, (s, x) => x.isClosed);
  about("noTrailers", 1, undefined, (s, x) => void (x.isClosed || s.endWithoutTrailers(x)));
  method("origin", 1, (s, args) => void s.sendOrigins(originsFrom(args.at(0))));
  method("ping", 3, (s, args) => {
    const payload = copyOf(bytesOf(args.at(0), "payload").subarray(0, 9));
    if (payload.length !== 8) throw errorWithCode(realm.rangeErrorProto, "ERR_HTTP2_PING_LENGTH", "HTTP2 ping payload must be 8 bytes");
    return s.sendPing(payload, args.at(1), args.at(2));
  });
  method("pushPromise", 4, (s, args) => s.push(idFrom(args.at(0), "parentId"), idFrom(args.at(1), "promisedId"), args.at(2), args.at(3)));
  method("read", 1, (s, args) => void s.read(copyOf(bytesOf(args.at(0), "data"))));
  method("readHeldInput", 0, s => void s.readHeld());
  method("refusePushesAbove", 1, (s, args) => {
    const last = E.toUint32(args.at(0));
    return void s.those.filter(x => x.isLocal && x.id > last).forEach(x => s.reset(x, Code.Refused, false));
  });
  about("releaseStream", 2, true, (s, x, args) => s.letGo(x, args.at(1) === true));
  about("request", 2, undefined, (s, x, args) => void (x.isClosed || s.request(x, args)));
  about("rstStream", 2, undefined, (s, x, args) => void s.reset(x, E.toUint32(args.at(1)), true));
  about("sendTrailers", 3, undefined, (s, x, args) => void (x.isClosed || s.sendTrailers(x, args.at(1), args.at(2))));
  method("setLocalWindowSize", 1, (s, args) => void s.setWindow(integer(args.at(0), "windowSize", 0, LAST_ID) >>> 0));
  method("setNativeSocket", 1, (s, args) => void s.attach(args.at(0)));
  method("setNextStreamID", 1, (s, args) => {
    const next = E.toUint32(args.at(0));
    return void (s.lastId = Math.max(next - ((next % 2 === 0) === s.isServer ? 2 : 1), s.lastId));
  });
  about("setStreamContext", 2, undefined, (s, x, args) => void s.setContext(x, args.at(1)));
  about("setStreamReading", 2, undefined, (s, x, args) => void s.setPaused(x, args.at(1) !== true));
  method("settings", 3, (s, args) => void s.changeSettings(args.at(0), args.at(1), args.at(2)));
  method("validateRequest", 1, (s, args) => void s.draft(Purpose.Request, args.at(0), null));
  method("writeStream", 3, (s, args) => {
    const x = s.streams.get(E.toUint32(args.at(0))),
      data = args.at(1),
      callback = args.at(4);
    if (x === undefined) return E.isCallable(callback) && new Callback(callback).run(), false;
    const state = s.write(x, data === "" ? data : encoded(data, args.at(2)), args.at(3) === true, callback, args.at(5) === true, false);
    return state >= 0 && state;
  });
  const make = c.finish(0, (args, shape) => {
    const options = args.at(0);
    if (!(options instanceof JSObject)) refuse("expected options as argument");
    const session = new Session(option(options, "type") === 0);
    session.configure(options);
    return new Parser(shape, session);
  });
  into.append("H2FrameParser", make, P.All);
}
