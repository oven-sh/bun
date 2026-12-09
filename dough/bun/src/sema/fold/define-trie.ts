"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { rawEquals, subarray, u64, wrapU64 } from "dough";
import { atomEq } from "../../common/answers.ts";
import type { SemaAtom } from "../atom.ts";
import { type Constant, ConstantKind, sliceIn } from "../fold.ts";
import {
  type DefinePath,
  type DefineRoot,
  DefineRootKind,
  type DefineValue,
  DefineValueKind,
  type FoldOptions,
  LINK_FORM_DOT,
  type LinkForm,
  PathInPlace,
  PathState,
  type StoredByMocks,
  StoredByMocksKind,
  TrieNode,
  defineRootEq,
  storedByMocksDefault,
} from "./inputs.ts";

export class FoldInputs implements Value {
  constructor(
    public nodes: Lasting<TrieNode[]>,
    readonly roots: Lasting<[DefineRoot, u32][]>,
    readonly rootFilter: u64,
    readonly namesInPlace: Lasting<PathInPlace[]>,
    readonly namesInPlaceForBunRun: Lasting<PathInPlace[]>,
    readonly features: Lasting<SemaAtom[]>,
    readonly featuresAreUnknown: boolean,
    readonly preservesUnusedImports: boolean,
    readonly minifiesSyntax: boolean,
    readonly runsInPlace: boolean,
    readonly isReadLeftOutWhereUnused: ((a: Lasting<Bytes[]>) => boolean) | null,
    readonly hasNamesForBrackets: boolean,
    readonly maxStringBytes: usize,
    readonly maxPatternBytes: usize,
    readonly storedByMocks: StoredByMocks,
  ) {}

  copy(): FoldInputs {
    return new FoldInputs(
      this.nodes,
      this.roots,
      this.rootFilter,
      this.namesInPlace,
      this.namesInPlaceForBunRun,
      this.features,
      this.featuresAreUnknown,
      this.preservesUnusedImports,
      this.minifiesSyntax,
      this.runsInPlace,
      this.isReadLeftOutWhereUnused,
      this.hasNamesForBrackets,
      this.maxStringBytes,
      this.maxPatternBytes,
      this.storedByMocks,
    );
  }

  moved(): FoldInputs {
    return new FoldInputs(
      this.nodes,
      this.roots,
      this.rootFilter,
      this.namesInPlace,
      this.namesInPlaceForBunRun,
      this.features,
      this.featuresAreUnknown,
      this.preservesUnusedImports,
      this.minifiesSyntax,
      this.runsInPlace,
      this.isReadLeftOutWhereUnused,
      this.hasNamesForBrackets,
      this.maxStringBytes,
      this.maxPatternBytes,
      this.storedByMocks,
    );
  }

  static new(options: Pinned<FoldOptions>): FoldInputs {
    const trie = pinned(TrieBuilder.default());
    for (const define of options.defines) {
      const next = define.value;
      trie.ensurePath(define.path).value = next;
    }
    for (const path of options.userDefined) trie.ensurePath(path).isUserDefined = true;
    for (const path of options.droppedCalls) trie.ensurePath(path).endsDroppedPath = true;
    const nodeBuilders = trie.nodes.all();
    const nodes = pinned(new Vec<TrieNode>());
    nodes.reserve(nodeBuilders.length);
    for (const nodeBuilder of nodeBuilders) {
      nodes.push(new TrieNode(sliceIn(nodeBuilder.edges.all()), nodeBuilder.value, nodeBuilder.isUserDefined, nodeBuilder.endsDroppedPath));
    }
    const defineRoots = trie.roots.all();
    let rootFilter: u64 = 0n;
    for (const [x] of defineRoots) {
      const x2: u64 = x.kind === DefineRootKind.Global ? rootFilter | rootFilterBit(x.value) : rootFilter;
      rootFilter = x2;
    }
    const defines = options.defines;
    const namesInPlace = pinned(new Vec<PathInPlace>());
    for (const define of defines) {
      const x = define.value;
      if (!(x.kind === DefineValueKind.GlobalPath && x.value.length >= 1)) continue;
      const firstName = x.value[0];
      const rest = subarray(x.value, 1);
      const pathInPlace: PathInPlace | null = new PathInPlace(
        define.path,
        firstName,
        /* isOneName */ rest.length === 0,
        /* isInBundle */ false,
      );
      if (pathInPlace === null) continue;
      namesInPlace.push(pathInPlace);
    }
    const namesInPlaceInBundle = mappedList<PathInPlace, PathInPlace>(
      namesInPlace.all(),
      item => new PathInPlace(item.path, item.firstName, item.isOneName, /* isInBundle */ true),
    );
    return new FoldInputs(
      sliceIn(nodes.all()),
      sliceIn(trie.roots.all()),
      rootFilter,
      sliceIn(namesInPlaceInBundle.all()),
      sliceIn(namesInPlace.all()),
      options.features,
      options.featuresAreUnknown,
      options.preservesUnusedImports,
      options.minifiesSyntax,
      /* runsInPlace */ false,
      options.isReadLeftOutWhereUnused,
      /* hasNamesForBrackets */ options.minifiesSyntax,
      options.maxStringBytes,
      options.maxPatternBytes,
      { kind: StoredByMocksKind.Nothing },
    );
  }

