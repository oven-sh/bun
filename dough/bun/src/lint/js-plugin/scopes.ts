"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText, kept } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, roomy, rotate, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, copyOver, letters, subarray, swap } from "dough";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { wtf8ToUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { sortIndices, sortSliceByCachedKey } from "../../collections/index-sort.ts";
import { i32Cmp } from "../../common/answers.ts";
import { OfBytes2, OfBytes4, OfU32 as ManualsOfU32, OfU32AndU323 } from "../../common/manuals.ts";
import type { Expr } from "../ast/expr.ts";
import { slice } from "../ast/index.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { Field } from "../estree/field.ts";
import { Dialect, dialectOf } from "../estree/index.ts";
import { NODE_TYPE_ALL, NodeType } from "../estree/schema.ts";
import { type LintValue, ValueKind } from "../estree/value.ts";
import { OfVNode, VNode } from "../estree/vnode.ts";
import type { Numbered } from "./ast.ts";
import { pushList, wireWords } from "./wire.ts";
import { Global, SourceType } from "../language.ts";
import { type CommentGlobal, nameInGlobalComment } from "../linter/globals/index.ts";
import { globalInComments, globalOfEnvironmentInComments, globalsInComments, globalsOfEnvironmentsInComments } from "../linter/per-file.ts";
import type { File } from "../runner.ts";
import {
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  REFERENCE_FLAGS_INIT,
  REFERENCE_FLAGS_READ,
  REFERENCE_FLAGS_TYPE,
  REFERENCE_FLAGS_VALUE,
  REFERENCE_FLAGS_WRITE,
  Reference,
  type ReferenceFlags,
  Scope,
  ScopeKind,
  SemanticSymbol,
  declarationKind_586,
  declarationNameSpan,
  declarationNode,
  newDeclaration,
  referenceList,
  scopeTree,
  symbolKeyLimit,
  variables,
  withEslintScopes,
} from "../semantic/index.ts";
import { Span } from "../span.ts";
import { normalize } from "../utils/estree-compat.ts";
import { makesStrict, sourceType } from "../utils/oxlint.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32 as AtomOfU32, type SemaAtom } from "../../sema/atom.ts";
import type { Decl } from "../../sema/bind/index.ts";

const NONE: u32 = 0xffffffff;

/** Variable flags. */
export const IS_TYPE: u32 = 1 << 0;

export const IS_VALUE: u32 = 1 << 1;

const IS_USED: u32 = 1 << 2;

const IS_EXPORTED: u32 = 1 << 3;

const IS_ARGUMENTS: u32 = 1 << 4;

/** Flags that only a global variable has. */
const IS_WRITABLE: u32 = 1 << 5;

export const IS_IN_LIB: u32 = 1 << 6;

/** Something other than a TypeScript library defines it. */
const IS_CONFIGURED: u32 = 1 << 7;

/** `eslint-scope`'s `variable.stack`. */
const IS_STACK: u32 = 1 << 8;

/** `eslint-scope`'s `variable.tainted`. */
const IS_TAINTED_VARIABLE: u32 = 1 << 9;

/** Flags in a scope's kind. */
const IS_STRICT: u32 = 1 << 8;

/** `eslint-scope`'s `scope.thisFound`. */
const HAS_THIS: u32 = 1 << 9;

/** It's the scope of a function that has `arguments`, which `eslint-scope` lists in `scope.taints`. */
const HAS_ARGUMENTS: u32 = 1 << 10;

/**
 * Reference flags, above the `ReferenceFlags`. This one means it refers to a global variable that the file doesn't
 * declare.
 */
const TO_GLOBAL: u32 = 1 << 8;

/** `eslint-scope`'s `reference.partial`. */
const IS_PARTIAL: u32 = 1 << 9;

/** `eslint-scope`'s `reference.tainted`. */
const IS_TAINTED: u32 = 1 << 10;

/** typescript-eslint's `reference.maybeImplicitGlobal` is `null`. Without a node and without this it's `undefined`. */
const HAS_NULL_IMPLICIT_GLOBAL: u32 = 1 << 11;

/** Definition flags. This one is `definition.rest`. */
const IS_REST: u32 = 1 << 0;

/** `eslint-scope` leaves `parent`, `index` and `kind` undefined for a class name in the class's own scope. */
const LACKS_PARENT: u32 = 1 << 1;

/** Bits of a global's settings. The low 2 bits are `eslintImplicitGlobalSetting`. */
const SETTING_UNDEFINED: u32 = 3;

const IS_WRITEABLE: u32 = 1 << 2;

/** The config or a comment lists the variable, so it also has `eslintExplicitGlobal`. */
const IS_LISTED: u32 = 1 << 3;

const IS_EXPLICIT: u32 = 1 << 4;

/** ESLint has set something on the variable. */
const HAS_SETTING: u32 = 1 << 5;

/**
 * A variable's shape tells which properties it has beyond the common ones. This bit is for the four that ESLint sets
 * on a global.
 */
const SHAPE_GLOBAL: u32 = 1 << 0;

/** It's one of typescript-eslint's `ImplicitLibVariable`s. */
const SHAPE_LIB: u32 = 1 << 1;

/** `eslintUsed`, which every typescript-eslint variable has. */
const SHAPE_USED: u32 = 1 << 2;

const SHAPE_EXPORTED: u32 = 1 << 3;

/** The first ESTree node made from `base` that `predicate` accepts. */
function find(base: Node, predicate: (a: VNode, b: NodeType) => boolean): VNode | null {
  "use inline";
  let found: VNode | null = null as VNode | null;
  VNode.forEachWithTypeAt(base, (node, nodeType) => {
    if (found === null && predicate(node, nodeType)) {
      found = node;
      return;
    }
  });
  return found;
}

/** The name node that starts at `start`, among the ESTree nodes made from `base`. */
function nameAt(base: Node, start: u32): VNode | null {
  return find(
    base,
    (node, nodeType) =>
      (nodeType === NodeType.Identifier ||
        nodeType === NodeType.JSXIdentifier ||
        nodeType === NodeType.Literal ||
        nodeType === NodeType.ThisExpression) &&
      node.span().start === start,
  );
}

/** The ESTree node for the expression `e`. */
function expression(e: Expr): VNode | null {
  return find(normalize({ kind: NodeKind.Expr, value: e }), (given: VNode, given2: NodeType): boolean => true);
}

/** ESLint's `scope.block`. */
function block(scope: Scope): VNode | null {
  const span = scope.span();
  const node: Node = scope.node();
  switch (node.kind) {
    case NodeKind.File: {
      const file = node.value;
      return VNode.program(file);
    }
    case NodeKind.Expr:
      return expression(node.value);
    case NodeKind.Func: {
      const func = node.value;
      const base: Node = { kind: NodeKind.Func, value: func };
      const x: VNode | null = find(base, (node, given) => node.span().equals(span));
      if (x !== null) return x;
      const base2 = func.owner();
      return find(base2, (node, given) => node.span().equals(span));
    }
    case NodeKind.Stmt:
      if (scope.kind() === ScopeKind.Catch) return find(scope.node(), (given, it) => it === NodeType.CatchClause);
      break;
  }
  return find(node, (node, given) => node.span().equals(span)) ?? find(node, (given, given2) => true);
}

/** ESLint's `def.name`. */
function scopesNameOf(declaration: Declaration): VNode | null {
  const span = declarationNameSpan(declaration);
  if (span === null) return null;
  const start = span.start;
  if (declaration.kind === DeclarationTag.Var || declaration.kind === DeclarationTag.Param) {
    const pat = declaration.value;
    return nameAt({ kind: NodeKind.Pat, value: pat }, start);
  }
  if (declaration.kind === DeclarationTag.ImportSpec) {
    const x: VNode | null = find({ kind: NodeKind.ImportSpec, value: declaration.value }, (given, given2) => true);
    if (x === null) return null;
    const field = x.field(Field.Local);
    if (field.kind === ValueKind.Node) return field.value;
    return null;
  }
  const base = declarationNode(declaration);
  if (base === null) return null;
  return nameAt(base, start);
}

/** ESLint's `reference.identifier`. */
function scopesIdentifier(reference: Reference): VNode | null {
  if (reference.isJsxPragma()) {
    const referenceSymbol = reference.symbol();
    if (referenceSymbol === null) return null;
    const file = referenceSymbol.file;
    const variable = referenceSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const symbol2 = reference.symbol();
    if (symbol2 === null) return null;
    const file2 = symbol2.file;
    const variable2 = symbol2.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let declaration: Declaration | null = null;
    for (const decl of decls) {
      declaration = newDeclaration(file2, decl);
      break;
    }
    if (declaration === null) return null;
    return scopesNameOf(declaration);
  }
  return nameAt(reference.node(), reference.span().start);
}

/** The source of a variable's name. */
const enum NameKind {
  /** The `name` of this node, or its `value` if it's a `Literal`. */
  Node,
  Arguments,
  /** A non-empty list of its UTF-16 code units. */
  Units,
  /** The key at this index of the configured globals. */
  Configured,
  /** A list with the name's start and end in the text. */
  Text,
}
type Name =
  | { readonly kind: NameKind.Node; readonly value: u32 }
  | { readonly kind: NameKind.Arguments }
  | { readonly kind: NameKind.Units; readonly value: u32 }
  | { readonly kind: NameKind.Configured; readonly value: u32 }
  | { readonly kind: NameKind.Text; readonly value: u32 };

function nameWord(self: Name): u32 {
  switch (self.kind) {
    case NameKind.Node:
      return (self.value << 2) >>> 0;
    case NameKind.Arguments:
      return 1;
    case NameKind.Units:
      return ((self.value << 2) | 1) >>> 0;
    case NameKind.Configured: {
      const index = self.value;
      return ((index << 2) | 2) >>> 0;
    }
    case NameKind.Text:
      return ((self.value << 2) | 3) >>> 0;
  }
}

class ScopeRecord implements Value {
  constructor(
    /** `ScopeKind`, and flags from `IS_STRICT` on. */
    readonly kind: u32,
    readonly block: u32,
    readonly upper: u32 | null,
    readonly variableScope: u32,
    /** The last scope inside it, or itself. */
    readonly last: u32,
    /** The first variable it declares. Its variables end where the next scope's start. */
    readonly firstVariable: u32,
  ) {}

  withLast(value: u32): ScopeRecord {
    "use inline";
    return new ScopeRecord(this.kind, this.block, this.upper, this.variableScope, /* last */ value, this.firstVariable);
  }

  withKind(value: u32): ScopeRecord {
    "use inline";
    return new ScopeRecord(/* kind */ value, this.block, this.upper, this.variableScope, this.last, this.firstVariable);
  }

  is(kind: ScopeKind): boolean {
    return (this.kind & 255) === kind;
  }

  isStrict(): boolean {
    return (this.kind & IS_STRICT) !== 0;
  }
}

class VariableRecord implements Value {
  constructor(
    readonly name: Name,
    readonly text: Bytes,
    readonly scope: u32,
    readonly flags: u32,
    /** Its definitions are `firstDefinition..endDefinition`, without those whose name isn't in the tree. */
    readonly firstDefinition: u32,
    readonly endDefinition: u32,
    /** The settings ESLint puts on it, if it's a global. */
    readonly settings: u32,
    /** A list of the start offsets of the `/* global * /` comments that list it. */
    readonly comments: u32,
  ) {}

  withSettings(value: u32): VariableRecord {
    "use inline";
    return new VariableRecord(
      this.name,
      this.text,
      this.scope,
      this.flags,
      this.firstDefinition,
      this.endDefinition,
      /* settings */ value,
      this.comments,
    );
  }

  withComments(value: u32): VariableRecord {
    "use inline";
    return new VariableRecord(
      this.name,
      this.text,
      this.scope,
      this.flags,
      this.firstDefinition,
      this.endDefinition,
      this.settings,
      /* comments */ value,
    );
  }

  withFlags(value: u32): VariableRecord {
    "use inline";
    return new VariableRecord(
      this.name,
      this.text,
      this.scope,
      /* flags */ value,
      this.firstDefinition,
      this.endDefinition,
      this.settings,
      this.comments,
    );
  }
}

class DefinitionRecord implements Value {
  constructor(
    readonly kind: u32,
    readonly name: u32,
    readonly node: u32,
    readonly parent: u32,
    readonly index: u32,
    readonly flags: u32,
    /**
     * The `VariableDeclaration`'s `kind`, numbered from 1 in the order `var`, `let`, `const`, `using`, `await using`.
     * 0 for `null`.
     */
    readonly declarationKind: u32,
  ) {}

  withFlags(value: u32): DefinitionRecord {
    "use inline";
    return new DefinitionRecord(this.kind, this.name, this.node, this.parent, this.index, /* flags */ value, this.declarationKind);
  }

