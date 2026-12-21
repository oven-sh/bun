// Node's modules keep their state under symbols and in bits. Both are constants of the system library, also in a module that imports them.

import { HIDDEN, type Node, type Var } from "./scope";

/** Calls that always give the same symbol. The build makes it. A second argument of "Symbol" says where it is declared. */
export const SYMBOL_CALL = /\b(?:Symbol\.for\(|(?:Symbol|__annotations\.symbol)\("(?!events")[^"\\]*", )"[^"\\]*"\)/g;
/** In front of such a call, it makes the key of that symbol, which no program can spell. */
export const OF_SYMBOL = `/*${HIDDEN}*/`;
export const isOfSymbol = (key: unknown) => typeof key === "string" && key.startsWith(OF_SYMBOL);
const WHOLE_CALL = new RegExp(`^${SYMBOL_CALL.source}(?![^])`);
export const isSymbolCall = (text: string) => WHOLE_CALL.test(text);

const isConstant = (text: string) => /^-?\d+$/.test(text) || isSymbolCall(text);
const listIn = (text: string) => text.split(/,(?! ")/).map(item => item.trim());

/** Gives each constant at the top of a transpiled module a declaration of its own. */
export function withPlainConstants(id: string, code: string) {
  return code
    .replace(/^((?:const | {2})(\w+)(?: =|:) Symbol\("[^"\\]*")(?=\)[;,]?$)/gm, `$1, "${id} $2"`)
    .replace(/^(const \w+ = )1 << (\d+);$/gm, (_, start, shift) => `${start}${1 << shift};`)
    .replace(/^const \[([\w, ]+)\] = \[([-\d, ]+)\];$/gm, (_, names, values) => {
      return `const ${listIn(names)
        .map((name, n) => `${name} = ${listIn(values)[n]}`)
        .join(";\nconst ")};`;
    });
}

function exportedConstants(code: string) {
  const declared = new Map(code.matchAll(/^const (\w+) = (.*);$/gm).map(([, name, value]) => [name, value]));
  const exported = /^module\.exports = \{([^{}]*)\};$/m.exec(code)?.[1] ?? "";
  const entries = listIn(exported).map(item => {
    const [, name, value = name] = /^(\w*)(?:: (.*))?/.exec(item)!;
    return [name, declared.get(value) ?? value] as const;
  });
  return new Map(entries.filter(([, value]) => isConstant(value)));
}
/** "codeOf" gives nothing for a module whose exports a program can change. */
export function withImportedConstants(code: string, codeOf: (id: string) => string | undefined) {
  return code.replace(/^const \{([\w\s,:]+)\} = (require\("([^"]+)"\));$/gm, (all, names: string, call, id) => {
    const constants = exportedConstants(codeOf(id) ?? "");
    let declarations = "";
    const rest = names.replace(/(\w+)(?:: (\w+))?,?/g, (item, name, local = name) =>
      constants.has(name) ? ((declarations += ` const ${local} = ${constants.get(name)};`), "") : item,
    );
    return declarations ? `const {${rest}} = ${call};${declarations}` : all;
  });
}

/** The value of each such constant of a module's body, as it is spelled. */
export function constantsIn(body: Node, textOf: (n: Node) => string) {
  const declarations: Node[] = body.body.body.flatMap((n: Node) => (n.kind === "const" ? n.declarations : []));
  return declarations
    .filter(({ id, init }) => id.v && isConstant(textOf(init)))
    .map(({ id, init }): [Var, string] => [id.v, textOf(init)]);
}
