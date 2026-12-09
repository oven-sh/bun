"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { Utf16Index } from "./wtf8.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";

const TY_TABLE: Inline<Lasting<NodeType[]>, 24> = [0, 1, 2, 3, 4, 5, 5, 5, 6, 7, 8, 9, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];

export function getAlternativesOfData(data: Data): Run {
  switch (data.kind) {
    case DataKind.Pattern:
    case DataKind.Group:
    case DataKind.CapturingGroup:
    case DataKind.Lookaround:
    case DataKind.ClassStringDisjunction:
      return data.alternatives;
    default:
      unreachable();
  }
}

export function getElementsOfData(data: Data): Run {
  switch (data.kind) {
    case DataKind.Alternative:
    case DataKind.CharacterClass:
    case DataKind.StringAlternative:
      return data.elements;
    default:
      unreachable();
  }
}

export function withAddOfData(data: Data, value: u32): Data {
  switch (data.kind) {
    case DataKind.Modifiers:
      return { kind: DataKind.Modifiers, add: value, remove: data.remove };
    default:
      unreachable();
  }
}

export function withAlternativesOfData(data: Data, value: Run): Data {
  switch (data.kind) {
    case DataKind.Pattern:
      return { kind: DataKind.Pattern, alternatives: value };
    case DataKind.Group:
      return { kind: DataKind.Group, modifiers: data.modifiers, alternatives: value };
    case DataKind.CapturingGroup:
      return { kind: DataKind.CapturingGroup, name: data.name, alternatives: value, references: data.references };
    case DataKind.Lookaround:
      return { kind: DataKind.Lookaround, behind: data.behind, negate: data.negate, alternatives: value };
    case DataKind.ClassStringDisjunction:
      return { kind: DataKind.ClassStringDisjunction, alternatives: value };
    default:
      unreachable();
  }
}

export function withElementsOfData(data: Data, value: Run): Data {
  switch (data.kind) {
    case DataKind.Alternative:
      return { kind: DataKind.Alternative, elements: value };
    case DataKind.CharacterClass:
      return {
        kind: DataKind.CharacterClass,
        unicodeSets: data.unicodeSets,
        negate: data.negate,
        elements: value,
        expression: data.expression,
      };
    case DataKind.StringAlternative:
      return { kind: DataKind.StringAlternative, elements: value };
    default:
      unreachable();
  }
}

export function withExpressionOfData(data: Data, value: u32): Data {
  switch (data.kind) {
    case DataKind.CharacterClass:
      return {
        kind: DataKind.CharacterClass,
        unicodeSets: data.unicodeSets,
        negate: data.negate,
        elements: data.elements,
        expression: value,
      };
    case DataKind.ExpressionCharacterClass:
      return { kind: DataKind.ExpressionCharacterClass, negate: data.negate, expression: value };
    default:
      unreachable();
  }
}

export function withModifiersOfData(data: Data, value: u32): Data {
  switch (data.kind) {
    case DataKind.Group:
      return { kind: DataKind.Group, modifiers: value, alternatives: data.alternatives };
    default:
      unreachable();
  }
}

export function withReferencesOfData(data: Data, value: Run): Data {
  switch (data.kind) {
    case DataKind.CapturingGroup:
      return { kind: DataKind.CapturingGroup, name: data.name, alternatives: data.alternatives, references: value };
    default:
      unreachable();
  }
}

export function withRemoveOfData(data: Data, value: u32): Data {
  switch (data.kind) {
    case DataKind.Modifiers:
      return { kind: DataKind.Modifiers, add: data.add, remove: value };
    default:
      unreachable();
  }
}

export function withResolvedOfData(data: Data, value: Run): Data {
  switch (data.kind) {
    case DataKind.Backreference:
      return { kind: DataKind.Backreference, number: data.number, name: data.name, resolved: value };
    default:
      unreachable();
  }
}

/** The `max` of `*`, `+` and `{n,}`. */
export const INFINITY: u32 = 0xffffffff;

export type NodeId = u32;

