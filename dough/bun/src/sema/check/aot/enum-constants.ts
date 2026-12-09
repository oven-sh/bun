"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { both } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { floatOf } from "dough";
import { KNOWN_Infinity, KNOWN_NaN, type SemaAtom } from "../../atom.ts";
import {
  type Decl,
  DeclKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CONST_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_VALUE,
  symbolIdIsSome,
} from "../../bind/index.ts";
import { BindingTag } from "../../bind/runtime.ts";
import { EnumConstant, type ThrownGaveUp } from "./answers.ts";
import { isCompiledFile } from "./compiled-file.ts";
import type { Queries } from "./inferred-from-use.ts";
import { files, queriesHir } from "./queries.ts";
import { getEnumMemberValue, resolveEntityNameExpression } from "../decl.ts";
import { isAmbientEnum } from "../errors-enums-names.ts";
import type { Checker } from "../flow.ts";
import { checkerBound, checkerHir } from "../index.ts";
import { isExactPower } from "../../fold/evaluate.ts";
import { BinOp, type EnumMemberId, type ExprId, fileInIsInKnownEvaluation, startOf } from "../../hir.ts";
import {
  EXPR_FLAGS_OPTIONAL_CHAIN_LINK,
  type MemberKey,
  MemberKeyKind,
  fileInExprFlags,
  fileInIsNameResolvedByTranspiler,
  fileInIsWrittenInBrackets,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  getValueOfMemberKey,
} from "../../hir/expr-flags.ts";
import { type FileInInArena, Kind, type Node, declToNode, enumMemberIdToNode, exprIdToNode, nodeIsSome } from "../../node.ts";
import { type FileId, type Files, Sym } from "../../program.ts";
import { filesIsCompiled } from "../../program/code-graph.ts";
import { type EnumValue, EnumValueKind } from "../../types.ts";
import { listDeref } from "../../util.ts";

export const READS_OTHER_FILE_OR_VARIABLE: u8 = 1 << 0;
const RESTS_ON_INEXACT_POWER: u8 = 1 << 1;
export const ALL_RUN_TIME_INPUTS: u8 = READS_OTHER_FILE_OR_VARIABLE | RESTS_ON_INEXACT_POWER;

export function runTimeInputsOfOperator(op: BinOp | null, left: EnumValue | null, right: EnumValue | null): u8 {
  if (op !== BinOp.Pow) return 0;
  if (left !== null && left.kind === EnumValueKind.Number && right !== null && right.kind === EnumValueKind.Number) {
    const base = left.value;
    const exponent = right.value;
    if (isExactPower(floatOf(base), floatOf(exponent))) return 0;
  }
  return RESTS_ON_INEXACT_POWER;
}

const enum EnumReach {
  OwnFile,
  ConstEnums,
}

class PathMember implements Value {
  constructor(
    readonly holder: Sym,
    readonly member: Sym,
    readonly isPathDeclaredHere: boolean,
  ) {}

  withHolder(value: Sym): PathMember {
    "use inline";
    return new PathMember(value, this.member, this.isPathDeclaredHere);
  }

  withIsPathDeclaredHere(value: boolean): PathMember {
    "use inline";
    return new PathMember(this.holder, this.member, value);
  }

  withMember(value: Sym): PathMember {
    "use inline";
    return new PathMember(this.holder, value, this.isPathDeclaredHere);
  }
}

export function isDeclaredAround(hir: Pinned<FileInInArena>, declarations: Lasting<Decl[]>, name: ExprId): boolean {
  const holders = pinned(new Vec<u32>(64));
  let around: Node = hir.nearestHolder(hir.node<ExprId>(name, exprIdToNode));
  while (nodeIsSome(around)) {
    holders.push(around);
    around = hir.nearestHolder(around);
  }
  return declarations.some(x => {
    const parent = hir.parent(hir.node(x, declToNode));
    return holders.all().includes(parent);
  });
}

export function findLinkFollowedByTranspiler(
  hir: Pinned<FileInInArena>,
  link: ExprId,
  bytesOf2: (a: SemaAtom) => Bytes,
): [ExprId, SemaAtom] | null {
  "use inline";
  const memberKey2 = fileInMemberKey(hir, link);
  if (memberKey2 === null) return null;
  return findLinkUnderKeyFollowedByTranspiler(hir, link, memberKey2, bytesOf2);
}

