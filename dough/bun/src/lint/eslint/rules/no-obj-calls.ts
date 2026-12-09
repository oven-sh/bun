"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters, u64, wrapU64 } from "dough";
import { type Expr, ExprKindTag, OfExprExpr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getDeclarationOfVariable, isReferenceToGlobalVariable, isSpecificId, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_VARIABLE,
  DeclarationTag,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
} from "../../semantic/index.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { getStaticPropertyName } from "../../utils/ast-utils.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const GLOBAL_THIS_BIT: u32 = bitOfName("globalThis");

/** The objects oxlint checks. */
const OXLINT_GLOBAL_OBJECTS: [string, string, string, string, string] = ["Atomics", "Intl", "JSON", "Math", "Reflect"];

const START_TABLE: Lasting<string[]> = [
  OXLINT_GLOBAL_OBJECTS[0],
  OXLINT_GLOBAL_OBJECTS[1],
  OXLINT_GLOBAL_OBJECTS[2],
  OXLINT_GLOBAL_OBJECTS[3],
  OXLINT_GLOBAL_OBJECTS[4],
];

const START_TABLE_BITS: Lasting<u32[]> = bitsOfNames(START_TABLE);

/** The global variables `ReferenceTracker` starts from: the `TRACE_MAP` keys and the names of the global object. */
const TRACKED_FROM: Lasting<string[]> = [
  "Atomics",
  "JSON",
  "Math",
  "Reflect",
  "Intl",
  "Temporal",
  "global",
  "globalThis",
  "self",
  "window",
];

const TRACKED_FROM_BITS: Lasting<u32[]> = bitsOfNames(TRACKED_FROM);

/** Disallow calling global object properties as functions. */
export class NoObjCalls implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-obj-calls", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New]).finish();
  }

  checkAsOxlint(given: [Expr, Expr], cx: Pinned<Cx<NoObjCalls, Pinned<Oxlint> | null>>): void {
    "use noinline";
    const [e, callee] = given;
    const oxlint = cx.state;
    if (oxlint === null) return;
    const name = callee.asIdent();
    let found: [Name, Name] | null;
    if (name !== null && !callee.isParenthesized()) {
      const globalBinding = oxlint.resolveGlobalBinding(callee);
      found = globalBinding !== null ? [name, globalBinding] : null;
    } else if (name !== null) {
      found = null;
    } else {
      const globalThisMember = oxlint.globalThisMember(callee);
      const name = globalThisMember !== null && !callee.isParenthesized() ? globalThisMember : null;
      found = name !== null ? [name, name] : null;
    }
    if (found !== null) {
      const [name, global] = found;
      if (
        global.eq2(oxlint.objects[0]) ||
        global.eq2(oxlint.objects[1]) ||
        global.eq2(oxlint.objects[2]) ||
        global.eq2(oxlint.objects[3]) ||
        global.eq2(oxlint.objects[4])
      ) {
        cx.report(e, UNEXPECTED_CALL).data("name", name).drop();
      }
    }
  }

  check(cx: Pinned<Cx<NoObjCalls, Pinned<Oxlint> | null>>): void {
    for (const item of ReferenceTracker.new(cx.base.file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const call = item.getCall();
      const global = item.path.length > 0 ? item.path.room[0] : null;
      if (!(call !== null && global !== null)) continue;
      const name = getReportNodeName(call.callee());
      const message = isText(cowDeref_U8s(name), global) ? UNEXPECTED_CALL : UNEXPECTED_REF_CALL;
      cx.report(item.span, message).data("name", name).data("ref", global).drop();
    }
  }

  static new(given: Lasting<Json[]>): NoObjCalls {
    return new NoObjCalls();
  }

  narrow(file: File): On {
    if (!file.language.isOxlint) return On.new().finish();
    return On.new().withExprs([ExprTag.Call, ExprTag.New]);
  }

  start(file: File): Pinned<Oxlint> | null | undefined {
    if (file.language.isOxlint) {
      let oxlint: Pinned<Oxlint> | null | undefined;
      if (START_TABLE_BITS.some(x => mentionsBit(file, x))) {
        const name = fileNameOf(file, OXLINT_GLOBAL_OBJECTS[0]);
        const nameOf2 = fileNameOf(file, OXLINT_GLOBAL_OBJECTS[1]);
        const nameOf3 = fileNameOf(file, OXLINT_GLOBAL_OBJECTS[2]);
        const nameOf4 = fileNameOf(file, OXLINT_GLOBAL_OBJECTS[3]);
        const nameOf5 = fileNameOf(file, OXLINT_GLOBAL_OBJECTS[4]);
        let nameBits: u64 = 0n;
        for (const item of [
          OXLINT_GLOBAL_OBJECTS[0],
          OXLINT_GLOBAL_OBJECTS[1],
          OXLINT_GLOBAL_OBJECTS[2],
          OXLINT_GLOBAL_OBJECTS[3],
          OXLINT_GLOBAL_OBJECTS[4],
        ] as const) {
          nameBits |= wrapU64(1n << u64(fileNameOf(file, item).atom % 64));
        }
        oxlint = new Oxlint([name, nameOf2, nameOf3, nameOf4, nameOf5], nameBits, mentionsBit(file, GLOBAL_THIS_BIT));
      } else {
        oxlint = undefined;
      }
      return oxlint;
    }
    return file.hasExprsHirExprTagAndHirExprTag([ExprTag.Call, ExprTag.New]) && TRACKED_FROM_BITS.some(x => mentionsBit(file, x))
      ? null
      : undefined;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoObjCalls, Pinned<Oxlint> | null>>): void {
    const call = e.asCallLike();
    const oxlint = cx.state;
    if (call !== null && oxlint !== null && oxlint.mayBeObject(call.callee())) this.checkAsOxlint([e, call.callee()], cx);
  }

  finish(cx: Pinned<Cx<NoObjCalls, Pinned<Oxlint> | null>>): void {
    this.check(cx);
  }
}

