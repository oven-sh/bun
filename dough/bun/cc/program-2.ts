// Made by tools/from-rust/cc.sh.
import { bitOf, int, latin1, load64, u64, wrapU64 } from "dough";
import { append } from "../rust/core.ts";
import { endsWith, endsWithText, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { memmem } from "../rust/buf.ts";
import { retain, sortPart } from "../rust/lists.ts";
import { Backend } from "./own/host.ts";
import { AGG, BYTES_OF_PROGRAM } from "./constants.ts";
import { G_FUNC, G_OF_OBJECT, G_WANTED, KFUNC } from "./constants-2.ts";
import { T_INT } from "./constants-4.ts";
import { Compiler, Export, Failed } from "./records-2.ts";
import { Interface } from "./records-4.ts";
import { Role } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { ThrownDiagnostic } from "./records-8.ts";
import { BYTES_FEENABLEEXCEPT, BYTES_FENV_2E_H, BYTES_MAIN } from "./literals.ts";
import { BYTES__MM__SET__EXCEPTION__MASK } from "./literals-2.ts";
import { checkWhatHasBeenNamed, checkWhatIsUnused } from "./stmt-4.ts";
import { gatherSets, mayWalkThroughSets, takeMembersForWhatHasBeenNamed } from "./object-sets.ts";
import { isMentioned } from "./util.ts";
import { diagnosticDefault, globalOptimizesAhead, signatureForExport } from "./program.ts";
import { relocatableWrite } from "./relocatable.ts";
import { addGivenObjects, defineAheadOfHost, objectStateMayAddConstructors } from "./object.ts";
import { registerFramesOfObjects } from "./object-2.ts";
import { newType } from "./types.ts";
import { tierStateLeaveWork } from "./tier.ts";
import { takeWork, work } from "./tier-2.ts";
import { handIn } from "./tier-3.ts";
import { fail, linkGlobal, linkName, readArray } from "./link.ts";
import { defines, finalAddress, isOffered, placeCommon, want } from "./link-2.ts";
import { checkLinking, compileIfSkipped, compileWhatIsUsed, finishLinking, refuseAddressesInCode } from "./link-3.ts";
import { unit } from "./unit.ts";

/** Returns an outcome that says that nothing has come of it. */
export function compilerTakeWork(compiler: Compiler): Gc<u32[]> {
  let result: Gc<u32[]> | Failed;
  try {
    result = takeWork(compiler.tu);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  return reportFor3(compiler.tu, result);
}

/** Writes code from `from` on, unless that is zero. Returns the outcome, and behind it where the code ends. */
export function compilerWork(compiler: Compiler, backend: Backend, from: u32): Gc<u32[]> {
  let result: Gc<u32[]> | Failed;
  try {
    result = work(compiler.tu, backend, from);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  return reportFor3(compiler.tu, result);
}

/** A copy of the process does it. */
export function compilerLeaveWork(compiler: Compiler): void {
  tierStateLeaveWork(compiler.tu.g.tier);
}

export function compilerHandIn(compiler: Compiler, outcome: u32[]): void {
  let result: true | Failed;
  try {
    handIn(compiler.tu, outcome);
    result = true;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  report(compiler.tu, result);
}

/** Of a program that has been compiled without a machine. */
export function compilerIntoRelocatable(compiler: Compiler, role: Role): Buf {
  const keepsNames = !compiler.tu.g.options.leavesOutNames;
  return relocatableWrite(compiler.tu.g.link, role, compiler.interface_, keepsNames);
}

export function report(tu: Tu, result: true | Failed): void {
  try {
    if (result instanceof Failed) throw result;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    const old = tu.g.error;
    tu.g.error = diagnosticDefault();
    throw new ThrownDiagnostic(old);
  }
}

export function reportFor3(tu: Tu, result: Gc<u32[]> | Failed): Gc<u32[]> {
  let result2: Gc<u32[]>;
  try {
    if (result instanceof Failed) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    const old = tu.g.error;
    tu.g.error = diagnosticDefault();
    throw new ThrownDiagnostic(old);
  }
  return result2;
}

export function reportInterface(tu: Tu, result: Interface | Failed): Interface {
  let result2: Interface;
  try {
    if (result instanceof Failed) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    const old = tu.g.error;
    tu.g.error = diagnosticDefault();
    throw new ThrownDiagnostic(old);
  }
  return result2;
}

export function reportU64(tu: Tu, result: u64 | Failed): u64 {
  let result2: u64;
  try {
    if (result instanceof Failed) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    const old = tu.g.error;
    tu.g.error = diagnosticDefault();
    throw new ThrownDiagnostic(old);
  }
  return result2;
}

export function chooseAmongWeakDefinitions(tu: Tu): void {
  const old = tu.g.link.provisional;
  tu.g.link.provisional = [];
  for (const it of old) {
    if (defines(tu.g.link, it.of)) continue;
    tu.g.link.syms[it.of].alias = it.standIn;
    if ((tu.g.link.syms[it.of].fl & G_WANTED) !== 0) want(tu.g.link, it.standIn);
    if ((tu.g.link.syms[it.of].fl & G_FUNC) !== 0) {
      const ty = unit(tu, it.tu).syms[it.sym].ty;
      tu.g.exported.push([it.of, it.tu, ty]);
    }
  }
}

/** The header has it once. */
export function isMentionedBeside(tu: Tu, header: Bytes, name: Bytes): boolean {
  const find = (from: usize): usize | null => {
    const x: usize | null = memmem(tu.g.text.room.subarray(from, tu.g.text.length), name);
    if (x === null) return null;
    return from + x;
  };
  let holds = tu.g.files.some(x => endsWith(x.path.bytes(), header));
  if (holds) {
    const x: usize | null = find(0);
    holds = (x !== null ? find(x + 1) : null) !== null;
  }
  return holds;
}

export function exportMainOfObject(tu: Tu): void {
  const main = linkGlobal(tu.g.link, BYTES_MAIN, true);
  if ((tu.g.link.syms[main].fl & G_OF_OBJECT) !== 0) {
    const ty = newType(tu, KFUNC, AGG, 1n, 1, T_INT);
    exportOnce(tu, main, ty);
    return;
  }
}

export function exportOnce(tu: Tu, g: u32, ty: u32): void {
  if (!tu.g.exported.some(x => x[0] === g)) {
    tu.g.exported.push([g, tu.index, ty]);
    return;
  }
}

export function linkProgram(self: Tu): Interface {
  addGivenObjects(self.g.link);
  placeCommon(self.g.link);
  chooseAmongWeakDefinitions(self);
  const mayEnableTraps = isMentionedBeside(self, BYTES_FENV_2E_H, BYTES_FEENABLEEXCEPT);
  self.g.hasTraps =
    self.g.files.some(x => endsWithText(x.path.bytes(), "mmintrin.h")) && isMentioned(self.g.text.bytes(), BYTES__MM__SET__EXCEPTION__MASK);
  if (mayEnableTraps || self.g.declaresBound || mayWalkThroughSets(self.g.link, self.g.text.bytes())) {
    checkWhatHasBeenNamed(self);
    takeMembersForWhatHasBeenNamed(self.g.link);
    const firstUnused = self.g.link.syms.length;
    const more = linkGlobal(self.g.link, BYTES_FEENABLEEXCEPT, true) < firstUnused;
    self.g.hasTraps ||= more;
  }
  gatherSets(self.g.link);
  exportMainOfObject(self);
  const old = self.g.mayDefineLabels;
  self.g.mayDefineLabels = [];
  for (const f of old) {
    const x = globalOptimizesAhead(self.g);
    if (x) {
      want(self.g.link, f);
    } else {
      compileIfSkipped(self, f);
    }
  }
  const l = self.g.link;
  const o = self.g.options;
  const exported: Gc<[u32, u32, u32][]> = self.g.exported.slice();
  retain(exported, (it: [u32, u32, u32]): boolean => (o.offers && isOffered(l, it[0], o.hides)) || isText(linkName(l, it[0]), "main"));
  self.g.exported.length = 0;
  append(self.g.exported, exported);
  const all: Gc<u32[]> = [];
  for (const item of self.g.options.askedFor) {
    all.push(linkGlobal(self.g.link, item.bytes(), false));
  }
  for (const g of all) {
    defineAheadOfHost(self.g.link, g);
  }
  const isComplete = !self.g.lazy || self.g.link.memory === null || objectStateMayAddConstructors(self.g.link.objects);
  if (isComplete) {
    const l2 = self.g.link;
    const all2: Gc<[u16, u32][]>[] = [l2.ctors, l2.dtors];
    const all3: Gc<u32[]> = [];
    for (const part of all2) {
      for (const item of part) {
        all3.push(item[1]);
      }
    }
    for (const item of self.g.exported) {
      all3.push(item[0]);
    }
    const all4 = all3;
    const all5: Gc<u32[]> = [];
    for (const item of all4) {
      all5.push(item);
    }
    for (const item of all) {
      all5.push(item);
    }
    const all6 = all5;
    retain(all6, (given: u32): boolean => defines(l2, given));
    for (const f of all6) {
      want(l2, f);
      if (l2.indirect) finalAddress(l2, f);
    }
    compileWhatIsUsed(self);
    checkWhatIsUnused(self);
    compileWhatIsUsed(self);
    finishLinking(self);
  }
  const l2 = self.g.link;
  registerFramesOfObjects(l2);
  const noted = l2.ctors;
  const noted2: Gc<[u16, u32][]> = noted.slice();
  sortPart(noted2, 0, noted2.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    return x2 < x3 ? -1 : bitOf(x2 > x3);
  });
  const all2: Gc<u32[]> = [];
  for (const item of noted2) {
    const item2 = item[1];
    if (!defines(l2, item2)) continue;
    all2.push(item2);
  }
  const noted3 = l2.dtors;
  const noted4: Gc<[u16, u32][]> = noted3.slice();
  sortPart(noted4, 0, noted4.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    return x2 < x3 ? -1 : bitOf(x2 > x3);
  });
  const all3: Gc<u32[]> = [];
  for (const item of noted4) {
    const item2 = item[1];
    if (!defines(l2, item2)) continue;
    all3.push(item2);
  }
  const noted5 = l2.callbacksForThreads;
  const noted6: Gc<[u16, u32][]> = noted5.slice();
  sortPart(noted6, 0, noted6.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    return x2 < x3 ? -1 : bitOf(x2 > x3);
  });
  const all4: Gc<u32[]> = [];
  for (const item of noted6) {
    const item2 = item[1];
    if (!defines(l2, item2)) continue;
    all4.push(item2);
  }
  const all5: Gc<u32[]>[] = [all2, all3, all4];
  for (const part of [all2, all3, all4] as const) {
    for (const item of part) {
      want(l2, item);
    }
  }
  if (isComplete) compileWhatIsUsed(self);
  finishLinking(self);
  const all6: Gc<u64[]> = [];
  const l3 = self.g.link;
  for (const f of all2) {
    const address: u64 = finalAddress(l3, f);
    if ((l3.syms[f].fl & G_FUNC) !== 0) {
      all6.push(address);
      continue;
    }
    const end = (l3.syms[f].size & 0xfffffff8) >>> 0;
    for (let at = 0; at < end; at += 8) {
      const listed2: u64 = load64(readArray(l3, int((address - l3.base) & 0xffffffffn) + at), 0);
      if (wrapU64(listed2 - l3.base) < u64(BYTES_OF_PROGRAM)) all6.push(listed2);
    }
  }
  const all7: Gc<u64[]> = [];
  const l4 = self.g.link;
  for (const f of all3) {
    const address: u64 = finalAddress(l4, f);
    if ((l4.syms[f].fl & G_FUNC) !== 0) {
      all7.push(address);
      continue;
    }
    const end = (l4.syms[f].size & 0xfffffff8) >>> 0;
    for (let at = 0; at < end; at += 8) {
      const listed2: u64 = load64(readArray(l4, int((address - l4.base) & 0xffffffffn) + at), 0);
      if (wrapU64(listed2 - l4.base) < u64(BYTES_OF_PROGRAM)) all7.push(listed2);
    }
  }
  const all8: Gc<u64[]> = [];
  const l5 = self.g.link;
  for (const f of all4) {
    const address: u64 = finalAddress(l5, f);
    if ((l5.syms[f].fl & G_FUNC) !== 0) {
      all8.push(address);
      continue;
    }
    const end = (l5.syms[f].size & 0xfffffff8) >>> 0;
    for (let at = 0; at < end; at += 8) {
      const listed2: u64 = load64(readArray(l5, int((address - l5.base) & 0xffffffffn) + at), 0);
      if (wrapU64(listed2 - l5.base) < u64(BYTES_OF_PROGRAM)) all8.push(listed2);
    }
  }
  const interface_ = new Interface([], all6, all7, all8);
  const end = self.g.exported.length;
  for (let i = 0; i < end; i++) {
    const x = self.g.exported[i];
    const f = x[0];
    const tu = x[1];
    const ty = x[2];
    const signature = signatureForExport(unit(self, tu), ty);
    const l6 = self.g.link;
    if (!defines(l6, f)) {
      fail(l6, `"${latin1(linkName(l6, f))}" is defined, and an alias`);
    }
    interface_.exports.push(new Export(Buf.of(linkName(l6, f)), finalAddress(l6, f), signature));
  }
  finishLinking(self);
  refuseAddressesInCode(self.g.link);
  checkLinking(self);
  return interface_;
}
