"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfDeclClassAndNameName } from "../../../common/manuals.ts";
import { type Class, KeyKindTag, Member, Modifier } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isPure } from "./no-unused-vars.ts";
import { type Fix, fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { collectSortedByKey } from "../../index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { lineOf, lineSpan } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, commentsAfter, commentsBefore, tokenAfter, tokenBefore, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { canContinueExpressionInClassBody, needsPrecedingSemicolon } from "../../utils/ast-utils.ts";
import { isAssignmentTarget, isExpressionStatement } from "../../utils/estree-compat.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { BinOp, ExprTag, FLAGS_ACCESSOR, MemberKind, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused private class members. */
export class NoUnusedPrivateClassMembers implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unused-private-class-members", Kind.Problem).getHasSuggestions().recommended().reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().classes().finish();
  }

  collectMembers(class_: Class, cx: Pinned<Cx<NoUnusedPrivateClassMembers, Pinned<State>>>): void {
    if (cx.base.file.language.isOxlint) {
      // oxlint doesn't count a method without a body or an `accessor`.
      for (const member of class_.members().each(Member)) {
        if ((member.flags() & FLAGS_ACCESSOR) !== 0) continue;
        const func = member.func();
        if (!(func === null || func.hasBody())) continue;
        const key = member.key();
        const keyKind = key !== null ? key.kind : null;
        if (keyKind !== null && keyKind.kind === KeyKindTag.Private) {
          const name = keyKind.value;
          cx.state.declared.push([class_, name, member]);
        }
      }
      return;
    }
    for (const member of class_.members().each(Member)) {
      const key = member.key();
      const keyKind = key !== null ? key.kind : null;
      if (!(keyKind !== null && keyKind.kind === KeyKindTag.Private)) continue;
      const name = keyKind.value;
      if ((member.flags() & FLAGS_ACCESSOR) !== 0) {
        cx.state.usages.push([{ kind: NodeKind.Member, value: member }, name]);
        continue;
      }
      const kind = member.kind();
      cx.state.members.insert(
        [class_, name],
        new PrivateMember(
          /* declared */ member,
          /* isAccessor */ kind === MemberKind.Getter || kind === MemberKind.Setter,
          /* hasReference */ false,
          /* isUsed */ false,
        ),
      );
    }
  }

  /** Only called for a file that declares a private name. */
  collectUsages(cx: Pinned<Cx<NoUnusedPrivateClassMembers, Pinned<State>>>): void {
    const file = cx.base.file;
    for (const item of file.exprsOf(ExprTag.PrivateIdentifier)) {
      const e = groupedExpr(file, item);
      const kind = e.kind();
      if (kind.kind === ExprKindTag.PrivateIdentifier) {
        const name = kind.value;
        cx.state.usages.push([{ kind: NodeKind.Expr, value: e }, name]);
      }
    }
    for (const item of file.exprsOf(ExprTag.Dot)) {
      const expr = groupedExpr(file, item);
      if (!expr.isPrivateMember()) continue;
      const name = expr.memberName();
      if (name !== null) cx.state.usages.push([{ kind: NodeKind.Expr, value: expr }, name.name]);
    }
  }

  /**
   * oxlint checks each class separately: a name used in a nested class is never resolved to an outer class. Any
   * `a.#x` or `#x in a` uses a method, but only an `a.#x` whose value is used uses a field. A getter and a setter
   * are two members.
   */
  finishAsOxlint(cx: Pinned<Cx<NoUnusedPrivateClassMembers, Pinned<State>>>): void {
    if (cx.state.declared.length === 0) return;
    this.collectUsages(cx);
    const old = pinned(cx.state.moved());
    cx.state.become(State.default());
    const { declared, usages } = old;
    const classes = pinned(AncestorMemo.default<Class>());
    // The referenced members, and true if one is read.
    const referenced = pinned(HashMap.default2<[Class, Name], boolean, typeof OfDeclClassAndNameName>(OfDeclClassAndNameName));
    const all = usages.all();
    for (const [usage, name] of all) {
      if (usage.kind === NodeKind.Expr) {
        const e = usage.value;
        const class_ = classes.find(usage, classOfMember);
        if (class_ !== null) {
          const x = referenced.findOrInsert([class_, name], false);
          const next = referenced.rows.values.room[x] || (e.tag() === ExprTag.Dot && oxlintIsRead(e));
          referenced.rows.values.room[x] = next;
        }
      }
    }
    const classs = declared.all();
    for (const [class_, name, member] of classs) {
      const x = referenced.lookUp([class_, name]);
      const isUsed = x !== undefined && (x || member.kind() !== MemberKind.Property);
      const key = member.key();
      if (key !== null && !isUsed) {
        const report = pinned(cx.report(key.span(cx.base.file), UNUSED_PRIVATE_CLASS_MEMBER));
        const all = name.bytes();
        report.data<Bytes>("classMemberName", 1 <= all.length ? cut(all, 1) : NOTHING).drop();
      }
    }
  }

  static new(given: Lasting<Json[]>): NoUnusedPrivateClassMembers {
    return new NoUnusedPrivateClassMembers();
  }

  start(file: File): Pinned<State> | null {
    return file.hasClasses() && containsChar(file.hir.text, ch("#")) ? State.default() : null;
  }

  onClass(class_: Class, cx: Pinned<Cx<NoUnusedPrivateClassMembers, Pinned<State>>>): void {
    this.collectMembers(class_, cx);
  }

  finish(cx: Pinned<Cx<NoUnusedPrivateClassMembers, Pinned<State>>>): void {
    if (cx.base.file.language.isOxlint) {
      this.finishAsOxlint(cx);
      return;
    }
    if (cx.state.members.rows.keys.length === 0) return;
    this.collectUsages(cx);
    const old = pinned(cx.state.moved());
    cx.state.become(State.default());
    const { members, usages } = old;
    // The class whose body a node is in.
    const classes = pinned(AncestorMemo.default<Class>());
    const all = usages.all();
    for (const [usage, name] of all) {
      let inner = usage;
      for (;;) {
        const class_ = classes.find(inner, classOfMember);
        if (class_ === null) break;
        const x = members.find([class_, name]);
        if (x !== null) {
          if (!members.rows.values.room[x].isUsed) {
            members.rows.values.room[x] = members.rows.values.room[x].withHasReference(true);
            const holds =
              members.rows.values.room[x].isAccessor ||
              !(usage.kind === NodeKind.Expr && usage.value.tag() === ExprTag.Dot && isWriteOnly(usage.value));
            members.rows.values.room[x] = members.rows.values.room[x].withIsUsed(holds);
          }
          break;
        }
        inner = { kind: NodeKind.Class, value: class_ } as Node;
      }
    }
    const list = pinned(
      collectSortedByKey<
        u32,
        Pinned<HashMap<[Class, Name], PrivateMember, typeof OfDeclClassAndNameName>>,
        [Class, Name],
        PrivateMember,
        PrivateMember
      >(members, it => it[1].declared.span().start, u32Cmp),
    );
    for (const item of list.all()) {
      const name = item[0][1];
      const member = item[1];
      const { declared, hasReference } = member;
      const key = declared.key();
      if (!(key !== null && !member.isUsed)) continue;
      // `--fix-suggestions` applies this without review, so keep `#sent = sendEmail()`.
      const gone = pinned(
        cx
          .report(key.span(cx.base.file), UNUSED_PRIVATE_CLASS_MEMBER)
          .data("classMemberName", name.bytes())
          .suggestWith(
            REMOVE_UNUSED_PRIVATE_CLASS_MEMBER,
            [["classMemberName", name.bytes()]],
            (fixer): Pinned<Vec<Pinned<Fix>>> | null => {
              if (hasReference) return null;
              if (!hasReference && cx.base.file.language.hasNoForeignConfig && !isSafeToRemove(declared)) return null;
              return removeMember(fixer, declared);
            },
          ),
      );
      gone.drop();
    }
  }
}

