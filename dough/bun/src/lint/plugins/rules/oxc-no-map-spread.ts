"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { endsWithText } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { FnBodyKind, type Func, KeyKindTag, Member, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter, List } from "../../ast/index.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { Case, Stmt, StmtKindTag, type VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression, isMethodCall } from "../../oxlint/ast-util.ts";
import { Codegen } from "../../oxlint/codegen.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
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
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const MAP_FN_NAMES: [string, string] = ["map", "flatMap"];

const ON_TABLE_9: Lasting<string[]> = [MAP_FN_NAMES[0], MAP_FN_NAMES[1]];

const ON_TABLE_9_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_9);

/**
 * Disallow object or array spreads in `Array.prototype.map` and `Array.prototype.flatMap` to add properties or elements to array
 * items.
 */
export class NoMapSpread implements Value {
  constructor(
    readonly ignoreRereads: boolean,
    readonly ignoreArgs: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "no-map-spread", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(ON_TABLE_9);
  }

  static new(options: Lasting<Json[]>): NoMapSpread {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoMapSpread(objectBoolOr(options2, "ignoreRereads", true), objectBoolOr(options2, "ignoreArgs", true));
  }

  start(file: File): State | null {
    return ON_TABLE_9_BITS.some(x => mentionsBit(file, x)) ? State.default() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMapSpread, State>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const mapCallback = getMapCallback(callExpr);
    if (mapCallback === null) return;
    const [mapper, callback] = mapCallback;
    // Fast path: everything the rule looks for is inside the callback.
    if (!contains(mapper.text(), letters("..."))) return;
    const finder = pinned(
      new SpreadFinder(
        callback,
        /* declarations */ IdMap.default_5<VarDecl, Visit>(),
        /* lists */ new Vec<Pinned<Vec<Found>>>(),
        /* returnSpan */ null,
      ),
    );
    const spreads = pinned(finder.spreadsInReturns());
    if (spreads.length === 0) return;
    const callee = callExpr.callee();
    let leftmost = callee;
    while (!leftmost.isParenthesized()) {
      const object = leftmost.object();
      if (object === null) break;
      leftmost = object;
    }
    if (!leftmost.isParenthesized()) {
      // Elements of a class's own property are probably spread to avoid mutating the instance.
      const tag = leftmost.tag();
      if (tag === ExprTag.Ident && this.isIgnoredMapCall(leftmost, e.span(), cx)) return;
      if (tag === ExprTag.This) return;
    }
    const kind = callee.kind();
    const mapCallSite = callee.isParenthesized()
      ? callee.outerSpan()
      : kind.kind === ExprKindTag.Dot
        ? kind.name.span()
        : kind.kind === ExprKindTag.Index
          ? kind.index.outerSpan()
          : callee.span();
    while (spreads.length > 0) {
      const found = spreads.pop();
      if (found.kind !== FoundKind.One) {
        const list = found.value;
        const all: Lasting<Pinned<Vec<Found>>[]> = list < finder.lists.length ? [finder.lists.room[list]] : [];
        for (const part of all) {
          for (const item of part.all()) spreads.push(item);
        }
        continue;
      }
      const spread = found.value;
      const message = spread.tag() === ExprTag.Object ? OBJECT_SPREAD : ARRAY_SPREAD;
      const returnSpan = finder.returnSpan;
      const report = pinned(
        cx.report(mapCallSite, message).labelsWith(labels => {
          label(labels, spread, returnSpan);
        }),
      );
      let reportLives = true;
      try {
        const kind = spread.kind();
        if (kind.kind !== ExprKindTag.Object) continue;
        const properties = kind.value;
        if (properties.getLen(Prop) > 1) {
          const prop = properties.first(Prop);
          if (prop !== null && prop.kind() === PropKind.Spread) {
            reportLives = false;
            report
              .suggest(USE_OBJECT_ASSIGN, (fixer): Pinned<Fix> =>
                fixerReplace<Expr, Pinned<Buf>>(fixer, spread, spreadToObjectAssign(properties)),
              )
              .drop();
          }
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  isIgnoredMapCall(ident: Expr, callSite: Span, cx: Pinned<Cx<NoMapSpread, State>>): boolean {
    const self = this;
    const symbol = ident.symbol();
    if (symbol === null) return false;
    // A user-defined `map` function.
    if (symbol.getName().isAny(ON_TABLE_9)) return true;
    if (self.ignoreArgs) {
      const file = symbol.file;
      const variable = symbol.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(symbolFile, decl);
        break;
      }
      const result = found;
      if (result !== null && result.kind === DeclarationTag.Param && !isInRestParameter(result.value)) return true;
    }
    // `ident` itself ends before the call does, so it doesn't count as a later read.
    const lastRead = (): u32 => {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let found: Reference | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const it = new Reference(symbol.file, list[all[i]]);
        if (it.isRead() && it.expr()?.isInTypeQuery() !== true) {
          found = it;
          break;
        }
      }
      return found !== null ? found.span().end : 0;
    };
    if (!self.ignoreRereads) return false;
    const to = cx.state.lastReads.ids.getOrInsertWithVec(symbol.index, lastRead);
    return aimed<u32>(to) > callSite.end;
  }
}

const OBJECT_SPREAD: Message = Message.new("", "Spreading to modify object properties in `map` calls is inefficient");

const ARRAY_SPREAD: Message = Message.new("", "Spreading to modify array elements in `map` calls is inefficient");

const USE_OBJECT_ASSIGN: Message = Message.new(
  "",
  "If in-place mutation is acceptable, use `Object.assign` or direct property assignment instead of spreading",
);

export class State implements Value {
  constructor(
    /** The end of the last reference that reads each variable. */
    readonly lastReads: Pinned<IdMap<SemanticSymbol, u32>>,
  ) {}

  static default(): State {
    return new State(IdMap.default(() => HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32)));
  }
}

/** `...a`, `...[a]`: oxlint doesn't treat these as parameters. */
function isInRestParameter(pat: Pat): boolean {
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
  let parameter: boolean | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const x = it.kind === NodeKind.Param ? it.value.isRest() : it.kind === NodeKind.Func ? false : null;
    if (x !== null) {
      parameter = x;
      break;
    }
  }
  return parameter === true;
}

