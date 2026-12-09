"use dough";
import { atomicLoad, collectGarbage, heapMade, weaveAhead } from "dough";
import type { Port } from "dough";
import { keepOff, letGo } from "../bun/net/processors.ts";
import { Goods, interpret, shortAnswer } from "./index.ts";
import type { Answer, Entry, Letter } from "./index.ts";
import { unpack } from "./plait/draft.ts";
import { planned } from "./plait/planning.ts";
import { braidedFor, takeNotice } from "./wasm/index.ts";
import { giveUpRoom, planCloth, readSketch, size } from "./weave-plan.ts";

/** Nothing is left to be given back after the answer, as the process may be copied then. */
function answerTo(letter: Own<Letter>): Answer {
  if (letter.what === Goods.Braid) return braidedFor(letter);
  if (letter.what === Goods.Cloth) {
    const units = readSketch(letter);
    weaveAhead<Entry>(interpret, planCloth(units), units, letter.ticket >>> 0);
    return shortAnswer("", size);
  }
  unpack(letter);
  return planned(letter.ticket >>> 0, () => {});
}

/** So much is made before it tidies up. Nobody waits for it but for one answer. */
const LITTER = 2 << 20;

/** To be woken costs who sends more than it costs to look for oneself: so often, each 0.2 ms, after the last answer. */
const LOOKS = 15;

export default function run(parent: Own<Port<Answer, Letter>>): void {
  using port = parent;
  const first = port.receive(), waiting: Letter[] = [];
  if (first === null) return;
  keepOff();
  const nap = new BigInt64Array(2);
  nap[1] = 200000n;
  collectGarbage(true);
  port.send(shortAnswer("", 0));
  for (let tidyAt = heapMade(); ; ) {
    for (let left = LOOKS; left > 0 && waiting.length === 0 && !port.hasNews; left--) port.doze(nap);
    if (waiting.length === 0 && !port.hasNews) letGo();
    while (waiting.length === 0 || port.hasNews) {
      const letter = port.receive();
      if (letter === null) return;
      if (letter.what === Goods.Braid) takeNotice(letter);
      waiting.push(letter);
    }
    keepOff();
    const asked = (i: int): u64 => atomicLoad(first.bytes, 4 * (waiting[i].ticket | 0), 2);
    let next = 0;
    for (let i = 1; i < waiting.length; i++) if (asked(i) > asked(next)) next = i;
    const ticket = waiting[next].ticket, answer = answerTo(waiting.splice(next, 1).pop()!);
    answer.ticket = ticket;
    if (heapMade() > tidyAt + (waiting.length === 0 && !port.hasNews ? LITTER : 4 * LITTER)) {
      giveUpRoom(0);
      collectGarbage(true);
      tidyAt = heapMade();
    }
    port.send(answer);
  }
}
