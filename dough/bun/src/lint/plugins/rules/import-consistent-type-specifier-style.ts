"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText } from "../../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { defined } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, lastIndexOf, rsplitOnceChar } from "../../../bun-core/string/immutable.ts";
import { type Import, ImportSpec, KeyKindTag, Prop } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore2, fixerRemove, fixerReplace, vecIntoFix } from "../../fix.ts";
import { Parser } from "../../language.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { printString } from "../../oxlint/codegen.ts";
import { fileName, findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokenAfter, tokensAfter } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce or ban the use of inline type-only markers for named imports. */
export class ConsistentTypeSpecifierStyle implements Value {
  constructor(readonly value: Mode) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "consistent-type-specifier-style", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(options: Lasting<Json[]>): ConsistentTypeSpecifierStyle {
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new ConsistentTypeSpecifierStyle(
      optionsStr !== null && optionsStr === "prefer-inline"
        ? Mode.Inline
        : optionsStr !== null && optionsStr === "prefer-top-level-if-only-type-imports"
          ? Mode.TopLevelIfOnlyTypeImports
          : Mode.TopLevel,
    );
  }

  start(file: File): true | null {
    "use inline";
    const language = file.language;
    // oxlint decides by the file name. espree's AST has no type nodes.
    const canHaveTypes = language.isOxlint ? !file.isJs : language.parser !== Parser.Espree;
    return canHaveTypes ? true : null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<ConsistentTypeSpecifierStyle>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const named = import_.named();
    const mode = this.value;
    const isOxlint = cx.base.file.language.isOxlint;
    if (named.isEmpty(ImportSpec)) return;
    // oxlint requires `import type` for a declaration file, regardless of the option.
    if (import_.isTypeOnly()) {
      if (mode === Mode.Inline && !(isOxlint && isDeclarationFileImport(import_.spec().bytes()))) {
        const gone = pinned(
          cx.report(stmt, INLINE).fix(fixer => {
            const fixes = pinned(new Vec<Pinned<Fix>>());
            for (const importSpec of named.each(ImportSpec)) fixes.push(pinned(fixerInsertBefore2(fixer, importSpec, "type ")));
            const keyword = findNextTokenWithin(fixer, stmt.span(), letters("type"));
            if (keyword !== null) fixes.push(pinned(fixerRemove(fixer, Span.new(keyword, (keyword + 4) >>> 0))));
            return fixes;
          }),
        );
        gone.drop();
      }
      return;
    }
    if (!named.some(ImportSpec, importSpec => importSpec.isTypeOnly())) return;
    const isDeclarationFileImport2 = isOxlint && isDeclarationFileImport(import_.spec().bytes());
    const shouldUseTopLevel =
      isDeclarationFileImport2 ||
      mode === Mode.TopLevel ||
      holdsFor(
        mode === Mode.TopLevelIfOnlyTypeImports && !(import_.default() !== null || named.some(ImportSpec, item => !item.isTypeOnly())),
        it => it,
      );
    if (!shouldUseTopLevel) return;
    const fix = (fixer: File): Pinned<Fix> | null => {
      if (isOxlint) return reprintAsTwoImports(fixer, import_);
      return moveTypesOut(fixer, import_);
    };
    // The plugin reports a statement once if it has only inline types. oxlint does that only in its own
    // `TopLevelIfOnlyTypeImports` mode.
    const reportsWholeStatement = isOxlint
      ? mode === Mode.TopLevelIfOnlyTypeImports && !isDeclarationFileImport2
      : !(import_.default() !== null || named.some(ImportSpec, item => !item.isTypeOnly()));
    if (reportsWholeStatement) {
      cx.report(stmt, isOxlint ? TOP_LEVEL_IF_ONLY_TYPE_IMPORTS : TOP_LEVEL)
        .fix(fix)
        .drop();
      return;
    }
    const message = isDeclarationFileImport2 ? USE_TOP_LEVEL_FOR_DECLARATION_FILE_IMPORT : TOP_LEVEL;
    let cachedFix: Pinned<Fix> | null | undefined = undefined as Pinned<Fix> | null | undefined;
    for (const item of named.each(ImportSpec)) {
      if (!item.isTypeOnly()) continue;
      const gone = pinned(
        cx.report(item, message).fix((fixer): Pinned<Fix> | null => {
          if (cachedFix === undefined) cachedFix = fix(fixer);
          const cachedFixDefined = defined(cachedFix);
          return cachedFixDefined !== null ? cachedFixDefined.clone() : null;
        }),
      );
      gone.drop();
    }
  }
}

