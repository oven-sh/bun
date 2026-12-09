"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfExprExprAndSemanticScope, OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import type { Fix } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationNameSpan,
  newDeclaration,
  referenceList,
  scopeTree,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { type TokensToken, tokensIn } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isConfiguredGlobal } from "../../utils/ast-utils.ts";
import { estreeSpan, isAssignmentTarget } from "../../utils/estree-compat.ts";
import { FixTracker } from "../../utils/fix-tracker.ts";
import { isExportedFromNamespace } from "../../utils/visible.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `const` declarations for variables that are never reassigned after declared. */
export class PreferConst implements Value {
  constructor(
    readonly shouldMatchAnyDestructuredVariable: boolean,
    readonly ignoreReadBeforeAssign: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-const", Kind.Suggestion).withFixable(Fixable.Code).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]).finish();
  }

  getIdentifierIfShouldBeConst(variable: SemanticSymbol, caches: Pinned<Caches>): Node | null {
    const scope = variable.scope();
    if (scope.kind() === ScopeKind.Global && variable.isMarkedUsed()) return null;
    let writer: Reference | null = null;
    let isReadBeforeInit: boolean = false;
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    for (const item of all) {
      const reference = new Reference(variable.file, list[item]);
      if (reference.isWrite()) {
        if (writer !== null && writer.ident().start !== reference.ident().start) return null;
        const destructuringHost = getDestructuringHost(reference, caches.patterns);
        if (destructuringHost !== null && destructuringHost.kind === NodeKind.Expr) {
          const host = destructuringHost.value;
          const kind = host.kind();
          if (kind.kind === ExprKindTag.Assign) {
            if (caches.hasUndeclarableTargets(host, kind.target, scope)) return null;
          }
        }
        writer = reference as Reference | null;
      } else if (reference.isRead() && writer === null) {
        if (this.ignoreReadBeforeAssign) return null;
        isReadBeforeInit = true;
      }
    }
    if (writer === null) return null;
    // For oxlint, `a ??= 1` and `a += 1` don't count as a first assignment.
    if (writer.isRead() && variable.file.language.isOxlint) return null;
    if (!writer.scope().eq2(scope) || !canBecomeVariableDeclaration(writer.node(), caches.patterns)) return null;
    if (!isReadBeforeInit) return writer.node();
    const file = variable.file;
    const variable2 = variable.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls2: Lasting<Decl[]> = variable3 !== null ? semanticVariables(variableFile).declarationsOf(variable3) : [];
    let found: Declaration | null = null;
    for (const item of decls2) {
      found = newDeclaration(variableFile, item);
      break;
    }
    if (found === null) return null;
    if (found.kind === DeclarationTag.Var) {
      const pat = found.value;
      return { kind: NodeKind.Pat, value: pat };
    }
    return null;
  }

  /** ESLint's `groupByDestructuring`, for one variable. */
  group(variable: SemanticSymbol, groups: Pinned<Groups>, caches: Pinned<Caches>): void {
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? semanticVariables(variableFile).declarationsOf(variable3) : [];
    const isRedeclared = decls.length > 1;
    if (isRedeclared) {
      const nodes = caches.redeclared.get(variable);
      if (nodes !== null) {
        const [identifier, hosts] = nodes;
        for (const host of hosts.all()) groups.push(host, identifier);
        return;
      }
    }
    const identifier = this.getIdentifierIfShouldBeConst(variable, caches);
    const hosts = pinned(new Vec<Node>(64));
    let previous: u32 | null = null;
    const ofVariable = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    for (const item of ofVariable) {
      const reference = new Reference(variable.file, list[item]);
      const id = reference.ident().start;
      const old = previous;
      previous = id;
      if (old === id) continue;
      const host = getDestructuringHost(reference, caches.patterns);
      if (host !== null && (identifier !== null || isDestructuring(host))) {
        // A group that is a single `null` has no effect.
        groups.push(host, identifier);
        // One `null` in a group is as good as several.
        if (isRedeclared && identifier !== null) hosts.push(host);
      }
    }
    if (isRedeclared) caches.redeclared.insert(variable, [identifier, hosts]);
  }

