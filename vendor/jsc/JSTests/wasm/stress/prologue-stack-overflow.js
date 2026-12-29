//@ $skipModes << "wasm-eager-jettison".to_sym
// Bun: the mode jettisons optimized code at every collection, and this fork collects once between the warm-up and the first frames that overflow, so no overflow is found below an FTL caller. Upstream runs the mode.
import { test } from "./resources/prologue-stack-overflow.js";
import { test as testShapes } from "./resources/prologue-stack-overflow-shapes.js";
test();
testShapes();
