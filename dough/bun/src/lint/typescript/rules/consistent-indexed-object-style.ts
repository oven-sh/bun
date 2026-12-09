"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Alias, type Interface, Member, Param, TypeParam } from "../../ast/decl.ts";
import type { Iter, List } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeEq, nodeFromAstStmtStmt, nodeFromTyTypeNode, nodeParent } from "../../ast/node.ts";
import { PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STYLISTIC } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  Reference,
  type Scope,
  type SemanticSymbol,
  declarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { estreeSpan, estreeTypeName } from "../../utils/estree-compat.ts";
import { FixOrSuggest, getFixOrSuggest } from "../../utils/ts-utils/nodes.ts";
import { isDeclaredAgain, isOnlyDeclaration } from "../../utils/visible.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FLAGS_READONLY, Keyword, MappedModifier, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow the `Record` type. */
export class ConsistentIndexedObjectStyle implements Value {
  constructor(readonly prefersRecord: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-indexed-object-style", Kind.Suggestion)
      .withFixable(Fixable.Code)
      .getHasSuggestions()
      .withPresets(PRESETS_STYLISTIC);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface]).withTypes([TypeTag.Ref, TypeTag.Mapped, TypeTag.Object]);
  }

  checkTypeReference(ty: TypeNode, cx: Pinned<Cx<ConsistentIndexedObjectStyle>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Ref) return;
    const { name, args } = kind;
    if (!name.is("Record")) return;
    const key = args.get(0, TypeNode);
    const value = args.get(1, TypeNode);
    const typeNode = args.get(2, TypeNode);
    if (!(key !== null && value !== null && typeNode === null)) return;
    if (estreeTypeName(nodeFromTyTypeNode(ty)) !== "TSTypeReference") return;
    const keyKind = key.kind();
    const shouldFix =
      keyKind.kind === TypeKindTag.Keyword &&
      (keyKind.value === Keyword.String || keyKind.value === Keyword.Number || keyKind.value === Keyword.Symbol);
    const x = shouldFix && !hasUnpreservedComments(cx.base.file, ty.span(), [key, value]);
    const fixOrSuggest = x ? FixOrSuggest.Fix : !x && cx.base.file.language.isOxlint ? FixOrSuggest.None : FixOrSuggest.Suggest;
    const gone = pinned(
      getFixOrSuggest(
        pinned(cx.report(ty, PREFER_INDEX_SIGNATURE)),
        fixOrSuggest,
        PREFER_INDEX_SIGNATURE_SUGGESTION,
        (fixer: File): Pinned<Fix> =>
          fixerReplace2<TypeNode, Pinned<Buf>>(
            fixer,
            ty,
            concat(letters("{ [key: "), key.text(), letters("]: "), value.text(), letters(" }")),
          ),
      ),
    );
    gone.drop();
  }

  checkMappedType(ty: TypeNode, cx: Pinned<Cx<ConsistentIndexedObjectStyle>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Mapped) return;
    const mapped = kind.value;
    const constraint = mapped.param().constraint();
    if (constraint === null) return;
    // Such a mapped type preserves modifiers, and `Record` doesn't.
    if (constraint.tag() === TypeTag.Keyof && !constraint.isParenthesized()) return;
    // The key is used to compute the value.
    const key = mapped.param().symbol();
    if (key !== null) {
      const all = referenceList(key.file).ofVariable(key.index);
      const list = referenceList(key.file).all.all();
      if (all.some(x => new Reference(key.file, list[x]).isType())) return;
    }
    // oxlint only looks for a cycle if the mapped type is the alias's whole type.
    const isWholeAlias = ty.parent().kind === NodeKind.Stmt && !ty.isParenthesized();
    const alias = findParentDeclaration(ty);
    if (alias !== null && (isWholeAlias || !cx.base.file.language.isOxlint)) {
      const superVar = nodeScope({ kind: NodeKind.Type, value: ty }).resolveName(alias.getName().name);
      if (superVar !== null) {
        const parent = ty.parent();
        switch (parent.kind) {
          case NodeKind.Type: {
            const parent2 = parent.value;
            const kind = parent2.kind();
            if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Typeof || kind.kind === TypeKindTag.Import) {
              // The parent is the list of type arguments.
              if (anyIsReferencing(kind.args, superVar)) return;
            } else if (isDeeplyReferencingType([nodeFromTyTypeNode(parent2)], superVar)) return;
            break;
          }
          case NodeKind.Stmt:
            if (isDeeplyReferencingType([parent], superVar)) return;
            break;
          case NodeKind.TypeParam: {
            const param = parent.value;
            // ESLint has no node between a mapped type and its constraint.
            const outer = param.parent();
            if (outer.kind === NodeKind.Type && outer.value.tag() === TypeTag.Mapped && isDeeplyReferencingType([outer], superVar)) return;
            break;
          }
        }
      }
    }
    // There is no `Mutable<T>`.
    const fixOrSuggest =
      mapped.readonly() === MappedModifier.Remove
        ? FixOrSuggest.None
        : hasUnpreservedComments(cx.base.file, ty.span(), [constraint, mapped.ty()])
          ? FixOrSuggest.Suggest
          : FixOrSuggest.Fix;
    const gone = pinned(
      getFixOrSuggest(pinned(cx.report(ty, PREFER_RECORD)), fixOrSuggest, PREFER_RECORD_SUGGESTION, (fixer: File): Pinned<Fix> => {
        const mappedTy = mapped.ty();
        const value = mappedTy !== null ? mappedTy.text() : letters("any");
        let text: Pinned<Buf> = concat(letters("Record<"), constraint.text(), letters(", "), value, letters(">"));
        switch (mapped.optional()) {
          case MappedModifier.Add:
            text = concat(letters("Partial"), letters("<"), text.bytes(), letters(">"));
            break;
          case MappedModifier.Remove:
            text = concat(letters("Required"), letters("<"), text.bytes(), letters(">"));
            break;
          default:
            break;
        }
        if (mapped.readonly() === MappedModifier.Add) text = concat(letters("Readonly"), letters("<"), text.bytes(), letters(">"));
        return fixerReplace2<TypeNode, Pinned<Buf>>(fixer, ty, text);
      }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): ConsistentIndexedObjectStyle {
    "use inline";
    return new ConsistentIndexedObjectStyle(optionsStr(options, 0) !== "index-signature");
  }

  narrow(given: File): On {
    if (this.prefersRecord) return On.new().withStmts([StmtTag.Interface]).withTypes([TypeTag.Mapped, TypeTag.Object]);
    return On.new().withTypes([TypeTag.Ref]);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ConsistentIndexedObjectStyle>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      checkMembers(
        interface_.members(),
        nodeFromAstStmtStmt(statement),
        [statement, interface_.getName()],
        interface_,
        interface_.extends().isEmpty(TypeNode) && !statement.isDefaultExport(),
        cx,
      );
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<ConsistentIndexedObjectStyle>>): void {
    switch (ty.tag()) {
      case TypeTag.Ref:
        this.checkTypeReference(ty, cx);
        return;
      case TypeTag.Mapped:
        this.checkMappedType(ty, cx);
        return;
      case TypeTag.Object: {
        const kind = ty.kind();
        if (kind.kind === TypeKindTag.Object) {
          const members = kind.value;
          const member = members.first(Member);
          if (member !== null && member.kind() === MemberKind.IndexSignature && members.getLen(Member) === 1) {
            const alias = findParentDeclaration(ty);
            const parent: [Stmt, Ident] | null = alias !== null ? [alias.stmt(), alias.getName()] : null;
            checkMembers(members, nodeFromTyTypeNode(ty), parent, null, true, cx);
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_INDEX_SIGNATURE: Message = Message.new("preferIndexSignature", "An index signature is preferred over a record.");

const PREFER_INDEX_SIGNATURE_SUGGESTION: Message = Message.new(
  "preferIndexSignatureSuggestion",
  "Change into an index signature instead of a record.",
);

const PREFER_RECORD: Message = Message.new("preferRecord", "A record is preferred over an index signature.");
const PREFER_RECORD_SUGGESTION: Message = Message.new("preferRecordSuggestion", "Change into a record instead of an index signature.");

/**
 * True if `node` has a comment outside all of `preserved`. A fix that only keeps the text of those would drop it.
 *
 * oxlint doesn't check for comments.
 */
function hasUnpreservedComments(file: File, node: Span, preserved: [TypeNode | null, TypeNode | null]): boolean {
  if (file.language.isOxlint) return false;
  const iterator = pinned(commentsIn(file, node));
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    let holds: boolean = true;
    for (const item of [preserved[0], preserved[1]] as const) {
      if (item === null) continue;
      if (!!item.spannedSpan().contains(comment.span())) {
        holds = false;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** Returns the type alias that `ty` is part of, with no type annotation in between. */
function findParentDeclaration(ty: TypeNode): Alias | null {
  let at: Node = { kind: NodeKind.Type, value: ty };
  for (;;) {
    const parent = nodeParent(at);
    switch (parent.kind) {
      case NodeKind.Func:
      case NodeKind.Param:
      case NodeKind.VarDecl:
      case NodeKind.Member:
        if (at.kind === NodeKind.Type) return null;
        break;
      case NodeKind.Type:
        if (at.kind === NodeKind.Type) {
          const outer = parent.value;
          if (outer.tag() === TypeTag.Predicate) return null;
        }
        break;
      case NodeKind.Stmt: {
        const statement = parent.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.TypeAlias) return kind.value;
        // ESLint has a `TSTypeAnnotation` around these.
        return null;
      }
      case NodeKind.File:
      case NodeKind.Expr:
      case NodeKind.Class:
        return null;
    }
    at = parent as Node;
  }
}

/**
 * Returns the nodes typescript-eslint's `isDeeplyReferencingType` visits next from `node`. Wherever a name is written,
 * it's looked up in `scope`, the scope of the type that must not refer to itself.
 */
function referencedBy(node: Node, scope: Scope): Vec<Node> {
  matched: {
    switch (node.kind) {
      case NodeKind.Type: {
        const kind = node.value.kind();
        switch (kind.kind) {
          case TypeKindTag.Object: {
            const members = kind.value;
            const all = pinned(new Vec<Node>(64));
            for (const member of members.each(Member)) all.push({ kind: NodeKind.Member, value: member });
            return all.moved();
          }
          case TypeKindTag.IndexedAccess: {
            const obj = kind.obj;
            const all: Lasting<TypeNode[]> = [kind.index, obj];
            const vec = pinned(new Vec<Node>(64));
            vec.reserve(all.length);
            for (const type2 of all) vec.push({ kind: NodeKind.Type, value: type2 });
            return vec.moved();
          }
          case TypeKindTag.Mapped: {
            const mapped = kind.value;
            const ty = mapped.ty();
            const all: Lasting<Node[]> = ty !== null ? [{ kind: NodeKind.Type, value: ty }] : [];
            return vecOf<Node>(all);
          }
          case TypeKindTag.Cond: {
            const { check_, extends_, yes } = kind;
            const all: Lasting<TypeNode[]> = [check_, extends_, kind.no, yes];
            const vec = pinned(new Vec<Node>(64));
            vec.reserve(all.length);
            for (const type2 of all) vec.push({ kind: NodeKind.Type, value: type2 });
            return vec.moved();
          }
          case TypeKindTag.Union: {
            const types = kind.value;
            const all = pinned(new Vec<Node>(64));
            for (const type2 of types.each(TypeNode)) all.push({ kind: NodeKind.Type, value: type2 });
            return all.moved();
          }
          case TypeKindTag.Intersection: {
            const types = kind.value;
            const all = pinned(new Vec<Node>(64));
            for (const type2 of types.each(TypeNode)) all.push({ kind: NodeKind.Type, value: type2 });
            return all.moved();
          }
          case TypeKindTag.Ref: {
            const { name, args } = kind;
            const ident = name.asIdent();
            const named = ident !== null ? scope.resolveName(ident.name) : null;
            const all: Lasting<SemanticSymbol[]> = named !== null ? [named] : [];
            const iterator: Pinned<Iter<TypeNode>> = args.iter();
            const vec = pinned(new Vec<Node>(64));
            for (const part of all) {
              const file = part.file;
              const variable = part.variable();
              const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
              for (const decl of decls) {
                const node2 = declarationNode(newDeclaration(file, decl));
                if (node2 === null) continue;
                vec.push(node2);
              }
            }
            for (let next: TypeNode | null = iterator.next(TypeNode); next !== null; next = iterator.next(TypeNode)) {
              vec.push({ kind: NodeKind.Type, value: next });
            }
            return vec.moved();
          }
          default:
            return new Vec<Node>(64);
        }
        break matched;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.TypeAlias) {
          const alias = kind.value;
          const all: Lasting<TypeNode[]> = [alias.ty()];
          const vec = pinned(new Vec<Node>(64));
          vec.reserve(all.length);
          for (const type2 of all) vec.push({ kind: NodeKind.Type, value: type2 });
          return vec.moved();
        }
        if (kind.kind === StmtKindTag.Interface) {
          const interface_ = kind.value;
          const all = pinned(new Vec<Node>(64));
          for (const member of interface_.members().each(Member)) all.push({ kind: NodeKind.Member, value: member });
          return all.moved();
        }
        return new Vec<Node>(64);
      }
      case NodeKind.Member: {
        const member = node.value;
        if (member.kind() === MemberKind.IndexSignature) {
          const func = member.func();
          const typeNode = func !== null ? func.returnType() : null;
          const all: Lasting<Node[]> = typeNode !== null ? [{ kind: NodeKind.Type, value: typeNode }] : [];
          return vecOf<Node>(all);
        }
        break;
      }
    }
    return new Vec<Node>(64);
  }
}

/** True if there's a non-empty path from `from` to `to`, with names looked up in `scope`. */
function hasPath(from: Node, to: Node, scope: Scope): boolean {
  const visited = pinned(HashSet.default2<Node, typeof OfAstNodeNode>(OfAstNodeNode));
  const stack = pinned(referencedBy(from, scope));
  while (stack.length > 0) {
    const node = stack.pop();
    if (nodeEq(node, to)) return true;
    if (visited.insert(node)) stack.add(referencedBy(node, scope).all());
  }
  return false;
}

/**
 * typescript-eslint's `isDeeplyReferencingType` for each of `nodes`: true if one refers to `superVar`, directly or
 * through other types. It compares names, not variables.
 */
function isDeeplyReferencingType(nodes: [Node], superVar: SemanticSymbol): boolean {
  const all = referenceList(superVar.file).ofVariable(superVar.index);
  referenceList(superVar.file).all.all();
  const ofVariable = referenceList(superVar.file).ofVariable(superVar.index);
  referenceList(superVar.file).all.all();
  if (0 >= ofVariable.length) return false;
  // Its declarations can only be reached through its name.
  const scope = superVar.scope();
  const file = superVar.file;
  const variable = superVar.variable();
  const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const declarations = pinned(new Vec<Node>(64));
  for (const decl of decls) {
    const node2 = declarationNode(newDeclaration(file, decl));
    if (node2 === null) continue;
    declarations.push(node2);
  }
  const nodes2: Lasting<Node[]> = [nodes[0]];
  return nodes2.some(x => {
    return declarations.all().some(x2 => hasPath(x, x2, scope));
  });
}

/**
 * typescript-eslint's `isDeeplyReferencingType` for each of `nodes`: true if one refers to `superVar`, directly or
 * through other types. It compares names, not variables.
 */
function isDeeplyReferencingType_MapAstListIterTyTypeNodeFn(nodes: Lasting<Node[]>, superVar: SemanticSymbol): boolean {
  const all = referenceList(superVar.file).ofVariable(superVar.index);
  referenceList(superVar.file).all.all();
  const ofVariable = referenceList(superVar.file).ofVariable(superVar.index);
  referenceList(superVar.file).all.all();
  if (0 >= ofVariable.length) return false;
  // Its declarations can only be reached through its name.
  const scope = superVar.scope();
  const file = superVar.file;
  const variable = superVar.variable();
  const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const declarations = pinned(new Vec<Node>(64));
  for (const decl of decls) {
    const node2 = declarationNode(newDeclaration(file, decl));
    if (node2 === null) continue;
    declarations.push(node2);
  }
  return nodes.some(x => {
    return declarations.all().some(x2 => hasPath(x, x2, scope));
  });
}

function anyIsReferencing(types: List<TypeNode>, superVar: SemanticSymbol): boolean {
  const all = pinned(new Vec<Node>());
  for (const type2 of types.each(TypeNode)) all.push({ kind: NodeKind.Type, value: type2 });
  return isDeeplyReferencingType_MapAstListIterTyTypeNodeFn(all.all(), superVar);
}

/**
 * typescript-eslint's `checkMembers`. `node` is the type literal or the `interface` statement. `parent` is the
 * interface or type alias that must not refer to itself, with its name.
 */
function checkMembers(
  members: List<Member>,
  node: Node,
  parent: [Stmt, Ident] | null,
  interface_: Interface | null,
  isSafeFix: boolean,
  cx: Pinned<Cx<ConsistentIndexedObjectStyle>>,
): void {
  const member = members.first(Member);
  if (member === null) return;
  if (member.kind() !== MemberKind.IndexSignature || members.getLen(Member) !== 1) return;
  const func = member.func();
  if (func === null) return;
  func.thisParam();
  const iterator = func.params().intoIter();
  const thisParam = func.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
  let parameter: Param | null = null;
  outer: {
    for (const param of params) {
      parameter = param;
      break outer;
    }
    for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
      parameter = next;
      break outer;
    }
  }
  if (parameter === null) return;
  if (parameter.pat().tag() !== PatTag.Ident || parameter.isRest() || parameter.default() !== null || parameter.isParameterProperty())
    return;
  const key = parameter.ty();
  const value = func.returnType();
  if (!(key !== null && value !== null)) return;
  // oxlint's `contains_convertible_index_signature`: of two nested ones it reports the inner one.
  if (cx.base.file.language.isOxlint && !value.isParenthesized()) {
    const kind = value.kind();
    if (kind.kind === TypeKindTag.Object) {
      const inner = kind.value;
      if (inner.getLen(Member) === 1) {
        const member = inner.first(Member);
        if (member !== null && member.kind() === MemberKind.IndexSignature) return;
      }
    }
  }
  if (parent !== null) {
    const [declaration, name] = parent;
    const superVar = nodeScope({ kind: NodeKind.Stmt, value: declaration }).resolveName(name.name);
    if (superVar !== null && isDeeplyReferencingType([node], superVar)) return;
  }
  const at = estreeSpan(node);
  const fixOrSuggest = !isSafeFix
    ? FixOrSuggest.None
    : hasUnpreservedComments(cx.base.file, at, [key, value])
      ? FixOrSuggest.Suggest
      : FixOrSuggest.Fix;
  // oxlint points at the index signature.
  const reportSpan = cx.base.file.language.isOxlint ? member.span() : at;
  const fix = (fixer: File): Pinned<Fix> | null => {
    if (interface_ !== null && isDeclaredAgain(interface_)) return null;
    const text = pinned(new Buf());
    if (interface_ !== null) {
      text.addShort(0x2065707974n, 5);
      text.add(interface_.getName().bytes());
      let count = 0;
      for (const param of interface_.typeParams().each(TypeParam)) {
        const i = count++;
        text.add(i === 0 ? letters("<") : letters(", "));
        text.add(param.text());
      }
      if (!interface_.typeParams().isEmpty(TypeParam)) text.push(ch(">"));
      text.addShort(0x203d20n, 3);
    }
    const isReadonly = (member.flags() & FLAGS_READONLY) !== 0;
    if (isReadonly) text.addText("Readonly<");
    text.add(concat(letters("Record<"), key.text(), letters(", "), value.text(), letters(">")).bytes());
    if (isReadonly) text.push(ch(">"));
    if (interface_ !== null) text.push(ch(";"));
    return fixerReplace<Span, Pinned<Buf>>(fixer, at, text);
  };
  const report = pinned(cx.report(reportSpan, PREFER_RECORD));
  let reportLives = true;
  try {
    if ((fixOrSuggest as FixOrSuggest) === FixOrSuggest.Fix) {
      reportLives = false;
      report.fixWhereSafe(() => interface_ === null || isOnlyDeclaration(interface_), fix).drop();
    } else {
      reportLives = false;
      getFixOrSuggest(report, fixOrSuggest, PREFER_RECORD_SUGGESTION, fix).drop();
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
