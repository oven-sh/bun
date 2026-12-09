"use on demand";
"use among threads";
import { cut, startsWithText } from "../../../../../rust/bytes.ts";
import { anyFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch } from "dough";
import { isReservedWord } from "../../../../ahead.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";
import { HashSet } from "../../../../model/std/collections/hash/set.ts";
import { KNOWN_this, OfU32, type SemaAtom, constructor, let_ } from "../../../atom.ts";
import { FnOwnerKind, MemberOwnerKind, ParentKind } from "../../../bind/index.ts";
import { DiagnosticClass } from "../diagnostic-class.ts";
import { earlyGrammarErrorAt, earlyGrammarErrorOnNode } from "./sink.ts";
import { reportJsdocType } from "../../check-source-file.ts";
import { checkGrammarModifiers } from "../../errors-grammar-modifiers.ts";
import { checkPrivateNameInSignature, hasParseDiagnostics } from "../../errors-type-nodes.ts";
import type { Checker } from "../../flow.ts";
import { spanOfInitializer } from "../../grammarchecks.ts";
import { checkerBound, checkerHir, exprsByKind } from "../../index.ts";
import { spanOfToken } from "../../related.ts";
import { type Arg, ArgKind, error } from "../../sink.ts";
import { endOfNameAt, lineEnd, skipTrivia } from "../../spans.ts";
import {
  type Enum,
  type ExprId,
  ExprTag,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  FnKind,
  ImportEqualsTargetKind,
  JSDOC_TYPE,
  JSDocTypeKind,
  MemberKind,
  ModifierKindTag,
  ModuleNameKind,
  type ParamId,
  PatKindTag,
  type StmtId,
  StmtKindTag,
  type TupleElem,
  TypeNodeKindTag,
  enumMemberIdFrom,
  exportSpecIdFrom,
  exprIdIsSome,
  fileInParamModifiers,
  hasBodyNode,
  modifierIdFrom,
  paramIdFrom,
  paramIdSome,
  typeNodeIdIsNone,
} from "../../../hir.ts";
import { Kind, exprIdToNode, paramIdToNode, stmtIdToNode } from "../../../node.ts";
import type { FileId } from "../../../program.ts";
import { isListed } from "../../../util.ts";

export function checkTypescriptSyntaxEarlyErrors(self: Checker, file: FileId): void {
  if (checkerHir(self, file).isJs) return;
  checkParameterEarlyErrors(self, file);
  checkSignatureEarlyErrors(self, file);
  checkTypeMemberEarlyErrors(self, file);
  checkJsdocTypeEarlyErrors(self, file);
  checkEnumMemberEarlyErrors(self, file);
  checkThisContainerEarlyErrors(self, file);
}

export function checkLocalExportNames(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  for (const export_ of hir.exports) {
    const from = export_.items.start;
    const end = (export_.items.start + export_.items.len) >>> 0;
    for (let i = from; i < end; i++) {
      const item = exportSpecIdFrom(i);
      const spec = hir.exportSpecs[item];
      const end2 = endOfNameAt(self, file, spec.localPos);
      const all = cowDeref_U8s(hir.text);
      const name = spec.localPos <= end2 && end2 <= all.length ? cut(all, spec.localPos, end2) : null;
      const isReference = name !== null && !startsWithText(name, '"') && !startsWithText(name, "'") && !isReservedWord(name);
      if (!isReference && !export_.hasModuleSpecifier) earlyGrammarErrorAt(self, [file, spec.localPos, end2], 1003, []);
      const all2: Lasting<u32[]> = [spec.localPos, spec.pos];
      for (const position of all2) {
        const all = cowDeref_U8s(hir.text);
        if (position < all.length && all[position] === ch("#")) earlyGrammarErrorAt(self, [file, position, 0], 1003, []);
      }
    }
  }
}

function checkParameterEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  for (const function_ of hir.fns) {
    if (!hasBodyNode(function_)) continue;
    const thisParameter = paramIdSome(function_.thisParam);
    if (function_.kind === FnKind.Setter && function_.params.isEmpty() && thisParameter !== null)
      earlyGrammarErrorOnNode<ParamId>(self, file, thisParameter, 1049, [], paramIdToNode);
    const kind = (function_.flags & FLAGS_STATIC) !== 0 && function_.kind === FnKind.Constructor ? FnKind.Method : function_.kind;
    const all: Lasting<u32[]> = thisParameter !== null ? [thisParameter] : [];
    const from = function_.params.start;
    const end = (function_.params.start + function_.params.len) >>> 0;
    for (const p of all) checkParameterSyntax(self, file, kind, p);
    for (let i = from; i < end; i++) {
      const p = paramIdFrom(i);
      checkParameterSyntax(self, file, kind, p);
    }
    const fromStart = function_.params.start;
    const end2 = (function_.params.start + function_.params.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const p = paramIdFrom(i);
      const kind2 = hir.pats[hir.params[p].pat].kind;
      if (kind2.kind === PatKindTag.Ident && kind2.value === KNOWN_this && kind !== FnKind.Arrow) {
        earlyGrammarErrorOnNode<ParamId>(self, file, p, 2680, [{ kind: ArgKind.Atom, value: KNOWN_this }], paramIdToNode);
      }
    }
  }
}

function checkParameterSyntax(self: Checker, file: FileId, function_: FnKind, p: ParamId): void {
  const hir = checkerHir(self, file);
  const parameter = hir.params[p];
  const name = hir.pats[parameter.pat].kind;
  if (function_ === FnKind.Arrow && name.kind === PatKindTag.Ident && name.value === KNOWN_this) {
    earlyGrammarErrorOnNode<ParamId>(self, file, p, 2730, [], paramIdToNode);
    return;
  }
  if (fileInParamModifiers(hir, p).isEmpty()) return;
  if (checkGrammarModifiers<ParamId>(self, file, p, paramIdToNode) || (parameter.flags & FLAGS_PARAMETER_PROPERTY) === 0) return;
  let code: u32;
  if (function_ !== FnKind.Constructor) {
    code = 2369;
  } else if ((parameter.flags & FLAGS_REST) !== 0) {
    code = 1317;
  } else {
    switch (name.kind) {
      case PatKindTag.Object:
      case PatKindTag.Array:
        code = 1187;
        break;
      case PatKindTag.Ident:
        if (name.value === constructor) {
          code = 2398;
          break;
        }
        return;
      case PatKindTag.Missing:
        return;
    }
  }
  earlyGrammarErrorOnNode<ParamId>(self, file, p, code, [], paramIdToNode);
}

function checkSignatureEarlyErrors(checker: Checker, file: FileId): void {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const all = hir.fns;
  for (let index = 0; index < all.length; index++) {
    const function_ = all[index];
    if (hasBodyNode(function_) || function_.kind === FnKind.IndexSignature) continue;
    const owner = bound.fns[index].owner;
    const isInClass = owner.kind === FnOwnerKind.Member && bound.memberOwner[owner.value].kind === MemberOwnerKind.Class;
    const isInType = (owner.kind === FnOwnerKind.Type || owner.kind === FnOwnerKind.Member) && !isInClass;
    const last = Math.max(function_.params.len - 1, 0);
    const from = function_.params.start;
    const end = (function_.params.start + function_.params.len) >>> 0;
    const count = end - from;
    for (let place = 0; place < count; place++) {
      const p = paramIdFrom(from + place);
      const parameter = hir.params[p];
      const isRest = (parameter.flags & FLAGS_REST) !== 0;
      const self = fileInParamModifiers(hir, p);
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      const hasKeyword = anyFrom(fromStart, end, i => {
        return hir.modifiers[modifierIdFrom(i)].kind.kind === ModifierKindTag.Keyword;
      });
      let code: u32;
      if (hasKeyword && (isInType || (function_.kind as FnKind) !== FnKind.Constructor)) {
        code = 2369;
      } else if (
        !isInClass &&
        anyFrom(fromStart, end, i => {
          return hir.modifiers[modifierIdFrom(i)].kind.kind === ModifierKindTag.Decorator;
        })
      ) {
        code = 1206;
      } else if (exprIdIsSome(parameter.default_) && isRest) {
        code = 1048;
      } else if (exprIdIsSome(parameter.default_) && isInType) {
        if ((parameter.flags & FLAGS_OPTIONAL) !== 0) code = 1015;
        else code = 2371;
      } else if (isRest && place !== last && !isInType) {
        code = 1014;
      } else {
        continue;
      }
      if (!hasParseDiagnostics(hir))
        error<ParamId>(checker, file, p, code, [], paramIdToNode).class_ = DiagnosticClass.EarlyError as DiagnosticClass;
    }
  }
}

function checkJsdocTypeEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  if ((hir.rareSyntax & JSDOC_TYPE) === 0) return;
  const all = hir.types;
  for (let index = 0; index < all.length; index++) {
    const node = all[index];
    const nodeKind = node.kind;
    if (nodeKind.kind !== TypeNodeKindTag.JSDoc) continue;
    const { what: kind, isPostfix } = nodeKind;
    const ty = index >>> 0;
    let isReadOver = isPostfix;
    if (isReadOver) {
      isReadOver = kind !== JSDocTypeKind.Nullable;
      if (!isReadOver) {
        const list = hir.tupleElems;
        const tupleElems: Lasting<TupleElem[]> = list !== null ? list.all() : [];
        isReadOver = tupleElems.some(x => x.written === ty);
      }
    }
    if (!isReadOver) reportJsdocType(self, file, ty, DiagnosticClass.EarlyError);
  }
}

function checkTypeMemberEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.members;
  for (let index = 0; index < all.length; index++) {
    const member = all[index];
    const item = bound.memberOwner[index];
    let initializer: u32;
    switch (item.kind) {
      case MemberOwnerKind.Interface:
        initializer = 1246;
        break;
      case MemberOwnerKind.TypeLiteral:
        initializer = 1247;
        break;
      case MemberOwnerKind.Class:
        if (member.kind === MemberKind.IndexSignature && typeNodeIdIsNone(member.ty)) {
          earlyGrammarErrorAt(self, [file, member.start, member.loc.end], 1021, []);
        }
        continue;
      case MemberOwnerKind.None:
        continue;
    }
    checkPrivateNameInSignature(self, file, index >>> 0);
    if (exprIdIsSome(member.init)) earlyGrammarErrorAt(self, spanOfInitializer(self, file, member.init, null), initializer, []);
  }
}

function checkEnumMemberEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.enums;
  const all: Lasting<Enum[]> = list !== null ? list.all() : [];
  for (const declaration of all) {
    if (hir.isAmbient(hir.node<StmtId>(declaration.stmt, stmtIdToNode))) continue;
    const names = pinned(new Vec<u32>(64));
    const listed = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    const from = declaration.members.start;
    const end = (declaration.members.start + declaration.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = enumMemberIdFrom(i);
      const list = hir.enumMembers;
      const member = (list !== null ? list.all() : [])[id];
      const all = cowDeref_U8s(hir.text);
      const at = member.pos;
      const first = at < all.length ? all[at] : null;
      let code: u32;
      if (first !== null && first === ch("[")) {
        code = 1164;
      } else if (first !== null && first === ch("#")) {
        code = 18024;
      } else if (first !== null && ((first >= ch("0") && first <= ch("9")) || first === ch("."))) {
        code = 2452;
      } else if (isListed(names.all(), listed, member.name)) {
        code = 2300;
      } else {
        names.push(member.name);
        continue;
      }
      const memberAt = member.pos;
      const fileAt = endOfNameAt(self, file, member.pos);
      const name: Arg = { kind: ArgKind.Atom, value: member.name };
      earlyGrammarErrorAt(self, [file, memberAt, fileAt], code, code === 2300 ? [name] : []);
    }
  }
}

