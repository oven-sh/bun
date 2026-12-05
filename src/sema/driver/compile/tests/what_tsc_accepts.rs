use super::support::{check_only, with_look_for_type_errors};

#[test]
fn a_script_of_the_project_declares_the_modules_that_it_names() {
    let list = "class List<T> {\n  first?: T;\n}\n";
    let shapes = "declare module \"shapes\" {\n  class Square {}\n}\n";
    let drawings = "declare module \"drawings\" {\n  import shapes = require(\"shapes\");\n  export var squares: List<shapes.Square>;\n}\n";
    let cases: [(String, &[u32]); 3] = [
        (format!("{list}{shapes}{drawings}"), &[]),
        (format!("{list}{drawings}"), &[2307]),
        (
            format!("{list}{shapes}{drawings}export {{}};\n"),
            &[2664, 2664, 2307],
        ),
    ];
    for (text, codes) in cases {
        with_look_for_type_errors(&[("main.ts", &text[..])], &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{text}");
        });
    }
}

#[test]
fn another_file_imports_the_module_that_a_script_of_the_project_declares() {
    let files = [
        (
            "main.ts",
            "import \"./declares\";\nimport { side } from \"shapes\";\nexport const twice: number = side;\n",
        ),
        (
            "declares.ts",
            "class Kept {}\nnew Kept();\ndeclare module \"shapes\" {\n  const side: number;\n}\n",
        ),
    ];
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [0; 0]);
    });
}

