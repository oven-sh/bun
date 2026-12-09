"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { OfBytes4, OfU32 as ManualsOfU32 } from "../../common/manuals.ts";
import { Prop } from "../ast/decl.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeFile } from "../ast/node.ts";
import { StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { nameOfKey } from "./util-ast.ts";
import { variableFromContext } from "./util-variable.ts";
import {
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationKind_586,
  declarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../semantic/index.ts";
import { OfVariableVariable, type Variable, VariableKindTag, isClassName } from "../semantic/variable.ts";
import { fileNameOf } from "../source.ts";
import { IdMap } from "../types/id-set.ts";
import { isMemberExpression } from "../utils/ast-utils.ts";
import { estreeParent, estreeSpan } from "../utils/estree-compat.ts";
import "../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry, entryOrInsertWith } from "../../model/std/collections/hash/map.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../sema/hir.ts";

/**
 * Caches `getRelatedComponent`'s `componentPath`s, so that looking up every prefix of one long
 * `a.b.b.b` costs no more than looking up the whole chain once.
 */
class ComponentPaths implements Value {
  constructor(
    /** The names in each chain of member accesses, innermost first. */
    readonly rows: Inline<Pinned<Vec<Pinned<Vec<Name>>>>>,
    /** Which row a member access is in, and how many of that row's names make up its path. */
    readonly positions: Inline<Pinned<IdMap<Expr, [usize, usize]>>>,
  ) {}

  moved(): ComponentPaths {
    return new ComponentPaths(this.rows.moved(), this.positions.moved());
  }

  static default(): ComponentPaths {
    "use inline";
    return new ComponentPaths(new Vec<Pinned<Vec<Name>>>(), IdMap.default_2());
  }

  /** `componentPath`, reversed like upstream reverses it. */
  of(this: Pinned<ComponentPaths>, node: Expr): Lasting<Name[]> {
    const unknown_ = pinned(new Vec<Expr>(64));
    let known: [usize, usize] | null = null;
    let nodeTemp: Expr | null = node;
    for (;;) {
      if (nodeTemp === null) break;
      known = this.positions.get(nodeTemp);
      if (known !== null) break;
      unknown_.push(nodeTemp);
      // Seen from its parent, a whole optional chain is a `ChainExpression`.
      const it = nodeTemp.object();
      if (it !== null) {
        const tag = it.tag();
        nodeTemp = (tag === ExprTag.Dot || tag === ExprTag.Index) && !it.isChainRoot() ? it : null;
      } else {
        nodeTemp = null;
      }
    }
    let x2: [usize, usize];
    if (known !== null) {
      x2 = known;
    } else {
      this.rows.push(new Vec<Name>());
      x2 = [this.rows.length - 1, 0];
    }
    const row = x2[0];
    let count: usize = x2[1];
    if (row >= this.rows.length) return [];
    const names = this.rows.room[row];
    const all = unknown_.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const member = all[i];
      // A `MetaProperty` has a `property` too.
      const memberObject = member.object();
      let name: Name | null;
      if (memberObject !== null) {
        const kind = memberObject.kind();
        switch (kind.kind) {
          case ExprKindTag.Ident:
            name = kind.value;
            break;
          case ExprKindTag.ImportMeta:
            name = fileNameOf(memberObject.file, "meta");
            break;
          case ExprKindTag.NewTarget:
            name = fileNameOf(memberObject.file, "target");
            break;
          default:
            name = null;
        }
      } else {
        name = null;
      }
      if (name !== null) names.push(name);
      const kind = member.kind();
      const name2 =
        kind.kind === ExprKindTag.Dot && !member.isPrivateMember()
          ? kind.name.name
          : kind.kind === ExprKindTag.Index
            ? kind.index.asIdent()
            : null;
      if (name2 !== null) names.push(name2);
      count = names.length;
      this.positions.insert(member, [row, count]);
    }
    return count <= names.length ? subarray(names.room, 0, count) : [];
  }
}

/** `defInScope.node` of `getRelatedComponent` */
function nodeOfDefInScope(variable: Variable): Node | null {
  const variableSymbol = variable.symbol();
  const all: Lasting<SemanticSymbol[]> = variableSymbol !== null ? [variableSymbol] : [];
  let semanticDeclaration: Declaration | null = null;
  outer: for (const part of all) {
    const file = part.file;
    const partVariable = part.variable();
    const decls: Lasting<Decl[]> = partVariable !== null ? variables(file).declarationsOf(partVariable) : [];
    for (const decl of decls) {
      const it = newDeclaration(file, decl);
      const variableKind = variable.kind;
      const holds =
        variableKind.kind === VariableKindTag.NameInClass && it.kind === DeclarationTag.Class
          ? variableKind.class_.eq2(it.value)
          : variableKind.kind === VariableKindTag.NameInClass
            ? false
            : true;
      if (!holds) continue;
      const declarationKind = declarationKind_586(it);
      if (
        declarationKind !== null &&
        (declarationKind === DeclarationKind.ClassName ||
          declarationKind === DeclarationKind.FunctionName ||
          declarationKind === DeclarationKind.Variable)
      ) {
        semanticDeclaration = it;
        break outer;
      }
    }
  }
  if (semanticDeclaration === null) return null;
  return declarationNode(semanticDeclaration);
}

/** `refId.parent.right`, where `refId` is a `MemberExpression`. */
function rightOfParent(refId: Expr): Expr | null {
  if (refId.isChainRoot() || refId.jsxContainerSpan() !== null) return null;
  // A default is the `right` of an `AssignmentPattern`.
  const parent = estreeParent({ kind: NodeKind.Expr, value: refId });
  let default_: Expr | null;
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) return kind.value;
      if (kind.kind === ExprKindTag.Binary) {
        const { op, right } = kind;
        if (op !== BinOp.Comma) return right;
      }
      return null;
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) return kind.expr;
      return null;
    }
    case NodeKind.Param:
      default_ = parent.value.default();
      break;
    case NodeKind.PatProp:
      default_ = parent.value.default();
      break;
    case NodeKind.PatElem:
      default_ = parent.value.default();
      break;
    default:
      default_ = null;
  }
  return default_ !== null && default_.eq2(refId) ? default_ : null;
}

