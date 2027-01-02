import { check, n } from "./subject.mjs";

const commas = () => ",".repeat(n);
const half = () => {
  const list = [];
  for (let k = 0; k <= n / 2; k++) list.push(1);
  return list;
};

check("split", () => commas().split(",").length);
check("split-limit", () => commas().split(",", 2 ** 31).length);
check("split-pair", () => (commas() + commas()).split(",,").length);
check("split-empty", () => commas().split("").length);
check("split-pattern", () => commas().split(/[,;]/).length);
check("split-group", () => commas().split(/(,)/).length);
check("match", () => commas().match(/,/g).length);
check("spread-text", () => [...commas()].length);
check("spread-bytes", () => [...new Uint8Array(n)].length);
check("spread-twice", () => {
  const list = half();
  return [...list, ...list].length;
});
check(
  "spread-steps",
  () =>
    [
      ...(function* () {
        for (let k = 0; k < n; k++) yield 1;
      })(),
    ].length,
);
check("from-text", () => Array.from(commas()).length);
check("from-bytes", () => Array.from(new Uint8Array(n)).length);
check("from-length", () => Array.from({ length: n }).length);
check("flat", () => {
  const list = half();
  return [list, list].flat().length;
});
check("parse", () => JSON.parse("[" + "0,".repeat(n) + "0]").length);