#[test]
fn a_union_that_lost_members_has_a_map_of_its_tags_only_where_tsc_makes_one() {
    for (second, third, codes) in [("c", "\"a\" | \"b\"", &[2339][..]), ("k", "\"a\"", &[])] {
        let text = format!(
            "enum E {{ Zero, One }}
type C1 = {{ kind: \"c\"; c1: number }}; type C2 = {{ kind: \"{second}\"; c2: number }}; type AB = {{ kind: {third} }};
type D = {{ kind: \"d\" }}; type Ee = {{ kind: \"e\" }}; type N1 = {{ kind: 1; one: number }}; type NE = {{ kind: E.One; other: string }};
type F = {{ kind: \"f\" }}; type G = {{ kind: \"g\" }}; type H = {{ kind: \"h\" }}; type I = {{ kind: \"i\" }}; type J = {{ kind: \"j\" }};
type U = C1 | C2 | AB | D | Ee | N1 | NE | F | G | H | I | J;
function read(x: U): number {{
  if (x.kind === \"d\") return 0;
  if (x.kind === \"e\") return 0;
  if (x.kind === 1) return x.one;
  return -1;
}}
export const answer = read({{ kind: 1, one: 5 }});
"
        );
        with_look_for_type_errors(&[("main.ts", &text[..])], &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{text}");
        });
    }
}

#[test]
fn what_is_required_out_of_a_data_file_is_its_value() {
    let cases: [(&str, &[u32]); 3] = [
        (
            "import list = require(\"./list.json\");\nexport const nothing: null = list;\n",
            &[],
        ),
        (
            "import list = require(\"./list.json\");\nexport const count: number = list;\n",
            &[2322],
        ),
        (
            "import * as all from \"./list.json\";\nexport const nothing: null = all.default;\n",
            &[],
        ),
    ];
    for (text, codes) in cases {
        let files = [("main.ts", text), ("list.json", "[1, 2]\n")];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{text}");
        });
    }
}

#[test]
fn the_check_of_a_build_takes_a_script_of_the_project_for_a_module() {
    let files = [
        (
            "main.ts",
            "/// <reference path=\"./declared.d.ts\" />\nclass Held {\n  own = 1;\n}\nenum Level {\n  Own = 4,\n}\nfunction show(level: Level): string {\n  return level + \" \" + Level[level];\n}\nconst all = [new Held().own, new Held().declared, show(Level.Own), show(3)];\n",
        ),
        (
            "declared.d.ts",
            "interface Held {\n  declared?: number;\n}\ndeclare enum Level {\n  One = 1,\n  Three = 3,\n}\n",
        ),
    ];
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        assert_eq!(check_only(program).codes(), [2339, 2345]);
    });
}

const WITH_JAVASCRIPT: &str = r#"{
    "compilerOptions": {
        "strict": true, "noLib": true, "types": [], "allowJs": true,
        "module": "preserve", "moduleResolution": "bundler"
    }
}"#;

fn codes_of_reader(untyped: (&str, &str), reader: &str) -> Vec<u32> {
    let files = [
        ("tsconfig.json", WITH_JAVASCRIPT),
        ("main.ts", reader),
        untyped,
    ];
    with_look_for_type_errors(&files, &["./main.ts"], |program| {
        check_only(program).codes()
    })
}

fn codes_of_reader_of_held(untyped: &str, reader: &str) -> Vec<u32> {
    let reader = format!("import {{ held }} from \"./lib.js\";\n{reader}");
    codes_of_reader(("lib.js", untyped), &reader)
}

const ONE_OF_TWO: &str = "export const held = [].length ? { a: 1 } : { b: 2 };\n";
const NARROWED: &str = "export const read = \"a\" in held ? held.b : held.a;\n";

// tsc 7.0.2 reports each of these.
#[test]
fn a_checked_file_is_held_to_the_names_of_an_untyped_literal_however_it_uses_them() {
    let uses: [(&str, u32); 19] = [
        ("export const read = held.b;\n", 2339),
        ("held.b = 1;\n", 2339),
        ("export const read = held[\"b\"];\n", 7053),
        ("export const read = (name: string) => held[name];\n", 7053),
        (
            "export const write = (name: string) => {\n  held[name] = 1;\n};\n",
            7053,
        ),
        ("for (const name in held) held[name];\n", 7053),
        ("export const { b } = held;\n", 2339),
        (
            "declare const name: string;\nexport const { [name]: read } = held;\n",
            2537,
        ),
        ("export const read = held!.b;\n", 2339),
        ("export const read = (held satisfies object).b;\n", 2339),
        (
            "declare function step(): void;\nexport const read = (step(), held).b;\n",
            2339,
        ),
        (
            "let copy = held;\nexport const read = (copy = held).b;\n",
            2339,
        ),
        (
            "export function read(this: typeof held) {\n  return this.b;\n}\n",
            2339,
        ),
        ("export const read = [held][0].b;\n", 2339),
        (
            "export const kept = held;\nexport type Read = (typeof held)[\"b\"];\n",
            2339,
        ),
        ("let copy = held;\ncopy = { a: 2, b: 3 };\n", 2353),
        ("let copy = held;\ncopy = { ...held, b: 3 };\n", 2353),
        (
            "export const kept = held;\nexport const read = <T extends typeof held>(of: T) => of.b;\n",
            2339,
        ),
        (
            "export const kept = held;\nexport const read = (of: typeof held & { c: number }) => of.b;\n",
            2339,
        ),
    ];
    for (reader, code) in uses {
        let codes = codes_of_reader_of_held("export const held = { a: 1 };\n", reader);
        assert_eq!(codes, [code], "{reader}");
    }
}

#[test]
fn a_checked_file_is_held_to_the_names_of_a_literal_that_an_untyped_file_widens_alone() {
    let places: [(&str, &str, &[u32]); 12] = [
        ("export let held = { a: 1 };\n", "held.b", &[2339]),
        (
            "export const held = { inner: { a: 1 } };\n",
            "held.inner.b",
            &[2339],
        ),
        (
            "export function held() {\n  return { a: 1 };\n}\n",
            "held().b",
            &[2339],
        ),
        (
            "export const held = () => ({ a: 1 });\n",
            "held().b",
            &[2339],
        ),
        ("export const held = (0, { a: 1 });\n", "held.b", &[2339]),
        (
            "export const held = {};\nheld.a = 1;\n",
            "[held.a, held.b]",
            &[2339],
        ),
        ("export const held = [{ a: 1 }];\n", "held[0].b", &[2339]),
        (
            "export const held = { rows: [{ a: 1 }] };\n",
            "held.rows[0].b",
            &[2339],
        ),
        (
            "export function held(options = { a: 1 }) {\n  return options;\n}\n",
            "[held().b, held({ a: 1, b: 2 })]",
            &[2339, 2353],
        ),
        (
            "export function held() {}\nheld.options = { a: 1 };\n",
            "held.options.b",
            &[2339],
        ),
        (
            "export class held {\n  field = { a: 1 };\n  static fixed = { a: 1 };\n  constructor() {\n    this.state = { a: 1 };\n  }\n}\n",
            "[new held().field.b, held.fixed.b, new held().state.b]",
            &[2339, 2339, 2339],
        ),
        // The literal has its own names under `light`, and those of the other under `current`.
        (
            "export class held {\n  constructor(first) {\n    this.light = { a: 1 };\n    this.dark = { b: 2 };\n    this.current = first ? this.dark : this.light;\n  }\n}\n",
            "new held(1).light.b",
            &[2339],
        ),
    ];
    for (untyped, read, codes) in places {
        let reader = format!("export const read = {read};\n");
        assert_eq!(
            codes_of_reader_of_held(untyped, &reader),
            codes,
            "{untyped}"
        );
    }
    let reader = "import held from \"./lib.js\";\nexport const read = held.b;\n";
    let default_export = ("lib.js", "export default { a: 1 };\n");
    assert_eq!(codes_of_reader(default_export, reader), [2339]);
    let reader = "import held from \"./lib.cjs\";\nexport const read = held.b;\n";
    let module_exports: [&str; 3] = [
        "module.exports = { a: 1 };\n",
        "var api = module.exports = { a: 1 };\napi.a = 2;\n",
        "exports = module.exports = { a: 1 };\n",
    ];
    for untyped in module_exports {
        assert_eq!(
            codes_of_reader(("lib.cjs", untyped), reader),
            [2339],
            "{untyped}"
        );
    }
    let reader =
        "import { held, other } from \"./lib.cjs\";\nexport const read = [held.b, other.b];\n";
    let exported_names = "exports.held = { a: 1 };\nmodule.exports.other = { a: 1 };\n";
    assert_eq!(
        codes_of_reader(("lib.cjs", exported_names), reader),
        [2339, 2339]
    );
}

// tsc 7.0.2 accepts each of these: it gives each literal of a union the names of the others, as `undefined`.
#[test]
fn a_checked_file_is_held_to_no_name_of_a_literal_that_tsc_widens_beside_others() {
    let inner =
        "const inner = held.inner;\nexport const read = \"a\" in inner ? inner.b : inner.a;\n";
    let cases: [(&str, &str); 39] = [
        (ONE_OF_TWO, NARROWED),
        (
            ONE_OF_TWO,
            "export function read(this: typeof held) {\n  return \"a\" in this ? this.b : this.a;\n}\n",
        ),
        (
            ONE_OF_TWO,
            "export const read = \"a\" in held ? (held satisfies object).b : 0;\n",
        ),
        (
            ONE_OF_TWO,
            "declare function step(): void;\nexport const read = \"a\" in held ? (step(), held).b : 0;\n",
        ),
        (
            ONE_OF_TWO,
            "let copy = held;\nexport const read = \"a\" in held ? (copy = held).b : 0;\n",
        ),
        (
            ONE_OF_TWO,
            "export const read = \"a\" in held! ? held!.b : 0;\n",
        ),
        (
            "export const held = [{ a: 1 }, { b: 2 }];\n",
            "export const read = \"a\" in held[0] ? held[0].b : 0;\n",
        ),
        (
            ONE_OF_TWO,
            "let last;\nlast = held;\nexport const read = \"a\" in last ? last.b : 0;\n",
        ),
        (
            "export const held = [].length ? { inner: { a: 1 }, x: 1 } : { inner: { b: 2 }, y: 2 };\n",
            "export function read() {\n  if (\"x\" in held) {\n    const { inner: { b } } = held;\n    return b;\n  }\n}\n",
        ),
        (
            ONE_OF_TWO,
            "let b;\nif (\"a\" in held) ({ b } = held);\nexport const read = b;\n",
        ),
        (
            "export const held = { mode: [].length ? { dev: 1 } : { prod: 2 } };\n",
            "export function read(from?: typeof held) {\n  if (!from) return 0;\n  return \"dev\" in from.mode ? from.mode.prod : from.mode.dev;\n}\n",
        ),
        (
            ONE_OF_TWO,
            "export const kept = held;\nexport const read = <T extends typeof held>(of: T) => of.b;\n",
        ),
        (
            "export const held = [].length ? { inner: { p: { q: 1 } }, x: 1 } : { inner: { p: { r: 3 } }, y: 2 };\n",
            "export const read = \"x\" in held ? held.inner.p.r : 0;\n",
        ),
        (
            "export const held = { inner: [].length ? { a: 1 } : { b: 2 } };\n",
            "export const read = \"a\" in held.inner ? held.inner.b : held.inner.a;\n",
        ),
        (
            "export const held = [].length ? { a: 1 } : [].length ? { b: 2 } : 0;\n",
            "export const read = typeof held === \"object\" && \"a\" in held ? held.b : 0;\n",
        ),
        (
            ONE_OF_TWO,
            "export function read() {\n  if (\"a\" in held) {\n    const { b } = held;\n    return b;\n  }\n}\n",
        ),
        (
            ONE_OF_TWO,
            "let copy = held;\ncopy = { a: 1 };\nexport const read = [copy.b, copy[\"b\"]];\n",
        ),
        (ONE_OF_TWO, "export const { a, b } = held;\n"),
        (
            "export const held = [].length ? { a: 1 } : null || { b: 2 };\n",
            NARROWED,
        ),
        (
            "function make(first) {\n  if (first) return { a: 1 };\n  return { b: 2 };\n}\nexport const held = make(1);\n",
            NARROWED,
        ),
        (
            "export const held = [{ a: 1 }, { b: 2 }];\n",
            "const each = held[0];\nexport const read = \"a\" in each ? each.b : each.a;\n",
        ),
        (
            "export const held = { inner: [].length ? { a: 1 } : { b: 2 } };\n",
            inner,
        ),
        (
            "export const held = [].length ? { inner: { a: 1 }, x: 1 } : { inner: { b: 2 }, y: 2 };\n",
            inner,
        ),
        (
            "export const held = { inner: { a: 1 }, ...([].length ? { inner: { b: 2 } } : {}) };\n",
            inner,
        ),
        (
            "const key = \"k\" + [].length;\nexport const held = { [key]: { a: 1 }, other: { b: 2 } };\n",
            "declare const key: string;\nconst each = held[key];\nexport const read = \"a\" in each ? each.b : each.a;\n",
        ),
        (
            "var both;\nif ([].length) {\n  var both = { a: 1 };\n} else {\n  var both = { b: 2 };\n}\nexport const held = both;\n",
            NARROWED,
        ),
        (
            "let both;\nif ([].length) both = { a: 1 };\nelse both = { b: 2 };\nexport const held = both;\n",
            NARROWED,
        ),
        (
            "const { one = { a: 1 } } = { one: [].length ? { b: 2 } : undefined };\nexport const held = one;\n",
            NARROWED,
        ),
        (
            "export class held {\n  constructor(first) {\n    if (first) this.state = { a: 1 };\n    else this.state = { b: 2 };\n  }\n}\n",
            "const state = new held(1).state;\nexport const read = \"a\" in state ? state.b : state.a;\n",
        ),
        (
            "export const held = [...[{ a: 1 }], ...[{ b: 2 }]][0];\n",
            NARROWED,
        ),
        (
            "export const held = ([].length ? [{ a: 1 }] : [{ b: 2 }])[0];\n",
            NARROWED,
        ),
        (
            "export const held = [[{ a: 1 }], [{ b: 2 }]][0][0];\n",
            NARROWED,
        ),
        (
            "export const held = [[{ a: 1 }][0], [{ b: 2 }][0]][0];\n",
            NARROWED,
        ),
        (
            "export const held = [].length ? { inner: { a: 1 } }.inner : { inner: { b: 2 } }.inner;\n",
            NARROWED,
        ),
        (
            "export const held = { ...{ inner: { a: 1 } }, ...([].length ? { inner: { b: 2 } } : {}) }.inner;\n",
            NARROWED,
        ),
        (
            "const mode = [].length ? \"dev\" : \"prod\";\nexport const held = { dev: { a: 1 }, prod: { b: 2 } }[mode];\n",
            NARROWED,
        ),
        (
            "export class held {\n  constructor(first) {\n    this.light = { a: 1 };\n    this.dark = { b: 2 };\n    this.current = first ? this.dark : this.light;\n  }\n}\n",
            "const current = new held(1).current;\nexport const read = \"a\" in current ? current.b : current.a;\n",
        ),
        (
            "let last;\nfor (last of [{ a: 1 }]) {\n}\nfor (last of [{ b: 2 }]) {\n}\nexport const held = last;\n",
            "export const read = held && \"a\" in held ? held.b : undefined;\n",
        ),
        (
            "let best;\nfor (const each of [1, 2]) {\n  for (const candidate of [{ low: best }, { high: best }]) best = candidate;\n}\nexport const held = best;\n",
            "export const read = held && \"low\" in held ? held.high : undefined;\n",
        ),
    ];
    for (untyped, reader) in cases {
        assert_eq!(
            codes_of_reader_of_held(untyped, reader),
            [0; 0],
            "{untyped}{reader}"
        );
    }
    let assigned_twice: [(&str, &str); 2] = [
        (
            "if ([].length) module.exports = { a: 1 };\nelse module.exports = { b: 2 };\n",
            "import held from \"./lib.cjs\";\n",
        ),
        (
            "if ([].length) exports.held = { a: 1 };\nelse exports.held = { b: 2 };\n",
            "import { held } from \"./lib.cjs\";\n",
        ),
    ];
    for (untyped, import) in assigned_twice {
        let reader = format!("{import}{NARROWED}");
        assert_eq!(
            codes_of_reader(("lib.cjs", untyped), &reader),
            [0; 0],
            "{untyped}"
        );
    }
}

// tsc 7.0.2 reports what is expected here: it widens what one type parameter is inferred from as one union.
#[test]
fn a_checked_file_reads_the_literals_that_one_type_parameter_is_inferred_from_as_tsc_does() {
    let generic = "export function pick<T>(...of: T[]): T {\n  return of[0];\n}\nexport function valueOf<T>(of: { [name: string]: T }): T {\n  return of.first;\n}\n";
    let narrowed = NARROWED.replace("held", "taken");
    let cases: [(&str, &str, &[u32]); 6] = [
        (
            "pick({ inner: { a: 1 } }.inner, { inner: { b: 2 } }.inner)",
            &narrowed,
            &[],
        ),
        ("pick(...[{ a: 1 }], ...[{ b: 2 }])", &narrowed, &[]),
        (
            "valueOf({ p: { inner: { a: 1 } }.inner, q: { inner: { b: 2 } }.inner })",
            &narrowed,
            &[],
        ),
        (
            "pick((both.first = { a: 1 }), (both.second = { b: 2 }))",
            &narrowed,
            &[],
        ),
        (
            "pick([{ a: 1 }], [{ b: 2 }])",
            "export const read = taken[0].c;\n",
            &[2339],
        ),
        (
            "pick({ inner: { a: 1 } }).inner",
            "export const read = taken.b;\n",
            &[2339],
        ),
    ];
    for (taken, reader, codes) in cases {
        let untyped = format!(
            "import {{ pick, valueOf }} from \"./generic\";\nfunction both() {{}}\nexport const taken = {taken};\n"
        );
        let reader = format!("import {{ taken }} from \"./lib.js\";\n{reader}");
        let files = [
            ("tsconfig.json", WITH_JAVASCRIPT),
            ("main.ts", &reader[..]),
            ("lib.js", &untyped[..]),
            ("generic.ts", generic),
        ];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{taken}");
        });
    }
}

