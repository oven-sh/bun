"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { type Aim, aim, oneOf } from "../../../../rust/pointers.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag, getValueOfStmtKind } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span, span } from "../../span.ts";
import { firstToken, tokenBefore, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isStaticTemplateLiteral } from "../../utils/ast-utils.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused labels. */
export class NoUnusedLabels implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unused-labels", Kind.Suggestion).withFixable(Fixable.Code).recommended().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Labeled, StmtTag.Break, StmtTag.Continue]).finish();
  }

  static new(given: Lasting<Json[]>): NoUnusedLabels {
    return new NoUnusedLabels();
  }

  start(given: File): Pinned<Labels> | null {
    return Labels.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnusedLabels, Pinned<Labels>>>): void {
    const tag = statement.tag();
    if (tag === StmtTag.Labeled) {
      cx.state.all.push(statement);
      return;
    }
    if (tag === StmtTag.Break || tag === StmtTag.Continue) {
      const kind = statement.kind();
      if ((kind.kind === StmtKindTag.Break && kind.value !== null) || (kind.kind === StmtKindTag.Continue && kind.value !== null)) {
        const name = getValueOfStmtKind(kind)!;
        cx.state.jumps.push([statement.span().start, name]);
      }
    }
  }

  finish(cx: Pinned<Cx<NoUnusedLabels, Pinned<Labels>>>): void {
    const old = pinned(cx.state.moved());
    cx.state.become(Labels.default());
    const { all, jumps } = old;
    sortSliceUnstableByKey(all.all(), (it: Stmt): u32 => it.spannedSpan().start, u32Cmp);
    sortSliceUnstableByKey<[u32, Name], u32>(jumps.all(), (it: [u32, Name]): u32 => it[0], u32Cmp);
    const isUsed = pinned(vecOf(filled(all.length, false)));
    // One pass over the labeled statements and the jumps, in source order.
    // `enclosing` has the indexes of the labeled statements enclosing the current position, outermost first.
    // `withLabel` has the same indexes, by label.
    const enclosing = pinned(new Vec<usize>());
    const withLabel = pinned(HashMap.default2<Name, Pinned<Vec<usize>>, typeof OfNameName>(OfNameName));
    const stmts = all.all();
    const vec = pinned(new Vec<[usize, Stmt]>());
    vec.reserve(stmts.length);
    for (let item = 0; item < stmts.length; item++) vec.push([item, stmts[item]]);
    let rest = vec.all();
    const names = jumps.all();
    for (const [jump, name] of names) {
      for (;;) {
        const left = rest;
        let next: [usize, Stmt] | null;
        if (left.length > 0 && left[0][1].span().start <= jump) {
          rest = subarray(left, 1);
          next = left[0];
        } else {
          next = null;
        }
        const position = next !== null ? next[1].span().start : jump;
        for (;;) {
          let ended: Stmt | null;
          if (enclosing.length > 0) {
            const at = enclosing.room[enclosing.length - 1];
            ended = at < all.length ? all.room[at] : null;
          } else {
            ended = null;
          }
          if (!(ended !== null && span(ended).end <= position)) break;
          if (enclosing.length > 0) enclosing.pop();
          const kind = ended.kind();
          const name = kind.kind === StmtKindTag.Labeled ? kind.label : null;
          if (name !== null) {
            const same = withLabel.get(name);
            if (same !== null && same.length > 0) same.pop();
          }
        }
        if (next === null) break;
        const [index, statement] = next;
        enclosing.push(index);
        const kind = statement.kind();
        const label = kind.kind === StmtKindTag.Labeled ? kind.label : null;
        if (label !== null) {
          const x = withLabel.getOrInsertWith(label, () => new Vec<usize>());
          x.push(index);
        }
      }
      const value = withLabel.lookUp(name);
      if (value !== undefined) {
        const target = value.length > 0 ? value.room[value.length - 1] : null;
        if (target !== null) {
          const x: Aim<boolean> | null = target < isUsed.length ? oneOf(isUsed.room, target) : null;
          if (x !== null) aim<boolean>(x, true);
        }
      }
    }
    const known = pinned(AncestorMemo.default<boolean>());
    const allStmts = all.all();
    const isUsedAll = isUsed.all();
    const count = Math.min(allStmts.length, isUsedAll.length);
    for (let i = 0; i < count; i++) {
      const statement = allStmts[i];
      const isUsed = isUsedAll[i];
      if (isUsed) continue;
      const labeled = statement.asLabeled();
      const label = statement.label();
      if (!(labeled !== null && label !== null)) continue;
      const body = labeled[1];
      const gone = pinned(
        cx
          .report(label, UNUSED)
          .data("name", label)
          .fix((fixer: File): Pinned<Fix> | null => {
            // oxlint always replaces the statement with its body.
            if (fixer.language.isOxlint) return fixerReplace<Stmt, Bytes>(fixer, statement, body.text());
            return isFixable(statement, label, body, known)
              ? pinned(fixerRemove(fixer, Span.new(statement.span().start, body.span().start)))
              : null;
          }),
      );
      gone.drop();
    }
  }
}

