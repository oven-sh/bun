// Made by tools/from-rust/cc.sh.
import { bitOf, int, latin1, wrapU64 } from "dough";
import { append, truncate, wrappingSub } from "../rust/core.ts";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Wide } from "../rust/wide.ts";
import { appendPart, rotate } from "../rust/lists.ts";
import { saturatingAddI64 } from "../rust/integers.ts";
import {
  ABI_HALVES,
  ABI_MEM,
  AGG,
  AVX,
  A_COLD,
  A_GNU_INLINE,
  A_INLINE,
  A_NAKED,
  A_STACK,
  A_USED,
  BYTES_OF_BRIDGE_FROM_WINDOWS,
  B_COLD,
  B_INLINE,
  B_READ,
  COLON,
} from "./constants.ts";
import {
  ELLIPSIS,
  F32,
  F64,
  FN_ASM,
  FN_COMPARES_WORDS,
  FN_ENTRY_POINT,
  FN_FRAME,
  FN_INLINED,
  FN_LABELADDR,
  FN_LOOPS,
  FN_NAKED,
  FN_NEEDS_CONSTANTS,
  FN_NOT_FOR_BASELINE,
  FN_NO_TIER,
  FN_ONE_CODE,
  FN_STRICT,
  FN_TOO_DEEP,
  FN_VARARG,
  FN_VEX,
  G_DEFINED,
  G_INIT,
  HAS_ADDRESS,
  I16,
  I32,
  I64,
  I8,
  IDENT,
  JUMPS_TO_ARRAY,
  KBOOL,
  KVECTOR,
  K_ASM,
  K_ATTRIBUTE,
  K_BREAK,
  K_CASE,
  K_CONTINUE,
  K_DEFAULT,
  K_DO,
  K_EXTERN,
  K_FOR,
  K_GOTO,
  K_IF,
  K_RETURN,
  K_STATIC_ASSERT,
  K_SWITCH,
  K_WHILE,
  LB,
  LC,
  LIBC0,
} from "./constants-2.ts";
import {
  MOST_LEVELS_OF_OPERANDS,
  M_TAIL,
  ONE_BIT,
  SEMI,
  SF_ALWAYS_INLINE,
  SF_INLINE,
  SF_INLINE_ONLY,
  SF_NOINLINE,
  SF_SAW_EXTERN,
  SF_STATIC,
  SHIFT_IN_CALL,
  SHIFT_IN_FUNCTION,
  SHIFT_OF_RESULT,
  STAR,
  STRICT,
  SWIFT,
  SY_AGG,
} from "./constants-3.ts";
import {
  SY_VLA,
  S_IJMP,
  S_LEAVE,
  S_RET,
  S_TRY,
  TF_AS_ON_WINDOWS,
  TF_OLD,
  TF_VARIADIC,
  T_DOUBLE,
  T_VOID,
  U16,
  U8,
  UNOPTIMIZED,
  V_ADDR,
} from "./constants-4.ts";
import { Attr, Body } from "./records.ts";
import { Case, Ex, ExKind } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Param, PassedKind } from "./records-5.ts";
import type { Passed } from "./records-5.ts";
import { Sym } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { BODY_NONE } from "./tables-2.ts";
import { errAbout, redefinition, redefinitionU32 } from "./checks.ts";
import { findConstants, lane } from "./vector-lanes.ts";
import { identName, tokK, tokV } from "./lex.ts";
import { name } from "./lex-2.ts";
import { placeOf } from "./lex-4.ts";
import { block, endExpr, inScope, jmp, keepHead, label, namedVar, newVar, newestArray, place, stmt, tuEval, unwindTo } from "./stmt.ts";
import {
  caseValue,
  choiceOrLoop,
  defineLabel,
  goTo,
  isKeywordOfMicrosoft,
  labelled,
  returnStatement,
  returnsAddressOfResult,
  tryStatement,
  tuSwitch,
} from "./stmt-2.ts";
import { compileLate, skipBody } from "./stmt-4.ts";
import { alignUp, uVecAddBody, uVecAddSym } from "./util.ts";
import { fnIrDefault, irFindLabelsThatShareAddresses, irShortenChainsOfLabels } from "./ir.ts";
import { noteWideVectors } from "./vector.ts";
import { globalGenerate } from "./program.ts";
import { defineAsBridgeFromWindows } from "./object.ts";
import {
  abiParts,
  classifyResultOf,
  following,
  followingFor1,
  followingFor2,
  followingFor3,
  moveHalves,
  placeOfRareArgument,
  placesAddressOfResult,
  placesAreTooMany,
  placesBeginVariadicFunction,
  placesDeclared,
  placesFollow,
  placesFor,
  placesScalar,
  typeOfArgument,
} from "./abi.ts";
import { bytesOfSaveArea, isValueByReference, pass } from "./abi-2.ts";
import { realign } from "./sroa-2.ts";
import { split } from "./sroa-3.ts";
import { featuresFor, passFeaturesOn, withPragmasInBody } from "./features.ts";
import { err } from "./pp.ts";
import { ofType } from "./more.ts";
import { iconst, laddr, memx, rvx, varNode } from "./expr.ts";
import { tuCopy } from "./expr-2.ts";
import { conv, discard } from "./expr-3.ts";
import { arm, assign, expr } from "./expr-4.ts";
import { asmStatements } from "./asm-statement.ts";
import { keepGlobalRegisters, lookForAsm } from "./asm-statement-3.ts";
import { attrDefault, attributes } from "./decl.ts";
import { gsymOf, staticAssert, takeFromFrame } from "./decl-3.ts";
import { declareLocal, declareVariable } from "./decl-5.ts";
import { irIsDeeperThan } from "./inline.ts";
import { isIncomplete, kind } from "./types.ts";
import { hashOfVariables, keepsLabelsInTables, lookForComparisonOfDepths, noteHomes } from "./tier.ts";
import { local } from "./link.ts";
import { defines, setBody, want } from "./link-2.ts";
import { checkLinking } from "./link-3.ts";
import { checkDepth, declare, eat, enterScope, expect, identifier, next, peek, popSyms } from "./unit.ts";

