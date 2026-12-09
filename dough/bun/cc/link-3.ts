// Made by tools/from-rust/cc.sh.
import { u64, wrapU64 } from "dough";
import { BYTES_OF_PROGRAM, CODE } from "./constants.ts";
import { G_DEFINED } from "./constants-2.ts";
import { Failed } from "./records-2.ts";
import { Link } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { errInAssembly } from "./asm-unit.ts";
import { compileLate } from "./stmt-4.ts";
import { diagnosticFrom, globalOptimizesAhead } from "./program.ts";
import { objectStateMayDefineMore } from "./object.ts";
import { describeFunctionsOfObjects } from "./object-2.ts";
import { hasToRelocate, relocateObjects } from "./object-relocation.ts";
import { optimizeWhatIsUsed } from "./tier-2.ts";
import { addToWord, areaOf, fail, flush, writeSizesOfThreadLocals } from "./link.ts";
import { aliased, fillInWhatWaitsFor, finalAddress, linkImport, noteAddress, noteImport, publish } from "./link-2.ts";
import { turnInto } from "./unit.ts";

/** Code that runs elsewhere is never written to. */
export function refuseAddressesInCode(link: Link): void {
  const all: Gc<[u32, u32][]> = [];
  for (const item of link.astray) {
    all.push(item);
  }
  for (const item of link.imports) {
    all.push(item);
  }
  const all2 = all;
  const all3: Gc<u32[]> = [];
  for (const item of all2) {
    all3.push(item[0]);
  }
  for (const item of link.absolute) {
    all3.push(item);
  }
  const all4 = all3;
  if (all4.some(x => areaOf(x) === CODE)) {
    fail(link, "there is an address in the code of an object file or in assembly. It has to be position-independent");
    return;
  }
}

/** Fills in every address. */
export function linkFinish(link: Link): void {
  writeSizesOfThreadLocals(link);
  let wanted: u32 = 0;
  let pending: u32 = 0;
  while (wanted < link.wanted.length || pending < link.pending.length || hasToRelocate(link)) {
    relocateObjects(link);
    while (wanted < link.wanted.length) {
      fillInWhatWaitsFor(link, link.wanted[wanted]);
      wanted++;
    }
    while (pending < link.pending.length) {
      const x = link.pending[pending];
      const at = x[0];
      const g = x[1];
      const a: u64 = finalAddress(link, g);
      addToWord(link, at, a);
      if (wrapU64(a - link.base) >= u64(BYTES_OF_PROGRAM)) {
        noteImport(link, at, g);
      } else {
        noteAddress(link, at, g, a);
      }
      pending++;
    }
  }
  describeFunctionsOfObjects(link);
  link.pending.length = 0;
  link.wanted.length = 0;
  link.sealed = true;
  if (link.error === null) {
    flush(link);
    return;
  }
}

export function checkLinking(tu: Tu): void {
  "use inline";
  const old = tu.g.link.error;
  tu.g.link.error = null;
  if (old === null) return;
  if (tu.g.link.originOfError !== 0) return errInAssembly(tu, tu.g.link.originOfError, old);
  tu.g.error = diagnosticFrom(old);
  throw new Failed();
}

export function finishLinking(tu: Tu): void {
  linkFinish(tu.g.link);
  checkLinking(tu);
}

export function compileIfSkipped(tu: Tu, g: u32): void {
  const s = tu.g.link.syms[g].copy();
  const b = tu.g.bodies[s.body].copy();
  if (s.body !== 0 && (s.fl & G_DEFINED) === 0) {
    turnInto(tu, b.tu);
    compileLate(tu, g);
  }
}

/** Makes the slot of a function lead to its code. */
export function settle(tu: Tu, g: u32): u64 {
  const to = aliased(tu.g.link, g);
  compileIfSkipped(tu, to);
  const l = tu.g.link;
  if (l.syms[to].addr === 0n) linkImport(l, to);
  finishLinking(tu);
  const to2 = aliased(tu.g.link, to);
  compileIfSkipped(tu, to2);
  finishLinking(tu);
  const a = tu.g.link.syms[to2].addr;
  publish(tu.g.link, g, a);
  return a;
}

export function compileWhatIsUsed(tu: Tu): void {
  if (globalOptimizesAhead(tu.g)) {
    optimizeWhatIsUsed(tu, false);
    return;
  }
  if (!tu.g.link.indirect) {
    let i: u32 = 0;
    while (i < tu.g.link.wanted.length) {
      const g = tu.g.link.wanted[i];
      compileIfSkipped(tu, aliased(tu.g.link, g));
      if (objectStateMayDefineMore(tu.g.link.objects)) finalAddress(tu.g.link, g);
      i++;
    }
    return;
  }
  finishLinking(tu);
  while (tu.g.tier.settled < tu.g.link.stubbed.length) {
    settle(tu, tu.g.link.stubbed[tu.g.tier.settled]);
    tu.g.tier.settled++;
  }
}
