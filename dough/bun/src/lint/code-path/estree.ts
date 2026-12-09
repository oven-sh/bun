"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Vec, isSameList, madeTimes, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, rawEquals, subarray } from "dough";
import { NodeKind } from "../ast/walk.ts";
import { Builder } from "./analyzer.ts";
import { type Event, EventKind } from "./index.ts";
import { ChoiceKind, Cx, LoopKind, type State, Store } from "./state.ts";
import { Field } from "../estree/field.ts";
import { NODE_TYPE_ALL, NodeType } from "../estree/schema.ts";
import { ValueKind } from "../estree/value.ts";
import type { VNode } from "../estree/vnode.ts";
import { pushList } from "../js-plugin/wire.ts";
import type { File } from "../runner.ts";
import type { SemaAtom } from "../../sema/atom.ts";

/** The ESTree of a file. Nodes are numbered in traversal order and `Program` is 0. */
export class Tree implements Value {
  constructor(
    readonly nodes: Lasting<VNode[]>,
    /** `NodeType` of each node. */
    readonly types: Bytes,
    readonly parents: Lasting<u32[]>,
    /** Nodes that ESLint visits twice in a row, in ascending order. */
    readonly twice: Lasting<u32[]>,
  ) {}
}

/** `codePath.origin`. `main.js` has the strings in this order. */
const enum Origin {
  Program,
  Function,
  ClassFieldInitializer,
  ClassStaticBlock,
}

const REACHABLE: u32 = 1;

/** Only used segments are part of the graph. */
const USED: u32 = 2;

class Walker implements Value {
  constructor(
    readonly file: File,
    readonly store: Pinned<Store>,
    readonly tree: Tree,
    readonly builder: Inline<Pinned<Builder>>,
    readonly events: Inline<Pinned<Vec<u32>>>,
    /** Origin and upper code path + 1 of each code path. */
    readonly started: Inline<Pinned<Vec<[Origin, u32]>>>,
    public step: u32,
  ) {}

  node(this: Pinned<Walker>, id: u32): VNode {
    return this.tree.nodes[id];
  }

  nodeType(this: Pinned<Walker>, id: u32): NodeType {
    return NODE_TYPE_ALL[this.tree.types[id]];
  }

  /** `null` for the `Program`. */
  parent(this: Pinned<Walker>, id: u32): u32 | null {
    return id !== 0 ? this.tree.parents[id] : null;
  }

  /** Runs `then` with the builder. Events it emits fire at the current step with the node `id`. */
  with(this: Pinned<Walker>, id: u32, then: (a: Pinned<Builder>, b: Pinned<Cx>) => void): void {
    "use inline";
    const { events, step } = this;
    const emit = (event: Event): void => {
      pushEvent(events, step, id, event);
    };
    const cx = pinned(Cx.new(this.file, this.store, { kind: NodeKind.File, value: this.file }, emit));
    then(this.builder, cx);
  }

  /** Runs `then` with the state of the current code path. */
  withState(this: Pinned<Walker>, id: u32, then: (a: Pinned<State>, b: Pinned<Cx>) => void): void {
    this.with(id, (builder, cx) => {
      const last = builder.states.length - 1;
      if (builder.states.length > 0) {
        const state = builder.states.room[last];
        then(state, cx);
        return;
      }
    });
  }

  /** True if every segment change so far has been emitted to the rules. */
  isSettled(this: Pinned<Walker>): boolean {
    if (this.builder.states.length === 0) return true;
    const state = this.builder.states.room[this.builder.states.length - 1];
    return isSameList<u32>(state.currentSegments.all(), state.headSegments(), (x, y) => x === y);
  }

  forwardCurrentToHead(this: Pinned<Walker>, id: u32): void {
    "use inline";
    if (!this.isSettled()) {
      this.with(id, (builder, cx) => {
        builder.forwardCurrentToHead(cx);
      });
    }
  }

  startCodePath(this: Pinned<Walker>, id: u32, origin: Origin): void {
    const upper = this.builder.states.length > 0 ? (this.builder.states.room[this.builder.states.length - 1].path + 1) >>> 0 : 0;
    this.started.push([origin, upper]);
    this.with(id, (builder, cx) => {
      builder.startCodePath(cx);
    });
  }

  endCodePath(this: Pinned<Walker>, id: u32): void {
    this.with(id, (builder, cx) => {
      builder.endCodePath(cx);
    });
  }

