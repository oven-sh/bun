"use dough";
// What node:dns and Bun.dns are made of
import { latin1 } from "dough";
import { errorOf } from "../../../bun/dns/at-once.ts";
import { Count, counted } from "../../../bun/dns/board.ts";
import { areLoopbackOfOneFamily, prefetch, teach, tryFirst } from "../../../bun/dns/dial.ts";
import { Answer, Asker, Resolver, systemResolver } from "../../../bun/dns/resolver.ts";
import { serviceAt } from "../../../bun/dns/settings.ts";
import { Address, Family, isLocalhost, isWellFormed } from "../../../bun/net/address.ts";
import { currentOwner, loop, post, rightAfter, soon, takeTurn, Task } from "../../../bun/net/poller.ts";
import type { Owner } from "../../../bun/net/poller.ts";
import { Found, inPlaceOf, Seeker } from "../../../bun/sys/preloaded.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { expose, strings } from "../system.ts";
import { Handler, Native, refuse } from "./shared.ts";

class ResolverObject extends Loose {
  constructor(
    shape: E.Shape,
    readonly resolver: Resolver,
  ) {
    super(shape);
  }
}

class Telling extends Task {
  constructor(
    private readonly whom: Handler,
    private readonly what: JS,
  ) {
    super();
  }

  run(): void {
    this.whom.call(undefined, this.what, undefined, undefined, 1, thrown => void E.host.report(thrown));
    checkpoint();
  }
}

/** The number of a failure, or for each record its type, how long it lasts, its numbers and its texts */
function valueOf(answer: Answer): JS {
  if (answer.failure !== 0) return answer.failure;
  return E.newArray(
    answer.entries.map<JS | Empty>(e => E.newArray([e.type, e.ttl, E.newArray(e.numbers.map<JS | Empty>(n => n)), strings(e.texts)])),
  );
}

class Question extends Asker {
  early: Answer | null = null;
  isAsked = false;

  constructor(private readonly whom: Handler) {
    super();
  }

  answered(answer: Answer): void {
    if (this.isAsked) post(new Telling(this.whom, valueOf(answer)), this.owner);
    else this.early = answer;
  }
}

/** It is told the status, the error as libuv has it, and the texts. */
class Curious extends Seeker {
  private readonly owner: Owner | null = currentOwner();
  private readonly era: E.Era = E.realm.era;

  constructor(
    private readonly whom: Handler,
    private readonly textOf: (part: Uint8Array) => string,
  ) {
    super();
  }

  found(found: Found): void {
    if (this.era.isOver) return;
    soon(new Telling(this.whom, E.newArray([found.status, errorOf(found), strings(found.parts.map(part => this.textOf(part)))])), this.owner);
  }
}

/** It returns the answer if it is known at once. Else the first argument gets it. */
function asking(args: Args, ask: (asker: Asker) => void): JS {
  const q = new Question(new Handler(args.at(0)));
  ask(q);
  q.isAsked = true;
  return q.early === null ? undefined : valueOf(q.early);
}

const last = { turn: -1, owner: null as Owner | null, number: 0 };

/** The same for questions that may share an answer */
function occasion(): int {
  const owner = currentOwner();
  if (last.turn !== loop.turns || last.owner !== owner) last.number++;
  [last.turn, last.owner] = [loop.turns, owner];
  return last.number;
}

function addressOf(v: JS, port: JS): Address {
  return Address.parse(E.toStr(v), E.toInt32(port) & 0xffff) ?? refuse("Invalid IP address");
}