function findLinkUnderKeyFollowedByTranspiler(
  hir: Pinned<FileInInArena>,
  link: ExprId,
  memberKey: [ExprId, MemberKey],
  bytesOf2: (a: SemaAtom) => Bytes,
): [ExprId, SemaAtom] | null {
  if (memberKey[1].kind !== MemberKeyKind.Name) return null;
  const object = memberKey[0];
  const name = getValueOfMemberKey(memberKey[1]);
  const isOptional = (fileInExprFlags(hir, link) & EXPR_FLAGS_OPTIONAL_CHAIN_LINK) !== 0;
  const isFollowed =
    !isOptional &&
    !fileInIsInKnownEvaluation(hir, hir.exprs[link].pos) &&
    (!fileInIsWrittenInBrackets(hir, link) || fileInIsNameResolvedByTranspiler(hir, link, bytesOf2(name)));
  return isFollowed ? [object, name] : null;
}

export function isMemberVisitedBefore(hir: Pinned<FileInInArena>, member: EnumMemberId, access: ExprId): boolean {
  const towardMember = hir.node<EnumMemberId>(member, enumMemberIdToNode);
  const towardAccess = hir.node<ExprId>(access, exprIdToNode);
  let towardMember2: Node = towardMember;
  let towardAccess2: Node = towardAccess;
  let node: Node = towardMember2;
  let count: usize = 0;
  while (nodeIsSome(node)) {
    node = hir.nearestHolder(node);
    count++;
  }
  let node2: Node = towardAccess2;
  let aboveAccess: usize = 0;
  while (nodeIsSome(node2)) {
    node2 = hir.nearestHolder(node2);
    aboveAccess++;
  }
  for (let i = aboveAccess; i < count; i++) towardMember2 = hir.nearestHolder(towardMember2);
  for (let i = count; i < aboveAccess; i++) towardAccess2 = hir.nearestHolder(towardAccess2);
  while (hir.nearestHolder(towardMember2) !== hir.nearestHolder(towardAccess2)) {
    towardMember2 = hir.nearestHolder(towardMember2);
    towardAccess2 = hir.nearestHolder(towardAccess2);
  }
  const withKind = hir.withKind(towardMember2) === Kind.EnumDeclaration;
  const withKind2 = hir.withKind(towardAccess2) === Kind.EnumDeclaration;
  if (withKind && !withKind2) return true;
  if (!withKind && withKind2) return false;
  const list = hir.enumMembers;
  return (list !== null ? list.all() : [])[member].pos < startOf(hir, access);
}

function followMemberPath(files: Files, file: FileId, path: ExprId, resolveFirstName: (a: ExprId) => Sym | null): PathMember | null {
  const hir = files.hir(file);
  const names = pinned(new Vec<u32>(64));
  let first: ExprId = path;
  for (;;) {
    const key = fileInMemberKey(hir, first);
    if (key === null) break;
    const bytesOf2 = (name: SemaAtom): Bytes => files.atoms.bytes(name);
    const link = findLinkUnderKeyFollowedByTranspiler(hir, first, key, bytesOf2);
    if (link === null) return null;
    const [object, name] = link;
    names.push(name);
    first = fileInSkipTypeAssertions(hir, object);
  }
  if (names.length === 0) return null;
  const root = resolveFirstName(first);
  if (root === null) return null;
  return followNamesBelow(files, file, first, root, names.all());
}

function followNamesBelow(files: Files, file: FileId, first: ExprId, root: Sym, names: Lasting<SemaAtom[]>): PathMember | null {
  const hir = files.hir(file);
  const bound = files.bound(file);
  let end: PathMember = new PathMember(root, root, true);
  for (let i = names.length - 1; i >= 0; i--) {
    const name = names[i];
    end = end.withHolder(end.member);
    if ((files.flags(end.holder) & SYM_FLAGS_NAMESPACE) === 0) return null;
    const link = findMemberListedUnderName(files, end.holder, name);
    if (link === null) return null;
    const more = (files.flags(link) & SYM_FLAGS_ALIAS) === 0;
    end = end.withIsPathDeclaredHere(both(end.isPathDeclaredHere, more));
    const aliasAs = files.resolveAliasAs(link, SYM_FLAGS_VALUE);
    if (aliasAs === null) return null;
    const next = files.canonical(aliasAs);
    end = end.withMember(next);
  }
  const binding = bound.binding(first);
  const x =
    binding.kind === BindingTag.Symbol &&
    holdsFor(
      bound.symbol(binding.value),
      symbol2 => (symbol2.flags & SYM_FLAGS_ALIAS) === 0 && isDeclaredAround(hir, symbol2.decls, first),
    );
  end = end.withIsPathDeclaredHere(both(end.isPathDeclaredHere, x));
  return end;
}