  withIndex(value: u32): DefinitionRecord {
    "use inline";
    return new DefinitionRecord(this.kind, this.name, this.node, this.parent, /* index */ value, this.flags, this.declarationKind);
  }

  withDeclarationKind(value: u32): DefinitionRecord {
    "use inline";
    return new DefinitionRecord(this.kind, this.name, this.node, this.parent, this.index, this.flags, /* declarationKind */ value);
  }

  withNode(value: u32): DefinitionRecord {
    "use inline";
    return new DefinitionRecord(this.kind, this.name, /* node */ value, this.parent, this.index, this.flags, this.declarationKind);
  }

  withParent(value: u32): DefinitionRecord {
    "use inline";
    return new DefinitionRecord(this.kind, this.name, this.node, /* parent */ value, this.index, this.flags, this.declarationKind);
  }
}

class ReferenceRecord implements Value {
  constructor(
    readonly identifier: u32,
    /** The node at which the scope manager creates it. That's the identifier, except for JSX's implicit use of `React`. */
    readonly createdAt: u32,
    readonly flags: u32,
    readonly unwrapJsdocCasts: u32,
    readonly variable: u32,
    readonly from: u32,
    /** typescript-eslint's `maybeImplicitGlobal.node`. */
    readonly assigning: u32,
    readonly name: Bytes,
  ) {}

  withVariable(value: u32): ReferenceRecord {
    "use inline";
    return new ReferenceRecord(
      this.identifier,
      this.createdAt,
      this.flags,
      this.unwrapJsdocCasts,
      /* variable */ value,
      this.from,
      this.assigning,
      this.name,
    );
  }

  withFlags(value: u32): ReferenceRecord {
    "use inline";
    return new ReferenceRecord(
      this.identifier,
      this.createdAt,
      /* flags */ value,
      this.unwrapJsdocCasts,
      this.variable,
      this.from,
      this.assigning,
      this.name,
    );
  }
}

/** The numbered ESTree. */
class Tree implements Value {
  constructor(
    readonly nodes: Lasting<VNode[]>,
    readonly types: Bytes,
    readonly parents: Lasting<u32[]>,
    /** The last node inside each node, or the node itself. */
    readonly last: Pinned<Vec<u32>>,
  ) {}

  static new(numbered: Pinned<Numbered>): Tree {
    const parents = numbered.parents.all();
    const end = parents.length;
    const last = pinned(new Vec<u32>());
    last.reserve(end);
    for (let item = 0; item < end; item++) last.push(item);
    const parentsEnd = parents.length;
    for (let id = parentsEnd - 1; id >= 1; id--) {
      const parent = parents[id];
      last.room[parent] = Math.max(last.room[parent], last.room[id]);
    }
    return new Tree(numbered.nodes.all(), numbered.types.bytes(), parents, last);
  }

  nodeType(id: u32): NodeType | null {
    "use inline";
    if (id >= this.types.length) return null;
    const at = this.types[id];
    return at < NODE_TYPE_ALL.length ? NODE_TYPE_ALL[at] : null;
  }

  is(id: u32, nodeType: NodeType): boolean {
    "use inline";
    return this.nodeType(id) === nodeType;
  }

  /** `NONE` for the `Program`. */
  parent(id: u32): u32 {
    "use inline";
    if (id === 0) return NONE;
    return id < this.parents.length ? this.parents[id] : NONE;
  }

  withLast(id: u32): u32 {
    "use inline";
    return id < this.last.length ? this.last.room[id] : NONE;
  }

  /** The node that follows `id` and everything inside it. */
  after(id: u32): u32 {
    "use inline";
    return (this.withLast(id) + 1) >>> 0;
  }

  /** `id` or its closest ancestor whose type is in `types`. */
  closest(id: u32, types: Lasting<NodeType[]>): u32 {
    let found: u32 = id;
    for (;;) {
      const nodeType = this.nodeType(found);
      if (nodeType === null) break;
      if (types.includes(nodeType)) return found;
      found = this.parent(found);
    }
    return NONE;
  }

  field(id: u32, field: Field): LintValue {
    "use inline";
    return id < this.nodes.length ? this.nodes[id].field(field) : { kind: ValueKind.Undefined };
  }

  hasNode(id: u32, field: Field): boolean {
    "use inline";
    if (this.field(id, field).kind === ValueKind.Node) return true;
    return false;
  }

  /** `nodes[id][field].indexOf(nodes[item])` */
  indexIn(id: u32, field: Field, item: u32): u32 {
    const field2 = this.field(id, field);
    const item2 = item < this.nodes.length ? this.nodes[item] : null;
    if (field2.kind === ValueKind.Nodes && item2 !== null) {
      const indexOf = field2.value.copy().indexOf(item2);
      return indexOf !== null ? indexOf >>> 0 : NONE;
    }
    return NONE;
  }

  /** The first `JSXOpeningElement` or `JSXFragment` after `id`, or `id` if there is none. */
  firstJsxAfter(id: u32): u32 {
    const element = 146 as u8;
    const fragment = 145 as u8;
    const all = this.types;
    const count = all.length;
    const from = id + 1;
    let found: [u8, u32] | null = null;
    for (let i = from; i < count; i++) {
      const item = all[i];
      if (item === element || item === fragment) {
        found = [item, i];
        break;
      }
    }
    return found !== null ? found[1] : id;
  }

  /**
   * The members such as `a[b]` that a pattern or a `for-in` or `for-of` loop assigns to. Both scope managers visit
   * `b` first. typescript-eslint's `PatternVisitor` treats `a[b]!` and `a[b] as T` the same way, because it looks
   * through the wrappers around the member.
   */
  computedMembersInPatterns(): Vec<u32> {
    const member = 56;
    const all = this.types;
    const count = all.length;
    const vec = pinned(new Vec<u32>());
    for (let i = 0; i < count; i++) {
      if (all[i] !== member) continue;
      const parent = this.parent(i);
      let target: u32 = i;
      let parent2: u32 = parent;
      for (;;) {
        const nodeType = this.nodeType(parent2);
        if (!(
          nodeType !== null &&
          (nodeType === NodeType.TSNonNullExpression ||
            nodeType === NodeType.TSAsExpression ||
            nodeType === NodeType.TSSatisfiesExpression ||
            nodeType === NodeType.TSTypeAssertion)
        ))
          break;
        const next = this.parent(parent2);
        target = parent2;
        parent2 = next;
      }
      const nodeType = this.nodeType(parent2);
      const isTarget =
        (nodeType !== null && (nodeType === NodeType.ArrayPattern || nodeType === NodeType.RestElement)) ||
        (nodeType !== null &&
        (nodeType === NodeType.AssignmentPattern || nodeType === NodeType.ForInStatement || nodeType === NodeType.ForOfStatement)
          ? this.isField(parent2, Field.Left, target)
          : nodeType !== null &&
            nodeType === NodeType.Property &&
            this.is(this.parent(parent2), NodeType.ObjectPattern) &&
            this.isField(parent2, Field.Value, target));
      if (!isTarget) continue;
      const field = this.field(i, Field.Computed);
      if (!(field.kind === ValueKind.Bool && field.value)) continue;
      vec.push(i);
    }
    return vec.moved();
  }

  isField(id: u32, field: Field, item: u32): boolean {
    const field2 = this.field(id, field);
    const item2 = item < this.nodes.length ? this.nodes[item] : null;
    if (field2.kind === ValueKind.Node && item2 !== null) {
      const node = field2.value;
      if (node.equals(item2)) return true;
    }
    return false;
  }

  /**
   * `eslint-scope`'s `reference.partial`: `identifier` doesn't end up with `unwrapJsdocCasts` itself, only with
   * something extracted from it.
   */
  isPartialWrite(identifier: u32, unwrapJsdocCasts: u32): boolean {
    const identifierParent = this.parent(identifier);
    const writer = this.parent(unwrapJsdocCasts);
    // A default value is written to the whole left side.
    const nodeType = this.nodeType(writer);
    if (nodeType !== null && nodeType === NodeType.AssignmentPattern && this.isField(writer, Field.Right, unwrapJsdocCasts))
      return identifierParent !== writer;
    if (
      nodeType !== null &&
      (nodeType === NodeType.ForInStatement || nodeType === NodeType.ForOfStatement) &&
      this.isField(writer, Field.Right, unwrapJsdocCasts)
    )
      return true;
    const nodeType2 = this.nodeType(identifierParent);
    if (
      nodeType2 !== null &&
      (nodeType2 === NodeType.Property ||
        nodeType2 === NodeType.ArrayPattern ||
        nodeType2 === NodeType.RestElement ||
        nodeType2 === NodeType.AssignmentPattern)
    )
      return true;
    return false;
  }

  /** Fills in `node`, `parent`, `index` and the flags of a definition from its kind and its name. */
  complete(definition: Ref<DefinitionRecord>, isEspree: boolean): void {
    const name = definition.value.name;
    const nameParent = this.parent(name);
    let node: u32;
    let parent: u32;
    if (definition.value.kind === DeclarationKind.Variable) {
      const declarator = this.closest(name, [NodeType.VariableDeclarator]);
      node = declarator;
      parent = this.parent(declarator);
    } else if (definition.value.kind === DeclarationKind.Parameter) {
      node = this.closest(name, FUNCTION_TYPES);
      parent = NONE;
    } else if (definition.value.kind === DeclarationKind.CatchClause) {
      node = this.closest(name, [NodeType.CatchClause]);
      parent = NONE;
    } else if (definition.value.kind === DeclarationKind.ImportBinding) {
      if (this.is(nameParent, NodeType.TSImportEqualsDeclaration)) {
        node = nameParent;
        parent = nameParent;
      } else {
        node = nameParent;
        parent = this.parent(nameParent);
      }
    } else if (definition.value.kind === DeclarationKind.TsModuleName) {
      node = this.closest(nameParent, [NodeType.TSModuleDeclaration]);
      parent = NONE;
    } else {
      node = nameParent;
      parent = NONE;
    }
    const isParameter = definition.value.kind === DeclarationKind.Parameter;
    if (isEspree && definition.value.kind === DeclarationKind.Variable) {
      const next = this.indexIn(parent, Field.Declarations, node);
      definition.value = definition.value.withIndex(next);
      const field = this.field(parent, Field.Kind);
      let x: u32;
      switch (field.kind) {
        case ValueKind.Str:
          if (isText(field.value, "var")) {
            x = 1;
            break;
          }
          if (isText(field.value, "let")) {
            x = 2;
            break;
          }
          if (isText(field.value, "const")) {
            x = 3;
            break;
          }
          if (isText(field.value, "using")) {
            x = 4;
            break;
          }
          if (isText(field.value, "await using")) {
            x = 5;
            break;
          }
          x = 0;
          break;
        default:
          x = 0;
      }
      definition.value = definition.value.withDeclarationKind(x);
    }
    if (isParameter) {
      if (isEspree) {
        let parameter: u32 = name;
        while (parameter !== NONE && this.parent(parameter) !== node) parameter = this.parent(parameter);
        const next = this.indexIn(node, Field.Params, parameter);
        definition.value = definition.value.withIndex(next);
      }
      if (this.is(nameParent, NodeType.RestElement) && this.isField(nameParent, Field.Argument, name))
        definition.value = definition.value.withFlags((definition.value.flags | IS_REST) >>> 0);
    }
    definition.value = definition.value.withNode(node);
    definition.value = definition.value.withParent(parent);
  }
}

/** The node types that assign to a name without declaring it. */
const ASSIGNING_TYPES: Lasting<NodeType[]> = [NodeType.AssignmentExpression, NodeType.ForInStatement, NodeType.ForOfStatement];

const FUNCTION_TYPES: Lasting<NodeType[]> = [
  NodeType.FunctionDeclaration,
  NodeType.FunctionExpression,
  NodeType.ArrowFunctionExpression,
  NodeType.TSDeclareFunction,
  NodeType.TSEmptyBodyFunctionExpression,
  NodeType.TSFunctionType,
  NodeType.TSConstructorType,
  NodeType.TSCallSignatureDeclaration,
  NodeType.TSConstructSignatureDeclaration,
  NodeType.TSMethodSignature,
];

/** From `first` to `last`, both included. Empty if `first` is after `last`. */
class Run implements Value {
  constructor(
    readonly first: u32,
    readonly last: u32,
  ) {}
}

/** Items in source order, each attached to a node, that can be reordered. */
class Order implements Value {
  constructor(
    readonly nodeOf: Inline<Pinned<Vec<u32>>>,
    /** The items sorted by node. */
    readonly sorted: Inline<Pinned<Vec<u32>>>,
    /** Each item's position in `order`. */
    readonly orderPosition: Inline<Pinned<Vec<u32>>>,
    readonly order: Inline<Pinned<Vec<u32>>>,
    public hasMoved: boolean,
  ) {}

