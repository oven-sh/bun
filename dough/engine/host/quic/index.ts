"use dough";
// What node:quic is built on
import { atom } from "dough";
import * as E from "../../index.ts";
import { JSObject, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { typeErrorWith } from "../net/shared.ts";
import { expose, invalidArgument } from "../system.ts";
import { EndpointObject } from "./endpoint.ts";
import { SessionObject } from "./session.ts";
import { script } from "./shared.ts";
import { defineStreams } from "./stream.ts";

const CALLBACKS =
  "EndpointClose SessionApplication SessionClose SessionEarlyDataRejected SessionGoaway SessionDatagram SessionDatagramStatus SessionHandshake " +
  "SessionKeyLog SessionQlog SessionNew SessionNewToken SessionOrigin SessionPathValidation SessionTicket SessionVersionNegotiation " +
  "StreamAvailable StreamBlocked StreamClose StreamCreated StreamDrain StreamHeaders StreamReset StreamStopSending StreamTrailers";

export function quic(addresses: JS): JSObject {
  const made = E.newObject();
  script.addresses = E.toObject(addresses);
  defineStreams();
  SessionObject.install();
  made.append("Endpoint", EndpointObject.install(), P.All);
  expose(made, "setCallbacks", 1, (self, args) => {
    const given = args.at(0);
    if (!(given instanceof JSObject)) invalidArgument("callbacks", "of type object", given);
    if (script.callbacks !== null) return undefined;
    const missing = CALLBACKS.split(" ").find(name => !E.isCallable(given.getProp(atom("on" + name))));
    if (missing !== undefined) throw typeErrorWith("ERR_MISSING_ARGS", "Missing Callback: on" + missing);
    return void (script.callbacks = given);
  });
  return made;
}
