"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiAlphanumeric, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, indexOf } from "../../bun-core/string/immutable.ts";
import {
  findJsLineBreak,
  jsLineBreakLenBack,
  jsWhitespaceLenBack,
  trimJsWhitespace,
  trimJsWhitespaceStart,
} from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfNameNameAndImportExportRecordWhen } from "../../common/manuals.ts";
import { ExportSpec, type Import, ImportSpec, ModuleNameKind } from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, type List, body } from "../ast/index.ts";
import { type JSDoc, JSDocTag, JSDocTagKindPart, jsDocsAt, jsdoc, slice } from "../ast/jsdoc.ts";
import { type Ident, type Name, OfNameName } from "../ast/name.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../ast/stmt.ts";
import { parseError } from "../linter/syntax/index.ts";
import { type File, groupedExpr } from "../runner.ts";
import { fileNameOf } from "../source.ts";
import { Span } from "../span.ts";
import { TokenKind, type TokensToken, comments, commentsBefore } from "../tokens/index.ts";
import { type FxHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../sema/hir.ts";

export function whenEq(self: When, other: When): boolean {
  return self === other;
}

/** An `ExportMap`. */
export class ExportRecord implements Value {
  constructor(
    readonly path: Bytes,
    /** If there's an error, all the fields below are empty. */
    readonly errors: Inline<Pinned<Vec<ParseError>>>,
    /** True if `parse` returns `null` because the file is neither unambiguously a module nor has an `import()`. */
    public isNull: boolean,
    /** `parseGoal === 'Module'` */
    public isModule: boolean,
    /** From the first block comment with `@module`. */
    public doc: Doc | null,
    /** Every `namespace.set`, in order. A later one with the same name replaces the value but keeps the position. */
    readonly namespace: Inline<Pinned<Records<Entry>>>,
    /** Every `reexports.set`, in order. */
    readonly reexports: Inline<Pinned<Vec<Reexport>>>,
    /** The specifier of each `dependencies.add`. */
    readonly starExports: Inline<Pinned<Vec<Bytes>>>,
    /** Every `captureDependency`, after every `processDynamicImport`. */
    readonly imports: Inline<Pinned<Vec<Dependency>>>,
  ) {}

  moved(): ExportRecord {
    return new ExportRecord(
      this.path,
      this.errors.moved(),
      this.isNull,
      this.isModule,
      this.doc,
      this.namespace.moved(),
      this.reexports.moved(),
      this.starExports.moved(),
      this.imports.moved(),
    );
  }
}

/** The error the parser throws: `message`, `lineNumber`, `column`. */
export class ParseError implements Value {
  constructor(
    readonly message: Bytes,
    /** 0 if the error has no position. */
    readonly line: u32,
    readonly column: u32,
  ) {}
}

export class Entry implements Value {
  constructor(
    /** `null` is `undefined`, which is the `name` of a node that has none. */
    public name: Bytes | null,
    public doc: Docs,
    /** The specifier of the `import * as` that `namespace` resolves. */
    public namespaceOf: Bytes | null,
    public when: When,
  ) {}

  moved(): Entry {
    return new Entry(this.name, this.doc, this.namespaceOf, this.when);
  }

  become(this: Pinned<Entry>, other: Entry): void {
    this.name = other.name;
    this.doc = other.doc;
    this.namespaceOf = other.namespaceOf;
    this.when = other.when;
  }

  key(this: Pinned<Entry>): Bytes | null {
    return this.name;
  }
}

export function whenHash_51(self: When, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** How a `namespace.set` depends on `isEsModuleInteropTrue`. */
export const enum When {
  Always,
  WithInterop,
  /** And `!namespace.has(name)`. */
  WithInteropIfAbsent,
}

/** `doc`, for each `import/docstyle` value. */
class Docs implements Value {
  constructor(
    readonly jsdoc: Doc | null,
    readonly tomdoc: Doc | null,
  ) {}

  static default(): Docs {
    return new Docs(null, null);
  }
}

export class Doc implements Value {
  constructor(
    /** The description of the first tag whose title is `deprecated`. */
    readonly deprecated: Bytes | null | undefined,
  ) {}
}

export class Reexport implements Value {
  constructor(
    /** `null` is `undefined`, here and in `local`. That's the `name` of a string literal. */
    readonly name: Bytes | null,
    readonly local: Bytes | null,
    readonly source: Bytes,
  ) {}

  key(): Bytes | null {
    return this.name;
  }
}

/** A `declarationMetadata`. */
export class Dependency implements Value {
  constructor(
    /** `source.value` */
    readonly specifier: Bytes,
    /** If true, it replaces the declarations `imports` already has for the path. */
    readonly isDynamic: boolean,
    /** Without duplicates. */
    readonly importedSpecifiers: Pinned<Vec<ImportedSpecifier>>,
  ) {}
}

export const enum ImportedSpecifierKind {
  /** `'ImportDefaultSpecifier'` */
  Default,
  /** `'ImportNamespaceSpecifier'` */
  Namespace,
  Named,
}
export type ImportedSpecifier =
  | { readonly kind: ImportedSpecifierKind.Default }
  | { readonly kind: ImportedSpecifierKind.Namespace }
  | { readonly kind: ImportedSpecifierKind.Named; readonly value: Bytes };

const DEFAULT: Bytes = bytesOf("default");

/**
 * A budget for the work `typeScriptExport` repeats for names it has already exported. Without a limit, that work is
 * quadratic in the size of the file.
 */
const REPEATED_WORK_LIMIT: usize = 0x400;

/** `unambiguous.test`: `/(^|[;})])\s*(export|import)((\s+\w)|(\s*[{*=]))|import\(/m` */
export function mayBeModule(text: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const found = indexOf(cut(text, from), letters("port"));
    if (found === null) break;
    const port = from + found;
    from = port + 4;
    const x = cut(text, 0, port);
    let before: Bytes;
    let isImport: boolean;
    if (x.length >= 2 && x[x.length - 2] === ch("i") && x[x.length - 1] === ch("m")) {
      const before2 = cut(x, 0, x.length - 2);
      before = before2;
      isImport = true;
    } else if (x.length >= 2 && x[x.length - 2] === ch("e") && x[x.length - 1] === ch("x")) {
      const before2 = cut(x, 0, x.length - 2);
      before = before2;
      isImport = false;
    } else {
      continue;
    }
    const after = cut(text, from);
    if (isImport && after.length > 0 && after[0] === ch("(")) return true;
    const next = trimJsWhitespaceStart(after);
    let isFollowed: boolean;
    if (next.length > 0 && (next[0] === ch("{") || next[0] === ch("*") || next[0] === ch("="))) {
      isFollowed = true;
    } else if (next.length > 0 && next[0] === ch("_")) {
      isFollowed = next.length < after.length;
    } else if (next.length > 0) {
      const c = next[0];
      isFollowed = next.length < after.length && isAsciiAlphanumeric(c);
    } else {
      isFollowed = false;
    }
    if (isFollowed && startsStatement(before)) return true;
  }
  return false;
}

/** True if `/(^|[;})])\s*$/m` matches `before`. */
function startsStatement(before: Bytes): boolean {
  for (;;) {
    if (before.length === 0 || jsLineBreakLenBack(before) > 0) return true;
    const len = jsWhitespaceLenBack(before);
    if (len === 0) {
      if (before.length > 0 && (before[before.length - 1] === 59 || before[before.length - 1] === 125 || before[before.length - 1] === 41))
        return true;
      return false;
    }
    before = cut(before, 0, before.length - len);
  }
}

/** `unambiguous.isModule` */
export function isModule(file: File): boolean {
  let found: boolean = false;
  for (const it of body(file).each(Stmt)) {
    const tag = it.tag();
    let holds: boolean;
    switch (tag) {
      case StmtTag.Import:
      case StmtTag.ExportNamed:
      case StmtTag.ExportStar:
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds || it.isExported()) {
      found = true;
      break;
    }
  }
  return found;
}

/** An element with a default, or after `...`, is passed to the callback as is, even if it's a pattern. */
export function recursivePatternCapture(pattern: Pat, callback: (a: Pat) => void): void {
  const pending = pinned(new Vec<[Pat, boolean]>(128));
  pending.push([pattern, true]);
  // A stack with the next pattern on top, each with a flag for whether to descend into it. Iterative, because a
  // pattern can be nested too deeply for recursion.
  while (pending.length > 0) {
    const [pat, isEntered] = pending.pop();
    const kind = pat.kind();
    switch (kind.kind) {
      case PatKindTag.Object: {
        const properties = kind.value;
        if (isEntered) {
          const iterator: Pinned<Iter<PatProp>> = properties.iter();
          for (let it: PatProp | null = iterator.nextBack(PatProp); it !== null; it = iterator.nextBack(PatProp)) {
            pending.push([it.value(), !it.isRest() && it.default() === null]);
          }
          continue;
        }
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        if (isEntered) {
          const iterator: Pinned<Iter<PatElem>> = elements.iter();
          for (let next: PatElem | null = iterator.nextBack(PatElem); next !== null; next = iterator.nextBack(PatElem)) {
            const f = (it: PatElem): [Pat, boolean] | null => {
              const pat = it.pat();
              if (pat === null) return null;
              return [pat, !it.isRest() && it.default() === null];
            };
            const pat = f(next);
            if (pat === null) continue;
            pending.push(pat);
          }
          continue;
        }
        break;
      }
      case PatKindTag.Missing:
        continue;
    }
    callback(pat);
  }
}

/**
 * `captureDoc` for the node that starts at `node`. `null` if there are no comments before it, in which case
 * `captureDoc` tries its next argument.
 */
function captureDoc(file: File, node: u32): Docs | null {
  const iterator = pinned(commentsBefore(file, Span.empty(node)));
  const comments = pinned(new Vec<TokensToken>(80));
  for (let next = iterator.next(); next !== null; next = iterator.next()) comments.push(next);
  return comments.length !== 0 ? new Docs(captureJsDoc(file, comments.all()), captureTomDoc(comments.all())) : null;
}

/** The parts of a comment's tags that are used. */
class Tags implements Value {
  constructor(
    /** The description of the first tag whose title is `deprecated`. */
    readonly deprecated: Bytes | null | undefined,
    /** True if any tag's title is `module`. */
    readonly hasModule: boolean,
  ) {}

  withDeprecated(value: Bytes | null | undefined): Tags {
    "use inline";
    return new Tags(value, this.hasModule);
  }

  withHasModule(value: boolean): Tags {
    "use inline";
    return new Tags(this.deprecated, value);
  }
}

/**
 * The parts of `doctrine.parse(comment.value, { unwrap: true })` that are used. Unlike this port, doctrine stops at
 * the first tag it can't parse, and also reads a comment that starts with a single `*`.
 */
function tagsOf(file: File, comment: TokensToken): Tags {
  let tags: Tags = new Tags(undefined, false);
  const doc = jsDocsAt(file, comment.raw.start);
  const all: Lasting<JSDoc[]> = doc !== null ? [doc] : [];
  for (const part of all) {
    const text = part.text;
    for (const tag of part.tags) {
      const span = Span.new(tag.at, tag.nameEnd);
      const raw = slice(text, span);
      const tag2 = pinned(new JSDocTag(new JSDocTagKindPart(raw), text, tag));
      const parsed = tag2.kind.parsed();
      if (isText(parsed, "deprecated") && tags.deprecated === undefined) {
        const description = pinned(tag2.comment().parsedPreservingWhitespace());
        const description2 = trimJsWhitespace(description.bytes());
        tags = tags.withDeprecated(description2.length !== 0 ? kept(description2) : null);
      } else if (isText(parsed, "module")) {
        tags = tags.withHasModule(true);
      }
    }
  }
  return tags;
}

/** The last block comment wins. */
function captureJsDoc(file: File, comments: Lasting<TokensToken[]>): Doc | null {
  let last: TokensToken | null = null;
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i];
    if (comment.raw.kind === TokenKind.Block) {
      last = comment;
      break;
    }
  }
  if (last === null) return null;
  return new Doc(tagsOf(file, last).deprecated);
}

