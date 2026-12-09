# Code and data of others

This directory is part of Bun and under its licence, MIT. See `LICENSE.md` in the directory above. What that file says about a part of `src/` holds for what has been made of that part here.
Everything here that comes from elsewhere has been altered: it is translated into another language, and is not the original software.
Notices in Bun's source files, and heads of files that name an origin, are at the end of the file in `bun/src` or `engine/host/js/bun` that has been made of them. Some heads are missing. Other directories, and remarks that single functions follow Node.js, are covered by the tables alone.

Where it is in doubt whether something counts as derived, it is listed.

## By way of Bun

| where | from | which Bun has from | licence |
| --- | --- | --- | --- |
| `bun/src`, `bun/{cc,js,json,json5,toml,yaml,shell,glob,semver,sourcemap,cron,s3,valkey,test,text,util,...}`, `engine/host` | `src/**/*.rs`, `src/jsc/bindings` | | MIT |
| `bun/src/{js-parser,js-printer,ast,bundler,resolver,sourcemap}`, `bun/js` | the same crates | esbuild (Evan Wallace); one function after Go's `utf8.DecodeRune` (The Go Authors) | MIT; BSD-3-Clause |
| `bun/src/{css,css-jsc}` | `src/css` | Lightning CSS, Servo; tables of browsers from Can I use and MDN | MPL-2.0; CC-BY-4.0, CC0-1.0 |
| `bun/src/sema`, `runtime/cli/typescript-libs.ts` | `src/sema` | typescript-go, TypeScript and its `lib.*.d.ts` (Microsoft Corporation) | Apache-2.0 |
| `bun/src/{lint,format,react-compiler,text-diff}`, `text/lint-rule-pages.txt`, `engine/host/lint`, `bun/diff` | the same crates, `Lint*.cpp` | ESLint, typescript-eslint, oxc, Biome, Prettier, the React compiler, diff-match-patch, jsdiff and the others that `LICENSE.md` names | MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0 |
| `bun/src/lint/utils/array.ts` | `src/lint` | the order of comparisons of V8's sort, which follows Python's `listsort` | BSD-3-Clause, PSF-2.0 |
| `bun/src/{tar,archive,zip,http1,websocket,uws,hpack,dns,threading,collections,clap}`, `install/yarn-berry`, `bun/{net,http,websocket,dns}` | the same crates, `packages/bun-{usockets,uws}` | libarchive, Node.js, llhttp, picohttpparser, uSockets, uWebSockets, ls-hpack, c-ares, zap, Zig, rheia, zig-clap, Yarn | as in `LICENSE.md` and in these files |
| `bun/src/text/node-fallbacks`, `text/bake.*.js`, `text/runtime/bake` | what Bun's build bundles, which drops most notices | the polyfills that `LICENSE.md` names and what they depend on; base64-js, tiny-querystring, react-refresh and Metro (Meta Platforms, Inc. and affiliates), error-stack-parser, Next.js, rsc-html-stream, SvelteKit, page.js; ieee754 (Feross Aboukhadijeh, Fair Oaks Labs, Inc.); pako; parse-asn1, browserify-sign, inherits, minimalistic-assert; domain-browser | MIT; BSD-3-Clause; MIT and Zlib; ISC; Artistic-2.0 |
| single functions, rules and tables in `bun/src`, `bun/{glob,text,websocket}` and `lib/usual` | comments in Bun's sources name them, and most of these are here too | glob-match (Devon Govett, Stephen Gregoratto, shulaoda), fast-glob, zhp, zig-uuid, Vite, Rolldown, rust-cssparser, node-tar, npm-packlist, npm-normalize-package-bin, postgres.js, github-slugger, `@eslint/markdown`, `@eslint/json`, globals, javascript-globals, prop-types, language-tags, convert_case, natord, unicode-width, editorconfig-parser, acorn-jsx, prettier-plugin-jsdoc, eslint-plugin-perfectionist, wrap-ansi, slice-ansi, tmux, hash-prospector, Go's `slices`, the calendar of Howard Hinnant | each under its own: MIT, ISC, BSD-3-Clause, Apache-2.0, MPL-2.0, BlueOak-1.0.0, Unlicense or public domain |
| the table of terminals in `engine/host/js/bun/internal-tty.js`, `lib/usual/{terminal,styles,plain/tty-colors}.ts`, `bun/src/bun-core/output.ts` | `src/js/internal/tty.ts`, `src/bun_core` | dircolors, by way of Node.js | below |
| `bun/src/builtin-sources` | the declarations that Bun carries | `@types/node`, `undici-types`, `expect-type`, with their notices inside | MIT, Apache-2.0 |
| `bun/src/codegen/aot-*.ts` | tables that Bun's build makes of `Source/JavaScriptCore/aot` in oven-sh/WebKit | Oven, Inc. | BSD-2-Clause |
| `bun/src/model/rustc-hash.ts` | the crate rustc-hash 2.1.2 | The Rust Project Developers | MIT or Apache-2.0 |
| `engine/host/js/bun`, `lib/usual/plain`, parts of `engine/host/js` and `lib/usual`, `bun/cc/own/node_api.h.txt` | `src/js`, `src/runtime/napi` | Node.js (Joyent, Inc., Node.js contributors), readable-stream, SonicBoom, node-inspect-extracted, ws, node-fetch, better-sqlite3 (Joshua Wise), punycode.js (Mathias Bynens), pump (Mathias Buus), supports-color, wasi-js, wasmer-js, node-wasi, isomorphic-timers-promises, Vitest, undici, narwhal.js (Thomas Robinson), end-of-stream (Mathias Buus), ansi-regex, is-date-object, brace-expansion and balanced-match (Julian Gruber); color-support and minimatch (Isaac Z. Schlueter and contributors); fake-timers (Christian Johansen) | MIT; ISC, and BlueOak-1.0.0 for later versions of minimatch; BSD-3-Clause |
| `bun/icu`, `engine/builtins/temporal/lunar.ts` | `src/icu` | ICU4C; double-conversion (the V8 project authors), which is part of it | Unicode-3.0; BSD-3-Clause |
| `bun/zstd`, `bun/highway/{ladder,stages}` | `src/zstd` | zstd (Meta Platforms, Inc. and affiliates), taken under its BSD licence | BSD-3-Clause |
| `bun/{brotli,encoders,highway,lz}` | `src/{brotli,deflate,zlib}`, `highway_*.cpp` | Brotli (The Brotli Authors), libdeflate (Eric Biggers), zlib-ng | MIT, MIT, Zlib |
| `bun/zlib`, `bun/hash/checksums.ts` | `src/{zlib,deflate}` | zlib-ng and zlib (Jean-loup Gailly and Mark Adler), libdeflate | Zlib, MIT |
| `bun/image/jpeg` | `src/jpeg` | libjpeg-turbo (D. R. Commander, Viktor Szathmáry). This software is based in part on the work of the Independent JPEG Group. | BSD-3-Clause, IJG, Zlib |
| `bun/image/png` | `src/png` | libspng (Randy), stb_image (Sean Barrett) | BSD-2-Clause, MIT |
| `bun/image/webp` | `src/webp` | libwebp (Google Inc.), with its grant of patents | BSD-3-Clause |
| `bun/image/thumbhash.ts` | `src/runtime/image` | ThumbHash (Evan Wallace) | MIT |
| `bun/crypto/roots.txt` | the roots that Bun bundles | Mozilla's `certdata.txt` | MPL-2.0 |
| `bun/text/graphemes.ts`, `width-table.ts` | `stringWidth.cpp` | uucode, the data of Unicode | MIT, Unicode-3.0 |
| `bun/http/mime-types.txt` | `src/http_types` | IANA, mime-db (Jonathan Ong, Douglas Christopher Wilson) | MIT |
| URLPattern in `bun/src`, `bun/http/fields.ts`, `engine/web/{wire,clone}.ts`, `engine/host/js/webcrypto.js`, `engine/host/net/{headers,websocket,form,url}.ts` | `URLPattern.rs`, `src/jsc/bindings/{webcore,webcrypto}`: a translation, a list of names, numbers of tags, messages and the order of checks | WebKit (Apple Inc., Google Inc., Canon Inc., Igalia S.L. and others) | BSD-2-Clause, BSD-3-Clause |
| `bun/src/{md,semver,install,ini,test-schedule,node-path}`, `bun-core/ci-info`, `bun/{path,semver,test,util}`, the templates of `bun init` and `bun create` | the same crates | md4c, node-semver, npm, hosted-git-info, pnpm, Yarn, Jest, Vitest, Node.js, ci-info, minimatch, shadcn/ui | MIT, ISC, Artistic-2.0 |
| what macros of bitflags, enumset, enum-map, strum, thiserror, scopeguard and of Rust's library expand to, all over `bun/src`; ten lines in `bun-core/string/immutable.ts` | the crates that use them | their authors, The Rust Project Developers | MIT or Apache-2.0 |
| some thirty short descriptions of signals in `bun-core/global.ts`; the texts for `errno` in `bun/sys/messages.ts` and `bun-core` | `Global.rs`, `result.rs` | fish, glibc | GPL-2.0, LGPL-2.1, as far as these cover such phrases |
| the rules for stack traces in `engine/{error,trace,native-frames}.ts` | `ErrorStackTrace.cpp`, `CallSite*.cpp` | node-jsc | as in the heads of these files |
| histograms in `engine/host` and `lib/usual` | `src/histogram` | the layout of HdrHistogram (Gil Tene, Michael Barker) | CC0-1.0 or BSD-2-Clause |

