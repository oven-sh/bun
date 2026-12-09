"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut, endsWith } from "../../rust/bytes.ts";
import { displayed } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { letters } from "dough";
import { indexIsValid } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import { type AstRef, type Log, Range, type Source, refEq, refHash } from "../ast/index.ts";
import { wyhashUrlSafe } from "../base64/index.ts";
import { quote } from "../bun-core/fmt.ts";
import { indexOf } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { smallListAt, smallListInitInlined, smallListSlice } from "../collections/index.ts";
import { type CssRef, type LocalEntry, type StyleSheet, cssRefCanBeComposed, cssRefToRealRef } from "./css-parser.ts";
import { type Composes, type Specifier, SpecifierTag } from "./properties/css-modules.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { isAbsolute, stem as pathsStem } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";

export abstract class ComposesGraph {
  abstract stylesheet(a: u32): Pinned<StyleSheet> | null;
  abstract source(a: u32): Pinned<Source>;
  abstract importRecord(a: u32, b: u32): Pinned<ImportRecord>;
}

export class CssModule implements Value {
  constructor(
    readonly config: Config,
    readonly sources: Pinned<Vec<Bytes>>,
    readonly hashes: Pinned<Vec<Bytes>>,
  ) {}

  static new(config: Config, sources: Pinned<Vec<Bytes>>, projectRoot: Bytes | null): CssModule {
    // TODO: this is BAAAAAAAAAAD we are going to remove it
    let hashes2: Pinned<Vec<Bytes>>;
    const hashes = pinned(roomy<Bytes>(sources.length));
    for (const path of sources.all()) {
      let alloced: boolean = false;
      let source: Bytes;
      // Make paths relative to project root so hashes are stable
      if (projectRoot !== null && isAbsolute(projectRoot)) {
        alloced = true;
        const relative = pinned(GenericPath.relative(projectRoot, path));
        source = allocSliceCopy2(relative.asSlice());
      } else {
        source = path;
      }
      // `source` is arena-allocated, bulk-freed on bump.reset()
      const segment = smallListAt<Segment>(config.pattern.segments, 0);
      hashes.push(hash(asUtf8(source), segment.kind === SegmentKind.Hash));
    }
    hashes2 = hashes;
    return new CssModule(config, sources, hashes2);
  }

  /** `specifierPath` is the path of the import record that `from` names. */
  referenceDashed(name: Bytes, from: Specifier | null, specifierPath: Bytes | null, sourceIndex: u32): Bytes | null {
    if (from === null) return null;
    if (from.kind === SpecifierTag.Global) return cut(name, 2);
    const key = specifierPath!;
    return hash(`${asUtf8(this.hashes.room[sourceIndex])}_${asUtf8(name)}_${asUtf8(key)}`, false);
  }
}

/** Configuration for CSS modules. */
export class Config implements Value {
  constructor(
    /**
     * The name pattern to use when renaming class names and other identifiers.
     * Default is `[hash]_[local]`.
     */
    readonly pattern: Pattern,
    /** Whether to rename dashed identifiers, e.g. custom properties. */
    readonly dashedIdents: boolean,
    /**
     * Whether to scope animation names.
     * Default is `true`.
     */
    readonly animation: boolean,
    /**
     * Whether to scope custom identifiers
     * Default is `true`.
     */
    readonly customIdents: boolean,
  ) {}

  static default(): Config {
    return new Config(Pattern.default(), /* dashedIdents */ false, /* animation */ true, /* customIdents */ true);
  }
}

/** A CSS modules class name pattern. */
class Pattern implements Value {
  constructor(
    /** The list of segments in the pattern. */
    readonly segments: Pinned<Vec<Segment>>,
  ) {}

  static default(): Pattern {
    "use inline";
    return new Pattern(
      smallListInitInlined([{ kind: SegmentKind.Local }, { kind: SegmentKind.Literal, value: letters("_") }, { kind: SegmentKind.Hash }]),
    );
  }

  /** Write the substituted pattern to a destination. */
  write(hash_: Bytes, path: Bytes, local: Bytes, writefn: (a: Bytes, b: boolean) => void): void {
    for (const segment of smallListSlice<Vec<Segment>, Segment>(this.segments)) {
      switch (segment.kind) {
        case SegmentKind.Literal:
          writefn(segment.value, false);
          break;
        case SegmentKind.Name: {
          const stem = pathsStem(path);
          if (indexOf(stem, letters(".")) !== null) writefn(stem, true);
          else writefn(stem, false);
          break;
        }
        case SegmentKind.Local:
          writefn(local, false);
          break;
        case SegmentKind.Hash:
          writefn(hash_, false);
          break;
      }
    }
  }
}

/**
 * A segment in a CSS modules class name pattern.
 *
 * See [Pattern](Pattern).
 */
export const enum SegmentKind {
  /** A literal string segment. */
  Literal,
  /** The base file name. */
  Name,
  /** The original class name. */
  Local,
  /** A hash of the file name. */
  Hash,
}
export type Segment =
  | { readonly kind: SegmentKind.Literal; readonly value: Bytes }
  | { readonly kind: SegmentKind.Name }
  | { readonly kind: SegmentKind.Local }
  | { readonly kind: SegmentKind.Hash };

function hash(args: string, atStart: boolean): Bytes {
  return wyhashUrlSafe(args, atStart);
}

export function isModulePath(path: Bytes): boolean {
  "use inline";
  return path.length > SUFFIX.length && endsWith(path, SUFFIX);
}

