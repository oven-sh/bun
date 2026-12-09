"use dough";
"use on demand";
// What follows when the graph has been built, on whichever thread
import { plaitAhead } from "dough";
import { shortAnswer } from "../index.ts";
import type { Answer } from "../index.ts";
import { shorten } from "./brief.ts";
import { Term, terms } from "./draft.ts";
import { flatten } from "./flat.ts";
import { plaited } from "./forms.ts";
import type { Plaited } from "./forms.ts";
import { Unfit } from "./graph.ts";
import { letBeOdd } from "./odd.ts";
import { takeShortcuts } from "./shortcuts.ts";
import { Sewing } from "./sew.ts";
import { keepSingle } from "./single.ts";
import { tamper } from "./tamper.ts";
import { pairElements, pairUp } from "./pairs.ts";
import { bringNear, hoist, layIn, leaveSums, prune, putOff, setAside, settleDown, spell, spreadOut, unbox } from "./tidy.ts";

const sewing = new Sewing();

function tidy(): void {
  hoist(terms.all[Term.KeepsRows] !== 0, terms.all[Term.KeepsApart] !== 0);
  prune(terms.all[Term.DropsDoubts] !== 0);
  if (flatten()) prune(false);
  if (leaveSums()) prune(false);
  if (shorten()) prune(false);
  if (keepSingle()) prune(false);
  takeShortcuts();
  setAside();
  spell();
  unbox();
  pairElements();
  settleDown();
  spreadOut();
  bringNear();
  putOff();
  pairUp();
  letBeOdd();
  layIn();
}

/** With a ticket it is made as well, if that can be done. */
export function planned(ticket: u32, show: () => void): Answer {
  try {
    tidy();
    show();
    sewing.sew();
  } catch (e) {
    if (e instanceof Unfit) return shortAnswer(e.message, 0);
    throw e;
  }
  const exits = new Uint16Array(sewing.exits.size);
  for (let i = 0; i < exits.length; i++) exits[i] = sewing.exits.all[i];
  const plan = sewing.plan.subarray(0, sewing.count * 8), wanted = sewing.wanted.all.slice(0, sewing.wanted.size);
  tamper(plan, sewing.known);
  const isMade = ticket !== 0 && plaitAhead<Plaited>(plaited, plan, sewing.known, ticket);
  const known = sewing.known.slice(0, isMade ? 0 : sewing.known.length);
  return { ticket: 0, trouble: "", size: sewing.count, plan: plan.slice(0, isMade ? 0 : plan.length), known, exits, wanted };
}
