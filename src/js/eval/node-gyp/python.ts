// The part of Python that .gyp files and their conditions are written in.

export type Value = string | number | Value[] | Dict;
export type Dict = { [key: string]: Value };
export type Variables = { [name: string]: Value | boolean };

/** The node-gyp package takes over. */
export class Unsupported extends Error {}
/** The node-gyp package would fail too. */
export class GypError extends Error {}

export const newDict = (): Dict => Object.create(null);
export const isDict = (value: unknown): value is Dict =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What `v("1.2")` returns. */
class Version {
  constructor(readonly parts: number[]) {}
}
type Result = Value | boolean | null | Version | Result[];
type Thunk = () => Result;
type Token = { kind: "string" | "number" | "name" | "symbol"; text: string };

const escapes: Record<string, string> = {
  "\n": "",
  "\\": "\\",
  "'": "'",
  '"': '"',
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

function unescape(text: string) {
  return text.replace(/\\(?:([0-7]{1,3})|x(..)|u(.{4})|U(.{8})|([^]))/g, (all, octal, x, u, U, other) => {
    if (other === "N") throw new Unsupported("a \\N{...} escape");
    if (other !== undefined) return escapes[other] ?? all;
    return String.fromCodePoint(octal !== undefined ? parseInt(octal, 8) : Number("0x" + (x ?? u ?? U)));
  });
}

function tokenize(source: string): Token[] {
  const token =
    /\s+|\\\n|#.*|([rRuU]?)("""|'''|"|')((?:\\[^]|[^\\])*?)\2|(\d+)(?![\w.])|([A-Za-z_]\w*)|([=!<>]=|[-+<>{}[\]():,.])/y;
  const tokens: Token[] = [];
  while (token.lastIndex < source.length) {
    const at = token.lastIndex;
    const match = token.exec(source);
    if (!match) throw new Unsupported(`the syntax at ${JSON.stringify(source.slice(at, at + 40))}`);
    const [, prefix, quote, string, number, name, symbol] = match;
    if (quote) tokens.push({ kind: "string", text: /r/i.test(prefix) ? string : unescape(string) });
    else if (number) tokens.push({ kind: "number", text: number });
    else if (name) tokens.push({ kind: "name", text: name });
    else if (symbol) tokens.push({ kind: "symbol", text: symbol });
  }
  return tokens;
}

export function isTruthy(value: Result | undefined) {
  if (Array.isArray(value)) return value.length > 0;
  if (isDict(value)) return Object.keys(value).length > 0;
  return !!value;
}

const isNumber = (value: Result) => typeof value === "number" || typeof value === "boolean";

function order(a: Result, b: Result): number {
  if (isNumber(a) && isNumber(b)) return Number(a) - Number(b);
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (a instanceof Version && b instanceof Version) {
    for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
      const difference = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  }
  throw new Unsupported(`ordering ${JSON.stringify(a)} and ${JSON.stringify(b)}`);
}

function equals(a: Result, b: Result): boolean {
  if ((isNumber(a) && isNumber(b)) || (a instanceof Version && b instanceof Version)) return order(a, b) === 0;
  return Bun.deepEquals(a, b);
}

function contains(container: Result, item: Result) {
  if (Array.isArray(container)) return container.some(it => equals(it, item));
  if (typeof container === "string" && typeof item === "string") return container.includes(item);
  throw new Unsupported(`looking for ${JSON.stringify(item)} in ${JSON.stringify(container)}`);
}

const comparisons: Record<string, (a: Result, b: Result) => boolean> = {
  "==": equals,
  "!=": (a, b) => !equals(a, b),
  "<": (a, b) => order(a, b) < 0,
  "<=": (a, b) => order(a, b) <= 0,
  ">": (a, b) => order(a, b) > 0,
  ">=": (a, b) => order(a, b) >= 0,
  "in": (a, b) => contains(b, a),
  "not in": (a, b) => !contains(b, a),
};

/** By name and number of arguments. */
const stringMethods: Record<string, (self: string, argument: string) => Result> = {
  "startswith/1": (self, prefix) => self.startsWith(prefix),
  "endswith/1": (self, suffix) => self.endsWith(suffix),
  "find/1": (self, part) => self.indexOf(part),
  "split/1": (self, separator) => self.split(separator),
  "lower/0": self => self.toLowerCase(),
};

const constants: Record<string, Result> = { True: true, False: false, None: null };

export function evaluate(source: string, variables: Variables, where: string): Result {
  const tokens = tokenize(source);
  let at = 0;

  const unexpected = () => new Unsupported(`the syntax at ${JSON.stringify(tokens[at]?.text ?? "the end")} ${where}`);
  const sees = (text: string, ahead = 0) => tokens[at + ahead]?.text === text && tokens[at + ahead].kind !== "string";
  const skips = (text: string) => sees(text) && ++at > 0;
  function expect(text: string) {
    if (!skips(text)) throw unexpected();
  }
  function until<T>(end: string, item: () => T) {
    const items: T[] = [];
    while (!skips(end)) {
      items.push(item());
      if (!sees(end)) expect(",");
    }
    return items;
  }

  function atom(): Thunk {
    const token = tokens[at];
    if (token?.kind === "string") {
      let text = "";
      while (tokens[at]?.kind === "string") text += tokens[at++].text;
      return () => text;
    }
    if (token?.kind === "number" && Number.isSafeInteger(Number(token.text))) {
      at++;
      return () => Number(token.text);
    }
    if (skips("[")) {
      const items = until("]", or);
      return () => items.map(item => item());
    }
    if (skips("(")) {
      const items = until(")", or);
      return items.length === 1 && !sees(",", -2) ? items[0] : () => items.map(item => item());
    }
    if (skips("{")) {
      const entries = until("}", () => [or(), expect(":"), or()] as const);
      return () => {
        const dict = newDict();
        for (const [key, , value] of entries) dict[String(key())] = value() as Value;
        return dict;
      };
    }
    if (token?.kind !== "name") throw unexpected();
    at++;
    const name = token.text;
    if (name === "v" && skips("(")) {
      const version = or();
      expect(")");
      return () => {
        const text = String(version());
        if (!/^\d+(\.\d+)*$/.test(text)) throw new Unsupported(`the version ${JSON.stringify(text)} ${where}`);
        return new Version(text.split(".").map(Number));
      };
    }
    if (Object.hasOwn(constants, name)) return () => constants[name];
    return () => {
      if (!(name in variables)) throw new GypError(`name '${name}' is not defined ${where}`);
      return variables[name];
    };
  }

  function postfix(): Thunk {
    let result = atom();
    while (true) {
      const self = result;
      if (skips("[")) {
        const index = or();
        expect("]");
        result = () => {
          const [list, i] = [self(), index()];
          const item =
            (Array.isArray(list) || typeof list === "string") && typeof i === "number" ? list.at(i) : undefined;
          if (item === undefined) throw new Unsupported(`the index ${JSON.stringify(i)} ${where}`);
          return item;
        };
      } else if (skips(".")) {
        const name = tokens[at++]?.text;
        expect("(");
        const args = until(")", or);
        result = () => {
          const values = [self(), ...args.map(arg => arg())];
          const method = stringMethods[`${name}/${args.length}`];
          if (!method || values.some(it => typeof it !== "string")) throw new Unsupported(`.${name}() ${where}`);
          return method(values[0] as string, values[1] as string);
        };
      } else {
        return result;
      }
    }
  }

  function negative(): Thunk {
    if (!skips("-")) return postfix();
    const operand = negative();
    return () => 0 - order(operand(), 0);
  }

  function sum(): Thunk {
    let result = negative();
    while (skips("+")) {
      const [left, right] = [result, negative()];
      result = () => {
        const [a, b] = [left(), right()];
        if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
        if (typeof a === "string" && typeof b === "string") return a + b;
        throw new Unsupported(`adding ${JSON.stringify(a)} and ${JSON.stringify(b)} ${where}`);
      };
    }
    return result;
  }

  function comparison(): Thunk {
    const left = sum();
    const operator = sees("not") && sees("in", 1) ? "not in" : Object.keys(comparisons).find(it => sees(it));
    if (operator === undefined) return left;
    at += operator === "not in" ? 2 : 1;
    const right = sum();
    return () => comparisons[operator](left(), right());
  }

  function not(): Thunk {
    if (!skips("not")) return comparison();
    const operand = not();
    return () => !isTruthy(operand());
  }

  function chain(keyword: string, operand: () => Thunk, stopsAt: boolean): Thunk {
    let result = operand();
    while (skips(keyword)) {
      const [left, right] = [result, operand()];
      result = () => {
        const value = left();
        return isTruthy(value) === stopsAt ? value : right();
      };
    }
    return result;
  }
  function or(): Thunk {
    return chain("or", () => chain("and", not, false), true);
  }

  const result = or();
  if (at < tokens.length) throw unexpected();
  return result();
}
