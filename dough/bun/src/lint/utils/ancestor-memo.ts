"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import { NodeKind, OfAstNodeNode, nodeParent } from "../../ahead.ts";
import type { Node } from "../ast/walk.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

/**
 * The number of steps a walk takes before it starts checking the cache. In ordinary code few nodes are further than
 * this from the ancestor that decides, and nothing is cached for the rest.
 */
const PLAIN_STEPS: usize = 32;

/**
 * Walks up from a node until an ancestor decides, like `node.ancestors().find_map(..)`, and caches the answer for the
 * nodes it passes. Walking up from each link of `a + a + ..`, `a.b.b ..`, `a, a, ..` or `if .. else if ..` takes
 * quadratic time. With this cache, all of a file's walks together take time proportional to the number of walks plus
 * the number of nodes.
 *
 * Use one memo per query. The answer must depend only on the node.
 */
export class AncestorMemo<T, U = T | null> implements Value {
  constructor(
    readonly far: Inline<Pinned<Far>>,
    /** The answers found by walks longer than `PLAIN_STEPS`. */
    readonly answers: Inline<Pinned<Vec<U>>>,
  ) {}

  moved(): AncestorMemo<T, U> {
    return new AncestorMemo<T, U>(this.far.moved(), this.answers.moved());
  }

  become(this: Pinned<AncestorMemo<T, U>>, other: AncestorMemo<T, U>): void {
    this.far.become(other.far);
    this.answers.become(other.answers);
  }

  static default<T, U = T | null>(): AncestorMemo<T, U> {
    "use inline";
    return new AncestorMemo<T, U>(Far.default(), new Vec<U>());
  }

  /**
   * Calls `decide(child, parent)` with `node` and its parent, then with the parent and its parent, and so on up to
   * the file as `parent`, until it returns an answer. Returns `null` if it never does. The answer for a `child` is
   * also the answer for every node below it whose walk reaches `child`.
   */
  find(this: Pinned<AncestorMemo<T>>, node: Node, decide: (a: Node, b: Node) => T | null): T | null {
    "use inline";
    return this.findWith(node, nodeParent, decide);
  }

  /**
   * Calls `decide(child, parent)` with `node` and its parent, then with the parent and its parent, and so on up to
   * the file as `parent`, until it returns an answer. Returns `null` if it never does. The answer for a `child` is
   * also the answer for every node below it whose walk reaches `child`.
   */
  find_2(this: Pinned<AncestorMemo<T, T | undefined>>, node: Node, decide: (a: Node, b: Node) => T | undefined): T | undefined {
    "use inline";
    return this.findWith_2(node, nodeParent, decide);
  }

  /**
   * Calls `decide(child, parent)` with `node` and its parent, then with the parent and its parent, and so on up to
   * the file as `parent`, until it returns an answer. Returns `null` if it never does. The answer for a `child` is
   * also the answer for every node below it whose walk reaches `child`.
   */
  findMaybeU32(this: Pinned<AncestorMemo<T, u32 | null>>, node: Node, decide: (a: Node, b: Node) => u32 | null): u32 | null {
    "use inline";
    return this.findWithMaybeU32(node, nodeParent, decide);
  }