const SUFFIX: Bytes = bytesOf(".module.css");

export function scopedName(prettyPath: Bytes, local: Bytes): Bytes {
  "use inline";
  // use path relative to cwd for determinism
  const pathHash = hash(asUtf8(prettyPath), false);
  const name = pinned(new Buf());
  addAsUtf8(name, local);
  name.push(95);
  addAsUtf8(name, pathHash);
  return name.bytes();
}

/** One of the space-separated names in the string a CSS module exports for a local. */
export const enum ExportedNameKind {
  Local,
  Global,
}
export type ExportedName =
  { readonly kind: ExportedNameKind.Local; readonly value: AstRef } | { readonly kind: ExportedNameKind.Global; readonly value: Bytes };

export class ComposesVisitor implements Value {
  constructor(
    readonly graph: ComposesGraph,
    readonly visited: Inline<Pinned<ArrayHashMap<AstRef, true>>>,
    readonly names: Inline<Pinned<Vec<ExportedName>>>,
    readonly stackCheck: StackCheck,
    public outOfStack: boolean,
  ) {}

  static new(graph: ComposesGraph): ComposesVisitor {
    "use inline";
    return new ComposesVisitor(
      graph,
      /* visited */ ArrayHashMap.new<AstRef, true, AutoContext, typeof AutoContext>(AutoContext),
      /* names */ new Vec<ExportedName>(),
      init(),
      /* outOfStack */ false,
    );
  }

  /** Returns the classes `local` composes first, then `local` itself. */
  exportedNames(
    this: Pinned<ComposesVisitor>,
    sheet: Pinned<StyleSheet>,
    local: CssRef,
    sourceIndex: u32,
    log: Log,
  ): Lasting<ExportedName[]> {
    this.visited.clearRetainingCapacity();
    this.names.length = 0;
    this.visitLocal(sheet, local, sourceIndex, log);
    return this.names.all();
  }

  visitLocal(this: Pinned<ComposesVisitor>, sheet: Pinned<StyleSheet>, local: CssRef, sourceIndex: u32, log: Log): void {
    const ref_ = cssRefToRealRef(local, sourceIndex);
    if (this.visited.insert_2(ref_, true, refHash, refEq) !== null) return;
    const entry = sheet.composes.get(ref_, refHash, refEq);
    if (entry !== null) {
      // while parsing we check that we only allow `composes` on single class selectors
      for (const compose of entry.composes.all()) this.visitCompose(sheet, compose, sourceIndex, log);
    }
    this.names.push({ kind: ExportedNameKind.Local, value: ref_ });
  }

  visitCompose(this: Pinned<ComposesVisitor>, sheet: Pinned<StyleSheet>, compose: Pinned<Composes>, sourceIndex: u32, log: Log): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.outOfStack = true;
      log.addErrorFmt(this.graph.source(sourceIndex), compose.loc, 'Maximum "composes" depth exceeded');
      return;
    }
    const x = compose.from;
    if (x !== null && x.kind === SpecifierTag.ImportRecordIndex) {
      const importRecordIndex = x.value;
      // it is imported
      const otherIndex = this.graph.importRecord(sourceIndex, importRecordIndex).sourceIndex;
      if (!indexIsValid(otherIndex)) return;
      const otherSheet = this.graph.stylesheet(otherIndex);
      if (otherSheet === null) {
        const source = this.graph.source(sourceIndex);
        log.addErrorFmt(
          source,
          compose.loc,
          `Cannot use the "composes" property with the ${displayed(quote(this.graph.source(otherIndex).path.pretty))} file (it is not a CSS file)`,
        );
        return;
      }
      for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) {
        const other = otherSheet.localScope.get(name);
        if (other !== null) this.visitComposed(otherSheet, name, other, otherIndex, compose, log);
      }
      return;
    }
    if (x !== null && x.kind === SpecifierTag.Global) {
      // `foo` in `composes: foo from global` is not renamed
      for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) this.names.push({ kind: ExportedNameKind.Global, value: name });
      return;
    }
    // it is from the current file
    for (const name of smallListSlice<Vec<Bytes>, Bytes>(compose.names)) {
      const local = sheet.localScope.get(name);
      if (local === null) {
        const source = this.graph.source(sourceIndex);
        const loc = compose.loc;
        log.addErrorFmt(
          source,
          loc,
          `The name ${displayed(quote(name))} never appears in ${displayed(quote(this.graph.source(sourceIndex).path.pretty))} as a CSS modules locally scoped class name. Note that "composes" only works with single class selectors.`,
        );
        continue;
      }
      this.visitComposed(sheet, name, local, sourceIndex, compose, log);
    }
  }

  visitComposed(
    this: Pinned<ComposesVisitor>,
    sheet: Pinned<StyleSheet>,
    name: Bytes,
    local: Pinned<LocalEntry>,
    sourceIndex: u32,
    compose: Pinned<Composes>,
    log: Log,
  ): void {
    if (!cssRefCanBeComposed(local.ref_)) {
      const source = this.graph.source(sourceIndex);
      const range = new Range(compose.loc, 0);
      const x = `The composes property cannot be used with ${displayed(quote(name))}, because it is not a single class name.`;
      log.addRangeErrorFmtWithNote(source, range, x, `The definition of ${displayed(quote(name))} is here.`, new Range(local.loc, 0));
      return;
    }
    this.visitLocal(sheet, local.ref_, sourceIndex, log);
  }
}
