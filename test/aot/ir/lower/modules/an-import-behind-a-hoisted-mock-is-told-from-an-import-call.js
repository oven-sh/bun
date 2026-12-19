// A test file loads its imports behind its hoisted mocks. Such a load takes no namespace for a thenable, and a written import() does.
// RUN: lower
// OPTIONS: runs-tests
// CHECK: = ImportDynamic {{*}}[isOfStatement]
// CHECK: = ImportModule {{*}}[isOfStatement]
// CHECK-LABEL: function {{*}}name="written"
// CHECK-NOT: isOfStatement
// CHECK: = ImportModule
// CHECK-NOT: isOfStatement
import { jest } from "bun:test";
import * as os from "node:os";
import * as common from "./imports/common.cjs";
jest.mock("node:path", () => ({}));
export function written() {
  return [import("node:os"), import("./imports/common.cjs")];
}
console.log(os, common);