  static new(nodeOf: Pinned<Vec<u32>>, nodeCount: usize): Order {
    const end = nodeOf.length;
    const order = pinned(new Vec<u32>());
    order.reserve(end);
    for (let item = 0; item < end; item++) order.push(item);
    const sorted = pinned(orderByNode(nodeOf.all(), nodeCount));
    return new Order(nodeOf.moved(), sorted.moved(), order.clone(), order.moved(), /* hasMoved */ false);
  }

  /** The index of the first item in `sorted` whose node isn't before `id`. */
  lowerBound(this: Pinned<Order>, id: u32): usize {
    "use inline";
    return partitionPoint(this.sorted.room, 0, this.sorted.length, given => this.nodeOf.room[given] < id);
  }

  /** The positions of the items at the nodes in `runs`, if those positions are contiguous. */
  positions(this: Pinned<Order>, runs: Lasting<Run[]>): Run | null {
    let first: u32 = 0xffffffff;
    let last: u32 = 0;
    let found: u32 = 0;
    for (const run of runs) {
      if (run.first > run.last) continue;
      const stop = this.lowerBound(saturatingAddU32(run.last, 1));
      const from = Math.min(this.lowerBound(run.first), stop);
      for (let i = from; i < stop; i++) {
        const it = this.sorted.room[i];
        const at = this.orderPosition.room[it];
        first = Math.min(first, at);
        last = Math.max(last, at);
        found = (found + 1) >>> 0;
      }
    }
    return found > 0 && (last - first) >>> 0 === (found - 1) >>> 0 ? new Run(first, last) : null;
  }

  /** Moves the items at positions `before` behind the items at positions `after`, which directly follow them. */
  exchange(this: Pinned<Order>, before: Run | null, after: Run | null): void {
    if (!(before !== null && after !== null)) return;
    if ((before.last + 1) >>> 0 !== after.first) return;
    const from = before.first;
    const to = after.last + 1;
    rotate(this.order.room, from, to, (after.first - before.first) >>> 0);
    const beforeFrom = before.first;
    const end = after.last + 1;
    for (let at = beforeFrom; at < end; at++) this.orderPosition.room[this.order.room[at]] = at;
    this.hasMoved = true;
  }
}

/**
 * Returns the indices of `keys`, sorted by key. A key is a node number or `NONE`. The sort is stable. It's a
 * counting sort, so there are no comparisons and the code is small: a standard library sort costs several KB per type
 * and closure.
 */
