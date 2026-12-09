"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { cut, endsWithText } from "../../../../rust/bytes.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Interface, Member } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind, walkNode } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerHasDirectiveBefore, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { TokenKind, commentsAfter, commentsIn } from "../../tokens/index.ts";
import { minPrecedenceAt } from "./no-unnecessary-template-expression.ts";
import { isDeclaredAgain, isOnlyDeclaration } from "../../utils/visible.ts";
import { Keyword, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using function types instead of interfaces with call signatures. */
export class PreferFunctionType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-function-type", Kind.Suggestion).withFixable(Fixable.Code).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]);
  }

  static new(given: Lasting<Json[]>): PreferFunctionType {
    return new PreferFunctionType();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<PreferFunctionType>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Interface) return;
    const interface_ = kind.value;
    const members = interface_.members();
    const member = members.first(Member);
    if (member !== null && members.getLen(Member) === 1 && !hasOneSupertype(interface_)) {
      checkMember(member, { kind: OwnerKind.Interface, value: interface_ }, cx);
    }
  }

  onTy(literal: TypeNode, cx: Pinned<Cx<PreferFunctionType>>): void {
    const kind = literal.kind();
    if (kind.kind !== TypeKindTag.Object) return;
    const members = kind.value;
    const member = members.first(Member);
    if (member !== null && members.getLen(Member) === 1) {
      const kind = member.kind();
      if (
        (kind === MemberKind.CallSignature || kind === MemberKind.ConstructSignature) &&
        (!cx.base.file.language.isOxlint || oxlintChecksLiteral(literal))
      ) {
        checkMember(member, { kind: OwnerKind.TypeLiteral, value: literal }, cx);
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const FUNCTION_TYPE_OVER_CALLABLE_TYPE: Message = Message.new(
  "functionTypeOverCallableType",
  "{{ literalOrInterface }} only has a call signature, you should use a function type instead.",
);

const UNEXPECTED_THIS_ON_FUNCTION_ONLY_INTERFACE: Message = Message.new(
  "unexpectedThisOnFunctionOnlyInterface",
  "`this` refers to the function type '{{ interfaceName }}', did you intend to use a generic `this` parameter like `<Self>(this: Self, ...) => Self` instead?",
);

/** The node that declares the member. */
const enum OwnerKind {
  Interface,
  TypeLiteral,
}
type Owner =
  { readonly kind: OwnerKind.Interface; readonly value: Interface } | { readonly kind: OwnerKind.TypeLiteral; readonly value: TypeNode };

/** Finds the first `this` type outside a type literal. Inside a type literal `this` is invalid. */
class ThisTypes implements Value {
  constructor(
    public literalNesting: u32,
    public first: Span | null,
  ) {}

  static default(): ThisTypes {
    return new ThisTypes(0, null);
  }

  enter(this: Pinned<ThisTypes>, node: Node): void {
    if (node.kind !== NodeKind.Type) return;
    const ty = node.value;
    const kind = ty.kind();
    let this_: Span;
    switch (kind.kind) {
      case TypeKindTag.Object:
        this.literalNesting = (this.literalNesting + 1) >>> 0;
        return;
      case TypeKindTag.Keyword:
        if (kind.value === Keyword.This) {
          this_ = ty.span();
          break;
        }
        return;
      case TypeKindTag.Predicate:
        if (kind.param.is("this")) {
          const param = ty.predicateParam();
          if (param !== null) this_ = param.span();
          else return;
          break;
        }
        return;
      default:
        return;
    }
    if (this.literalNesting === 0 && this.first === null) this.first = this_;
  }

  exit(this: Pinned<ThisTypes>, node: Node): void {
    if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Object) this.literalNesting = (this.literalNesting - 1) >>> 0;
  }
}

/** True if the interface extends anything other than `Function`. */
function hasOneSupertype(interface_: Interface): boolean {
  const extends_ = interface_.extends();
  const only = extends_.first(TypeNode);
  const len = extends_.getLen(TypeNode);
  if (only === null) return false;
  if (only !== null && len === 1) {
    const kind = only.kind();
    return !(kind.kind === TypeKindTag.Ref && kind.name.is("Function"));
  }
  return true;
}

/** Prints the signature `member` as a function type. */
function functionType(member: Member, returnType: TypeNode): Pinned<Buf> | null {
  const text = member.text();
  const start = returnType.annotationSpan().start;
  const memberStart = member.span().start;
  if (start < memberStart) return null;
  const colon = start - memberStart;
  if (colon > text.length) return null;
  const from = colon + 1;
  if (from > text.length) return null;
  const suggestion = pinned(concat(cut(text, 0, colon), letters(" =>"), cut(text, from)));
  if (endsWithText(suggestion.bytes(), ";")) suggestion.length > 0 ? suggestion.pop() : null;
  return suggestion;
}

function fix(fixer: File, member: Member, returnType: TypeNode, owner: Owner): Pinned<Vec<Pinned<Fix>>> | null {
  const all = member.text();
  const isTerminated = all.length > 0 && (all[all.length - 1] === 59 || all[all.length - 1] === 44);
  const buf = functionType(member, returnType);
  if (buf === null) return null;
  let suggestion = buf;
  // `functionType` keeps a trailing comma because oxlint's help text includes it.
  if (endsWithText(suggestion.bytes(), ",")) suggestion.length > 0 ? suggestion.pop() : null;
  // The span to replace, the name with its type parameters, and the statement's span starting at `export`.
  let replaced: Span;
  let name: Span | null;
  let export_: Span | null;
  if (owner.kind === OwnerKind.TypeLiteral) {
    const literal = owner.value;
    if (minPrecedenceAt(literal) > 0) {
      suggestion.insert(0, ch("("));
      suggestion.push(ch(")"));
    }
    replaced = literal.span();
    name = null;
    export_ = null;
  } else {
    const interface_ = owner.value;
    const name2 = interface_.getName().span();
    const angleBracketsSpan2 = interface_.typeParams().angleBracketsSpan2();
    const name3 = angleBracketsSpan2 !== null ? name2.to(angleBracketsSpan2) : name2;
    suggestion = concat(letters("type "), slice(fixer, name3), letters(" = "), suggestion.bytes());
    // oxlint always ends the alias with `;`.
    if (isTerminated || fixer.language.isOxlint) suggestion.push(ch(";"));
    const statement = interface_.stmt();
    replaced = statement.spanWithoutExport();
    name = name3;
    export_ = statement.exportSpan();
  }
  const line = lineOf(fixer, member.span().start);
  // Comments that aren't copied along with the member or the name move to the front, before any `export`.
  const comments = pinned(new Buf());
  const iterator = pinned(commentsIn(fixer, replaced));
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (!!(member.span().contains(it.spannedSpan()) || (name !== null && name.contains(it.spannedSpan())))) continue;
    comments.add(it.text());
    const canShareTheLine = it.raw.kind === TokenKind.Block && export_ === null && lineOf(fixer, it.raw.start) === line;
    comments.push(canShareTheLine ? ch(" ") : 10);
  }
  // A comment like `// @ts-expect-error` applies to the next line, so don't put another comment between them.
  const holds =
    (comments.length !== 0 && fixerHasDirectiveBefore(fixer, export_ ?? replaced)) ||
    (fixerHasDirectiveBefore(fixer, member) && commentsAfter(fixer, member).next() !== null);
  if (holds) return null;
  if (export_ !== null) return vecOf<Pinned<Fix>>([fixerInsertBefore(fixer, export_, comments), fixerReplace(fixer, replaced, suggestion)]);
  const buf2 = pinned(new Buf());
  const bufs: Lasting<Pinned<Buf>[]> = [comments, suggestion];
  for (const buf of bufs) buf2.add(buf.bytes());
  return vecOf<Pinned<Fix>>([fixerReplace(fixer, replaced, buf2)]);
}

function checkMember(member: Member, owner: Owner, cx: Pinned<Cx<PreferFunctionType>>): void {
  const kind = member.kind();
  if (!(kind === MemberKind.CallSignature || kind === MemberKind.ConstructSignature)) return;
  const func = member.func();
  const returnType = func !== null ? func.returnType() : null;
  if (returnType === null) return;
  let phrase: string;
  let isDefaultExport: boolean;
  if (owner.kind === OwnerKind.TypeLiteral) {
    phrase = "Type literal";
    isDefaultExport = false;
  } else {
    const interface_ = owner.value;
    const thisTypes = pinned(ThisTypes.default());
    walkNode({ kind: NodeKind.Stmt, value: interface_.stmt() }, thisTypes);
    const this_ = thisTypes.first;
    if (this_ !== null) {
      const report = pinned(cx.report(this_, UNEXPECTED_THIS_ON_FUNCTION_ONLY_INTERFACE));
      const report2 = pinned(report.data("interfaceName", interface_.getName()));
      let report2Lives = true;
      try {
        // For oxlint's help text.
        if (cx.base.file.language.isOxlint) {
          report2Lives = false;
          report2.data("suggestion", functionType(member, returnType) ?? pinned(new Buf())).drop();
        }
        return;
      } finally {
        if (report2Lives) report2.drop();
      }
    }
    phrase = "Interface";
    isDefaultExport = interface_.stmt().isDefaultExport();
  }
  const report = pinned(cx.report(member, FUNCTION_TYPE_OVER_CALLABLE_TYPE).data("literalOrInterface", phrase));
  let reportLives = true;
  try {
    // For oxlint's help text.
    let report2: Pinned<Report>;
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      report2 = report.data("suggestion", functionType(member, returnType) ?? pinned(new Buf()));
    } else {
      reportLives = false;
      report2 = report;
    }
    let report2Lives = true;
    try {
      if (!isDefaultExport) {
        const isSafe = (): boolean => {
          if (owner.kind === OwnerKind.TypeLiteral) return true;
          const interface_ = owner.value;
          return isOnlyDeclaration(interface_);
        };
        report2Lives = false;
        const gone = pinned(
          report2.fixWhereSafe(isSafe, fixer => {
            const fixs = fix(fixer, member, returnType, owner);
            const fixs2 = fixs !== null ? (!(owner.kind === OwnerKind.Interface && isDeclaredAgain(owner.value)) ? fixs : null) : null;
            return fixs2;
          }),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (report2Lives) report2.drop();
    }
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * oxlint only checks a type literal that's a type annotation or an alias's type, a member of a union in one of those
 * positions, or a member of an intersection that's an alias's type. It skips `a as { (): void }` and type arguments.
 */
function oxlintChecksLiteral(literal: TypeNode): boolean {
  if (literal.isParenthesized()) return false;
  const parent = literal.parent();
  if (parent.kind === NodeKind.Type) {
    const outer = parent.value;
    if (!outer.isParenthesized()) {
      const tag = outer.tag();
      if (tag === TypeTag.Union) {
        const node = outer.parent();
        if (node.kind === NodeKind.VarDecl || node.kind === NodeKind.Param || node.kind === NodeKind.Member || node.kind === NodeKind.Func)
          return true;
        const outerNode = outer.parent();
        return outerNode.kind === NodeKind.Stmt && outerNode.value.tag() === StmtTag.TypeAlias;
      }
      if (tag === TypeTag.Intersection) {
        const node = outer.parent();
        return node.kind === NodeKind.Stmt && node.value.tag() === StmtTag.TypeAlias;
      }
      return false;
    }
  }
  const holds =
    parent.kind === NodeKind.VarDecl ||
    parent.kind === NodeKind.Param ||
    parent.kind === NodeKind.Member ||
    parent.kind === NodeKind.Func ||
    (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.TypeAlias);
  return holds;
}