const UNEXPECTED_CALL: Message = Message.new("unexpectedCall", "'{{name}}' is not a function.");
const UNEXPECTED_REF_CALL: Message = Message.new("unexpectedRefCall", "'{{name}}' is reference to '{{ref}}', which is not a function.");
const NOT_CALLABLE: TraceMap = TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true);

const TRACE_MAP: TraceMap = TraceMap.new([
  ["Atomics", NOT_CALLABLE],
  ["JSON", NOT_CALLABLE],
  ["Math", NOT_CALLABLE],
  ["Reflect", NOT_CALLABLE],
  ["Intl", NOT_CALLABLE],
  ["Temporal", NOT_CALLABLE],
]);

/** ESLint's `getReportNodeName`. Where that returns no name, the message shows JavaScript's `null` or `undefined`. */
function getReportNodeName(callee: Expr): Cow<Bytes, Pinned<Buf>> {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
    return getStaticPropertyName(callee) ?? { kind: CowKind.Borrowed, value: letters("null") };
  }
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  return { kind: CowKind.Borrowed, value: letters("undefined") };
}

/** State for checking each call under an oxlint config. */
export class Oxlint implements Value {
  constructor(
    /** `OXLINT_GLOBAL_OBJECTS` */
    readonly objects: [Name, Name, Name, Name, Name],
    /** A filter over `objects`: bit `atom % 64` is set for each name. */
    public nameBits: u64,
    readonly mentionsGlobalThis: boolean,
  ) {}

  /** Fast check: true if `callee` may be one of `objects`. Under another name, only a variable can alias one. */
  mayBeObject(this: Pinned<Oxlint>, callee: Expr): boolean {
    const name = callee.asIdent();
    if (name !== null) {
      if (((this.nameBits >> u64(name.atom % 64)) & 1n) !== 0n) return true;
      const calleeSymbol = callee.symbol();
      return calleeSymbol !== null && (calleeSymbol.declarationKinds() & DECLARATION_KINDS_VARIABLE) !== 0;
    }
    return this.mentionsGlobalThis;
  }

  /** oxlint's `globalThisMember`: returns the `a` of `globalThis.a`. */
  globalThisMember(this: Pinned<Oxlint>, member: Expr): Name | null {
    if (!this.mentionsGlobalThis) return null;
    const memberObject = member.object();
    if (memberObject === null) return null;
    if (!isSpecificId(memberObject, "globalThis")) return null;
    return staticPropertyName(member);
  }

  /**
   * oxlint's `resolveGlobalBinding`: returns the name of the global variable that `ident` aliases, following
   * variables initialized with just a name or `globalThis.a`. A variable declared by a destructuring pattern
   * resolves to its own name. The only globals returned are those in `objects`.
   */
  resolveGlobalBinding(this: Pinned<Oxlint>, ident: Expr): Name | null {
    // `var a = b, b = a;` would loop forever.
    const seen = pinned(HashSet.default2<Expr, typeof OfExprExpr>(OfExprExpr));
    for (;;) {
      const name = ident.asIdent();
      if (name === null) return null;
      const declaration = getDeclarationOfVariable(ident);
      if (declaration === null)
        return (name.eq2(this.objects[0]) ||
          name.eq2(this.objects[1]) ||
          name.eq2(this.objects[2]) ||
          name.eq2(this.objects[3]) ||
          name.eq2(this.objects[4])) &&
          isReferenceToGlobalVariable(ident)
          ? name
          : null;
      if (declaration.kind !== DeclarationTag.Var || declarationIsCatchParameter(declaration)) return null;
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (!(declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) return null;
      const declarator = declarationNode.value;
      if (declarator.pat().tag() !== PatTag.Ident) return name;
      const init = declarator.init();
      if (!(init !== null && !init.isParenthesized())) return null;
      const next = init.asIdent();
      if (next !== null && !next.eq2(name)) {
        if (!seen.insert(init)) return null;
        ident = init;
      } else {
        if (init.isChainRoot()) return null;
        return this.globalThisMember(init);
      }
    }
  }
}
