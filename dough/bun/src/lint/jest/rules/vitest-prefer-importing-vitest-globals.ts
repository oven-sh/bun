"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByCachedKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { type Iter, body, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Pat, PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertFirstStatement, fixerReplace } from "../../fix.ts";
import { OxlintOrder, isVitestImportSource, mentionBits_17, mentionsAny, parentExpression } from "../jest.ts";
import { HashOrder, isFull } from "../../oxlint/hash-order.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { hashbrownTableOrder } from "../../semantic/table-of-oxc.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentContaining } from "../../tokens/index.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import type { Json } from "../../../sema/json.ts";

const VITEST_GLOBALS: Lasting<string[]> = [
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "bench",
  "describe",
  "expect",
  "expectTypeOf",
  "fdescribe",
  "fit",
  "it",
  "pending",
  "test",
  "vi",
  "xdescribe",
  "xit",
  "xtest",
];

const VITEST_GLOBALS_BITS: Lasting<u32[]> = mentionBits_17(VITEST_GLOBALS);
const VITEST_GLOBAL_BITS: Lasting<u32[]> = VITEST_GLOBALS_BITS;
const VITEST_GLOBAL_BITS_AT_HAND: Inline<Lasting<u32[]>, 17> = VITEST_GLOBAL_BITS.slice();
const VITEST_PREFER_IMPORTING_VITEST_GLOBALS_AT_HAND: Inline<Lasting<string[]>, 17> = VITEST_GLOBALS.slice();

/** Enforces explicit imports from 'vitest' instead of using Vitest globals. */
export class PreferImportingVitestGlobals implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "prefer-importing-vitest-globals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferImportingVitestGlobals {
    return new PreferImportingVitestGlobals();
  }

  start(file: File): true | null {
    return mentionsAny(file, VITEST_GLOBAL_BITS) || null;
  }

  finish(cx: Pinned<Cx<PreferImportingVitestGlobals>>): void {
    vitestPreferImportingVitestGlobalsRunOnce(cx);
  }
}

const PREFER_IMPORTING_VITEST_GLOBALS: Message = Message.new("", "Do not use Vitest global functions");

