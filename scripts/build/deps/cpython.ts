/**
 * CPython — only `Lib/`, the part of the standard library that is written in
 * Python. It is embedded as it is. See src/codegen/pack-python-library.ts.
 */

import { join } from "node:path";
import type { Dependency } from "../source.ts";

const CPYTHON_COMMIT = "5e58eaad7c58df58dfa8ea549c87996e01dd1077"; // v3.15.2

// prettier-ignore
const LIBMPDEC = [
  "basearith", "constants", "context", "convolute", "crt", "difradix2", "fnt", "fourstep",
  "io", "mpalloc", "mpdecimal", "numbertheory", "sixstep", "transpose",
];

export const cpython: Dependency = {
  name: "cpython",

  source: () => ({
    kind: "github-archive",
    repo: "python/cpython",
    commit: CPYTHON_COMMIT,
  }),

  // The libraries that come with it. None of the interpreter is compiled.
  build: cfg => ({
    kind: "direct",
    sources: [
      ...["cn", "hk", "iso2022", "jp", "kr", "tw"].map(region => `Modules/cjkcodecs/_codecs_${region}.c`),
      ...["xcs", "xmlparse", "xmlrole", "xmltok"].map(name => `Modules/expat/${name}.c`),
      ...LIBMPDEC.map(name => `Modules/_decimal/libmpdec/${name}.c`),
    ],
    includes: [join(cfg.cwd, "src", "runtime", "python", "modules", "include"), "Modules/expat"],
    defines: { XML_POOR_ENTROPY: 1, XML_STATIC: 1, CONFIG_64: 1, ANSI: 1, HAVE_UINT128_T: 1 },
    cflags: ["-w"],
  }),

  provides: () => ({ libs: [], includes: [] }),
};