  forProgramThatRunsInPlace(this: Pinned<FoldInputs>): FoldInputs {
    "use inline";
    return new FoldInputs(
      this.nodes,
      this.roots,
      this.rootFilter,
      this.namesInPlaceForBunRun,
      this.namesInPlaceForBunRun,
      this.features,
      this.featuresAreUnknown,
      this.preservesUnusedImports,
      this.minifiesSyntax,
      /* runsInPlace */ true,
      this.isReadLeftOutWhereUnused,
      /* hasNamesForBrackets */ true,
      this.maxStringBytes,
      this.maxPatternBytes,
      this.storedByMocks,
    );
  }

  static default(): FoldInputs {
    "use inline";
    return new FoldInputs(
      /* nodes */ [],
      /* roots */ [],
      /* rootFilter */ 0n,
      /* namesInPlace */ [],
      /* namesInPlaceForBunRun */ [],
      /* features */ [],
      /* featuresAreUnknown */ false,
      /* preservesUnusedImports */ false,
      /* minifiesSyntax */ false,
      /* runsInPlace */ false,
      /* isReadLeftOutWhereUnused */ null,
      /* hasNamesForBrackets */ false,
      /* maxStringBytes */ 0,
      /* maxPatternBytes */ 0,
      storedByMocksDefault(),
    );
  }

  forFileStoredByMocks(this: Pinned<FoldInputs>, storedByMocks: StoredByMocks): FoldInputs {
    "use inline";
    return new FoldInputs(
      this.nodes,
      this.roots,
      this.rootFilter,
      this.namesInPlace,
      this.namesInPlaceForBunRun,
      this.features,
      this.featuresAreUnknown,
      this.preservesUnusedImports,
      this.minifiesSyntax,
      this.runsInPlace,
      this.isReadLeftOutWhereUnused,
      this.hasNamesForBrackets,
      this.maxStringBytes,
      this.maxPatternBytes,
      storedByMocks,
    );
  }

  isEmpty(this: Pinned<FoldInputs>): boolean {
    return this.roots.length === 0;
  }

  root(this: Pinned<FoldInputs>, root: DefineRoot): PathState | null {
    "use inline";
    const passesFilter = root.kind !== DefineRootKind.Global || (this.rootFilter & rootFilterBit(root.value)) !== 0n;
    if (!passesFilter) return null;
    const node = findNode(this.roots, root, defineRootEq);
    if (node === null) return null;
    return new PathState(
      node,
      /* hasOptionalLink */ false,
      /* endsWithIndex */ false,
      /* isDropped */ this.nodes[node].endsDroppedPath,
      /* hasDynamicRoot */ false,
    );
  }

  child(this: Pinned<FoldInputs>, state: PathState, name: SemaAtom, form: LinkForm): PathState | null {
    const parent = state.node;
    const node = parent !== null ? findNode(this.nodes[parent].edges, name, atomEq) : null;
    const hasOptionalLink = state.hasOptionalLink || form.isInOptionalChain;
    const endsWithIndex = form.isIndex && !this.hasNamesForBrackets;
    const endsDroppedPath = !hasOptionalLink && node !== null && this.nodes[node].endsDroppedPath;
    const isDropped = !endsWithIndex && (state.isDropped || endsDroppedPath);
    return node !== null || isDropped ? new PathState(node, hasOptionalLink, endsWithIndex, isDropped, state.hasDynamicRoot) : null;
  }