function checkThisContainerEarlyErrors(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const list = hir.enums;
  if ((list !== null ? list.all() : []).length === 0 && (hir.modules !== null ? hir.modules.all() : []).length === 0) return;
  const index = exprsByKind(self, file);
  for (const this_ of index.of(ExprTag.This)) {
    const node = hir.node<ExprId>(this_, exprIdToNode);
    const withKind = hir.withKind(hir.getThisContainer(node, false, false));
    let code: u32;
    if (withKind === Kind.ModuleDeclaration) code = 2331;
    else if (withKind === Kind.EnumDeclaration) code = 2332;
    else continue;
    if (!hir.isAmbient(node)) earlyGrammarErrorOnNode<ExprId>(self, file, this_, code, [], exprIdToNode);
  }
}

export function checkTypescriptStatementPosition(self: Checker, file: FileId, s: StmtId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parent = bound.parentOfStmt(s);
  const isModuleElement = parent.kind === ParentKind.File || parent.kind === ParentKind.Module;
  const isAmbient = hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode));
  const kind = hir.stmts[s].kind;
  let code: u32;
  switch (kind.kind) {
    case StmtKindTag.Module: {
      const m = kind.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      switch (moduleName.kind) {
        case ModuleNameKind.Global: {
          if (isAmbient) return;
          const list = hir.modules;
          if (hasLineBreakAfterName(self, file, (list !== null ? list.all() : [])[m].namePos)) return;
          break;
        }
      }
      if (!isModuleElement) {
        code = 1235;
      } else {
        if (isAmbient) return;
        switch (moduleName.kind) {
          case ModuleNameKind.Ident:
            return;
          case ModuleNameKind.String:
            code = 1035;
            break;
          case ModuleNameKind.Global:
            code = 2670;
            break;
        }
      }
      break;
    }
    case StmtKindTag.ImportEquals: {
      if (!isModuleElement) {
        code = 1232;
        break;
      }
      const import_ = kind.value;
      const list = hir.importEquals;
      let holds: boolean = (list !== null ? list.all() : [])[import_].name === let_;
      if (holds) {
        const list = hir.importEquals;
        const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
        holds = importEqualsTarget.kind === ImportEqualsTargetKind.Require;
      }
      if (
        holds &&
        ((hir.importEquals !== null ? hir.importEquals.all() : [])[import_].flags & FLAGS_TYPE_ONLY) >>> 0 !== FLAGS_TYPE_ONLY &&
        !isAmbient
      ) {
        const list = hir.importEquals;
        const name = spanOfToken(self, file, (list !== null ? list.all() : [])[import_].namePos);
        earlyGrammarErrorAt(self, name, 2480, []);
        return;
      }
      return;
    }
    case StmtKindTag.ExportAssign:
      if (!isModuleElement) {
        code = 1231;
        break;
      }
      return;
    case StmtKindTag.ExportAsNamespace:
      if (!isModuleElement) {
        code = 1316;
        break;
      }
      return;
    default:
      return;
  }
  earlyGrammarErrorAt(self, [file, hir.stmts[s].start, 0], code, []);
}

function hasLineBreakAfterName(self: Checker, file: FileId, name: u32): boolean {
  const text = checkerHir(self, file).text;
  const end = endOfNameAt(self, file, name);
  return lineEnd(cowDeref_U8s(text), end) < skipTrivia(cowDeref_U8s(text), end);
}

export function checkModuleSyntaxInNamespace(self: Checker, file: FileId, s: StmtId, code: u32): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfStmt = bound.parentOfStmt(s);
  if (parentOfStmt.kind !== ParentKind.Module) return;
  const m = parentOfStmt.value;
  const kind = hir.stmts[s].kind;
  let isTypeOnly: boolean;
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      isTypeOnly = hir.imports[import_].typeOnly;
      break;
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      isTypeOnly = hir.exports[export_].typeOnly;
      break;
    }
    case StmtKindTag.ExportStar:
      isTypeOnly = kind.typeOnly;
      break;
    default:
      isTypeOnly = false;
  }
  const list = hir.modules;
  const moduleName = (list !== null ? list.all() : [])[m].name;
  if (moduleName.kind === ModuleNameKind.Ident && !isTypeOnly && !hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode))) {
    earlyGrammarErrorAt(self, [file, hir.stmts[s].start, 0], code, []);
  }
}