function captureTomDoc(comments: Lasting<TokensToken[]>): Doc | null {
  // "collect lines up to first paragraph break"
  const all = pinned(new Vec<Bytes>());
  for (const comment of comments) {
    const rest = trimJsWhitespace(comment.commentValue());
    if (rest.length === 0) break;
    all.push(rest);
  }
  let lines = all.all();
  const left = lines;
  if (left.length > 0) lines = subarray(left, 1);
  if (left.length === 0) return null;
  const first = left[0];
  let status: Bytes | null = null;
  for (const item of [letters("Public:"), letters("Internal:"), letters("Deprecated:")] as const) {
    if (startsWith(first, item)) {
      status = item;
      break;
    }
  }
  if (status === null) return null;
  const joined = pinned(Buf.of(cut(first, status.length)));
  for (const line of lines) {
    joined.push(ch(" "));
    joined.add(line);
  }
  // `\s*(.+)`
  const rest = trimJsWhitespaceStart(joined.bytes());
  const jsLineBreak = findJsLineBreak(rest);
  const description = cut(rest, 0, jsLineBreak !== null ? jsLineBreak[0] : rest.length);
  return description.length !== 0 ? new Doc(isText(status, "Deprecated:") ? kept(description) : undefined) : null;
}

/**
 * `range[0]` of the `body` node that corresponds to `stmt`. For an exported declaration, that's the
 * `ExportNamedDeclaration` around it.
 */