/** For a reference: `refId`'s text, and the `componentNode` that upstream takes from it. */
function refIdOf(reference: Reference): [Bytes, Expr | null] {
  const node = reference.node();
  const file = nodeFile(node);
  if (node.kind === NodeKind.Expr) {
    const identifier = node.value;
    if (reference.expr() !== null) {
      const parent = identifier.parent();
      if (parent.kind === NodeKind.Expr) {
        const parent2 = parent.value;
        if (isMemberExpression(parent2)) return [parent2.text(), rightOfParent(parent2)];
      }
      return [slice(file, reference.span()), null];
    }
  }
  if (node.kind === NodeKind.Pat) {
    const identifier = node.value;
    // An `Identifier`'s range includes its type annotation.
    const parent = identifier.parent();
    const init = parent.kind === NodeKind.VarDecl ? parent.value.init() : null;
    const init2 = init !== null && init.tag() !== ExprTag.Ident ? init : null;
    return [slice(file, estreeSpan(node)), init2];
  }
  return [slice(file, reference.span()), null];
}

/** `getRelatedComponent`'s search, without the list. */
export class Related implements Value {
  constructor(
    readonly paths: Inline<Pinned<ComponentPaths>>,
    readonly references: Inline<Pinned<HashMap<Variable, Pinned<HashMap<Bytes, Expr | null, typeof OfBytes4>>, typeof OfVariableVariable>>>,
    /** For each object literal that's been searched: the first property with each name. */
    readonly properties: Inline<Pinned<IdMap<Expr, Pinned<HashMap<Bytes, Prop, typeof OfBytes4>>>>>,
  ) {}

  moved(): Related {
    return new Related(this.paths.moved(), this.references.moved(), this.properties.moved());
  }

