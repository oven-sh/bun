"use on demand";
"use among threads";
import { constructor, prototype } from "../../../atom.ts";
import { ClassOwnerKind, DeclKind, FnOwnerKind, MemberOwnerKind, equalsMemberOwner } from "../../../bind/index.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { hasLiteralPropertyName, isInstanceConstructorImplementation, isInstanceConstructorName } from "./error-classes.ts";
import { earlyErrorAt, earlyErrorOnNode } from "./sink.ts";
import { checkPrivateIdentifiers } from "../../errors-access.ts";
import { reportStaticPropertyNameConflict } from "../../errors-duplicates.ts";
import { checkGrammarModifiersOfMember } from "../../errors-grammar-modifiers.ts";
import type { Checker } from "../../flow.ts";
import {
  checkGrammarAccessor,
  checkGrammarComputedPropertyName,
  checkGrammarFunctionLikeDeclaration,
  checkGrammarMethod,
} from "../../grammarchecks.ts";
import { checkerBound, checkerHir } from "../../index.ts";
import {
  type ClassId,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_GENERATOR,
  FLAGS_STATIC,
  FnKind,
  type MemberId,
  MemberKind,
  ModifierKindTag,
  NOTABLE_CLASS_MEMBER,
  PropKeyKind,
  equalsPropKey,
  exprIdIsSome,
  fnIdIsNone,
  memberIdFrom,
  modifierIdFrom,
  stmtIdIsSome,
} from "../../../hir.ts";
import { type Node, memberIdToNode, nodeToNode } from "../../../node.ts";
import type { FileId } from "../../../program.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { anyFrom } from "../../../../../rust/lists.ts";
import { ArgKind, spanOfToken } from "../../../../ahead.ts";
import { letters } from "dough";

export function checkFunctionEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.fns;
  for (let i = 0; i < all.length; i++) {
    const function_ = all[i];
    const owner = bound.fns[i].owner;
    if (owner.kind === FnOwnerKind.None || owner.kind === FnOwnerKind.Member || owner.kind === FnOwnerKind.Type) continue;
    const f = i >>> 0;
    switch (function_.kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Constructor:
        checkGrammarFunctionLikeDeclaration(self, file, f);
        break;
      case FnKind.Method:
        checkGrammarMethod(self, file, f);
        break;
      case FnKind.Getter:
      case FnKind.Setter:
        checkGrammarFunctionLikeDeclaration(self, file, f);
        checkGrammarAccessor(self, file, f);
        break;
      default:
        break;
    }
  }
}

export function checkClassEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const hasNotableMember = (hir.rareSyntax & NOTABLE_CLASS_MEMBER) !== 0;
  for (let i = 0; i < hir.classes.length; i++) {
    const class_ = hir.classes[i];
    const item = bound.classOwner[i];
    const isReached = item.kind === ClassOwnerKind.Expr ? exprIdIsSome(item.value) : stmtIdIsSome(item.value);
    if (!isReached) continue;
    const c = i >>> 0;
    const from = class_.members.start;
    const end = (class_.members.start + class_.members.len) >>> 0;
    for (let i2 = from; i2 < end; i2++) {
      const m = memberIdFrom(i2);
      if (equalsMemberOwner(bound.memberOwner[m], { kind: MemberOwnerKind.Class, value: c })) checkClassMemberEarlyErrors(self, file, m);
    }
    if (hasNotableMember) checkClassMemberNames(self, file, c);
  }
  if (hasNotableMember) checkPrivateIdentifiers(self, file);
}