export function statement(tu: Tu): void {
  checkDepth(tu);
  const k = tokK(tu.tok);
  matched: {
    arm2: {
      arm: {
        switch (k) {
          case LC: {
            block(tu, false);
            next(tu);
            break matched;
          }
          case K_IF:
          case K_WHILE:
          case K_FOR:
          case K_DO: {
            inScope(tu, choiceOrLoop);
            break matched;
          }
          case K_RETURN: {
            returnStatement(tu);
            break matched;
          }
          case K_SWITCH: {
            inScope(tu, tuSwitch);
            break matched;
          }
          case K_CASE: {
            if (tu.f.switchTy === T_VOID) break arm;
            if (newestArray(tu, tu.f.switchDepth) !== 0) break arm2;
            const l = label(tu);
            while (eat(tu, K_CASE)) {
              const lo = caseValue(tu);
              const hi = eat(tu, ELLIPSIS) ? caseValue(tu) : lo;
              expect(tu, COLON);
              if (!hi.isLess(lo)) tu.cases.push(new Case(lo, hi, l));
              tu.f.nlabels++;
            }
            place(tu, l);
            labelled(tu);
            break matched;
          }
          case K_DEFAULT: {
            if (tu.f.switchTy === T_VOID) break arm;
            if (newestArray(tu, tu.f.switchDepth) !== 0) break arm2;
            if (tu.f.default_ !== 0) return err(tu, "second default");
            next(tu);
            expect(tu, COLON);
            tu.f.default_ = label(tu);
            tu.f.nlabels++;
            place(tu, tu.f.default_);
            labelled(tu);
            break matched;
          }
          case K_BREAK:
          case K_CONTINUE: {
            let to: u32;
            let depth: u32;
            if (k === K_BREAK) {
              to = tu.f.brk;
              depth = tu.f.brkDepth;
            } else {
              to = tu.f.cont;
              depth = tu.f.contDepth;
            }
            if (to === 0) return err(tu, "nothing to break or continue");
            unwindTo(tu, depth);
            jmp(tu, to);
            next(tu);
            expect(tu, SEMI);
            break matched;
          }
          case K_GOTO: {
            next(tu);
            if (eat(tu, STAR)) {
              const e = expr(tu);
              const n = conv(tu, e, tu.tVoidp);
              tu.f.flags = (tu.f.flags | FN_LABELADDR) >>> 0;
              stmt(tu, S_IJMP, 0, n, 0);
              endExpr(tu);
            } else {
              const name = identifier(tu);
              goTo(tu, name);
              next(tu);
            }
            expect(tu, SEMI);
            break matched;
          }
          case SEMI: {
            next(tu);
            break matched;
          }
          case K_ASM: {
            asmStatements(tu, 1);
            break matched;
          }
          case K_STATIC_ASSERT: {
            staticAssert(tu);
            break matched;
          }
          case K_ATTRIBUTE:
          case LB: {
            const at = attrDefault();
            attributes(tu, at);
            tu.f.hasToJump = (at.more & M_TAIL) !== 0 && tokK(tu.tok) === K_RETURN;
            if (tokK(tu.tok) === LB) return err(tu, "expression expected");
            statement(tu);
            break matched;
          }
          case IDENT: {
            if (tokK(peek(tu)) === COLON) {
              defineLabel(tu);
              labelled(tu);
              break matched;
            }
            if (isKeywordOfMicrosoft(tu, S_TRY)) {
              tryStatement(tu);
              break matched;
            }
            if (isKeywordOfMicrosoft(tu, S_LEAVE)) {
              if (tu.f.leave === 0) return err(tu, "nothing to leave");
              unwindTo(tu, tu.f.leaveDepth);
              jmp(tu, tu.f.leave);
              next(tu);
              expect(tu, SEMI);
              break matched;
            }
            break;
          }
        }
        tu.f.atStatement = k === IDENT && (tu.idents[tokV(tu.tok)].special >= LIBC0 || tu.syms[tu.idents[tokV(tu.tok)].sym].kind === 0);
        const e = expr(tu);
        tu.f.atStatement = false;
        discard(tu, e);
        endExpr(tu);
        expect(tu, SEMI);
        break matched;
      }
      return err(tu, "there is no switch around this label");
    }
    return err(tu, JUMPS_TO_ARRAY);
  }
}

