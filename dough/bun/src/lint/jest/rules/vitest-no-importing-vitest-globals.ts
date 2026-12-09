"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { ExprExpr as Expr, ImportSpec } from "../../../ahead.ts";
import type { Import } from "../../ast/decl.ts";
import type { Iter, List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { isVitestImportSource, mentionBits_3, mentionsAny } from "../jest.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const VITEST_OR_VITE_PLUS_TEST_ETC_BITS: [u32, u32, u32] = mentionBits_3(["vitest", "vite-plus/test", "@effect/vitest"]);

const START_TABLE_32: Lasting<u32[]> = [
  VITEST_OR_VITE_PLUS_TEST_ETC_BITS[0],
  VITEST_OR_VITE_PLUS_TEST_ETC_BITS[1],
  VITEST_OR_VITE_PLUS_TEST_ETC_BITS[2],
];

/** The rule disallows importing any Vitest global functions. */
export class NoImportingVitestGlobals implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Vitest, "no-importing-vitest-globals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import, StmtTag.Var]);
  }

  static new(given: Lasting<Json[]>): NoImportingVitestGlobals {
    return new NoImportingVitestGlobals();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Import]));
    if (mentionsBit(file, REQUIRE_BIT)) return on.withStmts([StmtTag.Var]);
    return on.copy();
  }

  start(file: File): true | null {
    return mentionsAny(file, START_TABLE_32) || null;
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoImportingVitestGlobals>>): void {
    const tag = node.tag();
    if (tag === StmtTag.Import) {
      const kind = node.kind();
      if (kind.kind === StmtKindTag.Import) {
        const importDecl = kind.value;
        if (isVitestImportSource(importDecl.spec().bytes())) {
          checkImport(node, importDecl, cx);
          return;
        }
      }
      return;
    }
    if (tag === StmtTag.Var) {
      const kind = node.kind();
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        checkVariableDeclaration(node, declarations, cx);
      }
    }
  }
}

const NO_IMPORTING_VITEST_GLOBALS: Message = Message.new("", "Do not `import`/`require` global functions from 'vitest'.");

const VITEST_GLOBALS: Lasting<string[]> = [
  "suite",
  "test",
  "chai",
  "describe",
  "it",
  "expectTypeOf",
  "assertType",
  "expect",
  "assert",
  "vitest",
  "vi",
  "beforeAll",
  "afterAll",
  "beforeEach",
  "afterEach",
  "onTestFailed",
  "onTestFinished",
];

const REMOVE_THIS: string = "Remove this global vitest import";

