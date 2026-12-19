use bstr::BStr;
use bun_sema::atom::Atom;
use bun_sema::hir::{ExprId, ExprKind, PatKind, PropId, PropKind, StmtKind};

use crate::compile::testing::{BUNDLED_LIBS, TestProject, default_settings, run_build};
use crate::load::ProjectId;
use crate::load::source_provider::WithoutServices;

struct Written {
    /// The variables and the exports at the start of the file, each object with what it holds.
    head: Vec<String>,
    /// What each store of a function or of a class stores to.
    targets_of_functions: Vec<String>,
    /// The properties of the file whose value is one of the two objects.
    properties: Vec<String>,
    /// The word of the file at the variable and at the name of each written export.
    places_of_exports: Vec<(String, String)>,
    /// The written variables that have no type.
    untyped: Vec<String>,
}

/// Loads `text` as the entry point of an executable, and lists what is written into its tree.
fn load(text: &str) -> Written {
    let mut project = TestProject::new(&[("main.js", text)], &default_settings());
    project.builds_executable = true;
    run_build(&project, BUNDLED_LIBS, &WithoutServices, |build| {
        build.with_loaded_projects(|_, loaded| {
            let files = loaded.project(ProjectId::Application).loaded.files();
            let file = files.by_path.get(&b"/project/main.js"[..]);
            let hir = files.hir(file.expect("the file is in the program"));
            let text_of = |name: Atom| BStr::new(files.atoms.bytes(name)).to_string();
            let is_written = |name: Atom| {
                let name = files.atoms.bytes(name);
                name.starts_with(b"%export") || name == b"%module"
            };
            let describe = |property: PropId| {
                let property = hir[property];
                let key = property.key.name().map(text_of).unwrap_or_default();
                match (property.kind, hir[property.value].kind) {
                    (PropKind::Getter, _) => format!("get {key}"),
                    (PropKind::Setter, _) => format!("set {key}"),
                    (PropKind::Init, ExprKind::Ident(value)) => {
                        format!("{key}: {}", text_of(value))
                    }
                    (PropKind::Shorthand, _) => format!("{{ {key} }}"),
                    _ => key,
                }
            };
            let word_at = |pos: u32| {
                let rest = hir.text.get(pos as usize..).unwrap_or_default();
                let end = rest.iter().position(|byte| !byte.is_ascii_alphanumeric());
                BStr::new(&rest[..end.unwrap_or(rest.len())]).to_string()
            };
            let (mut places_of_exports, mut untyped) = (Vec::new(), Vec::new());
            let mut head = Vec::new();
            for statement in hir.ids(hir.body) {
                match hir[statement].kind {
                    StmtKind::Var(declarations) => {
                        for declaration in declarations.iter() {
                            let declaration = hir[declaration];
                            let PatKind::Ident(name) = hir[declaration.pat].kind else {
                                continue;
                            };
                            if !is_written(name) {
                                continue;
                            }
                            head.push(format!("var {}", text_of(name)));
                            if declaration.ty.is_none() {
                                untyped.push(text_of(name));
                            }
                            if let Some(ExprKind::Object(properties)) =
                                declaration.init.some().map(|init| hir[init].kind)
                            {
                                head.extend(properties.iter().map(describe));
                            }
                        }
                    }
                    StmtKind::ExportNamed(export) if !hir[export].has_module_specifier => {
                        for item in hir[export].items.iter() {
                            let (local, exported) = (hir[item].local, hir[item].exported);
                            head.push(format!(
                                "export {} as {}",
                                text_of(local),
                                text_of(exported)
                            ));
                            let places = (word_at(hir[item].local_pos), word_at(hir[item].pos));
                            places_of_exports.push(places);
                        }
                    }
                    _ => {}
                }
            }
            let mut targets_of_functions = Vec::new();
            for expression in (0..hir.exprs.len() as u32).map(ExprId) {
                let ExprKind::Assign { target, value, .. } = hir[expression].kind else {
                    continue;
                };
                if !matches!(hir[value].kind, ExprKind::Fn(_) | ExprKind::Class(_)) {
                    continue;
                }
                targets_of_functions.push(match hir[target].kind {
                    ExprKind::Ident(name) => text_of(name),
                    ExprKind::Dot { obj, name, .. } => match hir[obj].kind {
                        ExprKind::Ident(object) => format!("{}.{}", text_of(object), text_of(name)),
                        _ => text_of(name),
                    },
                    _ => String::new(),
                });
            }
            let properties = (0..hir.props.len() as u32).map(PropId);
            let properties = properties.filter(|&property| {
                let value = hir[property].value.some().map(|value| hir[value].kind);
                matches!(value, Some(ExprKind::Ident(name)) if is_written(name))
            });
            Ok(Written {
                head,
                targets_of_functions,
                properties: properties.map(describe).collect(),
                places_of_exports,
                untyped,
            })
        })
    })
}

fn texts(list: &[&str]) -> Vec<String> {
    list.iter().map(|text| text.to_string()).collect()
}

#[test]
fn the_object_reads_and_stores_the_variables_of_the_names() {
    let written = load(
        "export let b = 2; exports.s = 1; Object.assign(exports, { s: 3 }); \
         console.log(module.id, exports.b);",
    );
    let head = [
        "var %export:s",
        "export %export:s as s",
        "var %exports",
        "get s",
        "set s",
        "get b",
        "var %module",
        "exports: %exports",
    ];
    assert_eq!(written.head, texts(&head));
    assert_eq!(written.properties, texts(&["exports: %exports"]));
}

#[test]
fn names_alone_need_no_object() {
    let written = load("export const a = 1; exports.s = a; module.exports.t = exports.s;");
    let head = [
        "var %export:s",
        "var %export:t",
        "export %export:s as s",
        "export %export:t as t",
    ];
    assert_eq!(written.head, texts(&head));
    assert_eq!(written.properties, texts(&[]));
}

#[test]
fn a_function_without_a_name_is_stored_through_the_object() {
    let written = load(
        "export const a = 1; exports.f = function () {}; exports.g = function g() {}; \
         exports.h = class {}; console.log(exports.f);",
    );
    let targets = ["%exports.f", "%export:g", "%exports.h"];
    assert_eq!(written.targets_of_functions, texts(&targets));
    let head = [
        "var %export:f",
        "var %export:g",
        "var %export:h",
        "export %export:f as f",
        "export %export:g as g",
        "export %export:h as h",
        "var %exports",
        "get f",
        "set f",
        "get g",
        "set g",
        "get h",
        "set h",
    ];
    assert_eq!(written.head, texts(&head));
}

#[test]
fn a_shorthand_property_keeps_its_name() {
    let written = load("export const a = 1; console.log({ exports, module });");
    let properties = ["exports: %exports", "module: %module", "exports: %exports"];
    assert_eq!(written.properties, texts(&properties));
}

#[test]
fn an_export_stands_where_the_file_spells_its_name_and_each_variable_has_a_type() {
    let mut written = load(
        "export const a = 1; if (a) { module.exports.t = a; } exports.s = a; \
         Object.assign(exports, { s: 3 }); console.log(module.id);",
    );
    written.places_of_exports.sort();
    let places = [("exports", "s"), ("module", "t")];
    let places = places.map(|(variable, name)| (variable.to_string(), name.to_string()));
    assert_eq!(written.places_of_exports, places);
    assert_eq!(written.untyped, texts(&[]));
}
