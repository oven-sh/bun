// A keyword with a `\\u` escape in every position where the parser can meet a word: a cross product of positions and
// keywords, checked by both `bun check` and TypeScript 7, which have to agree. No expected output is stored, because
// TypeScript is the oracle.
//
// TypeScript reports TS1260 where its parser moves past the keyword, and nothing where it makes a name of the word. So
// a position where the word is a name must stay free of the error, whatever the keyword is.
import { afterAll, expect, test } from "bun:test";
import { bunExe, isASAN, isDebug, tempDir } from "harness";
import { endChildren, longLimit } from "../children";
import { linesOf, tsc } from "./differential";

afterAll(endChildren);

const keywords =
  `break case catch class const continue debugger default delete do else enum export extends false finally for
function if import in instanceof new null return super switch this throw true try typeof var void while with
implements interface let package private protected public static yield
abstract accessor as asserts assert any async await boolean constructor declare get infer intrinsic is keyof module
namespace never out readonly require number object satisfies set string symbol type undefined unique unknown using
from global bigint override of defer source`.split(/\s+/);

// Name, extension and text. `%K%` is the keyword, and `\n` a line break.
const positions = String.raw`
e_ident_new	ts	new %K%();
e_asyncfnexpr_name	ts	export const v = async function %K%() {};
e_async_arrow1	ts	export const v = async %K% => 1;
e_label	ts	%K%: for (;;) { break %K%; }
e_importdot	ts	export const v = import.%K%;
b_gen_name	ts	function* %K%() {}
t_tparam_fn	ts	function f<%K%>() {}
t_typeof_qual_r	ts	declare const o: any;\nlet v: typeof o.%K%;
t_tuple_name_rest	ts	type A = [...%K%: number[]];
t_pred_decl	ts	function f(%K%: any): %K% is string { return true; }
t_asserts_is	ts	function f(x: any): asserts %K% is string {}
t_angle	ts	declare const o: any;\n<%K%>o;
t_heritage_ext_iq	ts	interface I extends N.%K% {}
m_import_default	ts	import %K% from "./zz_b";
m_import_type_default	ts	import type %K% from "./zz_b";
m_import_eq_rhs_r	ts	namespace N { export const x = 1; }\nimport a = N.%K%;
m_export_named	ts	const x = 1;\nexport { %K% };
m_attr_key_type	ts	let v: import("./zz_b", { with: { %K%: "json" } });
s_spec_name_word_name	ts	import { x %K% a } from "./zz_b";
s_export_word_star	ts	export %K% * from "./zz_b";
s_export_star_word	ts	export * %K% a from "./zz_b";
s_import_star_word	ts	import * %K% a from "./zz_b";
s_import_word_spec	ts	import a %K% "./zz_b";
s_export_word_ns	d.ts	export declare const x: number;\nexport %K% namespace A;
s_export_as_word	d.ts	export declare const x: number;\nexport as %K% A;
x_attr_ns_l	tsx	export const v = <a %K%:b="1" />;
k_stmt_paren_block	ts	%K% (o) {}
k_stmt_try_word	ts	try {} %K% {}
k_stmt_if_word	ts	if (o) {} %K% {}
k_stmt_do_word	ts	do {} %K% (o);
k_switch_case	ts	switch (o) { %K% 1: }
k_decl_word_using	ts	async function f() { %K% using a = o; }
k_for_of	ts	for (const a %K% o) {}
k_for_await	ts	async function f() { for %K% (const a of o) {} }
k_word_fn_expr	ts	(%K% function () {});
k_word_arrow1	ts	export const v = %K% a => 1;
k_word_enum	ts	%K% enum E {}
k_export_default_class	ts	export %K% class {}
k_import_type_attr_word	ts	let v: import("./zz_b", { %K%: { type: "json" } });
k_expr_accessor_obj_set	ts	export const v = { %K% a(b: number) {} };
k_expr_super_prop_word	ts	class B { m() {} }\nclass C extends B { m() { super.%K%(); } }
k_member_two_mods_r	ts	class C { %K% static a = 1; }
k_member_mod_block	ts	class C { %K% {} }
k_type_typeof_import	ts	let v: %K% import("./zz_b");
k_type_abstract_new	ts	let v: %K% new () => object;
k_type_infer_ext	ts	type A<T> = T extends (infer U %K% string)[] ? U : never;
k_type_mapped_in	ts	type A = { [P %K% string]: 1 };
k_type_mapped_as	ts	type A = { [P in string %K% P]: 1 };
k_type_mapped_ro	ts	type A = { %K% [P in string]: 1 };
k_type_mapped_plus_ro	ts	type A = { +%K% [P in string]: 1 };
k_type_pred_this_is	ts	class C { m(): this %K% C { return true; } }
k_type_asserts_a_word	ts	function f(a: any): asserts a %K% string {}
k_global_aug	ts	export {};\ndeclare %K% { var a: number; }
k_require	ts	import a = %K%("./zz_b");
z_decl_export_default_abstract	ts	export default abstract class %K% {}
z_heritage_iface_generic	ts	interface I extends %K%<number> {}
`
  .trim()
  .split("\n")
  .map(line => line.split("\t"));

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
    skipLibCheck: true,
    jsx: "preserve",
  },
});

// A debug build is 10 to 100 times slower, so it checks a sample, always the same one.
const every = isDebug || isASAN ? 25 : 1;

const escaped = (word: string) => `\\u${word.charCodeAt(0).toString(16).padStart(4, "0")}${word.slice(1)}`;

test.skipIf(!tsc)(
  "matches tsc on a keyword with an escape in every position",
  async () => {
    const files: Record<string, string> = { "tsconfig.json": tsconfig };
    let index = 0;
    for (const [name, extension, body] of positions) {
      for (const keyword of keywords) {
        if (index++ % every !== 0) continue;
        files[`${name}/zz_b.ts`] =
          "export const x = 1, y = 2;\nexport default 3;\nexport namespace N { export const x = 1; export type X = number; }\n";
        // The second escaped word makes the parser that recovers read the file.
        files[`${name}/${keyword}.${extension}`] =
          body.replaceAll("%K%", escaped(keyword)).replaceAll("\\n", "\n") + "\nvar \\u0067lobal: any;\n";
      }
    }
    using dir = tempDir("bun-check-differential-escaped-keywords", files);
    const root = String(dir);
    const [theirs, ours] = await Promise.all([
      linesOf([tsc!, "-p", ".", "--pretty", "false"], root, root),
      linesOf([bunExe(), "check"], root, root),
    ]);
    const byFile = (lines: string[]) => {
      const found = new Map<string, string[]>();
      for (const line of lines.filter(line => line.includes(": error TS"))) {
        const file = line.slice(0, line.indexOf("("));
        found.set(file, [...(found.get(file) ?? []), line].sort());
      }
      return found;
    };
    const [expected, actual] = [byFile(theirs), byFile(ours)];
    const different = [...new Set([...expected.keys(), ...actual.keys()])]
      .filter(file => !Bun.deepEquals(expected.get(file), actual.get(file)))
      .sort();
    // A syntax error in any file keeps TypeScript from checking types, so every line is from the parser.
    expect(theirs.length).toBeGreaterThan(Object.keys(files).length / 4);
    expect(different).toEqual([]);
  },
  longLimit,
);