// tsc 7.0.2 reports TS2339 or TS7053 for each: no literal of the union has the name, however the union is widened.
#[test]
fn a_name_that_no_literal_of_a_union_has_is_an_error() {
    let unions: [&str; 2] = [
        ONE_OF_TWO,
        "export const held = [].length ? { a: 1, b: 2 } : { a: 1 };\n",
    ];
    for untyped in unions {
        let codes = codes_of_reader_of_held(untyped, "export const read = held.c;\n");
        assert_eq!(codes, [2339], "{untyped}");
        let reader = "export const read = (name: string) => held[name];\n";
        assert_eq!(
            codes_of_reader_of_held(untyped, reader),
            [7053],
            "{untyped}"
        );
    }
}

// tsc 7.0.2 reports TS2339 for both reads. A build reads these like the literals of one conditional expression.
#[test]
fn a_name_that_some_literals_have_stops_no_build_where_they_are_declared_one_by_one() {
    let untyped =
        "const a = { a: 1 };\nconst b = { b: 2 };\nexport const held = [].length ? a : b;\n";
    let codes = codes_of_reader_of_held(untyped, "export const read = [held.a, held.b];\n");
    assert_eq!(codes, [0; 0]);
}

// tsc 7.0.2 accepts each of these. A stored literal does not say which union narrowing took it from.
#[test]
fn a_name_of_another_literal_is_an_error_once_what_narrowing_left_is_stored() {
    let readers: [&str; 4] = [
        "export function read() {\n  if (\"a\" in held) {\n    const one = held;\n    return one.b;\n  }\n}\n",
        "export function read() {\n  if (\"a\" in held) {\n    const box = { one: held };\n    return box.one.b;\n  }\n}\n",
        "function pick() {\n  if (\"a\" in held) return held;\n  throw 0;\n}\nexport const read = pick().b;\n",
        "function id<T>(of: T): T {\n  return of;\n}\nexport const read = \"a\" in held ? id(held).b : 0;\n",
    ];
    for reader in readers {
        assert_eq!(
            codes_of_reader_of_held(ONE_OF_TWO, reader),
            [2339],
            "{reader}"
        );
    }
}