function orderByNode(keys: Lasting<u32[]>, nodeCount: usize): Vec<u32> {
  const end = keys.length;
  const order = pinned(new Vec<u32>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  // A few keys aren't worth a pass over the nodes.
  if (keys.length <= 8) {
    const end = order.length;
    for (let end2 = 1; end2 < end; end2++) {
      let at: usize = end2;
      while (at > 0 && keys[order.room[at - 1]] > keys[order.room[at]]) {
        swap(order.room, at - 1, at);
        at--;
      }
    }
    return order.moved();
  }
  const starts = pinned(vecOf<u32>(filled<u32>(nodeCount + 2, 0)));
  for (const key of keys) {
    const at = Math.min(key, nodeCount) + 1;
    starts.room[at] = (starts.room[at] + 1) >>> 0;
  }
  const end2 = nodeCount + 1;
  for (let bucket = 0; bucket < end2; bucket++) {
    const at = bucket + 1;
    starts.room[at] = (starts.room[at] + starts.room[bucket]) >>> 0;
  }
  const count = keys.length;
  for (let i = 0; i < count; i++) {
    const key = keys[i];
    const at = Math.min(key, nodeCount);
    order.room[starts.room[at]] = i;
    starts.room[at] = (starts.room[at] + 1) >>> 0;
  }
  return order.moved();
}

/**
 * Puts references and scopes in the order typescript-eslint's scope manager visits them. It visits a type annotation
 * after the value, type arguments after the arguments, the type parameters of a function after its parameters, and
 * decorators last.
 */
class TypeScriptOrder implements Value {
  constructor(
    readonly tree: Tree,
    readonly orders: Inline<Lasting<Pinned<Order>[]>, 2>,
  ) {}

  /** Moves the items at the nodes `before` after the items at the nodes `after`. */
  exchange(this: Pinned<TypeScriptOrder>, before: Lasting<Run[]>, after: Lasting<Run[]>): void {
    "use inline";
    for (const order of this.orders) {
      const orderBefore = order.positions(before);
      const orderAfter = order.positions(after);
      order.exchange(orderBefore, orderAfter);
    }
  }

  /** Moves the nodes from `first` through `middle` after the rest up to `last`. */
  swap(this: Pinned<TypeScriptOrder>, first: u32, middle: u32, last: u32): void {
    const before = new Run(first, middle);
    const after = new Run((middle + 1) >>> 0, last);
    this.exchange([before], [after]);
  }

  /** The end of the last decorator that `id` starts with, or `id` if it has none. */
  decoratorsOf(this: Pinned<TypeScriptOrder>, id: u32): u32 {
    let end: u32 = id;
    while (end < this.tree.withLast(id) && this.tree.is((end + 1) >>> 0, NodeType.Decorator)) end = this.tree.withLast((end + 1) >>> 0);
    return end;
  }

  /** The type annotation of the pattern `id`, which is its last child. */
  annotationOf(this: Pinned<TypeScriptOrder>, id: u32): u32 | null {
    const child = (id + 1) >>> 0;
    const tree = this.tree;
    let child2: u32 = child;
    if (child2 > tree.withLast(id)) return null;
    while (tree.withLast(child2) < tree.withLast(id)) child2 = tree.after(child2);
    return tree.is(child2, NodeType.TSTypeAnnotation) ? child2 : null;
  }

  /** `isOfMethod`: a method's parameter decorators come before all the parameters. */
  parameter(this: Pinned<TypeScriptOrder>, id: u32, isOfMethod: boolean): void {
    const decorators = this.decoratorsOf(id);
    const tree = this.tree;
    if (tree.is(id, NodeType.TSParameterProperty)) {
      this.parameter((decorators + 1) >>> 0, isOfMethod);
    } else if (tree.is(id, NodeType.AssignmentPattern)) {
      const left = (decorators + 1) >>> 0;
      const annotation = this.annotationOf(left);
      if (annotation !== null) this.swap(annotation, tree.withLast(left), tree.withLast(id));
    }
    if (!isOfMethod) this.swap((id + 1) >>> 0, decorators, tree.withLast(id));
  }

  function(this: Pinned<TypeScriptOrder>, id: u32): void {
    const tree = this.tree;
    let child: u32 = tree.hasNode(id, Field.Id) ? tree.after((id + 1) >>> 0) : (id + 1) >>> 0;
    const typeParameters = tree.is(child, NodeType.TSTypeParameterDeclaration) ? child : null;
    if (typeParameters !== null) child = tree.after(child);
    let end: u32 = (child - 1) >>> 0;
    const nodeType = tree.nodeType(tree.parent(id));
    const isOfMethod = nodeType !== null && (nodeType === NodeType.MethodDefinition || nodeType === NodeType.TSAbstractMethodDefinition);
    const field = tree.field(id, Field.Params);
    const parameters = field.kind === ValueKind.Nodes ? field.value.copy().len() : 0;
    // The parameters so far, without their decorators.
    const undecorated = pinned(new Vec<Run>());
    for (let i = 0; i < parameters; i++) {
      this.parameter(child, isOfMethod);
      if (isOfMethod) {
        const decorators = this.decoratorsOf(child);
        const decorated: Run = new Run((child + 1) >>> 0, decorators);
        this.exchange(undecorated.all(), [decorated]);
        undecorated.push(new Run((decorators + 1) >>> 0, tree.withLast(child)));
      }
      end = tree.withLast(child);
      child = (end + 1) >>> 0;
    }
    if (tree.hasNode(id, Field.ReturnType)) end = tree.withLast(child);
    if (typeParameters !== null) this.swap(typeParameters, tree.withLast(typeParameters), end);
  }

  class(this: Pinned<TypeScriptOrder>, id: u32): void {
    const tree = this.tree;
    if (!tree.hasNode(id, Field.TypeParameters) || !tree.hasNode(id, Field.SuperClass)) return;
    let child: u32 = (this.decoratorsOf(id) + 1) >>> 0;
    if (tree.hasNode(id, Field.Id)) child = tree.after(child);
    this.swap(child, tree.withLast(child), tree.withLast(tree.after(child)));
  }

  member(this: Pinned<TypeScriptOrder>, id: u32): void {
    const decorators = this.decoratorsOf(id);
    const tree = this.tree;
    const key = (decorators + 1) >>> 0;
    const annotation = tree.after(key);
    const hasAnnotation = tree.withLast(key) < tree.withLast(id) && tree.is(annotation, NodeType.TSTypeAnnotation);
    if (!hasAnnotation) {
      this.swap((id + 1) >>> 0, decorators, tree.withLast(id));
      return;
    }
    this.swap(annotation, tree.withLast(annotation), tree.withLast(id));
    const decorated = new Run((id + 1) >>> 0, decorators);
    const key2 = new Run(key, tree.withLast(key));
    const value = new Run(tree.after(annotation), tree.withLast(id));
    this.exchange([decorated], [key2, value]);
  }

  run(this: Pinned<TypeScriptOrder>): void {
    const tree = this.tree;
    const end = tree.types.length >>> 0;
    for (let id = 0; id < end; id++) {
      const nodeType = tree.nodeType(id);
      if (!(nodeType !== null && tree.withLast(id) !== id)) continue;
      switch (nodeType) {
        case NodeType.VariableDeclarator: {
          const annotation = this.annotationOf((id + 1) >>> 0);
          if (annotation !== null) this.swap(annotation, tree.withLast((id + 1) >>> 0), tree.withLast(id));
          break;
        }
        case NodeType.FunctionDeclaration:
        case NodeType.FunctionExpression:
        case NodeType.ArrowFunctionExpression:
        case NodeType.TSDeclareFunction:
        case NodeType.TSEmptyBodyFunctionExpression:
          this.function(id);
          break;
        case NodeType.ClassDeclaration:
        case NodeType.ClassExpression:
          this.class(id);
          break;
        case NodeType.PropertyDefinition:
        case NodeType.AccessorProperty:
        case NodeType.TSAbstractPropertyDefinition:
        case NodeType.TSAbstractAccessorProperty:
        case NodeType.MethodDefinition:
        case NodeType.TSAbstractMethodDefinition:
          this.member(id);
          break;
        case NodeType.CallExpression:
        case NodeType.NewExpression:
        case NodeType.TaggedTemplateExpression: {
          const arguments_ = tree.after((id + 1) >>> 0);
          if (arguments_ <= tree.withLast(id) && tree.is(arguments_, NodeType.TSTypeParameterInstantiation))
            this.swap(arguments_, tree.withLast(arguments_), tree.withLast(id));
          break;
        }
        case NodeType.TSTypeAssertion:
        case NodeType.TSAsExpression: {
          // The type comes last, or first if the expression is an assignment target.
          const parent = tree.parent(id);
          const isTarget =
            (parent + 1) >>> 0 === id && (tree.is(parent, NodeType.AssignmentExpression) || tree.is(parent, NodeType.UpdateExpression));
          const first: Run = new Run((id + 1) >>> 0, tree.withLast((id + 1) >>> 0));
          const second: Run = new Run(tree.after((id + 1) >>> 0), tree.withLast(id));
          let expression: Run;
          let annotation: Run;
          if (nodeType === NodeType.TSAsExpression) {
            expression = first;
            annotation = second;
          } else {
            expression = second;
            annotation = first;
          }
          if (isTarget) this.exchange([expression], [annotation]);
          else this.exchange([annotation], [expression]);
          break;
        }
      }
    }
  }
}

/**
 * Groups `values` by the key at the same index, which is below `count` or `NONE`. Appends a list for
 * each key, with its values in their order, and returns the offsets of the lists.
 */
function group(keys: Lasting<u32[]>, values: Lasting<u32[]>, count: usize, lists: Pinned<Vec<u32>>): Vec<u32> {
  const lengths = pinned(vecOf<u32>(filled<u32>(count, 0)));
  for (const key of keys) {
    if (key === NONE) continue;
    lengths.room[key] = (lengths.room[key] + 1) >>> 0;
  }
  const offsets = pinned(vecOf<u32>(filled<u32>(count, 0)));
  const next = pinned(vecOf<u32>(filled<u32>(count, 0)));
  // Where the next value of each key goes.
  const all = lengths.all();
  for (let i = 0; i < all.length; i++) {
    const length = all[i];
    if (length <= 0) continue;
    offsets.room[i] = lists.length;
    next.room[i] = lists.length + 1;
    lists.push(length);
    lists.resize(lists.length + length, 0);
  }
  const count2 = Math.min(keys.length, values.length);
  for (let i = 0; i < count2; i++) {
    const key = keys[i];
    const value = values[i];
    if (key === NONE) continue;
    lists.room[next.room[key]] = value;
    next.room[key] = (next.room[key] + 1) >>> 0;
  }
  return offsets.moved();
}

/** A file's scope data while it's being built. */
class Builder implements Value {
  constructor(
    readonly tree: Tree,
    /** The scopes follow `eslint-scope`. Otherwise they follow typescript-eslint. */
    readonly isEspree: boolean,
    readonly isOxlint: boolean,
    readonly scopes: Inline<Pinned<Vec<ScopeRecord>>>,
    /** How many of `variables` the file declares. */
    public declared: u32,
    readonly variables: Inline<Pinned<Vec<VariableRecord>>>,
    readonly definitions: Inline<Pinned<Vec<DefinitionRecord>>>,
    readonly references: Inline<Pinned<Vec<ReferenceRecord>>>,
    /** For each global variable that's referenced but not declared: a reference to it, and its flags. */
    readonly referencedGlobals: Inline<Pinned<Vec<[u32, u32]>>>,
    /** Keyed by a class scope's index: the second variable for the class name. */
    readonly innerClassNames: Inline<Pinned<HashMap<u32, u32, typeof ManualsOfU32>>>,
    /** For each scope: the list of the variables in `scope.taints`. */
    readonly taints: Inline<Pinned<Vec<u32>>>,
    readonly lists: Inline<Pinned<Vec<u32>>>,
  ) {}

  /** Collects the scopes, variables, definitions and references from `semantic`. */
  collect(this: Pinned<Builder>, file: File): void {
    const all = this.tree.nodes;
    const count = all.length;
    const map = pinned(HashMap.default2<VNode, u32, typeof OfVNode>(OfVNode));
    for (let i = 0; i < count; i++) {
      const k = all[i];
      map.insert(k, i);
    }
    const indexOf2 = pinned(vecOf<u32>(filled<u32>(symbolKeyLimit(file), NONE)));
    // Indexed by `Symbol.key`: the variable's index.
    // With an oxlint config, `semantic` builds a module's scopes for every file, and `Scope.isStrict`
    // treats the file as a module. A plugin has to see what oxlint shows it: a script's top level is in the global
    // scope, and a CommonJS file's top level is in a function scope, which has `arguments`.
    const fileOxlintSourceType = file.language.isOxlint ? sourceType(file) : null;
    const isNotModule = fileOxlintSourceType !== null && fileOxlintSourceType !== SourceType.Module;
    const isScript = fileOxlintSourceType === SourceType.Script;
    const isCommonjs = fileOxlintSourceType === SourceType.CommonJs;
    // The module scope is the second scope, and a script doesn't have it.
    let fileArguments: u32 = NONE;
    const knownStrict = pinned(new Vec<boolean | null>());
    const end = scopeTree(file).scopes.length;
    for (let i = 0; i < end; i++) {
      const scope = Scope.new(file, i);
      const isTop = scope.kind() === ScopeKind.Module;
      const index = isScript && isTop ? 0 : this.scopes.length;
      // The directive is in the function.
      const isStrict =
        !(isNotModule && isCommonjs && scope.kind() === ScopeKind.Global) &&
        (isNotModule ? isStrictForOxlint(scope, knownStrict) : scope.isStrict());
      const kind = isCommonjs && isTop ? ScopeKind.Function : scope.kind();
      if (!(isScript && isTop)) {
        const x = kind | (bitOf(isStrict) * IS_STRICT);
        const node = block(scope);
        const x2: u32 | null = node !== null ? map.get(node) : null;
        const x3 = x2 !== null ? x2 : NONE;
        const scope2 = scope.parent();
        const upper = scope2 !== null ? (scope2.id - bitOf(isScript && scope2.id > 0)) >>> 0 : null;
        const scope3 = scope.variableScope();
        this.scopes.push(
          new ScopeRecord(
            /* kind */ x,
            /* block */ x3,
            upper,
            (scope3.id - bitOf(isScript && scope3.id > 0)) >>> 0,
            /* last */ index,
            /* firstVariable */ this.variables.length,
          ),
        );
      }
      if (hasFileLevelArguments(file, scope)) {
        fileArguments = this.variables.length;
        const firstDefinition = this.definitions.length;
        this.variables.push(
          new VariableRecord(
            { kind: NameKind.Arguments },
            /* text */ letters("arguments"),
            /* scope */ index,
            /* flags */ IS_VALUE | IS_ARGUMENTS,
            firstDefinition,
            /* endDefinition */ firstDefinition,
            /* settings */ 0,
            /* comments */ 0,
          ),
        );
      }
      const scopeFile = scope.file;
      const [from, end2]: [usize, usize] = variables(scopeFile).rangeOfScope(scope.id);
      for (let i2 = from; i2 < end2; i2++) {
        const symbol = SemanticSymbol.at(scopeFile, i2 >>> 0);
        const at = symbol.index;
        if (at < indexOf2.length) indexOf2.room[at] = this.variables.length;
        const flags =
          (bitOf(symbol.isTypeVariable()) * IS_TYPE) |
          (bitOf(symbol.isValueVariable()) * IS_VALUE) |
          (bitOf(symbol.isMarkedUsed()) * IS_USED) |
          (bitOf(symbol.isMarkedExported()) * IS_EXPORTED) |
          (bitOf(symbol.isImplicitArguments()) * IS_ARGUMENTS);
        const firstDefinition = this.definitions.length;
        const file = symbol.file;
        const variable = symbol.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        for (const decl of decls) {
          const declaration = newDeclaration(file, decl);
          const declarationKind = declarationKind_586(declaration);
          if (declarationKind !== null) {
            const node = scopesNameOf(declaration);
            const x: u32 | null = node !== null ? map.get(node) : null;
            this.definitions.push(
              new DefinitionRecord(
                declarationKind,
                /* name */ x !== null ? x : NONE,
                /* node */ NONE,
                /* parent */ NONE,
                /* index */ NONE,
                /* flags */ 0,
                /* declarationKind */ 0,
              ),
            );
          }
        }
        const firstName = firstDefinition < this.definitions.length ? this.definitions.room[firstDefinition] : null;
        const isImplicitArguments = symbol.isImplicitArguments();
        this.variables.push(
          new VariableRecord(
            isImplicitArguments ? { kind: NameKind.Arguments } : { kind: NameKind.Node, value: firstName !== null ? firstName.name : NONE },
            /* text */ symbol.getName().bytes(),
            /* scope */ index,
            flags,
            firstDefinition,
            /* endDefinition */ this.definitions.length,
            /* settings */ 0,
            /* comments */ 0,
          ),
        );
      }
    }
    this.declared = this.variables.length;
    const end2 = this.scopes.length;
    for (let index = end2 - 1; index >= 1; index--) {
      const scope = this.scopes.room[index];
      if (scope.upper !== null) {
        const last = scope.last;
        const upper = scope.upper;
        this.scopes.room[upper] = this.scopes.room[upper].withLast(Math.max(this.scopes.room[upper].last, last));
      }
    }
    // The references still to be added, sorted by `createdAt`.
    const late = pinned(new VecDeque<ReferenceRecord>(this.referencesToConst(), 0));
    let isFirstToConst: boolean = true as boolean;
    const seen = pinned(HashSet.default2<SemaAtom, typeof AtomOfU32>(AtomOfU32));
    const visitingOrder = referenceList(file).getVisitingOrder();
    const list = referenceList(file).all.all();
    const listEnd = list.length;
    for (let i = 0; i < listEnd; i++) {
      const reference = new Reference(file, list[i < visitingOrder.length ? visitingOrder[i] : i]);
      // A rule can't see a reference whose identifier isn't in the tree.
      const node = scopesIdentifier(reference);
      const x: u32 | null = node !== null ? map.get(node) : null;
      const identifier = x !== null ? x : NONE;
      if (identifier === NONE) continue;
      for (;;) {
        const it = late.popFrontIf(it => it.value.createdAt < identifier);
        if (it === null) break;
        const ref = new Ref<boolean>(isFirstToConst);
        this.addLate(it, ref);
        isFirstToConst = ref.value;
      }
      // oxlint matches globals by name. See `addOxlintGlobals`.
      const global = this.isOxlint ? null : reference.global();
      if (global !== null && seen.insert(reference.getName().atom)) {
        const flags =
          (bitOf(global.isType) * IS_TYPE) |
          (bitOf(global.isValue) * IS_VALUE) |
          (bitOf(global.isExported) * (IS_USED | IS_EXPORTED)) |
          (bitOf(global.isWritable) * IS_WRITABLE) |
          (bitOf(global.isInLib) * IS_IN_LIB) |
          (bitOf(!global.isOnlyInLib) * IS_CONFIGURED);
        this.referencedGlobals.push([this.references.length, flags]);
      }
      const writeExpr = reference.writeExpr();
      const node2 = writeExpr !== null ? expression(writeExpr) : null;
      const x2: u32 | null = node2 !== null ? map.get(node2) : null;
      const unwrapJsdocCasts = x2 !== null ? x2 : NONE;
      const isPartial =
        this.isEspree && (reference.flags() & REFERENCE_FLAGS_WRITE) !== 0 && this.tree.isPartialWrite(identifier, unwrapJsdocCasts);
      const scope = reference.scope();
      const from = (scope.id - bitOf(isScript && scope.id > 0)) >>> 0;
      const [assigning, implicitGlobal]: [u32, u32] = this.maybeImplicitGlobal(identifier, reference.flags(), from);
      const createdAt = reference.isJsxPragma() ? this.tree.firstJsxAfter(identifier) : identifier;
      const flags = (reference.flags() | (bitOf(global !== null) * TO_GLOBAL) | (bitOf(isPartial) * IS_PARTIAL) | implicitGlobal) >>> 0;
      const it = reference.symbol();
      let variable: u32;
      if (it !== null) {
        const at = it.index;
        variable = at < indexOf2.length ? indexOf2.room[at] : NONE;
      } else {
        if (it === null && isText(reference.getName().bytes(), "arguments")) {
          // In a function it has a symbol.
          variable = fileArguments;
        } else {
          variable = NONE;
        }
      }
      const record: ReferenceRecord = new ReferenceRecord(
        identifier,
        createdAt,
        flags,
        unwrapJsdocCasts,
        variable,
        from,
        assigning,
        reference.getName().bytes(),
      );
      if (record.createdAt === identifier) {
        this.references.push(record);
      } else {
        const fromHead = late.head;
        late.all.insert(
          late.head + partitionPoint(late.all.room, fromHead, late.all.length, it => it.createdAt < record.createdAt),
          record,
        );
      }
    }
    for (const it of late.all.splitOff(late.head).all()) {
      const ref = new Ref<boolean>(isFirstToConst);
      this.addLate(it, ref);
      isFirstToConst = ref.value;
    }
  }

  /**
   * typescript-eslint's `reference.maybeImplicitGlobal`. Returns its `node`, or else the flag to add. It's an object
   * where a plain assignment outside strict code can create a variable, and `null` for other plain writes and for
   * references that can refer to a type.
   */
  maybeImplicitGlobal(this: Pinned<Builder>, identifier: u32, flags: ReferenceFlags, from: u32): [u32, u32] {
    if (this.isEspree) return [NONE, 0];
    if ((flags & REFERENCE_FLAGS_TYPE) === REFERENCE_FLAGS_TYPE) return [NONE, HAS_NULL_IMPLICIT_GLOBAL];
    if ((flags & REFERENCE_FLAGS_WRITE) !== REFERENCE_FLAGS_WRITE || (flags & REFERENCE_FLAGS_READ) !== 0) return [NONE, 0];
    if ((flags & REFERENCE_FLAGS_INIT) === REFERENCE_FLAGS_INIT || this.scopes.room[from].isStrict())
      return [NONE, HAS_NULL_IMPLICIT_GLOBAL];
    return [this.tree.closest(identifier, ASSIGNING_TYPES), 0];
  }

  /**
   * In typescript-eslint, the `const` in `x as const` is a reference to a type named `const`, which it defines along
   * with the libraries.
   */
  referencesToConst(this: Pinned<Builder>): Vec<ReferenceRecord> {
    const found = pinned(new Vec<ReferenceRecord>());
    if (this.isEspree) return found.moved();
    // Keyed by block: the innermost scope.
    let byBlock: Pinned<HashMap<u32, u32, typeof ManualsOfU32>> | null = null;
    const reference = 122;
    const all = this.tree.types;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      if (all[i] !== reference) continue;
      const identifier = (i + 1) >>> 0;
      const isConst =
        this.tree.is(identifier, NodeType.Identifier) &&
        identifier < this.tree.nodes.length &&
        holdsFor(this.tree.nodes[identifier], it => isText(slice(it.file(), it.span()), "const"));
      if (!isConst) continue;
      if (byBlock === null) {
        const scopeRecords = this.scopes.all();
        const count = scopeRecords.length;
        const map = pinned(HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32));
        for (let i2 = 0; i2 < count; i2++) {
          const k = scopeRecords[i2].block;
          map.insert(k, i2);
        }
        byBlock = map;
      }
      const byBlock2 = byBlock;
      let node: u32 = i;
      while (node !== NONE) {
        if (byBlock2.has(node)) break;
        node = this.tree.parent(node);
      }
      const flags = REFERENCE_FLAGS_READ | REFERENCE_FLAGS_TYPE | TO_GLOBAL | HAS_NULL_IMPLICIT_GLOBAL;
      const finish = byBlock2.find(node);
      found.push(
        new ReferenceRecord(
          identifier,
          /* createdAt */ identifier,
          flags,
          /* unwrapJsdocCasts */ NONE,
          /* variable */ NONE,
          /* from */ finish !== null ? byBlock2.rows.values.room[finish] : 0,
          /* assigning */ NONE,
          /* name */ letters("const"),
        ),
      );
    }
    return found.moved();
  }

  addLate(this: Pinned<Builder>, reference: ReferenceRecord, isFirstToConst: Ref<boolean>): void {
    const isToConst = (reference.flags & TO_GLOBAL) !== 0;
    if (isToConst) {
      const old = isFirstToConst.value;
      isFirstToConst.value = false;
      if (old) {
        const flags = IS_TYPE | IS_IN_LIB;
        this.referencedGlobals.push([this.references.length, flags]);
      }
    }
    this.references.push(reference);
  }

  /** Puts the references in the order the scope manager creates them. Returns `scopeManager.scopes` in its order. */
  orderAsVisited(this: Pinned<Builder>): Vec<u32> {
    const members = pinned(this.tree.computedMembersInPatterns());
    if (this.isEspree && members.length === 0) {
      const end = this.scopes.length;
      const all = pinned(new Vec<u32>());
      all.reserve(end);
      for (let item = 0; item < end; item++) all.push(item);
      return all.moved();
    }
    const nodeCount = this.tree.nodes.length;
    const createdAt = mappedList<ReferenceRecord, u32>(this.references.all(), item => item.createdAt);
    const references = pinned(Order.new(createdAt, nodeCount));
    const scopes = pinned(
      Order.new(
        mappedList<ScopeRecord, u32>(this.scopes.all(), item => item.block),
        nodeCount,
      ),
    );
    const order = pinned(new TypeScriptOrder(this.tree, [references, scopes]));
    for (const id of members.all()) order.swap((id + 1) >>> 0, this.tree.withLast((id + 1) >>> 0), this.tree.withLast(id));
    if (!this.isEspree) order.run();
    if (references.hasMoved) {
      const list = mappedList<u32, ReferenceRecord>(references.order.all(), item => this.references.room[item]);
      this.references.become(list);
      const all = this.referencedGlobals.all();
      for (let i = 0; i < all.length; i++) all[i] = [references.orderPosition.room[all[i][0]], all[i][1]];
    }
    return scopes.order.moved();
  }

  /** The variables below this index are the ones the file declares. */
  declaredEnd(this: Pinned<Builder>): u32 {
    "use inline";
    return (this.declared + (this.innerClassNames.rows.keys.length >>> 0)) >>> 0;
  }

  contains(this: Pinned<Builder>, scope: u32, inner: u32): boolean {
    "use inline";
    return scope <= inner && inner <= this.scopes.room[scope].last;
  }

  /**
   * A class declaration has a second variable for its name, in its own scope. Inside the class, the name refers to
   * that one.
   */
  addInnerClassNames(this: Pinned<Builder>): void {
    // Keyed by a class declaration's `id`: its scope.
    const all = this.scopes.all();
    const count = all.length;
    const map = pinned(HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32));
    for (let i = 0; i < count; i++) {
      const scope = all[i];
      if (!(scope.is(ScopeKind.Class) && this.tree.is(scope.block, NodeType.ClassDeclaration))) continue;
      if (!this.tree.hasNode(scope.block, Field.Id)) continue;
      const k = this.className(scope.block);
      map.insert(k, i);
    }
    if (map.rows.keys.length === 0) return;
    // Keyed by the variable outside the class: the scopes of the classes that declare it.
    const outer = pinned(HashMap.default2<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>(ManualsOfU32));
    const end = this.declared;
    for (let variable = 0; variable < end; variable++) {
      const record = this.variables.room[variable];
      const { text, firstDefinition: from, endDefinition: to } = record;
      for (let definition = from; definition < to; definition++) {
        const definition2 = this.definitions.room[definition];
        const { kind, name } = definition2;
        const scope = map.lookUp(name);
        if (scope === undefined) continue;
        if (kind !== 3) continue;
        const firstDefinition = this.definitions.length;
        this.definitions.push(
          new DefinitionRecord(kind, name, /* node */ NONE, /* parent */ NONE, /* index */ NONE, /* flags */ 0, /* declarationKind */ 0),
        );
        this.innerClassNames.insert(scope, this.variables.length);
        this.variables.push(
          new VariableRecord(
            { kind: NameKind.Node, value: name },
            text,
            scope,
            /* flags */ IS_TYPE | IS_VALUE,
            firstDefinition,
            /* endDefinition */ firstDefinition + 1,
            /* settings */ 0,
            /* comments */ 0,
          ),
        );
        const x = outer.getOrInsertWith(variable, () => new Vec<u32>());
        x.push(scope);
      }
    }
    const end2 = this.references.length;
    for (let at = 0; at < end2; at++) {
      const reference = this.references.room[at];
      const { variable, from } = reference;
      const finish = outer.lookUp(variable);
      const all: Lasting<Pinned<Vec<u32>>[]> = finish !== undefined ? [finish] : [];
      const vec = pinned(new Vec<u32>());
      for (const part of all) {
        for (const item of part.all()) vec.push(item);
      }
      const vecAll = vec.all();
      let found: u32 | null = null;
      for (let i = vecAll.length - 1; i >= 0; i--) {
        const item = vecAll[i];
        if (this.contains(item, from)) {
          found = item;
          break;
        }
      }
      const scope = found;
      if (scope !== null) {
        const inner = this.innerClassNames.get(scope);
        if (inner !== null) this.references.room[at] = this.references.room[at].withVariable(inner);
      }
    }
  }

  /** The `id` of the class `block`, which comes after its decorators. */
  className(this: Pinned<Builder>, block: u32): u32 {
    let id: u32 = (block + 1) >>> 0;
    while (this.tree.is(id, NodeType.Decorator)) id = this.tree.after(id);
    return id;
  }

  completeDefinitions(this: Pinned<Builder>): void {
    for (const variable of this.variables.all()) {
      const lacksParent = this.isEspree && this.scopes.room[variable.scope].is(ScopeKind.Class);
      const { firstDefinition: from, endDefinition: end } = variable;
      for (let at = from; at < end; at++) {
        if (this.definitions.room[at].name === NONE) continue;
        const ref = new Ref<DefinitionRecord>(this.definitions.room[at]);
        this.tree.complete(ref, this.isEspree);
        this.definitions.room[at] = ref.value;
        if (lacksParent && this.definitions.room[at].kind === 3)
          this.definitions.room[at] = this.definitions.room[at].withFlags((this.definitions.room[at].flags | LACKS_PARENT) >>> 0);
      }
    }
  }

  /** Puts `scope.variables` of a scope other than the global one into `variables`. */
  variablesOf(this: Pinned<Builder>, scope: u32, variables: Pinned<Vec<u32>>): void {
    const record = this.scopes.room[scope];
    const at = scope + 1;
    const end = at < this.scopes.length ? this.scopes.room[at].firstVariable : this.declared;
    const inner = this.innerClassNames.get(scope);
    variables.length = 0;
    const all: Lasting<u32[]> = inner !== null ? [inner] : [];
    const from = record.firstVariable;
    variables.add(all);
    for (let item = from; item < end; item++) variables.push(item);
    // A function has its `arguments` before anything is declared in it, and oxlint treats a CommonJS file as a
    // function.
    if (this.isOxlint && record.block === 0) {
      const all = variables.all();
      const at = positionFrom(0, all.length, i => isText(this.variables.room[all[i]].text, "arguments"));
      if (at !== null) {
        const to = at + 1;
        rotate(variables.room, 0, to, to - 1);
      }
    }
    // typescript-eslint visits a function's type parameters after its parameters.
    const hasTypeParameters = !this.isEspree && record.is(ScopeKind.Function) && this.tree.hasNode(record.block, Field.TypeParameters);
    if (!hasTypeParameters) return;
    const typeParameters = this.typeParametersOf(record.block);
    sortSliceByCachedKey<u32, i32>(
      variables.all(),
      given => {
        const variable = this.variables.room[given];
        const at = variable.firstDefinition;
        const first = at < this.definitions.length ? this.definitions.room[at] : null;
        const { firstDefinition: from2, endDefinition: end } = variable;
        let declaredAt: u32 | null = null;
        for (let item = from2; item < end; item++) {
          if (this.definitions.room[item].name === NONE) continue;
          declaredAt = item;
          break;
        }
        if ((variable.flags & IS_ARGUMENTS) !== 0) return 0;
        if (first !== null && first.kind === DeclarationKind.Parameter) return 1;
        if (
          first !== null &&
          first.kind === DeclarationKind.Type &&
          declaredAt !== null &&
          this.tree.parent(this.definitions.room[declaredAt].node) === typeParameters
        )
          return 2;
        return 3;
      },
      i32Cmp,
    );
  }

  /** The `typeParameters` of the function `block`, which come after its `id`. */
  typeParametersOf(this: Pinned<Builder>, block: u32): u32 {
    if (this.tree.hasNode(block, Field.Id)) return this.tree.after((block + 1) >>> 0);
    return (block + 1) >>> 0;
  }

  /**
   * ESLint's `addDeclaredGlobals`. Adds the globals that the file doesn't declare to `variables`, the global scope's
   * variables. These are the TypeScript library globals that the file refers to, the config's globals and those from
   * `/* global * /` comments. Resolves the references to them.
   */
  addGlobals(
    this: Pinned<Builder>,
    file: File,
    offsets: Utf16OffsetTable,
    configured: ConfiguredGlobals,
    variables: Pinned<Vec<u32>>,
  ): void {
    if (this.isOxlint) {
      this.addOxlintGlobals(configured, variables);
      return;
    }
    // Each name's variable so far. Configured names are found by index, so a file only hashes the names that it
    // mentions.
    const named = pinned(new GlobalNames(configured, vecOf<u32>(filled<u32>(configured.list.length, NONE)), HashMap.default2(OfBytes4)));
    for (const variable of variables.all()) {
      const index = named.configured.withIndexOf(this.variables.room[variable].text);
      let x: Aim<u32>;
      if (index !== null) {
        x = oneOf<u32>(named.byConfiguredIndex.room, index);
      } else {
        const entry = named.others.entry(this.variables.room[variable].text);
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf<u32>(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, NONE);
          x = oneOf<u32>(it.rows.values.room, at);
        }
      }
      aim<u32>(x, variable);
    }
    // The flags of the referenced globals, found the same way.
    const flagsOf2 = pinned(new GlobalNames(configured, vecOf<u32>(filled<u32>(configured.list.length, 0)), HashMap.default2(OfBytes4)));
    const all = this.referencedGlobals.all();
    for (const [reference, flags] of all) {
      const index = flagsOf2.configured.withIndexOf(this.references.room[reference].name);
      let x: Aim<u32>;
      if (index !== null) {
        x = oneOf<u32>(flagsOf2.byConfiguredIndex.room, index);
      } else {
        const entry = flagsOf2.others.entry(this.references.room[reference].name);
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf<u32>(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, NONE);
          x = oneOf<u32>(it.rows.values.room, at);
        }
      }
      aim<u32>(x, flags);
    }
    const commentOf = pinned(vecOf<Pinned<CommentGlobal> | null>(filled<Pinned<CommentGlobal> | null>(configured.list.length, null)));
    for (const item of globalsInComments(file)) {
      const index = configured.withIndexOf(item.name);
      if (index !== null) commentOf.room[index] = item as Pinned<CommentGlobal> | null;
    }
    const endDefinition = this.definitions.length;
    const variables2 = this.variables;
    const define = (slot: Aim<u32>, text: Bytes, name: Name, flags: u32): u32 => {
      if (aimed<u32>(slot) === NONE) {
        aim<u32>(slot, variables2.length);
        variables.push(aimed<u32>(slot));
        variables2.push(
          new VariableRecord(
            name,
            text,
            /* scope */ 0,
            flags,
            /* firstDefinition */ endDefinition,
            endDefinition,
            /* settings */ 0,
            /* comments */ 0,
          ),
        );
      }
      return aimed<u32>(slot);
    };
    const settings = pinned(roomy<GlobalSetting>(configured.list.length));
    const all2 = this.referencedGlobals.all();
    for (const [reference, flags] of all2) {
      if ((flags & IS_CONFIGURED) === 0) {
        const reference2 = this.references.room[reference];
        const { identifier, name } = reference2;
        const index = named.configured.withIndexOf(name);
        let x: Aim<u32>;
        if (index !== null) {
          x = oneOf<u32>(named.byConfiguredIndex.room, index);
        } else {
          const entry = named.others.entry(name);
          if (entry.kind === EntryKind.Occupied) {
            const it = entry.value;
            const at = it.at;
            x = oneOf<u32>(it.rows.values.room, at);
          } else {
            const it = entry.value;
            const at = it.rows.add(it.hash, it.key, NONE);
            x = oneOf<u32>(it.rows.values.room, at);
          }
        }
        settings.push(
          new GlobalSetting(define(x, name, { kind: NameKind.Node, value: identifier }, flags), settingBits(Global.Readonly), 0),
        );
      }
    }
    const lists = this.lists;
    const bytess = configured.list.all();
    for (let index = 0; index < bytess.length; index++) {
      const [name, implicit] = bytess[index];
      const comment = commentOf.room[index];
      const setting = comment !== null ? comment.setting : implicit;
      if (setting === Global.Off) continue;
      const flags = (flagsOf2.byConfiguredIndex.room[index] | configured.libFlags.room[index]) >>> 0;
      const variable = define(
        oneOf<u32>(named.byConfiguredIndex.room, index),
        name,
        { kind: NameKind.Configured, value: index >>> 0 },
        flags,
      );
      const bits =
        (settingBits(implicit) |
          IS_LISTED |
          (bitOf((setting as Global) === Global.Writable) * IS_WRITEABLE) |
          (bitOf(comment !== null) * IS_EXPLICIT)) >>>
        0;
      let comments: u32;
      if (comment !== null) {
        const comments2 = comment.comments.all();
        comments = pushList(lists, mappedList<Span, u32>(comments2, item => offsets.toUtf16(item.start)).all());
      } else {
        comments = 0;
      }
      settings.push(new GlobalSetting(variable, bits, comments));
    }
    // ESLint 8 counts the variables that `/* eslint-env */` comments define as configured globals.
    const globals = globalsOfEnvironmentsInComments(file).all();
    for (const [name, implicit] of globals) {
      const comment = globalInComments(file, name);
      const setting = comment !== null ? comment.setting : implicit;
      if (configured.withIndexOf(name) !== null || setting === Global.Off) continue;
      const units = mappedList<u16, u32>(wtf8ToUtf16(name).all(), item => item);
      const unitsName: Name = { kind: NameKind.Units, value: pushList(lists, units.all()) };
      const flags = flagsOf2.get(name) ?? 0;
      const index = named.configured.withIndexOf(name);
      let x: Aim<u32>;
      if (index !== null) {
        x = oneOf<u32>(named.byConfiguredIndex.room, index);
      } else {
        const entry = named.others.entry(name);
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf<u32>(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, NONE);
          x = oneOf<u32>(it.rows.values.room, at);
        }
      }
      const variable = define(x, name, unitsName, flags);
      const bits =
        (settingBits(implicit) |
          IS_LISTED |
          (bitOf((setting as Global) === Global.Writable) * IS_WRITEABLE) |
          (bitOf(comment !== null) * IS_EXPLICIT)) >>>
        0;
      let comments: u32;
      if (comment !== null) {
        const comments2 = comment.comments.all();
        comments = pushList(lists, mappedList<Span, u32>(comments2, item => offsets.toUtf16(item.start)).all());
      } else {
        comments = 0;
      }
      settings.push(new GlobalSetting(variable, bits, comments));
    }
    for (const item of globalsInComments(file)) {
      const isConfigured = configured.withIndexOf(item.name) !== null || globalOfEnvironmentInComments(file, item.name) !== null;
      if (isConfigured || item.setting === Global.Off) continue;
      const span = item.comments.length > 0 ? nameInGlobalComment(file, item.comments.room[0], item.name) : Span.new(0, 0);
      const comments = item.comments.all();
      const units = mappedList<Span, u32>(comments, item => offsets.toUtf16(item.start));
      const comments2 = pushList(lists, units.all());
      const text = offsets.toUtf16(span.start);
      const offsetsText = offsets.toUtf16(span.end);
      const name: Name = { kind: NameKind.Text, value: pushList(lists, [text, offsetsText]) };
      const flags = flagsOf2.get(item.name) ?? 0;
      const index = named.configured.withIndexOf(item.name);
      let x: Aim<u32>;
      if (index !== null) {
        x = oneOf<u32>(named.byConfiguredIndex.room, index);
      } else {
        const entry = named.others.entry(item.name);
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf<u32>(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, NONE);
          x = oneOf<u32>(it.rows.values.room, at);
        }
      }
      settings.push(
        new GlobalSetting(
          define(x, item.name, name, flags),
          SETTING_UNDEFINED | IS_LISTED | IS_EXPLICIT | (bitOf((item.setting as Global) === Global.Writable) * IS_WRITEABLE),
          comments2,
        ),
      );
    }
    const referenceRecords = this.references.all();
    for (let i = 0; i < referenceRecords.length; i++) {
      if (referenceRecords[i].variable === NONE && (referenceRecords[i].flags & TO_GLOBAL) !== 0) {
        const next = named.get(referenceRecords[i].name) ?? NONE;
        referenceRecords[i] = referenceRecords[i].withVariable(next);
      }
    }
    for (const it of settings.all()) {
      const at = it.variable;
      this.variables.room[at] = this.variables.room[at].withSettings((it.bits | HAS_SETTING) >>> 0);
      this.variables.room[at] = this.variables.room[at].withComments(it.comments);
    }
  }

  /**
   * oxlint's `addGlobals`. typescript-eslint has no libraries there, so the only thing it defines by itself is
   * `const`, before the file's declarations. oxlint defines the entries of `configured`, and comments don't change
   * them. Then it resolves what's left over in the global scope by name only, so a type reference can resolve to a
   * value.
   */
  addOxlintGlobals(this: Pinned<Builder>, configured: ConfiguredGlobals, variables: Pinned<Vec<u32>>): void {
    const named = pinned(new GlobalNames(configured, vecOf(filled(configured.list.length, NONE)), HashMap.default2(OfBytes4)));
    for (const variable of variables.all()) {
      const index = named.configured.withIndexOf(this.variables.room[variable].text);
      let x: Aim<u32>;
      if (index !== null) {
        x = oneOf(named.byConfiguredIndex.room, index);
      } else {
        const entry = named.others.entry(this.variables.room[variable].text);
        if (entry.kind === EntryKind.Occupied) {
          const it = entry.value;
          const at = it.at;
          x = oneOf(it.rows.values.room, at);
        } else {
          const it = entry.value;
          const at = it.rows.add(it.hash, it.key, NONE);
          x = oneOf(it.rows.values.room, at);
        }
      }
      aim<u32>(x, variable);
    }
    const endDefinition = this.definitions.length;
    const units = "const".charCodeAt(0);
    const units2 = "const".charCodeAt(1);
    const units3 = "const".charCodeAt(2);
    const units4 = "const".charCodeAt(3);
    const units5 = "const".charCodeAt(4);
    const name: Name = { kind: NameKind.Units, value: pushList(this.lists, [units, units2, units3, units4, units5]) };
    const forConst = this.variables.length;
    let record: VariableRecord = new VariableRecord(
      name,
      /* text */ letters("const"),
      /* scope */ 0,
      /* flags */ IS_TYPE | IS_IN_LIB,
      /* firstDefinition */ endDefinition,
      endDefinition,
      /* settings */ 0,
      /* comments */ 0,
    );
    record = record.withSettings((settingBits(Global.Readonly) | HAS_SETTING) >>> 0);
    this.variables.push(record);
    variables.insert(0, forConst);
    const index = named.configured.withIndexOf(letters("const"));
    let x: Aim<u32>;
    if (index !== null) {
      x = oneOf(named.byConfiguredIndex.room, index);
    } else {
      const entry = named.others.entry(letters("const"));
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        x = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, NONE);
        x = oneOf(it.rows.values.room, at);
      }
    }
    aim<u32>(x, forConst);
    const bytess = configured.list.all();
    for (let index = 0; index < bytess.length; index++) {
      const [name, setting] = bytess[index];
      if (setting === Global.Off) continue;
      if (named.byConfiguredIndex.room[index] === NONE) {
        named.byConfiguredIndex.room[index] = this.variables.length;
        variables.push(named.byConfiguredIndex.room[index]);
        this.variables.push(
          new VariableRecord(
            { kind: NameKind.Configured, value: index >>> 0 },
            /* text */ name,
            /* scope */ 0,
            /* flags */ 0,
            /* firstDefinition */ endDefinition,
            endDefinition,
            /* settings */ 0,
            /* comments */ 0,
          ),
        );
      }
      const at = named.byConfiguredIndex.room[index];
      this.variables.room[at] = this.variables.room[at].withSettings(
        (settingBits(setting) | IS_LISTED | HAS_SETTING | (bitOf((setting as Global) === Global.Writable) * IS_WRITEABLE)) >>> 0,
      );
    }
    const referenceRecords = this.references.all();
    for (let i = 0; i < referenceRecords.length; i++) {
      if (referenceRecords[i].variable === NONE) {
        const variable = named.get(referenceRecords[i].name);
        if (variable !== null && variable !== NONE) {
          referenceRecords[i] = referenceRecords[i].withVariable(variable);
          referenceRecords[i] = referenceRecords[i].withFlags((referenceRecords[i].flags | TO_GLOBAL) >>> 0);
        }
      }
    }
  }

  /** typescript-eslint's `variable.isTypeVariable` or `isValueVariable` for a variable without definitions. */
  accepts(this: Pinned<Builder>, variable: u32, flag: u32): boolean {
    "use inline";
    const flags = this.variables.room[variable].flags;
    return (flags & IS_IN_LIB) === 0 || (flags & flag) !== 0;
  }

  /** Every variable's `variable.references`. */
  referencesByVariable(this: Pinned<Builder>): Vec<u32> {
    // A reference that only resolves to a declared variable by name isn't in that variable's references. With
    // oxlint it is.
    const declaredEnd = this.isOxlint ? 0 : this.declaredEnd();
    const all = this.references.all();
    const keys = mappedList<ReferenceRecord, u32>(all, item =>
      (item.flags & TO_GLOBAL) !== 0 && item.variable < declaredEnd ? NONE : item.variable,
    );
    const end = keys.length;
    const vec = pinned(new Vec<u32>());
    vec.reserve(end);
    for (let item = 0; item < end; item++) vec.push(item);
    let values = vec;
    // A scope resolves its references when it ends, in the order it received them. It receives an inner scope's
    // references when that scope ends. JSX's implicit use of `React` goes straight to the scope that declares
    // `React`, so it gets there before the references of the scopes that are still open.
    const referenceRecords = this.references.all();
    const count = referenceRecords.length;
    const forJsx = pinned(new Vec<[ReferenceRecord, u32]>());
    for (let i = 0; i < count; i++) {
      const it = referenceRecords[i];
      if (it.createdAt === it.identifier) continue;
      forJsx.push([it, i]);
    }
    const lastIn = pinned(vecOf<u32>(filled<u32>(this.scopes.length * bitOf(forJsx.length !== 0), 0)));
    // For each scope: the last reference created before it ends.
    if (forJsx.length !== 0) {
      const referenceRecords = this.references.all();
      const count = referenceRecords.length;
      for (let i = 0; i < count; i++) {
        const reference = referenceRecords[i];
        lastIn.room[reference.from] = i;
      }
      const end = this.scopes.length;
      for (let index = end - 1; index >= 1; index--) {
        const upper = this.scopes.room[index].upper;
        if (upper !== null) lastIn.room[upper] = Math.max(lastIn.room[upper], lastIn.room[index]);
      }
    }
    const forJsxReferenceRecords = forJsx.all();
    for (const [forJsx, index] of forJsxReferenceRecords) {
      const home = forJsx.from;
      const timeOf2 = (it: u32): u32 => {
        const reference = this.references.room[it];
        if (reference.variable !== forJsx.variable) return 0;
        let scope: u32 = reference.from;
        for (;;) {
          const upper = this.scopes.room[scope].upper;
          if (!(upper !== null && scope !== home)) break;
          if (upper === home) {
            // A scope that contains the JSX ends later, whether or not it has another reference.
            const block = this.scopes.room[scope].block;
            const isOpen = forJsx.createdAt >= block && forJsx.createdAt <= this.tree.withLast(block);
            const last = Math.max(lastIn.room[scope], index * bitOf(isOpen));
            return ((Math.imul(2, last) >>> 0) + 1) >>> 0;
          }
          scope = upper;
        }
        return Math.imul(2, it) >>> 0;
      };
      sortIndices(values.all(), (a, b) => {
        return orderOf(timeOf2(a), timeOf2(b));
      });
    }
    if (!this.isEspree) {
      // typescript-eslint resolves a reference if the libraries allow that use of the name. `Promise` is only a
      // type in the first library that has it. ESLint resolves the rest afterwards. oxlint has no libraries.
      const all = values.all();
      const yes = pinned(new Vec<u32>());
      const no = pinned(new Vec<u32>());
      for (const item of all) {
        const reference = this.references.room[item];
        if (
          (reference.flags & TO_GLOBAL) === 0 ||
          (!this.isOxlint &&
            (reference.variable === NONE ||
              ((reference.flags & REFERENCE_FLAGS_TYPE) !== 0 && this.accepts(reference.variable, IS_TYPE)) ||
              ((reference.flags & REFERENCE_FLAGS_VALUE) !== 0 && this.accepts(reference.variable, IS_VALUE))))
        ) {
          yes.push(item);
        } else {
          no.push(item);
        }
      }
      const keys = pinned(new Vec<u32>());
      keys.add(yes.all());
      keys.add(no.all());
      values = keys;
    }
    const keys2 = mappedList<u32, u32>(values.all(), item => keys.room[item]);
    return group(keys2.all(), values.all(), this.variables.length, this.lists);
  }

  /** Every scope's `scope.through`. */
  through(this: Pinned<Builder>): Vec<u32> {
    const keys = pinned(new Vec<u32>());
    const values = pinned(new Vec<u32>());
    // The references that leave a `with` statement, where a name's meaning can't be known.
    const tainted = pinned(new Vec<u32>());
    const all = this.references.all();
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const reference = all[i];
      const isToGlobal = (reference.flags & TO_GLOBAL) !== 0;
      // The scope where it resolves. It passes through every scope from its own up to that one.
      const home = isToGlobal ? null : reference.variable < this.variables.length ? this.variables.room[reference.variable].scope : null;
      let next: u32 | null = reference.from;
      for (;;) {
        if (!(next !== null && (home === null || !this.contains(next, home)))) break;
        if (next !== 0 || !isToGlobal) {
          keys.push(next);
          values.push(i);
        }
        if (this.scopes.room[next].is(ScopeKind.With) && !(tainted.length > 0 && tainted.room[tainted.length - 1] === i)) tainted.push(i);
        next = this.scopes.room[next].upper;
      }
    }
    // `eslint-scope` adds a variable to `taints` when it resolves the first such reference to it.
    const homes = pinned(new Vec<u32>());
    const taintedVariables = pinned(new Vec<u32>());
    for (const index of tainted.all()) {
      this.references.room[index] = this.references.room[index].withFlags((this.references.room[index].flags | IS_TAINTED) >>> 0);
      if ((this.references.room[index].flags & TO_GLOBAL) === 0) {
        const at = this.references.room[index].variable;
        if (at < this.variables.length && (this.variables.room[at].flags & IS_TAINTED_VARIABLE) === 0) {
          this.variables.room[at] = this.variables.room[at].withFlags((this.variables.room[at].flags | IS_TAINTED_VARIABLE) >>> 0);
          homes.push(this.variables.room[at].scope);
          taintedVariables.push(this.references.room[index].variable);
        }
      }
    }
    const scopeCount = this.scopes.length;
    this.taints.become(group(homes.all(), taintedVariables.all(), scopeCount, this.lists));
    return group(keys.all(), values.all(), scopeCount, this.lists);
  }

  /**
   * The variables that sloppy-mode assignments create. Each is a list of pairs: the identifier that's assigned to
   * and the assigning node. `through` is the global scope's `through`.
   */
  implicitGlobals(this: Pinned<Builder>, through: u32): ImplicitGlobals {
    const length = this.lists.room[through];
    const through2 = pinned(vecCopied(subarray(this.lists.room, through + 1, through + 1 + length)));
    const retained = pinned(this.implicitGlobalsAmong(vecOf(through2.all()).all()));
    // `eslint-scope` also creates one for a global from the config. ESLint removes it from `globalScope.implicit`
    // again, but `getDeclaredVariables()` still finds it.
    // typescript-eslint doesn't create one for a name that the file declares in the global scope.
    const declaredEnd = this.isOxlint ? this.declaredEnd() : 0;
    const end = this.references.length;
    const toGlobals = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      const reference = this.references.room[item];
      if (!((reference.flags & TO_GLOBAL) !== 0 && reference.variable >= declaredEnd)) continue;
      toGlobals.push(item);
    }
    const removed = pinned(this.implicitGlobalsAmong(vecOf(toGlobals.all()).all()));
    const retainedCount = retained.length;
    const all = retained.all();
    const removedAll = removed.all();
    const lists = pinned(new Vec<u32>());
    lists.add(all);
    lists.add(removedAll);
    return new ImplicitGlobals(lists, retainedCount);
  }

  implicitGlobalsAmong(this: Pinned<Builder>, references: Lasting<u32[]>): Vec<u32> {
    const byName = pinned(HashMap.default2<Bytes, usize, typeof OfBytes4>(OfBytes4));
    const variables = pinned(new Vec<Pinned<Vec<u32>>>());
    for (const reference of references) {
      const reference2 = this.references.room[reference];
      const onlyWrites = (reference2.flags & 3) === REFERENCE_FLAGS_WRITE;
      const isInit = (reference2.flags & REFERENCE_FLAGS_INIT) !== 0;
      if (!onlyWrites || isInit || this.scopes.room[reference2.from].isStrict()) continue;
      const at = byName.getOrInsertWith(reference2.name, () => {
        variables.push(new Vec<u32>());

        return variables.length - 1;
      });
      variables.room[at].pushAll(reference2.identifier, this.tree.closest(reference2.identifier, ASSIGNING_TYPES));
    }
    const all = variables.all();
    const vec = pinned(new Vec<u32>());
    vec.reserve(all.length);
    for (const item of all) vec.push(pushList(this.lists, item.all()));
    return vec.moved();
  }

  /**
   * `variable.stack`: every reference that `eslint-scope` itself resolved comes from the function that declares the
   * variable. ESLint resolves the references to the globals that it adds, and doesn't touch `stack`.
   */
  setStack(this: Pinned<Builder>): void {
    const all = this.variables.all();
    for (let i = 0; i < all.length; i++) all[i] = all[i].withFlags((all[i].flags | IS_STACK) >>> 0);
    for (const reference of this.references.all()) {
      if ((reference.flags & TO_GLOBAL) !== 0) continue;
      const at = reference.variable;
      if (
        at < this.variables.length &&
        this.scopes.room[reference.from].variableScope !== this.scopes.room[this.variables.room[at].scope].variableScope
      )
        this.variables.room[at] = this.variables.room[at].withFlags((this.variables.room[at].flags & ~IS_STACK) >>> 0);
    }
  }

  /** Sets `HAS_THIS` and `HAS_ARGUMENTS`. */
  findThisAndArguments(this: Pinned<Builder>): void {
    // Keyed by block: the innermost scope that `this` can belong to.
    const byBlock = pinned(HashMap.default2<u32, usize, typeof ManualsOfU32>(ManualsOfU32));
    const all = this.scopes.all();
    for (let index = 0; index < all.length; index++) {
      if (all[index].variableScope === index) byBlock.insert(all[index].block, index);
      if (all[index].is(ScopeKind.Function) && !this.tree.is(all[index].block, NodeType.ArrowFunctionExpression))
        all[index] = all[index].withKind((all[index].kind | HAS_ARGUMENTS) >>> 0);
    }
    const this_ = 47;
    const types = this.tree.types;
    const count = types.length;
    for (let i = 0; i < count; i++) {
      if (types[i] !== this_) continue;
      let node: u32 = i;
      while (node !== NONE) {
        const scope = byBlock.lookUp(node);
        if (scope !== undefined) {
          this.scopes.room[scope] = this.scopes.room[scope].withKind((this.scopes.room[scope].kind | HAS_THIS) >>> 0);
          break;
        }
        node = this.tree.parent(node);
      }
    }
  }

  shapeOf(this: Pinned<Builder>, variable: VariableRecord): u32 {
    const isLib = !this.isEspree && (variable.flags & IS_IN_LIB) !== 0;
    return (
      (bitOf((variable.settings & HAS_SETTING) !== 0 && !isLib) * SHAPE_GLOBAL) |
      (bitOf(isLib) * SHAPE_LIB) |
      (bitOf(this.isEspree && (variable.flags & IS_USED) !== 0) * SHAPE_USED) |
      (bitOf((variable.flags & IS_EXPORTED) !== 0) * SHAPE_EXPORTED)
    );
  }

  /**
   * Builds a map from `keys`, which are nodes, and the values at the same indices. The nodes are ordered by first
   * occurrence.
   */
  mapOf(this: Pinned<Builder>, keys: Lasting<u32[]>, values: Lasting<u32[]>): u32 {
    const listsByNode = pinned(group(keys, values, this.tree.types.length, this.lists));
    const pairs = pinned(new Vec<u32>());
    for (const node of keys) {
      if (node === NONE) continue;
      const list = listsByNode.room[node];
      listsByNode.room[node] = 0;
      if (list !== 0) pairs.pushAll(node, list);
    }
    return pushList(this.lists, pairs.all());
  }

  /** Maps a scope's block to the scopes that have it, in the order of `listed`. */
  nodeToScope(this: Pinned<Builder>, listed: Lasting<u32[]>): u32 {
    "use inline";
    const blocks = mappedList<u32, u32>(listed, item => this.scopes.room[item].block);
    return this.mapOf(blocks.all(), listed);
  }

  /** Maps a definition's `node` and `parent` to the variables that have such a definition. */
  declaredVariables(this: Pinned<Builder>, listed: Lasting<u32[]>, variables: Lasting<u32[]>, implicit: Lasting<u32[]>): u32 {
    // The name, `node`, `parent` and variable of every definition. `eslint-scope` adds a variable to a node's list
    // when it reaches a definition.
    const definitions = pinned(new Vec<[u32, u32, u32, u32]>());
    for (const scope of listed) {
      const at = variables[scope];
      const from = at + 1;
      const to = from + this.lists.room[at];
      for (let i = from; i < to; i++) {
        const variable = this.lists.room[i];
        const fromFirstDefinition = this.variables.room[variable].firstDefinition;
        const end = this.variables.room[variable].endDefinition;
        for (let definition = fromFirstDefinition; definition < end; definition++) {
          if (this.definitions.room[definition].name === NONE) continue;
          const it = this.definitions.room[definition];
          definitions.push([it.name, it.node, it.parent, variable]);
        }
      }
    }
    const nodeCount = this.tree.nodes.length;
    const items = definitions.all();
    const names = pinned(new Vec<u32>());
    names.reserve(items.length);
    for (const item of items) names.push(item[0]);
    const order = orderByNode(names.all(), nodeCount).all();
    const sorted = mappedList<u32, [u32, u32, u32, u32]>(order, item => items[item]);
    copyOver(items, 0, sorted.all());
    // It creates the implicit globals last, in assignment order.
    const firstImplicit = definitions.length;
    const from = this.variables.length;
    const count = implicit.length;
    for (let i = 0; i < count; i++) {
      const variable = from + i;
      const pairs = implicit[i];
      const from2 = pairs + 1;
      const to = from2 + this.lists.room[pairs];
      const length = to - from2;
      const units = subarray(this.lists.room, from2, to);
      const count2 = Math.trunc(length / 2);
      for (let i2 = 0; i2 < count2; i2++) {
        const x = [units[i2 * 2], units[i2 * 2 + 1]];
        definitions.push([x[0], x[1], NONE, variable]);
      }
    }
    const items2 = subarray(definitions.room, firstImplicit, definitions.length);
    const names2 = pinned(new Vec<u32>());
    names2.reserve(items2.length);
    for (const item of items2) names2.push(item[0]);
    const orderByNode2 = orderByNode(names2.all(), nodeCount).all();
    const sorted2 = mappedList<u32, [u32, u32, u32, u32]>(orderByNode2, item => items2[item]);
    copyOver(items2, 0, sorted2.all());
    const keys = pinned(new Vec<u32>());
    const values = pinned(new Vec<u32>());
    const seen = pinned(HashSet.default2<[u32, u32], typeof OfU32AndU323>(OfU32AndU323));
    const all = definitions.all();
    for (const [, node, parent, variable] of all) {
      for (const node2 of [node, parent] as const) {
        if (node2 !== NONE && seen.insert([node2, variable])) {
          keys.push(node2);
          values.push(variable);
        }
      }
    }
    return this.mapOf(keys.all(), values.all());
  }
}

