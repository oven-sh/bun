// The bundler makes a "var" of each "let" and "const" of a top level. To give all their dead zones back would cost code, and the outline of parts.
// So this follows the calls from each top level, and checks the reads that it meets ahead of their declarations.

import type { Origins } from "../origins";
import { expressionAt, statementsOf } from "../parse";
import { boundNames, children, contains, isClass, isFunction, isHoistedClass, type Node } from "../scope";
import { resolveAlone, type Edit } from "../sloppy";
import { unitsOf } from "./awaits";
import { define, isTarget, loaderOf, transpile } from "./file";

/** A larger file is a bundle itself. */
const MAX_FILE = 1_000_000;
const CALLS_BACK =
  /^(forEach|map|flatMap|filter|some|every|find\w*|reduce\w*|sort|toSorted|from|groupBy|replace\w*|Promise)$/;
const WHOLE = /(Statement|Declaration)$/;

/** Where a value or a statement is. The trees of a large program would take too much memory. */
interface Code {
  start: number;
  end: number;
  isStatement: boolean;
}
interface Variable extends Code {
  name: string;
  /** Where its name is, and where it has got its value. */
  at: number;
  ready: number;
  /** It is one of a list of declarators. */
  isDeclared: boolean;
  lacksZone: boolean;
  isCallable: boolean;
}
interface TopLevel {
  variables: Map<string, Variable>;
  steps: (Code & { names: string[] })[];
}

/** Visits the variables that a node reads before it awaits. "called" gives the functions that a callee may be. */
function run(root: Node, read: (n: Node) => void, called: (callee: Node) => Node[], seen = new Set<Node>()) {
  const work = [root];
  const enter = (f?: Node) =>
    f && !f.generator && !seen.has(f) && seen.add(f) && work.push(...(f.params ? [...f.params, f.body] : [f]));
  for (const first of work)
    for (let nodes = [first], end = Infinity, n; (n = nodes.pop());) {
      if (isFunction(n) || n.start >= end) continue;
      if (n.type === "Identifier") read(n);
      if (n.type === "AwaitExpression" && first !== root) end = n.end;
      let callee = n.callee ?? n.tag;
      if (/^(call|apply)$/.test(callee?.property?.name)) callee = callee.object;
      const functions = !callee ? [] : isFunction(callee) ? [callee] : called(callee);
      functions.forEach(enter);
      for (const [k, argument] of (n.arguments ?? []).entries()) {
        const calls = (f: Node) =>
          f.params?.[k]?.v?.refs.some(({ node, fn }: Node) => node.parent.callee === node && fn === f.fn);
        if (CALLS_BACK.test((callee.property ?? callee).name) || functions.some(calls))
          (isFunction(argument) ? [argument] : called(argument)).forEach(enter);
      }
      const isLater = n.type === "PropertyDefinition" && !n.static;
      const unread = [
        n.id,
        n.label,
        n.meta,
        isLater && n.value,
        !n.computed && (n.property ?? (n.key !== n.value && n.key)),
      ];
      for (const child of children(n).reverse()) if (!unread.includes(child)) nodes.push(child);
    }
}

export class DeadZones {
  #levels: TopLevel[] = [{ variables: new Map(), steps: [] }];
  #trees = new Map<Code, Node>();
  /** Where the names are whose keyword has been restored. */
  restored = new Set<number>();