export function roomForParameter(tu: Tu, p: Param): u32 {
  const t = tu.types[p.ty >>> 2].copy();
  let v: u32;
  if (p.var_ === 0) {
    v = namedVar(tu, AGG, 0, 1);
  } else {
    const v2 = p.var_;
    v = v2;
  }
  tu.f.bytesOfObjects = saturatingAddI64(tu.f.bytesOfObjects, t.size);
  const d = tu.ir.vars[v];
  const next = Math.max(t.align, 8);
  d.size = int(alignUp(wrapU64(t.size), 8n) & 0xffffffffn);
  d.align = next;
  d.fl |= V_ADDR;
  return ofType(tu, v, p.ty);
}

/** From the `{` of a body to its `}`. */
export function functionBody(tu: Tu, sym: u32, ty: u32, body: u32): FnIr {
  tu.f.body = body;
  tu.f.nextStatic = tu.g.bodies[body].statics;
  const ft = tu.types[ty >>> 2].copy();
  endExpr(tu);
  const head = tu.ir.stmts.length;
  if (!tu.asm.reserved.isZero()) keepGlobalRegisters(tu);
  const scope0 = tu.f.scope;
  const base = fnIrDefault();
  const fir = new FnIr(
    base.stmt1,
    base.var1,
    scope0,
    base.scope1,
    base.label1,
    base.node1,
    base.params,
    base.nparams,
    base.flags,
    base.gprs,
    base.saveArea,
    base.out,
    base.func,
  );
  if (sym !== 0) {
    tu.f.features = featuresFor(tu, sym);
    tu.f.flags =
      (tu.f.flags |
        ((bitOf(!tu.f.features.and(UNOPTIMIZED).isZero()) * FN_NO_TIER) | (bitOf(!tu.f.features.and(STRICT).isZero()) * FN_STRICT))) >>>
      0;
  }
  tu.f.name = tu.syms[sym].ident;
  tu.f.isInBody = true;
  tu.f.ret = ft.base;
  if (isIncomplete(tu, ft.base)) return errAbout(tu, "the function returns the incomplete type", ft.base);
  const syms = tu.syms.length;
  const gotos = tu.gotos.length;
  enterScope(tu);
  const base2 = tu.args.length;
  const places = placesFor(tu, ft);
  const convention = places.convention;
  tu.f.isAsOnWindows = (ft.fl & TF_AS_ON_WINDOWS) !== 0;
  places.stack += bitOf(tu.f.isAsOnWindows) * BYTES_OF_BRIDGE_FROM_WINDOWS;
  if ((ft.fl & TF_VARIADIC) !== 0) placesBeginVariadicFunction(places);
  const template = tu.f.template;
  placesFollow(places, ft.abi);
  tu.f.how = ft.abi;
  if (
    tu.types[ft.base >>> 2].mt === AGG &&
    (template || following(tu, convention, (it: Tu): u8 => classifyResultOf(it, ft.abi, ft.base)) === ABI_MEM)
  ) {
    tu.f.retPtr = namedVar(tu, I64, 8, 8);
    const place = placesAddressOfResult(places);
    tu.args.push(tu.f.retPtr, place, 0, I64);
  }
  const end = ft.first + ft.nall;
  for (let i = ft.first; i < end; i++) {
    const p = tu.params[i];
    const t = tu.types[p.ty >>> 2].copy();
    if (t.mt < AGG) {
      const l = p.var_ !== 0 ? declareVariable(tu, p.name, p.ty, p.var_) : declareLocal(tu, p.name, p.ty, 0);
      const v = tu.ir.vars.length - 1;
      let v2: u32 = v;
      let mt: u8 = t.mt;
      if (p.var_ !== 0) v2 = p.var_;
      let holds = (ft.fl & TF_OLD) !== 0;
      if (holds) {
        const declared = tu.types[tu.syms[sym].ty >>> 2];
        const from = declared.first;
        const to = from + declared.n;
        const at = i - ft.first;
        const inPrototype: Param | null = at < to - from ? tu.params[from + at] : null;
        holds = inPrototype === null || tu.types[inPrototype.ty >>> 2].mt !== t.mt;
      }
      const isPromoted = holds;
      if (mt === F32 && isPromoted) {
        mt = F64;
        v2 = newVar(tu, F64, 8, 8);
        const base3 = rvx(v2, T_DOUBLE);
        const s = assign(tu, l, new Ex(base3.n, base3.ty, base3.aux, base3.path, ExKind.E_VAR, base3.fl, base3.bfo, base3.bfw));
        discard(tu, s);
      }
      if (!template && followingFor1(tu, convention, (it: Tu): boolean => isValueByReference(it, p.ty))) {
        const next = newVar(tu, I64, 8, 8);
        mt = I64;
        v2 = next;
        const address = varNode(tu, v2);
        const s = assign(tu, l, memx(address, p.ty));
        discard(tu, s);
      } else if (t.kind >= KVECTOR && !template) {
        mt = following(tu, convention, (it: Tu): u8 => typeOfArgument(it, p.ty, places));
        if (mt !== t.mt) {
          v2 = newVar(tu, mt, 8, 8);
          const n = varNode(tu, v2);
          const n2 = lane(tu, n, t.mt, 0);
          const s = assign(tu, l, rvx(n2, p.ty));
          discard(tu, s);
        }
      }
      const place =
        t.kind >= 24
          ? followingFor2(tu, convention, (it: Tu): u32 => placeOfRareArgument(it, p.ty, mt, places))
          : placesDeclared(places, isPromoted ? Math.max(mt, I32) : mt, p.more);
      let more: u32 = 0;
      if (tu.g.tier.isOptimizing) more = (p.more << SHIFT_IN_CALL) | (bitOf(t.kind === KBOOL) * ONE_BIT);
      tu.args.push(v2, place, 0, (mt | more) >>> 0);
      continue;
    }
    if (t.size < 0n) return errAbout(tu, "incomplete type", p.ty);
    const passed: Passed | null = !template ? followingFor3(tu, convention, (it: Tu): Passed => pass(it, places, p.ty)) : null;
    if (passed !== null && passed.kind === PassedKind.ByReference) {
      const v = namedVar(tu, I64, 8, 8);
      declare(tu, p.name, SY_VLA, p.ty, v);
      const all: u32[] = [v, placesScalar(places, I64), 0, I64];
      append(tu.args, all);
      if (p.var_ !== 0) {
        roomForParameter(tu, p);
        const to = laddr(tu, p.var_, 0);
        const from = varNode(tu, v);
        const n = tuCopy(tu, to, from, t.size);
        tuEval(tu, n);
        declare(tu, p.name, SY_AGG, p.ty, p.var_);
      }
      continue;
    }
    const v = roomForParameter(tu, p);
    declare(tu, p.name, SY_AGG, p.ty, v);
    if (passed === null) {
      tu.args.push(v, 0, 0, AGG);
    } else if (passed !== null && passed.kind === PassedKind.InRegisters) {
      const abi = passed.value;
      let v2: u32 = v;
      if (abi >= ABI_HALVES) {
        const to = laddr(tu, v2, 0);
        const room = namedVar(tu, AGG, 16, 8);
        const spread = laddr(tu, room, 0);
        moveHalves(tu, abi, [to, 2n], [spread, 4n]);
        v2 = room;
      }
      const all = abiParts(abi);
      for (const item of all) {
        const off = item[0];
        const mt = item[1];
        const all2: u32[] = [v2, placesScalar(places, mt), off, mt];
        append(tu.args, all2);
      }
    } else if (passed !== null && passed.kind === PassedKind.InParts) {
      const parts = passed.value;
      for (const item of parts) {
        const off = item[0];
        const mt = item[1];
        const all: u32[] = [v, placesScalar(places, mt & (~ONE_BIT & 255)), off, mt];
        append(tu.args, all);
      }
    } else if (passed !== null && passed.kind === PassedKind.OnStack) {
      const at = passed.value;
      tu.args.push(v, (A_STACK | at) >>> 0, 0, AGG);
    }
  }
  if (placesAreTooMany(places)) return err(tu, "the parameters are too large");
  fir.params = tu.ir.extra.length;
  fir.nparams = 0 + Math.trunc((tu.args.length - base2) / 4);
  appendPart(tu.ir.extra, tu.args, base2, tu.args.length);
  truncate(tu.args, base2);
  tu.f.gprs = places.gpr;
  tu.f.fprs = places.fpr;
  tu.f.stack = places.stack;
  if ((ft.fl & TF_VARIADIC) !== 0) {
    tu.f.flags = (tu.f.flags | FN_VARARG) >>> 0;
    fir.gprs = places.gpr;
    if (bytesOfSaveArea(tu) !== 0 && !tu.f.isAsOnWindows) {
      tu.f.saveArea = namedVar(tu, AGG, bytesOfSaveArea(tu), 16);
      tu.ir.vars[tu.f.saveArea].fl |= V_ADDR;
      fir.saveArea = tu.f.saveArea;
    }
  }
  endExpr(tu);
  if (head !== 0) {
    rotate(tu.ir.stmts, 0, tu.ir.stmts.length, head);
    tu.f.choice = [0, 0, 0];
  }
  tu.f.nlabels = 0x40000000;
  tu.depth--;
  bodyBlock(tu);
  const x: Bytes = name(tu, tu.f.name);
  const isEntryPoint = isText(x, "main");
  if (ft.abi !== 0 && !tu.g.tier.isOptimizing && (tu.f.flags & FN_NAKED) === 0) tu.f.flags = (tu.f.flags | FN_NOT_FOR_BASELINE) >>> 0;
  let zero: u32;
  if (isEntryPoint) {
    tu.f.flags = (tu.f.flags | FN_ENTRY_POINT) >>> 0;
    zero = iconst(tu, I32, 0n);
  } else if (tu.f.retPtr !== 0 && returnsAddressOfResult(tu)) {
    zero = varNode(tu, tu.f.retPtr);
  } else {
    zero = 0;
  }
  stmt(tu, S_RET, 0, zero, 0);
  popSyms(tu, syms);
  for (let i = gotos; i < tu.gotos.length; i++) {
    const x2 = tu.gotos[i];
    const entry = x2[0];
    const from = x2[1];
    if (from !== 0) tu.ir.alias[from] = tu.labels[entry].label;
  }
  truncate(tu.gotos, gotos);
  takeFromFrame(tu, 0n);
  if (tu.ir.alias.length > 0x1000) irShortenChainsOfLabels(tu.ir);
  if (irIsDeeperThan(tu.ir, MOST_LEVELS_OF_OPERANDS)) tu.f.flags = (tu.f.flags | FN_TOO_DEEP) >>> 0;
  if ((tu.f.flags & (FN_NEEDS_CONSTANTS | FN_TOO_DEEP)) === FN_NEEDS_CONSTANTS) findConstants(tu, fir);
  tu.userLabels.length = 0;
  if ((tu.f.flags & FN_LABELADDR) !== 0) {
    irFindLabelsThatShareAddresses(tu.ir);
    const from = tu.f.labelBase;
    for (let i = from; i < tu.labels.length; i++) {
      const l = tu.labels[i];
      if ((tu.ir.back.room[l.label] & HAS_ADDRESS) !== 0) tu.userLabels.push(l.label);
    }
    if ((tu.f.flags & FN_TOO_DEEP) !== 0 || !keepsLabelsInTables(tu)) tu.f.flags = (tu.f.flags | FN_ONE_CODE) >>> 0;
    if ((tu.f.flags & FN_ONE_CODE) !== 0 && !tu.ir.stmts.some(x2 => x2.op === S_IJMP)) tu.f.flags = (tu.f.flags | FN_NO_TIER) >>> 0;
  }
  while (tu.labels.length > tu.f.labelBase) {
    const l = tu.labels.pop()!;
    if (l.depth === 0xffffffff) {
      return err(tu, `label ${latin1(name(tu, l.ident))} is not defined`);
    }
    tu.idents[l.ident].label = l.prev;
  }
  fir.stmt1 = tu.ir.stmts.length;
  fir.var1 = tu.ir.vars.length;
  fir.scope1 = tu.ir.scopes.length;
  fir.label1 = tu.ir.alias.length;
  fir.node1 = tu.ir.nodes.length;
  tu.g.bodies[body].state |= B_READ;
  if (tu.g.hasWideVectors) noteWideVectors(tu, fir);
  if (!tu.f.features.or(tu.g.featuresOfMachine).and(AVX).isZero()) tu.f.flags = (tu.f.flags | FN_VEX) >>> 0;
  const x2 = tu.types[ft.base >>> 2].mt;
  let counts: u32;
  matched: {
    switch (x2) {
      case U8: {
        if (kind(tu, ft.base) === KBOOL && ft.abi === SWIFT) {
          counts = 1;
          break matched;
        }
        counts = 2;
        break matched;
      }
      case I8: {
        counts = 2;
        break matched;
      }
      case I16:
      case U16: {
        counts = 3;
        break matched;
      }
    }
    counts = 0;
  }
  fir.flags = (tu.f.flags | (ft.abi << SHIFT_IN_FUNCTION) | (counts << SHIFT_OF_RESULT)) >>> 0;
  fir.out = tu.f.out;
  return fir.copy();
}