/**
 * typescript-eslint's `scope.isStrict` in a file that isn't a module. `known` caches the results by scope id, so each
 * scope is examined once.
 */
function isStrictForOxlint(scope: Scope, known: Pinned<Vec<boolean | null>>): boolean {
  const unresolved = pinned(new Vec<usize>());
  let isStrict: boolean = false;
  const iterator = pinned(scope.chain());
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const id = it.id;
    const found = id < known.length ? known.room[id] : undefined;
    if (found !== undefined && found !== null) {
      isStrict = found;
      break;
    }
    unresolved.push(id);
    const kind = it.kind();
    let isTypescriptScope: boolean;
    switch (kind) {
      case ScopeKind.ConditionalType:
      case ScopeKind.FunctionType:
      case ScopeKind.MappedType:
      case ScopeKind.TsEnum:
      case ScopeKind.TsModule:
      case ScopeKind.Type:
        isTypescriptScope = true;
        break;
      default:
        isTypescriptScope = false;
    }
    if (isTypescriptScope || makesStrict(it)) {
      isStrict = true;
      break;
    }
  }
  for (const id of unresolved.all()) {
    if (known.length <= id) known.resize(id + 1, null);
    known.room[id] = isStrict;
  }
  return isStrict;
}

/**
 * True if `scope` is the top level of a CommonJS file under oxlint. oxlint treats it as a function, so it gets an
 * `arguments` variable. A `var arguments` is that same variable.
 */
