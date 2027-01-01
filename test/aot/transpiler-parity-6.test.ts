import { parity } from "./transpiler-parity-cases";

parity(["test/bundler/bundler_dynamic_import_dce.test.ts"], /dynamic_import_dce\/[A-E](?!.*Minify$)/);
