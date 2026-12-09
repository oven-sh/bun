"use on demand";
"use among threads";
import { Ref, isSomeAnd } from "../../../../rust/core.ts";
import { at2 } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { parentNode } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { IdMap } from "../../types/id-set.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { Chain, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const DIRNAME_OR_FILE_URL_TO_PATH_BITS: Lasting<u32[]> = bitsOfNames(["dirname", "fileURLToPath"]);

/** Prefer `import.meta.{dirname,filename}` over legacy techniques for getting file paths. */
export class PreferImportMetaProperties implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-import-meta-properties", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.ImportMeta]);
  }

  static new(given: Lasting<Json[]>): PreferImportMetaProperties {
    return new PreferImportMetaProperties();
  }

  start(
    file: File,
  ):
    | [
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      ]
    | null {
    if (!DIRNAME_OR_FILE_URL_TO_PATH_BITS.some(x => mentionsBit(file, x))) return null;
    return [
      [
        IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
        IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      ],
      [
        IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
        IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      ],
    ];
  }

  onExpr(
    meta: Expr,
    cx: Pinned<
      Cx<
        PreferImportMetaProperties,
        [
          [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
          [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        ]
      >
    >,
  ): void {
    const node = parentNode(meta);
    if (!(node !== null && node.kind === NodeKind.Expr)) return;
    const member = node.value;
    const kind = member.kind();
    if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return;
    const name = kind.name;
    if (name.name.is("filename")) {
      iterateProblemsFromFilename(member, false, cx);
      return;
    }
    const memberParentNode = parentNode(member);
    const node2 = memberParentNode !== null && name.name.is("url") ? memberParentNode : null;
    if (!(node2 !== null && node2.kind === NodeKind.Expr)) return;
    const parent = node2.value;
    const parentKind = parent.kind();
    if (parentKind.kind === ExprKindTag.Call) {
      const call = parentKind.value;
      // `fileURLToPath(import.meta.url)`
      const args = call.args().first(Expr);
      if (args !== null && args.eq2(member)) {
        const ref = new Ref<
          [
            [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
            [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
          ]
        >(cx.state);
        const result = isNodeBuiltinModuleFunctionCall(parent, UnicornPreferImportMetaPropertiesFunction.FileUrlToPath, ref);
        cx.state = ref.value;
        if (result) {
          iterateProblemsFromFilename(parent, true, cx);
          return;
        }
      }
      return;
    }
    if (parentKind.kind === ExprKindTag.New) {
      const newUrl = parentKind.value;
      const callee = newUrl.callee();
      const args = newUrl.args();
      if (!callee.isIdent("URL") || callee.isParenthesized() || callee.symbol() !== null) return;
      const urlParent = callWithFirstArgument(parent);
      if (urlParent === null) return;
      const ref = new Ref<
        [
          [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
          [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        ]
      >(cx.state);
      const result = isNodeBuiltinModuleFunctionCall(urlParent, UnicornPreferImportMetaPropertiesFunction.FileUrlToPath, ref);
      cx.state = ref.value;
      if (!result) return;
      const len = args.getLen(Expr);
      const first = args.first(Expr);
      if (len === 1 && first !== null && first.eq2(member)) {
        // `fileURLToPath(new URL(import.meta.url))`
        iterateProblemsFromFilename(urlParent, true, cx);
        return;
      }
      if (len === 2 && first !== null) {
        if (args.get(1, Expr)?.eq2(member) === true && !first.isParenthesized() && first.asString()?.isAny([".", "./"]) === true) {
          // `fileURLToPath(new URL(".", import.meta.url))`
          reportDirname(urlParent, cx);
        }
      }
    }
  }
}

const DIRNAME: Message = Message.new("", "Do not construct dirname.");

const FILENAME: Message = Message.new("", "Do not construct filename using `fileURLToPath()`.");

/** A function of a Node.js module. */
const enum UnicornPreferImportMetaPropertiesFunction {
  /** `path.dirname` */
  Dirname,
  /** `url.fileURLToPath` */
  FileUrlToPath,
}

function functionName(self: UnicornPreferImportMetaPropertiesFunction): string {
  "use inline";
  if (self === UnicornPreferImportMetaPropertiesFunction.Dirname) return "dirname";
  return "fileURLToPath";
}

function functionModules(self: UnicornPreferImportMetaPropertiesFunction): Lasting<string[]> {
  "use inline";
  if (self === UnicornPreferImportMetaPropertiesFunction.Dirname) return ["path", "node:path"];
  return ["url", "node:url"];
}

/** The call whose first argument is directly `e`. */
function callWithFirstArgument(e: Expr): Expr | null {
  const astNodeNode = parentNode(e);
  if (astNodeNode === null) return null;
  const it = nodeAsExpr(astNodeNode);
  if (it !== null) {
    const call = it.asCall();
    return call !== null && isSomeAnd(call.args().first(Expr), args => args.eq2(e)) ? it : null;
  }
  return null;
}

/** `process.getBuiltinModule("module")` */
function isProcessGetBuiltinModuleCall(call: Call, modules: Lasting<string[]>): boolean {
  const callee = call.callee();
  const kind = callee.kind();
  if (!(kind.kind === ExprKindTag.Dot && kind.chain === Chain.No)) return false;
  const { obj, name } = kind;
  if (!(
    call.chain() === Chain.No &&
    call.args().getLen(Expr) === 1 &&
    name.name.is("getBuiltinModule") &&
    obj.isIdent("process") &&
    !obj.isParenthesized() &&
    !callee.isParenthesized()
  ))
    return false;
  const args = call.args().first(Expr);
  const expr = args !== null && !args.isParenthesized() ? args : null;
  const name2 = expr !== null ? expr.asString() : null;
  return name2 !== null && name2.isAny(modules);
}

/** `function(a)`, where the callee resolves to the Node.js module's function through imports and constants. */
function isNodeBuiltinModuleFunctionCall(
  call: Expr,
  function_: UnicornPreferImportMetaPropertiesFunction,
  known: Ref<
    [
      [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
    ]
  >,
): boolean {
  const it = call.asCall();
  if (!(it !== null && it.args().getLen(Expr) === 1 && !it.isOptional())) return false;
  const args = it.args().first(Expr);
  if (args !== null && args.tag() === ExprTag.Spread) return false;
  // The variables that resolve to the same thing as the callee.
  const visited = pinned(new Vec<[SemanticSymbol, boolean]>(64));
  const node = it.callee();
  let node2 = node;
  let isModule: boolean = false;
  let answer: boolean;
  outer: for (;;) {
    if (node2.isParenthesized() || node2.isChainRoot()) {
      answer = false;
      break;
    }
    const kind = node2.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        if (!isModule && !node2.isOptional() && name.name.is(functionName(function_))) {
          node2 = obj;
          isModule = true;
          continue;
        }
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        answer = isModule && isProcessGetBuiltinModuleCall(call, functionModules(function_));
        break outer;
      }
      case ExprKindTag.Ident: {
        const symbol = node2.symbol();
        if (symbol === null) {
          answer = false;
          break outer;
        }
        // A variable that's still being resolved counts as not the function: `const path = path`.
        let isNew: boolean = false;
        const to = at2(at2(known.value, function_), bitOf(isModule)).ids.getOrInsertWithVec(symbol.index, () => {
          isNew = true;
          return false;
        });
        const answer2 = aimed<boolean>(to);
        if (!isNew) {
          answer = answer2;
          break outer;
        }
        visited.push([symbol, isModule]);
        const file = symbol.file;
        const variable = symbol.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const symbolFile = symbol.file;
        const symbolVariable = symbol.variable();
        const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
        let declaration: Declaration | null = null;
        for (const decl of decls) {
          declaration = newDeclaration(symbolFile, decl);
          break;
        }
        if (declaration !== null && declaration.kind === DeclarationTag.ImportSpec) {
          const specifier = declaration.value;
          answer =
            !isModule &&
            specifier.import().spec().isAny(functionModules(function_)) &&
            specifier.imported().name.is(functionName(function_));
          break outer;
        }
        if (
          declaration !== null &&
          (declaration.kind === DeclarationTag.ImportDefault || declaration.kind === DeclarationTag.ImportNamespace)
        ) {
          const import_ = declaration.value;
          answer = isModule && import_.spec().isAny(functionModules(function_));
          break outer;
        }
        if (declaration !== null && declaration.kind === DeclarationTag.Var && !declarationIsCatchParameter(declaration)) {
          const next = initializerOfConstant(declaration, symbol, function_, isModule);
          if (next !== null) {
            const [lhs, nextLhs] = next;
            node2 = lhs;
            isModule = nextLhs;
          } else {
            answer = false;
            break outer;
          }
        } else {
          answer = false;
          break outer;
        }
        continue;
      }
    }
    answer = false;
    break;
  }
  const all = visited.all();
  for (const [symbol, visitedAsModule] of all) at2(at2(known.value, function_), bitOf(visitedAsModule)).insert(symbol, answer);
  return answer;
}

/**
 * For `const symbol = init`, returns `init`, which has the same value as `symbol`. For
 * `const { function: symbol } = init`, returns `init`, which is the module.
 */
function initializerOfConstant(
  declaration: Declaration,
  symbol: SemanticSymbol,
  function_: UnicornPreferImportMetaPropertiesFunction,
  isModule: boolean,
): [Expr, boolean] | null {
  const declarationNode = lintSemanticDeclarationNode(declaration);
  if (!(declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) return null;
  const declarator = declarationNode.value;
  const init = declarator.init();
  if (!(init !== null && declarator.varKind() === VarKind.Const)) return null;
  const kind = declarator.pat().kind();
  if (kind.kind === PatKindTag.Ident) return [init, isModule];
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    let property: PatProp | null = null;
    for (const it of properties.each(PatProp)) {
      const key = it.key();
      if (key !== null && !key.isComputed() && it.default() === null && it.value().tag() === PatTag.Ident) {
        const symbol2 = it.value().symbol();
        if (symbol2 !== null && symbol2.eq(symbol)) {
          property = it;
          break;
        }
      }
    }
    if (property === null) return null;
    let holds = !isModule;
    if (holds) {
      const key = property.key();
      if (key === null) return null;
      holds = key.is(functionName(function_));
    }
    return holds ? [init, true] : null;
  }
  return null;
}

function reportDirname(
  e: Expr,
  cx: Pinned<
    Cx<
      PreferImportMetaProperties,
      [
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      ]
    >
  >,
): void {
  cx.report(e, DIRNAME)
    .fix(fixer => pinned(fixerReplace(fixer, e, "import.meta.dirname")))
    .drop();
}

/** `path.dirname(node)` */
function reportDirnameCallWith(
  node: Expr,
  cx: Pinned<
    Cx<
      PreferImportMetaProperties,
      [
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      ]
    >
  >,
): boolean {
  const it = callWithFirstArgument(node);
  let call: Expr | null;
  if (it !== null) {
    const ref = new Ref<
      [
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      ]
    >(cx.state);
    const result = isNodeBuiltinModuleFunctionCall(it, UnicornPreferImportMetaPropertiesFunction.Dirname, ref);
    cx.state = ref.value;
    call = result ? it : null;
  } else {
    call = null;
  }
  if (call !== null) reportDirname(call, cx);
  return call !== null;
}

/** `node` is the file name. */
function iterateProblemsFromFilename(
  node: Expr,
  reportFilenameNode: boolean,
  cx: Pinned<
    Cx<
      PreferImportMetaProperties,
      [
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
        [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      ]
    >
  >,
): void {
  if (reportDirnameCallWith(node, cx)) return;
  if (reportFilenameNode) {
    cx.report(node, FILENAME)
      .fix(fixer => pinned(fixerReplace(fixer, node, "import.meta.filename")))
      .drop();
  }
  const parentNode2 = parentNode(node);
  if (!(parentNode2 !== null && parentNode2.kind === NodeKind.VarDecl)) return;
  const declarator = parentNode2.value;
  if (declarator.varKind() !== VarKind.Const || declarator.pat().tag() !== PatTag.Ident) return;
  const symbol = declarator.pat().symbol();
  if (symbol === null) return;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  for (const item of all) {
    const reference = new Reference(symbol.file, list[item]);
    if (!reference.isRead()) continue;
    const reference2 = reference.expr();
    if (reference2 === null) continue;
    reportDirnameCallWith(reference2, cx);
  }
}