  checkGroup(
    nodes: Lasting<(Node | null)[]>,
    checked: Pinned<Checked>,
    patterns: Pinned<Patterns>,
    cx: Pinned<Cx<PreferConst, Pinned<Vec<Stmt>>>>,
  ): void {
    let count = 0;
    for (const node of nodes) {
      if (node === null) continue;
      count++;
    }
    if (!this.shouldMatchAnyDestructuredVariable && count !== nodes.length) return;
    const first = nodes.length > 0 ? nodes[0] : null;
    const parent = first !== null ? findVariableDeclaration(first, patterns) : null;
    if (parent !== null) {
      const declarations = parent[1];
      const first = declarations.first(VarDecl);
      if (first !== null) {
        const init = first.init();
        if (init !== null) {
          const id = first.pat();
          let holds: boolean = false;
          if (checked.name !== undefined) {
            const ident = id.asIdent();
            holds = checked.name === null || ident === null ? checked.name === null && ident === null : checked.name.eq2(ident);
          }
          if (!holds) {
            checked.name = id.asIdent();
            checked.reportCount = 0;
          }
          if (id.tag() === PatTag.Object) {
            let holds: boolean = false;
            if (checked.name !== undefined) {
              const ident = init.asIdent();
              holds = checked.name === null || ident === null ? checked.name === null && ident === null : checked.name.eq2(ident);
            }
            if (!holds) {
              checked.name = init.asIdent();
              checked.reportCount = 0;
            }
          }
          if (!(checked.id !== null && checked.id.eq(id))) {
            checked.id = id;
            checked.reportCount = 0;
          }
        }
      }
    }
    const facts = parent !== null ? checked.factsOf(parent[0], parent[1]) : null;
    let holds = count === nodes.length;
    if (holds) {
      if (parent !== null && facts !== null) {
        const statement = parent[0];
        const statementParent = statement.parent();
        let holds2: boolean = false;
        if (statementParent.kind === NodeKind.Stmt) {
          const tag = statementParent.value.tag();
          if (tag === StmtTag.ForIn || tag === StmtTag.ForOf) holds2 = true;
        }
        holds = holds2 || facts.isAllInitialized;
      } else {
        holds = false;
      }
    }
    let shouldFix = holds;
    if (facts !== null) {
      if (!facts.isSingle) {
        checked.reportCount += count;
        shouldFix = shouldFix && checked.reportCount === facts.elementCount;
      }
    }
    for (const node of nodes) {
      if (node === null) continue;
      const name = node.kind === NodeKind.Expr ? node.value.asIdent() : node.kind === NodeKind.Pat ? node.value.asIdent() : null;
      if (name === null) continue;
      // oxlint points at the declared name without its type annotation, even if the variable is assigned later.
      const node2 = node;
      let declared: Span | null;
      if (node2.kind === NodeKind.Pat && cx.base.file.language.isOxlint) {
        declared = node2.value.span();
      } else if (node2.kind === NodeKind.Expr && cx.base.file.language.isOxlint) {
        const symbol2 = node2.value.symbol();
        if (symbol2 !== null) {
          const f = (it: SemanticSymbol): Span | null => {
            const file = it.file;
            const variable = it.variable();
            const all: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
            const file2 = it.file;
            const variable2 = it.variable();
            const decls: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file2).declarationsOf(variable2) : [];
            let semanticDeclaration: Declaration | null = null;
            for (const decl of decls) {
              semanticDeclaration = newDeclaration(file2, decl);
              break;
            }
            if (semanticDeclaration === null) return null;
            return declarationNameSpan(semanticDeclaration);
          };
          declared = f(symbol2);
        } else {
          declared = null;
        }
      } else {
        declared = null;
      }
      const location = declared ?? estreeSpan(node);
      const report = pinned(cx.report(location, USE_CONST).data("name", name));
      let reportLives = true;
      try {
        if (shouldFix && parent !== null) {
          const statement = parent[0];
          reportLives = false;
          const gone = pinned(
            report.fixWhereSafe(
              (): boolean => !isExportedFromNamespace(statement),
              (fixer: File): Pinned<Fix> | null => {
                const range = statement.spanWithoutExport();
                const iterator = pinned(tokensIn(fixer, range));
                let keyword: TokensToken | null = null;
                for (let next = iterator.next(); next !== null; next = iterator.next()) {
                  if (next.is("let")) {
                    keyword = next;
                    break;
                  }
                }
                if (keyword === null) return null;
                // The fix covers the whole declaration, so that no other fix changes it in the same pass.
                return pinned(FixTracker.new(fixer).retainRange(range).replaceTextRange(keyword.span(), "const"));
              },
            ),
          );
          gone.drop();
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): PreferConst {
    "use inline";
    const object = optionsObject(options, 0);
    return new PreferConst(objectStr(object, "destructuring") !== "all", objectBoolOr(object, "ignoreReadBeforeAssign", false));
  }

  start(given: File): Pinned<Vec<Stmt>> | null {
    return new Vec<Stmt>();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferConst, Pinned<Vec<Stmt>>>>): void {
    // `const`, `var`
    const at = stmt.span().start;
    if (at < cx.base.file.hir.text.length && (cx.base.file.hir.text[at] === 99 || cx.base.file.hir.text[at] === 118)) return;
    const declarations = stmt.asVar();
    if (declarations !== null) {
      const varDecl = declarations.first(VarDecl);
      if (varDecl !== null && varDecl.varKind() === VarKind.Let && (!isInitOfForStatement(stmt) || cx.base.file.language.isOxlint)) {
        cx.state.push(stmt);
      }
    }
  }

  finish(cx: Pinned<Cx<PreferConst, Pinned<Vec<Stmt>>>>): void {
    const statements = pinned(cx.state.taken());
    sortSliceUnstableByKey(statements.all(), it => it.spannedSpan().start, u32Cmp);
    const groups = pinned(Groups.default());
    const caches = pinned(Caches.default());
    for (const statement of statements.all()) {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Var) continue;
      const declarations = kind.value;
      // Only oxlint checks a `for` loop's `init`, and it reports either all of its variables or none.
      if (declarations.getLen(VarDecl) > 1 && isInitOfForStatement(statement)) {
        let isAllConst: boolean = true;
        for (const declaration of declarations.each(VarDecl)) {
          declaration.pat().forEachBinding(pat => {
            const patSymbol = pat.symbol();
            const variable = patSymbol !== null && isAllConst ? patSymbol : null;
            isAllConst = variable !== null && this.getIdentifierIfShouldBeConst(variable, caches) !== null;
          });
        }
        if (!isAllConst) continue;
      }
      for (const declaration of declarations.each(VarDecl)) {
        declaration.pat().forEachBinding(pat => {
          const variable = pat.symbol();
          if (variable !== null) {
            this.group(variable, groups, caches);
            return;
          }
        });
      }
    }
    const checked = pinned(Checked.default());
    for (const nodes of groups.nodes.all()) this.checkGroup(nodes.all(), checked, caches.patterns, cx);
  }
}

const USE_CONST: Message = Message.new("useConst", "'{{name}}' is never reassigned. Use 'const' instead.");

function isInitOfForStatement(stmt: Stmt): boolean {
  const parent = stmt.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.For && kind.init !== null && kind.init.eq(stmt)) return true;
  }
  return false;
}