function vitestPreferImportingVitestGlobalsRunOnce(cx: Pinned<Cx<PreferImportingVitestGlobals>>): void {
  const file = cx.base.file;
  // The undeclared globals, in oxlint's order. References in types count too.
  // oxlint also reports a name that's imported from another package, and its fix declares it twice.
  const missingGlobals = pinned(new Vec<string>(64));
  for (let i = 0; i < 17; i++) {
    const item = VITEST_PREFER_IMPORTING_VITEST_GLOBALS_AT_HAND[i];
    if (!mentionsBit(file, VITEST_GLOBAL_BITS_AT_HAND[i])) continue;
    const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(item)));
    referenceList(file).all.all();
    const unresolvedNamed2 = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(item)));
    referenceList(file).all.all();
    if (unresolvedNamed2.length === 0) continue;
    missingGlobals.push(item);
  }
  if (missingGlobals.length === 0) return;
  if (missingGlobals.length > 1) {
    const order = OxlintOrder.new(file);
    sortSliceByCachedKey(missingGlobals.all(), (name: string): u32 => order.rank(fileNameOf(file, name)), u32Cmp);
  }
  const globalsSpans = pinned(new Vec<Span>());
  for (const name of missingGlobals.all()) {
    const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(bytesNear(name)));
    const list = referenceList(file).all.all();
    for (const item of unresolvedNamed) {
      const reference = new Reference(file, list[item]);
      // Labels the callee, even if the reference is one of the call's arguments.
      const expr = reference.expr();
      const expr2 = expr !== null ? parentExpression(expr) : null;
      const callExpr = expr2 !== null ? expr2.asCall() : null;
      if (callExpr !== null) globalsSpans.push(callExpr.callee().outerSpan());
    }
  }
  let report: Pinned<Report>;
  if (globalsSpans.length > 0) {
    const first = globalsSpans.room[0];
    const others = subarray(globalsSpans.room, 1, globalsSpans.length);
    const firstReport = pinned(cx.report(first, PREFER_IMPORTING_VITEST_GLOBALS).firstLabel_2(ADD_THIS));
    let sum = firstReport;
    for (const other of others) {
      const f = (report: Pinned<Report>, span: Span): Pinned<Report> => {
        return pinned(report.label(span, ADD_THIS));
      };
      sum = f(sum, other);
    }
    report = sum;
  } else {
    report = cx.reportFile(PREFER_IMPORTING_VITEST_GLOBALS);
  }
  const gone = pinned(
    report
      .helpWith((): string => {
        // oxlint prints them in the order of an `FxHashSet`.
        const table = pinned(HashOrder.new<string>());
        for (const missingGlobal of missingGlobals.all()) {
          const state = fxBuildHasherBuildHasher();
          state.write(bytesNear(missingGlobal));
          state.writeU8(255);
          table.insert(state.finish(), missingGlobal);
        }
        let order: Pinned<Vec<u32>> = hashbrownTableOrder(table.hashes.all(), table.capacity);
        if (table.wasInsertAgain && isFull(table.items.length, table.capacity)) {
          const moved = mappedList<u32, u32>(order.all(), item => (item < table.hashes.length ? table.hashes.room[item] : 0));
          const grown = pinned(hashbrownTableOrder(moved.all(), table.items.length + 1));
          const all = grown.all();
          const vec = pinned(new Vec<u32>());
          for (const item of all) {
            if (item >= order.length) continue;
            vec.push(order.room[item]);
          }
          order = vec;
        }
        const all = order.all();
        const names = pinned(new Vec<string>(64));
        for (const item of all) {
          if (item >= table.items.length) continue;
          names.push(table.items.room[item]);
        }
        const globalsFounds = names.all().join(", ");
        return `Import global functions \`${globalsFounds}\` from \`vitest\` package instead of using globals.`;
      })
      .fix((fixer: File): Pinned<Fix> => {
        const table = pinned(HashOrder.new<string>());
        for (const missingGlobal of missingGlobals.all()) {
          const state = fxBuildHasherBuildHasher();
          state.write(bytesNear(missingGlobal));
          state.writeU8(255);
          table.insert(state.finish(), missingGlobal);
        }
        let order: Pinned<Vec<u32>> = hashbrownTableOrder(table.hashes.all(), table.capacity);
        if (table.wasInsertAgain && isFull(table.items.length, table.capacity)) {
          const moved = mappedList<u32, u32>(order.all(), item => (item < table.hashes.length ? table.hashes.room[item] : 0));
          const grown = pinned(hashbrownTableOrder(moved.all(), table.items.length + 1));
          const all = grown.all();
          const vec = pinned(new Vec<u32>());
          for (const item of all) {
            if (item >= order.length) continue;
            vec.push(order.room[item]);
          }
          order = vec;
        }
        const all = order.all();
        const names = pinned(new Vec<string>(64));
        for (const item of all) {
          if (item >= table.items.length) continue;
          names.push(table.items.room[item]);
        }
        return buildFix(file, names.all().join(", "), fixer);
      }),
  );
  gone.drop();
}

const ADD_THIS: string = "Add this global vitest import";

