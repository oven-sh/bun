"use dough";
import { alsoShared, atomicAdd, int, sleep } from "dough";
import type { Port } from "dough";
import * as E from "./index.ts";
import { JSObject, realm } from "./index.ts";
import type { JS } from "./index.ts";
import { installShell, runTimers, show } from "./shell.ts";

/** First the script and the counter of the reports, then what is broadcast. */
export type ToAgent = { script: string; bytes: Uint8Array; most: E.SizeOrAll; id: number };
/** A turn of -1 says that something has arrived. */
export type FromAgent = { turn: int; text: string };

export function newAgent(host: JSObject): JSObject {
  const agent = E.newObject();
  host.append("agent", agent, E.P.All);
  E.method(agent, "sleep", 1, (self, args) => void sleep(E.toNumber(args.at(0))));
  E.method(agent, "monotonicNow", 0, () => performance.now());
  return agent;
}

class Line {
  constructor(
    readonly port: Port<FromAgent, ToAgent>,
    readonly first: ToAgent,
  ) {}

  report(text: string): void {
    this.port.send({ turn: int(atomicAdd(this.first.bytes, 0, 2, 1n)), text });
  }
}

export default function run(parent: Own<Port<FromAgent, ToAgent>>): void {
  const first = parent.receive()!;
  const line = new Line(parent, first);
  let receiver: JS = undefined;
  let hasLeft = false;
  E.installBuiltins(realm);
  installShell();
  const agent = newAgent(E.namespace("$262"));
  E.method(agent, "receiveBroadcast", 1, (self, args) => void (receiver = args.at(0)));
  E.method(agent, "report", 1, (self, args) => void line.report(E.toStr(args.at(0))));
  E.method(agent, "leaving", 0, () => void (hasLeft = true));
  line.port.send({ turn: -1, text: "" });
  E.attempt(
    () => {
      E.evaluateScript(line.first.script, "agent");
      const sent = receiver === undefined ? null : line.port.receive();
      if (sent !== null) {
        line.port.send({ turn: -1, text: "" });
        E.call2(receiver, undefined, E.newBuffer(E.Block.shared(alsoShared(sent.bytes), sent.most)), sent.id);
      }
      runTimers(() => hasLeft);
    },
    thrown => line.report("uncaught " + show(thrown)),
  );
}