/** Memos for walking up out of a pattern. A deep pattern has many such walks, and they're long. */
class Patterns implements Value {
  constructor(
    /** Keyed by a part of a pattern in a declaration or a parameter. */
    readonly declared: Inline<Pinned<AncestorMemo<Node>>>,
    /** Keyed by a part of a pattern in an assignment target. */
    readonly assigned: Inline<Pinned<AncestorMemo<Node>>>,
  ) {}

  static default(): Patterns {
    "use inline";
    return new Patterns(AncestorMemo.default(), AncestorMemo.default());
  }

  /**
   * Returns the first ancestor of `identifier`, an `Expr` or a `Pat`, whose type doesn't match ESLint's
   * `PATTERN_TYPE`: it's neither a `Pattern` nor a `RestElement`.
   */
  skip(this: Pinned<Patterns>, identifier: Node): Node {
    if (identifier.kind !== NodeKind.Expr) {
      const found = this.declared.find(identifier, (given, parent) =>
        !(parent.kind === NodeKind.Pat || parent.kind === NodeKind.PatProp || parent.kind === NodeKind.PatElem) ? parent : null,
      );
      return found ?? identifier;
    }
    const at = identifier.value;
    const atParent = at.parent();
    const parent = atParent.kind === NodeKind.Prop ? atParent.value.parent() : atParent;
    if (parent.kind !== NodeKind.Expr) return parent;
    const e = parent.value;
    const kind = e.kind();
    const isPattern =
      kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Spread
        ? isAssignmentTarget(e)
        : kind.kind === ExprKindTag.Assign
          ? kind.target.eq2(at) && isAssignmentTarget(e)
          : false;
    if (!isPattern) return parent;
    // Every ancestor of a part of a pattern, up to the nearest assignment, is part of the pattern too.
    const found = this.assigned.find(parent, (child, parent2) => {
      if (child.kind === NodeKind.Expr && parent2.kind === NodeKind.Prop) return null;
      if (parent2.kind === NodeKind.Expr) {
        const e = parent2.value;
        const kind = e.kind();
        const isPattern =
          kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Spread
            ? true
            : kind.kind === ExprKindTag.Assign
              ? nodeEq({ kind: NodeKind.Expr, value: kind.target }, child) && isAssignmentTarget(e)
              : false;
        return !isPattern ? parent2 : null;
      }
      return parent2;
    });
    return found ?? parent;
  }
}