function hasFileLevelArguments(file: File, scope: Scope): boolean {
  let holds: boolean = scope.kind() === ScopeKind.Module && file.language.isOxlint && sourceType(file) === SourceType.CommonJs;
  if (holds) {
    const file = scope.file;
    const [from, end]: [usize, usize] = variables(file).rangeOfScope(scope.id);
    holds = !anyFrom(from, end, i => {
      return isText(
        SemanticSymbol.at(file, i >>> 0)
          .getName()
          .bytes(),
        "arguments",
      );
    });
  }
  return holds;
}

/** The settings ESLint puts on a global-scope variable. */
class GlobalSetting implements Value {
  constructor(
    readonly variable: u32,
    readonly bits: u32,
    /** A list of the start offsets of the `/* global * /` comments that list it. */
    readonly comments: u32,
  ) {}
}

/** ESLint's `configGlobals`. */
export class ConfiguredGlobals implements Value {
  constructor(
    /** In key order. */
    readonly list: Pinned<Vec<[Bytes, Global]>>,
    readonly indexOf: Pinned<HashMap<Bytes, usize, typeof OfBytes2>>,
    /** For each: `IS_IN_LIB` with `IS_TYPE` and `IS_VALUE` if a TypeScript library defines it too. */
    readonly libFlags: Pinned<Vec<u32>>,
  ) {}

