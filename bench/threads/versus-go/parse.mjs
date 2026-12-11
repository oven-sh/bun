// A task for each of `size` TypeScript files reads it and returns a tree of its tokens and brackets. Then one thread links them:
// it resolves every named import, and walks each declaration that is imported.
import { dirname, join } from "node:path";
import { elapsed, extra, lines, option, read, size, startClock, stopClock } from "./lib/harness.mjs";
import { emit, sharedInts, startPool } from "./lib/pool.mjs";
import { endOfWord, hashOf, isWordPart, mix } from "./lib/text.mjs";
import { threadPerCore, threadPerItem } from "./lib/threads.mjs";

// The kind of a bracket or of other punctuation is its character code.
const FILE = 256;
const STATEMENT = 257;
const WORD = 258;
const STRING = 259;
const REGEXP = 260;

class Node {
  constructor(kind, start, text, children) {
    this.kind = kind;
    this.start = start;
    this.text = text;
    this.children = children;
  }
}

function expectsValue(nodes) {
  if (nodes.length === 0) return true;
  const last = nodes[nodes.length - 1];
  return (last.kind < 256 && last.kind !== 40 && last.kind !== 91) || last.text === "return";
}

class Parser {
  constructor(source) {
    this.source = source;
    this.at = 0;
  }

  peek() {
    return this.at < this.source.length ? this.source.charCodeAt(this.at) : 0;
  }

  skipPast(end) {
    const i = this.source.indexOf(end, this.at);
    this.at = i >= 0 ? i + end.length : this.source.length;
  }

  quoted(kind, quote) {
    const start = this.at;
    for (let isInClass = false; this.at < this.source.length; this.at++) {
      const c = this.source.charCodeAt(this.at);
      if (c === 10 || (c === quote && !isInClass)) break;
      if (c === 92) this.at++;
      else if (kind === REGEXP && (c === 91 || c === 93)) isInClass = c === 91;
    }
    return new Node(kind, start, this.source.slice(start, this.at++), null);
  }

  template() {
    const parts = [];
    while (this.at < this.source.length) {
      const c = this.source.charCodeAt(this.at++);
      if (c === 96) break;
      if (c === 92) this.at++;
      else if (c === 36 && this.peek() === 123) parts.push(new Node(123, this.at++, "", this.list()));
    }
    return parts;
  }

  list() {
    const nodes = [];
    while (this.at < this.source.length) {
      const start = this.at++;
      const c = this.source.charCodeAt(start);
      if (c <= 32) continue;
      if (isWordPart(c)) {
        this.at = endOfWord(this.source, this.at);
        nodes.push(new Node(WORD, start, this.source.slice(start, this.at), null));
      } else if (c === 40 || c === 91 || c === 123) nodes.push(new Node(c, start, "", this.list()));
      else if (c === 41 || c === 93 || c === 125) break;
      else if (c === 34 || c === 39) nodes.push(this.quoted(STRING, c));
      else if (c === 96) nodes.push(new Node(c, start, "", this.template()));
      else if (c === 47 && this.peek() === 47) this.skipPast("\n");
      else if (c === 47 && this.peek() === 42) this.skipPast("*/");
      else if (c === 47 && expectsValue(nodes)) nodes.push(this.quoted(REGEXP, c));
      else nodes.push(new Node(c, start, "", null));
    }
    return nodes;
  }
}

function parse(source) {
  const parser = new Parser(source);
  const file = new Node(FILE, 0, "", []);
  let statement = null;
  while (parser.at < source.length) {
    for (const node of parser.list()) {
      if (!statement || (node.kind === WORD && source.charCodeAt(node.start - 1) === 10))
        file.children.push((statement = new Node(STATEMENT, node.start, "", [])));
      statement.children.push(node);
    }
  }
  return file;
}

function minifiedSize(node) {
  let total = 1 + node.text.length;
  if (node.children) for (const child of node.children) total += minifiedSize(child);
  return total;
}

function link(paths, trees) {
  const keywords = new Set(
    "export declare abstract async class interface function enum type namespace const let".split(" "),
  );
  const modules = new Map();
  trees.forEach((tree, i) => {
    const exports = new Map();
    modules.set(`${paths[i].slice(0, -3)}.js`, exports);
    for (const statement of tree.children) {
      if (statement.children[0].text !== "export") continue;
      const name = statement.children.find(node => !keywords.has(node.text));
      if (name) exports.set(name.text, statement);
    }
  });
  const used = new Set();
  let total = 0;
  trees.forEach((tree, i) => {
    const directory = dirname(paths[i]);
    for (const { children: parts } of tree.children) {
      if (parts.length < 4 || parts[0].text !== "import" || parts[1].kind !== 123) continue;
      const exports = modules.get(join(directory, parts[3].text));
      for (const name of parts[1].children) {
        const target = name.kind === WORD && exports?.get(name.text);
        if (!target || used.has(target)) continue;
        used.add(target);
        total += minifiedSize(target);
      }
    }
  });
  return total;
}

function hashOfTree(hash, node) {
  hash = mix(mix(mix(hash, node.kind), node.start), hashOf(node.text));
  if (node.children) for (const child of node.children) hash = hashOfTree(hash, child);
  return mix(hash, 1);
}

const paths = lines("files.txt").slice(0, size);

function finish(trees) {
  extra.beforeLink = elapsed();
  const total = link(paths, trees);
  stopClock(() => trees.reduce((hash, tree) => hashOfTree(hash, tree), total));
}

if (VARIANT === "serial") {
  startClock();
  finish(paths.map(path => parse(read(path))));
} else if (VARIANT === "workers") {
  // Transferring a tree as integers and building it again is several times as fast as a structured clone.
  let ints = new Int32Array(0);
  let at = 0;
  const encode = node => {
    ints[at++] = node.kind;
    ints[at++] = node.start;
    ints[at++] = node.children ? ~node.children.length : node.text.length;
    if (node.children) for (const child of node.children) encode(child);
  };
  const decode = source => {
    const kind = ints[at++];
    const start = ints[at++];
    const length = ints[at++];
    if (length >= 0) return new Node(kind, start, length ? source.slice(start, start + length) : "", null);
    const children = new Array(~length);
    for (let i = 0; i < children.length; i++) children[i] = decode(source);
    return new Node(kind, start, "", children);
  };
  const pool = await startPool(next => {
    for (let i; (i = Atomics.add(next, 0, 1)) < size;) {
      const source = read(paths[i]);
      if (ints.length < 3 * source.length + 6) ints = new Int32Array(3 * source.length + 6);
      at = 0;
      encode(parse(source));
      const encoded = ints.slice(0, at);
      emit({ i, source, encoded }, [encoded.buffer]);
    }
  });
  startClock();
  const trees = new Array(size).fill(null);
  pool.onEmit = ({ i, source, encoded }) => {
    ints = encoded;
    at = 0;
    trees[i] = decode(source);
  };
  await Promise.all(pool.each(sharedInts(1)));
  finish(trees);
} else if (option === "pooled") {
  startClock();
  const trees = new Array(size).fill(null);
  const threads = threadPerCore(next => {
    for (let i; (i = next()) < size;) trees[i] = parse(read(paths[i]));
  });
  for (const thread of threads) thread.join();
  finish(trees);
} else {
  startClock();
  finish(threadPerItem(size, i => parse(read(paths[i]))));
}