export function bodyBlock(tu: Tu): void {
  block(tu, false);
}

export function functionDefinition(tu: Tu, sym: u32, ty: u32, storage: u8, at: Attr): void {
  withPragmasInBody(tu, sym, (tu2: Tu): void => {
    defineFunction(tu2, sym, ty, storage, at);
  });
  next(tu);
}

/** Up to the `}`. */
export function defineFunction(tu: Tu, sym: u32, ty: u32, storage: u8, at: Attr): void {
  if ((at.fl & A_NAKED) !== 0) {
    tu.f.flags = (tu.f.flags | (FN_NAKED | FN_NO_TIER)) >>> 0;
    tu.syms[sym].fl |= SF_NOINLINE;
  } else if ((tu.types[ty >>> 2].fl & TF_AS_ON_WINDOWS) !== 0) {
    sym = behindBridgeFromWindows(tu, sym, ty, at);
  }
  const s = tu.syms[sym].copy();
  const inline = (at.fl & A_INLINE) !== 0;
  tu.syms[sym].fl |= bitOf(inline) * SF_INLINE;
  const o = tu.g.tuning;
  const gnu89 = tu.g.options.gnu89Inline;
  const gnu = (at.fl & A_GNU_INLINE) !== 0 || gnu89;
  tu.syms[sym].fl &= ~SF_INLINE_ONLY & 0xffff;
  if (inline && (s.fl & SF_STATIC) === 0 && (gnu ? storage === K_EXTERN : (s.fl & SF_SAW_EXTERN) === 0)) {
    if (gnu && (s.fl & SF_ALWAYS_INLINE) === 0) {
      skipBody(tu, sym, ty);
      tu.g.bodies.pop()!;
      return;
    }
    tu.syms[sym].fl |= SF_INLINE_ONLY;
  } else if ((s.fl & SF_INLINE_ONLY) !== 0) {
    tu.syms[sym].body = 0;
    tu.g.link.syms[s.v].body = 0;
  }
  let isSecond: boolean = (s.fl & SF_STATIC) !== 0 && (s.body !== 0 || (s.v !== 0 && defines(tu.g.link, s.v)));
  if ((tu.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY)) === 0) {
    const g = gsymOf(tu, sym);
    tu.g.exported.push([g, tu.index, ty]);
    isSecond = (tu.g.link.syms[g].fl & G_INIT) !== 0;
    tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_INIT) >>> 0;
  }
  if (isSecond) {
    redefinition(tu, s.ident);
    return;
  }
  const onDemand =
    ((inline || tu.g.options.leavesOutWhatIsUnused) && (tu.syms[sym].fl & (SF_STATIC | SF_INLINE_ONLY)) !== 0 && (at.fl & A_USED) === 0) ||
    tu.g.lazy;
  const isRepeatable = (tu.f.flags & FN_ASM) === 0;
  const state = (bitOf(inline) * B_INLINE) | (bitOf((at.fl & A_COLD) !== 0) * B_COLD);
  if (onDemand && isRepeatable && (at.fl & A_NAKED) === 0) {
    const b = skipBody(tu, sym, ty);
    tu.g.bodies[b].state = state;
    const next = keepHead(tu);
    tu.g.bodies[b].head = next;
    tu.syms[sym].body = b;
    if (s.v !== 0 || (tu.syms[sym].fl & SF_STATIC) === 0) {
      const g = gsymOf(tu, sym);
      setBody(tu.g.link, g, b, (tu.syms[sym].fl & SF_INLINE_ONLY) !== 0);
    }
    lookForAsm(tu, b, inline);
    if ((tu.syms[sym].fl & SF_INLINE_ONLY) !== 0 && !gnu) {
      const copy_ = uVecAddBody(tu.g.bodies, tu.g.bodies[b].copy());
      const g = local(tu.g.link, identName(tu.idents[s.ident], tu.longNames.bytes()), true);
      setBody(tu.g.link, g, copy_, false);
      tu.g.bodies[b].forCalls = g;
    }
    if ((at.fl & A_USED) !== 0) {
      const g = gsymOf(tu, sym);
      want(tu.g.link, g);
    } else if (!inline) {
      tu.g.toCheck.push(b);
    }
  } else if ((o.inlineAlways !== 0 || o.counts) && isRepeatable && tu.ctxs.length === 0 && tokV(tu.tok) === tu.idBrace) {
    const b = bodyHere(tu, sym, ty);
    b.p = placeOf(tu, tu.tok) + 1;
    b.head = keepHead(tu);
    b.state = state;
    const body = uVecAddBody(tu.g.bodies, b);
    const g = gsymOf(tu, sym);
    compile(tu, g, sym, ty, body);
    tu.g.bodies[body].bytes = wrappingSub(placeOf(tu, tu.tok), b.p) >>> 0;
    tu.g.link.syms[tu.syms[sym].v].body = body;
  } else if (o.counts && isRepeatable && (at.fl & A_NAKED) === 0) {
    const b = skipBody(tu, sym, ty);
    const g = gsymOf(tu, sym);
    tu.g.bodies[b].state = state;
    const next = keepHead(tu);
    tu.g.bodies[b].head = next;
    tu.g.link.syms[g].body = b;
    compileLate(tu, g);
  } else {
    const g = gsymOf(tu, sym);
    compile(tu, g, sym, ty, 0);
  }
}