const UNUSED_PRIVATE_CLASS_MEMBER: Message = Message.new("unusedPrivateClassMember", "'{{classMemberName}}' is defined but never used.");

const REMOVE_UNUSED_PRIVATE_CLASS_MEMBER: Message = Message.new(
  "removeUnusedPrivateClassMember",
  "Remove unused private class member '{{classMemberName}}'.",
);

class PrivateMember implements Value {
  constructor(
    /** The last member with that name. For a getter and setter pair, that's the second one. */
    readonly declared: Member,
    readonly isAccessor: boolean,
    readonly hasReference: boolean,
    readonly isUsed: boolean,
  ) {}

  withHasReference(value: boolean): PrivateMember {
    "use inline";
    return new PrivateMember(this.declared, this.isAccessor, /* hasReference */ value, this.isUsed);
  }

  withIsUsed(value: boolean): PrivateMember {
    "use inline";
    return new PrivateMember(this.declared, this.isAccessor, this.hasReference, /* isUsed */ value);
  }
}

export class State implements Value {
  constructor(
    /** Keyed by class and by name. The name includes the `#`. */
    readonly members: Inline<Pinned<HashMap<[Class, Name], PrivateMember, typeof OfDeclClassAndNameName>>>,
    /**
     * Every private name that isn't the key of a field or method, with its node: an `a.#x`, the `#x` of `#x in a`, or
     * an `accessor #x`.
     */
    readonly usages: Inline<Pinned<Vec<[Node, Name]>>>,
    /** For oxlint: every private field and method, with its class and its name. */
    readonly declared: Inline<Pinned<Vec<[Class, Name, Member]>>>,
  ) {}