  /** `isPropertyDefinitionValue` */
  isPropertyDefinitionValue(this: Pinned<Walker>, id: u32): boolean {
    const parent = this.parent(id);
    return (
      parent !== null && this.nodeType(parent) === NodeType.PropertyDefinition && isField(this.node(parent), Field.Value, this.node(id))
    );
  }

  /** `getLabel` */
  enclosingLabel(this: Pinned<Walker>, id: u32): SemaAtom | null {
    const parent = this.parent(id);
    if (parent === null) return null;
    if (this.nodeType(parent) === NodeType.LabeledStatement) return labelOf(this.node(parent));
    return null;
  }

  /** `isForkingByTrueOrFalse` */
  isForkingByTrueOrFalse(this: Pinned<Walker>, id: u32): boolean {
    const parent = this.parent(id);
    if (parent === null) return false;
    switch (this.nodeType(parent)) {
      case NodeType.ConditionalExpression:
      case NodeType.IfStatement:
      case NodeType.WhileStatement:
      case NodeType.DoWhileStatement:
      case NodeType.ForStatement:
        return isField(this.node(parent), Field.Test, this.node(id));
      case NodeType.LogicalExpression:
      case NodeType.AssignmentExpression:
        return choiceKind(this.node(parent)) !== null;
      default:
        return false;
    }
  }

  /** `isIdentifierReference` */
  isIdentifierReference(this: Pinned<Walker>, id: u32): boolean {
    const parent = this.parent(id);
    if (parent === null) return true;
    const node = this.node(id);
    const parentNode = this.node(parent);
    switch (this.nodeType(parent)) {
      case NodeType.LabeledStatement:
      case NodeType.BreakStatement:
      case NodeType.ContinueStatement:
      case NodeType.ArrayPattern:
      case NodeType.RestElement:
      case NodeType.ImportSpecifier:
      case NodeType.ImportDefaultSpecifier:
      case NodeType.ImportNamespaceSpecifier:
      case NodeType.CatchClause:
        return false;
      case NodeType.FunctionDeclaration:
      case NodeType.FunctionExpression:
      case NodeType.ArrowFunctionExpression:
      case NodeType.ClassDeclaration:
      case NodeType.ClassExpression:
      case NodeType.VariableDeclarator:
        return !isField(parentNode, Field.Id, node);
      case NodeType.Property:
      case NodeType.PropertyDefinition:
      case NodeType.MethodDefinition:
        return (
          !isField(parentNode, Field.Key, node) || estreeIsTrue(parentNode, Field.Computed) || estreeIsTrue(parentNode, Field.Shorthand)
        );
      default:
        return true;
    }
  }

  /** `preprocess` */
  preprocess(this: Pinned<Walker>, id: u32, parent: u32): void {
    const node = this.node(id);
    const parentType = this.nodeType(parent);
    const parent2 = this.node(parent);
    this.withState(id, (state, cx) => {
      const store = cx.store;
      switch (parentType) {
        case NodeType.CallExpression:
          if (estreeIsTrue(parent2, Field.Optional) && isFirst(parent2, Field.Arguments, node)) {
            state.makeOptionalRight(store);
            return;
          }
          return;
        case NodeType.MemberExpression:
          if (estreeIsTrue(parent2, Field.Optional) && isField(parent2, Field.Property, node)) {
            state.makeOptionalRight(store);
            return;
          }
          return;
        case NodeType.LogicalExpression:
        case NodeType.AssignmentExpression:
          if (isField(parent2, Field.Right, node) && choiceKind(parent2) !== null) {
            state.makeLogicalRight(store);
            return;
          }
          return;
        case NodeType.ConditionalExpression:
        case NodeType.IfStatement:
          if (isField(parent2, Field.Consequent, node)) {
            state.makeIfConsequent(store);
            return;
          }
          if (isField(parent2, Field.Alternate, node)) {
            state.makeIfAlternate(store);
            return;
          }
          return;
        case NodeType.SwitchCase:
          if (isFirst(parent2, Field.Consequent, node)) {
            state.makeSwitchCaseBody(store, false, !hasNode(parent2, Field.Test));
            return;
          }
          return;
        case NodeType.TryStatement:
          if (isField(parent2, Field.Handler, node)) {
            state.makeCatchBlock(store);
            return;
          }
          if (isField(parent2, Field.Finalizer, node)) {
            state.makeFinallyBlock(store);
            return;
          }
          return;
        case NodeType.WhileStatement:
          if (isField(parent2, Field.Test, node)) {
            state.makeWhileTest(store, booleanValueIfSimpleConstant(node));
            return;
          }
          state.makeWhileBody(store);
          return;
        case NodeType.DoWhileStatement:
          if (isField(parent2, Field.Body, node)) {
            state.makeDoWhileBody(store);
            return;
          }
          state.makeDoWhileTest(store, booleanValueIfSimpleConstant(node));
          return;
        case NodeType.ForStatement:
          if (isField(parent2, Field.Test, node)) {
            state.makeForTest(store, booleanValueIfSimpleConstant(node));
            return;
          }
          if (isField(parent2, Field.Update, node)) {
            state.makeForUpdate(store);
            return;
          }
          if (isField(parent2, Field.Body, node)) {
            state.makeForBody(cx);
            return;
          }
          return;
        case NodeType.ForInStatement:
        case NodeType.ForOfStatement:
          if (isField(parent2, Field.Left, node)) {
            state.makeForInOfLeft(store);
            return;
          }
          if (isField(parent2, Field.Right, node)) {
            state.makeForInOfRight(store);
            return;
          }
          state.makeForInOfBody(cx);
          return;
        case NodeType.AssignmentPattern:
          if (isField(parent2, Field.Right, node)) {
            state.pushForkContext();
            state.forkBypassPath(store);
            state.forkPath(store);
            return;
          }
          return;
        default:
          return;
      }
    });
  }