function canBecomeVariableDeclaration(identifier: Node, patterns: Pinned<Patterns>): boolean {
  const skip = patterns.skip(identifier);
  if (skip.kind === NodeKind.VarDecl) return true;
  if (skip.kind === NodeKind.Expr) {
    const e = skip.value;
    if (e.tag() === ExprTag.Assign) {
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.kind().kind === StmtKindTag.Expr) {
          const parent = statement.parent();
          if (parent.kind === NodeKind.File || parent.kind === NodeKind.Func || parent.kind === NodeKind.Case) return true;
          if (parent.kind === NodeKind.Stmt) {
            const host = parent.value;
            // For oxlint a namespace's body is such a statement list too.
            return host.kind().kind === StmtKindTag.Block || (host.tag() === StmtTag.Module && host.file.language.isOxlint);
          }
          return false;
        }
      }
      return false;
    }
  }
  return false;
}

/** True if `scope.through` has a reference to a variable called `name`. `isGlobal` means the config defines it. */
function isNameInThrough(scope: Scope, name: Name, isGlobal: boolean): boolean {
  if (!isGlobal) {
    // Such a reference resolves to a variable with that name in an enclosing scope. If those variables have few
    // references, scanning them is faster than scanning every reference in the scope.
    const iterator = pinned(scope.chain());
    const all = pinned(new Vec<Reference>());
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      const nextName = next.getName(name);
      if (nextName === null) continue;
      const ofVariable = referenceList(nextName.file).ofVariable(nextName.index);
      const list = referenceList(nextName.file).all.all();
      for (const item of ofVariable) all.push(new Reference(nextName.file, list[item]));
    }
    let references = all.all();
    for (let i = 0; i < 64; i++) {
      const left = references;
      if (left.length > 0) references = subarray(left, 1);
      if (left.length > 0) {
        const reference = left[0];
        if (scope.contains(reference.scope())) return true;
      }
      if (left.length === 0) return false;
    }
  }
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
    if (it.getName().eq2(name) && (it.symbol() !== null || isGlobal)) {
      found = true;
      break;
    }
  }
  return found;
}

/** Per-file caches about variables, scopes and assignments. */
class Caches implements Value {
  constructor(
    /** True if `scope.through` has a reference to a variable with that name. */
    readonly through: Inline<Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>,
    /** True if an assignment to a pattern prevents a scope's variables from being `const`. */
    readonly assignments: Inline<Pinned<HashMap<[Expr, Scope], boolean, typeof OfExprExprAndSemanticScope>>>,
    /**
     * For a variable that's declared more than once: the identifier to report and, if there is one, the nodes that
     * write to the variable.
     */
    readonly redeclared: Inline<Pinned<IdMap<SemanticSymbol, [Node | null, Pinned<Vec<Node>>]>>>,
    readonly patterns: Inline<Pinned<Patterns>>,
  ) {}

