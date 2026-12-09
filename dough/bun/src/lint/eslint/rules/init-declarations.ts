"use on demand";
"use among threads";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import type { Module } from "../../ast/decl.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsStmt } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, type VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { FLAGS_AMBIENT, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require or disallow initialization in variable declarations. */
export class InitDeclarations implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("init-declarations", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().varDecls();
  }

  static new(options: Lasting<Json[]>): InitDeclarations {
    return new InitDeclarations(Config.new(options));
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onVarDecl(decl: VarDecl, cx: Pinned<Cx<InitDeclarations, Pinned<State>>>): void {
    "use inline";
    const found = this.config.check(decl);
    if (found !== null) InitDeclarations.report(decl, found, cx);
  }

  static report(decl: VarDecl, found: Finding, cx: Pinned<Cx<InitDeclarations, Pinned<State>>>): void {
    "use noinline";
    if ((decl.flags() & FLAGS_AMBIENT) !== 0 && (hasDeclare(found.declaration) || isInsideDeclaredNamespace(found.declaration, cx.state)))
      return;
    cx.report(decl, found.message).data("idName", found.name).drop();
  }
}

const INITIALIZED: Message = Message.new("initialized", "Variable '{{idName}}' should be initialized on declaration.");

const NOT_INITIALIZED: Message = Message.new("notInitialized", "Variable '{{idName}}' should not be initialized on declaration.");

/** The options, shared with typescript-eslint's rule of the same name. */
export class Config implements Value {
  constructor(
    readonly isNever: boolean,
    readonly ignoreForLoopInit: boolean,
  ) {}

  static new(options: Lasting<Json[]>): Config {
    "use inline";
    return new Config(optionsStr(options, 0) === "never", objectBoolOr(optionsObject(options, 1), "ignoreForLoopInit", false));
  }

  check(decl: VarDecl): Finding | null {
    const parent = decl.parent();
    if (parent.kind !== NodeKind.Stmt) return null;
    const declaration = parent.value;
    const declarationParent = declaration.parent();
    const isInLoop = declarationParent.kind === NodeKind.Stmt && declarationParent.value.isLoop();
    // Fast path for the common case.
    if (!isInLoop && (decl.init() !== null) !== this.isNever) return null;
    return this.checkSlowPath(decl, declaration);
  }

  /** `declaration` is `decl`'s parent. */
  checkSlowPath(decl: VarDecl, declaration: Stmt): Finding | null {
    "use noinline";
    // `Some` if its parent is a `for`, `for`-`in` or `for`-`of`, and true if it's in that loop's head.
    const parent = declaration.parent();
    let inForLoop: boolean | null;
    if (parent.kind === NodeKind.Stmt && parent.value.isLoop()) {
      const block = parent.value;
      const kind = block.kind();
      if (kind.kind === StmtKindTag.For) {
        const init = kind.init;
        inForLoop = init !== null && init.eq(declaration);
      } else if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
        inForLoop = kind.left.eq(declaration);
      } else {
        inForLoop = null;
      }
    } else {
      inForLoop = null;
    }
    const isInitialized = inForLoop ?? decl.init() !== null;
    if (isInitialized !== this.isNever) return null;
    const name = decl.pat().asIdent();
    if (name === null) return null;
    // For oxlint only a `const` has to be initialized.
    const isOxlint = decl.file.language.isOxlint;
    const varKind = decl.varKind();
    let hasToBeInitialized: boolean;
    switch (varKind) {
      case VarKind.Var:
      case VarKind.Let:
        hasToBeInitialized = false;
        break;
      case VarKind.Const:
        hasToBeInitialized = true;
        break;
      default:
        hasToBeInitialized = !isOxlint;
        break;
    }
    if (this.isNever && hasToBeInitialized) return null;
    // The parameter of a `catch` is a `VarDecl` too.
    if (declaration.tag() !== StmtTag.Var) return null;
    let message: Message;
    if (!this.isNever && !isInitialized) {
      message = INITIALIZED;
    } else if (this.isNever && isInitialized && !(this.ignoreForLoopInit && (inForLoop !== null || isOxlint))) {
      // With `ignoreForLoopInit` oxlint reports nothing at all.
      message = NOT_INITIALIZED;
    } else {
      return null;
    }
    return new Finding(message, name, declaration);
  }
}

/** A problem with a declarator, to report unless `declare` exempts it. */
export class Finding implements Value {
  constructor(
    readonly message: Message,
    readonly name: Name,
    /** The `var`, `let`, `const` or `using` statement. */
    readonly declaration: Stmt,
  ) {}
}

/** ESLint's `node.declare`. */
export function hasDeclare(statement: Stmt): boolean {
  "use inline";
  return (statement.flags() & FLAGS_AMBIENT) !== 0;
}

/** Returns the innermost `declare namespace` around `statement`. */
export function enclosingDeclaredNamespace(statement: Stmt): Module | null {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
  let found: Module | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const f = (ancestor: Node): Module | null => {
      const stmt = nodeAsStmt(ancestor);
      if (stmt === null) return null;
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Module) {
        const module = kind.value;
        if (hasDeclare(module.stmt())) return module;
      }
      return null;
    };
    const module = f(next);
    if (module !== null) {
      found = module;
      break;
    }
  }
  return found;
}

/** Returns the end of the first `declare namespace` nested anywhere in `namespace`. */
function endOfFirstDeclaredNamespaceIn(namespace: Module): u32 | null {
  const pending = pinned(vecOf([namespace]));
  let first: u32 | null = null;
  while (pending.length > 0) {
    const namespace = pending.pop();
    for (const statement of namespace.innermost().body().each(Stmt)) {
      const inner = statement.asModule();
      if (inner !== null) {
        const end = statement.span().end;
        if (hasDeclare(statement) && (first === null || end < first)) first = end;
        pending.push(inner);
      }
    }
  }
  return first;
}

export class State implements Value {
  constructor(
    readonly declaredNamespaces: Inline<Pinned<AncestorMemo<Module>>>,
    /** Caches `endOfFirstDeclaredNamespaceIn` for a `declare namespace`, keyed by its statement. */
    readonly firstEnds: Inline<Pinned<IdMap<Stmt, u32 | null>>>,
  ) {}

  moved(): State {
    return new State(this.declaredNamespaces.moved(), this.firstEnds.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      AncestorMemo.default(),
      IdMap.default(() => HashMap.default2<u32, u32 | null, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }
}

/**
 * ESLint's `insideDeclaredNamespace`, which is a flag rather than a depth: the end of a `declare namespace` clears it
 * for the rest of the enclosing one.
 */
function isInsideDeclaredNamespace(statement: Stmt, state: Pinned<State>): boolean {
  const namespace = state.declaredNamespaces.find({ kind: NodeKind.Stmt, value: statement }, (given, ancestor) => {
    const stmt = nodeAsStmt(ancestor);
    if (stmt === null) return null;
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Module) {
      const module = kind.value;
      if (hasDeclare(module.stmt())) return module;
    }
    return null;
  });
  if (namespace === null) return false;
  const to = state.firstEnds.ids.getOrInsertWith_2<u32>(namespace.stmt().id, () => endOfFirstDeclaredNamespaceIn(namespace));
  const firstEnd = aimed<u32 | null>(to);
  return firstEnd === null || firstEnd > statement.span().start;
}
