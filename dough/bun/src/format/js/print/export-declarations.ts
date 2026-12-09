"use on demand";
"use among threads";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { emptyLine, hardLineBreak, maybeSpace, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astNodesSpan, innerOfStmt, stmtAsAstNodes } from "../ast-nodes.ts";
import { FormatDeclaration, formatIgnorableName, formatNode, writeDeclaration } from "../format.ts";
import { FormatDecorators } from "./decorators.ts";
import { isDeclareExport } from "./flow.ts";
import { FormatSpecifiers, formatImportAndExportSourceWithClause, moduleExportName } from "./import-declaration.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { danglingComments, leadingComments, trailingComments } from "../trivia.ts";
import { FormatSuppressedNode } from "../utils/suppressed.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { type Class, type Export, ExportSpec, Modifier } from "../../../lint/ast/decl.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { Iter } from "../../../lint/ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { Span } from "../../../lint/span.ts";
import { FLAGS_AMBIENT, FLAGS_EXPORT } from "../../../sema/hir.ts";

/**
 * `export // comment⏎@a class B {}`: Prettier prints the comment after `export `. oxfmt starts a new line after
 * `export`, as it always does before decorators.
 */
function commentsOfDecoratedClassStartALine(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `export /* prettier-ignore * / const a = 1 ;` stays as it is for oxfmt. Prettier prints `const a = 1;`. */
function ignoredVariableDeclarationIsCopiedWithItsSemicolon(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * `export /* prettier-ignore * / type A = 1 ;`: the `;` is part of a type alias, an `import a = b`, a function without
 * a body and a module without a body, so it's copied with them, regardless of the options.
 *
 * Both tools do that after `export`. When the whole statement is ignored, oxfmt prints the `;` according to the
 * options. See
 * `ignoredNodeTerminatorFollowsSemi`.
 */
function isIgnoredWithItsSemicolon(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = statement.kind();
  let endsWithItsSemicolon: boolean;
  switch (kind.kind) {
    case StmtKindTag.TypeAlias:
    case StmtKindTag.ImportEquals:
      endsWithItsSemicolon = true;
      break;
    case StmtKindTag.Fn: {
      const func = kind.value;
      endsWithItsSemicolon = !func.hasBody();
      break;
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      endsWithItsSemicolon = !module.innermost().hasBody();
      break;
    }
    case StmtKindTag.Var:
      endsWithItsSemicolon = ignoredVariableDeclarationIsCopiedWithItsSemicolon(f);
      break;
    default:
      endsWithItsSemicolon = false;
  }
  return endsWithItsSemicolon && !f.isQuiet() && f.comments().isIgnored(innerOfStmt(statement));
}

/** Writes `export` or `export default` followed by the declaration `statement`. */
export function writeExportedDeclaration(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const node = stmtAsAstNodes(statement);
  const firstModifier = statement.modifiers().find(Modifier, modifier => modifier.decorator() === null);
  const tag = statement.tag();
  let keyword: string;
  matched: {
    switch (tag) {
      case StmtTag.Import:
      case StmtTag.ExportAssign:
        // Errors, where the `export` isn't in typescript-estree's tree: `export import a from "b"`,
        // `export export = a`, `declare export const a`.
        keyword = "";
        break matched;
    }
    if (f.file().isFlow && isDeclareExport(statement, f)) {
      if (statement.isDefaultExport()) keyword = "declare export default";
      else keyword = "declare export";
      break matched;
    }
    if (firstModifier !== null && firstModifier.flag() !== FLAGS_EXPORT) {
      keyword = "";
      break matched;
    }
    if (statement.isDefaultExport()) {
      keyword = "export default";
      break matched;
    }
    keyword = "export";
  }
  const keyword2 = keyword;
  const keywordAndSpace = (f2: Pinned<IrFormatterFormatter>): void => {
    if (keyword2 !== "") {
      write(f2, keyword2, space());
      return;
    }
  };
  // A class's decorators can come before or after the `export`, and they stay where they are.
  const kind = statement.kind();
  let decoratedClass: [Class, Expr] | null;
  if (kind.kind === StmtKindTag.Class) {
    const class_ = kind.value;
    const iterator = class_.modifiers().iter();
    let expr: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      expr = decorator;
      break;
    }
    decoratedClass = expr !== null ? [class_, expr] : null;
  } else {
    decoratedClass = null;
  }
  if (decoratedClass === null && isIgnoredWithItsSemicolon(statement, f)) {
    const declaration = innerOfStmt(statement);
    keywordAndSpace(f);
    write(f, leadingComments(declaration), new FormatSuppressedNode(statement.spanWithoutExport()), trailingComments(declaration));
  } else if (decoratedClass === null) {
    keywordAndSpace(f);
    write(f, new FormatDeclaration(statement));
  } else {
    done3: {
      if (decoratedClass !== null) {
        const [class_, firstDecorator] = decoratedClass;
        if (firstDecorator.span().end < astNodesSpan(node).start) {
          // Prettier's `printDecoratorsBeforeExport`
          const decorators = pinned(new Vec<Expr>(64));
          for (const modifier of class_.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            decorators.push(decorator);
          }
          write(f, new FormatDecorators(decorators.all(), node), hardLineBreak());
          keywordAndSpace(f);
          // `@a export /* prettier-ignore */ class B {}`: the span of the class starts at its decorators, which have
          // already been written. Only oxfmt attaches the comment to the class.
          const classNode: AstNodes = { kind: AstNodesKind.Class, value: class_ };
          if (!f.isQuiet() && f.comments().isIgnored(classNode)) {
            write(f, leadingComments(classNode), new FormatSuppressedNode(statement.spanWithoutExport()), trailingComments(classNode));
          } else {
            new FormatDeclaration(statement).fmt(f);
          }
          break done3;
        }
      }
      if (decoratedClass === null) unreachable();
      const class_ = decoratedClass[0];
      // They're part of the class, so its leading comments are written before them.
      const startsALine = commentsOfDecoratedClassStartALine(f);
      if (startsALine) write(f, keyword2, hardLineBreak());
      else keywordAndSpace(f);
      // Prettier's `printDecorators` starts with a line break, even right after the one that ends a comment.
      const classNode: AstNodes = { kind: AstNodesKind.Class, value: class_ };
      const followsLineBreak =
        !f.isQuiet() &&
        !startsALine &&
        isSomeAnd(f.comments().ofNode(classNode).leading.last(), last => last.isLine() || last.hasNewlineAfter());
      formatNode(classNode, f, f2 => {
        const line = followsLineBreak ? emptyLine() : null;
        const iterator: Pinned<Iter<Modifier>> = class_.modifiers().iter();
        const parent = startsALine ? classNode : node;
        const decorators = pinned(new Vec<Expr>(64));
        for (let next: Modifier | null = iterator.next(Modifier); next !== null; next = iterator.next(Modifier)) {
          const decorator = next.decorator();
          if (decorator === null) continue;
          decorators.push(decorator);
        }
        write(f2, line, new FormatDecorators(decorators.all(), parent), hardLineBreak());
        writeDeclaration(statement, f2);
      });
    }
  }
  // An ignored declaration is written with its `;`.
  if (statement.kind().kind === StmtKindTag.Var && !f.comments().isIgnored({ kind: AstNodesKind.VariableDeclaration, value: statement })) {
    new OptionalSemicolon().fmt(f);
  }
}

/** `export default e` */
export function writeExportDefaultExpression(statement: Stmt, expression: Expr, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, "export default ", expression, new OptionalSemicolon());
}

