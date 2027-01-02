// Statements that declare, hide, capture and assign a few names in every way.

import { parse } from "acorn";
import type { Files, Random, Subject } from "./common";
import { magicNames, magicText } from "./magic";
import { treeOf } from "./reduce";

/** The text of an eval has a copy of arguments. */
export const featuresOf = (r: Random, has = anyFeatures(r)) => ({ ...has, arguments: has.arguments && !has.eval });
const anyFeatures = (r: Random) =>
  r.features({
    sloppy: 0.5,
    marked: 0.6,
    classes: 0.5,
    derived: 0.4,
    private: 0.4,
    patterns: 0.6,
    defaults: 0.6,
    generators: 0.3,
    async: 0.25,
    accessors: 0.3,
    arguments: 0.5,
    with: 0.25,
    eval: 0.2,
    blockFunctions: 0.6,
    undeclared: 0.2,
    names: 0.35,
    this: 0.4,
    target: 0.15,
    using: 0.1,
    magicNames: 0.3,
    numberedNames: 0.15,
    magicText: 0.3,
    operators: 0.4,
    early: 0.3,
    messages: 0,
    mixesRoles: 0.6,
    contextualNames: 0.08,
  });
export type Features = ReturnType<typeof featuresOf>;
interface Place {
  depth: number;
  isStrict: boolean;
  /** The names that the block has declared, and those that no "var" can have. */
  own: Set<string>;
  lexical: string[];
  /** The "own" of each block that a "var" passes. */
  passed: Set<string>[];
  labels: string[];
  loops: string[];
  privates: string[];
  isBody?: boolean;
  breaks?: boolean;
  continues?: boolean;
  returns?: boolean;
  yields?: boolean;
  awaits?: boolean;
  hasArguments?: boolean;
  hasThis?: boolean;
  hasSuper?: boolean;
  inText?: boolean;
}