function startOf(stmt: Stmt): u32 {
  "use inline";
  return (stmt.exportSpan() ?? stmt.span()).start;
}

/** `id.name` of a declaration. `null` for a kind that has no `id`, `Some(None)` if the `id` isn't an `Identifier`. */
function idName(declaration: Stmt): Name | null | undefined {
  const kind = declaration.kind();
  let id: Ident | null;
  switch (kind.kind) {
    case StmtKindTag.Fn:
      id = kind.value.getName();
      break;
    case StmtKindTag.Class:
      id = kind.value.getName();
      break;
    case StmtKindTag.Interface:
      id = kind.value.getName();
      break;
    case StmtKindTag.TypeAlias:
      id = kind.value.getName();
      break;
    case StmtKindTag.Enum:
      id = kind.value.getName();
      break;
    case StmtKindTag.Module: {
      const it = kind.value;
      const name = it.getName();
      if (name.kind === ModuleNameKind.Ident && it.nested() === null) {
        id = name.value;
      } else {
        if (name.kind === ModuleNameKind.Global) return fileNameOf(declaration.file, "global");
        id = null;
      }
      break;
    }
    default:
      return undefined;
  }
  return id !== null ? id.name : null;
}

/** `ImportExportVisitorBuilder` */
class Visitor implements Value {
  constructor(
    readonly file: File,
    readonly exportMap: Inline<Pinned<ExportRecord>>,
    /** `Namespace.namespaces` */
    readonly namespaces: Inline<Pinned<HashMap<Name, Bytes, typeof OfNameName>>>,
    /** The entries whose `namespace` getter lazily looks a name up in `namespaces`. */
    readonly getters: Inline<Pinned<Vec<[usize, Name]>>>,
    /** For each name, the file's statements that `typeScriptExport` treats as its declarations. */
    public declarations: Pinned<HashMap<Name, Pinned<Vec<Stmt>>, typeof OfNameName>> | null,
    /** The names whose declarations `typeScriptExport` has exported, each with how much work that was. */
    readonly exported: Inline<Pinned<HashMap<[Name, When], usize, typeof OfNameNameAndImportExportRecordWhen>>>,
    public repeatedWork: usize,
    /** The names of one `importedSpecifiers`. */
    readonly imported: Inline<Pinned<HashSet<Name, typeof OfNameName>>>,
  ) {}