/** Flow's `declare export { a }`. Not `export export { a }`, which TypeScript's parser turns into `export { a }`. */
function isDeclared(statement: Stmt): boolean {
  return statement.modifiers().some(Modifier, modifier => modifier.flag() === FLAGS_AMBIENT);
}

/** `export * from "a"`, `export * as a from "a"` */
export function writeExportAllDeclaration(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.ExportStar) return;
  const alias = kind.alias;
  const typeOnly = kind.typeOnly;
  write(f, isDeclared(statement) ? "declare " : null, "export", space(), typeOnly ? "type " : null);
  if (alias === null) {
    write(f, "*", space(), "from", space());
    formatImportAndExportSourceWithClause(statement, f);
    new OptionalSemicolon().fmt(f);
    return;
  }
  // For Babel `* as a` is an `ExportNamespaceSpecifier`, which can own comments.
  const star = statement.exportStarOffset() ?? 0;
  formatIgnorableName(Span.new(star, alias.span().end), f, f2 => {
    write(f2, "*", space(), "as", space(), moduleExportName(alias));
  });
  write(f, space(), "from", space());
  formatImportAndExportSourceWithClause(statement, f);
  new OptionalSemicolon().fmt(f);
}

/** `export { a, b as c }`, `export { a } from "a"` */
export function writeExportNamedDeclaration(statement: Stmt, export_: Export, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, isDeclared(statement) ? "declare " : null, "export");
  // `export { /* comment */ };`
  const node: AstNodes = { kind: AstNodesKind.ExportNamedDeclaration, value: statement };
  if (!f.isQuiet()) {
    const last = f.comments().ofNode(node).dangling.last();
    if (last !== null) write(f, space(), danglingComments(node), last.isLine() ? hardLineBreak() : null);
  }
  write(f, " ", export_.isTypeOnly() ? "type " : null);
  const specifiers = export_.items();
  const needsSpace = f.options().bracketSpacing;
  const only = specifiers.first(ExportSpec);
  if (only === null) {
    write(f, "{}");
  } else if (
    only !== null &&
    specifiers.getLen(ExportSpec) === 1 &&
    (f.isQuiet() || !f.comments().hasComments({ kind: AstNodesKind.ExportSpecifier, value: only }))
  ) {
    write(f, "{", maybeSpace(needsSpace), only, maybeSpace(needsSpace), "}");
  } else {
    write(
      f,
      "{",
      new FormatSpecifiers<ExportSpec, typeof ExportSpec>(
        specifiers,
        a => {
          return { kind: AstNodesKind.ExportSpecifier, value: a };
        },
        ExportSpec,
      ),
      "}",
    );
  }
  if (export_.hasFrom()) {
    write(f, space(), "from", space());
    formatImportAndExportSourceWithClause(statement, f);
  }
  new OptionalSemicolon().fmt(f);
}

/** `a`, `a as b`, `type a` */
export function writeExportSpecifier(specifier: ExportSpec, f: Pinned<IrFormatterFormatter>): void {
  write(f, specifier.isTypeOnly() ? "type " : null);
  const exported = moduleExportName(specifier.exported());
  if (specifier.isRenamed()) {
    write(f, moduleExportName(specifier.local()), space(), "as", space(), exported);
    return;
  }
  exported.fmt(f);
}