const enum Mode {
  TopLevel,
  Inline,
  TopLevelIfOnlyTypeImports,
}

const USE_TOP_LEVEL_FOR_DECLARATION_FILE_IMPORT: Message = Message.new(
  "",
  "Type imports from declaration files must use top-level `import type` syntax.",
);

const INLINE: Message = Message.new("", "Prefer using inline type specifiers instead of a top-level type-only import.");
const TOP_LEVEL: Message = Message.new("", "Prefer using a top-level type-only import instead of inline type specifiers.");

const TOP_LEVEL_IF_ONLY_TYPE_IMPORTS: Message = Message.new(
  "",
  "Prefer using a top-level type-only import instead of inline type specifiers when there are only type imports.",
);

/** The plugin's fix: removes the inline types from the statement and adds an `import type` for them after it. */
function moveTypesOut(fixer: File, import_: Import): Pinned<Fix> | null {
  "use cold";
  const stmt = import_.stmt();
  const named = import_.named();
  // upstream's `getImportText`
  const newImport = pinned(Buf.ofText("\nimport type {"));
  let count = 0;
  for (const specifier of named.each(ImportSpec)) {
    if (!specifier.isTypeOnly()) continue;
    const i = count++;
    const imported = specifier.imported();
    const local = specifier.local();
    newImport.addText(i === 0 ? "" : ", ");
    // Upstream reads `.name`, which is `undefined` for a name written as a string literal.
    const all = imported.isString() ? letters("undefined") : imported.bytes();
    newImport.add(all);
    if (imported.isString() || !imported.name.eq2(local.name)) {
      newImport.addShort(0x20736120n, 4);
      newImport.add(local.bytes());
    }
  }
  newImport.addShort(0x206d6f7266207dn, 7);
  const span = import_.specSpan();
  if (span === null) return null;
  newImport.add(slice(fixer, span));
  newImport.push(ch(";"));
  const fixes = pinned(new Vec<Pinned<Fix>>());
  const iterator = pinned(named.iter());
  let lastValue: ImportSpec | null = null;
  for (let next = iterator.nextBack(ImportSpec); next !== null; next = iterator.nextBack(ImportSpec)) {
    if (!next.isTypeOnly()) {
      lastValue = next;
      break;
    }
  }
  const default_ = import_.default();
  if (lastValue === null && default_ === null) {
    if (1 > newImport.length) return null;
    return fixerReplace<Stmt, Bytes>(fixer, stmt, cut(newImport.room, 1, newImport.length));
  }
  if (lastValue !== null) {
    for (const specifier of named.each(ImportSpec)) {
      if (!specifier.isTypeOnly()) continue;
      const f = (it: ImportSpec): Pinned<Fix> | null => {
        const at = tokenAfter(fixer, it);
        if (!(at !== null && at.isPunctuator(","))) return null;
        return pinned(fixerRemove(fixer, at));
      };
      const fix = f(specifier);
      if (fix !== null) fixes.push(fix);
      fixes.push(pinned(fixerRemove(fixer, specifier)));
    }
    const f = (it: ImportSpec): Pinned<Fix> | null => {
      const at = tokenAfter(fixer, it);
      if (!(at !== null && at.isPunctuator(","))) return null;
      return pinned(fixerRemove(fixer, at));
    };
    const fix = f(lastValue);
    if (fix !== null) fixes.push(fix);
  } else {
    if (!(lastValue === null && default_ !== null)) unreachable();
    const iterator = pinned(tokensAfter(fixer, default_));
    let token: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.isPunctuator(",")) {
        token = next;
        break;
      }
    }
    if (token === null) return null;
    const at = named.last(ImportSpec);
    if (at === null) return null;
    const iterator2 = pinned(tokensAfter(fixer, at));
    let closingBrace: TokensToken | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.isPunctuator("}")) {
        closingBrace = next;
        break;
      }
    }
    if (closingBrace === null) return null;
    fixes.push(pinned(fixerRemove(fixer, Span.new(token.raw.start, closingBrace.raw.end))));
  }
  fixes.push(fixerInsertAfter(fixer, stmt, newImport));
  return vecIntoFix(fixes, fixer);
}