/** What is defined in place of a function that has to keep more registers for its callers. */
export function behindBridgeFromWindows(tu: Tu, sym: u32, ty: u32, at: Attr): u32 {
  "use cold";
  const d = tu.syms[sym].copy();
  const g = gsymOf(tu, sym);
  const fl = d.fl | SF_STATIC | SF_NOINLINE;
  const inner = uVecAddSym(tu.syms, new Sym(d.ident, d.prev, d.ty, 0, d.val, d.kind, fl, d.depth, d.body));
  passFeaturesOn(tu, sym, inner, new Wide(0n, 0n));
  if (!defines(tu.g.link, g)) {
    const to = gsymOf(tu, inner);
    defineAsBridgeFromWindows(tu.g.link, g, to);
    if ((d.fl & SF_STATIC) === 0) {
      tu.g.exported.push([g, tu.index, ty]);
    }
  } else if ((at.fl & A_INLINE) === 0 || (d.fl & SF_STATIC) !== 0) {
    return redefinitionU32(tu, d.ident);
  }
  return inner;
}

/** By a declaration behind it. */
export function makeInlineDefinitionExternal(tu: Tu, sym: u32): void {
  const x = tu.syms[sym];
  const v = x.v;
  const body = x.body;
  const ty = x.ty;
  if (tu.g.bodies[body].forCalls !== 0) {
    tu.syms[sym].fl &= ~SF_INLINE_ONLY & 0xffff;
    setBody(tu.g.link, v, body, false);
    tu.g.link.syms[v].fl = (tu.g.link.syms[v].fl | G_INIT) >>> 0;
    tu.g.exported.push([v, tu.index, ty]);
    return;
  }
}