  /** `processCodePathToEnter` */
  processCodePathToEnter(this: Pinned<Walker>, id: u32): void {
    const node = this.node(id);
    const nodeType = this.nodeType(id);
    if (this.isPropertyDefinitionValue(id)) this.startCodePath(id, Origin.ClassFieldInitializer);
    matched: {
      switch (nodeType) {
        case NodeType.Program:
          this.startCodePath(id, Origin.Program);
          break matched;
      }
      if (isFunction(nodeType)) {
        this.startCodePath(id, Origin.Function);
        break matched;
      }
      switch (nodeType) {
        case NodeType.StaticBlock:
          this.startCodePath(id, Origin.ClassStaticBlock);
          break matched;
        case NodeType.LogicalExpression:
        case NodeType.AssignmentExpression: {
          const kind = choiceKind(node);
          if (kind !== null) {
            const isForking = this.isForkingByTrueOrFalse(id);
            this.withState(id, (state, given) => {
              state.pushChoiceContext(kind, isForking);
            });
          }
          break matched;
        }
        case NodeType.SwitchStatement: {
          const field = node.field(Field.Cases);
          let hasCase: boolean;
          if (field.kind === ValueKind.Nodes) {
            const cases = pinned(field.value.copy());
            const iterator = pinned(cases.copy());
            let found: boolean = false;
            for (let next = iterator.next(); next !== undefined; next = iterator.next()) {
              if (next === null) continue;
              if (hasNode(next, Field.Test)) {
                found = true;
                break;
              }
            }
            hasCase = found;
          } else {
            hasCase = false;
          }
          const hasCase2 = hasCase;
          const label = this.enclosingLabel(id);
          this.withState(id, (state, given) => {
            state.pushSwitchContext(hasCase2, label);
          });
          break matched;
        }
        case NodeType.SwitchCase: {
          const parent = this.parent(id);
          const isFirstCase = parent !== null && isFirst(this.node(parent), Field.Cases, node);
          if (!isFirstCase) {
            this.withState(id, (state, cx) => {
              state.forkPath(cx.store);
            });
          }
          break matched;
        }
      }
      if (loopKind(nodeType) !== null) {
        const label = this.enclosingLabel(id);
        this.withState(id, (state, given) => {
          const kind = loopKind(nodeType);
          if (kind !== null) {
            state.pushLoopContext(kind, label);
            return;
          }
        });
        break matched;
      }
      this.withState(id, (state, given) => {
        switch (nodeType) {
          case NodeType.ChainExpression:
            state.pushChainContext();
            return;
          case NodeType.CallExpression:
          case NodeType.MemberExpression:
            if (estreeIsTrue(node, Field.Optional)) {
              state.makeOptionalNode();
              return;
            }
            return;
          case NodeType.ConditionalExpression:
          case NodeType.IfStatement:
            state.pushChoiceContext(ChoiceKind.Test, false);
            return;
          case NodeType.TryStatement:
            state.pushTryContext(hasNode(node, Field.Finalizer));
            return;
          case NodeType.LabeledStatement:
            if (labelsAPlainStatement(node)) {
              state.pushBreakContext(false, labelOf(node));
              return;
            }
            return;
          default:
            return;
        }
      });
    }
    this.forwardCurrentToHead(id);
  }