function buildFix(file: File, globalsImports: string, fixer: File): Fix {
  let vitestEsmImport: ImportEntry | null = null;
  outer: for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
    for (const item of all) {
      const it = new ImportEntry(declaration, item);
      if (isVitestImportSource(it.declaration.spec().bytes()) && !it.isType()) {
        vitestEsmImport = it;
        break outer;
      }
    }
    for (const importImportName of importImportNames) {
      const it = new ImportEntry(declaration, importImportName);
      if (isVitestImportSource(it.declaration.spec().bytes()) && !it.isType()) {
        vitestEsmImport = it;
        break outer;
      }
    }
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      const it = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
      if (isVitestImportSource(it.declaration.spec().bytes()) && !it.isType()) {
        vitestEsmImport = it;
        break outer;
      }
    }
  }
  if (vitestEsmImport !== null && vitestEsmImport.importName.kind === ImportImportNameKind.Name) {
    // `import { .. } from "vitest"`: insert after the last name.
    const statementSpan = vitestEsmImport.declaration.stmt().span();
    let source: Bytes = slice(file, statementSpan);
    for (;;) {
      const closeBracePos = immutableLastIndexOfChar(source, ch("}"));
      if (closeBracePos === null) break;
      source = closeBracePos <= source.length ? cut(source, 0, closeBracePos) : NOTHING;
      if (commentContaining(file, (statementSpan.start + (closeBracePos >>> 0)) >>> 0) !== null) continue;
      const trimmed = trimUnicodeWhitespaceEnd(source);
      const comma = endsWithText(trimmed, ",") ? "" : ",";
      const replaced = Span.new(
        (statementSpan.start + (trimmed.length >>> 0)) >>> 0,
        (((statementSpan.start + (closeBracePos >>> 0)) >>> 0) + 1) >>> 0,
      );
      return fixerReplace(fixer, replaced, `${comma} ${globalsImports} }`);
    }
  } else if (vitestEsmImport !== null && vitestEsmImport.importName.kind === ImportImportNameKind.Default) {
    const local = vitestEsmImport.importName.value;
    // `import vitest from "vitest"`
    return fixerInsertAfter(fixer, local.span(), `, { ${globalsImports} }`);
  }
  // `const { .. } = require("vitest")`
  const all = referenceList(file).unresolvedNamed(file.atoms.intern(letters("require")));
  const list = referenceList(file).all.all();
  for (const item of all) {
    const expr: Expr | null = new Reference(file, list[item]).expr();
    if (expr === null) continue;
    const f = (reference: Expr): [Expr, Name] | null => {
      const call = parentExpression(reference);
      if (call === null) return null;
      const call2 = call.asCall();
      if (call2 === null) return null;
      const arguments_ = call2.args();
      const expr = arguments_.first(Expr);
      if (!(expr !== null && arguments_.getLen(Expr) === 1 && !expr.isParenthesized())) return null;
      const source = expr.asString();
      if (source === null) return null;
      return isVitestImportSource(source.bytes()) ? [call, source] : null;
    };
    const exprF = f(expr);
    if (exprF === null) continue;
    const call = exprF[0];
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: call }));
    let varDecl: VarDecl | null = null;
    for (let it: Node | null = iterator.next(); it !== null; it = iterator.next()) {
      const varDecl2: VarDecl | null = it.kind === NodeKind.VarDecl ? it.value : null;
      if (varDecl2 !== null) {
        varDecl = varDecl2;
        break;
      }
    }
    if (varDecl === null) break;
    const kind = varDecl.pat().kind();
    if (kind.kind !== PatKindTag.Object) continue;
    const properties = kind.value;
    const text = pinned(Buf.ofText("{ "));
    for (const property of properties.each(PatProp)) {
      if (property.isRest()) continue;
      text.add(property.text());
      text.addShort(0x202cn, 2);
    }
    text.addText(globalsImports);
    const rest = properties.find(PatProp, property => property.isRest());
    if (rest !== null) {
      text.addShort(0x202cn, 2);
      text.add(rest.text());
    }
    text.addShort(0x7d20n, 2);
    return fixerReplace<Pat, Pinned<Buf>>(fixer, varDecl.pat(), text);
  }
  let importSource: Name | null;
  if (vitestEsmImport !== null) {
    importSource = vitestEsmImport.declaration.spec();
  } else {
    const unresolvedNamed = referenceList(file).unresolvedNamed(file.atoms.intern(letters("require")));
    referenceList(file).all.all();
    const unresolvedNamed2 = referenceList(file).unresolvedNamed(file.atoms.intern(letters("require")));
    const rawReferences = referenceList(file).all.all();
    let expr: [Expr, Name] | null = null;
    for (const item of unresolvedNamed2) {
      const expr2: Expr | null = new Reference(file, rawReferences[item]).expr();
      if (expr2 === null) continue;
      const f = (reference: Expr): [Expr, Name] | null => {
        const call = parentExpression(reference);
        if (call === null) return null;
        const call2 = call.asCall();
        if (call2 === null) return null;
        const arguments_ = call2.args();
        const expr = arguments_.first(Expr);
        if (!(expr !== null && arguments_.getLen(Expr) === 1 && !expr.isParenthesized())) return null;
        const source = expr.asString();
        if (source === null) return null;
        return isVitestImportSource(source.bytes()) ? [call, source] : null;
      };
      const f2 = f(expr2);
      if (f2 === null) continue;
      expr = f2;
      break;
    }
    const expr2 = expr;
    importSource = expr2 !== null ? expr2[1] : null;
  }
  const importSource2: Bytes = importSource !== null ? importSource.bytes() : letters("vitest");
  // oxlint inserts it on the first line, above `// @ts-nocheck` and `"use strict"`.
  const buf = pinned(new Buf());
  const bytess: Lasting<Bytes[]> = [letters("import { "), bytesNear(globalsImports), letters(" } from '"), importSource2, letters("';")];
  for (const item of bytess) buf.add(item);
  return fixerInsertFirstStatement(fixer, buf.bytes());
}