  constructor(
    private source: string,
    private origins: Origins,
    /** The files whose variables count. */
    private paths = /^/,
  ) {}
  #textAt(position: number) {
    return this.origins.map.sourcesContent[this.origins.fileAt(position)] ?? "";
  }

  /** For each statement of the top level, in order. */
  add(s: Node, level = this.#levels[0]) {
    if (/^(Import|Export)/.test(s.type) || this.#textAt(s.end - 1).length > MAX_FILE) return;
    const { callee, arguments: [wrapper] = [] } = s.declarations?.[0].init ?? {};
    if (callee?.name === "__commonJS" && wrapper?.type === "FunctionExpression") {
      this.#levels.push((level = { variables: new Map(), steps: [] }));
      for (const inner of wrapper.body.body) this.add(inner, level);
      return;
    }
    for (const { unit, id, value } of wrapper?.generator ? [] : unitsOf([s])) {
      if (!value) continue;
      const code = { start: value.start, end: value.end, isStatement: WHOLE.test(value.type) };
      const names = new Set<string>();
      const read = ({ name }: Node) => (level.variables.get(name)?.isCallable ?? true) && names.add(name);
      run(value, read, () => []);
      if (names.size) level.steps.push({ ...code, names: [...names] });
      const isDeclared = unit.type === "VariableDeclarator";
      const lacksZone = isDeclared
        ? s.kind === "var" && s.declarations.includes(unit)
        : callee?.name === "__esm" && unit !== value;
      const isCallable = /Function|Class|^Object|^New/.test(value.type);
      for (const { name, start } of id && (isDeclared || lacksZone || unit === value) ? boundNames(id) : [])
        level.variables.getOrInsert(name, {
          ...code,
          name,
          at: (!isDeclared && isClass(value) && value.id?.start) || start,
          ready: unit.end,
          isDeclared,
          lacksZone,
          isCallable,
        });
    }
  }
  #treeOf(code: Code) {
    return this.#trees.getOrInsertComputed(code, ({ start, end, isStatement }) =>
      resolveAlone(
        isStatement ? statementsOf(this.source, start).next().value : expressionAt(this.source, start, end - start),
      ),
    );
  }
  #earlyReads({ variables, steps }: TopLevel) {
    const [reads, seen] = [new Map<Node, Variable>(), new Set<Node>()];
    const valueOf = (n: Node): Node => {
      if (n.type === "NewExpression") return valueOf(n.callee);
      if (n.type === "ThisExpression" || n.type === "Super") {
        while (n && !isClass(n) && n.type !== "ObjectExpression") n = n.parent;
        return n;
      }
      const v = variables.get(n.name);
      return n.v ? n.v.value : v?.isCallable ? this.#treeOf(v) : undefined;
    };
    function called(callee: Node) {
      const [key, found, holders] = [callee.property?.name, [] as Node[], new Set([valueOf(callee.object ?? callee)])];
      for (const holder of holders) {
        if (isFunction(holder) && !callee.object) found.push(holder);
        const base = holder?.superClass ?? (holder?.type === "NewExpression" && holder);
        if (base) holders.add(valueOf(base));
        for (const m of isClass(holder) ? holder.body.body : (holder?.properties ?? []))
          if (
            callee.object
              ? m.key?.name === key && isFunction(m.value)
              : m.kind === "constructor" || (!m.kind && !m.static && !isFunction(m.value))
          )
            m.value && found.push(m.value);
      }
      return found;
    }
    const last = variables.values().reduce((last, v) => (v.lacksZone ? v.ready : last), 0);
    for (const step of steps) {
      const isEarly = (v?: Variable) => v?.lacksZone && v.ready > step.start && !this.restored.has(v.at);
      if (
        step.start > last ||
        !step.names.some(name => variables.get(name)?.isCallable || isEarly(variables.get(name)))
      )
        continue;
      const read = (n: Node) =>
        !n.v && isEarly(variables.get(n.name)) && !isTarget(n) && reads.set(n, variables.get(n.name)!);
      run(this.#treeOf(step), read, called, seen);
      this.#trees.delete(step);
    }
    return (this.#trees.clear(), reads);
  }
  /** What has a dead zone once Bun has transpiled that file, by line. */
  #lexicalsOf = (file: number) => {
    const [path, text] = [this.origins.map.sources[file], this.origins.map.sourcesContent[file] ?? ""];
    const found = new Map<number, { name: string; isInlined: boolean }[]>();
    if (!this.paths.test(path) || !/\.[cm]?[jt]sx?$/.test(path) || !/\b(let|const|class|export default)\b/.test(text))
      return found;
    const loader = loaderOf(path) === "js" ? "jsx" : loaderOf(path);
    let own: Origins;
    try {
      own = transpile(path, text, { loader, target: "bun", inline: true, define });
    } catch (error) {
      if (/^(BuildMessage|AggregateError)$/.test((error as Error).name)) return found;
      throw error;
    }
    const add = (name: string, at: number, isInlined = false) =>
      found.getOrInsert(own.lineAt(at), []).push({ name, isInlined });
    for (const statement of statementsOf(own.text)) {
      const s = statement.declaration ?? statement;
      if (/^(Call|New)Expression$/.test(s.type)) add("default", statement.start);
      if (s.id && isClass(s) && !isHoistedClass(s)) add(s.id.name, s.id.start);
      for (const { id, init } of /^(let|const)$/.test(s.kind) ? s.declarations : [])
        for (const { name, start } of init ? boundNames(id) : [])
          add(
            name,
            start,
            s.kind === "const" && !contains(init, n => !/Literal|Element|Unary|Binary|Identifier/.test(n.type)),
          );
    }
    return found;
  };

  /** "top" is where declarations can go. */
  edits(top: number) {
    const [{ origins }, edits, flags] = [this, [] as Edit[], new Map<Variable, string>()];
    const files = new Map<number, Map<number, { name: string; isInlined: boolean }[]>>();
    let [stem, added] = ["__isReady", ""];
    while (this.source.includes(stem)) stem += "_";
    for (const [n, v] of this.#levels.flatMap(level => [...this.#earlyReads(level)])) {
      const file = origins.fileAt(v.at);
      const original = files
        .getOrInsertComputed(file, this.#lexicalsOf)
        .get(origins.lineAt(v.at))
        ?.find(({ name }) => name === (/_default\d*$/.test(v.name) ? "default" : origins.wordAt(v.at)));
      if (!original || (original.isInlined && origins.fileAt(n.start) === file)) continue;
      const flag = flags.getOrInsertComputed(v, () => {
        const name = stem + flags.size;
        if (!v.isDeclared) added += `var ${name};\n`;
        return (edits.push([v.ready, v.ready, `, ${name} = true`]), name);
      });
      const checked = `(${flag} || ${stem}(${JSON.stringify(origins.wordAt(n.start) || original.name)}), ${n.name})`;
      edits.push([n.start, n.end, n.parent.shorthand ? `${n.name}: ${checked}` : checked]);
    }
    added += `function ${stem}(name) { throw new ReferenceError("Cannot access '" + name + "' before initialization."); }\n`;
    return edits.length ? [[top, top, added] as Edit, ...edits] : [];
  }
}