  /** `processCodePathToExit` */
  processCodePathToExit(this: Pinned<Walker>, id: u32): void {
    const node = this.node(id);
    const nodeType = this.nodeType(id);
    if (nodeType === NodeType.Identifier) {
      // Most nodes are identifiers outside of `try`, with no pending segment changes.
      const isInTry = this.builder.states.length > 0 && this.builder.states.room[this.builder.states.length - 1].isInTry();
      if (!isInTry && this.isSettled()) return;
      if (this.isIdentifierReference(id)) {
        this.withState(id, (state, cx) => {
          state.makeFirstThrowablePathInTryOrCatchBlock(cx.store);
        });
        return;
      }
    }
    if (
      nodeType === NodeType.BreakStatement ||
      nodeType === NodeType.ContinueStatement ||
      nodeType === NodeType.ReturnStatement ||
      nodeType === NodeType.ThrowStatement
    )
      this.forwardCurrentToHead(id);
    let dontForward: boolean = false;
    this.withState(id, (state, cx) => {
      const store = cx.store;
      switch (nodeType) {
        case NodeType.ChainExpression:
          state.popChainContext(store);
          return;
        case NodeType.IfStatement:
        case NodeType.ConditionalExpression:
          state.popChoiceContext(store);
          return;
        case NodeType.LogicalExpression:
        case NodeType.AssignmentExpression:
          if (choiceKind(node) !== null) {
            state.popChoiceContext(store);
            return;
          }
          return;
        case NodeType.SwitchStatement:
          state.popSwitchContext(cx);
          return;
        case NodeType.SwitchCase:
          if (estreeIsEmpty(node, Field.Consequent)) state.makeSwitchCaseBody(store, true, !hasNode(node, Field.Test));
          dontForward = state.isReachable(store);
          return;
        case NodeType.TryStatement:
          state.popTryContext(store);
          return;
        case NodeType.BreakStatement:
          state.makeBreak(store, labelOf(node));
          dontForward = true;
          return;
        case NodeType.ContinueStatement:
          state.makeContinue(cx, labelOf(node));
          dontForward = true;
          return;
        case NodeType.ReturnStatement:
          state.makeReturn(store);
          dontForward = true;
          return;
        case NodeType.ThrowStatement:
          state.makeThrow(store);
          dontForward = true;
          return;
        case NodeType.CallExpression:
        case NodeType.ImportExpression:
        case NodeType.MemberExpression:
        case NodeType.NewExpression:
          state.makeFirstThrowablePathInTryOrCatchBlock(store);
          return;
        case NodeType.YieldExpression:
          state.makeYield(store);
          return;
        case NodeType.AssignmentPattern:
          state.popForkContext(store);
          return;
        case NodeType.LabeledStatement:
          if (labelsAPlainStatement(node)) {
            state.popBreakContextOfLabel(store);
            return;
          }
          return;
      }
      if (loopKind(nodeType) !== null) {
        state.popLoopContext(cx);
        return;
      }
      return;
    });
    if (!dontForward) this.forwardCurrentToHead(id);
  }

  /** `postprocess` */
  postprocess(this: Pinned<Walker>, id: u32): void {
    const node = this.node(id);
    const nodeType = this.nodeType(id);
    if (nodeType === NodeType.Program || nodeType === NodeType.StaticBlock) {
      this.endCodePath(id);
    } else if (isFunction(nodeType)) {
      this.endCodePath(id);
    } else if (nodeType === NodeType.CallExpression) {
      if (estreeIsTrue(node, Field.Optional) && estreeIsEmpty(node, Field.Arguments)) {
        this.withState(id, (state, cx) => {
          state.makeOptionalRight(cx.store);
        });
      }
    }
    if (this.isPropertyDefinitionValue(id)) this.endCodePath(id);
  }

  /** `enterNode` */
  enter(this: Pinned<Walker>, id: u32): void {
    "use inline";
    const parent = this.parent(id);
    if (parent !== null) this.preprocess(id, parent);
    this.processCodePathToEnter(id);
    this.step = (this.step + 1) >>> 0;
  }