export function defineNames(n: JSObject): void {
  const c = new Native<ResolverObject>("Resolver", v => (v instanceof ResolverObject ? v : null));
  c.method("ask", 3, (r, args) => asking(args, asker => r.resolver.ask(E.toStr(args.at(1)), E.toInt32(args.at(2)) & 0xffff, asker)));
  c.method("lookUp", 4, (r, args) => asking(args, asker => r.resolver.lookUp(E.toStr(args.at(1)), E.toInt32(args.at(2)), E.toInt32(args.at(3)), asker)));
  c.method("reverse", 3, (r, args) => asking(args, asker => r.resolver.reverse(addressOf(args.at(1), 0), args.at(2) === true, asker)));
  c.getter("isBusy", r => r.resolver.isBusy);
  c.getter("isGuessing", r => r.resolver.isGuessing);
  c.method("cancel", 0, r => void r.resolver.cancel());
  c.getter("servers", r =>
    E.newArray(r.resolver.addresses.map<JS | Empty>(a => (a.port === 53 ? a.ip : (a.ip.includes(":") ? "[" + a.ip + "]:" : a.ip + ":") + a.port))),
  );
  c.method("setServers", 0, (r, args) => {
    const all: Address[] = [];
    for (let i = 0; i + 1 < args.length; i += 2) all.push(addressOf(args.at(i), args.at(i + 1)));
    return void r.resolver.setServers(all);
  });
  c.method(
    "setOrigin",
    2,
    (r, args) => void r.resolver.setOrigin(Address.parse(E.toStr(args.at(0)), 0), Address.parse(E.toStr(args.at(1)), 0)),
  );
  const number = (v: JS): int => Math.max(E.toInt32(v), 0);
  const made = c.finish(
    3,
    (args, shape) => new ResolverObject(shape, new Resolver(number(args.at(0)), number(args.at(1)), number(args.at(2)))),
  );
  n.append("Resolver", made, P.All);
  expose(n, "systemResolver", 0, () => new ResolverObject(E.rootShape(c.proto), systemResolver()));
  expose(n, "occasion", 0, () => occasion());
  expose(n, "isPreloaded", 1, (self, args) => inPlaceOf(E.toStr(args.at(0))) !== null);
  expose(n, "askForAddresses", 7, (self, args) => {
    const hints = [3, 4, 5, 6].map<i32>(i => E.toInt32(args.at(i))), curious = new Curious(new Handler(args.at(0)), part => new Address(part.slice()).ip);
    inPlaceOf("getaddrinfo")?.addressesOf(E.toStr(args.at(1)), E.toInt32(args.at(2)) & 0xffff, hints.slice(hints.some(n => n !== 0) ? 0 : 4), curious);
    return undefined;
  });
  expose(n, "askForName", 3, (self, args) => {
    const curious = new Curious(new Handler(args.at(0)), part => latin1(part));
    return void inPlaceOf("getnameinfo")?.nameOf(addressOf(args.at(1), args.at(2)).bytes, curious);
  });
  expose(n, "prefetch", 1, (self, args) => void prefetch(E.toStr(args.at(0))));
  expose(n, "tryFirst", 1, (self, args) => void tryFirst(args.at(0) === "ipv4first" ? 4 : args.at(0) === "ipv6first" ? 6 : 0));
  expose(n, "isLocalhost", 1, (self, args) => isLocalhost(E.toStr(args.at(0))));
  expose(n, "areLoopbackOfOneFamily", 1, (self, args) => areLoopbackOfOneFamily(E.listFrom(E.toObject(args.at(0))).map(ip => addressOf(ip, 0))));
  expose(n, "teachName", 2, (self, args) => {
    const all = E.listFrom(E.toObject(args.at(1))).map(each => addressOf(each, 0).ip);
    return E.arrayOf(teach(E.toStr(args.at(0)), all).map<JS>(address => (address.family === Family.V6 ? 6 : 4)));
  });
  expose(n, "namesKept", 0, () => E.arrayOf([Count.Hits, Count.Joined, Count.Misses, Count.Size, Count.Errors, Count.Calls].map<JS>(what => counted(what))));
  expose(n, "serviceAt", 1, (self, args) => serviceAt(E.toInt32(args.at(0)) & 0xffff));
  expose(n, "isWellFormed", 1, (self, args) => isWellFormed(E.toStr(args.at(0))));
  expose(n, "soon", 2, (self, args) => void rightAfter(new Telling(new Handler(args.at(0)), args.at(1))));
  expose(n, "inTurn", 2, (self, args) => void soon(new Telling(new Handler(args.at(0)), args.at(1))));
  expose(n, "takeTurn", 0, () => void takeTurn());
  expose(n, "preferAsyncStack", 2, (self, args) => {
    const [e, promise] = [args.at(0), args.at(1)];
    return e instanceof E.ErrorObject && promise instanceof E.JSPromise && E.preferWaiting(e, promise);
  });
}
