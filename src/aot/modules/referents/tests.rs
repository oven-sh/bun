use super::*;
use crate::builtins::{BuiltinName, RuntimeModule};
use crate::modules::BindInput;
use crate::modules::testing::{file_named, symbol_named, with_graph};
use bun_sema::bind::{
    BindingStability, NamespaceReferent, StaticReferent, UnknownReferent, symbol_referent,
};
use bun_sema::check::aot::ClassRef;
use bun_sema::hir::ClassId;
use bun_sema::program::Sym;

type Referent = StaticReferent<BuiltinId, ModuleRef>;

const UNLINKED_IMPORT: Referent = StaticReferent::Unknown(UnknownReferent::UnlinkedImport);
const CLASS_FILE: (&str, &str) = ("a.js", "export class A {}\n");

pub(in crate::modules) struct BoundProgram<'a, 'i, 's> {
    pub(in crate::modules) graph: &'a ModuleGraph,
    pub(in crate::modules) input: &'a BindInput<'i, 's>,
}

pub(in crate::modules) fn with_program(
    files: &[(&str, &str)],
    check: impl FnOnce(&BoundProgram<'_, '_, '_>),
) {
    with_graph(files, |graph, input| check(&BoundProgram { graph, input }));
}

impl<'s> BoundProgram<'_, '_, 's> {
    pub(in crate::modules) fn project(&self) -> LinkedProject<'_, 's> {
        LinkedProject {
            files: self.input.files,
            graph: self.graph,
            builtin_names: self.input.builtin_names,
            platform: self.input.platform,
            library: None,
            known_helpers: None,
            may_replace_evaluators: false,
            classes_passed_to_mixins: None,
        }
    }

    fn namespace(&self, name: &str) -> Referent {
        let module = ModuleRef::File(file_named(self.input, name));
        StaticReferent::Namespace(NamespaceReferent::Module(module))
    }

    fn first_class(&self, name: &str) -> Referent {
        StaticReferent::Class(ClassRef {
            file: file_named(self.input, name),
            class: ClassId(0),
        })
    }

    fn referent(&self, file: &str, local_name: &str) -> Referent {
        let file = file_named(self.input, file);
        let id = symbol_named(self.input, file, local_name);
        symbol_referent(&self.project(), Sym { file, id }).referent
    }

    fn builtin_name(&self, text: &str) -> BuiltinName {
        let atom = self.input.files.atoms.intern(text.as_bytes());
        let name = self.input.builtin_names.get(atom);
        name.expect("the table of built-ins has no such name")
    }
}

#[test]
fn imported_class_is_found_across_files() {
    let files = [
        (
            "main.ts",
            "import { A } from './a';\nconst used = A;\nconsole.log(used);\n",
        ),
        ("a.ts", "export class A {}\n"),
    ];
    with_program(&files, |program| {
        let class = program.first_class("a.ts");
        assert_eq!(program.referent("main.ts", "A"), class);
        assert_eq!(program.referent("main.ts", "used"), class);
    });
}

#[test]
fn namespace_member_class_is_found() {
    let main = "import * as ns from './a.js';\nconst used = ns.A;\nconsole.log(used);\n";
    with_program(&[("main.js", main), CLASS_FILE], |program| {
        assert_eq!(program.referent("main.js", "ns"), program.namespace("a.js"));
        assert_eq!(
            program.referent("main.js", "used"),
            program.first_class("a.js")
        );
    });
}

#[test]
fn re_exported_class_is_found() {
    let main = "
        import { A as named } from './named.js';
        import { A as star } from './star.js';
        import * as barrel from './named.js';
        const member = barrel.A;
        console.log(named, star, member);
    ";
    let files = [
        ("main.js", main),
        ("named.js", "export { A } from './a.js';\n"),
        ("star.js", "export * from './a.js';\n"),
        CLASS_FILE,
    ];
    with_program(&files, |program| {
        let class = program.first_class("a.js");
        for local_name in ["named", "star", "member"] {
            assert_eq!(
                program.referent("main.js", local_name),
                class,
                "{local_name}"
            );
        }
    });
}

#[test]
fn nested_namespace_member_is_found() {
    let main = "
        import * as outer from './outer.js';
        const used = outer.inner.A;
        console.log(used);
    ";
    let files = [
        ("main.js", main),
        ("outer.js", "export * as inner from './a.js';\n"),
        CLASS_FILE,
    ];
    with_program(&files, |program| {
        assert_eq!(
            program.referent("main.js", "used"),
            program.first_class("a.js")
        );
    });
}

#[test]
fn deferred_namespace_is_unknown() {
    let main = "
        import defer * as ns from './a.js';
        import * as holder from './holder.js';
        const used = ns.A;
        const indirect = holder.later.A;
        console.log(used, indirect);
    ";
    let holder = "import defer * as later from './a.js';\nexport { later };\n";
    let files = [("main.js", main), ("holder.js", holder), CLASS_FILE];
    with_program(&files, |program| {
        for local_name in ["ns", "used", "indirect"] {
            let referent = program.referent("main.js", local_name);
            assert_eq!(referent, UNLINKED_IMPORT, "{local_name}");
        }
        assert_eq!(
            program.referent("main.js", "holder"),
            program.namespace("holder.js")
        );
    });
}

#[test]
fn commonjs_import_names_what_the_file_stores_in_its_exports() {
    let main = "
        import { A, missing } from './legacy.cjs';
        import * as ns from './legacy.cjs';
        const member = ns.A;
        console.log(A, missing, member);
    ";
    let files = [("main.js", main), ("legacy.cjs", "exports.A = class {};\n")];
    with_program(&files, |program| {
        let found = program.referent("main.js", "A");
        assert!(matches!(found, StaticReferent::Class(_)), "{found:?}");
        let missing = program.referent("main.js", "missing");
        assert!(matches!(missing, StaticReferent::Unknown(_)), "{missing:?}");
        assert_eq!(program.referent("main.js", "member"), UNLINKED_IMPORT);
        assert_eq!(
            program.referent("main.js", "ns"),
            program.namespace("legacy.cjs")
        );
    });
}

#[test]
fn a_value_unless_the_exports_have_one_is_followed_in_the_body_of_a_wrapped_module() {
    let find = |object: &str, parameters: &str| {
        let main = format!(
            "var __commonJS = (cb, mod) => () => (mod || cb((mod = {{ exports: {{}} }}).exports, mod), mod.exports);
            var other = globalThis.other;
            var require_a = __commonJS(({parameters}) => {{
                var helper = {object} && {object}.helper || function (value) {{ return 1; }};
                module.exports = helper;
            }});
            var found = require_a();
            export {{}};"
        );
        let mut found = None;
        with_program(&[("main.mjs", main.as_str())], |program| {
            found = Some(program.referent("main.mjs", "found"));
        });
        found.unwrap()
    };
    for (object, parameters) in [("exports", "exports, module"), ("first", "first, module")] {
        let found = find(object, parameters);
        assert!(
            matches!(found, StaticReferent::Function(_)),
            "{object}: {found:?}"
        );
    }
    for object in ["module", "other", "somewhere"] {
        let found = find(object, "exports, module");
        assert!(
            matches!(found, StaticReferent::Unknown(_)),
            "{object}: {found:?}"
        );
    }
}

#[test]
fn exports_that_the_body_of_a_wrapped_module_stores_by_calls_are_found() {
    let find = |exports: &str, call: &str, member: &str| {
        let main = format!(
            "var __commonJS = (cb, mod) => () => (mod || cb((mod = {{ exports: {{}} }}).exports, mod), mod.exports);
            var require_tslib = __commonJS((exports, module) => {{
                var helper;
                (function (factory) {{
                    factory(createExporter(globalThis, createExporter({exports})));
                    function createExporter(exports, previous) {{
                        return function (id, v) {{ return exports[id] = previous ? previous(id, v) : v; }};
                    }}
                }})(function (exporter) {{
                    helper = function (value) {{ return 1; }};
                    {call}
                }});
            }});
            var tslib = require_tslib();
            var found = tslib.{member};
            export {{}};"
        );
        let mut found = None;
        with_program(&[("main.mjs", main.as_str())], |program| {
            found = Some(program.referent("main.mjs", "found"));
        });
        found.unwrap()
    };
    const CALL: &str = "exporter(\"helper\", helper);";
    for exports in ["module.exports", "exports"] {
        let found = find(exports, CALL, "helper");
        assert!(
            matches!(found, StaticReferent::Function(_)),
            "{exports}: {found:?}"
        );
    }
    for (exports, call, member) in [
        ("module.exports", CALL, "other"),
        ("somewhere", CALL, "helper"),
        ("module.exports", "", "helper"),
        (
            "module.exports",
            "exporter(\"helper\", helper); exporter(\"helper\", globalThis.other);",
            "helper",
        ),
        (
            "module.exports",
            "exporter(\"helper\", helper); exports.helper = globalThis.other;",
            "helper",
        ),
    ] {
        let found = find(exports, call, member);
        assert!(
            matches!(found, StaticReferent::Unknown(_)),
            "{exports}, {call}, {member}: {found:?}"
        );
    }
}

#[test]
fn uncompiled_code_import_is_unknown() {
    let main = "
        import { A } from 'https://example.com/a.js';
        import { A as indirect } from './barrel.js';
        console.log(A, indirect);
    ";
    let files = [
        ("main.js", main),
        (
            "barrel.js",
            "export { A } from 'https://example.com/a.js';\n",
        ),
    ];
    with_program(&files, |program| {
        assert_eq!(program.referent("main.js", "A"), UNLINKED_IMPORT);
        assert_eq!(program.referent("main.js", "indirect"), UNLINKED_IMPORT);
    });
}

#[test]
fn builtin_import_is_builtin() {
    let main = "
        import { EventEmitter } from 'node:events';
        import * as events from 'node:events';
        console.log(EventEmitter, events);
    ";
    with_program(&[("main.js", main)], |program| {
        let namespace = table::canonical_id(table::namespace_of(RuntimeModule::NodeEvents));
        let member = table::own_member(namespace, program.builtin_name("EventEmitter"));
        let member = member.expect("node:events lists EventEmitter");
        assert_eq!(
            program.referent("main.js", "EventEmitter"),
            StaticReferent::Builtin(table::canonical_id(member))
        );
        let module = ModuleRef::Runtime(RuntimeModule::NodeEvents);
        assert_eq!(
            program.referent("main.js", "events"),
            StaticReferent::Namespace(NamespaceReferent::Module(module))
        );
    });
}

#[test]
fn global_class_is_builtin() {
    let main = "const used = Map;\nconsole.log(used);\nexport {};\n";
    with_program(&[("main.js", main)], |program| {
        let global = table::global(program.builtin_name("Map"));
        let global = global.expect("Map is a global");
        let StaticReferent::Builtin(found) = program.referent("main.js", "used") else {
            panic!("a reference to a global class is a built-in");
        };
        assert_eq!(table::canonical_id(found), table::canonical_id(global));
    });
}

#[test]
fn absent_member_is_unknown() {
    let main = "import * as ns from './a.js';\nconst used = ns.Missing;\nconsole.log(used);\n";
    with_program(&[("main.js", main), CLASS_FILE], |program| {
        assert_eq!(program.referent("main.js", "used"), UNLINKED_IMPORT);
        assert!(program.graph.errors().is_empty());
    });
}

#[test]
fn store_in_dead_code_is_ignored() {
    let main = "
        let stable = class {};
        let replaced = class {};
        if (false) stable = null;
        if (globalThis.flag) replaced = null;
        console.log(stable, replaced);
        export {};
    ";
    with_program(&[("main.js", main)], |program| {
        assert_eq!(
            program.referent("main.js", "stable"),
            program.first_class("main.js")
        );
        let stored = UnknownReferent::UnstableBinding(BindingStability::Stored);
        assert_eq!(
            program.referent("main.js", "replaced"),
            StaticReferent::Unknown(stored)
        );
    });
}

#[test]
fn long_literal_answers_as_short_one() {
    let cases = [
        ("m: class {}, FILLER", Some(0)),
        ("FILLER m: class {}", Some(0)),
        ("m: class {}, FILLER m: class {}", Some(1)),
        ("m: class {}, m: class {}, FILLER", Some(1)),
        ("m: class {}, FILLER ...other", None),
        ("...other, FILLER m: class {}", Some(0)),
        ("m: class {}, FILLER [key]: 0", None),
        ("[key]: 0, FILLER m: class {}", Some(0)),
        ("m: class {}, FILLER get m() { return 0; }", None),
        ("get m() { return 0; }, FILLER m: class {}", Some(0)),
        ("m: class {}, FILLER set m(value) {}", None),
        ("m: class {}, ...other, FILLER n: class {}", None),
        ("n: class {}, FILLER", None),
    ];
    let many: String = (0..20)
        .map(|index| format!("f{index}: {index}, "))
        .collect();
    let mut wrong = Vec::new();
    for (literal, class) in cases {
        let referent_with = |filler: &str| {
            let literal = literal.replace("FILLER", filler);
            let main = format!(
                "const other = {{}}, key = String(1);\nconst table = {{ {literal} }};\nconst used = table.m;\nconsole.log(used, other, key);\nexport {{}};\n"
            );
            let mut found = None;
            with_program(&[("main.js", &main)], |program| {
                let referent = program.referent("main.js", "used");
                let file = file_named(program.input, "main.js");
                let expected = class.map(|class| ClassRef {
                    file,
                    class: ClassId(class),
                });
                let is_expected = match (referent, expected) {
                    (StaticReferent::Class(found), Some(expected)) => found == expected,
                    (StaticReferent::Unknown(_), None) => true,
                    _ => false,
                };
                found = Some((referent, is_expected));
            });
            found.unwrap()
        };
        let (short, long) = (referent_with(""), referent_with(&many));
        if short != long || !long.1 {
            wrong.push(literal);
        }
    }
    assert_eq!(wrong, Vec::<&str>::new());
}