/** Returns the function that's the only argument of `a.map(..)` or `a.flatMap(..)`. */
function getMapCallback(callExpr: Call): [Expr, Func] | null {
  if (callExpr.args().getLen(Expr) !== 1) return null;
  const args = callExpr.args().first(Expr);
  if (args === null) return null;
  const arg = getInnerExpression(args);
  const callback = arg.asFn();
  if (callback === null) return null;
  return isMethodCall(callExpr, null, ON_TABLE_9, 1, 1) ? [arg, callback] : null;
}

/** Prints `{ ...a, b, c, ...d }` as `Object.assign(a, { b, c }, d)`. */
function spreadToObjectAssign(properties: List<Prop>): Buf {
  const codegen = pinned(Codegen.default());
  codegen.code.addText("Object.assign(");
  const currObjProperties = pinned(new Vec<Prop>(96));
  // The trailing `null` flushes the properties after the last spread.
  const iterator: Pinned<Iter<Prop>> = properties.iter();
  const all: Lasting<(Prop | null)[]> = [null];
  for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
    const property: Prop | null = next;
    if (property !== null && property.kind() !== PropKind.Spread) {
      currObjProperties.push(property);
      continue;
    }
    if (currObjProperties.length !== 0) {
      separate(codegen);
      codegen.printObjectExpression(currObjProperties.all());
      currObjProperties.length = 0;
    }
    const argument: Expr | null = property !== null ? property.value() : null;
    if (argument !== null) {
      separate(codegen);
      // oxlint doesn't print the parentheses around an argument.
      if (argument.isParenthesized()) codegen.code.add(argument.text());
      else codegen.printExpression(argument);
    }
  }
  for (const property of all) {
    if (property !== null && property.kind() !== PropKind.Spread) {
      currObjProperties.push(property);
      continue;
    }
    if (currObjProperties.length !== 0) {
      separate(codegen);
      codegen.printObjectExpression(currObjProperties.all());
      currObjProperties.length = 0;
    }
    const argument = property !== null ? property.value() : null;
    if (argument !== null) {
      separate(codegen);
      if (argument.isParenthesized()) codegen.code.add(argument.text());
      else codegen.printExpression(argument);
    }
  }
  codegen.code.push(ch(")"));
  return codegen.code.moved();
}