// tsc 7.0.2 reports TS2339. A build does not look up what an assignment pattern reads.
#[test]
fn a_name_that_an_assignment_pattern_takes_stops_no_build() {
    let codes = codes_of_reader_of_held(
        "export const held = { a: 1 };\n",
        "let b;\n({ b } = held);\nexport const read = b;\n",
    );
    assert_eq!(codes, [0; 0]);
}

// tsc 7.0.2 reports TS2551 or TS2339 for each use of `ports`. The name is there when the program runs.
#[test]
fn a_name_stored_beside_the_literal_of_module_exports_stops_nothing() {
    let untyped = (
        "lib.cjs",
        "module.exports = { port: 1 };\nmodule.exports.ports = [1, 2];\n",
    );
    let reader = "import held from \"./lib.cjs\";\nexport const read = [held.port, held.ports, held[\"ports\"]];\nexport const { ports } = held;\nheld.ports = [];\n";
    assert_eq!(codes_of_reader(untyped, reader), [0; 0]);
    let reader = "import held from \"./lib.cjs\";\nexport const read = [held.portz, held.other];\n";
    assert_eq!(codes_of_reader(untyped, reader), [2551, 2339]);
    let reader = "import held from \"./lib.cjs\";\nexport const read = [held.port, held.ports];\n";
    let assigned: [&str; 3] = [
        "module.exports = exports = { port: 1 };\nexports.ports = [1, 2];\n",
        "const config = { port: 1 };\nmodule.exports = config;\nmodule.exports.ports = [1, 2];\n",
        "module.exports = [].length ? { port: 1 } : { port: 2, extra: 1 };\nmodule.exports.ports = [1, 2];\n",
    ];
    for untyped in assigned {
        assert_eq!(
            codes_of_reader(("lib.cjs", untyped), reader),
            [0; 0],
            "{untyped}"
        );
    }
    // Nothing runs a file that is imported for its types, and its literal has the names that tsc gives it.
    let reader =
        "import type held from \"./lib.cjs\";\nexport type Read = (typeof held)[\"ports\"];\n";
    assert_eq!(codes_of_reader(untyped, reader), [2339]);
}

