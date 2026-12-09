"use dough";
// For who cannot go on without the address. Nothing else happens meanwhile.
import { sys } from "dough";
import type { Errno } from "dough";
import { fillQuickly } from "../crypto/random.ts";
import { Address, Family, isWellFormed, literalAddress, lookUp } from "../net/address.ts";
import { imagination } from "../net/imagined.ts";
import { inPlaceOf } from "../sys/preloaded.ts";
import type { Found } from "../sys/preloaded.ts";
import { answers, Entry, Failure, isHost, queryFor, questionFor, Reading, Type } from "./message.ts";
import { Settings } from "./settings.ts";

export const NOT_FOUND = -3008;
export const NO_ADDRESS = -3007;
export const TRY_AGAIN = -3001;

export function isOfLookUp(error: int): boolean {
  return error <= -3000 && error >= -3014;
}

/** By what `getaddrinfo` returns, from -1 down */
const OF_STATUS: i32[] = [-3002, NOT_FOUND, TRY_AGAIN, -3004, NO_ADDRESS, -3005, -3011, -3010, -3000, -3006, -3004, -3009];

/** As libuv numbers it */
export function errorOf({ status, errno }: Found): i32 {
  if (status === -11 && errno > 0) return 0 - errno;
  return status === 0 ? 0 : status === 12 ? -3013 : status === 13 ? -3014 : ((status < 0 ? OF_STATUS.at(-1 - status) : undefined) ?? -3004);
}

export function errorOfLookUp(failure: Failure): -3008 | -3001 {
  return [Failure.None, Failure.NoData, Failure.NotFound, Failure.BadName, Failure.BadFamily, Failure.FormatError].includes(failure) ? NOT_FOUND : TRY_AGAIN;
}

/** What it says goes `into`. The questions that it has answered are taken out. */
function ask(server: Address, questions: string[], patience: number, into: Entry[], failures: Set<Failure>): void {
  const opened = sys.socket(server.family === Family.V6 ? 10 : 2, 0o4002);
  if (typeof opened === "number") return;
  using fd = opened;
  const id = new Uint8Array(2), room = new Uint8Array(4096), asked = new Int32Array([fd.number, 1]);
  fillQuickly(id);
  if (sys.connect(fd, server.bytes) < 0) return;
  for (const each of questions) if (sys.send(fd, queryFor(id[0] * 256 + id[1], each).subarray(2), 0) < 0) return;
  const end = performance.now() + patience;
  for (let awaited = questions.length; awaited > 0 && performance.now() < end; ) {
    sys.pollNumbers(asked, Math.ceil(end - performance.now()) | 0);
    const count = sys.receive(fd, room, 0);
    if (count === -11 || count === -4) continue;
    if (count < 0) return;
    const reply = room.subarray(0, count), found: Entry[] = [];
    const at = questions.findIndex(each => answers(reply, each));
    if (at < 0 || reply[0] !== id[0] || reply[1] !== id[1]) continue;
    awaited--;
    const failure = new Reading().reply(reply, questions[at], found);
    failures.add(failure);
    if (errorOfLookUp(failure) === TRY_AGAIN) continue;
    questions.splice(at, 1);
    into.push(...found);
  }
}

/** At least one. IPv6 comes first. */
export function lookUpNow(host: string, port: u16): Address[] | Errno {
  const isName = isWellFormed(host) && literalAddress(host, port) === null;
  const told = (isName ? inPlaceOf("getaddrinfo") : null)?.addressesOf(host, port, [1, 0, 1], null) ?? null;
  if (told !== null) {
    const all = told.parts.map(bytes => new Address(bytes.slice()));
    if (all.length === 0) return (told.status === -11 && told.errno === 0 ? NOT_FOUND : errorOf(told) || NO_ADDRESS) as Errno;
    return all.filter(a => a.family === Family.V6).concat(all.filter(a => a.family !== Family.V6));
  }
  const known = lookUp(host, port);
  if (known.length > 0) return known;
  if (!isWellFormed(host) || !isHost(host, false) || imagination.isOn) return NOT_FOUND;
  const settings = new Settings(false), failures = new Set<Failure>();
  for (const name of settings.candidates(host)) {
    const six = questionFor(name, Type.AAAA), four = questionFor(name, Type.A), found: Entry[] = [];
    const questions = six === null || four === null ? [] : [six, four];
    for (let i = 0; i < settings.tries * settings.servers.length && questions.length > 0 && found.length === 0; i++) {
      ask(settings.servers[i % settings.servers.length], questions, settings.timeout, found, failures);
    }
    const all = [Type.AAAA, Type.A].flatMap<Address>(type => found.filter(e => e.type === type).map(e => Address.parse(e.texts[0], port)!));
    if (all.length > 0) return all;
    if (questions.length > 0) return TRY_AGAIN;
  }
  return failures.has(Failure.NoData) ? NO_ADDRESS : NOT_FOUND;
}