  /** `libs` is what TypeScript's libraries define: the name, whether it's a type, whether it's a value. */
  static new(list: Pinned<Vec<[Bytes, Global]>>): ConfiguredGlobals {
    const all = list.all();
    const count = all.length;
    const map = pinned(HashMap.default2<Bytes, usize, typeof OfBytes2>(OfBytes2));
    for (let i = 0; i < count; i++) {
      const k = kept(all[i][0]);
      map.insert(k, i);
    }
    const libFlags = pinned(vecOf<u32>(filled<u32>(list.length, 0)));
    const none = pinned(new Vec<[Bytes, boolean, boolean]>());
    const bytess = none.all();
    for (const [name, isType, isValue] of bytess) {
      const index = map.lookUp(name);
      if (index !== undefined) {
        libFlags.room[index] = IS_IN_LIB | (bitOf(isType) * IS_TYPE) | (bitOf(isValue) * IS_VALUE);
      }
    }
    return new ConfiguredGlobals(list, map, libFlags);
  }

  withIndexOf(name: Bytes): usize | null {
    return this.indexOf.get(name);
  }
}

/** Maps each global variable's name to a number. */
class GlobalNames implements Value {
  constructor(
    readonly configured: ConfiguredGlobals,
    /** Indexed by a configured global's index. */
    readonly byConfiguredIndex: Inline<Pinned<Vec<u32>>>,
    readonly others: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes4>>>,
  ) {}