export class Writer {
  values = ["a", "b", "c"];
  functions = ["f", "g"];
  classes = ["C", "D"];
  keys = ["p", "q"];
  #serial = 0;
  constructor(
    readonly r: Random,
    readonly has: Features,
    isTop = false,
  ) {
    const rename = (name: string, list = r.pick([this.values, this.functions, this.classes])) =>
      this.all.includes(name) || (list[r.below(list.length)] = name);
    if (has.magicNames)
      for (const name of magicNames(r, 5))
        if (!isTop || !/^(console|process|module|exports|require|Symbol|Error|__\w+name)$/.test(name)) rename(name);
    if (has.magicNames)
      this.keys[1] =
        magicNames(r, 9).find(
          name => !(name in Function.prototype) && !(name in []) && !(name in Object("")) && !(name in new Error()),
        ) ?? "q";
    if (has.numberedNames) r.times(1, 3, () => rename(r.pick(this.all) + r.word("2 3 _ $1 _1")));
    if (has.contextualNames)
      rename(r.word("async of get set from as using type é 𝒳 $ _" + (has.sloppy ? " static package interface" : "")));
  }
  get all() {
    return [...this.values, ...this.functions, ...this.classes];
  }
  name = (role = this.values) => this.r.pick(this.has.mixesRoles && this.r.chance(0.12) ? this.all : role);
  key = () => this.r.pick(this.keys);
  number = () => (this.r.chance(0.6) ? "$N()" : String(100 + this.#serial++));
  start = (depth: number): Place => ({
    depth,
    isStrict: !this.has.sloppy,
    own: new Set(),
    lexical: [],
    passed: [],
    labels: [],
    loops: [],
    privates: [],
    isBody: true,
  });
  deeper = (at: Place, more: Partial<Place> = {}): Place => ({ ...at, depth: at.depth - 1, ...more });
  inBlock = (at: Place, more: Partial<Place> = {}) =>
    this.deeper(at, {
      own: new Set(),
      lexical: [...at.lexical],
      passed: [...at.passed, at.own],
      isBody: false,
      ...more,
    });
  inFunction = (at: Place, more: Partial<Place> = {}) =>
    ({
      ...this.start(at.depth - 1),
      isStrict: at.isStrict,
      privates: at.privates,
      inText: at.inText,
      returns: true,
      hasArguments: true,
      hasThis: true,
      ...more,
    }) as Place;

  declare(at: Place, kind: string, role = this.values) {
    const isFree = (name: string) => (kind === "var" ? !at.lexical.includes(name) : !at.own.has(name));
    const name = [this.name(role), this.name(role), `v${this.#serial++}`].find(isFree)!;
    at.own.add(name);
    if (kind === "var") for (const set of at.passed) set.add(name);
    else if (kind !== "param") at.lexical.push(name);
    return name;
  }
  /** A target, and a value that fits it. */
  pattern(at: Place, leaf: () => string): [string, string] {
    const { r, has } = this;
    const inner = this.deeper(at);
    if (!has.patterns || at.depth < 0 || r.chance(0.7)) return [leaf(), this.value(inner)];
    const items = r
      .times(1, 2, () => this.pattern(inner, leaf))
      .map(([target, value]) => [target, r.chance(0.4) ? ` = ${this.value(inner)}` : "", value]);
    const given = ([, otherwise, value]: string[]) => (otherwise && r.chance(0.6) ? "void 0" : value);
    const rest = r.chance(0.15) ? `, ...${leaf()}` : "";
    if (r.chance(0.5))
      return [
        `[${items.map(([target, otherwise]) => target + otherwise).join(", ")}${rest}]`,
        `[${items.map(given).join(", ")}]`,
      ];
    const keys = items.map(([target], n) => (/^[a-z]\w*$/.test(target) && r.chance(0.5) ? target : this.keys[n]));
    const head = (n: number) =>
      keys[n] === items[n][0] ? "" : r.chance(0.2) ? `[(${this.value(inner)}, "${keys[n]}")]: ` : `${keys[n]}: `;
    return [
      `{ ${items.map(([target, otherwise], n) => head(n) + target + otherwise).join(", ")}${rest} }`,
      `{ ${items.map((item, n) => `${keys[n]}: ${given(item)}`).join(", ")} }`,
    ];
  }
  parameters(at: Place) {
    const { r, has } = this;
    const head = { ...at, yields: false, awaits: false };
    const leaf = () => this.declare(at, "param", r.chance(0.2) ? this.functions : this.values);
    if (!has.defaults || r.chance(0.5)) return r.times(0, 3, leaf).join(", ");
    const list = r
      .times(1, 3, () => this.pattern(head, leaf))
      .map(([target, value]) => (r.chance(0.7) ? `${target} = ${value}` : target));
    return [...list, ...(r.chance(0.2) ? ["..." + leaf()] : [])].join(", ");
  }
  /** The parameters and the body. */
  rest(at: Place, between = "", parameters = this.parameters(at), more = "") {
    const directive =
      !at.isStrict && /^[\w, ]*$/.test(parameters) && this.r.chance(0.12)
        ? ((at.isStrict = true), '"use strict"; ')
        : "";
    const statements = this.r.times(1, 3, () => this.statement(at));
    statements.splice(this.r.below(2), 0, more);
    return `(${parameters}) ${between}{ ${directive}${statements.join(" ")}${this.r.chance(0.6) && !more ? ` return ${this.value(at)};` : ""} }`;
  }
  flavor = () => ({ yields: this.has.generators && this.r.chance(0.2), awaits: this.has.async && this.r.chance(0.25) });
  function(at: Place, name: string, flavor = this.flavor()) {
    return `${flavor.awaits ? "async " : ""}function${flavor.yields ? "*" : ""} ${name}${this.rest(this.inFunction(at, flavor))}`;
  }
  closure(at: Place) {
    const { r } = this;
    if (r.chance(0.4)) return this.function(at, r.chance(0.5) ? this.name(this.functions) : "");
    const inner = this.inFunction(at, {
      awaits: this.flavor().awaits,
      hasArguments: at.hasArguments,
      hasThis: at.hasThis,
      hasSuper: at.hasSuper,
    });
    return (
      (inner.awaits ? "async " : "") +
      (r.chance(0.6) ? `(${this.parameters(inner)}) => ${this.value(inner)}` : this.rest(inner, "=> "))
    );
  }
  computed = (at: Place, key: string) => (this.r.chance(0.15) ? `[(${this.value(this.deeper(at))}, "${key}")]` : key);
  method(at: Place) {
    const inner = this.inFunction(at, { hasSuper: this.has.derived });
    if (this.has.accessors && this.r.chance(0.4))
      return this.r.chance(0.6)
        ? `get ${this.computed(at, this.key())}() { $N(); return ${this.value(inner)}; }`
        : `set ${this.key()}(${this.declare(inner, "param")}) { $N(); ${this.statement(inner)} }`;
    Object.assign(inner, this.flavor());
    return `${inner.awaits ? "async " : ""}${inner.yields ? "*" : ""}${this.computed(at, "m")}${this.rest(inner)}`;
  }
  class(outer: Place, name: string) {
    const { r, has } = this;
    const base =
      has.derived && r.chance(0.5)
        ? `extends ${r.chance(0.3) ? `(${this.value(this.deeper(outer, { isStrict: true }))}, $B)` : r.chance(0.5) ? "$B" : this.name(this.classes)} `
        : "";
    const own = has.private && r.chance(0.6) ? [r.word("#x #y")] : [];
    const at = { ...outer, isStrict: true, privates: [...outer.privates, ...own] };
    const field = () => this.inFunction(at, { hasArguments: false, returns: false, hasSuper: has.derived });
    const where = () => (r.chance(0.35) ? "static " : "");
    const members = r.times(0, 3, () =>
      r.choose(
        [3, () => where() + this.method(at)],
        [3, () => `${where()}${this.computed(at, this.key())} = ${this.value(field())};`],
        [1, () => `static { ${this.statements(field())} }`],
      ),
    );
    for (const key of own)
      members.push(
        where() + (r.chance(0.7) ? `${key} = ${this.value(field())};` : key + this.rest(this.inFunction(at))),
      );
    if (r.chance(0.5))
      members.push(
        "constructor" +
          this.rest(
            this.inFunction(at, { hasSuper: has.derived }),
            "",
            undefined,
            !base ? ";" : r.chance(0.15) ? "(() => super($N()))();" : "super($N());",
          ),
      );
    return `class ${name} ${base}{ ${r.shuffle(members).join(" ")} }`;
  }
  object(at: Place) {
    const { r } = this;
    const members = r.times(1, 3, () =>
      r.choose(
        [2, () => this.name()],
        [2, () => `${this.name()}: ${this.value(at)}`],
        [1, () => `${this.name(this.functions)}: ${this.closure(at)}`],
        [2, () => `${this.computed(at, this.key())}: ${this.value(at)}`],
        [2, () => this.method(at)],
      ),
    );
    return `{ ${members.join(", ")} }`;
  }
  arguments = (at: Place) =>
    `(${[this.r.chance(0.7) ? "$N()" : "void $N()", ...this.r.times(0, 2, () => (this.r.chance(0.3) ? "void 0" : this.value(at)))].join(", ")})`;
  target(at: Place) {
    const { r, has } = this;
    return r.choose(
      [10, () => this.name()],
      [has.mixesRoles && 0.5, () => r.pick(this.all)],
      [has.undeclared && 1.5, () => "undeclared$"],
      [has.arguments && at.hasArguments && 2, () => `arguments[${r.below(3)}]`],
      [at.privates.length && at.hasThis && 3, () => `this.${r.pick(at.privates)}`],
      [has.this && at.hasThis && at.isStrict && 1, () => `this.${this.key()}`],
    );
  }
  /** Against the specification, JavaScriptCore checks for the dead zone before it evaluates the right side. */
  assignment(at: Place, value: string, operator = "=", target = this.target(at)) {
    const readsFirst = operator === "=" && this.all.includes(target) && !/^[\w. ]+$/.test(value);
    return `${target} ${operator} ${readsFirst ? `($P(${target}), ${value})` : value}`;
  }
  value(outer: Place): string {
    const { r, has } = this;
    const at = this.deeper(outer);
    const e = () => this.value(at);
    if (outer.depth <= 0 || r.chance(0.25))
      return r.choose(
        [8, () => this.target(at)],
        [4, this.number],
        [1, () => r.pick(this.all)],
        [1, () => `typeof ${has.undeclared && r.chance(0.3) ? "undeclared$" : r.pick(this.all)}`],
        [1.5, () => `${this.target(at)}++`],
        [2, () => `$K(() => ${this.target(at)}${r.pick(["", "", "++", " = $count"])})`],
        [has.arguments && at.hasArguments && 0.5, () => "arguments.length"],
        [has.this && at.hasThis && 1, () => "typeof this"],
        [has.target && at.hasThis && 1, () => "typeof new.target"],
        [at.hasSuper && 1, () => r.pick(["super.m?.($N())", "super.p"])],
        [has.magicText && 1.5, () => `$H(${magicText(r)})`],
        [
          has.operators && 2,
          () => r.word('null true false "" "7" -0 0.5 1e21 0x10 1_0 .5e1 (0/0) (-1) 2147483648 "x"'),
        ],
      );
    return r.choose(
      [4, () => `$L(${e()})`],
      [
        4,
        () =>
          `(${this.assignment(at, e(), r.word(has.operators ? "= = += -= *= /= %= **= <<= >>= >>>= &= |= ^= ||= &&= ??=" : "= = = -= ||= &&= ??="))})`,
      ],
      [1.5, () => `(${this.name(this.functions)} ${r.word("= = = &&=")} ${this.closure(at)})`],
      [has.patterns && 1.5, () => `(${this.pattern(outer, () => this.target(at)).join(" = ")})`],
      [4, () => this.name(this.functions) + (r.chance(0.1) ? "?." : "") + this.arguments(at)],
      [0.3, () => `${this.name(this.functions)}\`x\${$N()}\``],
      [2, () => `(${this.closure(outer)})${this.arguments(at)}`],
      [2.5, () => `$K(${r.chance(0.3) ? this.name(this.functions) : this.closure(outer)})`],
      [0.7, () => `(${this.closure(at)})`],
      [2, () => `(${e()} ${r.word("- - && || ?? , ===")} ${e()})`],
      [
        has.operators && 4,
        () => `($P(${e()}) ${r.word("+ - * / % ** << >> >>> & | ^ < <= > >= == != !==")} $P(${e()}))`,
      ],
      [has.operators && 1, () => `(${r.word("- + ! ~ void typeof")} ${e()})`],
      [1, () => `($N() & 1 ? ${e()} : ${e()})`],
      [1, () => `(${this.object(at)})${r.pick([".m?.($N())", "." + this.key(), "." + this.name()])}`],
      [0.5, () => `[${e()}, ${e()}][$N() & 1]`],
      [0.4, () => `[$N(), $N()].map(${this.closure(outer)})[1]`],
      [
        has.classes && 2,
        () =>
          `new ${r.chance(0.5) ? this.name(this.classes) : `(${this.class(outer, r.chance(0.6) ? this.name(this.classes) : "")})`}${this.arguments(at)}${r.pick([".m?.($N())", "." + this.key()])}`,
      ],
      [has.classes && 0.7, () => this.name(this.classes) + r.pick([".m?.($N())", "." + this.key()])],
      [
        has.this && 0.7,
        () => r.pick([`new ${this.name(this.functions)}`, `${this.name(this.functions)}.call`]) + this.arguments(at),
      ],
      [at.privates.length && at.hasThis && 0.5, () => `(${r.pick(at.privates)} in this)`],
      [
        has.generators && 1.5,
        () =>
          `$G(${r.chance(0.3) ? this.name(this.functions) : `(${this.function(outer, "", { ...this.flavor(), yields: true })})`}${this.arguments(at)})`,
      ],
      [at.yields && 4, () => (r.chance(0.8) ? `(yield ${e()})` : `(yield* [${e()}])`)],
      [at.awaits && 4, () => `(await ${e()})`],
      [!at.isStrict && 0.3, () => `delete ${has.undeclared && r.chance(0.3) ? "undeclared$" : this.name()}`],
      [
        has.arguments && at.hasArguments && 1,
        () =>
          r.pick([
            "$A(arguments)",
            "[...arguments][1]",
            "delete arguments[0]",
            "arguments[$N() & 1]",
            "[].slice.call(arguments)[0]",
            `($N(), ${this.name(this.functions)}.apply(null, arguments))`,
            ...(at.isStrict ? [] : ["arguments.callee"]),
          ]),
      ],
      [
        has.eval && !at.inText && 3,
        () => {
          const inner = this.inBlock(at, {
            inText: r.chance(0.8),
            labels: [],
            loops: [],
            passed: [],
            privates: [],
            isBody: true,
            returns: false,
            yields: false,
            awaits: false,
            breaks: false,
            continues: false,
            hasSuper: false,
          });
          const text = JSON.stringify(r.chance(0.5) ? this.value(inner) : this.statements(inner));
          return `eval(${r.chance(0.5) || text.includes("new.target") ? text : `$S(${text})`})`;
        },
      ],
    );
  }
  statements = (at: Place, least = 1, most = 3) => this.r.times(least, most, () => this.statement(at)).join(" ");
  block = (at: Place, more?: Partial<Place>) => `{ ${this.statements(this.inBlock(at, more))} }`;
  variables(at: Place, kind = this.r.word("var var let let const")) {
    const { r, has } = this;
    const one = () =>
      r.choose(
        [kind !== "const" && 1.5, () => this.declare(at, kind)],
        [3, () => `${this.declare(at, kind)} = ${this.number()}`],
        [3, () => this.pattern(at, () => this.declare(at, kind)).join(" = ")],
        [at.depth > 0 && 2, () => `${this.declare(at, kind, this.functions)} = ${this.closure(at)}`],
        [
          at.depth > 0 && has.classes && 0.5,
          () =>
            `${this.declare(at, kind, this.classes)} = ${this.class(at, r.chance(0.5) ? this.name(this.classes) : "")}`,
        ],
      );
    return `${kind} ${r.times(1, 2, one).join(", ")}`;
  }
  statement(at: Place): string {
    const { r, has } = this;
    return r.choose(
      [3, () => this.variables(at) + ";"],
      [
        at.depth > 0 && (at.isBody || has.blockFunctions) && 1.5,
        () => this.function(at, this.declare(at, at.isBody ? "var" : "let", this.functions)),
      ],
      [at.depth > 0 && has.classes && 0.7, () => this.class(at, this.declare(at, "let", this.classes))],
      [
        has.using && !at.inText && 0.7,
        () =>
          `${at.awaits && r.chance(0.5) ? "await " : ""}using ${this.declare(at, "const")} = $U(() => ${this.name()});`,
      ],
      [3, () => this.action(at)],
      [6, () => `try { ${this.action(at)} } catch ($e) { $E($e); }`],
    );
  }
  action(at: Place): string {
    const { r, has } = this;
    const e = (where = at) => this.value({ ...where, depth: Math.min(where.depth, 2) });
    const [test, label] = [`$N() % ${2 + r.below(2)}`, `l${this.#serial++}`];
    const head = this.inBlock(at, { depth: at.depth });
    const body = () =>
      this.block(head, { breaks: true, continues: true, labels: [...at.labels, label], loops: [...at.loops, label] });
    const labeled = (text: string) => (text.includes(label + ";") ? `${label}: ${text}` : text);
    const nests = at.depth > 0;
    return r.choose(
      [8, () => `$L(${this.value(at)});`],
      [3, () => `$L(${r.pick(this.all)});`],
      [2, () => this.assignment(at, e()) + ";"],
      [2, () => `$L(${this.name(this.functions)}${this.arguments(this.deeper(at, { depth: 0 }))});`],
      [at.returns && 0.5, () => `if (${test}) return ${e()};`],
      [0.2, () => `if (${test}) throw ${e()};`],
      [at.breaks && 1, () => `if (${test}) break;`],
      [at.continues && 1, () => `if (${test}) continue;`],
      [at.labels.length && 1, () => `if (${test}) break ${r.pick(at.labels)};`],
      [at.loops.length && 0.7, () => `if (${test}) continue ${r.pick(at.loops)};`],
      [nests && 2, () => labeled(this.block(at, { labels: [...at.labels, label] }))],
      [
        nests && 2,
        () =>
          `if (${r.chance(0.1) ? r.word("true false") : test}) ${this.block(at)}${r.chance(0.4) ? ` else ${this.block(at)}` : ""}`,
      ],
      [
        nests && !at.isStrict && has.blockFunctions && 0.2,
        () => `if (${test}) ${this.function(at, this.name(this.functions), { yields: false, awaits: false })}`,
      ],
      [
        nests && 2,
        () =>
          labeled(
            `for (${r.chance(0.85) ? this.variables(head) : e()}; ${r.chance(0.4) ? e(head) + ", " : ""}$T(); ${r.chance(0.7) ? e(head) : ""}) ${body()}`,
          ),
      ],
      [
        nests && 1.5,
        () => {
          const kind = r.pick(["var", "let", "const", ""]);
          const leaf = () => (kind ? this.declare(head, kind) : this.target(at));
          if (r.chance(0.3)) return labeled(`for (${kind} ${leaf()} in { p: ${e(head)}, q: 1 }) ${body()}`);
          const [target, value] = this.pattern(head, leaf);
          return labeled(
            `for ${at.awaits && r.chance(0.3) ? "await " : ""}(${kind} ${target} of [${value}, ${value.length < 60 ? value : ""}]) ${body()}`,
          );
        },
      ],
      [nests && 0.7, () => labeled(r.chance(0.5) ? `while ($T()) ${body()}` : `do ${body()} while ($T());`)],
      [
        nests && 1.2,
        () => {
          const inner = this.deeper(head, { breaks: true });
          const tests = r.shuffle(["case 0", "case 1", `case ${e(inner)}`, "default"]).slice(r.below(3));
          return `switch (${r.chance(0.3) ? e() + ", " : ""}${test}) { ${tests.map(text => `${text}: ${this.statements(inner, 0, 2)}`).join(" ")} }`;
        },
      ],
      [
        nests && 1.5,
        () => {
          const inner = this.deeper(head);
          const [target, value] = this.pattern(inner, () => this.declare(inner, "param"));
          return `try { ${this.statements(this.inBlock(at), 0, 1)} throw ${value}; } catch (${target}) { ${this.statements(inner)} }`;
        },
      ],
      [nests && 1, () => `try ${this.block(at)} finally ${this.block(at)}`],
      [
        nests && has.with && !at.isStrict && 3,
        () =>
          `with ($W(${this.object(this.deeper(at, { depth: 1 }))})) ${r.chance(0.8) ? this.block(at) : this.action(this.deeper(at))}`,
      ],
    );
  }
  /** Gives each name a value. */
  outermost = (taken = new Set<string>()) =>
    [
      ...this.values.map((name, n) => [name, `${this.r.word("var let")} ${name} = ${n + 1};`]),
      ...this.functions.map(name => [name, `function ${name}($x) { return $x; }`]),
      ...this.classes.map(name => [name, `var ${name} = $B;`]),
    ]
      .flatMap(([name, text]) => (taken.has(name) ? [] : text))
      .join(" ");
  /** The body of a function. */
  whole() {
    const at = this.inFunction(this.start(3 + this.r.below(2)));
    return `${this.outermost()} $L((function (${this.parameters(at)}) { ${this.statements(at, 2, 6)} }).call({}, $N(), void 0)); ${this.values.map(name => `$L(${name});`).join(" ")}`;
  }
}

/** One to a line. Every call and every turn of a loop takes a number, and those run out. */
export const helpers = (has: Partial<Features>) =>
  [
    has.marked && has.sloppy && "module.exports = {};",
    `var $log = "", $count = 0, $turns = 0, $kept = [];`,
    `function $N() { if (++$count > 300) throw "spent"; return $count; }`,
    `function $T() { return $N(), ++$turns % 3 > 0; }`,
    `function $show($v) { return typeof $v === "function" ? "function"${has.names ? ' + ":" + $v.name + $v.length' : ""} : $v instanceof Error ? $v.name${has.messages ? " + $v.message" : ""} : typeof $v === "object" && $v ? "object" : typeof $v === "string" ? (/[({:]|=>/.test($v) ? "text" : "'" + $v) : typeof $v === "symbol" ? "symbol" : $v === 0 && 1 / $v < 0 ? "-0" : "" + $v; }`,
    `function $L($v) { return ($log += $show($v) + " "), $v; }`,
    `function $E($v) { $log += "!" + $show($v) + " "; }`,
    `function $K($f) { return $kept.length < 20 && $kept.push($f), $count; }`,
    `function $P($v) { return $show($v) === "text" || typeof $v === "function" || (typeof $v === "object" && $v) ? 3 : $v; }`,
    `function $later() { for (var $n = 0, $end = $kept.length; $n < 2 * $end; $n++) try { var $f = $kept[$n % $end]; $L($f($N())); } catch ($e) { $E($e); } }`,
    `class $B { m($x) { return $x; } }`,
    has.magicText &&
      `function $H($s) { for (var $h = 0, $n = 0; $n < $s.length; $n++) $h = ($h * 31 + $s.charCodeAt($n)) % 99991; return $L($h); }`,
    has.arguments && `function $A($list) { $L($list[0]); $list[1] = $N(); return $K(() => $list[0]++); }`,
    has.generators &&
      `function $G($g) { $L($g.next().value); return $K(() => ($count % 5 ? $g.next($N()) : $g.return($N())).value); }`,
    has.using && `function $U($f) { return { [Symbol.dispose]() { $L($f()); } }; }`,
    has.with && `function $W($o) { return $K(() => { for (var $k in $o) $L($o[$k]); }), $o; }`,
    has.eval && `function $S($s) { return $count < 0 ? "" : $s; }`,
  ]
    .filter(Boolean)
    .map(line => line + " // kept\n")
    .join("");

const transpiler = new Bun.Transpiler({ loader: "js", target: "bun" });
export function isValidBody(body: string, isSloppy: boolean, isTop = false) {
  try {
    if (isTop && !isSloppy) parse(body, { ecmaVersion: "latest", sourceType: "module" });
    Function((isSloppy ? "" : '"use strict";') + body);
    transpiler.transformSync(
      (isTop ? body : `(function () {${body}\n})();`) + (isSloppy ? "\nmodule.exports = 0;" : "\nexport {};"),
    );
    return true;
  } catch {
    return false;
  }
}
export function until<T>(make: () => T, isGood: (made: T) => unknown) {
  for (;;) for (const made of [make()]) if (isGood(made)) return made;
}
const IGNORES_REJECTIONS = `process.on("unhandledRejection", () => {}); // kept\n`;

/** Each case is a function. An early one runs during the build, and leaves closures for run time. */
export function scopes(r: Random): Subject {
  const has = featuresOf(r);
  const mayBeClosed = r.chance(0.5);
  if (mayBeClosed)
    for (const name of ["with", "eval", "derived", "target", "using", "classes", "accessors", "this"] as const)
      has[name] &&= r.chance(0.15);
  const isValid = ({ body }: Files) => isValidBody(body, has.sloppy);
  const isInParts = !mayBeClosed && r.chance(0.3);
  const count = mayBeClosed ? 8 : isInParts ? 300 : 40;
  const isEarly = has.early && !has.async;
  const start = `$log = ""; $count = ${isEarly ? 0 : "process.argv.length"}; $turns = 0; $kept = []; try { $cases[$n](); } catch ($e) { $E($e); }`;
  return {
    cases: r.times(count, count, () =>
      until(
        () => ({ body: new Writer(r, has).whole() }),
        files => files.body.length < 4000 && isValid(files),
      ),
    ),
    isValid,
    runsRaw: true,
    modes: mayBeClosed ? ["closed"] : (isInParts ? "parts sealed profiled" : "open open dynamic linked").split(" "),
    note: (has.sloppy ? "sloppy" : "strict") + (isEarly ? " early" : ""),
    join: cases => ({
      [has.sloppy ? "main.cjs" : "main.mjs"]:
        `${helpers(has)}const $cases = [\n${cases.map(({ body }, n) => `function () { ${body.replaceAll("undeclared$", `undeclared${n}_`)}\n},\n`).join("")}];
${isEarly ? `const $states = $cases.map(($f, $n) => { ${start} return { $log, $count, $kept }; });` : ""}
${has.async ? IGNORES_REJECTIONS : ""}
function $run($n) {
  if ($n >= $cases.length) return;
  ${isEarly ? "({ $log, $count, $kept } = $states[$n]); $turns = 0;" : start}
  $later();
  const $next = () => (console.log("#" + $n, $log), $run($n + 1));
  ${has.async ? "setImmediate($next)" : "$next()"};
}
if (process.env.TRAINING) for (let $n = 0; $n < $cases.length; $n++) for (let $k = 0; $k < 300; $k++) { ${start} $later(); }
$run(+process.env.FROM || 0);\n`,
    }),
  };
}

/** The statements are those of a file, so the snapshot ends among them, and the outline of parts sees them. */
export function top(r: Random): Subject {
  const has = featuresOf(r);
  const { make, isValid } = topLevel(r, has);
  const text = make();
  // See "Known bugs" in README.md.
  const losesDeadZone = (text: string) =>
    treeOf(text)?.body.some(
      (s: any) =>
        /let|const/.test(s.kind) && (s.declarations[1] || !s.declarations[0].init || !s.declarations[0].id.name),
    );
  const cases = [{ [has.sloppy ? "main.cjs" : "main.mjs"]: text }];
  if (losesDeadZone(text)) return { cases, isValid, runsRaw: true, modes: ["linked", "linked", "minified"] };
  return {
    cases,
    isValid: files => isValid(files) && !losesDeadZone(Object.values(files)[0]),
    runsRaw: true,
    modes: "closed closed closed closed closed open open linked linked minified parts".split(" "),
  };
}
/** Many such files, which share their names. Bun's transpiler is no reference for them, so they are bundled first. */
export function bundles(r: Random): Subject {
  const has = { ...featuresOf(r), sloppy: false, eval: false, async: false, using: false };
  const { make, isValid } = topLevel(r, has);
  const [form, isSmall] = [r.word("imported required required commonjs"), r.chance(0.5)];
  const nameOf = (n: number) => `./m${n}.${form === "commonjs" ? "cjs" : "mjs"}`;
  const load = (_: Files, n: number) =>
    form === "imported"
      ? `import "${nameOf(n)}";`
      : `try { require("${nameOf(n)}"); } catch (e) { console.log("#${n}", e?.name); }`;
  return {
    cases: r.times(isSmall ? 2 : 100, isSmall ? 12 : 100, () => ({
      text: make().replace(/^class \S+ +\{/gm, "$& static { $P(); }"),
    })),
    isValid,
    modes: [isSmall ? "minified" : "unbundled"],
    note: form,
    join: cases => ({
      "main.mjs": cases.map(load).join("\n"),
      ...Object.fromEntries(
        cases.map(({ text }, n) => [
          nameOf(n),
          `"use strict"; ${text.replace("console.log($log)", `console.log("#${n}", $log)`)}${form === "commonjs" ? "exports.n = 1;" : "export {};"}`,
        ]),
      ),
    }),
  };
}
function topLevel(r: Random, has: Features) {
  const isValid = (files: Files) => isValidBody(Object.values(files)[0], has.sloppy, true);
  /** Few would get far otherwise. */
  function finishes(text: string) {
    try {
      return (
        require("node:vm").runInNewContext(
          `(function () { ${has.sloppy ? "" : '"use strict";'} ${text}\n})()`,
          { module: {}, process: { argv: [0, 0], on() {} }, console: { log() {} }, setImmediate() {} },
          { timeout: 1000 },
        ),
        true
      );
    } catch {}
  }
  function make() {
    const writer = new Writer(r, has, true);
    const at = writer.start(2 + r.below(2));
    const lines = r.times(5, 14, () => writer.statement(at));
    lines.splice(r.below(lines.length + 1), 0, "$count += process.argv.length;");
    return `${helpers(has)}${has.async ? IGNORES_REJECTIONS : ""}${writer.outermost(at.own)}\n${lines.join("\n")}\n$later(), ${has.async ? "setImmediate(() => console.log($log))" : "console.log($log)"}; // kept\n`;
  }
  return { make: () => until(make, text => isValid({ text }) && finishes(text)), isValid };
}
process.on("unhandledRejection", () => {});