  /** `leaveNode` */
  leave(this: Pinned<Walker>, id: u32): void {
    "use inline";
    this.processCodePathToExit(id);
    this.step = (this.step + 1) >>> 0;
    this.postprocess(id);
  }

  walk(this: Pinned<Walker>): void {
    const open = pinned(new Vec<u32>());
    let twice = this.tree.twice;
    const end = this.tree.nodes.length;
    for (let id = 0; id < end; id++) {
      while (open.length > 0) {
        const last = open.room[open.length - 1];
        if (this.parent(id) === last) break;
        if (open.length > 0) open.pop();
        this.leave(last);
      }
      this.enter(id);
      const left = twice;
      if (left.length > 0 && left[0] === id) {
        twice = subarray(left, 1);
        if (left[0] !== null) {
          this.leave(id);
          this.enter(id);
        }
      }
      open.push(id);
    }
    while (open.length > 0) {
      const last = open.pop();
      this.leave(last);
    }
  }
}

/** `getBooleanValueIfSimpleConstant` */
function booleanValueIfSimpleConstant(node: VNode): boolean | null {
  if (node.nodeType() !== NodeType.Literal) return null;
  const field = node.field(Field.Value);
  switch (field.kind) {
    case ValueKind.Bool:
      return field.value;
    case ValueKind.Number: {
      const value = field.value;
      return value !== 0 && rawEquals(value, value);
    }
    case ValueKind.Str:
      return field.value.length !== 0;
    case ValueKind.BigInt: {
      const digits = field.value;
      return digits.some(x => x !== ch("0"));
    }
    case ValueKind.Regex:
      return true;
    default:
      return false;
  }
}

/** The choice context for `&&`, `||`, `??` and their assignment forms. */
function choiceKind(node: VNode): ChoiceKind | null {
  const field = node.field(Field.Operator);
  switch (field.kind) {
    case ValueKind.Str:
      if (isText(field.value, "&&") || isText(field.value, "&&=")) return ChoiceKind.And;
      if (isText(field.value, "||") || isText(field.value, "||=")) return ChoiceKind.Or;
      if (isText(field.value, "??") || isText(field.value, "??=")) return ChoiceKind.Nullish;
      break;
  }
  return null;
}

function estreeIsTrue(node: VNode, field: Field): boolean {
  "use inline";
  const nodeField = node.field(field);
  if (nodeField.kind === ValueKind.Bool && nodeField.value) return true;
  return false;
}

function hasNode(node: VNode, field: Field): boolean {
  "use inline";
  if (node.field(field).kind === ValueKind.Node) return true;
  return false;
}

function isField(parent: VNode, field: Field, node: VNode): boolean {
  "use inline";
  const parentField = parent.field(field);
  if (parentField.kind === ValueKind.Node && parentField.value.equals(node)) return true;
  return false;
}

function isFirst(parent: VNode, field: Field, node: VNode): boolean {
  const parentField = parent.field(field);
  if (parentField.kind === ValueKind.Nodes) {
    const x = parentField.value.copy().get(0);
    if (x !== undefined && x !== null && x.equals(node)) return true;
  }
  return false;
}

function estreeIsEmpty(node: VNode, field: Field): boolean {
  const nodeField = node.field(field);
  if (nodeField.kind === ValueKind.Nodes && nodeField.value.copy().get(0) === undefined) return true;
  return false;
}

function labelOf(node: VNode): SemaAtom | null {
  const stmt = node.stmt();
  if (stmt === null) return null;
  const label = stmt.label();
  if (label === null) return null;
  return label.name.atom;
}

/** `breakableTypePattern` */
function isBreakable(nodeType: NodeType): boolean {
  "use inline";
  return loopKind(nodeType) !== null || nodeType === NodeType.SwitchStatement;
}

function loopKind(nodeType: NodeType): LoopKind | null {
  switch (nodeType) {
    case NodeType.WhileStatement:
      return LoopKind.While;
    case NodeType.DoWhileStatement:
      return LoopKind.DoWhile;
    case NodeType.ForStatement:
      return LoopKind.For;
    case NodeType.ForInStatement:
      return LoopKind.ForIn;
    case NodeType.ForOfStatement:
      return LoopKind.ForOf;
    default:
      return null;
  }
}

function labelsAPlainStatement(node: VNode): boolean {
  "use inline";
  const field = node.field(Field.Body);
  if (field.kind === ValueKind.Node) {
    const body = field.value;
    if (!isBreakable(body.nodeType())) return true;
  }
  return false;
}

