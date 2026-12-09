"use on demand";
"use among threads";
import { stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { at2 } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfUsizeAndNameName } from "../../../common/manuals.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Iter, body } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { isSpecificId, staticPropertyName } from "../../oxlint/ast-util.ts";
import { exportDeclarationSpan, isAssignmentTarget, isExportDeclaration, isTypeExportDeclaration } from "../../oxlint/import.ts";
import { inMapOrder } from "../../oxlint/module-record.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const EXPORTS_OR_EXPORTS_BITS: Lasting<u32[]> = bitsOfNames(["exports", "#exports"]);

/** Prefer named exports to be grouped together in a single export declaration */
export class GroupExports implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "group-exports", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).finish();
  }

  static new(given: Lasting<Json[]>): GroupExports {
    return new GroupExports();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (EXPORTS_OR_EXPORTS_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Assign]);
    return on.finish();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<GroupExports, Pinned<State>>>): void {
    const isExport = cx.base.file.language.isOxlint ? isCommonjsExport : hasExportingAccessorChain;
    const left = e.left();
    if (left !== null && isExport(left) && !isAssignmentTarget(e, cx.state.assignmentTargets)) cx.state.commonjsExports.push(e.span());
  }

  finish(cx: Pinned<Cx<GroupExports, Pinned<State>>>): void {
    // [value exports, type exports]
    const nodes: [Pinned<Vec<Span>>, Pinned<Vec<Span>>] = [pinned(new Vec<Span>(64)), pinned(new Vec<Span>(64))];
    // Exports with a source, grouped by source in first-seen order. `sourceIndex` maps each source to its index.
    const sourceRecords: [Pinned<Vec<[Name, Pinned<Vec<Span>>]>>, Pinned<Vec<[Name, Pinned<Vec<Span>>]>>] = [
      pinned(new Vec<[Name, Pinned<Vec<Span>>]>()),
      pinned(new Vec<[Name, Pinned<Vec<Span>>]>()),
    ];
    const sourceIndex = pinned(HashMap.default2<[usize, Name], usize, typeof OfUsizeAndNameName>(OfUsizeAndNameName));
    const isOxlint = cx.base.file.language.isOxlint;
    const iters = pinned(new Records<Iter<Stmt>>(224));
    iters.push(body(cx.base.file).iter());
    const pending = iters;
    const next = (): Stmt | null => {
      for (;;) {
        const last = pending.length - 1;
        if (pending.length === 0) return null;
        const stmt = pending.room[last].next(Stmt);
        if (stmt === null) {
          pending.length > 0 ? pinned(pending.pop()) : null;
          continue;
        }
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Module) {
          const module = kind.value;
          pending.push(module.innermost().body().iter());
        }
        return stmt;
      }
    };
    for (let stmt = next(); stmt !== null; stmt = next()) {
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.ExportNamed) {
        const export_ = kind.value;
        const kind2 = bitOf(export_.isTypeOnly());
        const spec = export_.spec();
        const source = spec !== null ? (export_.hasFrom() ? spec : null) : null;
        if (source !== null && !isOxlint && source.is("__proto__")) continue;
        if (source !== null) {
          // The plugin keys a plain object by source, and assigning to `__proto__` doesn't add a key.
          // oxlint uses a map.
          const records = at2(sourceRecords, kind2);
          const default_ = records.length;
          const at = sourceIndex.getOrInsert([kind2, source], default_);
          if (at === records.length) records.push([source, new Vec<Span>(64)]);
          records.room[at][1].push(stmt.span());
        } else {
          at2(nodes, kind2).push(stmt.span());
        }
      } else if (isExportDeclaration(stmt)) {
        // oxlint reports one kind after the other, and exports with a source in its hash map's order.
        at2(nodes, bitOf(isTypeExportDeclaration(stmt))).push(exportDeclarationSpan(stmt));
      }
    }
    for (const part of [nodes[0], nodes[1]] as const) {
      if (part.length <= 1) continue;
      for (const span of part.all()) cx.report(span, ES_MODULE).drop();
    }
    const commonjsExports = pinned(cx.state.commonjsExports.moved());
    cx.state.commonjsExports.become(new Vec<Span>(64));
    sortSliceUnstableByKey(commonjsExports.all(), it => it.start, u32Cmp);
    for (const span of commonjsExports.all()) {
      if (commonjsExports.length <= 1) continue;
      cx.report(span, COMMONJS).drop();
    }
    const names: Lasting<Pinned<Vec<[Name, Pinned<Vec<Span>>]>>[]> = [sourceRecords[0], sourceRecords[1]];
    for (const part of names) {
      for (const part2 of inMapOrder(part).all()) {
        if (part2[1].length <= 1) continue;
        for (const span of part2[1].all()) cx.report(span, ES_MODULE).drop();
      }
    }
  }
}