function separate(codegen: Pinned<Codegen>): void {
  "use inline";
  if (!endsWithText(codegen.code.bytes(), "(")) codegen.code.addShort(0x202cn, 2);
}

/** Literals that contain a spread, each listed as many times as it's found. */
const enum FoundKind {
  One,
  /** Everything in the list at this index of `SpreadFinder.lists`. */
  Many,
}
type Found = { readonly kind: FoundKind.One; readonly value: Expr } | { readonly kind: FoundKind.Many; readonly value: usize };

export const enum VisitKind {
  Started,
  Done,
}
export type Visit = { readonly kind: VisitKind.Started } | { readonly kind: VisitKind.Done; readonly value: Found | null };

const enum TaskKind {
  Expr,
  Pat,
  /** Marks that everything in the last group has been visited. */
  End,
}
type Task =
  | { readonly kind: TaskKind.Expr; readonly value: Expr }
  | { readonly kind: TaskKind.Pat; readonly value: Pat }
  | { readonly kind: TaskKind.End };

/** The spreads found in one declaration, or in the returned expression. */
class Group implements Value {
  constructor(
    public declarator: VarDecl | null,
    readonly found: Inline<Pinned<Vec<Found>>>,
  ) {}

  moved(): Group {
    return new Group(this.declarator, this.found.moved());
  }

  become(this: Pinned<Group>, other: Group): void {
    this.declarator = other.declarator;
    this.found.become(other.found);
  }

  static default(): Group {
    return new Group(null, new Vec<Found>(64));
  }
}

/** Labels the call, each `...` in `spread`, and the returned expression if `spread` isn't inside it. */
function label(labels: Pinned<Details>, spread: Expr, returnSpan: Span | null): void {
  const kind = spread.kind();
  let spans: Pinned<Vec<Span>>;
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    const all = pinned(new Vec<Span>(64));
    for (const property of properties.each(Prop)) {
      if (property.kind() !== PropKind.Spread) continue;
      all.push(property.span());
    }
    spans = all;
  } else if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    const all = pinned(new Vec<Span>(64));
    for (const element of elements.each(Expr)) {
      if (element.tag() !== ExprTag.Spread) continue;
      all.push(element.span());
    }
    spans = all;
  } else {
    return;
  }
  labels.first(spread.tag() === ExprTag.Object ? "This map call spreads an object" : "This map call spreads an array");
  const all = spans.all();
  for (let i = 0; i < all.length; i++) {
    const span = all[i];
    labels.push(
      span,
      i === 0 && spans.length === 1
        ? "This spread allocates a new value on each iteration"
        : i === 0
          ? "These spreads allocate new values on each iteration"
          : "",
    );
  }
  if (returnSpan !== null && !returnSpan.contains(spread.span())) labels.push(returnSpan, "Map returns the spread here");
}

/**
 * oxlint's `SpreadInReturnVisitor`. oxlint visits a variable's declaration every time the variable is returned or is
 * the value of one that is. This visits each declaration once.
 */
class SpreadFinder implements Value {
  constructor(
    readonly callback: Func,
    readonly declarations: Inline<Pinned<IdMap<VarDecl, Visit>>>,
    /** Each list has at least two elements. */
    readonly lists: Inline<Pinned<Vec<Pinned<Vec<Found>>>>>,
    /** The span of what the last `return` returns. */
    public returnSpan: Span | null,
  ) {}