function isFunction(nodeType: NodeType): boolean {
  "use inline";
  if (
    nodeType === NodeType.FunctionDeclaration ||
    nodeType === NodeType.FunctionExpression ||
    nodeType === NodeType.ArrowFunctionExpression
  )
    return true;
  return false;
}

/** Appends an event that fires at `step` with the node `id`. */
function pushEvent(events: Pinned<Vec<u32>>, step: u32, id: u32, event: Event): void {
  let kind: u32;
  let first: u32;
  let second: u32;
  switch (event.kind) {
    case EventKind.CodePathStart: {
      const path = event.first;
      kind = 0;
      first = path.id;
      second = 0;
      break;
    }
    case EventKind.CodePathEnd: {
      const path = event.first;
      kind = 1;
      first = path.id;
      second = 0;
      break;
    }
    case EventKind.SegmentStart: {
      const segment = event.first;
      kind = 2;
      first = segment.id;
      second = 0;
      break;
    }
    case EventKind.SegmentEnd: {
      const segment = event.first;
      kind = 3;
      first = segment.id;
      second = 0;
      break;
    }
    case EventKind.UnreachableSegmentStart: {
      const segment = event.first;
      kind = 4;
      first = segment.id;
      second = 0;
      break;
    }
    case EventKind.UnreachableSegmentEnd: {
      const segment = event.first;
      kind = 5;
      first = segment.id;
      second = 0;
      break;
    }
    case EventKind.SegmentLoop: {
      const { first: from, second: to } = event;
      kind = 6;
      first = from.id;
      second = to.id;
      break;
    }
  }
  events.pushAll(step, ((id << 3) | kind) >>> 0, first, second);
}

/** Analyzes the whole file and returns the message described at the top of this file. */
export function analyze(file: File, tree: Tree): Vec<u32> {
  const store = pinned(Store.default());
  const walker = pinned(
    new Walker(
      file,
      store,
      tree,
      Builder.new(file, store),
      /* events */ new Vec<u32>(),
      /* started */ new Vec<[Origin, u32]>(),
      /* step */ 0,
    ),
  );
  walker.walk();
  const events = pinned(walker.events.moved());
  const started = pinned(walker.started.moved());
  const { paths, segments } = store;
  const each = pinned(new Vec<u32>());
  const children = pinned(vecOf<Pinned<Vec<u32>>>(madeTimes(paths.length, () => each.clone())));
  const all = started.all();
  const count = all.length;
  for (let i = 0; i < count; i++) {
    const upper = all[i][1];
    if (upper >= 1) {
      const upper2 = upper - 1;
      children.room[upper2].push(i);
    }
  }
  const lists = pinned(vecOf<u32>([0]));
  const records = pinned(roomy<u32>(paths.length * 7 + segments.length * 8));
  const codePathDatas = paths.all();
  const origins = started.all();
  const count2 = Math.min(codePathDatas.length, origins.length);
  const childrenAll = children.all();
  const count3 = Math.min(count2, childrenAll.length);
  for (let i = 0; i < count3; i++) {
    const originsOrigin = origins[i];
    const path = codePathDatas[i];
    const [origin, upper] = originsOrigin;
    const children = childrenAll[i];
    records.pushAll(origin, upper, path.initialSegment);
    const all: Lasting<Pinned<Vec<u32>>[]> = [path.finalSegments, path.returnedSegments, path.thrownSegments, children];
    for (const list of all) records.push(pushList(lists, list.all()));
  }
  for (const segment of segments.all()) {
    const flags = (segment.isReachable ? REACHABLE : 0) | (segment.isUsed ? USED : 0);
    records.pushAll(segment.path, segment.number, flags);
    if (!segment.isUsed) {
      records.pushAll(0, 0, 0, 0, 0);
      continue;
    }
    const all: Lasting<Lasting<u32[]>[]> = [
      segment.next.all(),
      segment.prev.all(),
      segment.allNext.all(),
      segment.allPrev.all(),
      segment.loopedPrev.all(),
    ];
    for (const list of all) records.push(pushList(lists, list));
  }
  const message = pinned(roomy<u32>(4 + events.length + records.length + lists.length));
  message.pushAll(Math.trunc(events.length / 4), paths.length, segments.length, lists.length);
  message.add(events.all());
  message.add(records.all());
  message.add(lists.all());
  return message.moved();
}
