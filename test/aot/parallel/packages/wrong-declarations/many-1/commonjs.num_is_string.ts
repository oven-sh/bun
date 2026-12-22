import { num_is_string as V } from "lie_c";
const show = (v: unknown): string =>
  typeof v === "function"
    ? "fn:" + v.name
    : typeof v === "symbol"
      ? String(v)
      : typeof v === "bigint"
        ? v + "n"
        : v === undefined
          ? "undefined"
          : JSON.stringify(v, (k: string, x: unknown) =>
              typeof x === "function"
                ? "fn:" + x.name
                : typeof x === "bigint"
                  ? x + "n"
                  : x === undefined
                    ? "undef"
                    : x,
            );
const said = (e: any): string =>
  "THROWS " +
  (e && e.name) +
  (e && e.code ? " " + e.code : "") +
  (e && /\(bun compile/.test(String(e.message))
    ? " [--aot: " + String(e.message).split(" (bun")[0]!.slice(0, 110) + "]"
    : "");
const t = (name: string, f: () => unknown): void => {
  try {
    console.log(name, show(f()));
  } catch (e) {
    console.log(name, said(e));
  }
};
const ta = async (name: string, f: () => unknown): Promise<void> => {
  try {
    console.log(name, show(await f()));
  } catch (e) {
    console.log(name, said(e));
  }
};
const keys = (o: object): string =>
  Object.keys(o)
    .filter(k => k !== "__esModule")
    .sort()
    .join();
t("+", () => V + 1);
t("*", () => V * 2);
t("typeof", () => typeof V);
t("===", () => V === 5);
t("<", () => V < 10);
t("tpl", () => `${V}`);
t("|0", () => V | 0);
t("max", () => Math.max(V, 1));
const f = (x: number): number => x + 1;
t("f", () => f(V));
const a: number[] = [V];
t("arr", () => a[0]! + 1);
const o: { v: number } = { v: V };
t("field", () => o.v + 1);
let s = 0;
for (let i = 0; i < 3; i++) s += V;
t("loop", () => s);
t("toFixed", () => V.toFixed(1));