## JavaScriptCore

The engine is not a translation of JavaScriptCore. It has its error messages, its names of built-ins, its order of properties, the form of its stack traces and the names of its inspector protocol.
In a few places it computes so that the same bits or the same calls come out: `Math.pow` and `Math.hypot` of more than two numbers in `lib/math.ts`, and the order in which `sort` compares.
JavaScriptCore is under LGPL-2.0-or-later and BSD-2-Clause, file by file (Apple Inc., Harri Porten and others). As far as these lines count as derived, those licences hold for them.

## Not by way of Bun

| where | what | licence |
| --- | --- | --- |
| `engine/unicode`, `bun/url/idna.ts`, `engine/builtins/string-case.ts`, `lib/usual/{intl-*,collation,clocks*}.txt`, and what `tools/icu-data.ts` adds to an executable | data of Unicode, CLDR and ICU; the tz database | Unicode-3.0; public domain |
| `bun/text/legacy.txt`, steps of streams, URLs, fetch and encodings | standards of the WHATWG (Apple, Google, Mozilla, Microsoft) | CC-BY-4.0, BSD-3-Clause as code |
| tables in `bun/{crypto,http2,http3,quic,brotli,zstd}` | RFCs (IETF Trust), FIPS and SEC | BSD-3-Clause as code components |
| names, numbers and sentences of errors in `bun/crypto`, `engine/host`, `bun/html`, `lib/usual` | as Bun prints them: BoringSSL and OpenSSL, libuv, nghttp2, zlib, lol-html (Cloudflare, Inc.), V8's public headers | Apache-2.0, ISC, OpenSSL, MIT, Zlib, BSD-3-Clause |
| `lib/decimal.ts` | Giulietti's Schubfach in the form of Drachennest (Alexander Bolz); the method of Eisel and Lemire | BSL-1.0; Apache-2.0 or MIT |
| `lib/math.ts` | the scheme of `exp`, `log` and `pow` in Arm's optimized routines, with tables that `tools/gen-math.ts` computes | MIT |
| `bun/simd/{utf8,base64}.ts` | methods and constants of Keiser, Muła and Lemire, as in simdutf and fastbase64 | Apache-2.0 or MIT, BSD-2-Clause |
| `bun/hash`, `bun/src/{hash,wyhash}`, `bench/wyhash.ts` | xxHash (Yann Collet), CityHash (Google, Inc.), rapidhash (Nicolas De Carli), wyhash, MurmurHash | BSD-2-Clause, MIT, MIT or BSD-2-Clause, Unlicense, public domain |
| `bun/crypto/{inverse,mlkem,mldsa}.ts` | published methods, whose best known code is in libsecp256k1 (Pieter Wuille) and in the reference code of Kyber and Dilithium | MIT; CC0-1.0 or Apache-2.0 |
| `bun/sqlite` | numbers, signatures and the protocol of locks of SQLite, whose source is not in this directory | public domain |
| `lib/usual/plain/{punycode,old-decorators}.ts` | messages of punycode.js (Mathias Bynens); helpers as in tslib (Microsoft Corporation) | MIT; 0BSD |
| `bench/{nbody,fannkuch,spectral,mandelbrot,trees-*}.ts` | tasks of the Computer Language Benchmarks Game (Brent Fulgham, Isaac Gouy) | BSD-3-Clause |
| `tests/js/{rounds,numbered-properties}.js` | the inner loops of jsbn | below |
| `tests/js/{shared-helpers,lowered-helpers}.js` | helpers of Babel (Sebastian McKenzie and other contributors), tslib, swc and esbuild | MIT, 0BSD, Apache-2.0 |
| single lines in `tests/js/{asked-again,foreseen-numbers,patterns-rewritten,brisk}.js` | bn.js (Fedor Indutny), zod (Colin McDonnell), the fluid solver of Oliver Hunt | MIT |
| numbers and layouts of system calls in `nucleus`, `lib`, `bun/sys` | the interface of Linux | facts of the interface, which its licence leaves free to use |

