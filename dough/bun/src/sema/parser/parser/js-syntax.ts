"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import {
  Diagnostic,
  DiagnosticKind,
  ExprKindTag,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  type Flags,
  type IdList,
  type Member,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  ModuleNameKind,
  type Prop,
  PropKind,
  type Span,
  type Stmt,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  endOfExpr_Growable,
  equalsModifierKind,
  fileInIdAt2,
  fileInModifierList_Growable,
  fileInStmtModifiers_Growable,
  hasBodyNode,
  modifierText,
} from "../../hir.ts";
import type { FileInGrowable } from "../../node.ts";
import type { Parser } from "./expr.ts";
import { TYPE, fail, flag, hasContext, hasFailed, isAnExternalModuleIndicator, isFlow } from "./index.ts";

/** Returns the error for the declaration `stmt` as a whole: its range, code and argument. */
function jsDeclarationError(file: FileInGrowable, stmt: Stmt): [[u32, u32], u32, Bytes] | null {
  const whole = stmt.start;
  const stmtWhole = stmt.loc.end;
  const kind = stmt.kind;
  switch (kind.kind) {
    case StmtKindTag.Fn: {
      const f = kind.value;
      if (!hasBodyNode(file.fns.room[f])) return [[whole, stmtWhole], 8017, NOTHING];
      break;
    }
    case StmtKindTag.Import: {
      const i = kind.value;
      if (file.imports.room[i].typeOnly) return [[whole, stmtWhole], 8006, letters("import type")];
      break;
    }
    case StmtKindTag.ExportNamed: {
      const e = kind.value;
      if (file.exports.room[e].typeOnly) return [[whole, stmtWhole], 8006, letters("export type")];
      break;
    }
    case StmtKindTag.ExportStar:
      if (kind.typeOnly) return [[whole, stmtWhole], 8006, letters("export type")];
      break;
    case StmtKindTag.ImportEquals:
      return [[whole, stmtWhole], 8002, NOTHING];
    case StmtKindTag.ExportAssign:
      return [[whole, stmtWhole], 8003, NOTHING];
    case StmtKindTag.Interface: {
      const i = kind.value;
      return [[file.interfaces.room[i].namePos, 0], 8006, letters("interface")];
    }
    case StmtKindTag.Module: {
      const m = kind.value;
      if (file.modules.room[m].specifiesModule) return [[file.modules.room[m].namePos, 0], 8006, letters("module")];
      const m2 = kind.value;
      return [[file.modules.room[m2].namePos, 0], 8006, letters("namespace")];
    }
    case StmtKindTag.Enum: {
      const e = kind.value;
      return [[file.enums.room[e].namePos, 0], 8006, letters("enum")];
    }
    case StmtKindTag.TypeAlias: {
      const a = kind.value;
      return [[file.aliases.room[a].namePos, 0], 8008, NOTHING];
    }
  }
  return null;
}

/**
 * `jsErrorAtRange`. An end of 0 means the end of the token at the start. `what` is the message's `{0}`, if it has
 * one. Nothing inside a type is reported.
 */
export function jsError<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: [u32, u32],
  code: u32,
  what: Bytes,
): void {
  "use cold";
  if (self.options.isJavascript && !hasContext(self, TYPE) && !isFlow(self)) {
    const args: Lasting<Bytes[]> = what.length === 0 ? [] : [what];
    flag(self, DiagnosticKind.Js, code, at, args);
  }
}

/** `jsError` at a type. */
export function jsErrorAtType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeNodeId,
  code: u32,
): void {
  "use cold";
  jsErrorAtTypes(self, ty, ty, code);
}

function jsErrorAtTypes<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  first: TypeNodeId,
  last: TypeNodeId,
  code: u32,
): void {
  if (first < self.f.types.length && last < self.f.types.length) {
    const firstType = self.f.types.room[first];
    const lastType = self.f.types.room[last];
    jsError(self, [firstType.pos, lastType.end], code, NOTHING);
  }
}