// tsc 7.0.2 reports TS2322 for each: the list holds two types, and `either` has two names.
#[test]
fn a_literal_of_a_checked_file_with_another_name_is_no_untyped_literal() {
    let readers: [&str; 2] = [
        "declare const n: number;\nconst list = [held, { a: n, b: 2 }];\ntype Has<T> = T extends { b: number } ? true : false;\ndeclare const has: Has<(typeof list)[number]>;\nexport const read: false = has;\n",
        "declare const n: number;\nlet either: typeof held | { a: number; b: number } = held;\neither = { a: n, b: 2 };\nconst kept = either;\ntype Same<A, B> = [A] extends [B] ? ([B] extends [A] ? 1 : 2) : 3;\ndeclare const same: Same<typeof kept, { a: number; b: number }>;\nexport const read: 2 | 3 = same;\n",
    ];
    for reader in readers {
        let codes = codes_of_reader_of_held("export const held = { a: 1 };\n", reader);
        assert_eq!(codes, [2322], "{reader}");
    }
}

#[test]
fn the_tsconfig_of_the_file_that_reads_an_untyped_literal_decides() {
    let import = "import { held } from \"../lib.js\";\n";
    let without =
        r#"{ "extends": "../tsconfig.json", "compilerOptions": { "noImplicitAny": false } }"#;
    let with = r#"{ "extends": "../tsconfig.json", "compilerOptions": { "noImplicitAny": true } }"#;
    let loose = WITH_JAVASCRIPT.replace(
        "\"strict\": true",
        "\"strict\": true, \"noImplicitAny\": false",
    );
    // The directive is unused (TS2578) in the file that is not held to the names.
    let cases: [(&str, &str, &str, &[u32]); 2] = [
        (
            WITH_JAVASCRIPT,
            without,
            "// @ts-expect-error\nexport const read = held.b;\n",
            &[2578],
        ),
        (&loose, with, "export const read = held.b;\n", &[2339]),
    ];
    for (root, nested, reader, codes) in cases {
        let reader = format!("{import}{reader}");
        let files = [
            ("tsconfig.json", root),
            ("main.ts", "import \"./nested/reader\";\n"),
            ("lib.js", "export const held = { a: 1 };\n"),
            ("nested/tsconfig.json", nested),
            ("nested/reader.ts", &reader[..]),
        ];
        with_look_for_type_errors(&files, &["./main.ts"], |program| {
            assert_eq!(check_only(program).codes(), codes, "{nested}");
        });
    }
}
