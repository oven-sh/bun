// Cases of a few modules as the bundler joins them. They are loaded late, in cycles or not at all, and change what they export.

import { bundle, bundlerHelpers, choose, formsOf, type Random } from "./program";

/** M is the name of a module, E some value, N a namespace, and K a key. "p" and "q" are the variables of this module. */
const FORMS: Record<string, string[]> = {
  K: formsOf("p ¦ p ¦ p ¦ q ¦ q ¦ f ¦ default ¦ __esModule ¦ exports"),
  E: formsOf(`1 ¦ 0.5 ¦ "s" ¦ null ¦ true ¦ undefined ¦ zero ¦ late ? E : E ¦ { K: E } ¦ { K: E, K: E } ¦ [E] ¦ () => E ¦ function (x) { see§(this), see§(x); return E; } ¦ class { static K = E; }
    p ¦ q ¦ N ¦ N?.K ¦ N?.K ¦ N?.K?.K ¦ N?.f?.(E) ¦ { ...N } ¦ far.hide(E)`),
  /** In any module. */
  Z: formsOf(`see§(E) ¦ see§(N?.K) ¦ see§(N?.K) ¦ see§(N.K.K) ¦ see§(N.K(E)) ¦ see§(new (N.K)()) ¦ see§(N["K" + none]) ¦ see§({ ...N }.K) ¦ see§("K" in N) ¦ for (const x of Object.values(N)) see§(x) ¦ p = E ¦ q = E ¦ N.f(E)
    (x => («x.K = E|x.K = E|x.K.K = E|delete x.K|Object.setPrototypeOf(x, E)|Object.defineProperty(x, "K", { value: E })|Object.assign(x, E)|x.__lookupGetter__("K").call(E)|far.spoil(x)|far.walk(x)»))(N)
    if (late) { Z; } ¦ import(M).then(x => (see§(x.K), see§(x.default?.K)), () => {})`),
  /** In one of CommonJS. */
  C: formsOf(`exports.K = E ¦ exports.K = E ¦ «module.exports|this».K = E ¦ module.exports = E ¦ module.exports = { p, q, f } ¦ «module.exports = exports|exports|module» = E ¦ exports.f = f ¦ exports.f = x => { C; } ¦ if (late) { C; }
    Object.defineProperty(exports, "__esModule", { value: true }) ¦ Object.defineProperty(«exports|module», "K", { get() { return see§(this), E; }, enumerable: «true|false» }) ¦ see§(«exports|module.exports|module|this»?.K)
    far.«hide|spoil»(«module|exports») ¦ delete module.exports ¦ if (late) return ¦ arguments[«0|1»].K = E ¦ Object.setPrototypeOf(exports, E) ¦ for (const k in N) exports[k] = p`),
};
const EXPORTS = formsOf(
  `export default E ¦ export default function () { return p; } ¦ export * from M ¦ export * as exports from M ¦ export { p as default } from M ¦ export const exports = E ¦ export { q as "module.exports" }`,
);

export async function module(random: Random): Promise<string> {
  const { pick, chance, below } = random;
  const names = ["a", "b", "c"].slice(0, 1 + below(3)).map(name => `/${name}§.${pick(["cjs", "mjs", "js"])}`);
  function textOf(name: string, id: number) {
    const [isCommon, imports] = [name.endsWith(".cjs"), [] as string[]];
    const fill = (form: string, depth = 3): string =>
      choose(random, form).replace(/\b[KEZCMN]\b|(?<![.\w]|{ (?=\w as default))[pqf]\b/g, hole => {
        if (/[pqf]/.test(hole)) return `${/{ p, q, f }/.test(form) ? hole + ": " : ""}${hole}${id}_§`;
        if (hole === "M") return JSON.stringify(pick(names));
        if (hole === "N" && (isCommon || chance(0.6))) return fill("require(M)");
        if (hole === "N") return `n${id}${imports.push(fill(`import * as n${id}${imports.length + 1}_§ from M;`))}_§`;
        if (hole === "K") return pick(FORMS.K);
        const text = fill(pick(FORMS[hole].slice(0, depth > 0 ? undefined : 6)), depth - 1);
        return hole === "E" ? `(${text})` : text;
      });
    const some = (count: number, ...forms: string[]) =>
      Array.from({ length: count }, () => fill(pick(forms))).join("\n");
    const start = fill(
      `«let|var» p«| = 1| = { K: "s" }», q«| = null| = () => 1»; function f(x) { tick(); «p = x|q = x|see§(this)|Z»; return «p|q|E»; }\n`,
    );
    const body =
      name === "/main.js"
        ? `export function run§() {\n${some(7, "try { Z; } catch {}")}\n}`
        : isCommon
          ? some(
              2 + below(4),
              "try { C; } catch {}",
              "exports.K = «1|f|{ K: p }»;",
              "try { Z; } catch {}",
              "if (late) { C; }",
            )
          : `export { ${[..."pqf"].map(key => `${key}${id}_§ as ${key}`)} };\n${fill(pick(EXPORTS), 0)};\n${some(below(3), "try { Z; } catch {}", "if (late) { «Z|throw 0»; }", "p = «[]|0.5|f»;")}`;
    return `${imports.join(" ")} ${start}${body}`;
  }
  const files = Object.fromEntries(
    [...names, "/main.js"].map((name, id) => [name, textOf(name, id)].map(text => text.replaceAll("§", "X0X_"))),
  );
  const { rest } = await bundle(files).catch(() => ({}) as never);
  const text = rest
    ?.replace(/^export {[^]*|^\/\/.*/gm, "")
    .replace(/\n+/g, "\n")
    .replace(/(see|run)X0X_/g, "$1§")
    .replaceAll("X0X", "§");
  try {
    // What it does at the start must not end the program.
    new Function(`"use strict"; let fuel = 30, late, zero = 0, none = ""; const see0 = x => x, far = { hide: see0, spoil: see0, walk: see0 }, tick = () => { if (--fuel < 0) throw 0; };
      ${await bundlerHelpers()} ${text.replaceAll("§", "0")} if (fuel < 0) throw 0;`)();
    return text.trim();
  } catch {
    return "";
  }
}
