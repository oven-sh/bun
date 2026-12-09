"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame, isText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import type { ExportSpec } from "../../ast/decl.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectObject, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { FLAGS_DEFAULT, FLAGS_EXPORT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow specified names in exports. */
export class NoRestrictedExports implements Value {
  constructor(
    readonly restrictedNames: Pinned<Vec<Bytes>>,
    readonly restrictedNamePattern: Pinned<Regex> | null,
    /** `export default ..` */
    readonly direct: boolean,
    /** `export { a as default }` */
    readonly named: boolean,
    /** `export { default } from "m"` */
    readonly defaultFrom: boolean,
    /** `export { a as default } from "m"` */
    readonly namedFrom: boolean,
    /** `export * as default from "m"` */
    readonly namespaceFrom: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-restricted-exports", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .exportSpecs()
      .withStmts([StmtTag.ExportStar])
      .withStmts([StmtTag.ExportDefault, StmtTag.Interface])
      .withStmts([StmtTag.Fn, StmtTag.Class])
      .withStmts([StmtTag.Var]);
  }

  isRestrictedName(name: Name): boolean {
    const name2 = name.bytes();
    return (
      this.restrictedNames.all().some(x => isSame(x, name2)) ||
      (!isText(name2, "default") && this.restrictedNamePattern !== null && this.restrictedNamePattern.test(name2))
    );
  }

  /**
   * Checks `name`, written at `at` and exported by `statement`. It can't be `default`. oxlint points at the
   * statement.
   */
  checkDeclaredName(name: Name, at: Span, statement: Stmt, cx: Pinned<Cx<NoRestrictedExports>>): void {
    if (this.isRestrictedName(name)) {
      const location = cx.base.file.language.isOxlint ? statement.span() : at;
      cx.report(location, RESTRICTED_NAMED).data("name", name).drop();
    }
  }

  /**
   * `restrictsDefault` is true if this form of exporting as `default` is restricted. `oxlintMessage` is oxlint's
   * message for that case.
   */
  checkExportedName(exported: Ident, given: [boolean, Message], statement: Stmt, cx: Pinned<Cx<NoRestrictedExports>>): void {
    const [restrictsDefault, oxlintMessage] = given;
    const location = cx.base.file.language.isOxlint ? statement.span() : exported.span();
    if (this.isRestrictedName(exported.name)) {
      cx.report(location, RESTRICTED_NAMED).data("name", exported).drop();
      return;
    }
    if (restrictsDefault && exported.name.is("default")) {
      cx.report(location, cx.base.file.language.isOxlint ? oxlintMessage : RESTRICTED_DEFAULT).drop();
    }
  }

  checkSpecifier(specifier: ExportSpec, cx: Pinned<Cx<NoRestrictedExports>>): void {
    const hasFrom = specifier.export().hasFrom();
    const restrictsDefault: [boolean, Message] = !hasFrom
      ? [this.named, RESTRICTED_NAMED_AS_DEFAULT]
      : hasFrom && specifier.local().name.is("default")
        ? [this.defaultFrom, RESTRICTED_DEFAULT_FROM]
        : [this.namedFrom, RESTRICTED_NAMED_FROM];
    this.checkExportedName(specifier.exported(), restrictsDefault, specifier.export().stmt(), cx);
  }

  checkStatement(statement: Stmt, cx: Pinned<Cx<NoRestrictedExports>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.ExportStar) {
      const alias = kind.alias;
      if (alias !== null) this.checkExportedName(alias, [this.namespaceFrom, RESTRICTED_NAMESPACE_FROM], statement, cx);
      return;
    }
    if (kind.kind === StmtKindTag.ExportDefault) {
      if (this.direct) cx.report(statement, RESTRICTED_DEFAULT).drop();
      return;
    }
    const flags = statement.flags();
    if ((flags & FLAGS_EXPORT) === 0) return;
    if ((flags & FLAGS_DEFAULT) !== 0) {
      if (this.direct) {
        const export_ = statement.exportSpan();
        if (export_ !== null) cx.report(export_, RESTRICTED_DEFAULT).drop();
      }
      return;
    }
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const func = kind.value;
        if (func.hasBody()) {
          // Without a body it's a `TSDeclareFunction`.
          const name = func.getName();
          if (name !== null) {
            this.checkDeclaredName(name.name, name.span(), statement, cx);
            return;
          }
          return;
        }
        break;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        const name = class_.getName();
        if (name !== null) {
          this.checkDeclaredName(name.name, name.span(), statement, cx);
          return;
        }
        return;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        // Report a name only at its first binding.
        const reported = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
        for (const declaration of declarations.each(VarDecl)) {
          declaration.pat().forEachBinding(binding => {
            const name = binding.asIdent();
            if (name === null) return;
            if (!this.isRestrictedName(name) || !reported.insert(name)) return;
            // The type annotation is part of the `Identifier`.
            const at = binding.eq(declaration.pat()) ? declaration.bindingSpan() : binding.span();
            const location = cx.base.file.language.isOxlint ? statement.span() : at;
            cx.report(location, RESTRICTED_NAMED).data("name", name).drop();
          });
        }
        return;
      }
    }
  }

  static new(options: Lasting<Json[]>): NoRestrictedExports {
    const options2 = optionsObject(options, 0);
    const restrictDefaultExports = objectObject(options2, "restrictDefaultExports");
    const restrictedNames = mappedList<string, Bytes>(objectStrings(options2, "restrictedNamedExports").all(), item => bytesNear(item));
    const pattern = objectStr(options2, "restrictedNamedExportsPattern");
    const restrictedNamePattern: Pinned<Regex> | null =
      pattern === null || (pattern !== null && pattern === "") ? null : orNull(() => Regex.new(pattern, "u"), ThrownValidatorSyntaxError);
    return new NoRestrictedExports(
      restrictedNames,
      restrictedNamePattern,
      /* direct */ objectBoolOr(restrictDefaultExports, "direct", false),
      /* named */ objectBoolOr(restrictDefaultExports, "named", false),
      /* defaultFrom */ objectBoolOr(restrictDefaultExports, "defaultFrom", false),
      /* namedFrom */ objectBoolOr(restrictDefaultExports, "namedFrom", false),
      /* namespaceFrom */ objectBoolOr(restrictDefaultExports, "namespaceFrom", false),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    const restrictsNames = this.restrictedNames.length !== 0 || this.restrictedNamePattern !== null;
    if (restrictsNames || this.named || this.defaultFrom || this.namedFrom) on = on.exportSpecs();
    if (restrictsNames || this.namespaceFrom) on = on.withStmts([StmtTag.ExportStar]);
    if (this.direct) on = on.withStmts([StmtTag.ExportDefault, StmtTag.Interface]);
    if (restrictsNames || this.direct) on = on.withStmts([StmtTag.Fn, StmtTag.Class]);
    if (restrictsNames) on = on.withStmts([StmtTag.Var]);
    return on.copy();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoRestrictedExports>>): void {
    this.checkStatement(statement, cx);
  }

  onExportSpec(specifier: ExportSpec, cx: Pinned<Cx<NoRestrictedExports>>): void {
    this.checkSpecifier(specifier, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const RESTRICTED_NAMED: Message = Message.new("restrictedNamed", "'{{name}}' is restricted from being used as an exported name.");
const RESTRICTED_DEFAULT: Message = Message.new("restrictedDefault", "Exporting 'default' is restricted.");

/** oxlint's messages for the forms other than `export default`. */
const RESTRICTED_NAMED_AS_DEFAULT: Message = Message.new("restrictedDefault", "Exporting named value as default is restricted.");

const RESTRICTED_DEFAULT_FROM: Message = Message.new("restrictedDefault", "Reexporting 'default' export is restricted.");
const RESTRICTED_NAMED_FROM: Message = Message.new("restrictedDefault", "Reexporting named export as default is restricted.");
const RESTRICTED_NAMESPACE_FROM: Message = Message.new("restrictedDefault", "Reexporting namespace as default is restricted.");