  moved(): State {
    return new State(this.members.moved(), this.usages.moved(), this.declared.moved());
  }

  become(this: Pinned<State>, other: State): void {
    this.members.become(other.members);
    this.usages.become(other.usages);
    this.declared.become(other.declared);
  }

  static default(): State {
    "use inline";
    return new State(HashMap.default2(OfDeclClassAndNameName), new Vec<[Node, Name]>(), new Vec<[Class, Name, Member]>());
  }
}

/** Returns the class if `child` is directly in its body. A class's heritage and decorators aren't in its body. */
function classOfMember(child: Node, parent: Node): Class | null {
  "use inline";
  if (parent.kind === NodeKind.Class && child.kind === NodeKind.Member) return parent.value;
  return null;
}

/**
 * oxlint's `isValueContext`: true if `e`'s value is used, judging by `e`'s parent. If the parent only passes the
 * value on, the walk continues from it: `a ? e : b`, `a && e`, `e++`, `e as T`.
 */
function isValueContext(e: Expr): boolean {
  let child = e;
  for (;;) {
    // oxc has a `ChainExpression` around it.
    if (child.isChainRoot()) return true;
    const childParent = child.parent();
    let parent: Expr;
    switch (childParent.kind) {
      case NodeKind.Expr:
        parent = childParent.value;
        break;
      case NodeKind.Stmt: {
        const statement = childParent.value;
        switch (statement.tag()) {
          case StmtTag.Return:
          case StmtTag.If:
          case StmtTag.Switch:
          case StmtTag.Throw:
          case StmtTag.While:
          case StmtTag.DoWhile:
            return true;
          default:
            return false;
        }
        break;
      }
      case NodeKind.Case:
      case NodeKind.VarDecl:
        return true;
      case NodeKind.Prop: {
        const prop = childParent.value;
        // `a={e}`, not `{...e}`.
        const parent = prop.parent();
        if (parent.kind === NodeKind.Expr) {
          const owner = parent.value;
          if (owner.tag() === ExprTag.Jsx) return prop.kind() !== PropKind.Spread && child.jsxContainerSpan() !== null;
        }
        if (parent.kind === NodeKind.Expr) {
          const owner = parent.value;
          return !owner.isAssignmentTarget();
        }
        return false;
      }
      case NodeKind.Member: {
        const member = childParent.value;
        // The key and the value of a field.
        if (!(member.kind() === MemberKind.Property && (member.flags() & FLAGS_ACCESSOR) === 0)) return false;
        let found: boolean = false;
        for (const modifier of member.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          if (decorator.eq2(child)) {
            found = true;
            break;
          }
        }
        return !found;
      }
      case NodeKind.Param: {
        const param = childParent.value;
        return param.default()?.eq2(child) === true;
      }
      case NodeKind.PatProp: {
        const property = childParent.value;
        return property.default()?.eq2(child) === true;
      }
      case NodeKind.PatElem: {
        const element = childParent.value;
        return element.default()?.eq2(child) === true;
      }
      case NodeKind.Func:
        return childParent.value.isArrow();
      default:
        return false;
    }
    const kind = parent.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
      case ExprKindTag.New:
      case ExprKindTag.Index:
      case ExprKindTag.Template:
      case ExprKindTag.Await:
        return true;
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        return !call.callee().eq2(child);
      }
      case ExprKindTag.Dot:
        return !parent.isPrivateMember();
      case ExprKindTag.Array:
        return !parent.isAssignmentTarget();
      case ExprKindTag.Spread:
        return !parent.isAssignmentTarget() && parent.jsxContainerSpan() === null;
      case ExprKindTag.Jsx:
        return child.jsxContainerSpan() !== null;
      case ExprKindTag.Assign:
        return kind.value.eq2(child) && !parent.isAssignmentTarget();
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) break;
        if (kind.op === BinOp.In) {
          if (kind.left.tag() === ExprTag.PrivateIdentifier) return false;
        }
        return true;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) break;
        return true;
      case ExprKindTag.Cond:
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
      case ExprKindTag.Satisfies:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation:
        break;
      default:
        // `#x in e`
        return false;
    }
    child = parent;
  }
}