export const NODE_ID_NONE: NodeId = 0xffffffff;

function nodeIdGet(self: NodeId): NodeId | null {
  return self !== NODE_ID_NONE ? self : null;
}

/** A slice of `Ast.lists` or of `Ast.text`. */
export class Run implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): Run {
    return new Run(0, 0);
  }
}

export const RUN_NONE: Run = new Run(0xffffffff, 0);

/** `/pattern/flags` */
export class Flags implements Value {
  constructor(
    readonly global: boolean,
    readonly ignoreCase: boolean,
    readonly multiline: boolean,
    readonly unicode: boolean,
    readonly sticky: boolean,
    readonly dotAll: boolean,
    readonly hasIndices: boolean,
    readonly unicodeSets: boolean,
  ) {}

  withGlobal(value: boolean): Flags {
    "use inline";
    return new Flags(
      /* global */ value,
      this.ignoreCase,
      this.multiline,
      this.unicode,
      this.sticky,
      this.dotAll,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withIgnoreCase(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      /* ignoreCase */ value,
      this.multiline,
      this.unicode,
      this.sticky,
      this.dotAll,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withMultiline(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      /* multiline */ value,
      this.unicode,
      this.sticky,
      this.dotAll,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withUnicode(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      this.multiline,
      /* unicode */ value,
      this.sticky,
      this.dotAll,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withSticky(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      this.multiline,
      this.unicode,
      /* sticky */ value,
      this.dotAll,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withDotAll(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      this.multiline,
      this.unicode,
      this.sticky,
      /* dotAll */ value,
      this.hasIndices,
      this.unicodeSets,
    );
  }

  withHasIndices(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      this.multiline,
      this.unicode,
      this.sticky,
      this.dotAll,
      /* hasIndices */ value,
      this.unicodeSets,
    );
  }

  withUnicodeSets(value: boolean): Flags {
    "use inline";
    return new Flags(
      this.global,
      this.ignoreCase,
      this.multiline,
      this.unicode,
      this.sticky,
      this.dotAll,
      this.hasIndices,
      /* unicodeSets */ value,
    );
  }

  static default(): Flags {
    return new Flags(
      /* global */ false,
      /* ignoreCase */ false,
      /* multiline */ false,
      /* unicode */ false,
      /* sticky */ false,
      /* dotAll */ false,
      /* hasIndices */ false,
      /* unicodeSets */ false,
    );
  }

  fmt(f: Formatter): true | null {
    const all: Lasting<[boolean, string][]> = [
      [this.hasIndices, "d"],
      [this.global, "g"],
      [this.ignoreCase, "i"],
      [this.multiline, "m"],
      [this.dotAll, "s"],
      [this.unicode, "u"],
      [this.unicodeSets, "v"],
      [this.sticky, "y"],
    ];
    for (const [flag, letter] of all) if (flag) f.add(letter);
    return true;
  }
}

/** The flags in `(?ims-ims:)` */
export class ModifierFlags implements Value {
  constructor(
    readonly ignoreCase: boolean,
    readonly multiline: boolean,
    readonly dotAll: boolean,
  ) {}
}

export const enum DataKind {
  RegExpLiteral,
  Pattern,
  Alternative,
  Group,
  CapturingGroup,
  Lookaround,
  Edge,
  WordBoundary,
  Quantifier,
  CharacterClass,
  CharacterClassRange,
  Any,
  Escape,
  Property,
  ExpressionCharacterClass,
  ClassIntersection,
  ClassSubtraction,
  ClassStringDisjunction,
  StringAlternative,
  Character,
  Backreference,
  Modifiers,
  ModifierFlags,
  Flags,
}
export type Data =
  | { readonly kind: DataKind.RegExpLiteral; readonly pattern: NodeId; readonly flags: NodeId }
  | { readonly kind: DataKind.Pattern; readonly alternatives: Run }
  | { readonly kind: DataKind.Alternative; readonly elements: Run }
  | { readonly kind: DataKind.Group; readonly modifiers: NodeId; readonly alternatives: Run }
  | { readonly kind: DataKind.CapturingGroup; readonly name: Run; readonly alternatives: Run; readonly references: Run }
  | { readonly kind: DataKind.Lookaround; readonly behind: boolean; readonly negate: boolean; readonly alternatives: Run }
  | { readonly kind: DataKind.Edge; readonly end: boolean }
  | { readonly kind: DataKind.WordBoundary; readonly negate: boolean }
  | { readonly kind: DataKind.Quantifier; readonly min: u32; readonly max: u32; readonly greedy: boolean; readonly element: NodeId }
  | {
      readonly kind: DataKind.CharacterClass;
      readonly unicodeSets: boolean;
      readonly negate: boolean;
      readonly elements: Run;
      readonly expression: NodeId;
    }
  | { readonly kind: DataKind.CharacterClassRange; readonly min: NodeId; readonly max: NodeId }
  | { readonly kind: DataKind.Any }
  | { readonly kind: DataKind.Escape; readonly set: EscapeSet; readonly negate: boolean }
  | { readonly kind: DataKind.Property; readonly key: Run; readonly value: Run; readonly negate: boolean; readonly strings: boolean }
  | { readonly kind: DataKind.ExpressionCharacterClass; readonly negate: boolean; readonly expression: NodeId }
  | { readonly kind: DataKind.ClassIntersection; readonly left: NodeId; readonly right: NodeId }
  | { readonly kind: DataKind.ClassSubtraction; readonly left: NodeId; readonly right: NodeId }
  | { readonly kind: DataKind.ClassStringDisjunction; readonly alternatives: Run }
  | { readonly kind: DataKind.StringAlternative; readonly elements: Run }
  | { readonly kind: DataKind.Character; readonly value: u32 }
  | { readonly kind: DataKind.Backreference; readonly number: u32; readonly name: Run; readonly resolved: Run }
  | { readonly kind: DataKind.Modifiers; readonly add: NodeId; readonly remove: NodeId }
  | { readonly kind: DataKind.ModifierFlags; readonly value: ModifierFlags }
  | { readonly kind: DataKind.Flags; readonly value: Flags };

export class NodeData implements Value {
  constructor(
    readonly data: Data,
    readonly parent: NodeId,
    readonly start: u32,
    readonly end: u32,
  ) {}

  withData(value: Data): NodeData {
    "use inline";
    return new NodeData(/* data */ value, this.parent, this.start, this.end);
  }

  withEnd(value: u32): NodeData {
    "use inline";
    return new NodeData(this.data, this.parent, this.start, /* end */ value);
  }

  withParent(value: NodeId): NodeData {
    "use inline";
    return new NodeData(this.data, /* parent */ value, this.start, this.end);
  }
}

/** `\d`, `\s`, `\w` */
export const enum EscapeSet {
  Digit,
  Space,
  Word,
}

/** regexpp's `node.type`. */
export const enum NodeType {
  RegExpLiteral,
  Pattern,
  Alternative,
  Group,
  CapturingGroup,
  Assertion,
  Quantifier,
  CharacterClass,
  CharacterClassRange,
  CharacterSet,
  ExpressionCharacterClass,
  ClassIntersection,
  ClassSubtraction,
  ClassStringDisjunction,
  StringAlternative,
  Character,
  Backreference,
  Modifiers,
  ModifierFlags,
  Flags,
}

/** A parsed regular expression, or a parsed pattern. */
export class Ast implements Value {
  constructor(
    readonly source: Bytes,
    readonly nodes: Inline<Pinned<Vec<NodeData>>>,
    /** The children of nodes that have a list of children. */
    readonly lists: Inline<Pinned<Vec<NodeId>>>,
    /** Names that don't appear verbatim in the source. */
    readonly text: Inline<Pinned<Buf>>,
    public root: NodeId,
    public utf16: Utf16Index | null,
  ) {}

  moved(): Ast {
    return new Ast(this.source, this.nodes.moved(), this.lists.moved(), this.text.moved(), this.root, this.utf16);
  }

  /** `utf16Index` in the source, in constant time after the first call. */
  utf16Index(this: Pinned<Ast>, offset: u32): u32 {
    "use inline";
    this.utf16 ??= Utf16Index.new(this.source);
    const index = this.utf16;
    return index.of(this.source, offset) >>> 0;
  }

  /**
   * The `RegExpLiteral` for `parseLiteral`, the `Pattern` for
   * `parsePattern`.
   */
  getRoot(this: Pinned<Ast>): Node {
    return new Node(this, this.root);
  }

  /** The `Pattern`. */
  pattern(this: Pinned<Ast>): Node {
    "use inline";
    const kind = this.getRoot().kind();
    if (kind.kind === RegexAstKindKind.RegExpLiteral) return kind.pattern;
    return this.getRoot();
  }
}

/** A node of an `Ast`. */
export class Node implements Value {
  constructor(
    readonly ast: Pinned<Ast>,
    readonly id: NodeId,
  ) {}

  eq(other: Node): boolean {
    "use inline";
    return this.id === other.id && this.ast === other.ast;
  }

  data(): NodeData {
    "use inline";
    const at = this.id;
    return at < this.ast.nodes.length ? this.ast.nodes.room[at] : MISSING;
  }

  at(id: NodeId): Node {
    return new Node(this.ast, id);
  }

  list(run: Run): Nodes {
    "use inline";
    const start = run.start;
    const to = start + run.len;
    return new Nodes(this.ast, start <= to && to <= this.ast.lists.length ? subarray(this.ast.lists.room, start, to) : []);
  }

  text(run: Run): Bytes {
    "use inline";
    const start = run.start;
    const to = start + run.len;
    return start <= to && to <= this.ast.text.length ? cut(this.ast.text.room, start, to) : NOTHING;
  }

  parent(): Node | null {
    "use inline";
    const nodeId = nodeIdGet(this.data().parent);
    return nodeId !== null ? this.at(nodeId) : null;
  }

  /** The parent, its parent, and so on. */
  ancestors(): Successors<Node> {
    "use inline";
    return new Successors<Node>(this.parent(), node => node.parent());
  }

  /** The byte offset in `Ast.source` of the first character. */
  start(): u32 {
    return this.data().start;
  }

  /** The byte offset in `Ast.source` after the last character. */
  end(): u32 {
    return this.data().end;
  }

  /** regexpp's `start`: an index in the UTF-16 form of the source. */
  utf16Start(): u32 {
    return this.ast.utf16Index(this.start());
  }

  /** regexpp's `end`. */
  utf16End(): u32 {
    return this.ast.utf16Index(this.end());
  }

  /** The source text of the node. */
  raw(): Bytes {
    "use inline";
    const from = this.start();
    const to = this.end();
    return from <= to && to <= this.ast.source.length ? cut(this.ast.source, from, to) : NOTHING;
  }

  ty(): NodeType {
    return TY_TABLE[this.data().data.kind];
  }

  kind(): RegexAstKind {
    const data = this.data().data;
    switch (data.kind) {
      case DataKind.RegExpLiteral:
        return { kind: RegexAstKindKind.RegExpLiteral, pattern: this.at(data.pattern) };
      case DataKind.Pattern:
        return { kind: RegexAstKindKind.Pattern, alternatives: this.list(data.alternatives) };
      case DataKind.Alternative:
        return { kind: RegexAstKindKind.Alternative, elements: this.list(data.elements) };
      case DataKind.Group:
        nodeIdGet(data.modifiers);
        return { kind: RegexAstKindKind.Group };
      case DataKind.CapturingGroup: {
        const name = data.name;
        return { kind: RegexAstKindKind.CapturingGroup, name: name.start !== RUN_NONE.start ? this.text(name) : null };
      }
      case DataKind.Lookaround:
        if (!data.behind) return { kind: RegexAstKindKind.Assertion, value: { kind: AssertionKind.Lookahead, negate: data.negate } };
        if (data.behind as boolean) {
          return { kind: RegexAstKindKind.Assertion, value: { kind: AssertionKind.Lookbehind, negate: data.negate } };
        }
        unreachable();
      case DataKind.Edge:
        if (!data.end) return { kind: RegexAstKindKind.Assertion, value: { kind: AssertionKind.Start } };
        if (data.end as boolean) return { kind: RegexAstKindKind.Assertion, value: { kind: AssertionKind.End } };
        unreachable();
      case DataKind.WordBoundary:
        return { kind: RegexAstKindKind.Assertion, value: { kind: AssertionKind.Word } };
      case DataKind.Quantifier:
        return { kind: RegexAstKindKind.Quantifier };
      case DataKind.CharacterClass:
        return { kind: RegexAstKindKind.CharacterClass, negate: data.negate, elements: this.list(data.elements) };
      case DataKind.CharacterClassRange: {
        const { min, max } = data;
        return { kind: RegexAstKindKind.CharacterClassRange, min: this.at(min), max: this.at(max) };
      }
      case DataKind.Any:
        return { kind: RegexAstKindKind.CharacterSet };
      case DataKind.Escape:
        switch (data.set) {
          case EscapeSet.Digit:
          case EscapeSet.Space:
            return { kind: RegexAstKindKind.CharacterSet };
          default:
            return { kind: RegexAstKindKind.CharacterSet };
        }
        unreachable();
      case DataKind.Property:
        return { kind: RegexAstKindKind.CharacterSet };
      case DataKind.ExpressionCharacterClass:
        return { kind: RegexAstKindKind.ExpressionCharacterClass, negate: data.negate };
      case DataKind.ClassIntersection:
        return { kind: RegexAstKindKind.ClassIntersection };
      case DataKind.ClassSubtraction:
        return { kind: RegexAstKindKind.ClassSubtraction };
      case DataKind.ClassStringDisjunction:
        return { kind: RegexAstKindKind.ClassStringDisjunction };
      case DataKind.StringAlternative:
        return { kind: RegexAstKindKind.StringAlternative };
      case DataKind.Character:
        return { kind: RegexAstKindKind.Character, value: data.value };
      case DataKind.Backreference:
        return { kind: RegexAstKindKind.Backreference, resolved: this.list(data.resolved) };
      case DataKind.Modifiers:
        nodeIdGet(data.remove);
        return { kind: RegexAstKindKind.Modifiers };
      case DataKind.ModifierFlags:
        return { kind: RegexAstKindKind.ModifierFlags };
      case DataKind.Flags:
        return { kind: RegexAstKindKind.Flags };
    }
  }

  /** The `value` of a `Character`. */
  character(): u32 | null {
    "use inline";
    const data = this.data().data;
    if (data.kind === DataKind.Character) return data.value;
    return null;
  }

  /**
   * The `elements` of an `Alternative`, a `CharacterClass` or a `StringAlternative`. Empty for
   * other nodes.
   */
  elements(): Nodes {
    const data = this.data().data;
    if (data.kind === DataKind.Alternative || data.kind === DataKind.CharacterClass || data.kind === DataKind.StringAlternative) {
      return this.list(data.elements);
    }
    return this.list(Run.default());
  }

  /** Calls `f` with each child, in the order in which `visitRegExpAST` visits them. */
  eachChild(f: (a: NodeId) => void): void {
    const data = this.data().data;
    {
      let a: NodeId;
      let b: NodeId;
      let run: Run;
      arm2: {
        switch (data.kind) {
          case DataKind.RegExpLiteral: {
            const { pattern: a2, flags: b2 } = data;
            a = a2;
            b = b2;
            break;
          }
          case DataKind.CharacterClassRange: {
            const { min: a2, max: b2 } = data;
            a = a2;
            b = b2;
            break;
          }
          case DataKind.ClassIntersection: {
            const { left: a2, right: b2 } = data;
            a = a2;
            b = b2;
            break;
          }
          case DataKind.ClassSubtraction: {
            const { left: a2, right: b2 } = data;
            a = a2;
            b = b2;
            break;
          }
          case DataKind.Pattern:
            run = data.alternatives;
            break arm2;
          case DataKind.CapturingGroup:
            run = data.alternatives;
            break arm2;
          case DataKind.Lookaround:
            run = data.alternatives;
            break arm2;
          case DataKind.ClassStringDisjunction:
            run = data.alternatives;
            break arm2;
          case DataKind.Alternative:
            run = data.elements;
            break arm2;
          case DataKind.CharacterClass:
            run = data.elements;
            break arm2;
          case DataKind.StringAlternative:
            run = data.elements;
            break arm2;
          case DataKind.Group: {
            const { modifiers, alternatives } = data;
            const modifiers2 = nodeIdGet(modifiers);
            if (modifiers2 !== null) f(modifiers2);
            for (const id of this.list(alternatives).ids) f(id);
            return;
          }
          case DataKind.Quantifier:
            f(data.element);
            return;
          case DataKind.ExpressionCharacterClass:
            f(data.expression);
            return;
          case DataKind.Modifiers: {
            const { add, remove } = data;
            f(add);
            const remove2 = nodeIdGet(remove);
            if (remove2 !== null) {
              f(remove2);
              return;
            }
            return;
          }
          case DataKind.Edge:
          case DataKind.WordBoundary:
          case DataKind.Any:
          case DataKind.Escape:
          case DataKind.Property:
          case DataKind.Character:
          case DataKind.Backreference:
          case DataKind.ModifierFlags:
          case DataKind.Flags:
            return;
        }
        f(a);
        f(b);
        return;
      }
      for (const id of this.list(run).ids) f(id);
    }
  }

  /** This node and all nodes below it, each before its children, in source order. */
  descendants(): Descendants {
    "use inline";
    const stack = pinned(new Vec<u32>(128));
    stack.push(this.id);
    return new Descendants(this.ast, stack.moved());
  }
}

/** A node's type and fields. */
export const enum RegexAstKindKind {
  /** `/pattern/flags` */
  RegExpLiteral,
  Pattern,
  /** The part between two `|`. */
  Alternative,
  /** `(?:a)`, `(?i-s:a)` */
  Group,
  /** `(a)`, `(?<name>a)` */
  CapturingGroup,
  Assertion,
  /** `a*`, `a{1,2}?`. `min` and `max` are at most `INFINITY - 1` when they are written out. */
  Quantifier,
  /** `[ab]`, `[^ab]` */
  CharacterClass,
  /** `a-b` in a class. */
  CharacterClassRange,
  CharacterSet,
  /** `[a--b]`, `[a&&b]` */
  ExpressionCharacterClass,
  /** `a&&b` */
  ClassIntersection,
  /** `a--b` */
  ClassSubtraction,
  /** `\q{a|b}` */
  ClassStringDisjunction,
  /** The part between two `|` in `\q{}`. */
  StringAlternative,
  /** A code point, or a code unit without the `u` and `v` flags. */
  Character,
  /** `\1`, `\k<name>`. `resolved` has one group unless `ambiguous`. */
  Backreference,
  /** `i-s` in `(?i-s:a)` */
  Modifiers,
  ModifierFlags,
  Flags,
}
export type RegexAstKind =
  | { readonly kind: RegexAstKindKind.RegExpLiteral; readonly pattern: Node }
  | { readonly kind: RegexAstKindKind.Pattern; readonly alternatives: Nodes }
  | { readonly kind: RegexAstKindKind.Alternative; readonly elements: Nodes }
  | { readonly kind: RegexAstKindKind.Group }
  | { readonly kind: RegexAstKindKind.CapturingGroup; readonly name: Bytes | null }
  | { readonly kind: RegexAstKindKind.Assertion; readonly value: Assertion }
  | { readonly kind: RegexAstKindKind.Quantifier }
  | { readonly kind: RegexAstKindKind.CharacterClass; readonly negate: boolean; readonly elements: Nodes }
  | { readonly kind: RegexAstKindKind.CharacterClassRange; readonly min: Node; readonly max: Node }
  | { readonly kind: RegexAstKindKind.CharacterSet }
  | { readonly kind: RegexAstKindKind.ExpressionCharacterClass; readonly negate: boolean }
  | { readonly kind: RegexAstKindKind.ClassIntersection }
  | { readonly kind: RegexAstKindKind.ClassSubtraction }
  | { readonly kind: RegexAstKindKind.ClassStringDisjunction }
  | { readonly kind: RegexAstKindKind.StringAlternative }
  | { readonly kind: RegexAstKindKind.Character; readonly value: u32 }
  | { readonly kind: RegexAstKindKind.Backreference; readonly resolved: Nodes }
  | { readonly kind: RegexAstKindKind.Modifiers }
  | { readonly kind: RegexAstKindKind.ModifierFlags }
  | { readonly kind: RegexAstKindKind.Flags };

/** regexpp's `kind` of an `Assertion`. */
export const enum AssertionKind {
  /** `^` */
  Start,
  /** `$` */
  End,
  /** `\b`, `\B` */
  Word,
  /** `(?=a)`, `(?!a)` */
  Lookahead,
  /** `(?<=a)`, `(?<!a)` */
  Lookbehind,
}
export type Assertion =
  | { readonly kind: AssertionKind.Start }
  | { readonly kind: AssertionKind.End }
  | { readonly kind: AssertionKind.Word }
  | { readonly kind: AssertionKind.Lookahead; readonly negate: boolean }
  | { readonly kind: AssertionKind.Lookbehind; readonly negate: boolean };

/** regexpp's `ref` of a `Backreference`. */
export const enum ReferenceKind {
  Number,
  Name,
}
export type Reference =
  { readonly kind: ReferenceKind.Number; readonly value: u32 } | { readonly kind: ReferenceKind.Name; readonly value: Bytes };

const MISSING: NodeData = new NodeData({ kind: DataKind.Any }, /* parent */ NODE_ID_NONE, /* start */ 0, /* end */ 0);

/** See `Node.descendants`. */
export class Descendants implements Value {
  constructor(
    readonly ast: Pinned<Ast>,
    readonly stack: Inline<Pinned<Vec<NodeId>>>,
  ) {}

  next(this: Pinned<Descendants>): Node | null {
    if (this.stack.length === 0) return null;
    const id = this.stack.pop();
    const node = new Node(this.ast, id);
    const first = this.stack.length;
    node.eachChild(child => {
      this.stack.push(child);
    });
    if (first <= this.stack.length) {
      const children = subarray(this.stack.room, first, this.stack.length);
      reversePart(children, 0, children.length);
    }
    return node;
  }
}

/** A list of nodes. */
class Nodes implements Value {
  constructor(
    readonly ast: Pinned<Ast>,
    readonly ids: Lasting<NodeId[]>,
  ) {}

  len(): usize {
    return this.ids.length;
  }

  isEmpty(): boolean {
    return this.ids.length === 0;
  }

  get(index: usize): Node | null {
    "use inline";
    return index < this.ids.length ? new Node(this.ast, this.ids[index]) : null;
  }

  first(): Node | null {
    return this.get(0);
  }

  iter(): NodesIter {
    "use inline";
    const ids = this.ids;
    return new NodesIter(this.ast, ids);
  }

  intoIter(): NodesIter {
    return this.iter();
  }
}

export class NodesIter implements Value {
  constructor(
    public ast: Pinned<Ast>,
    public ids: Lasting<NodeId[]>,
  ) {}

  clone(this: Pinned<NodesIter>): NodesIter {
    return new NodesIter(this.ast, this.ids);
  }

  next(this: Pinned<NodesIter>): Node | null {
    "use inline";
    const left = this.ids;
    if (left.length > 0) this.ids = subarray(left, 1);
    return left.length > 0 ? new Node(this.ast, left[0]) : null;
  }

  nextBack(this: Pinned<NodesIter>): Node | null {
    "use inline";
    const left = this.ids;
    if (left.length > 0) this.ids = subarray(left, 0, left.length - 1);
    return left.length > 0 ? new Node(this.ast, left[left.length - 1]) : null;
  }
}