  /** `exportMap.namespace.set`. Returns the entry's index. */
  set(this: Pinned<Visitor>, name: Bytes | null, doc: Docs, when: When): usize {
    "use inline";
    this.exportMap.namespace.push(new Entry(name !== null ? kept(name) : null, doc, /* namespaceOf */ null, when));
    return this.exportMap.namespace.length - 1;
  }

  /** `namespace.add`, to the entry at `object`. */
  add(this: Pinned<Visitor>, object: usize, identifier: Name): void {
    if (this.namespaces.has(identifier)) {
      this.getters.push([object, identifier]);
    }
  }

  /** `source` is `null` if `stmt` has no `from`. */
  captureDependency(this: Pinned<Visitor>, stmt: Stmt, source: Bytes | null, importedSpecifiers: Pinned<Vec<ImportedSpecifier>>): void {
    "use inline";
    const moduleSpecifierSpan = stmt.moduleSpecifierSpan();
    if (!(source !== null && moduleSpecifierSpan !== null)) return;
    this.exportMap.imports.push(new Dependency(kept(source), false, importedSpecifiers));
  }

  /**
   * `captureDependencyWithSpecifiers` for an `ImportDeclaration`. It ignores every `ExportSpecifier`, so exports
   * don't need it.
   */
  captureDependencyWithSpecifiers(this: Pinned<Visitor>, stmt: Stmt, n: Import): void {
    const named = n.named();
    const importedSpecifier: ImportedSpecifier | null = n.default() !== null ? { kind: ImportedSpecifierKind.Default } : null;
    const whole: ImportedSpecifier | null = n.namespace() !== null ? { kind: ImportedSpecifierKind.Namespace } : null;
    const importedSpecifiers = pinned(new Vec<ImportedSpecifier>());
    for (const item of [importedSpecifier, whole] as const) {
      if (item === null) continue;
      importedSpecifiers.push(item);
    }
    this.imported.places.clear();
    this.imported.all.length = 0;
    for (const specifier of named.each(ImportSpec)) {
      const imported = specifier.imported().name;
      if (this.imported.insert(imported)) importedSpecifiers.push({ kind: ImportedSpecifierKind.Named, value: kept(imported.bytes()) });
    }
    this.captureDependency(stmt, n.spec().bytes(), importedSpecifiers);
  }