/** oxlint's `isRead`, for an `a.#x`. */
function oxlintIsRead(access: Expr): boolean {
  let top = access;
  while (!top.isChainRoot()) {
    const topParent = top.parent();
    if (topParent.kind !== NodeKind.Expr) break;
    const parent = topParent.value;
    const tag = parent.tag();
    let holds: boolean;
    switch (tag) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) break;
    top = parent;
  }
  if (isValueContext(top)) return true;
  // Some positions only count if the access has no cast or parentheses around it.
  const isBare = top.eq2(access) && !access.isParenthesized();
  const parent = top.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
          if (kind.op !== 255) {
            // `a = this.#x += 1`
            return kind.target.eq2(top) && !parent2.isAssignmentTarget() && isValueContext(parent2);
          }
          break;
        case ExprKindTag.Cond: {
          const test = kind.test;
          return isBare && test.eq2(top);
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) return kind.left.eq2(top);
          break;
      }
      return false;
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
        const expr = kind.expr;
        return isBare && expr.eq2(top);
      }
      return false;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      // `({ [this.#x]: a } = b)`
      if (!isBare) return false;
      const key = prop.key();
      const keyKind = key !== null ? key.kind : null;
      if (!(keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(top))) return false;
      const propParent = prop.parent();
      return propParent.kind === NodeKind.Expr && propParent.value.isAssignmentTarget();
    }
    default:
      return false;
  }
}

function isInExpressionStatement(e: Expr): boolean {
  const parent = e.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (isExpressionStatement(statement)) return true;
  }
  return false;
}

/**
 * True if the value of `access`, an `a.#x`, isn't read, or is only read to be written back by a statement that does
 * nothing else.
 */
function isWriteOnly(access: Expr): boolean {
  const parent = access.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op !== 255) {
      if (kind.target.eq2(access)) return isInExpressionStatement(parent2);
    }
    if (
      kind.kind === ExprKindTag.Unary &&
      (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
    )
      return isInExpressionStatement(parent2);
  }
  return isAssignmentTarget(access);
}