/** Reports type arguments. */
export function checkJsTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  list: IdList<TypeNodeId>,
): void {
  "use cold";
  if (self.options.isJavascript && !list.isEmpty()) {
    const last = fileInIdAt2(self.f, list, list.len - 1);
    jsErrorAtTypes(self, fileInIdAt2(self.f, list, 0), last, 8011);
  }
}

/**
 * Reports the modifiers that aren't in `ModifierFlagsJavaScript`. Also runs `checkJsDecorators` if `decorators`
 * is set.
 */
function checkJsModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  list: Span<ModifierId>,
  decorators: boolean,
): void {
  "use cold";
  const end = list.len;
  for (let index = 0; index < end; index++) {
    const x = fileInModifierList_Growable(self.f, list)[index];
    const { kind, pos } = x;
    if (kind.kind === ModifierKindTag.Keyword) {
      const flag = kind.value;
      if ((JAVASCRIPT & flag) === 0) jsError(self, [pos, 0], 8009, bytesNear(modifierText(flag)));
    }
  }
  if (decorators) checkJsDecorators(self, list, false);
}

const JAVASCRIPT: Flags = FLAGS_EXPORT | FLAGS_STATIC | FLAGS_ACCESSOR | FLAGS_ASYNC | FLAGS_DEFAULT | FLAGS_REPARSED;

/**
 * `checkJSDecoratorSyntax` for a node whose modifiers are `list`: a class declaration
 * (`isClassDeclaration`), or a node for which `CanHaveIllegalDecorators` is true.
 */
function checkJsDecorators<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  list: Span<ModifierId>,
  isClassDeclaration: boolean,
): void {
  "use cold";
  // After a failure, nodes can be missing.
  if (hasFailed(self)) return;
  const file = self.f;
  const modifiers = fileInModifierList_Growable(file, list);
  let found: [usize, [u32, u32]] | null = null;
  for (let item = 0; item < modifiers.length; item++) {
    const modifier = modifiers[item];
    const kind = modifier.kind;
    if (kind.kind !== ModifierKindTag.Decorator) continue;
    const e = kind.value;
    let x: [usize, [u32, u32]] | null;
    // Yields each decorator's index and range.
    x = [item, [modifier.pos, endOfExpr_Growable(file, e)]];
    if (x === null) continue;
    found = x;
    break;
  }
  if (found === null) return;
  const [decoratorIndex, first] = found;
  if (!isClassDeclaration) {
    // `jsError` is a no-op in Flow, but Flow's parsers reject this too.
    if (isFlow(self)) {
      fail(self);
      return;
    }
    jsError(self, first, 1206, NOTHING);
    return;
  }
  const keyword = FLAGS_EXPORT;
  const exportIndex = positionFrom(0, modifiers.length, i =>
    equalsModifierKind(modifiers[i].kind, { kind: ModifierKindTag.Keyword, value: keyword }),
  );
  if (exportIndex === null) return;
  const keyword2 = FLAGS_DEFAULT;
  const defaultIndex = positionFrom(0, modifiers.length, i =>
    equalsModifierKind(modifiers[i].kind, { kind: ModifierKindTag.Keyword, value: keyword2 }),
  );
  let trailing: [usize, [u32, u32]] | null = null;
  for (let item = 0; item < modifiers.length; item++) {
    const modifier = modifiers[item];
    const kind = modifier.kind;
    const x: [usize, [u32, u32]] | null =
      kind.kind === ModifierKindTag.Decorator ? [item, [modifier.pos, endOfExpr_Growable(file, kind.value)]] : null;
    if (x === null) continue;
    if (x[0] > exportIndex) {
      trailing = x;
      break;
    }
  }
  if (decoratorIndex > exportIndex) {
    if (defaultIndex !== null && decoratorIndex < defaultIndex) {
      jsError(self, first, 1206, NOTHING);
      return;
    }
    return;
  }
  if (trailing !== null) {
    const trailing2 = trailing[1];
    const diagnostic = pinned(Diagnostic.new(DiagnosticKind.Js, trailing2, 8038, []));
    const related = pinned(Diagnostic.new(DiagnosticKind.Js, first, 1486, []));
    diagnostic.related.push(related);
    self.f.diagnostics.push(diagnostic);
  }
}