  static default(): Caches {
    "use inline";
    return new Caches(
      /* through */ HashMap.default2(OfSemanticScopeAndNameName),
      /* assignments */ HashMap.default2(OfExprExprAndSemanticScope),
      /* redeclared */ IdMap.default_4(),
      Patterns.default(),
    );
  }

  isOuterVariableInDestructing(this: Pinned<Caches>, name: Name, initScope: Scope, file: File): boolean {
    // ESLint resolves a reference to a configured global, which also removes it from the global scope's `through`.
    const isGlobal = initScope.kind() !== ScopeKind.Global && isConfiguredGlobal(file, name.bytes());
    // A reference can only leave the scope if something outside the scope has that name.
    if (isGlobal || isSomeAnd(initScope.parent(), parent => parent.resolveName(name) !== null)) {
      if (this.through.getOrInsertWith([initScope, name], () => isNameInThrough(initScope, name, isGlobal))) return true;
    }
    const variable = initScope.resolveName(name);
    let holds: boolean;
    if (variable !== null) {
      const file = variable.file;
      const variable2 = variable.variable();
      const all: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file).declarationsOf(variable2) : [];
      holds = all.some(x => {
        const def = newDeclaration(file, x);
        return def.kind === DeclarationTag.Param;
      });
    } else {
      holds = false;
    }
    return holds;
  }

  /** `left` is the left side of an `AssignmentExpression`. */
  hasOuterVariables(this: Pinned<Caches>, left: Expr, scope: Scope): boolean {
    const kind = left.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      let found: boolean = false;
      for (const property of properties.each(Prop)) {
        if (property.kind() === PropKind.Spread) continue;
        const f = (it: Prop): Name | null => {
          const expr = it.value();
          if (expr === null) return null;
          return expr.asIdent();
        };
        const name = f(property);
        if (name === null) continue;
        if (this.isOuterVariableInDestructing(name, scope, left.file)) {
          found = true;
          break;
        }
      }
      return found;
    }
    if (kind.kind === ExprKindTag.Array) {
      const elements = kind.value;
      const found = elements.some(Expr, element => {
        const name = element.asIdent();
        if (name === null) return false;
        return this.isOuterVariableInDestructing(name, scope, left.file);
      });
      return found;
    }
    return false;
  }

  /**
   * True if `host`, which assigns to `left`, also assigns to something that can't be declared together with
   * `scope`'s variables. Cached, because it's checked once for every variable that `host` writes to.
   */
  hasUndeclarableTargets(this: Pinned<Caches>, host: Expr, left: Expr, scope: Scope): boolean {
    if (left.tag() === ExprTag.Ident) return false;
    const cached = this.assignments.lookUp([host, scope]);
    if (cached !== undefined) {
      return cached;
    }
    const found = this.hasOuterVariables(left, scope) || hasMemberExpressionAssignment(left);
    this.assignments.insert([host, scope], found);
    return found;
  }
}

function hasMemberExpressionAssignment(node: Expr): boolean {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Object: {
      const properties = kind.value;
      const found = properties.some(Prop, property => {
        const node = property.value();
        if (node === null) return false;
        return hasMemberExpressionAssignment(node);
      });
      return found;
    }
    case ExprKindTag.Array: {
      const elements = kind.value;
      return elements.some(Expr, element => hasMemberExpressionAssignment(element));
    }
    case ExprKindTag.Assign:
      return hasMemberExpressionAssignment(kind.target);
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return true;
    default:
      return false;
  }
}

/** Returns the `VarDecl` or the assignment `Expr` that writes `reference`. */
function getDestructuringHost(reference: Reference, patterns: Pinned<Patterns>): Node | null {
  if (!reference.isWrite()) return null;
  const node = patterns.skip(reference.node());
  if (node.kind === NodeKind.VarDecl) return node;
  if (node.kind === NodeKind.Expr) {
    if (node.value.tag() === ExprTag.Assign) return node;
  }
  return null;
}