  spreadsInReturns(this: Pinned<SpreadFinder>): Vec<Found> {
    const body = this.callback.body();
    let pending: Pinned<Vec<Stmt>>;
    switch (body.kind) {
      case FnBodyKind.None:
        return new Vec<Found>();
      case FnBodyKind.Expr: {
        const body2 = body.value;
        this.returnSpan = body2.outerSpan();
        const spreadsIn = this.spreadsIn(body2);
        const all: Lasting<Found[]> = spreadsIn !== null ? [spreadsIn] : [];
        return vecOf<Found>(all);
      }
      case FnBodyKind.Block: {
        const statements = body.value;
        const all = pinned(new Vec<Stmt>(192));
        for (const statement of statements.each(Stmt)) all.push(statement);
        pending = all;
        break;
      }
    }
    const spreads = pinned(new Vec<Found>());
    let lastReturn: u32 = 0;
    // This also covers the `return`s of functions and class methods declared in the callback. The only expressions
    // searched are the returned ones.
    while (pending.length > 0) {
      const statement = pending.pop();
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Return) {
        const argument = kind.value;
        if (statement.span().start >= lastReturn) {
          lastReturn = statement.span().start;
          this.returnSpan = argument !== null ? argument.outerSpan() : null;
        }
      }
      const statementKind = statement.kind();
      switch (statementKind.kind) {
        case StmtKindTag.Return:
          if (statementKind.value !== null) {
            const argument = statementKind.value;
            const spreadsIn = this.spreadsIn(argument);
            if (spreadsIn !== null) spreads.push(spreadsIn);
            continue;
          }
          break;
        case StmtKindTag.Block: {
          const statements = statementKind.value;
          for (const statement of statements.each(Stmt)) pending.push(statement);
          continue;
        }
        case StmtKindTag.If: {
          const yes = statementKind.yes;
          const no = statementKind.no;
          for (const item of [yes, no] as const) {
            if (item === null) continue;
            pending.push(item);
          }
          continue;
        }
        case StmtKindTag.For: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.ForIn: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.ForOf: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.While: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.DoWhile: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.With: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.Labeled: {
          const body = statementKind.body;
          pending.push(body);
          continue;
        }
        case StmtKindTag.Switch:
          for (const case2 of statementKind.cases.each(Case)) {
            for (const stmt of case2.body().each(Stmt)) pending.push(stmt);
          }
          continue;
        case StmtKindTag.Try: {
          const block = statementKind.block;
          const handler = statementKind.handler;
          const finalizer = statementKind.finalizer;
          for (const item of [block, handler, finalizer] as const) {
            if (item === null) continue;
            pending.push(item);
          }
          continue;
        }
        case StmtKindTag.Fn: {
          const func = statementKind.value;
          const bodyStatements = func.bodyStatements();
          const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
          for (const part of all) {
            for (const stmt of part.each(Stmt)) pending.push(stmt);
          }
          continue;
        }
        case StmtKindTag.Class: {
          const class_ = statementKind.value;
          for (const member of class_.members().each(Member)) {
            const f = (it: Member): List<Stmt> | null => {
              const func = it.func();
              if (func === null) return null;
              return func.bodyStatements();
            };
            const list = f(member);
            if (list === null) continue;
            for (const stmt of list.each(Stmt)) pending.push(stmt);
          }
          continue;
        }
      }
    }
    return spreads.moved();
  }

  /** Returns the literals with a spread that `returned` can evaluate to. */
  spreadsIn(this: Pinned<SpreadFinder>, returned: Expr): Found | null {
    const tasks = pinned(new Vec<Task>(128));
    tasks.push({ kind: TaskKind.End });
    tasks.push({ kind: TaskKind.Expr, value: returned });
    const groups = pinned(new Records<Group>(96));
    groups.push(Group.default());
    for (;;) {
      const task = tasks.length > 0 ? tasks.pop() : null;
      const last = groups.length - 1;
      if (!(task !== null && groups.length > 0)) break;
      const group = groups.room[last];
      switch (task.kind) {
        case TaskKind.Expr: {
          const e = getInnerExpression(task.value);
          const kind = e.kind();
          switch (kind.kind) {
            case ExprKindTag.Object: {
              const properties = kind.value;
              if (properties.some(Prop, property => property.kind() === PropKind.Spread)) {
                group.found.push({ kind: FoundKind.One, value: e });
                break;
              }
              break;
            }
            case ExprKindTag.Array: {
              const elements = kind.value;
              if (elements.some(Expr, element => element.tag() === ExprTag.Spread)) {
                group.found.push({ kind: FoundKind.One, value: e });
                break;
              }
              break;
            }
            case ExprKindTag.Cond: {
              const { yes, no } = kind;
              tasks.push({ kind: TaskKind.Expr, value: yes });
              tasks.push({ kind: TaskKind.Expr, value: no });
              break;
            }
            case ExprKindTag.Binary:
              if (kind.op === BinOp.Comma) {
                const right = kind.right;
                tasks.push({ kind: TaskKind.Expr, value: right });
                break;
              }
              if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
                const { left, right } = kind;
                tasks.push({ kind: TaskKind.Expr, value: left });
                tasks.push({ kind: TaskKind.Expr, value: right });
                break;
              }
              break;
            case ExprKindTag.Ident: {
              const declarator = this.declaratorInCallback(e);
              if (declarator === null) continue;
              const visit = this.declarations.get(declarator);
              if (!(visit !== null && visit.kind === VisitKind.Started)) {
                if (visit !== null && visit.kind === VisitKind.Done) {
                  const found = visit.value;
                  if (found !== null) group.found.push(found);
                } else {
                  this.declarations.insert(declarator, { kind: VisitKind.Started });
                  groups.push(new Group(declarator, new Vec<Found>(64)));
                  tasks.push({ kind: TaskKind.End });
                  tasks.push({ kind: TaskKind.Pat, value: declarator.pat() });
                  const init = declarator.init();
                  if (init !== null) tasks.push({ kind: TaskKind.Expr, value: init });
                }
              }
              break;
            }
          }
          break;
        }
        case TaskKind.Pat: {
          const pat = task.value;
          // Only the defaults and the computed keys are expressions.
          const kind = pat.kind();
          if (kind.kind === PatKindTag.Object) {
            const properties = kind.value;
            for (const property of properties.each(PatProp)) {
              const key = property.key();
              const keyKind = key !== null ? key.kind : null;
              if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
                const key = keyKind.value;
                tasks.push({ kind: TaskKind.Expr, value: key });
              }
              tasks.push({ kind: TaskKind.Pat, value: property.value() });
              const expr = property.default();
              if (expr !== null) tasks.push({ kind: TaskKind.Expr, value: expr });
            }
          } else if (kind.kind === PatKindTag.Array) {
            const elements = kind.value;
            for (const element of elements.each(PatElem)) {
              const pat = element.pat();
              if (pat !== null) tasks.push({ kind: TaskKind.Pat, value: pat });
              const expr = element.default();
              if (expr !== null) tasks.push({ kind: TaskKind.Expr, value: expr });
            }
          }
          break;
        }
        case TaskKind.End: {
          const declarator = group.declarator;
          const found = pinned(group.found.moved());
          group.found.become(new Vec<Found>(64));
          let found2: Found | null;
          if (found.length > 1) {
            this.lists.push(found);
            found2 = { kind: FoundKind.Many, value: this.lists.length - 1 };
          } else {
            found2 = found.length > 0 ? found.room[0] : null;
          }
          if (declarator !== null) this.declarations.insert(declarator, { kind: VisitKind.Done, value: found2 });
          groups.length > 0 ? pinned(groups.pop()) : null;
          const last = groups.length - 1;
          if (groups.length > 0) {
            const outer = groups.room[last];
            if (found2 !== null) outer.found.push(found2);
          } else {
            return found2;
          }
          break;
        }
      }
    }
    return null;
  }

  /** Returns the `a = b` that declares the variable `ident`, if it's inside the callback. */
  declaratorInCallback(this: Pinned<SpreadFinder>, ident: Expr): VarDecl | null {
    const identSymbol = ident.symbol();
    if (identSymbol === null) return null;
    const scope = this.callback.scope();
    if (scope === null) return null;
    if (!scope.contains(identSymbol.scope())) return null;
    const file = identSymbol.file;
    const variable = identSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const identSymbolFile = identSymbol.file;
    const identSymbolVariable = identSymbol.variable();
    const decls: Lasting<Decl[]> = identSymbolVariable !== null ? variables(identSymbolFile).declarationsOf(identSymbolVariable) : [];
    let declaration: Declaration | null = null;
    for (const decl of decls) {
      declaration = newDeclaration(identSymbolFile, decl);
      break;
    }
    if (!(declaration !== null && !declarationIsCatchParameter(declaration))) return null;
    const declarationNode = lintSemanticDeclarationNode(declaration);
    if (declaration.kind === DeclarationTag.Var && declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
      return declarationNode.value;
    }
    return null;
  }
}