function checkClassMemberEarlyErrors(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const member = hir.members[m];
  if (!member.modifiers.isEmpty()) checkGrammarModifiersOfMember(self, file, m);
  const func = member.func;
  switch (member.kind) {
    case MemberKind.Property:
      checkGrammarComputedPropertyName(self, file, member.key);
      checkDecoratedPrivateDeclaration(self, file, m);
      return;
    case MemberKind.Method:
      if (fnIdIsNone(func)) return;
      checkGrammarMethod(self, file, func);
      checkGrammarComputedPropertyName(self, file, member.key);
      if ((hir.fns[func].flags & FLAGS_GENERATOR) !== 0 && isInstanceConstructorName(hir, m)) {
        earlyErrorOnNode<Node>(self, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 1368, [], nodeToNode);
        return;
      }
      return;
    case MemberKind.Getter:
    case MemberKind.Setter:
      if (fnIdIsNone(func)) return;
      checkGrammarFunctionLikeDeclaration(self, file, func);
      checkGrammarAccessor(self, file, func);
      checkGrammarComputedPropertyName(self, file, member.key);
      if (isInstanceConstructorName(hir, m)) {
        earlyErrorOnNode<Node>(self, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 1341, [], nodeToNode);
        return;
      }
      return;
    case MemberKind.Constructor:
      if (fnIdIsNone(func)) return;
      checkGrammarFunctionLikeDeclaration(self, file, func);
      return;
    default:
      return;
  }
}

function checkClassMemberNames(checker: Checker, file: FileId, c: ClassId): void {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const self = hir.classes[c].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let count = 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    if (!equalsMemberOwner(bound.memberOwner[m], { kind: MemberOwnerKind.Class, value: c })) continue;
    if (!isInstanceConstructorImplementation(checker, [file, { kind: DeclKind.Member, value: m }])) continue;
    count++;
  }
  const hasDuplicateConstructor = count > 1;
  const self2 = hir.classes[c].members;
  const fromStart = self2.start;
  const end2 = (self2.start + self2.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const m = memberIdFrom(i);
    if (!equalsMemberOwner(bound.memberOwner[m], { kind: MemberOwnerKind.Class, value: c })) continue;
    if (hasDuplicateConstructor && isInstanceConstructorImplementation(checker, [file, { kind: DeclKind.Member, value: m }]))
      earlyErrorOnNode<MemberId>(checker, file, m, 2392, [], memberIdToNode);
    const member = hir.members[m];
    if (
      (member.flags & FLAGS_STATIC) !== 0 &&
      equalsPropKey(member.key, { kind: PropKeyKind.Name, value: prototype }) &&
      hasLiteralPropertyName(hir, m)
    ) {
      const kind = member.kind;
      if (
        (kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) &&
        !hir.isAmbient(hir.node<MemberId>(m, memberIdToNode))
      )
        reportStaticPropertyNameConflict(checker, file, m, prototype).class_ = DiagnosticClass.EarlyError as DiagnosticClass;
    }
    if (
      member.kind === MemberKind.Property &&
      equalsPropKey(member.key, { kind: PropKeyKind.Name, value: constructor }) &&
      hasLiteralPropertyName(hir, m)
    )
      earlyErrorOnNode<Node>(checker, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 18006, [], nodeToNode);
  }
}

/** `@decorator declare #x`: there is no field that the decorator could be given. */
function checkDecoratedPrivateDeclaration(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const member = hir.members[m];
  let modifier: Bytes;
  if ((member.flags & FLAGS_AMBIENT) !== 0) {
    modifier = letters("declare");
  } else if ((member.flags & FLAGS_ABSTRACT) !== 0) {
    modifier = letters("abstract");
  } else {
    return;
  }
  const from = member.modifiers.start;
  const end = (member.modifiers.start + member.modifiers.len) >>> 0;
  if (
    member.key.kind === PropKeyKind.Private &&
    (member.flags & FLAGS_ACCESSOR) === 0 &&
    anyFrom(from, end, i => {
      const it = modifierIdFrom(i);
      return hir.modifiers[it].kind.kind === ModifierKindTag.Decorator;
    }) &&
    !hir.isAmbient(hir.parent(hir.node<MemberId>(m, memberIdToNode)))
  ) {
    earlyErrorAt(self, spanOfToken(self, file, member.namePos), 18019, [{ kind: ArgKind.Bytes, value: modifier }]);
  }
}