const ES_MODULE: Message = Message.new(
  "",
  "Multiple named export declarations; consolidate all named exports into a single export declaration",
);

const COMMONJS: Message = Message.new(
  "",
  "Multiple CommonJS exports; consolidate all exports into a single assignment to `module.exports`",
);

export class State implements Value {
  constructor(
    readonly commonjsExports: Inline<Pinned<Vec<Span>>>,
    readonly assignmentTargets: Inline<Pinned<AncestorMemo<boolean>>>,
  ) {}

  moved(): State {
    return new State(this.commonjsExports.moved(), this.assignmentTargets.moved());
  }

  static default(): State {
    "use inline";
    return new State(new Vec<Span>(64), AncestorMemo.default());
  }
}

/**
 * True if upstream's `accessorChain` is `exports.a`, `module.exports` or `module.exports.a`. A name in brackets counts
 * like one after a dot, and the chain starts after anything that's neither a member access nor an identifier:
 * `f().exports[a]`.
 */
function hasExportingAccessorChain(left: Expr): boolean {
  // In reverse order. `null` means the bracketed expression isn't an identifier.
  const chain = pinned(new Vec<Bytes | null>(100));
  let node = left;
  while (chain.length <= 3) {
    const object = node.object();
    if (object === null) break;
    const index = node.index();
    let bytes: Bytes | null;
    if (index !== null) {
      const ident = index.asIdent();
      bytes = ident !== null ? ident.bytes() : null;
    } else {
      const it = node.memberName();
      const bytes2: Bytes | null = it !== null ? (stripPrefix(it.bytes(), "#") ?? it.bytes()) : null;
      bytes = bytes2;
    }
    chain.push(bytes);
    const name = object.asIdent();
    if (name !== null) {
      chain.push(name.bytes());
      break;
    }
    if (object.isChainRoot()) break;
    node = object;
  }
  if (
    (chain.length === 2 && chain.room[1] !== null && isText(chain.room[1]!, "exports")) ||
    (chain.length === 2 &&
      chain.room[0] !== null &&
      isText(chain.room[0]!, "exports") &&
      chain.room[1] !== null &&
      isText(chain.room[1]!, "module")) ||
    (chain.length === 3 &&
      chain.room[1] !== null &&
      isText(chain.room[1]!, "exports") &&
      chain.room[2] !== null &&
      isText(chain.room[2]!, "module"))
  )
    return true;
  return false;
}

/** oxlint's version: `exports.a`, `module.exports`, `module.exports.a` */
function isCommonjsExport(left: Expr): boolean {
  const object = left.object();
  if (object === null) return false;
  return (
    isSpecificId(object, "exports") ||
    checkModuleExport(left) ||
    (!object.isParenthesized() && !object.isChainRoot() && checkModuleExport(object))
  );
}

function checkModuleExport(member: Expr): boolean {
  if (staticPropertyName(member)?.is("exports") !== true) return false;
  const memberObject = member.object();
  return memberObject !== null && isSpecificId(memberObject, "module");
}