  /** `processSpecifier` for an `ExportSpecifier`. */
  processSpecifier(this: Pinned<Visitor>, specifier: ExportSpec, nsource: Bytes | null): void {
    const it = specifier.local();
    const exported = specifier.exported();
    const local = !it.isString() ? it.name : null;
    if (nsource === null) {
      const object = this.set(exported.bytes(), Docs.default(), When.Always);
      if (local !== null) this.add(object, local);
      return;
    }
    this.exportMap.reexports.push(
      new Reexport(!exported.isString() ? kept(exported.name.bytes()) : null, local !== null ? kept(local.bytes()) : null, kept(nsource)),
    );
  }

  /** Sets the names of a `VariableDeclaration`, each with its declarator's docs. */
  setVariables(this: Pinned<Visitor>, declarations: List<VarDecl>, when: When, docOf: (a: VarDecl) => Docs | null): void {
    for (const d of declarations.each(VarDecl)) {
      const doc = docOf(d) ?? Docs.default();
      recursivePatternCapture(d.pat(), id => {
        const ident = id.asIdent();
        this.set(ident !== null ? ident.bytes() : null, doc, when);
      });
    }
  }

  /** `build(astNode)[astNode.type]()` */
  visit(this: Pinned<Visitor>, astNode: Stmt): void {
    const file = this.file;
    const start = startOf(astNode);
    const kind = astNode.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportDefault: {
        const declaration = kind.value;
        const exportMeta = captureDoc(file, start) ?? Docs.default();
        const object = this.set(DEFAULT, exportMeta, When.Always);
        const identifier = declaration.asIdent();
        if (identifier !== null) {
          this.add(object, identifier);
          return;
        }
        return;
      }
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        const alias = kind.alias;
        const source: Bytes = spec !== null ? spec.bytes() : NOTHING;
        this.captureDependency(astNode, source, new Vec<ImportedSpecifier>());
        this.exportMap.starExports.push(kept(source));
        if (alias !== null) {
          this.set(alias.bytes(), Docs.default(), When.Always);
          return;
        }
        return;
      }
      case StmtKindTag.Import: {
        const import_ = kind.value;
        this.captureDependencyWithSpecifiers(astNode, import_);
        const ns = import_.namespace();
        if (ns !== null) {
          this.namespaces.insert(ns.name, import_.spec().bytes());
          return;
        }
        return;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        let source: Bytes | null;
        if (export_.hasFrom()) {
          const spec = export_.spec();
          source = spec !== null ? spec.bytes() : NOTHING;
        } else {
          source = null;
        }
        this.captureDependency(astNode, source, new Vec<ImportedSpecifier>());
        for (const specifier of export_.items().each(ExportSpec)) this.processSpecifier(specifier, source);
        return;
      }
      case StmtKindTag.ExportAssign: {
        const expression = kind.value;
        const expressionKind = expression.kind();
        let exportedName: Name | null;
        switch (expressionKind.kind) {
          case ExprKindTag.Ident:
            exportedName = expressionKind.value;
            break;
          case ExprKindTag.Fn: {
            const name = expressionKind.value.getName();
            exportedName = name !== null ? name.name : null;
            break;
          }
          case ExprKindTag.Class: {
            const name = expressionKind.value.getName();
            exportedName = name !== null ? name.name : null;
            break;
          }
          default:
            exportedName = null;
        }
        this.typeScriptExport(astNode, exportedName, When.Always);
        return;
      }
      case StmtKindTag.ExportAsNamespace: {
        const name = kind.value;
        this.typeScriptExport(astNode, name, When.WithInterop);
        return;
      }
    }
    if (astNode.isDefaultExport()) {
      const doc = captureDoc(file, start) ?? Docs.default();
      this.set(DEFAULT, doc, When.Always);
      return;
    }
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        if (astNode.isExported()) {
          const statementDoc: Docs | null = captureDoc(file, start);
          this.setVariables(declarations, When.Always, d => {
            return captureDoc(file, d.span().start) ?? statementDoc;
          });
          return;
        }
        break;
      }
    }
    if (astNode.isExported()) {
      const name = idName(astNode);
      if (name !== undefined) {
        const doc = captureDoc(file, start) ?? Docs.default();
        this.set(name !== null ? name.bytes() : null, doc, When.Always);
      }
    }
  }

  exportedDecls(this: Pinned<Visitor>, exportedName: Name): Vec<Stmt> {
    const file = this.file;
    if (this.declarations === null) {
      const declarations = pinned(HashMap.default2<Name, Pinned<Vec<Stmt>>, typeof OfNameName>(OfNameName));
      for (const stmt of body(file).each(Stmt)) {
        if (stmt.isExported()) continue;
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Var) {
          for (const varDecl of kind.value.each(VarDecl)) {
            const name = varDecl.pat().asIdent();
            if (name === null) continue;
            const nameDeclarations = declarations.getOrInsertWith(name, () => new Vec<Stmt>(64));
            if (!(nameDeclarations.length > 0 && nameDeclarations.room[nameDeclarations.length - 1].eq(stmt))) nameDeclarations.push(stmt);
          }
        } else {
          if (kind.kind !== StmtKindTag.Fn || !kind.value.hasBody()) {
            const name = idName(stmt);
            const name2 = name !== undefined ? name : null;
            const all: Lasting<Name[]> = name2 !== null ? [name2] : [];
            for (const item of all) {
              const nameDeclarations = declarations.getOrInsertWith(item, () => new Vec<Stmt>(64));
              if (!(nameDeclarations.length > 0 && nameDeclarations.room[nameDeclarations.length - 1].eq(stmt)))
                nameDeclarations.push(stmt);
            }
          }
        }
      }
      this.declarations = declarations;
    }
    const declarations = this.declarations;
    const eq2 = declarations.lookUp(exportedName);
    return eq2 !== undefined ? eq2.clone() : new Vec<Stmt>(64);
  }

  /** "This doesn't declare anything, but changes what's being exported." */
  typeScriptExport(this: Pinned<Visitor>, astNode: Stmt, exportedName: Name | null, when: When): void {
    const file = this.file;
    if (exportedName !== null) {
      const cost: usize | null = this.exported.get([exportedName, when]);
      if (cost !== null) {
        this.repeatedWork = saturatingAddUsize(this.repeatedWork, cost);
        if (this.repeatedWork > REPEATED_WORK_LIMIT) return;
      }
    }
    const exportedDecls: [Name, Pinned<Vec<Stmt>>] | null = exportedName !== null ? [exportedName, this.exportedDecls(exportedName)] : null;
    if (!(exportedDecls !== null && exportedDecls[1].length !== 0)) {
      // "Export is not referencing any local declaration, must be re-exporting"
      const doc = captureDoc(file, astNode.span().start) ?? Docs.default();
      this.set(DEFAULT, doc, when);
      return;
    }
    const [exportedDeclsExportedName, exportedDecls2] = exportedDecls;
    const before = this.exportMap.namespace.length;
    const count = exportedDecls2.length;
    this.set(DEFAULT, Docs.default(), When.WithInteropIfAbsent);
    for (const decl of exportedDecls2.all()) {
      const declDoc = captureDoc(file, decl.span().start);
      const kind = decl.kind();
      if (kind.kind !== StmtKindTag.Module) {
        // "Export as default"
        this.set(DEFAULT, declDoc ?? Docs.default(), when);
        continue;
      }
      const module = kind.value;
      for (const moduleBlockNode of module.body().each(Stmt)) {
        // "Export-assignment exports all members in the namespace, explicitly exported or not."
        const start = startOf(moduleBlockNode);
        const kind = moduleBlockNode.kind();
        if (kind.kind === StmtKindTag.Var) {
          const declarations = kind.value;
          const namespaceDecl = moduleBlockNode.spanWithoutExport().start;
          const doc = declDoc ?? captureDoc(file, namespaceDecl) ?? captureDoc(file, start);
          this.setVariables(declarations, when, given => doc);
          continue;
        }
        let name: Name | null;
        if (kind.kind === StmtKindTag.ImportEquals) {
          name = kind.value.getName().name;
        } else {
          // Upstream throws if there's no `id`.
          const moduleBlockNodeName = idName(moduleBlockNode);
          if (moduleBlockNodeName !== undefined) name = moduleBlockNodeName;
          else continue;
        }
        const doc = captureDoc(file, start) ?? Docs.default();
        this.set(name !== null ? name.bytes() : null, doc, when);
      }
    }
    const cost = count + this.exportMap.namespace.length - before;
    this.exported.insert([exportedDeclsExportedName, when], cost);
  }
}