export function bodyHere(tu: Tu, sym: u32, ty: u32): Body {
  return new Body(
    tu.index,
    sym,
    ty,
    tu.p,
    BODY_NONE.toks,
    BODY_NONE.ntoks,
    tu.file,
    tu.dir,
    tu.levelsLeft + tu.frames.length,
    tu.macros.length - 1,
    tu.syms.length,
    tu.once.length,
    tu.presumed,
    tu.pack,
    tu.packPushed,
    BODY_NONE.state,
    BODY_NONE.bytes,
    BODY_NONE.templates,
    BODY_NONE.statics,
    BODY_NONE.head,
    BODY_NONE.forCalls,
    tu.counter,
    BODY_NONE.size,
    BODY_NONE.homes,
    BODY_NONE.hashOfVariables,
    BODY_NONE.labels,
    BODY_NONE.exit,
    BODY_NONE.flags,
    BODY_NONE.isRefused,
  );
}

export function compile(tu: Tu, g: u32, sym: u32, ty: u32, body: u32): void {
  const file = tu.file;
  const fir = functionBody(tu, sym, ty, body);
  if ((fir.flags & FN_TOO_DEEP) !== 0) return err(tu, "an expression in this function is nested too deeply");
  fir.func = g;
  tu.g.bodies[body].size = tu.ir.nodes.length + tu.ir.stmts.length;
  if (tu.g.tuning.counts && (fir.flags & (FN_FRAME | FN_COMPARES_WORDS)) !== 0) lookForComparisonOfDepths(tu, fir);
  tu.g.link.syms[fir.func].fl = (tu.g.link.syms[fir.func].fl | G_DEFINED) >>> 0;
  fir.flags = (fir.flags | (bitOf(tu.g.options.neverOptimizes || !tu.f.features.and(UNOPTIMIZED).isZero()) * FN_FRAME)) >>> 0;
  if (tu.g.tuning.counts && (fir.flags & (FN_LOOPS | FN_LABELADDR)) !== 0) tu.g.bodies[body].hashOfVariables = hashOfVariables(tu);
  const all = (fir.flags & FN_INLINED) !== 0;
  split(tu, fir, all);
  realign(tu, fir);
  checkLinking(tu);
  globalGenerate(tu.g, tu.ir, fir);
  checkLinking(tu);
  if (tu.g.link.memory !== null) {
    const start = tu.g.link.syms[g].addr;
    tu.g.generated.push([start, g, file]);
  }
  if (tu.g.tuning.counts) noteHomes(tu, fir, body);
}