  withValueOf(this: Pinned<FoldInputs>, state: PathState): DefineValue | null {
    const node = state.node;
    if (node === null) return null;
    const value = this.nodes[node].value;
    if (value === null) return null;
    const isThereInEveryRun = value.kind === DefineValueKind.RuntimeValue || value.kind === DefineValueKind.RuntimeConstant;
    if ((state.hasOptionalLink || state.endsWithIndex) && !isThereInEveryRun) return null;
    if (isThereInEveryRun && state.hasDynamicRoot) return null;
    if (value.kind === DefineValueKind.Constant && value.value.kind === ConstantKind.Number) {
      const number = value.value.value;
      if (state.hasDynamicRoot && !rawEquals(number, number)) return null;
    }
    return value;
  }

  isUserDefined(this: Pinned<FoldInputs>, state: PathState): boolean {
    "use inline";
    const node = state.node;
    return node !== null && this.nodes[node].isUserDefined;
  }

  hasFeature(this: Pinned<FoldInputs>, flag: SemaAtom): boolean {
    return this.features.includes(flag);
  }

  withIsReadLeftOutWhereUnused(this: Pinned<FoldInputs>, path: Lasting<Bytes[]>): boolean {
    "use inline";
    const isReadLeftOutWhereUnused2: ((a: Lasting<Bytes[]>) => boolean) | null = this.isReadLeftOutWhereUnused;
    return isReadLeftOutWhereUnused2 !== null && isReadLeftOutWhereUnused2(path);
  }

  constantOfMember(this: Pinned<FoldInputs>, root: SemaAtom, member: SemaAtom): Constant | null {
    const root2 = this.root({ kind: DefineRootKind.Global, value: root });
    if (root2 === null) return null;
    const child = this.child(root2, member, LINK_FORM_DOT);
    if (child === null) return null;
    const withValueOf = this.withValueOf(child);
    if (withValueOf === null) return null;
    if (withValueOf.kind === DefineValueKind.Constant || withValueOf.kind === DefineValueKind.RuntimeConstant) {
      const constant = withValueOf.value;
      return constant;
    }
    return null;
  }
}

class NodeBuilder implements Value {
  constructor(
    readonly edges: Inline<Pinned<Vec<[SemaAtom, u32]>>>,
    public value: DefineValue | null,
    public isUserDefined: boolean,
    public endsDroppedPath: boolean,
  ) {}

  moved(): NodeBuilder {
    return new NodeBuilder(this.edges.moved(), this.value, this.isUserDefined, this.endsDroppedPath);
  }

  become(this: Pinned<NodeBuilder>, other: NodeBuilder): void {
    this.edges.become(other.edges);
    this.value = other.value;
    this.isUserDefined = other.isUserDefined;
    this.endsDroppedPath = other.endsDroppedPath;
  }

  static default(): NodeBuilder {
    "use inline";
    return new NodeBuilder(/* edges */ new Vec<[u32, u32]>(), /* value */ null, /* isUserDefined */ false, /* endsDroppedPath */ false);
  }
}

class TrieBuilder implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Records<NodeBuilder>>>,
    readonly roots: Inline<Pinned<Vec<[DefineRoot, u32]>>>,
  ) {}

  static default(): TrieBuilder {
    "use inline";
    return new TrieBuilder(new Records<NodeBuilder>(), new Vec<[DefineRoot, u32]>());
  }

  addNode(this: Pinned<TrieBuilder>): u32 {
    "use inline";
    const node = this.nodes.length;
    this.nodes.push(NodeBuilder.default());
    return node;
  }

  ensureRoot(this: Pinned<TrieBuilder>, root: DefineRoot): u32 {
    const node = findNode(this.roots.all(), root, defineRootEq);
    if (node !== null) return node;
    const node2 = this.addNode();
    this.roots.push([root, node2]);
    return node2;
  }

  ensureChild(this: Pinned<TrieBuilder>, parent: u32, name: SemaAtom): u32 {
    const node = findNode(this.nodes.room[parent].edges.all(), name, atomEq);
    if (node !== null) return node;
    const node2 = this.addNode();
    this.nodes.room[parent].edges.push([name, node2]);
    return node2;
  }

  ensurePath(this: Pinned<TrieBuilder>, path: DefinePath): Pinned<NodeBuilder> {
    "use inline";
    let node: u32 = this.ensureRoot(path.root);
    for (const member of path.members) node = this.ensureChild(node, member);
    return this.nodes.room[node];
  }
}

function findNode<K>(entries: Lasting<[K, u32][]>, key: K, eq: (self: K, other: K) => boolean): u32 | null {
  const entry = entries.find(item => eq(item[0], key)) ?? null;
  if (entry === null) return null;
  return entry[1];
}

function rootFilterBit(name: SemaAtom): u64 {
  "use inline";
  return wrapU64(1n << u64(name & 63));
}