## Texts

The copyright is with those named above, or with the authors of the project where nobody is named. Licences that no head of a file states have not been checked against the projects. Apache-2.0 is in `packages/bun-usockets/LICENSE`. MPL-2.0 is at https://mozilla.org/MPL/2.0/, and the source form of what it covers is this directory. LGPL-2.0 is at https://www.gnu.org/licenses/old-licenses/lgpl-2.0.html, BlueOak-1.0.0 at https://blueoakcouncil.org/license/1.0.0, and the others at https://spdx.org/licenses/.

### MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### BSD-2-Clause and BSD-3-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. (BSD-3-Clause only) Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### ISC

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

### dircolors

Copyright (C) 1996-2016 Free Software Foundation, Inc. Copying and distribution of this file, with or without modification, are permitted provided the copyright notice and this notice are preserved.

### Zlib

This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.

### BSL-1.0

Permission is hereby granted, free of charge, to any person or organization obtaining a copy of the software and accompanying documentation covered by this license (the "Software") to use, reproduce, display, distribute, execute, and transmit the Software, and to prepare derivative works of the Software, and to permit third-parties to whom the Software is furnished to do so, all subject to the following:

The copyright notices in the Software and this entire statement, including the above license grant, this restriction and the following disclaimer, must be included in all copies of the Software, in whole or in part, and all derivative works of the Software, unless such copies or derivative works are solely in the form of machine-executable object code generated by a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### jsbn

```
Copyright (c) 2003-2005  Tom Wu
All Rights Reserved.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS-IS" AND WITHOUT WARRANTY OF ANY KIND, 
EXPRESS, IMPLIED OR OTHERWISE, INCLUDING WITHOUT LIMITATION, ANY 
WARRANTY OF MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE.  

IN NO EVENT SHALL TOM WU BE LIABLE FOR ANY SPECIAL, INCIDENTAL,
INDIRECT OR CONSEQUENTIAL DAMAGES OF ANY KIND, OR ANY DAMAGES WHATSOEVER
RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER OR NOT ADVISED OF
THE POSSIBILITY OF DAMAGE, AND ON ANY THEORY OF LIABILITY, ARISING OUT
OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

In addition, the following condition applies:

All redistributions must retain an intact copy of this copyright notice
and disclaimer.
```

### Unicode-3.0

```
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2023 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```