function findMemberListedUnderName(files: Files, holder: Sym, name: SemaAtom): Sym | null {
  const exported = files.namespaceMember(holder, name);
  if (exported !== null) return exported;
  const declarations = files.declsOf(holder);
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: Sym | null = null;
  for (const item of all) {
    const f = ([file, declaration]: [FileId, Decl]): Sym | null => {
      const isContainer = declaration.kind === DeclKind.Enum || declaration.kind === DeclKind.Module;
      if (!isContainer || !filesIsCompiled(files, file)) return null;
      const bound = files.bound(file);
      const binding = bound.declaredSymbol(declaration);
      const at = bound.symbolScope(binding);
      if (at >= bound.scopes.length) return null;
      const locals = bound.scopes[at].locals;
      const id = bound.lookup(locals, bound.symbol(binding).name);
      if (id === null) return null;
      const member = files.namespaceMember(new Sym(file, id), name);
      if (member === null) return null;
      const isEnumMember = (files.flags(member) & SYM_FLAGS_ENUM_MEMBER) !== 0;
      return isEnumMember ? member : null;
    };
    const sym = f(item);
    if (sym !== null) {
      found = sym;
      break;
    }
  }
  return found;
}

function findEnumMemberAtEnd(files: Files, file: FileId, end: PathMember, reach: EnumReach): [FileId, EnumMemberId] | null {
  const { holder, member, isPathDeclaredHere: isDeclaredHere } = end;
  const flags = files.flags(holder);
  const isConstEnumElsewhere = reach === EnumReach.ConstEnums && (flags & SYM_FLAGS_CONST_ENUM) !== 0;
  if (!isDeclaredHere && !isConstEnumElsewhere) return null;
  if ((files.flags(member) & SYM_FLAGS_ENUM_MEMBER) === 0 || !hasCompiledValue(files, file, member, isDeclaredHere)) return null;
  const all = listDeref<[FileId, Decl]>(files.declsOf(member));
  let found: [u32, u32] | null = null;
  for (const item of all) {
    const f = ([file, decl]: [FileId, Decl]): [FileId, EnumMemberId] | null => {
      if (decl.kind !== DeclKind.EnumMember) return null;
      const member = decl.value;
      const lastMadeEnumMember = files.bound(file).lastMadeEnumMember(member);
      if (lastMadeEnumMember === null) return null;
      return [file, lastMadeEnumMember];
    };
    const fileId = f(item);
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  return found;
}

function hasCompiledValue(files: Files, user: FileId, symbol: Sym, isDeclaredHere: boolean): boolean {
  let compiled = filesIsCompiled(files, user);
  if (compiled) {
    compiled = listDeref<[FileId, Decl]>(files.declsOf(symbol)).every(([file, decl]) => {
      const isInReach = isDeclaredHere ? file === user : filesIsCompiled(files, file);
      const bound = files.bound(file);
      return isInReach && bound.hasRuntimeValue(bound.declaredSymbol(decl));
    });
  }
  return compiled;
}

export function findMemberFollowedByTranspiler(files: Files, file: FileId, access: ExprId): EnumMemberId | null {
  "use inline";
  const list = files.hir(file).enums;
  if ((list !== null ? list.all() : []).length === 0) return null;
  return findMemberOfOwnEnumFollowedByTranspiler(files, file, access);
}

function findMemberOfOwnEnumFollowedByTranspiler(files: Files, file: FileId, access: ExprId): EnumMemberId | null {
  "use noinline";
  const end = followMemberPath(files, file, access, first => {
    const bound = files.bound(file);
    const symbol = bound.symbolOfExpr(first);
    if (!symbolIdIsSome(symbol)) return null;
    const boundBinding = bound.binding(first);
    if (boundBinding.kind !== BindingTag.Symbol) return null;
    const binding = boundBinding.value;
    if ((bound.symbol(binding).flags & SYM_FLAGS_ALIAS) !== 0) return null;
    const named = files.resolveAliasAs(files.sym(file, symbol), SYM_FLAGS_VALUE);
    if (named === null) return null;
    return files.canonical(named);
  });
  if (end === null) return null;
  const enumMemberAtEnd = findEnumMemberAtEnd(files, file, end, EnumReach.OwnFile);
  if (enumMemberAtEnd === null) return null;
  const member = enumMemberAtEnd[1];
  return isMemberVisitedBefore(files.hir(file), member, access) ? member : null;
}

export function computeEnumConstant(self: Pinned<Queries>, file: FileId, member: EnumMemberId): EnumConstant | null {
  const evaluated = getEnumMemberValue(self.c, file, member);
  const inputs = evaluated.runTimeInputs;
  const enumValue = evaluated.value;
  if (enumValue === null) return null;
  return new EnumConstant(enumValue, (inputs & READS_OTHER_FILE_OR_VARIABLE) !== 0, (inputs & RESTS_ON_INEXACT_POWER) !== 0);
}

export function restsOnInexactPower(self: Pinned<Queries>, member: Sym): boolean {
  const declarations = files(self).declsOf(member);
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: boolean = false;
  for (const [file, declaration] of all) {
    const x =
      declaration.kind !== DeclKind.EnumMember ||
      holdsFor(
        getEnumMemberValue(self.c, file, declaration.value),
        evaluated => evaluated.value === null || (evaluated.runTimeInputs & RESTS_ON_INEXACT_POWER) !== 0,
      );
    if (x) {
      found = true;
      break;
    }
  }
  return found;
}

export function computeConstantEnumAccess(self: Pinned<Queries>, access: ExprId): EnumValue | null | ThrownGaveUp {
  const accessedEnumMember = findAccessedEnumMember(self, access, EnumReach.ConstEnums);
  if (accessedEnumMember === null) return null;
  const [file, member] = accessedEnumMember;
  if (file === self.file && !isMemberVisitedBefore(queriesHir(self), member, access)) return null;
  const constant = computeEnumConstant(self, file, member);
  return constant !== null ? constant.valueKnownToBuild() : null;
}

function findAccessedEnumMember(self: Pinned<Queries>, access: ExprId, reach: EnumReach): [FileId, EnumMemberId] | null {
  const end = resolveMemberPath(self.c, self.file, access);
  if (end === null) return null;
  return findEnumMemberAtEnd(files(self), self.file, end, reach);
}

export function isLeftToRunTime(self: Checker, file: FileId, entity: ExprId): boolean {
  "use inline";
  return isCompiledFile(self, file) && !namesOneDeclaration(self, file, entity);
}

function namesOneDeclaration(self: Checker, file: FileId, entity: ExprId): boolean {
  const named = resolveConstantEntity(self, file, entity);
  return named !== null && (isGlobalNumber(self, named) || listDeref<[FileId, Decl]>(self.files.declsOf(named)).length === 1);
}

function resolveConstantEntity(self: Checker, file: FileId, entity: ExprId): Sym | null {
  if (fileInMemberKey(checkerHir(self, file), entity) === null) return resolveEntityNameExpression(self, file, entity, SYM_FLAGS_VALUE);
  const named = resolveMemberPath(self, file, entity);
  if (named === null) return null;
  const hir = checkerHir(self, file);
  const owners = checkerBound(self, file).enumMemberOwner;
  const declarations = self.files.declsOf(named.member);
  if (named.member.file !== file) return named.member;
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: boolean = true;
  for (const item of all) {
    const x = item[1];
    if (x.kind === DeclKind.EnumMember) {
      const member = x.value;
      if (!(item[0] === file && !isAmbientEnum(hir, (owners !== null ? owners.all() : [])[member]))) {
        found = false;
        break;
      }
    }
  }
  if (!found) return named.member;
  let isKnownToTranspiler = named.isPathDeclaredHere;
  if (isKnownToTranspiler) {
    const found = listDeref<[FileId, Decl]>(declarations).every(item => {
      const x = item[1];
      return x.kind !== DeclKind.EnumMember || item[0] !== file || isMemberVisitedBefore(hir, x.value, entity);
    });
    isKnownToTranspiler = found;
  }
  return isKnownToTranspiler ? named.member : null;
}

function resolveMemberPath(self: Checker, file: FileId, path: ExprId): PathMember | null {
  "use inline";
  return followMemberPath(self.files, file, path, first => resolveEntityNameExpression(self, file, first, SYM_FLAGS_VALUE));
}

function isGlobalNumber(self: Checker, symbol: Sym): boolean {
  const files = self.files;
  const all: Lasting<u32[]> = [KNOWN_NaN, KNOWN_Infinity];
  return all.some(x => {
    return files.global(x, SYM_FLAGS_VALUE)?.equals(symbol) === true;
  });
}