  static default(): Related {
    "use inline";
    return new Related(
      ComponentPaths.default(),
      HashMap.default2(OfVariableVariable),
      IdMap.default(() => HashMap.default2<u32, Pinned<HashMap<Bytes, Prop, typeof OfBytes4>>, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }

  /** The `componentNode` that `getRelatedComponent` adds. */
  componentNode(this: Pinned<Related>, node: Expr): Node | null {
    // Get the component path
    const all = this.paths.of(node);
    if (all.length === 0) return null;
    const variableName = all[0];
    const componentPath = subarray(all, 1);
    // Find the variable in the current scope
    const variableInScope = variableFromContext({ kind: NodeKind.Expr, value: node }, variableName);
    if (variableInScope === null) return null;
    // Try to find the component using variable references. A `refId` is `a` or `a.b`.
    const componentName = pinned(Buf.of(variableName.bytes()));
    let isShort: boolean;
    if (componentPath.length === 1) {
      isShort = true;
    } else if (componentPath.length === 2) {
      const property = componentPath[0];
      componentName.push(ch("."));
      componentName.add(property.bytes());
      isShort = true;
    } else {
      isShort = false;
    }
    if (isShort) {
      const entry: Entry<
        Variable,
        Pinned<HashMap<Bytes, Expr | null, typeof OfBytes4>>,
        VacantEntry<Variable, Pinned<HashMap<Bytes, Expr | null, typeof OfBytes4>>>
      > = this.references.entry(variableInScope);
      let hashMap: Pinned<HashMap<Bytes, Expr | null, typeof OfBytes4>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        hashMap = it.rows.values.room[it.at];
      } else {
        const it = entry.value;
        const references = pinned(HashMap.default2<Bytes, Expr | null, typeof OfBytes4>(OfBytes4));
        const list = referenceList(variableInScope.file);
        const symbol = variableInScope.symbol();
        const candidates = symbol !== null ? list.ofVariable(symbol.index) : list.unresolvedNamed(variableInScope.getName().atom);
        const kind = variableInScope.kind;
        let isAll: boolean;
        switch (kind.kind) {
          case VariableKindTag.Declared: {
            const symbol2 = kind.value;
            isAll = !isClassName(symbol2);
            break;
          }
          case VariableKindTag.FileArguments:
            isAll = true;
            break;
          case VariableKindTag.NameInClass:
          case VariableKindTag.Global:
            isAll = false;
            break;
        }
        const rawReferences = referenceList(variableInScope.file).all.all();
        for (const candidate of candidates) {
          const reference = new Reference(variableInScope.file, rawReferences[candidate]);
          if (!(isAll || reference.variable()?.eq(variableInScope) === true)) continue;
          const [textOfRefId, componentNode] = refIdOf(reference);
          entryOrInsertWith<Bytes, Expr | null>(references.entry(textOfRefId), () => componentNode);
        }
        hashMap = it.insert(references);
      }
      const references = hashMap;
      const componentNode = references.lookUp(componentName.bytes());
      if (componentNode !== undefined && componentNode !== null) return { kind: NodeKind.Expr, value: componentNode };
    }
    // Try to find the component using variable declarations
    const defNode = nodeOfDefInScope(variableInScope);
    if (defNode === null) return null;
    let expr: Expr;
    if (defNode.kind === NodeKind.VarDecl) {
      const declarator = defNode.value;
      const init = declarator.init();
      if (init !== null) expr = init;
      else return { kind: NodeKind.VarDecl, value: declarator };
    } else {
      return defNode;
    }
    let componentNode = expr;
    // Traverse the node properties to the component declaration
    for (const name of componentPath) {
      const kind = componentNode.kind();
      if (kind.kind !== ExprKindTag.Object) break;
      const properties = kind.value;
      const byName = this.properties.getOrInsertWith(componentNode, () => {
        const byName2 = pinned(HashMap.default2<Bytes, Prop, typeof OfBytes4>(OfBytes4));
        for (const property of properties.each(Prop)) {
          const key = property.key();
          const name = key !== null ? nameOfKey(key) : null;
          if (name !== null) {
            byName2.findOrInsert(name, property);
          }
        }
        return byName2;
      });
      const k = name.bytes();
      const byNameIsSame = byName.lookUp(k);
      if (byNameIsSame === undefined) return null;
      const expr = byNameIsSame.value();
      if (expr === null) return null;
      componentNode = expr;
    }
    return { kind: NodeKind.Expr, value: componentNode };
  }
}