/** `processDynamicImport` for every `ImportExpression`. Returns true if there's at least one. */
function processDynamicImports(file: File, imports: Pinned<Vec<Dependency>>): boolean {
  let hasDynamicImports: boolean = false;
  const sources = pinned(new Vec<[u32, Name]>(64));
  for (const item of file.exprsOf(ExprTag.ImportCall)) {
    const e = groupedExpr(file, item);
    hasDynamicImports = true;
    const kind = e.kind();
    if (kind.kind === ExprKindTag.ImportCall) {
      const source = kind.args.first(Expr);
      if (source !== null) {
        const value = source.asString();
        if (value !== null) sources.push([source.span().start, value]);
      }
    }
  }
  sortSliceUnstableByKey<[u32, Name], u32>(sources.all(), it => it[0], u32Cmp);
  for (const source of sources.all()) {
    imports.push(new Dependency(kept(source[1].bytes()), true, vecOf([{ kind: ImportedSpecifierKind.Namespace }])));
  }
  return hasDynamicImports;
}

/** `ExportMapBuilder.parse` */
export function read(file: File): ExportRecord {
  const exportMap = pinned(
    new ExportRecord(
      kept(file.path),
      /* errors */ new Vec<ParseError>(),
      /* isNull */ false,
      /* isModule */ false,
      /* doc */ null,
      /* namespace */ new Records<Entry>(),
      new Vec<Reexport>(),
      /* starExports */ new Vec<Bytes>(),
      /* imports */ new Vec<Dependency>(),
    ),
  );
  const err = parseError(file);
  if (err !== null) {
    const message = stripPrefix(err.message.bytes(), "Parsing error: ");
    exportMap.errors.push(new ParseError(kept(message ?? err.message.bytes()), err.line, err.column));
    return exportMap.moved();
  }
  const hasDynamicImports = processDynamicImports(file, exportMap.imports);
  exportMap.isModule = isModule(file);
  if (!exportMap.isModule && !hasDynamicImports) {
    exportMap.isNull = true;
    return exportMap.moved();
  }
  // "attempt to collect module doc"
  const iterator = pinned(comments(file));
  const all = pinned(new Vec<TokensToken>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.raw.kind !== TokenKind.Block) continue;
    if (!contains(next.text(), letters("@module"))) continue;
    all.push(next);
  }
  let left = all.all();
  let found: Tags | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const tags = tagsOf(file, left2[0]);
    if (tags.hasModule) {
      found = tags;
      break;
    }
  }
  exportMap.doc = found !== null ? new Doc(found.deprecated) : null;
  const visitor = pinned(
    new Visitor(
      file,
      exportMap.moved(),
      /* namespaces */ HashMap.default2(OfNameName),
      /* getters */ new Vec<[usize, Name]>(),
      /* declarations */ null,
      /* exported */ HashMap.default2(OfNameNameAndImportExportRecordWhen),
      /* repeatedWork */ 0,
      /* imported */ HashSet.default2(OfNameName),
    ),
  );
  for (const astNode of body(file).each(Stmt)) visitor.visit(astNode);
  // Upstream checks `namespace.size > 0`. With `esModuleInterop` the first recorded `set` always executes, so a
  // non-empty list means the same.
  if (visitor.exportMap.namespace.length !== 0) visitor.set(DEFAULT, Docs.default(), When.WithInteropIfAbsent);
  const names = visitor.getters.all();
  for (const [object, identifier] of names) {
    if (object < visitor.exportMap.namespace.length) {
      const entry = visitor.exportMap.namespace.room[object];
      const eq2 = visitor.namespaces.lookUp(identifier);
      entry.namespaceOf = eq2 !== undefined ? kept(eq2) : null;
    }
  }
  return visitor.exportMap.moved();
}