function checkImport(node: Stmt, importDecl: Import, cx: Pinned<Cx<NoImportingVitestGlobals>>): void {
  const firstGlobal = importDecl
    .named()
    .find(ImportSpec, it => !it.isTypeOnly() && !it.imported().isString() && it.local().name.isAny(VITEST_GLOBALS));
  if (firstGlobal === null) return;
  const report = pinned(cx.report(firstGlobal, NO_IMPORTING_VITEST_GLOBALS).firstLabel_2(REMOVE_THIS));
  let reportLives = true;
  try {
    const iterator: Pinned<Iter<ImportSpec>> = importDecl.named().iter();
    reportLives = false;
    let sum = report;
    let count = 0;
    for (let it: ImportSpec | null = iterator.next(ImportSpec); it !== null; it = iterator.next(ImportSpec)) {
      if (!(!it.isTypeOnly() && !it.imported().isString() && it.local().name.isAny(VITEST_GLOBALS))) continue;
      if (!(count++ >= 1)) continue;
      const f = (report: Pinned<Report>, it: ImportSpec): Pinned<Report> => {
        return pinned(report.label(it, REMOVE_THIS));
      };
      sum = f(sum, it);
    }
    const gone = pinned(
      sum.fix((fixer: File): Pinned<Fix> | null => {
        const others = bitOf(importDecl.default() !== null) + bitOf(importDecl.namespace() !== null);
        const holds =
          others === 0 &&
          importDecl
            .named()
            .every(ImportSpec, it => !it.isTypeOnly() && !it.imported().isString() && it.local().name.isAny(VITEST_GLOBALS));
        if (holds) return pinned(fixerRemove(fixer, node));
        const importText = pinned(new Buf());
        // The fix drops specifiers imported under a string name.
        for (const it of importDecl.named().each(ImportSpec)) {
          if (!(
            !(!it.isTypeOnly() && !it.imported().isString() && it.local().name.isAny(VITEST_GLOBALS)) &&
            (it.isTypeOnly() || !it.imported().isString())
          ))
            continue;
          importText.addText(importText.length === 0 ? "" : ", ");
          importText.add(it.text());
        }
        const ident = importDecl.default();
        const span = ident !== null ? ident.span() : null;
        const start = span ?? importDecl.namespaceSpan();
        let span2: Span | null;
        if (start !== null) {
          span2 = start;
        } else {
          const named = importDecl.named().first(ImportSpec);
          span2 = named !== null ? named.span() : null;
        }
        if (span2 === null) return null;
        const start2 = span2.start;
        const named = importDecl.named().last(ImportSpec);
        if (named === null) return null;
        return fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(start2, named.span().end), importText);
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/**
 * Matches `{ .. } = require("vitest")` with no rest element and no `default` key. Returns the properties and the
 * module name.
 */
function vitestRequire(declaration: VarDecl): [List<PatProp>, Name] | null {
  const it = declaration.init();
  if (!(it !== null && !it.isParenthesized() && !it.isChainRoot())) return null;
  const call = it.asCall();
  if (!(call !== null && call.callee().isIdent("require") && !call.callee().isParenthesized())) return null;
  const requireImport = call.args().first(Expr);
  if (!(requireImport !== null && call.args().getLen(Expr) === 1 && !requireImport.isParenthesized())) return null;
  const importSource = requireImport.asString();
  if (!(importSource !== null && isVitestImportSource(importSource.bytes()))) return null;
  const kind = declaration.pat().kind();
  if (kind.kind !== PatKindTag.Object) return null;
  const properties = kind.value;
  return !properties.some(PatProp, it => it.isRest() || it.key()?.is("default") === true) ? [properties, importSource] : null;
}

function isGlobalProperty(property: PatProp): boolean {
  const key = property.key();
  const name = key !== null ? key.getName() : null;
  return name !== null && name.isAny(VITEST_GLOBALS);
}

function checkVariableDeclaration(node: Stmt, declarations: List<VarDecl>, cx: Pinned<Cx<NoImportingVitestGlobals>>): void {
  let found: [List<PatProp>, Name] | null = null;
  for (const declaration of declarations.each(VarDecl)) {
    const require = vitestRequire(declaration);
    if (require !== null) {
      found = require;
      break;
    }
  }
  if (found === null) return;
  const properties = found[0];
  // Reported even if none of the names is a global.
  const firstGlobal = properties.find(PatProp, property => isGlobalProperty(property));
  let report: Pinned<Report>;
  if (firstGlobal !== null) {
    const firstGlobalReport = pinned(cx.report(firstGlobal, NO_IMPORTING_VITEST_GLOBALS).firstLabel_2(REMOVE_THIS));
    let report2Lives = true;
    try {
      const iterator: Pinned<Iter<PatProp>> = properties.iter();
      report2Lives = false;
      let sum = firstGlobalReport;
      let count = 0;
      for (let next: PatProp | null = iterator.next(PatProp); next !== null; next = iterator.next(PatProp)) {
        if (!isGlobalProperty(next)) continue;
        if (!(count++ >= 1)) continue;
        const f = (report: Pinned<Report>, it: PatProp): Pinned<Report> => {
          return pinned(report.label(it, REMOVE_THIS));
        };
        sum = f(sum, next);
      }
      report = sum;
    } finally {
      if (report2Lives) firstGlobalReport.drop();
    }
  } else {
    report = cx.reportFile(NO_IMPORTING_VITEST_GLOBALS);
  }
  const gone = pinned(
    report.fix((fixer): Pinned<Fix> | null => {
      const varDecl = declarations.first(VarDecl);
      if (varDecl === null) return null;
      const varKind = varDecl.varKind();
      let variableModifier: string;
      switch (varKind) {
        case VarKind.Const:
          variableModifier = "const";
          break;
        case VarKind.Let:
          variableModifier = "let";
          break;
        case VarKind.Var:
          variableModifier = "var";
          break;
        default:
          return null;
      }
      const rendered = pinned(new Vec<Pinned<Buf>>(64));
      for (const declaration of declarations.each(VarDecl)) {
        const require = vitestRequire(declaration);
        if (require === null) {
          rendered.push(Buf.of(declaration.text()));
          continue;
        }
        const [properties, importSource] = require;
        // The fix drops properties with a computed key.
        const nonGlobalImports = pinned(new Vec<Bytes>(128));
        for (const it of properties.each(PatProp)) {
          if (!!isGlobalProperty(it)) continue;
          const key = it.key();
          if (!(key !== null && key.getName() !== null)) continue;
          nonGlobalImports.push(it.text());
        }
        if (nonGlobalImports.length !== 0) {
          const names = pinned(new Buf());
          let isFirst = true;
          for (const nonGlobalImport of nonGlobalImports.all()) {
            if (!isFirst) names.addShort(0x202cn, 2);
            isFirst = false;
            names.add(nonGlobalImport);
          }
          rendered.push(concat(letters("{ "), names.bytes(), letters(" } = require('"), importSource.bytes(), letters("')")));
        }
      }
      if (rendered.length === 0) return pinned(fixerRemove(fixer, node.spanWithoutExport()));
      const declarations2 = pinned(new Buf());
      let isFirst = true;
      for (const item of rendered.all()) {
        if (!isFirst) declarations2.addShort(0x202cn, 2);
        isFirst = false;
        declarations2.add(item.bytes());
      }
      const code = pinned(concat(bytesNear(variableModifier), letters(" "), declarations2.bytes(), letters(";")));
      return fixerReplace<Span, Pinned<Buf>>(fixer, node.spanWithoutExport(), code);
    }),
  );
  gone.drop();
}
