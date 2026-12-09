"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { type Func, TypeParam } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeFromDeclFunc } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList, scopeTree, variables as semanticVariables } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { tokenBefore } from "../../tokens/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { getFunctionHeadLoc, getFunctionNameWithKind as utilsAstUtilsGetFunctionNameWithKind } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { getFunctionNameWithKind as utilsOxlintGetFunctionNameWithKind } from "../../utils/oxlint.ts";
import { isIdentifierName } from "../../utils/text.ts";
import { ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow named `function` expressions. */
export class FuncNames implements Value {
  constructor(
    readonly config: Config,
    readonly generators: Config | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("func-names", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): FuncNames {
    return new FuncNames(
      configParse(optionsStr(options, 0)) ?? Config.Always,
      configParse(objectStr(optionsObject(options, 1), "generators")),
    );
  }

  start(given: File): Pinned<AncestorMemo<Name | null, Name | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<FuncNames, Pinned<AncestorMemo<Name | null, Name | null | undefined>>>>): void {
    "use inline";
    // A method has no name of its own and never needs one.
    const kind = func.kind();
    if (kind === FnKind.Expr || kind === FnKind.Decl) this.check(func, cx);
  }

  check(func: Func, cx: Pinned<Cx<FuncNames, Pinned<AncestorMemo<Name | null, Name | null | undefined>>>>): void {
    "use noinline";
    // oxlint treats `export default function (): void;` like any other function.
    if (!func.hasBody() && !cx.base.file.language.isOxlint) return;
    const generators = this.generators;
    const config = generators !== null && func.isGenerator() ? generators : this.config;
    const hasName = func.getName() !== null;
    if (hasName !== (config === Config.Never)) return;
    const owner = func.owner();
    let message: Message;
    switch (owner.kind) {
      case NodeKind.Stmt: {
        const statement = owner.value;
        if (hasName || !statement.isDefaultExport()) return;
        message = UNNAMED;
        break;
      }
      case NodeKind.Expr: {
        if (hasName) {
          // It may be recursive.
          const symbol = func.symbol();
          if (symbol !== null && cx.base.file.language.isOxlint) {
            // For oxlint the name is only needed if the function calls itself.
            const all = referenceList(symbol.file).ofVariable(symbol.index);
            const list = referenceList(symbol.file).all.all();
            let found: boolean = false;
            for (const item of all) {
              const expr: Expr | null = new Reference(symbol.file, list[item]).expr();
              if (expr !== null) {
                if (!expr.isParenthesized()) {
                  const parent = expr.parent();
                  if (parent.kind === NodeKind.Expr && parent.value.asCall()?.callee().eq2(expr) === true) {
                    found = true;
                    break;
                  }
                }
              }
            }
            if (found) return;
            message = NAMED;
          } else {
            if (symbol !== null) {
              const all = referenceList(symbol.file).ofVariable(symbol.index);
              referenceList(symbol.file).all.all();
              const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
              referenceList(symbol.file).all.all();
              if (0 < ofVariable.length) return;
            }
            message = NAMED;
          }
          break;
        }
        const e = owner.value;
        if (config === Config.AsNeeded && hasInferredName(e)) return;
        message = UNNAMED;
        break;
      }
      default:
        return;
    }
    const head = getFunctionHeadLoc(func);
    // For oxlint the span starts at the function, not at the member whose value it is.
    let start: u32;
    let name: Pinned<Buf>;
    if (cx.base.file.language.isOxlint) {
      start = func.estreeSpan().start;
      name = utilsOxlintGetFunctionNameWithKind(func);
    } else {
      start = head.start;
      name = utilsAstUtilsGetFunctionNameWithKind(func);
    }
    // `"FunctionExpression:exit"`
    const report = pinned(
      cx
        .report(Span.new(start, head.end), message)
        .calledWith(func)
        .onExit(func.kind() === FnKind.Expr)
        .data("name", name),
    );
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        const name = func.getName();
        if (name !== null) {
          reportLives = false;
          report.suggest(REMOVE_NAME, fixer => pinned(fixerRemove(fixer, name))).drop();
        } else {
          reportLives = false;
          report.fix(fixer => addName(fixer, func, cx.state)).drop();
        }
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const enum Config {
  Always,
  AsNeeded,
  Never,
}

function configParse(value: string | null): Config | null {
  "use inline";
  if (value === null) return null;
  if (value === "always") return Config.Always;
  if (value === "as-needed") return Config.AsNeeded;
  if (value === "never") return Config.Never;
  return null;
}

const UNNAMED: Message = Message.new("unnamed", "Unexpected unnamed {{name}}.");
const NAMED: Message = Message.new("named", "Unexpected named {{name}}.");

/** oxlint's suggestion. */
const REMOVE_NAME: Message = Message.new("removeName", "Remove the name.");

/** oxlint's `isValidIdentifierName`. */
function isValidIdentifierName(name: Bytes): boolean {
  const iterator = split(RESERVED_NAMES, letters(" "));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isSame(next, name)) {
      found = true;
      break;
    }
  }
  return !found && isIdentifierName(name);
}

const RESERVED_NAMES: Bytes = bytesOf(
  "let static implements interface package private protected public await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield Infinity NaN globalThis undefined arguments eval constructor async",
);

/**
 * oxlint's `guessFunctionName`: the name from the first assignment, declarator, property or field around the
 * function, however far out that is.
 */
function guessFunctionName(func: Func, known: Pinned<AncestorMemo<Name | null, Name | null | undefined>>): Name | null {
  "use cold";
  const found = known.find_2(nodeFromDeclFunc(func), (given, parent) => {
    switch (parent.kind) {
      case NodeKind.Expr: {
        const e = parent.value;
        const kind = e.kind();
        if (kind.kind === ExprKindTag.Assign) {
          const target = kind.target;
          if (!isAssignmentTarget(e)) return target.asIdent() ?? staticPropertyName(target);
        }
        return undefined;
      }
      case NodeKind.VarDecl: {
        const declarator = parent.value;
        const declaratorParent = declarator.parent();
        if (declaratorParent.kind === NodeKind.Stmt && declaratorParent.value.tag() === StmtTag.Var) return declarator.pat().asIdent();
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (!prop.isJsxAttribute() && prop.kind() !== PropKind.Spread) {
          const parent = prop.parent();
          const isInTarget = parent.kind === NodeKind.Expr && isAssignmentTarget(parent.value);
          if (!isInTarget) {
            const key = prop.key();
            return key !== null ? key.getName() : null;
          }
          return undefined;
        }
        break;
      }
      case NodeKind.Member: {
        const member = parent.value;
        if (member.kind() === MemberKind.Property && member.parent().kind === NodeKind.Class && (member.flags() & FLAGS_ACCESSOR) === 0) {
          const key = member.key();
          return key !== null ? key.getName() : null;
        }
        break;
      }
    }
    return undefined;
  });
  const name = found !== undefined ? found : null;
  return name !== null && isValidIdentifierName(name.bytes()) ? name : null;
}

/** oxlint's fix: gives the function that name, unless the name already refers to something inside the function. */
function addName(fixer: File, func: Func, known: Pinned<AncestorMemo<Name | null, Name | null | undefined>>): Pinned<Fix> | null {
  "use cold";
  const name = guessFunctionName(func, known);
  if (name === null) return null;
  const scope = func.scope();
  if (scope === null) return null;
  const scopeSymbol = scope.resolveName(name);
  if (scopeSymbol !== null) {
    if (scope.contains(scopeSymbol.scope())) {
      const all = referenceList(scopeSymbol.file).ofVariable(scopeSymbol.index);
      referenceList(scopeSymbol.file).all.all();
      const ofVariable = referenceList(scopeSymbol.file).ofVariable(scopeSymbol.index);
      referenceList(scopeSymbol.file).all.all();
      if (0 < ofVariable.length) return null;
    } else {
      const { file, id } = scope;
      const tree = scopeTree(file);
      const variables = semanticVariables(file);
      const inIt = referenceList(file).inScopesInSomeOrder(id, scope.data().last);
      const all = referenceList(file).all.all();
      let found: boolean = false;
      for (const item of inIt) {
        const it = new Reference(file, all[item]);
        const at = it.raw.variable;
        if (at < variables.list.length) {
          const variable = variables.list.room[at];
          if (!!tree.contains(id, variable.scope)) continue;
        }
        if (it.symbol()?.eq(scopeSymbol) === true) {
          found = true;
          break;
        }
      }
      if (found) return null;
    }
  }
  const first = func.typeParams().first(TypeParam);
  let after: Span;
  if (first !== null) {
    const before = tokenBefore(fixer, first);
    if (before === null) return null;
    after = before.span();
  } else {
    const paramsSpan = func.paramsSpan();
    if (paramsSpan === null) return null;
    after = paramsSpan;
  }
  return fixerInsertBefore<Span, Pinned<Buf>>(fixer, after, concat(letters(" "), name.bytes()));
}

function isIdentifier(pat: Pat): boolean {
  "use inline";
  return pat.tag() === PatTag.Ident;
}

/** ESLint's `hasInferredName`, for a function expression that isn't a method. */
function hasInferredName(e: Expr): boolean {
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const it = parent.value;
      return it.init()?.eq2(e) === true && isIdentifier(it.pat());
    }
    case NodeKind.Prop: {
      const it = parent.value;
      return it.value()?.eq2(e) === true && !it.isJsxAttribute();
    }
    case NodeKind.Member: {
      const it = parent.value;
      return it.init()?.eq2(e) === true && (it.flags() & FLAGS_ACCESSOR) === 0;
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        return kind.value.eq2(e) && target.tag() === ExprTag.Ident;
      }
      return false;
    }
    case NodeKind.Param: {
      const it = parent.value;
      return it.default()?.eq2(e) === true && isIdentifier(it.pat());
    }
    case NodeKind.PatProp: {
      const it = parent.value;
      return it.default()?.eq2(e) === true && isIdentifier(it.value());
    }
    case NodeKind.PatElem: {
      const it = parent.value;
      if (it.default()?.eq2(e) !== true) return false;
      const pat = it.pat();
      return pat !== null && isIdentifier(pat);
    }
    default:
      return false;
  }
}
