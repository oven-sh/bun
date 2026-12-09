// What runs in place of a .wasm file. After Bun's src/js/wasi-runner.js
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";

const { WASM_CWD, WASM_ROOT_DIR, WASM_ENV_STR } = process.env;
const wasi = new WASI({
  args: process.argv.slice(1),
  env: WASM_ENV_STR ? JSON.parse(WASM_ENV_STR) : process.env,
  preopens: { ".": WASM_CWD || process.cwd(), "/": WASM_ROOT_DIR || "/" },
});
const wasm = await WebAssembly.compile(readFileSync(import.meta.path));
wasi.start(await WebAssembly.instantiate(wasm, wasi.getImports(wasm)));
process.reallyExit(0);
