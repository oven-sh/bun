// A module in a blob is read by the name of the blob, or else by its type.
const show = m => typeof m.default + " " + JSON.stringify(m.default), fail = e => e.name;
const load = blob => import(URL.createObjectURL(blob)).then(show, fail);
const TEXTS = ["export default 1", "export default 1 as number", "export default typeof (() => <a/>)", '{"a":1}', "{a:1}", '{"a":1,/**/}', "a = 1"];
const TYPES = "text/javascript application/javascript application/javascript-jsx application/javascript-x application/typescript application/typescript-jsx text/typescript text/plain text/css " +
  "text/html text/x-foo application/json application/geo+json application/json5 application/jsonc application/toml application/octet-stream image/png text/javascript;charset=utf-8 text/yaml text/jsx application/javascript;charset=utf-8";
(async () => {
  for (const type of ["", ...TYPES.split(" ")]) console.log(type, "|", (await Promise.all(TEXTS.slice(0, 6).map(it => load(new Blob([it], { type }))))).join(" | "));
  for (const name of "a.js a.mjs a.cjs a.jsx a.ts a.tsx a.json a.jsonc a.json5 a.txt a.toml a.css a.xyz a.png a".split(" "))
    console.log(name, "|", (await Promise.all(TEXTS.slice(0, 4).map(it => load(new File([it], name, { type: "text/x-foo" }))))).join(" | "));
  console.log(require(URL.createObjectURL(new Blob(['{"a":1}'], { type: "application/json" }))));
  const w = new Worker(URL.createObjectURL(new Blob(["postMessage(1 as number)"], { type: "application/typescript" })));
  w.onmessage = e => (console.log("worker", e.data), w.terminate());
})();