const UNUSED: Message = Message.new("unused", "'{{name}}:' is defined but never used.");

export class Labels implements Value {
  constructor(
    readonly all: Inline<Pinned<Vec<Stmt>>>,
    /** The start offset of each labeled `break` and `continue`, with its label. */
    readonly jumps: Inline<Pinned<Vec<[u32, Name]>>>,
  ) {}

  moved(): Labels {
    return new Labels(this.all.moved(), this.jumps.moved());
  }

  become(this: Pinned<Labels>, other: Labels): void {
    this.all.become(other.all);
    this.jumps.become(other.jumps);
  }

  static default(): Labels {
    "use inline";
    return new Labels(new Vec<Stmt>(), new Vec<[u32, Name]>());
  }
}

/**
 * True if `statement`'s label can be removed: no comment is lost, `body` doesn't become a directive, and it doesn't
 * continue the previous statement.
 *
 * `known` remembers whether the parent of a statement and its labels can have directives.
 */
function isFixable(statement: Stmt, label: Ident, body: Stmt, known: Pinned<AncestorMemo<boolean>>): boolean {
  const file = statement.file;
  const withComments = tokensAfter(file, label).withComments().next();
  const withComments2 = tokensBefore(file, body).withComments().next();
  if (!(withComments === null || withComments2 === null ? withComments === null && withComments2 === null : withComments.eq(withComments2)))
    return false;
  const hasDirectives = known.find({ kind: NodeKind.Stmt, value: statement }, (given, ancestor) => {
    switch (ancestor.kind) {
      case NodeKind.Stmt:
        if (ancestor.value.tag() === StmtTag.Labeled) return null;
        break;
      case NodeKind.File:
        return true;
      case NodeKind.Func: {
        const func = ancestor.value;
        return func.kind() !== FnKind.StaticBlock;
      }
    }
    return false;
  });
  if (hasDirectives === true) {
    const e = body.asExpr();
    if (e !== null && (e.asString() !== null || isStaticTemplateLiteral(e))) return false;
  }
  const it = tokenBefore(file, statement);
  let isSafeBefore: boolean;
  if (it !== null) {
    const text = it.text();
    isSafeBefore =
      (text.length === 1 && text[0] === ch(":")) ||
      (text.length === 1 && text[0] === ch(";")) ||
      (text.length === 1 && text[0] === ch("{"));
  } else {
    isSafeBefore = true;
  }
  const it2 = firstToken(file, body);
  const isUnsafeFirst =
    it2 !== null &&
    holdsFor(
      it2.text(),
      all => all.length > 0 && (all[0] === 40 || all[0] === 91 || all[0] === 45 || all[0] === 43 || all[0] === 47 || all[0] === 96),
    );
  return isSafeBefore || !isUnsafeFirst;
}