  get(this: Pinned<GlobalNames>, name: Bytes): u32 | null {
    const index = this.configured.withIndexOf(name);
    if (index !== null) return this.byConfiguredIndex.room[index];
    return this.others.get(name);
  }
}

function settingBits(setting: Global): u32 {
  "use inline";
  switch (setting) {
    case Global.Readonly:
      return 0;
    case Global.Writable:
      return 1;
    default:
      return 2;
  }
}

/** See `Builder.implicitGlobals`. */
class ImplicitGlobals implements Value {
  constructor(
    readonly lists: Pinned<Vec<u32>>,
    /** How many of them are in `globalScope.implicit`. They come first. */
    readonly retainedCount: u32,
  ) {}
}

/** Appends the message. `configured` is ESLint's `configGlobals`, in key order. */
export function write(
  file: File,
  offsets: Utf16OffsetTable,
  numbered: Pinned<Numbered>,
  configured: ConfiguredGlobals,
  out: Pinned<Buf>,
): void {
  // oxlint's own rules see oxc's scopes.
  using scopes = pinned(withEslintScopes(file));
  const builder = pinned(
    new Builder(
      Tree.new(numbered),
      dialectOf(file) === Dialect.Espree,
      file.language.isOxlint,
      /* scopes */ new Vec<ScopeRecord>(),
      /* declared */ 0,
      /* variables */ new Vec<VariableRecord>(),
      /* definitions */ new Vec<DefinitionRecord>(),
      /* references */ new Vec<ReferenceRecord>(),
      /* referencedGlobals */ new Vec<[u32, u32]>(),
      /* innerClassNames */ HashMap.default2(ManualsOfU32),
      /* taints */ new Vec<u32>(),
      /* lists */ vecOf<u32>([0]),
    ),
  );
  builder.collect(file);
  const listed = pinned(builder.orderAsVisited());
  builder.addInnerClassNames();
  builder.completeDefinitions();
  const endOfGlobal = 1 < builder.scopes.length ? builder.scopes.room[1].firstVariable : builder.declared;
  const globalVariables = pinned(new Vec<u32>());
  globalVariables.reserve(endOfGlobal);
  for (let item = 0; item < endOfGlobal; item++) globalVariables.push(item);
  builder.addGlobals(file, offsets, configured, globalVariables);
  builder.setStack();
  if (builder.isEspree) builder.findThisAndArguments();
  const uppers = mappedList<u32, u32>(listed.all(), item => builder.scopes.room[item].upper ?? NONE);
  const scopeCount = builder.scopes.length;
  const childScopes = pinned(group(uppers.all(), listed.all(), scopeCount, builder.lists));
  const fromMappedList = mappedList<ReferenceRecord, u32>(builder.references.all(), item => item.from);
  const end = fromMappedList.length;
  const indices = pinned(new Vec<u32>());
  indices.reserve(end);
  for (let item = 0; item < end; item++) indices.push(item);
  const referencesByScope = pinned(group(fromMappedList.all(), indices.all(), scopeCount, builder.lists));
  const referencesByVariable = pinned(builder.referencesByVariable());
  const through = pinned(builder.through());
  const implicit = builder.implicitGlobals(through.length > 0 ? through.room[0] : 0);
  // The list being built.
  const variablesByScope = pinned(new Vec<u32>());
  variablesByScope.reserve(scopeCount);
  for (let i = 0; i < scopeCount; i++) {
    if (i !== 0) builder.variablesOf(i, globalVariables);
    variablesByScope.push(pushList(builder.lists, globalVariables.all()));
  }
  const nodeToScope = builder.nodeToScope(listed.all());
  const declaredVariables = builder.declaredVariables(listed.all(), variablesByScope.all(), implicit.lists.all());
  const listed2 = pushList(builder.lists, listed.all());
  const words = pinned(
    roomy<u32>(
      9 * scopeCount +
        8 * builder.variables.length +
        7 * builder.definitions.length +
        6 * builder.references.length +
        implicit.lists.length,
    ),
  );
  const scopeRecords = builder.scopes.all();
  const count = scopeRecords.length;
  for (let i = 0; i < count; i++) {
    const scope = scopeRecords[i];
    words.pushAll(
      scope.kind,
      scope.block,
      scope.upper ?? NONE,
      scope.variableScope,
      builder.taints.room[i],
      childScopes.room[i],
      variablesByScope.room[i],
      referencesByScope.room[i],
      through.room[i],
    );
  }
  const variableRecords = builder.variables.all();
  const all = referencesByVariable.all();
  const count2 = Math.min(variableRecords.length, all.length);
  for (let i = 0; i < count2; i++) {
    const variable = variableRecords[i];
    const references = all[i];
    globalVariables.length = 0;
    const { firstDefinition: from, endDefinition: end } = variable;
    for (let item = from; item < end; item++) {
      if (builder.definitions.room[item].name === NONE) continue;
      globalVariables.push(item);
    }
    const definitions = pushList(builder.lists, globalVariables.all());
    // A quoted name isn't an identifier.
    let kept = 0;
    for (let i2 = 0; i2 < globalVariables.length; i2++) {
      globalVariables.room[i2] = builder.definitions.room[globalVariables.room[i2]].name;
      if (!builder.tree.is(globalVariables.room[i2], NodeType.Literal)) swap(globalVariables.room, kept++, i2);
    }
    globalVariables.length = kept;
    const identifiers = pushList(builder.lists, globalVariables.all());
    words.pushAll(
      nameWord(variable.name),
      variable.scope,
      variable.flags,
      definitions,
      references,
      identifiers,
      (variable.settings | (builder.shapeOf(variable) << 8)) >>> 0,
      variable.comments,
    );
  }
  for (const it of builder.definitions.all()) words.pushAll(it.kind, it.name, it.node, it.parent, it.index, it.flags, it.declarationKind);
  for (const it of builder.references.all()) {
    words.pushAll(it.identifier, it.flags, it.unwrapJsdocCasts, it.variable, it.from, it.assigning);
  }
  words.add(implicit.lists.all());
  const header: Lasting<u32[]> = [
    scopeCount,
    builder.declared,
    builder.variables.length,
    builder.definitions.length,
    builder.references.length,
    implicit.lists.length,
    builder.lists.length,
    listed2,
    nodeToScope,
    declaredVariables,
    implicit.retainedCount,
  ];
  wireWords(out, header);
  wireWords(out, words.all());
  wireWords(out, builder.lists.all());
}

/** Sets ESLint's `variable.eslintUsed` for the variables at `indices`, which are sorted. */
export function markUsed(file: File, indices: Lasting<u32[]>): void {
  let indices2 = indices;
  if (indices2.length === 0) return;
  using scopes = pinned(withEslintScopes(file));
  let index: u32 = 0;
  const end = scopeTree(file).scopes.length;
  for (let i = 0; i < end; i++) {
    const scope = Scope.new(file, i);
    // It's counted, but it isn't a symbol.
    if (hasFileLevelArguments(file, scope)) {
      const left = indices2;
      let x: u32 | null;
      if (left.length > 0 && left[0] === index) {
        indices2 = subarray(left, 1);
        x = left[0];
      } else {
        x = null;
      }
      index = (index + 1) >>> 0;
    }
    const scopeFile = scope.file;
    const [from, end2]: [usize, usize] = variables(scopeFile).rangeOfScope(scope.id);
    for (let i2 = from; i2 < end2; i2++) {
      const symbol = SemanticSymbol.at(scopeFile, i2 >>> 0);
      const left = indices2;
      if (left.length > 0 && left[0] === index) {
        indices2 = subarray(left, 1);
        if (left[0] !== null) symbol.markUsed();
      }
      index = (index + 1) >>> 0;
    }
  }
}
