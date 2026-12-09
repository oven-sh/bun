"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, startsWithText } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { oneOf } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Class, KeyKindTag, Member } from "../../ast/decl.ts";
import { type List, body, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { MemberName, MemberNameType, getNameFromMember } from "../../utils/ts-utils/misc.ts";
import { CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FLAGS_ABSTRACT, FnKind, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require that function overload signatures be consecutive. */
export class AdjacentOverloadSignatures implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("adjacent-overload-signatures", Kind.Suggestion).withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]).classes().finish();
  }

  static new(given: Lasting<Json[]>): AdjacentOverloadSignatures {
    return new AdjacentOverloadSignatures();
  }

  narrow(file: File): On {
    const on = pinned(On.new().classes().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]));
    if (file.hasStmts([StmtTag.Fn])) return on.finish();
    return on.copy();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
    const interface_ = statement.asInterface();
    if (interface_ !== null) checkMembers(interface_.members(), false, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
    "use inline";
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Object) {
      const members = kind.value;
      checkMembers(members, false, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
    checkMembers(class_.members(), true, cx);
  }

  /**
   * Checks the statement lists of the file, blocks, functions and namespaces that have at least two function
   * declarations.
   */
  finish(cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
    const withOne = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
    const withTwo = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
    for (const item of cx.base.file.stmtsOf(StmtTag.Fn)) {
      const function_ = Stmt.fromRaw(cx.base.file, item);
      const parent = function_.parent();
      if (withOne.insert(parent) || !withTwo.insert(parent)) continue;
      let statements: List<Stmt> | null;
      switch (parent.kind) {
        case NodeKind.File: {
          const file = parent.value;
          statements = body(file);
          break;
        }
        case NodeKind.Func: {
          const func = parent.value;
          if (func.kind() !== FnKind.StaticBlock) {
            statements = func.bodyStatements();
            break;
          }
          statements = null;
          break;
        }
        case NodeKind.Stmt: {
          const statement = parent.value;
          const block = statement.asBlock();
          if (block !== null) {
            statements = block;
          } else {
            const f = (): List<Stmt> | null => {
              const module = statement.asModule();
              if (module === null) return null;
              return module.innermost().body();
            };
            statements = f();
          }
          break;
        }
        default:
          statements = null;
      }
      if (statements !== null) checkStatements(statements, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ADJACENT_SIGNATURE: Message = Message.new("adjacentSignature", "All {{name}} signatures should be adjacent.");

class Method implements Value {
  constructor(
    readonly name: MemberName,
    /** `null` for a call or construct signature, which never equals a method. */
    readonly isStatic: boolean | null,
    readonly isCallSignature: boolean,
  ) {}

  eq(other: Method): boolean {
    return this.equals(other);
  }

  equals(method: Method): boolean {
    return this.name.equals(method.name) && this.isStatic === method.isStatic && this.isCallSignature === method.isCallSignature;
  }
}

/**
 * oxlint's `staticName` and `get_kind_from_key`: a string is treated like an identifier, a number and a template are
 * a different kind, and a private name or any other computed key has no name.
 */
function oxlintNameOf(member: Member): MemberName | null {
  const key = member.key();
  if (key === null) return getNameFromMember(member);
  const keyKind = key.kind;
  let name: Name;
  let kind: MemberNameType;
  switch (keyKind.kind) {
    case KeyKindTag.ComputedString: {
      const keyKindName = keyKind.value;
      if (startsWithText(slice(member.file, key.innerSpan(member.file)), "`")) {
        name = keyKindName;
        kind = MemberNameType.Quoted;
        break;
      }
      name = keyKind.value;
      kind = MemberNameType.Normal;
      break;
    }
    case KeyKindTag.Ident:
      name = keyKind.value;
      kind = MemberNameType.Normal;
      break;
    case KeyKindTag.String:
      name = keyKind.value;
      kind = MemberNameType.Normal;
      break;
    case KeyKindTag.Number:
      name = keyKind.value;
      kind = MemberNameType.Quoted;
      break;
    case KeyKindTag.ComputedNumber:
      name = keyKind.value;
      kind = MemberNameType.Quoted;
      break;
    case KeyKindTag.Private:
    case KeyKindTag.Computed:
      return null;
  }
  return new MemberName({ kind: CowKind.Borrowed, value: name.bytes() }, kind);
}

function getMemberMethod(member: Member): Method | null {
  const isOxlint = member.file.language.isOxlint;
  switch (member.kind()) {
    case MemberKind.Method:
    case MemberKind.Getter:
    case MemberKind.Setter:
    case MemberKind.Constructor:
      if (isOxlint || (member.flags() & FLAGS_ABSTRACT) === 0) {
        // oxlint treats an abstract method like any other method.
        let name: MemberName;
        if (isOxlint) {
          const oxlintName = oxlintNameOf(member);
          if (oxlintName === null) return null;
          name = oxlintName;
        } else {
          name = getNameFromMember(member);
        }
        return new Method(name, member.isStatic(), false);
      }
      break;
    case MemberKind.CallSignature:
      return new Method(new MemberName({ kind: CowKind.Borrowed, value: letters("call") }, MemberNameType.Normal), null, true);
    case MemberKind.ConstructSignature:
      return new Method(new MemberName({ kind: CowKind.Borrowed, value: letters("new") }, MemberNameType.Normal), null, false);
  }
  return null;
}

/**
 * Calls `report` for each of `members` whose method was seen earlier but not immediately before. It also passes the
 * last unreported member with that method.
 */
function checkBodyForOverloadMethods(
  members: List<Stmt>,
  getMemberMethod: (a: Stmt) => Name | null,
  report: (a: Stmt, b: Name, c: Stmt) => void,
): void {
  if (members.getLen(Stmt) < 3) return;
  const seenMethods = pinned(new Vec<Name>(96));
  // For each seen method, the last member that's in the right position.
  const lastMembers = pinned(new Vec<Stmt>(96));
  // The previous member's index in `seen_methods`.
  let lastMethod: usize | null = null;
  for (const member of members.each(Stmt)) {
    const method = getMemberMethod(member);
    if (method === null) {
      lastMethod = null;
      continue;
    }
    const all = seenMethods.all();
    const index = positionFrom(0, all.length, i => all[i].eq2(method));
    const before = index !== null ? (index < lastMembers.length ? oneOf(lastMembers.room, index) : null) : null;
    if (before !== null && index !== lastMethod) {
      report(member, method, before[0]);
    } else if (before !== null) {
      before[0] = member;
    } else {
      seenMethods.push(method);
      lastMembers.push(member);
    }
    lastMethod = index ?? (seenMethods.length >= 1 ? seenMethods.length - 1 : null);
  }
}

/**
 * Calls `report` for each of `members` whose method was seen earlier but not immediately before. It also passes the
 * last unreported member with that method.
 */
function checkBodyForOverloadMethods_DeclMemberAdjacentOverloadSignaturesMethodFnFn(
  members: List<Member>,
  getMemberMethod: (a: Member) => Method | null,
  report: (a: Member, b: Method, c: Member) => void,
): void {
  if (members.getLen(Member) < 3) return;
  const seenMethods = pinned(new Vec<Method>(224));
  // For each seen method, the last member that's in the right position.
  const lastMembers = pinned(new Vec<Member>(96));
  // The previous member's index in `seen_methods`.
  let lastMethod: usize | null = null;
  for (const member of members.each(Member)) {
    const method = getMemberMethod(member);
    if (method === null) {
      lastMethod = null;
      continue;
    }
    const all = seenMethods.all();
    const index = positionFrom(0, all.length, i => all[i].eq(method));
    const before = index !== null ? (index < lastMembers.length ? oneOf(lastMembers.room, index) : null) : null;
    if (before !== null && index !== lastMethod) {
      report(member, method, before[0]);
    } else if (before !== null) {
      before[0] = member;
    } else {
      seenMethods.push(method);
      lastMembers.push(member);
    }
    lastMethod = index ?? (seenMethods.length >= 1 ? seenMethods.length - 1 : null);
  }
}

/** oxlint points at the earlier one. For a function that's its name. */
function reportSpan(member: Span, before: Span, cx: Pinned<Cx<AdjacentOverloadSignatures>>): Span {
  "use inline";
  if (cx.base.file.language.isOxlint) return before;
  return member;
}

function checkStatements(statements: List<Stmt>, cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
  checkBodyForOverloadMethods(
    statements,
    statement => {
      const fn = statement.asFn();
      if (fn === null) return null;
      const name = fn.getName();
      return name !== null ? name.name : null;
    },
    (statement, name, before) => {
      const member = statement.span();
      const kind = before.kind();
      let span: Span;
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        const name = func.getName();
        span = name !== null ? name.span() : before.span();
      } else {
        span = before.span();
      }
      const gone = pinned(
        cx
          .report(reportSpan(member, span, cx), ADJACENT_SIGNATURE)
          .data("name", name)
          .labelsWith(labels => {
            const kind = statement.kind();
            let span2: Span;
            if (kind.kind === StmtKindTag.Fn) {
              const func = kind.value;
              const name = func.getName();
              span2 = name !== null ? name.span() : statement.span();
            } else {
              span2 = statement.span();
            }
            labels.push(span2, "");
          }),
      );
      gone.drop();
    },
  );
}

/**
 * oxlint's span for a member: its name (in a class, starting where the member starts), the `new`, or a whole call
 * signature.
 */
function oxlintSpanOf(member: Member, isInClass: boolean): Span {
  const span = member.span();
  const kind = member.kind();
  const key = member.key();
  const keyword = member.constructorKeyword();
  if (kind === MemberKind.ConstructSignature) return Span.new(span.start, (span.start + 3) >>> 0);
  let name: Span;
  if (key !== null) {
    name = key.innerSpan(member.file);
  } else if (key === null && keyword !== null) {
    name = keyword.span();
  } else {
    return span;
  }
  return Span.new(isInClass ? span.start : name.start, name.end);
}

function checkMembers(members: List<Member>, isInClass: boolean, cx: Pinned<Cx<AdjacentOverloadSignatures>>): void {
  checkBodyForOverloadMethods_DeclMemberAdjacentOverloadSignaturesMethodFnFn(members, getMemberMethod, (member, method, before) => {
    const prefix = method.isStatic === true ? letters("static ") : NOTHING;
    const gone = pinned(
      cx
        .report(reportSpan(member.span(), oxlintSpanOf(before, isInClass), cx), ADJACENT_SIGNATURE)
        .data<Pinned<Buf>>("name", concat(prefix, cowDeref_U8s(method.name.name)))
        .labelsWith(labels => {
          labels.push(oxlintSpanOf(member, isInClass), "");
        }),
    );
    gone.drop();
  });
}