/** Checks the declaration `id`. */
export function checkJsStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, id: StmtId): void {
  "use cold";
  if (!(id < self.f.stmts.length && !hasFailed(self))) return;
  const stmt = self.f.stmts.room[id];
  if (self.options.dialect.oxc && isAnExternalModuleIndicator(self.f, id))
    self.moduleStatements = [(self.moduleStatements[0] + 1) >>> 0, self.moduleStatements[1]];
  const kind = stmt.kind;
  matched: {
    switch (kind.kind) {
      case StmtKindTag.Module: {
        const m = kind.value;
        if (self.f.modules.room[m].name.kind !== ModuleNameKind.Ident) return;
        break;
      }
      case StmtKindTag.Class:
        checkJsDecorators(self, fileInStmtModifiers_Growable(self.f, id), true);
        break matched;
      case StmtKindTag.Var:
      case StmtKindTag.Fn:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Enum:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.ExportAssign:
        break;
      default:
        // `parseAmbientExternalModuleDeclaration` doesn't perform this check.
        return;
    }
    checkJsDecorators(self, fileInStmtModifiers_Growable(self.f, id), false);
  }
  const stmtKind = stmt.kind;
  if (stmtKind.kind === StmtKindTag.Fn || stmtKind.kind === StmtKindTag.Var || stmtKind.kind === StmtKindTag.Class)
    checkJsModifiers(self, fileInStmtModifiers_Growable(self.f, id), false);
  const declarationError = jsDeclarationError(self.f, stmt);
  if (declarationError !== null) {
    const [at, code, what] = declarationError;
    jsError(self, at, code, what);
    // Nor does `parseNamespaceExportDeclaration`.
    return;
  }
}

/** Checks a method or accessor in an object literal. */
export function checkJsObjectMethod<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  prop: Prop,
  modifiers: Span<ModifierId>,
): void {
  "use cold";
  if (hasFailed(self)) return;
  const at = prop.postfixToken;
  const postfix = at < self.lx.src.length ? self.lx.src[at] : null;
  if (prop.kind === PropKind.Method && prop.postfixToken !== 0 && postfix === ch("?"))
    jsError(self, [prop.postfixToken, 0], 8009, letters("?"));
  const propAt = prop.value;
  const expr = propAt < self.f.exprs.length ? self.f.exprs.room[propAt] : null;
  if (expr !== null && expr.kind.kind === ExprKindTag.Fn) {
    const func = expr.kind.value;
    if (!hasBodyNode(self.f.fns.room[func])) jsError(self, [prop.start, prop.end], 8017, NOTHING);
  }
  checkJsModifiers(self, modifiers, false);
}

/** Checks a class member. `question` is the position of the `?` after its name. */
export function checkJsMember<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  member: Member,
  question: u32 | null,
): void {
  "use cold";
  if (hasFailed(self)) return;
  const memberKind = member.kind;
  if ((memberKind === MemberKind.Property || memberKind === MemberKind.Method) && question !== null)
    jsError(self, [question, 0], 8009, letters("?"));
  const at = member.func;
  if (at < self.f.fns.length && !hasBodyNode(self.f.fns.room[at])) jsError(self, [member.start, member.loc.end], 8017, NOTHING);
  const kind = member.kind;
  if (kind === MemberKind.IndexSignature) {
    checkJsDecorators(self, member.modifiers, false);
    return;
  }
  // oxc accepts a decorator on a constructor.
  checkJsModifiers(self, member.modifiers, (kind as MemberKind) === MemberKind.Constructor && !self.options.dialect.oxc);
}
