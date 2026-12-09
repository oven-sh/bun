"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { parseDecimal } from "../../../bun-core/fmt.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { sortSliceByCachedKey } from "../../../collections/index-sort.ts";
import { boolAndU32CmpOrd2, u32TryFromTryFrom, u32TryFromWide } from "../../../common/answers.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeFromExprExpr, nodeFromTyTypeNode } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Minimatch } from "../../glob.ts";
import { global } from "../../linter/globals/index.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { fileName, globMatch } from "../../oxlint/text.ts";
import { globMatches, globMatchingBase } from "../import-minimatch.ts";
import { INHERITED } from "./import-no-extraneous-dependencies.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  Reference,
  Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationNameSpan,
  newDeclaration,
  nodeScope,
  referenceList,
  scopeTree,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { getStaticStringValue, isLiteral, isMemberExpression } from "../../utils/ast-utils.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid namespace (a.k.a. "wildcard" `*`) imports. */
export class NoNamespace implements Value {
  constructor(
    /** Each pattern as written, which is what oxlint matches, and as minimatch compiles it. */
    readonly ignore: Pinned<Vec<[Bytes, Minimatch]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-namespace", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(options: Lasting<Json[]>): NoNamespace {
    const ignore = pinned(objectStrings(optionsObject(options, 0), "ignore"));
    const all = ignore.all();
    return new NoNamespace(mappedList<string, [Bytes, Minimatch]>(all, item => [bytesNear(item), globMatchingBase(bytesNear(item))]));
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoNamespace>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const local = import_.namespace();
    const node = import_.namespaceSpan();
    if (!(local !== null && node !== null)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint only checks the top level.
    if (isOxlint && stmt.parent().kind !== NodeKind.File) return;
    if (this.ignores(import_.spec().bytes(), isOxlint)) return;
    // oxlint reports the name, and has no fix.
    if (isOxlint) {
      cx.report(local, OXLINT).drop();
      return;
    }
    cx.report(node, NO_NAMESPACE)
      .fix(fixer => fix(fixer, stmt, local, node))
      .drop();
  }

  ignores(source: Bytes, isOxlint: boolean): boolean {
    if (!isOxlint) {
      // Upstream tests the value that `find` returns, and an empty pattern is falsy.
      // oxlint has its own pattern syntax.
      const result = this.ignore.all().find(item => globMatches(item[1], source)) ?? null;
      return result !== null && result[0].length !== 0;
    }
    return this.ignore.all().some(([pattern]) => {
      const target = containsChar(pattern, ch("/")) ? source : fileName(source);
      return globMatch(pattern, target);
    });
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NAMESPACE: Message = Message.new("", "Unexpected namespace import.");

const OXLINT: Message = Message.new("", 'Usage of namespaced aka wildcard "*" imports prohibited');

/** A `MemberExpression` that's the parent of a reference to the namespace. */
class Member implements Value {
  constructor(
    /** The node whose scope the member is in. */
    readonly node: Node,
    readonly span: Span,
    /** upstream's `getMemberPropertyName` */
    readonly property: Cow<Bytes, Pinned<Buf>>,
  ) {}

  /** Returns `null` for the uses that upstream's `usesNamespaceAsObject` looks for. */
  static fromReference(reference: Reference): Member | null {
    const identifier = reference.expr();
    if (identifier !== null) {
      const identifierParent = identifier.parent();
      if (identifierParent.kind !== NodeKind.Expr) return null;
      const parent = identifierParent.value;
      const kind = parent.kind();
      if (!isMemberExpression(parent)) return null;
      let property: Cow<Bytes, Pinned<Buf>>;
      if (kind.kind === ExprKindTag.Dot && !parent.isPrivateMember()) {
        property = { kind: CowKind.Borrowed, value: kind.name.bytes() };
      } else if (kind.kind === ExprKindTag.Index) {
        const index = kind.index;
        const name = index.asIdent();
        if (name !== null) {
          property = { kind: CowKind.Borrowed, value: name.bytes() };
        } else if (name === null && isLiteral(index)) {
          const staticStringValue = getStaticStringValue(index);
          if (staticStringValue === null) return null;
          property = staticStringValue;
        } else {
          return null;
        }
      } else {
        return null;
      }
      return new Member(nodeFromExprExpr(parent), parent.span(), property);
    }
    // In ESLint's AST, what an interface extends or a class implements is an expression.
    const node = reference.node();
    if (node.kind !== NodeKind.Type) return null;
    const ty = node.value;
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return null;
    const name = kind.name;
    const nameObject = name.get(0);
    if (nameObject === null) return null;
    const property = name.get(1);
    if (property === null) return null;
    return estreeTypeName(nodeFromTyTypeNode(ty)) !== "TSTypeReference"
      ? new Member(nodeFromTyTypeNode(ty), nameObject.span().to(property.span()), { kind: CowKind.Borrowed, value: property.bytes() })
      : null;
  }
}

/** True if ESLint's `scope.variables` has a variable called `name`. */
function hasVariable(file: File, scope: Scope, name: Bytes): boolean {
  if (scope.getBytes(name) !== null) return true;
  const kind = scope.kind();
  const node = scope.node();
  if (kind === ScopeKind.Global) return global(file, name) !== null;
  if (kind === ScopeKind.Class && node.kind === NodeKind.Class) {
    const class_ = node.value;
    // A class declaration's name is declared again inside the class.
    const name2 = class_.getName();
    return name2 !== null && isSame(name2.bytes(), name);
  }
  return false;
}

/**
 * Returns the members used from every namespace that is imported before `declaration`. Those imports' fixes can be
 * applied in the same pass as this one, and each imports a member under its own name when it can.
 */
function membersOfNamespacesBefore(declaration: Stmt, scope: Scope): Vec<Cow<Bytes, Pinned<Buf>>> {
  const all = declaration.file.stmtsOf(StmtTag.Import);
  const vec = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
  for (const item of all) {
    const fromRaw = Stmt.fromRaw(declaration.file, item);
    if (!(fromRaw.spannedSpan().start < declaration.span().start)) continue;
    const f = (it: Stmt): SemanticSymbol | null => {
      const kind = it.kind();
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        const namespace = import_.namespace();
        if (namespace === null) return null;
        return scope.getName(namespace.name);
      }
      return null;
    };
    const fromRawF = f(fromRaw);
    if (fromRawF === null) continue;
    const ofVariable = referenceList(fromRawF.file).ofVariable(fromRawF.index);
    const list = referenceList(fromRawF.file).all.all();
    for (const item of ofVariable) {
      const fromReference = Member.fromReference(new Reference(fromRawF.file, list[item]));
      if (fromReference === null) continue;
      vec.push(fromReference.property);
    }
  }
  return vec.moved();
}

/** One name of upstream's `generateLocalNames`. `has`: `nameConflicts[name].has(..)` */
function generateLocalName(name: Bytes, has: (a: Bytes) => boolean, namespaceName: Bytes): Buf {
  if (!has(name)) return Buf.of(name);
  const prefixed = pinned(concat(namespaceName, letters("_"), name));
  const localName = pinned(prefixed.clone());
  let localName2 = localName;
  let i: u32 = 0;
  while (has(localName2.bytes())) {
    i = (i + 1) >>> 0;
    localName2 = concat(prefixed.bytes(), letters("_"), bytesNear(String(i)));
  }
  return localName2.moved();
}

/**
 * Turns each `namespace.x` into a named import. Returns `null` if the namespace is used in any other way or not at
 * all, or if upstream throws.
 */
function fix(fixer: File, declaration: Stmt, local: Ident, node: Span): Pinned<Vec<Pinned<Fix>>> | null {
  "use cold";
  const declaredIn = nodeScope({ kind: NodeKind.Stmt, value: declaration });
  const namespaceVariable = declaredIn.getName(local.name);
  if (namespaceVariable === null) return null;
  const file = namespaceVariable.file;
  const variable = namespaceVariable.variable();
  const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
  const namespaceVariableFile = namespaceVariable.file;
  const namespaceVariableVariable = namespaceVariable.variable();
  const decls: Lasting<Decl[]> =
    namespaceVariableVariable !== null ? semanticVariables(namespaceVariableFile).declarationsOf(namespaceVariableVariable) : [];
  let semanticDeclaration: Declaration | null = null;
  for (const decl of decls) {
    semanticDeclaration = newDeclaration(namespaceVariableFile, decl);
    break;
  }
  const span: Span | null = semanticDeclaration !== null ? declarationNameSpan(semanticDeclaration) : null;
  if (!(span !== null && span.equals(local.span()))) return null;
  const ofVariable = referenceList(namespaceVariable.file).ofVariable(namespaceVariable.index);
  const list = referenceList(namespaceVariable.file).all.all();
  const members = pinned(new Vec<Member>());
  const ofVariableFound = ofVariable.every(item => {
    const fromReference = Member.fromReference(new Reference(namespaceVariable.file, list[item]));
    if (fromReference !== null) members.push(fromReference);
    return fromReference !== null;
  });
  if (!ofVariableFound) return null;
  // `importNameConflicts`. Instead of the names, this stores the scopes that declare them: the member's scope and its
  // `scope.upper`.
  const importNameConflicts = pinned(HashMap.default2<Bytes, Pinned<Vec<[Scope, Scope]>>, typeof OfBytes4>(OfBytes4));
  const importNames = pinned(new Vec<Bytes>());
  for (const member of members.all()) {
    const importName = cowDeref_U8s(member.property);
    // Upstream keys an object by these names, and throws on inherited ones.
    if (INHERITED.some(other => isSame(other, importName))) return null;
    const scope = nodeScope(member.node);
    const parent = scope.parent();
    if (parent === null) return null;
    const entry = importNameConflicts.entry(importName);
    let conflicts: Pinned<Vec<[Scope, Scope]>>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      conflicts = it.rows.values.room[it.at];
    } else {
      const it = entry.value;
      importNames.push(importName);
      conflicts = it.insert(new Vec<[Scope, Scope]>());
    }
    let holds: boolean = false;
    if (conflicts.length > 0) {
      const conflict = conflicts.room[conflicts.length - 1];
      holds = conflict[0].eq2(scope) && conflict[1].eq2(parent);
    }
    if (!holds) conflicts.push([scope, parent]);
  }
  // `Object.keys` lists array-index names first, in numeric order.
  const keyOrder = (it: Bytes): [boolean, u32] => {
    const index = parseDecimal<u32>(it, u32TryFromTryFrom, u32TryFromWide);
    return index !== null && index !== 0xffffffff && isText(it, String(index)) ? [false, index] : [true, 0];
  };
  sortSliceByCachedKey<Bytes, [boolean, u32]>(importNames.all(), keyOrder, boolAndU32CmpOrd2);
  const importLocalNames = pinned(HashMap.default2<Bytes, Pinned<Buf>, typeof OfBytes4>(OfBytes4));
  const namedImportSpecifiers = pinned(new Vec<Pinned<Buf>>());
  // Upstream only checks those two scopes, so it misses a module-level name when the member is two or more functions
  // deep. It also doesn't track the names that other fixes in this pass declare.
  const takenNames = pinned(membersOfNamespacesBefore(declaration, declaredIn));
  for (const importName of importNames.all()) {
    const conflicts = importNameConflicts.lookUp(importName);
    if (conflicts === undefined) return null;
    const has = (name: Bytes): boolean => {
      const scopes = conflicts.all();
      const holds =
        scopes.some(x => hasVariable(fixer, x[0], name) || hasVariable(fixer, x[1], name)) ||
        takenNames.all().some(x => isSame(cowDeref_U8s(x), name));
      if (holds) return true;
      const conflictsScopes = conflicts.all();
      let isTaken: boolean = declaredIn.getBytes(name) !== null;
      if (!isTaken) {
        let kind = declaredIn.kind() === ScopeKind.Catch;
        if (kind) {
          const { file, id } = declaredIn;
          const scopes = scopeTree(file).scopes;
          const next = (id + 1) >>> 0;
          const last = declaredIn.data().last;
          let next2: u32 = next;
          const next3 = (): Scope | null => {
            while (next2 <= last) {
              const child = next2;
              if (child >= scopes.length) return null;
              const data = scopes.room[child];
              next2 = (data.last + 1) >>> 0;
              if (data.parent === id) return Scope.new(file, child);
            }
            return null;
          };
          let holds: boolean = false;
          for (let item = next3(); item !== null; item = next3()) {
            if (item.getBytes(name) !== null) {
              holds = true;
              break;
            }
          }
          kind = holds;
        }
        isTaken = kind;
      }
      let holds2 = !isTaken;
      if (holds2) {
        const { file, id } = declaredIn;
        const tree = scopeTree(file);
        const variables = semanticVariables(file);
        const inIt = referenceList(file).inScopesInSomeOrder(id, declaredIn.data().last);
        const list = referenceList(file).all.all();
        let holds: boolean = false;
        for (const item of inIt) {
          const it = new Reference(file, list[item]);
          const at = it.raw.variable;
          if (at < variables.list.length) {
            const variable = variables.list.room[at];
            if (!!tree.contains(id, variable.scope)) continue;
          }
          if (isSame(it.getName().bytes(), name)) {
            holds = true;
            break;
          }
        }
        holds2 = !holds;
      }
      let holds3 = holds2;
      if (holds3) {
        let holds: boolean = false;
        for (const conflictsScope of conflictsScopes) {
          const iterator = pinned(conflictsScope[0].chain());
          let holds2: boolean = false;
          for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
            if (next.eq2(declaredIn)) break;
            if (next.getBytes(name) !== null) {
              holds2 = true;
              break;
            }
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        holds3 = !holds;
      }
      return !holds3;
    };
    const localName = pinned(generateLocalName(importName, has, local.bytes()));
    namedImportSpecifiers.push(
      isSame(localName.bytes(), importName) ? Buf.of(importName) : concat(importName, letters(" as "), localName.bytes()),
    );
    takenNames.push({ kind: CowKind.Owned, value: pinned(localName.clone()) });
    importLocalNames.insert_4<Pinned<Buf>>(importName, localName);
  }
  if (namedImportSpecifiers.length === 0) return null;
  const fixes = pinned(roomy<Pinned<Fix>>(members.length + 1));
  const namedImportSpecifiers2 = pinned(new Buf());
  let isFirst = true;
  for (const namedImportSpecifier of namedImportSpecifiers.all()) {
    if (!isFirst) namedImportSpecifiers2.addShort(0x202cn, 2);
    isFirst = false;
    namedImportSpecifiers2.add(namedImportSpecifier.bytes());
  }
  fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, node, concat(letters("{ "), namedImportSpecifiers2.bytes(), letters(" }"))));
  for (const member of members.all()) {
    const span = member.span;
    const bytes = cowDeref_U8s(member.property);
    const importLocalNamesIsSame = importLocalNames.find(bytes);
    if (importLocalNamesIsSame === null) return null;
    fixes.push(fixerReplace<Span, Bytes>(fixer, span, importLocalNames.rows.values.room[importLocalNamesIsSame].bytes()));
  }
  return fixes;
}
