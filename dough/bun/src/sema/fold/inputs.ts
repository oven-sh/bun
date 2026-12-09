"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { isSameList } from "../../../rust/vec.ts";
import type { SemaAtom } from "../atom.ts";
import type { SymbolId } from "../bind/index.ts";
import type { Constant } from "../fold.ts";
import type { DataValue } from "../hir-from-data.ts";

export function defineRootEq(self: DefineRoot, other: DefineRoot): boolean {
  return equalsDefineRoot(self, other);
}

export function equalsDefineRoot(defineRoot: DefineRoot, defineRoot2: DefineRoot): boolean {
  switch (defineRoot.kind) {
    case DefineRootKind.Global:
      return defineRoot2.kind === DefineRootKind.Global && defineRoot.value === defineRoot2.value;
    case DefineRootKind.ImportMeta:
      return defineRoot2.kind === DefineRootKind.ImportMeta;
  }
}

export const enum DefineRootKind {
  Global,
  ImportMeta,
}
export type DefineRoot = { readonly kind: DefineRootKind.Global; readonly value: SemaAtom } | { readonly kind: DefineRootKind.ImportMeta };

export const enum RuntimeValueKind {
  Function,
  Object,
  Symbol,
}

export const enum DefineValueKind {
  Constant,
  GlobalPath,
  Data,
  RuntimeValue,
  RuntimeConstant,
}
export type DefineValue =
  | { readonly kind: DefineValueKind.Constant; readonly value: Constant }
  | { readonly kind: DefineValueKind.GlobalPath; readonly value: Lasting<SemaAtom[]> }
  | { readonly kind: DefineValueKind.Data; readonly value: DataValue }
  | { readonly kind: DefineValueKind.RuntimeValue; readonly value: RuntimeValueKind }
  | { readonly kind: DefineValueKind.RuntimeConstant; readonly value: Constant };

export class DefinePath implements Value {
  constructor(
    readonly root: DefineRoot,
    readonly members: Lasting<SemaAtom[]>,
  ) {}

  equals(definePath: DefinePath): boolean {
    return equalsDefineRoot(this.root, definePath.root) && isSameList(this.members, definePath.members, (x, y) => x === y);
  }
}

export class Define implements Value {
  constructor(
    readonly path: DefinePath,
    readonly value: DefineValue,
  ) {}
}

export class PathInPlace implements Value {
  constructor(
    readonly path: DefinePath,
    readonly firstName: SemaAtom,
    readonly isOneName: boolean,
    readonly isInBundle: boolean,
  ) {}
}

export class FoldOptions implements Value {
  constructor(
    public defines: Lasting<Define[]>,
    readonly userDefined: Lasting<DefinePath[]>,
    readonly droppedCalls: Lasting<DefinePath[]>,
    readonly features: Lasting<SemaAtom[]>,
    readonly featuresAreUnknown: boolean,
    readonly preservesUnusedImports: boolean,
    readonly minifiesSyntax: boolean,
    readonly isReadLeftOutWhereUnused: ((a: Lasting<Bytes[]>) => boolean) | null,
    readonly maxStringBytes: usize,
    readonly maxPatternBytes: usize,
  ) {}

  static default(): Pinned<FoldOptions> {
    return new FoldOptions(
      /* defines */ [],
      /* userDefined */ [],
      /* droppedCalls */ [],
      /* features */ [],
      /* featuresAreUnknown */ false,
      /* preservesUnusedImports */ false,
      /* minifiesSyntax */ false,
      /* isReadLeftOutWhereUnused */ null,
      /* maxStringBytes */ 0,
      /* maxPatternBytes */ 0,
    );
  }
}

export function storedByMocksDefault(): StoredByMocks {
  return { kind: StoredByMocksKind.Nothing };
}

export const enum StoredByMocksKind {
  Nothing,
  Variables,
  EveryExport,
}
export type StoredByMocks =
  | { readonly kind: StoredByMocksKind.Nothing }
  | { readonly kind: StoredByMocksKind.Variables; readonly value: Lasting<SymbolId[]> }
  | { readonly kind: StoredByMocksKind.EveryExport };

export class TrieNode implements Value {
  constructor(
    readonly edges: Lasting<[SemaAtom, u32][]>,
    readonly value: DefineValue | null,
    readonly isUserDefined: boolean,
    readonly endsDroppedPath: boolean,
  ) {}
}

export class LinkForm implements Value {
  constructor(
    readonly isInOptionalChain: boolean,
    readonly isIndex: boolean,
  ) {}
}

export const LINK_FORM_DOT: LinkForm = new LinkForm(false, false);

export class PathState implements Value {
  constructor(
    readonly node: u32 | null,
    readonly hasOptionalLink: boolean,
    readonly endsWithIndex: boolean,
    readonly isDropped: boolean,
    readonly hasDynamicRoot: boolean,
  ) {}
}