/** oxlint's fix: reprints the statement as one import for the values and one for the types. */
function reprintAsTwoImports(fixer: File, import_: Import): Fix {
  "use cold";
  const yes = pinned(new Vec<ImportSpec>(96));
  const no = pinned(new Vec<ImportSpec>(96));
  for (const importSpec of import_.named().each(ImportSpec)) {
    if (importSpec.isTypeOnly()) yes.push(importSpec);
    else no.push(importSpec);
  }
  const importSource = pinned(new Buf());
  if (import_.default() !== null || no.length !== 0) {
    genImportDeclaration(import_, import_.default(), no.all(), false, importSource);
    importSource.push(10);
  }
  genImportDeclaration(import_, null, yes.all(), true, importSource);
  return fixerReplace<Stmt, Pinned<Buf>>(fixer, import_.stmt(), importSource);
}

function printModuleExportName(name: Ident, out: Pinned<Buf>): void {
  if (name.isString()) {
    printString(out, name.bytes(), ch("'"));
    return;
  }
  out.add(name.bytes());
}

/** Prints what `oxc_codegen` prints for an import of `default` and `named` from `import`'s module, with its attributes. */
function genImportDeclaration(
  import_: Import,
  default_: Ident | null,
  named: Lasting<ImportSpec[]>,
  isType: boolean,
  out: Pinned<Buf>,
): void {
  out.addText(isType ? "import type " : "import ");
  if (default_ !== null) {
    out.add(default_.bytes());
    out.addText(named.length === 0 ? " " : ", ");
  }
  for (let index = 0; index < named.length; index++) {
    const specifier = named[index];
    out.addText(index === 0 ? "{ " : ", ");
    printModuleExportName(specifier.imported(), out);
    if (!specifier.imported().name.eq2(specifier.local().name)) {
      out.addShort(0x20736120n, 4);
      out.add(specifier.local().bytes());
    }
  }
  out.addText(named.length === 0 ? "from " : " } from ");
  printString(out, import_.spec().bytes(), ch("'"));
  const attributes = import_.attributes();
  if (attributes !== null) {
    out.push(ch(" "));
    out.add(slice(import_.stmt().file, attributes.keywordSpan()));
    out.addShort(0x7b20n, 2);
    let count = 0;
    for (const entry of attributes.entries().each(Prop)) {
      const i = count++;
      out.addText(i === 0 ? " " : ", ");
      const key = entry.key();
      const keyKind = key !== null ? key.kind : null;
      if (keyKind !== null && keyKind.kind === KeyKindTag.String) {
        const key = keyKind.value;
        printString(out, key.bytes(), ch("'"));
      } else if (keyKind !== null && keyKind.kind === KeyKindTag.Ident) {
        const key = keyKind.value;
        out.add(key.bytes());
      }
      out.addShort(0x203an, 2);
      const expr = entry.value();
      const name = expr !== null ? expr.asString() : null;
      printString(out, name !== null ? name.bytes() : NOTHING, ch("'"));
    }
    out.addText(attributes.entries().isEmpty(Prop) ? "}" : " }");
  }
  out.push(ch(";"));
}

/** `./a.d.ts`, `./a.d.mts`, `./a.d.css.ts` */
function isDeclarationFileImport(source: Bytes): boolean {
  if (!contains(source, letters(".d"))) return false;
  const name = fileName(source);
  const parts = rsplitOnceChar(name, ch("."));
  if (parts !== null && parts[0].length >= 1 && isText(parts[1], "ts")) {
    const lastIndex = lastIndexOf(source, letters(".d."));
    return lastIndex !== null && lastIndex !== 0;
  }
  if (parts !== null && parts[0].length >= 1 && (isText(parts[1], "mts") || isText(parts[1], "cts"))) {
    if (source.length <= 6) return false;
    const to = source.length - 4;
    return to <= source.length && endsWithText(cut(source, 0, to), ".d");
  }
  return false;
}