/** True if `host` can write to several variables. */
function isDestructuring(host: Node): boolean {
  if (host.kind === NodeKind.VarDecl) {
    const declarator = host.value;
    return declarator.pat().tag() !== PatTag.Ident;
  }
  if (host.kind === NodeKind.Expr) {
    const kind = host.value.kind();
    if (kind.kind === ExprKindTag.Assign) {
      if (kind.target.tag() !== ExprTag.Ident) return true;
    }
    return false;
  }
  return false;
}

/** ESLint's `findUp(identifier, "VariableDeclaration", ..)`. */
function findVariableDeclaration(identifier: Node, patterns: Pinned<Patterns>): [Stmt, List<VarDecl>] | null {
  if (identifier.kind !== NodeKind.Pat) return null;
  const skip = patterns.skip(identifier);
  if (skip.kind !== NodeKind.VarDecl) return null;
  const declarator = skip.value;
  const parent = declarator.parent();
  if (parent.kind !== NodeKind.Stmt) return null;
  const statement = parent.value;
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Var) {
    const declarations = kind.value;
    return [statement, declarations];
  }
  return null;
}

/**
 * The identifiers to report (`null` for a variable that isn't reported), grouped by the node that writes to them, in
 * the order of ESLint's `Map`.
 */
class Groups implements Value {
  constructor(
    readonly index: Inline<Pinned<HashMap<Node, usize, typeof OfAstNodeNode>>>,
    readonly nodes: Inline<Pinned<Vec<Pinned<Vec<Node | null>>>>>,
  ) {}

  static default(): Groups {
    "use inline";
    return new Groups(HashMap.default2(OfAstNodeNode), new Vec<Pinned<Vec<Node | null>>>());
  }

  push(this: Pinned<Groups>, host: Node, identifier: Node | null): void {
    const next = this.nodes.length;
    const at = this.index.getOrInsert(host, next);
    if (at === next) this.nodes.push(new Vec<Node | null>());
    if (at < this.nodes.length) {
      const group = this.nodes.room[at];
      group.push(identifier);
    }
  }
}

/** The state ESLint's `checkGroup` carries from one group to the next. */
class Checked implements Value {
  constructor(
    public reportCount: usize,
    public id: Pat | null,
    /** `null` is the empty string, and `Some(None)` is `undefined`. */
    public name: Name | null | undefined,
    /** Cached for the declaration of the last group. A declaration's groups are consecutive. */
    public declaration: [Stmt, DeclarationFacts] | null,
  ) {}

  static default(): Checked {
    return new Checked(/* reportCount */ 0, /* id */ null, /* name */ undefined, /* declaration */ null);
  }

  factsOf(this: Pinned<Checked>, statement: Stmt, declarations: List<VarDecl>): DeclarationFacts {
    const declaration = this.declaration;
    if (declaration !== null) {
      const [cachedStatement, facts] = declaration;
      if (cachedStatement.eq(statement)) return facts;
    }
    let count: i32 = 0;
    let elementCount: usize = 0;
    let isAllInitialized: boolean = true;
    for (const declaration of declarations.each(VarDecl)) {
      count = (count + 1) | 0;
      const more = declaration.init() !== null;
      isAllInitialized &&= more;
      const kind = declaration.pat().kind();
      const x =
        kind.kind === PatKindTag.Object ? kind.value.getLen(PatProp) : kind.kind === PatKindTag.Array ? kind.value.getLen(PatElem) : 1;
      elementCount += x;
    }
    const facts = new DeclarationFacts(count === 1, isAllInitialized, elementCount);
    this.declaration = [statement, facts];
    return facts;
  }
}

class DeclarationFacts implements Value {
  constructor(
    readonly isSingle: boolean,
    readonly isAllInitialized: boolean,
    /** The number of elements in the patterns, plus the number of declarators without a pattern. */
    readonly elementCount: usize,
  ) {}
}
