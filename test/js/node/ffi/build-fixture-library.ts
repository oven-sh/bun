// `make build-ffi-tests` of Node.js: builds what the files of test/js/node/test/ffi load.
import { compileFixture } from "harness";
import { copyFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const sources = join(import.meta.dir, "../test/ffi/fixture_library");
const output = join(sources, "build", process.config.target_defaults.default_configuration);

const library = compileFixture(join(sources, "ffi_test_library.c"));
mkdirSync(output, { recursive: true });
// A running test may have mapped the file that is there.
const copy = join(output, `${process.pid}.tmp`);
copyFileSync(library, copy);
renameSync(copy, join(output, basename(library).replace(/^(ffi_test_library)[^.]*/, "$1")));
rmSync(dirname(library), { recursive: true });
