"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Records, searchRecords } from "../../../rust/records.ts";
import { Vec, chunkByList, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { optionU8sCmp, u32Cmp } from "../../common/answers.ts";
import {
  Ast,
  type Data,
  DataKind,
  type EscapeSet,
  Flags,
  type ModifierFlags,
  NODE_ID_NONE,
  NodeData,
  type NodeId,
  RUN_NONE,
  type Reference,
  ReferenceKind,
  Run,
  getAlternativesOfData,
  getElementsOfData,
  withAddOfData,
  withAlternativesOfData,
  withElementsOfData,
  withExpressionOfData,
  withModifiersOfData,
  withReferencesOfData,
  withRemoveOfData,
  withResolvedOfData,
} from "./ast.ts";
import { Handler, type Mode, type Options, validateFlags, validateLiteral, validatePattern } from "./validator.ts";

class KeepAsHandler extends Handler {
  constructor(readonly it: Gc<Ref<Flags>>) {
    super();
  }

  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {
    keepOnRegexpFlags(this.it, a, b, c);
  }

  onPatternEnter(a: u32): void {}

  onPatternLeave(a: u32, b: u32): void {}

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {}

  onAlternativeLeave(a: u32, b: u32, c: u32): void {}

  onGroupEnter(a: u32): void {}

  onGroupLeave(a: u32, b: u32): void {}

  onModifiersEnter(a: u32): void {}

  onModifiersLeave(a: u32, b: u32): void {}

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {}

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {}

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {}

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {}

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {}

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {}

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {}

  onAnyCharacterSet(a: u32, b: u32): void {}

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {}

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {}

  onCharacter(a: u32, b: u32, c: u32): void {}

  onBackreference(a: u32, b: u32, c: Reference): void {}

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {}

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {}

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {}

  onClassIntersection(a: u32, b: u32): void {}

  onClassSubtraction(a: u32, b: u32): void {}

  onClassStringDisjunctionEnter(a: u32): void {}

  onClassStringDisjunctionLeave(a: u32, b: u32): void {}

  onStringAlternativeEnter(a: u32, b: u32): void {}

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {}
}

class RegexParserBuilderAsHandler extends Handler {
  constructor(readonly it: Pinned<Builder>) {
    super();
  }

  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {
    this.it.onRegexpFlags(a, b, c);
  }

  onPatternEnter(a: u32): void {
    this.it.onPatternEnter(a);
  }

  onPatternLeave(a: u32, b: u32): void {
    this.it.onPatternLeave(a, b);
  }

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {
    this.it.onAlternativeEnter(a, b);
  }

  onAlternativeLeave(a: u32, b: u32, c: u32): void {
    this.it.onAlternativeLeave(a, b, c);
  }

  onGroupEnter(a: u32): void {
    this.it.onGroupEnter(a);
  }

  onGroupLeave(a: u32, b: u32): void {
    this.it.onGroupLeave(a, b);
  }

  onModifiersEnter(a: u32): void {
    this.it.onModifiersEnter(a);
  }

  onModifiersLeave(a: u32, b: u32): void {
    this.it.onModifiersLeave(a, b);
  }

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {
    this.it.onAddModifiers(a, b, c);
  }

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {
    this.it.onRemoveModifiers(a, b, c);
  }

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {
    this.it.onCapturingGroupEnter(a, b);
  }

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {
    this.it.onCapturingGroupLeave(a, b, c);
  }

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {
    this.it.onQuantifier(a, b, c, d, e);
  }

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {
    this.it.onLookaroundAssertionEnter(a, b, c);
  }

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {
    this.it.onLookaroundAssertionLeave(a, b, c, d);
  }

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {
    this.it.onEdgeAssertion(a, b, c);
  }

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {
    this.it.onWordBoundaryAssertion(a, b, c);
  }

  onAnyCharacterSet(a: u32, b: u32): void {
    this.it.onAnyCharacterSet(a, b);
  }

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {
    this.it.onEscapeCharacterSet(a, b, c, d);
  }

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {
    this.it.onUnicodePropertyCharacterSet(a, b, c, d, e, f);
  }

  onCharacter(a: u32, b: u32, c: u32): void {
    this.it.onCharacter(a, b, c);
  }

  onBackreference(a: u32, b: u32, c: Reference): void {
    this.it.onBackreference(a, b, c);
  }

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {
    this.it.onCharacterClassEnter(a, b, c);
  }

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {
    this.it.onCharacterClassLeave(a, b, c);
  }

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {
    this.it.onCharacterClassRange(a, b, c, d);
  }

  onClassIntersection(a: u32, b: u32): void {
    this.it.onClassIntersection(a, b);
  }

  onClassSubtraction(a: u32, b: u32): void {
    this.it.onClassSubtraction(a, b);
  }

  onClassStringDisjunctionEnter(a: u32): void {
    this.it.onClassStringDisjunctionEnter(a);
  }

  onClassStringDisjunctionLeave(a: u32, b: u32): void {
    this.it.onClassStringDisjunctionLeave(a, b);
  }

  onStringAlternativeEnter(a: u32, b: u32): void {
    this.it.onStringAlternativeEnter(a, b);
  }

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {
    this.it.onStringAlternativeLeave(a, b, c);
  }
}

/** `new RegExpParser(options).parseLiteral(source)`, `parseRegExpLiteral(source, options)` */
export function parseLiteral(source: Bytes, options: Options): Ast {
  const builder = pinned(Builder.new(source));
  validateLiteral(source, options, new RegexParserBuilderAsHandler(builder));
  const { node: pattern, flags } = builder;
  const root = builder.push({ kind: DataKind.RegExpLiteral, pattern, flags }, NODE_ID_NONE, 0, source.length >>> 0);
  builder.setParent(pattern, root);
  builder.setParent(flags, root);
  return builder.finish(root);
}

/** `new RegExpParser(options).parsePattern(source, 0, source.length, mode)` */
export function parsePattern(source: Bytes, mode: Mode, options: Options): Ast {
  const builder = pinned(Builder.new(source));
  validatePattern(source, mode, options, new RegexParserBuilderAsHandler(builder));
  const root = builder.node;
  return builder.finish(root);
}

/** `new RegExpParser(options).parseFlags(source)` */
export function parseFlags(source: Bytes, options: Options): Flags {
  "use inline";
  const keep: Gc<Ref<Flags>> = new Ref<Flags>(Flags.default());
  validateFlags(source, options, new KeepAsHandler(keep));
  return keep.value;
}

function keepOnRegexpFlags(self: Ref<Flags>, start: u32, end: u32, flags: Flags): void {
  self.value = flags;
}

/**
 * regexpp's `RegExpParserState`.
 *
 * While a node is being parsed, the `start` of its list is the index in `pending` of its first
 * child. The list moves to `Ast.lists` when the node ends.
 */
class Builder implements Value {
  constructor(
    readonly ast: Inline<Pinned<Ast>>,
    /** The node being parsed. */
    public node: NodeId,
    public flags: NodeId,
    /** The children so far of the nodes being parsed, outermost first. */
    readonly pending: Inline<Pinned<Vec<NodeId>>>,
    readonly backreferences: Inline<Pinned<Vec<NodeId>>>,
    readonly capturingGroups: Inline<Pinned<Vec<NodeId>>>,
  ) {}

  static new(source: Bytes): Builder {
    "use inline";
    return new Builder(
      new Ast(
        source,
        /* nodes */ new Vec<NodeData>(),
        /* lists */ new Vec<u32>(),
        /* text */ new Buf(),
        /* root */ NODE_ID_NONE,
        /* utf16 */ null,
      ),
      NODE_ID_NONE,
      /* flags */ NODE_ID_NONE,
      /* pending */ new Vec<u32>(),
      /* backreferences */ new Vec<u32>(),
      /* capturingGroups */ new Vec<u32>(),
    );
  }

  finish(this: Pinned<Builder>, root: NodeId): Ast {
    "use inline";
    this.ast.root = root;
    return this.ast.moved();
  }

  push(this: Pinned<Builder>, data: Data, parent: NodeId, start: u32, end: u32): NodeId {
    const id = this.ast.nodes.length;
    this.ast.nodes.push(new NodeData(data, parent, start, end));
    return id;
  }

  data(this: Pinned<Builder>, id: NodeId): Data | null {
    "use inline";
    return id < this.ast.nodes.length ? this.ast.nodes.room[id].data : null;
  }

  setParent(this: Pinned<Builder>, child: NodeId, parent: NodeId): void {
    "use inline";
    if (child < this.ast.nodes.length) this.ast.nodes.room[child] = this.ast.nodes.room[child].withParent(parent);
  }

  text(this: Pinned<Builder>, text: Bytes): Run {
    "use inline";
    const start = this.ast.text.length >>> 0;
    this.ast.text.add(text);
    return new Run(start, text.length >>> 0);
  }

  /** An empty list for a node that's starting. */
  openList(this: Pinned<Builder>): Run {
    return new Run(this.pending.length, 0);
  }

  /** Adds a child without children to the current node. */
  leaf(this: Pinned<Builder>, data: Data, start: u32, end: u32): NodeId {
    "use inline";
    const id = this.push(data, this.node, start, end);
    this.pending.push(id);
    return id;
  }

  /** Adds a child to the current node and makes it the current node. `data` is passed the empty list. */
  open(this: Pinned<Builder>, start: u32, data: (a: Run) => Data): void {
    const id = this.push({ kind: DataKind.Any }, this.node, start, start);
    this.pending.push(id);
    const list = this.openList();
    if (id < this.ast.nodes.length) {
      const next = data(list);
      this.ast.nodes.room[id] = this.ast.nodes.room[id].withData(next);
    }
    this.node = id;
  }

  /** Ends the current node. */
  close(this: Pinned<Builder>, end: u32): void {
    const id = this.node;
    const lists = this.ast.lists.length;
    const pending = this.pending.length;
    if (id >= this.ast.nodes.length) return;
    this.ast.nodes.room[id] = this.ast.nodes.room[id].withEnd(end);
    this.node = this.ast.nodes.room[id].parent;
    const data = this.ast.nodes.room[id].data;
    if (!(
      data.kind === DataKind.Pattern ||
      data.kind === DataKind.Alternative ||
      data.kind === DataKind.Group ||
      data.kind === DataKind.CapturingGroup ||
      data.kind === DataKind.Lookaround ||
      data.kind === DataKind.CharacterClass ||
      data.kind === DataKind.ClassStringDisjunction ||
      data.kind === DataKind.StringAlternative
    ))
      return;
    const list: Aim<Run> =
      data.kind === DataKind.Pattern
        ? new ToPlace<Run>(
            () => getAlternativesOfData(this.ast.nodes.room[id].data),
            run => {
              this.ast.nodes.room[id] = this.ast.nodes.room[id].withData({ kind: DataKind.Pattern, alternatives: run });
            },
          )
        : data.kind === DataKind.Alternative
          ? new ToPlace<Run>(
              () => getElementsOfData(this.ast.nodes.room[id].data),
              run => {
                this.ast.nodes.room[id] = this.ast.nodes.room[id].withData({ kind: DataKind.Alternative, elements: run });
              },
            )
          : data.kind === DataKind.Group
            ? new ToPlace<Run>(
                () => getAlternativesOfData(this.ast.nodes.room[id].data),
                run => {
                  this.ast.nodes.room[id] = this.ast.nodes.room[id].withData(withAlternativesOfData(this.ast.nodes.room[id].data, run));
                },
              )
            : data.kind === DataKind.CapturingGroup
              ? new ToPlace<Run>(
                  () => getAlternativesOfData(this.ast.nodes.room[id].data),
                  run => {
                    this.ast.nodes.room[id] = this.ast.nodes.room[id].withData(withAlternativesOfData(this.ast.nodes.room[id].data, run));
                  },
                )
              : data.kind === DataKind.Lookaround
                ? new ToPlace<Run>(
                    () => getAlternativesOfData(this.ast.nodes.room[id].data),
                    run => {
                      this.ast.nodes.room[id] = this.ast.nodes.room[id].withData(withAlternativesOfData(this.ast.nodes.room[id].data, run));
                    },
                  )
                : data.kind === DataKind.CharacterClass
                  ? new ToPlace<Run>(
                      () => getElementsOfData(this.ast.nodes.room[id].data),
                      run => {
                        this.ast.nodes.room[id] = this.ast.nodes.room[id].withData(withElementsOfData(this.ast.nodes.room[id].data, run));
                      },
                    )
                  : data.kind === DataKind.ClassStringDisjunction
                    ? new ToPlace<Run>(
                        () => getAlternativesOfData(this.ast.nodes.room[id].data),
                        run => {
                          this.ast.nodes.room[id] = this.ast.nodes.room[id].withData({
                            kind: DataKind.ClassStringDisjunction,
                            alternatives: run,
                          });
                        },
                      )
                    : data.kind === DataKind.StringAlternative
                      ? new ToPlace<Run>(
                          () => getElementsOfData(this.ast.nodes.room[id].data),
                          run => {
                            this.ast.nodes.room[id] = this.ast.nodes.room[id].withData({ kind: DataKind.StringAlternative, elements: run });
                          },
                        )
                      : unreachable();
    const first = Math.min(aimed<Run>(list).start, pending);
    aim<Run>(list, new Run(lists, (pending - first) >>> 0));
    const all = this.pending.drainFrom(first);
    this.ast.lists.add(all);
  }

  /** Removes the current node's most recent child. */
  popChild(this: Pinned<Builder>): NodeId | null {
    const data = this.data(this.node);
    if (data === null) return null;
    if (!(data.kind === DataKind.Alternative || data.kind === DataKind.CharacterClass)) return null;
    const list = data.elements;
    if (this.pending.length <= list.start) return null;
    return this.pending.length > 0 ? this.pending.pop() : null;
  }

  classOperation(this: Pinned<Builder>, start: u32, end: u32, data: (a: NodeId, b: NodeId) => Data): void {
    const class_ = this.node;
    const data2 = this.data(class_);
    if (!(data2 !== null && data2.kind === DataKind.CharacterClass)) return;
    const expression = data2.expression;
    const right = this.popChild();
    if (right === null) return;
    const left = expression === NODE_ID_NONE ? this.popChild() : expression;
    if (left === null) return;
    const id = this.push(data(left, right), class_, start, end);
    this.setParent(left, id);
    this.setParent(right, id);
    const x = class_ < this.ast.nodes.length ? this.ast.nodes.room[class_] : null;
    if (x !== null && x.data.kind === DataKind.CharacterClass) {
      let expression: u32 = x.data.expression;
      expression = id;
      this.ast.nodes.room[class_] = this.ast.nodes.room[class_].withData(
        withExpressionOfData(this.ast.nodes.room[class_].data, expression),
      );
    }
  }

  /**
   * Gives each backreference its groups and each group its backreferences. Backreferences by the
   * same name share one list, and so do groups of the same name that no numbered backreference
   * refers to, so n groups and n backreferences of one name take 2n entries.
   */
  resolveBackreferences(this: Pinned<Builder>): void {
    const text = pinned(this.ast.text.taken());
    const withName = pinned(new Vec<[Run, u32]>());
    const names = pinned(new Records<Named>());
    const found = this.backreferences.all().some(item => {
      const data = this.data(item);
      return data !== null && data.kind === DataKind.Backreference && data.name.start !== RUN_NONE.start;
    });
    if (found) {
      for (const capturingGroup of this.capturingGroups.all()) {
        const f = (given: NodeId): [Run, NodeId] | null => {
          const nodes = this.ast.nodes.all();
          const data = given < nodes.length ? nodes[given].data : null;
          const run = data !== null && data.kind === DataKind.CapturingGroup && data.name.start !== RUN_NONE.start ? data.name : null;
          if (run === null) return null;
          return [run, given];
        };
        const run = f(capturingGroup);
        if (run === null) continue;
        withName.push(run);
      }
      sortSliceByKey(
        withName.all(),
        it => {
          const run = it[0];
          const to = run.start + run.len;
          return run.start <= to && to <= text.length ? cut(text.room, run.start, to) : null;
        },
        optionU8sCmp,
      );
      let first: usize = 0;
      const runs = chunkByList(withName.all(), (a, b) => {
        const run = a[0];
        const to = run.start + run.len;
        const run2 = b[0];
        const to2 = run2.start + run2.len;
        const bytes = run.start <= to && to <= text.length ? cut(text.room, run.start, to) : null;
        const bytes2 = run2.start <= to2 && to2 <= text.length ? cut(text.room, run2.start, to2) : null;
        return bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2);
      });
      for (const same of runs) {
        names.push(new Named(/* name */ same[0][0], first, same.length, /* groups */ null, /* references */ new Vec<u32>()));
        first += same.length;
      }
    }
    // (group, reference), in reference order.
    const byNumber = pinned(new Vec<[u32, u32]>());
    const end = this.backreferences.length;
    for (let i = 0; i < end; i++) {
      const reference = this.backreferences.room[i];
      const data = this.data(reference);
      if (!(data !== null && data.kind === DataKind.Backreference)) continue;
      const { number, name } = data;
      let groups: Run;
      if (name.start === RUN_NONE.start) {
        let nodeId: NodeId | null;
        if (number >= 1) {
          const at = number - 1;
          nodeId = at < this.capturingGroups.length ? this.capturingGroups.room[at] : null;
        } else {
          nodeId = null;
        }
        const group = nodeId;
        if (group !== null) byNumber.push([group, reference]);
        const all: Lasting<u32[]> = group !== null ? [group] : [];
        const start = this.ast.lists.length;
        this.ast.lists.add(all);
        groups = new Run(start, (this.ast.lists.length - start) >>> 0);
      } else {
        const to = name.start + name.len;
        const key = name.start <= to && to <= text.length ? cut(text.room, name.start, to) : null;
        const at = searchRecords(names.all(), x => {
          const run = x.name;
          const to = run.start + run.len;
          return orderOfOptions(run.start <= to && to <= text.length ? cut(text.room, run.start, to) : null, key, (x, y) =>
            orderOfBytes(x, y),
          );
        });
        if (!(at instanceof ThrownUsize)) {
          const named = names.room[at];
          named.references.push(reference);
          const groups2 = subarray(withName.room, named.first, named.first + named.len);
          if (named.groups === null) {
            const start = this.ast.lists.length;
            for (const item of groups2) this.ast.lists.push(item[1]);
            named.groups = new Run(start, (this.ast.lists.length - start) >>> 0);
          }
          groups = named.groups!;
        } else {
          groups = Run.default();
        }
      }
      const x = reference < this.ast.nodes.length ? this.ast.nodes.room[reference] : null;
      if (x !== null && x.data.kind === DataKind.Backreference) {
        let resolved = x.data.resolved;
        resolved = groups;
        this.ast.nodes.room[reference] = this.ast.nodes.room[reference].withData(
          withResolvedOfData(this.ast.nodes.room[reference].data, resolved),
        );
      }
    }
    for (const name of names.all()) {
      if (name.references.length === 0) continue;
      const all = name.references.all();
      const start = this.ast.lists.length;
      this.ast.lists.add(all);
      const list: Run = new Run(start, (this.ast.lists.length - start) >>> 0);
      const from = name.first;
      const to = from + name.len;
      for (let i = from; i < to; i++) {
        const group = withName.room[i][1];
        const x = group < this.ast.nodes.length ? this.ast.nodes.room[group] : null;
        if (x !== null && x.data.kind === DataKind.CapturingGroup) {
          let references = x.data.references;
          references = list;
          this.ast.nodes.room[group] = this.ast.nodes.room[group].withData(
            withReferencesOfData(this.ast.nodes.room[group].data, references),
          );
        }
      }
    }
    sortSliceByKey(
      byNumber.all(),
      given => {
        const group = given[0];
        return group;
      },
      u32Cmp,
    );
    for (const same of chunkByList(byNumber.all(), (a, b) => a[0] === b[0])) {
      const group = same[0][0];
      const nodes = this.ast.nodes.all();
      const data = group < nodes.length ? nodes[group].data : null;
      const run = data !== null && data.kind === DataKind.CapturingGroup && data.name.start !== RUN_NONE.start ? data.name : null;
      let x: usize | null;
      if (run !== null) {
        const to = run.start + run.len;
        const key = run.start <= to && to <= text.length ? cut(text.room, run.start, to) : null;
        const result = searchRecords(names.all(), x => {
          const run = x.name;
          const to = run.start + run.len;
          return orderOfOptions(run.start <= to && to <= text.length ? cut(text.room, run.start, to) : null, key, (x, y) =>
            orderOfBytes(x, y),
          );
        });
        x = !(result instanceof ThrownUsize) ? result : null;
      } else {
        x = null;
      }
      const byName: Lasting<NodeId[]> = x !== null ? names.room[x].references.all() : [];
      // Node ids are in source order.
      const all = pinned(new Vec<u32>());
      for (const item of same) all.push(item[1]);
      all.add(byName);
      sortSliceByKey(all.all(), it => it, u32Cmp);
      const all2 = all.all();
      const start = this.ast.lists.length;
      this.ast.lists.add(all2);
      const list: Run = new Run(start, (this.ast.lists.length - start) >>> 0);
      const x2 = group < this.ast.nodes.length ? this.ast.nodes.room[group] : null;
      if (x2 !== null && x2.data.kind === DataKind.CapturingGroup) {
        let references = x2.data.references;
        references = list;
        this.ast.nodes.room[group] = this.ast.nodes.room[group].withData(withReferencesOfData(this.ast.nodes.room[group].data, references));
      }
    }
    this.ast.text.become(text);
  }

  onRegexpFlags(this: Pinned<Builder>, start: u32, end: u32, flags: Flags): void {
    "use inline";
    this.flags = this.push({ kind: DataKind.Flags, value: flags }, NODE_ID_NONE, start, end);
  }

  onPatternEnter(this: Pinned<Builder>, start: u32): void {
    // A literal's flags come first and are kept.
    const keep = this.flags === NODE_ID_NONE ? 0 : this.flags + 1;
    this.ast.nodes.truncate(keep);
    this.ast.lists.length = 0;
    this.ast.text.length = 0;
    this.pending.length = 0;
    this.backreferences.length = 0;
    this.capturingGroups.length = 0;
    this.node = this.push({ kind: DataKind.Pattern, alternatives: Run.default() }, NODE_ID_NONE, start, start);
  }

  onPatternLeave(this: Pinned<Builder>, start: u32, end: u32): void {
    "use inline";
    const pattern = this.node;
    this.close(end);
    this.node = pattern;
    this.resolveBackreferences();
  }

  onAlternativeEnter(this: Pinned<Builder>, start: u32, index: u32): void {
    "use inline";
    this.open(start, elements => ({ kind: DataKind.Alternative, elements }));
  }

  onAlternativeLeave(this: Pinned<Builder>, start: u32, end: u32, index: u32): void {
    this.close(end);
  }

  onGroupEnter(this: Pinned<Builder>, start: u32): void {
    "use inline";
    this.open(start, alternatives => ({ kind: DataKind.Group, modifiers: NODE_ID_NONE, alternatives }));
  }

  onGroupLeave(this: Pinned<Builder>, start: u32, end: u32): void {
    this.close(end);
  }

  onModifiersEnter(this: Pinned<Builder>, start: u32): void {
    const group = this.node;
    const id = this.push({ kind: DataKind.Modifiers, add: NODE_ID_NONE, remove: NODE_ID_NONE }, group, start, start);
    const x = group < this.ast.nodes.length ? this.ast.nodes.room[group] : null;
    if (x !== null && x.data.kind === DataKind.Group) {
      let modifiers: u32 = x.data.modifiers;
      modifiers = id;
      this.ast.nodes.room[group] = this.ast.nodes.room[group].withData(withModifiersOfData(this.ast.nodes.room[group].data, modifiers));
    }
    this.node = id;
  }

  onModifiersLeave(this: Pinned<Builder>, start: u32, end: u32): void {
    this.close(end);
  }

  onAddModifiers(this: Pinned<Builder>, start: u32, end: u32, flags: ModifierFlags): void {
    const id = this.push({ kind: DataKind.ModifierFlags, value: flags }, this.node, start, end);
    const id2 = this.node;
    const x = id2 < this.ast.nodes.length ? this.ast.nodes.room[id2] : null;
    if (x !== null && x.data.kind === DataKind.Modifiers) {
      let add: u32 = x.data.add;
      add = id;
      this.ast.nodes.room[id2] = this.ast.nodes.room[id2].withData(withAddOfData(this.ast.nodes.room[id2].data, add));
    }
  }

  onRemoveModifiers(this: Pinned<Builder>, start: u32, end: u32, flags: ModifierFlags): void {
    const id = this.push({ kind: DataKind.ModifierFlags, value: flags }, this.node, start, end);
    const id2 = this.node;
    const x = id2 < this.ast.nodes.length ? this.ast.nodes.room[id2] : null;
    if (x !== null && x.data.kind === DataKind.Modifiers) {
      let remove: u32 = x.data.remove;
      remove = id;
      this.ast.nodes.room[id2] = this.ast.nodes.room[id2].withData(withRemoveOfData(this.ast.nodes.room[id2].data, remove));
    }
  }

  onCapturingGroupEnter(this: Pinned<Builder>, start: u32, name: Bytes | null): void {
    const name2 = name !== null ? this.text(name) : RUN_NONE;
    this.open(start, alternatives => ({
      kind: DataKind.CapturingGroup,
      name: name2,
      alternatives,
      references: Run.default(),
    }));
    this.capturingGroups.push(this.node);
  }

  onCapturingGroupLeave(this: Pinned<Builder>, start: u32, end: u32, name: Bytes | null): void {
    this.close(end);
  }

  onQuantifier(this: Pinned<Builder>, start: u32, end: u32, min: u32, max: u32, greedy: boolean): void {
    const element = this.popChild();
    if (element === null) return;
    const start2 = element < this.ast.nodes.length ? this.ast.nodes.room[element].start : 0;
    const id = this.leaf({ kind: DataKind.Quantifier, min, max, greedy, element }, start2, end);
    this.setParent(element, id);
  }

  onLookaroundAssertionEnter(this: Pinned<Builder>, start: u32, behind: boolean, negate: boolean): void {
    "use inline";
    this.open(start, alternatives => ({ kind: DataKind.Lookaround, behind, negate, alternatives }));
  }

  onLookaroundAssertionLeave(this: Pinned<Builder>, start: u32, end: u32, behind: boolean, negate: boolean): void {
    this.close(end);
  }

  onEdgeAssertion(this: Pinned<Builder>, start: u32, end: u32, atEnd: boolean): void {
    "use inline";
    this.leaf({ kind: DataKind.Edge, end: atEnd }, start, end);
  }

  onWordBoundaryAssertion(this: Pinned<Builder>, start: u32, end: u32, negate: boolean): void {
    "use inline";
    this.leaf({ kind: DataKind.WordBoundary, negate }, start, end);
  }

  onAnyCharacterSet(this: Pinned<Builder>, start: u32, end: u32): void {
    "use inline";
    this.leaf({ kind: DataKind.Any }, start, end);
  }

  onEscapeCharacterSet(this: Pinned<Builder>, start: u32, end: u32, set: EscapeSet, negate: boolean): void {
    "use inline";
    this.leaf({ kind: DataKind.Escape, set, negate }, start, end);
  }

  onUnicodePropertyCharacterSet(
    this: Pinned<Builder>,
    start: u32,
    end: u32,
    key: Bytes,
    value: Bytes | null,
    negate: boolean,
    strings: boolean,
  ): void {
    const key2 = this.text(key);
    this.leaf({ kind: DataKind.Property, key: key2, value: value !== null ? this.text(value) : RUN_NONE, negate, strings }, start, end);
  }

  onCharacter(this: Pinned<Builder>, start: u32, end: u32, value: u32): void {
    "use inline";
    this.leaf({ kind: DataKind.Character, value }, start, end);
  }

  onBackreference(this: Pinned<Builder>, start: u32, end: u32, reference: Reference): void {
    let number: u32;
    let name: Run;
    if (reference.kind === ReferenceKind.Number) {
      number = reference.value;
      name = RUN_NONE;
    } else {
      const referenceName = reference.value;
      number = 0;
      name = this.text(referenceName);
    }
    const id = this.leaf({ kind: DataKind.Backreference, number, name, resolved: Run.default() }, start, end);
    this.backreferences.push(id);
  }

  onCharacterClassEnter(this: Pinned<Builder>, start: u32, negate: boolean, unicodeSets: boolean): void {
    "use inline";
    this.open(start, elements => ({ kind: DataKind.CharacterClass, unicodeSets, negate, elements, expression: NODE_ID_NONE }));
  }

  onCharacterClassLeave(this: Pinned<Builder>, start: u32, end: u32, negate: boolean): void {
    const class_ = this.node;
    this.close(end);
    if (class_ < this.ast.nodes.length) {
      const data = this.ast.nodes.room[class_].data;
      if (data.kind === DataKind.CharacterClass) {
        const { negate, expression } = data;
        if (expression !== NODE_ID_NONE) {
          this.ast.nodes.room[class_] = this.ast.nodes.room[class_].withData({
            kind: DataKind.ExpressionCharacterClass,
            negate,
            expression,
          });
        }
      }
    }
  }

  onCharacterClassRange(this: Pinned<Builder>, start: u32, end: u32, min: u32, max: u32): void {
    const data = this.data(this.node);
    if (!(data !== null && data.kind === DataKind.CharacterClass)) return;
    const unicodeSets = data.unicodeSets;
    const max2 = this.popChild();
    if (max2 === null) return;
    if (!unicodeSets) this.popChild();
    const min2 = this.popChild();
    if (min2 === null) return;
    const id = this.leaf({ kind: DataKind.CharacterClassRange, min: min2, max: max2 }, start, end);
    this.setParent(min2, id);
    this.setParent(max2, id);
  }

  onClassIntersection(this: Pinned<Builder>, start: u32, end: u32): void {
    "use inline";
    this.classOperation(start, end, (left, right) => ({ kind: DataKind.ClassIntersection, left, right }));
  }

  onClassSubtraction(this: Pinned<Builder>, start: u32, end: u32): void {
    "use inline";
    this.classOperation(start, end, (left, right) => ({ kind: DataKind.ClassSubtraction, left, right }));
  }

  onClassStringDisjunctionEnter(this: Pinned<Builder>, start: u32): void {
    "use inline";
    this.open(start, alternatives => ({ kind: DataKind.ClassStringDisjunction, alternatives }));
  }

  onClassStringDisjunctionLeave(this: Pinned<Builder>, start: u32, end: u32): void {
    this.close(end);
  }

  onStringAlternativeEnter(this: Pinned<Builder>, start: u32, index: u32): void {
    "use inline";
    this.open(start, elements => ({ kind: DataKind.StringAlternative, elements }));
  }

  onStringAlternativeLeave(this: Pinned<Builder>, start: u32, end: u32, index: u32): void {
    this.close(end);
  }
}

/** The groups that share one name. */
class Named implements Value {
  constructor(
    public name: Run,
    /** Their position in the list of all named groups. */
    public first: usize,
    public len: usize,
    /** The same groups as the list that every backreference by this name resolves to. */
    public groups: Run | null,
    /** The backreferences by this name. */
    readonly references: Inline<Pinned<Vec<NodeId>>>,
  ) {}

  moved(): Named {
    return new Named(this.name, this.first, this.len, this.groups, this.references.moved());
  }

  become(this: Pinned<Named>, other: Named): void {
    this.name = other.name;
    this.first = other.first;
    this.len = other.len;
    this.groups = other.groups;
    this.references.become(other.references);
  }
}