  /**
   * `AncestorMemo.find` for a walk where `up` returns a node's parent, such as
   * `estreeParent`. Every call must pass the same `up`.
   */
  findWith(this: Pinned<AncestorMemo<T>>, node: Node, up: (a: Node) => Node, decide: (a: Node, b: Node) => T | null): T | null {
    let child = node;
    let steps: usize = 0;
    let known: u32 | null = null;
    let answer: T | null;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = null;
        break;
      }
      if (steps >= PLAIN_STEPS) {
        known = this.far.get(child);
        if (known !== null) {
          answer = known < this.answers.length ? this.answers.room[known] : null;
          break;
        }
      }
      const parent = up(child);
      const answer2 = decide(child, parent);
      if (answer2 !== null) {
        answer = answer2;
        break;
      }
      child = parent;
      steps++;
    }
    if (steps > PLAIN_STEPS) this.remember(node, steps, [known, answer], up);
    return answer;
  }

  /**
   * `AncestorMemo.find` for a walk where `up` returns a node's parent, such as
   * `estreeParent`. Every call must pass the same `up`.
   */
  findWith_2(
    this: Pinned<AncestorMemo<T, T | undefined>>,
    node: Node,
    up: (a: Node) => Node,
    decide: (a: Node, b: Node) => T | undefined,
  ): T | undefined {
    let child = node;
    let steps: usize = 0;
    let known: u32 | null = null;
    let answer: T | undefined;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = undefined;
        break;
      }
      if (steps >= PLAIN_STEPS) {
        known = this.far.get(child);
        if (known !== null) {
          answer = known < this.answers.length ? this.answers.room[known] : undefined;
          break;
        }
      }
      const parent = up(child);
      const answer2 = decide(child, parent);
      if (answer2 !== undefined) {
        answer = answer2;
        break;
      }
      child = parent;
      steps++;
    }
    if (steps > PLAIN_STEPS) this.remember(node, steps, [known, answer], up);
    return answer;
  }

  /**
   * `AncestorMemo.find` for a walk where `up` returns a node's parent, such as
   * `estreeParent`. Every call must pass the same `up`.
   */
  findWithMaybeU32(
    this: Pinned<AncestorMemo<T, u32 | null>>,
    node: Node,
    up: (a: Node) => Node,
    decide: (a: Node, b: Node) => u32 | null,
  ): u32 | null {
    let child = node;
    let steps: usize = 0;
    let known: u32 | null = null as u32 | null;
    let answer: u32 | null;
    for (;;) {
      if (child.kind === NodeKind.File) {
        answer = null;
        break;
      }
      if (steps >= PLAIN_STEPS) {
        known = this.far.get(child);
        if (known !== null) {
          answer = known < this.answers.length ? this.answers.room[known] : null;
          break;
        }
      }
      const parent = up(child);
      const answer2 = decide(child, parent);
      if (answer2 !== null) {
        answer = answer2;
        break;
      }
      child = parent;
      steps++;
    }
    if (steps > PLAIN_STEPS) this.rememberMaybeU32(node, steps, [known, answer], up);
    return answer;
  }

  /** `known` is `answer`'s index, if it already has one. */
  remember(this: Pinned<AncestorMemo<T, U>>, node: Node, steps: usize, given: [u32 | null, U], up: (a: Node) => Node): void {
    "use cold";
    const [known, answer] = given;
    const index = known ?? this.answers.length;
    if (known === null) this.answers.push(answer);
    this.far.remember(node, steps, index, up);
  }

  /** `known` is `answer`'s index, if it already has one. */
  rememberMaybeU32(
    this: Pinned<AncestorMemo<T, u32 | null>>,
    node: Node,
    steps: usize,
    given: [u32 | null, u32 | null],
    up: (a: Node) => Node,
  ): void {
    "use cold";
    const [known, answer] = given;
    const index = known ?? this.answers.length;
    if (known === null) this.answers.push(answer);
    this.far.remember(node, steps, index, up);
  }
}

/**
 * Maps the nodes that walks passed after their first `PLAIN_STEPS` steps to the index of their answer. It isn't
 * generic over the answer type, so it's compiled once instead of once per query.
 */
class Far implements Value {
  constructor(readonly known: Inline<Pinned<HashMap<Node, u32, typeof OfAstNodeNode>>>) {}

  moved(): Far {
    return new Far(this.known.moved());
  }

  become(this: Pinned<Far>, other: Far): void {
    this.known.become(other.known);
  }

  static default(): Far {
    return new Far(HashMap.default2(OfAstNodeNode));
  }

  get(this: Pinned<Far>, node: Node): u32 | null {
    "use noinline";
    return this.known.get(node);
  }

  /**
   * Stores `index` as the answer for the nodes that a walk of `steps` steps from `node` passed after the first
   * `PLAIN_STEPS`.
   */
  remember(this: Pinned<Far>, node: Node, steps: usize, index: u32, up: (a: Node) => Node): void {
    "use cold";
    let current = node;
    for (let step = 0; step < steps; step++) {
      if (step >= PLAIN_STEPS) this.known.insert(current, index);
      current = up(current);
    }
  }
}
