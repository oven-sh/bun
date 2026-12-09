"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Interface, Member } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { objectStr as lintOptionsObjectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow accidentally using the "empty object" type. */
export class NoEmptyObjectType implements Value {
  constructor(
    readonly allowInterfaces: AllowInterfaces,
    readonly allowObjectTypes: boolean,
    readonly allowWithName: Pinned<Regex> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-empty-object-type", Kind.Suggestion).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Interface]).withTypes([TypeTag.Object]);
  }

  allowsName(name: Ident): boolean {
    const allowWithName = this.allowWithName;
    return allowWithName !== null && allowWithName.test(name.bytes());
  }

  checkInterface(statement: Stmt, cx: Pinned<Cx<NoEmptyObjectType>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Interface) return;
    const interface_ = kind.value;
    const extends_ = interface_.extends();
    if (
      !interface_.members().isEmpty(Member) ||
      extends_.getLen(TypeNode) > 1 ||
      (extends_.getLen(TypeNode) === 1 && this.allowInterfaces === AllowInterfaces.WithSingleExtends) ||
      this.allowsName(interface_.getName())
    )
      return;
    const shouldSuggest = !statement.isDefaultExport() && !isMergedWithOtherDeclaration(statement, interface_);
    // oxlint points at the braces.
    const reportSpan = cx.base.file.language.isOxlint ? interface_.bodySpan() : interface_.getName().span();
    const extended = extends_.first(TypeNode);
    if (extended === null) {
      const report = pinned(cx.report(reportSpan, NO_EMPTY_INTERFACE).data("option", "allowInterfaces"));
      let reportLives = true;
      try {
        if (shouldSuggest) {
          reportLives = false;
          let sum = report;
          for (const item of [REPLACEMENTS[0], REPLACEMENTS[1]] as const) {
            const f = (report: Pinned<Report>, replacement: string): Pinned<Report> => {
              return report.suggestBehaviorChange(
                REPLACE_EMPTY_INTERFACE,
                [["replacement", bytesNear(replacement)]],
                (fixer: File): Pinned<Fix> => replaceInterface(fixer, interface_, bytesNear(replacement)),
              );
            };
            sum = f(sum, item);
          }
          sum.drop();
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
    const report = pinned(cx.report(reportSpan, NO_EMPTY_INTERFACE_WITH_SUPER));
    let reportLives = true;
    try {
      if (shouldSuggest) {
        reportLives = false;
        report
          .suggestBehaviorChange(REPLACE_EMPTY_INTERFACE_WITH_SUPER, [], (fixer): Pinned<Fix> =>
            replaceInterface(fixer, interface_, extended.text()),
          )
          .drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  checkTypeLiteral(ty: TypeNode, cx: Pinned<Cx<NoEmptyObjectType>>): void {
    const kind = ty.kind();
    if (kind.kind !== TypeKindTag.Object) return;
    const members = kind.value;
    if (!members.isEmpty(Member)) return;
    const parent = ty.parent();
    if (parent.kind === NodeKind.Type) {
      const parent2 = parent.value;
      if (parent2.tag() === TypeTag.Intersection) return;
    } else if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.TypeAlias) {
        const alias = kind.value;
        if (this.allowsName(alias.getName())) return;
      }
    }
    const report = pinned(cx.report(ty, NO_EMPTY_OBJECT).data("option", "allowObjectTypes"));
    let sum = report;
    for (const item of [REPLACEMENTS[0], REPLACEMENTS[1]] as const) {
      const f = (report: Pinned<Report>, replacement: string): Pinned<Report> => {
        return report.suggestBehaviorChange(REPLACE_EMPTY_OBJECT_TYPE, [["replacement", bytesNear(replacement)]], fixer =>
          pinned(fixerReplace2(fixer, ty, replacement)),
        );
      };
      sum = f(sum, item);
    }
    sum.drop();
  }

  static new(options: Lasting<Json[]>): NoEmptyObjectType {
    const object = optionsObject(options, 0);
    const objectStr = lintOptionsObjectStr(object, "allowInterfaces");
    const allowInterfaces =
      objectStr !== null && objectStr === "always"
        ? AllowInterfaces.Always
        : objectStr !== null && objectStr === "with-single-extends"
          ? AllowInterfaces.WithSingleExtends
          : AllowInterfaces.Never;
    const allowObjectTypes = lintOptionsObjectStr(object, "allowObjectTypes") === "always";
    const str2 = lintOptionsObjectStr(object, "allowWithName");
    const allowWithName: Pinned<Regex> | null =
      str2 !== null && str2 !== "" ? orNull(() => Regex.new(str2, "u"), ThrownValidatorSyntaxError) : null;
    return new NoEmptyObjectType(allowInterfaces, allowObjectTypes, allowWithName);
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (this.allowInterfaces !== AllowInterfaces.Always) on = on.withStmts([StmtTag.Interface]);
    if (!this.allowObjectTypes) on = on.withTypes([TypeTag.Object]);
    return on.copy();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoEmptyObjectType>>): void {
    this.checkInterface(statement, cx);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoEmptyObjectType>>): void {
    this.checkTypeLiteral(ty, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const enum AllowInterfaces {
  Always,
  Never,
  WithSingleExtends,
}

const NO_EMPTY_INTERFACE: Message = Message.new(
  "noEmptyInterface",
  'An empty interface declaration allows any non-nullish value, including literals like `0` and `""`.\n- If that\'s what you want, disable this lint rule with an inline comment or configure the \'{{ option }}\' rule option.\n- If you want a type meaning "any object", you probably want `object` instead.\n- If you want a type meaning "any value", you probably want `unknown` instead.',
);

const NO_EMPTY_INTERFACE_WITH_SUPER: Message = Message.new(
  "noEmptyInterfaceWithSuper",
  "An interface declaring no members is equivalent to its supertype.",
);

const NO_EMPTY_OBJECT: Message = Message.new(
  "noEmptyObject",
  'The `{}` ("empty object") type allows any non-nullish value, including literals like `0` and `""`.\n- If that\'s what you want, disable this lint rule with an inline comment or configure the \'{{ option }}\' rule option.\n- If you want a type meaning "any object", you probably want `object` instead.\n- If you want a type meaning "any value", you probably want `unknown` instead.',
);

const REPLACE_EMPTY_INTERFACE: Message = Message.new("replaceEmptyInterface", "Replace empty interface with `{{replacement}}`.");

const REPLACE_EMPTY_INTERFACE_WITH_SUPER: Message = Message.new(
  "replaceEmptyInterfaceWithSuper",
  "Replace empty interface with a type alias.",
);

const REPLACE_EMPTY_OBJECT_TYPE: Message = Message.new("replaceEmptyObjectType", "Replace `{}` with `{{replacement}}`.");
const REPLACEMENTS: [string, string] = ["object", "unknown"];

/** Replaces the interface with `type Name<Params> = ty`. */
function replaceInterface(fixer: File, interface_: Interface, ty: Bytes): Fix {
  const typeParams = interface_.typeParams().angleBracketsSpan2() ?? Span.default();
  const text = pinned(concat(letters("type "), slice(fixer, interface_.getName().span()), slice(fixer, typeParams), letters(" = "), ty));
  return fixerReplace<Span, Pinned<Buf>>(fixer, interface_.stmt().spanWithoutExport(), text);
}

function isMergedWithOtherDeclaration(statement: Stmt, interface_: Interface): boolean {
  // typescript-eslint looks in the type parameters' scope if there are any, oxlint in the scope that has the name.
  const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
  const name = interface_.getName().name;
  const symbol = statement.file.language.isOxlint ? scope.resolveName(name) : scope.getName(name);
  if (symbol === null) return false;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const found = all.some(item => {
    const declaration = newDeclaration(file, item);
    if (declaration.kind === DeclarationTag.Class) {
      const class_ = declaration.value;
      if (class_.owner().kind === NodeKind.Stmt) return true;
      return false;
    }
    if (declaration.kind === DeclarationTag.Interface) return !declaration.value.eq(interface_);
    return false;
  });
  return found;
}