/** ESLint's `getMemberRemovalRange`. */
function getMemberRemovalRange(file: File, member: Member): Span | null {
  const node = member.span();
  const previousToken = tokenBefore(file, node);
  if (previousToken === null) return null;
  let sharesLineWithAnotherToken = lineOf(file, previousToken.raw.end) === lineOf(file, node.start);
  if (!sharesLineWithAnotherToken) {
    const after = tokenAfter(file, node);
    if (after === null) return null;
    sharesLineWithAnotherToken = lineOf(file, after.raw.start) === lineOf(file, node.end);
  }
  // The first of the comments on the lines directly before the member.
  let firstLeadingComment: Span | null = null;
  let next = node;
  const iterator = pinned(commentsBefore(file, node));
  for (let comment = iterator.nextBack(); comment !== null; comment = iterator.nextBack()) {
    const comment2 = comment.span();
    const before = tokensBefore(file, comment2).withComments().next();
    if (
      !(before !== null && lineOf(file, before.raw.end) !== lineOf(file, comment2.start)) ||
      (lineOf(file, next.start) - lineOf(file, comment2.end)) >>> 0 > 1
    )
      break;
    firstLeadingComment = comment2;
    next = comment2;
  }
  // A trailing comment on the member's line might describe something else on that line.
  let lastItemToRemove: Span;
  if (sharesLineWithAnotherToken) {
    lastItemToRemove = node;
  } else {
    const iterator = pinned(commentsAfter(file, node));
    let found: TokensToken | null = null;
    for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
      if (lineOf(file, next.raw.start) === lineOf(file, node.end)) {
        found = next;
        break;
      }
    }
    lastItemToRemove = found !== null ? found.span() : node;
  }
  const nextToken = tokensAfter(file, lastItemToRemove).withComments().next();
  if (nextToken === null) return null;
  const nextTokenStartsOnNewLine = lineOf(file, nextToken.raw.start) > lineOf(file, lastItemToRemove.end);
  let start: u32 = node.start;
  let end: u32 = lastItemToRemove.end;
  if (firstLeadingComment !== null && !sharesLineWithAnotherToken) {
    let lhs: u32;
    let lhs2: u32;
    if (nextTokenStartsOnNewLine) {
      lhs = lineSpan(file, lineOf(file, firstLeadingComment.start)).start;
      lhs2 = lineSpan(file, lineOf(file, nextToken.raw.start)).start;
    } else {
      lhs = firstLeadingComment.start;
      lhs2 = nextToken.raw.start;
    }
    start = lhs;
    end = lhs2;
  } else {
    const before = tokensBefore(file, node).withComments().next();
    if (before !== null && lineOf(file, before.raw.end) !== lineOf(file, node.start) && nextTokenStartsOnNewLine) {
      const next = lineSpan(file, lineOf(file, node.start)).start;
      const nextStart = lineSpan(file, lineOf(file, nextToken.raw.start)).start;
      start = next;
      end = nextStart;
    } else if (lineOf(file, previousToken.raw.end) === lineOf(file, node.start)) {
      start = previousToken.raw.end;
    } else if (!nextTokenStartsOnNewLine) {
      end = nextToken.raw.start;
    }
  }
  return Span.new(start, end);
}

function removeMember(fixer: File, member: Member): Pinned<Vec<Pinned<Fix>>> | null {
  const at = getMemberRemovalRange(fixer, member);
  if (at === null) return null;
  const fixes = pinned(vecOf([pinned(fixerRemove(fixer, at))]));
  // The next token could continue the previous member.
  const token = tokenAfter(fixer, member);
  if (token === null) return null;
  if (canContinueExpressionInClassBody(token) && needsPrecedingSemicolon(member)) {
    const at = tokenBefore(fixer, member);
    if (at === null) return null;
    fixes.push(pinned(fixerInsertAfter(fixer, at, ";")));
  }
  return fixes;
}

/** True if removing the member removes nothing else: it has no decorator, and no initializer that runs other code. */
function isSafeToRemove(member: Member): boolean {
  const iterator = member.modifiers().iter();
  let found: Expr | null = null;
  for (const modifier of member.modifiers().each(Modifier)) {
    const decorator = modifier.decorator();
    if (decorator === null) continue;
    found = decorator;
    break;
  }
  if (found !== null) return false;
  const init = member.init();
  return init === null || isPure(init);
}
