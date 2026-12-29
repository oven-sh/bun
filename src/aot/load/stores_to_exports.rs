//! `exports.name = value` in a file with `export` statements. With `--aot`, `exports` is the namespace of such a file, so
//! the name becomes one of its exports. `bun build` without `--aot` does not do this.

use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{Binding, BindingKind, Bound, CommonJsVariable, Parent};
use bun_sema::fold::Decisions;
use bun_sema::hir::{
    BinOp, Chain, Export, ExportId, ExportSpec, ExportSpecForm, ExprId, ExprKind, File,
    FileBuilder, Flags, PatKind, ResolutionMode, Span, StmtId, StmtKind, TextRange, TypeNodeId,
    UnOp, VarDecl, VarKind,
};
use bun_sema::resolve::TreeChange;
use bun_sema::session::Arena;
use bun_sort::SortByNumber;
use rustc_hash::{FxHashMap, FxHashSet};

use crate::load::react_compiler::module_items::finish_file;
use core::ops::Range;

/// No name in the text of a file begins with it.
const VARIABLE_PREFIX: &[u8] = b"%exports:";

struct Member {
    access: ExprId,
    name: Atom,
}

/// What a file does with `exports`, `module.exports` and `module`.
#[derive(Default)]
struct Uses {
    /// `exports.name`
    members: Vec<Member>,
    /// `typeof exports`, `typeof module` and `typeof module.exports`, with what each gives in other builds. What the
    /// first two guard exports nothing.
    checks: Vec<(ExprId, Atom)>,
    /// Where else the text has `exports` or `module`, sorted.
    used_at: Vec<u32>,
}

fn find_uses(hir: &File<'_>, bound: &Bound<'_>, decisions: &Decisions<'_>) -> Uses {
    let member_of = |object: ExprId| match bound.parent_of_expr(object) {
        Parent::Expr(access) => match hir[access].kind {
            ExprKind::Dot {
                obj,
                name,
                chain: Chain::No,
                ..
            } if obj == object => Some(Member { access, name }),
            _ => None,
        },
        _ => None,
    };
    let mut uses = Uses::default();
    for &(ident, binding) in bound.ident_bindings() {
        let object = match binding {
            Binding::CommonJs(CommonJsVariable::Exports) => Some(ident),
            Binding::CommonJs(CommonJsVariable::Module) => member_of(ident)
                .filter(|member| member.name == known::exports)
                .map(|member| member.access),
            _ => continue,
        };
        if decisions.is_dead_expr(ident) {
            continue;
        }
        uses.members.extend(object.and_then(member_of));
        let of_object = object
            .filter(|&it| it != ident)
            .map(|it| (it, known::object));
        let check_count = uses.checks.len();
        for (operand, answer) in [Some((ident, known::undefined)), of_object]
            .into_iter()
            .flatten()
        {
            if let Parent::Expr(check) = bound.parent_of_expr(operand)
                && matches!(
                    hir[check].kind,
                    ExprKind::Unary {
                        op: UnOp::Typeof,
                        ..
                    }
                )
            {
                uses.checks.push((check, answer));
            }
        }
        if uses.checks.len() == check_count {
            uses.used_at.push(hir[ident].pos);
        }
    }
    uses.used_at.sort_by_u32(|&at| at);
    uses
}

/// The names that the file stores to, in the order of the text, without those that it exports already.
fn find_stored_names(hir: &File<'_>, bound: &Bound<'_>, members: &[Member]) -> Vec<Atom> {
    let exports = bound.symbol(bound.file_symbol).exports;
    let is_deleted = |access: ExprId| {
        matches!(bound.parent_of_expr(access), Parent::Expr(parent)
            if matches!(hir[parent].kind, ExprKind::Unary { op: UnOp::Delete, .. }))
    };
    let deleted = members.iter().filter(|member| is_deleted(member.access));
    let mut left_out: FxHashSet<Atom> = deleted.map(|member| member.name).collect();
    left_out.insert(known::__proto__);
    let mut names: Vec<Atom> = Vec::new();
    for member in members {
        if bound.get_assignment_target(hir, member.access).is_some()
            && bound.lookup(exports, member.name).is_none()
            && left_out.insert(member.name)
        {
            names.push(member.name);
        }
    }
    names
}

/// `check` decides about code that uses `exports` or `module` itself, as in `if (check) exports.name = value`. Another
/// check, as in `const isCommonJs = () => check`, may guard any store of the file.
fn guards_uses(hir: &File<'_>, bound: &Bound<'_>, check: ExprId, used_at: &[u32]) -> bool {
    let mut tested = check;
    let mut left = check;
    let guarded = loop {
        match bound.parent_of_expr(tested) {
            Parent::Expr(parent) => match hir[parent].kind {
                ExprKind::Unary { .. } | ExprKind::Binary { .. } => {
                    left = std::mem::replace(&mut tested, parent);
                }
                ExprKind::Cond { test, .. } if test == tested => {
                    break hir[tested].end..hir[parent].end;
                }
                _ => return false,
            },
            Parent::Stmt(statement) => {
                let start = match hir[statement].kind {
                    StmtKind::If { .. } => hir[tested].end,
                    StmtKind::Expr(_) => hir[left].end,
                    _ => return false,
                };
                break start..hir[statement].loc.end;
            }
            _ => return false,
        }
    };
    has_any_in(used_at, guarded)
}

fn has_any_in(sorted: &[u32], range: Range<u32>) -> bool {
    let first = sorted.partition_point(|&at| at < range.start);
    sorted.get(first).is_some_and(|at| range.contains(at))
}

/// Where the text has a variable of the file, other than an import, or `exports` or `module`. Sorted.
fn find_own_variables(hir: &File<'_>, bound: &Bound<'_>) -> Vec<u32> {
    let exprs = (0..hir.exprs.len() as u32).map(ExprId);
    let idents = exprs.filter(|&it| matches!(hir[it].kind, ExprKind::Ident(_)));
    let own = idents.filter(|&it| match bound.binding(it) {
        Binding::Symbol(symbol) => bound.binding_kind(symbol) != BindingKind::Import,
        Binding::CommonJs(CommonJsVariable::Exports | CommonJsVariable::Module) => true,
        Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => false,
    });
    let mut found: Vec<u32> = own.map(|it| hir[it].pos).collect();
    found.sort_by_u32(|&at| at);
    found
}

/// The store runs with the file, if at all, and no `if` around it asks a variable of the file.
fn is_free_of_checks(
    hir: &File<'_>,
    bound: &Bound<'_>,
    access: ExprId,
    own_variables: &[u32],
) -> bool {
    let mut stored = access;
    let mut statement = loop {
        match bound.parent_of_expr(stored) {
            Parent::Expr(parent) => {
                match hir[parent].kind {
                    ExprKind::Assign { target, .. } if target == stored || stored != access => {}
                    ExprKind::Binary {
                        op: BinOp::Comma, ..
                    } if stored != access => {}
                    _ => return false,
                }
                stored = parent;
            }
            Parent::Stmt(statement) if matches!(hir[statement].kind, StmtKind::Expr(_)) => {
                break statement;
            }
            _ => return false,
        }
    };
    loop {
        match bound.parent_of_stmt(statement) {
            Parent::File => return true,
            Parent::Stmt(parent) => {
                match hir[parent].kind {
                    StmtKind::Block(_) | StmtKind::Try { .. } => {}
                    StmtKind::If { test, .. }
                        if !has_any_in(own_variables, hir[parent].start..hir[test].end) => {}
                    _ => return false,
                }
                statement = parent;
            }
            _ => return false,
        }
    }
}

/// `variable = class {}` gives the class a name, and `exports.name = class {}` does not.
fn keep_function_unnamed(file: &mut FileBuilder, assignment: ExprId) {
    let ExprKind::Assign { op, target, value } = file[assignment].kind else {
        return;
    };
    if !matches!(file[value].kind, ExprKind::Fn(_) | ExprKind::Class(_)) {
        return;
    }
    let (pos, end) = (file[value].pos, file[value].end);
    let zero = file.number(0.0);
    let zero = file.expr(ExprKind::Number(zero), pos, pos);
    let unnamed = ExprKind::Binary {
        op: BinOp::Comma,
        left: zero,
        right: value,
    };
    let value = file.expr(unnamed, pos, end);
    file[assignment].kind = ExprKind::Assign { op, target, value };
}

fn declare_variables(file: &mut FileBuilder, variables: &[(Atom, Atom)], at: u32) -> StmtId {
    let mut declarations = Vec::with_capacity(variables.len());
    for &(_, variable) in variables {
        declarations.push(VarDecl {
            pat: file.pat(PatKind::Ident(variable), at, at),
            ty: TypeNodeId::NONE,
            init: ExprId::NONE,
            kind: VarKind::Var,
            flags: Flags::empty(),
            loc: TextRange { pos: at, end: at },
        });
    }
    let declarations = StmtKind::Var(file.add_var_decls(&declarations));
    file.stmt(declarations, at)
}

fn export_variables(file: &mut FileBuilder, variables: &[(Atom, Atom)], at: u32) -> StmtId {
    let export = ExportId(file.exports.len() as u32);
    let start = file.export_specs.len() as u32;
    let specs = variables.iter().map(|&(exported, local)| ExportSpec {
        start: at,
        local,
        exported,
        pos: at,
        type_only: false,
        form: ExportSpecForm::InBraces,
        local_pos: at,
        end: at,
        export,
    });
    file.export_specs.extend(specs);
    file.exports.push(Export {
        spec: Atom::NONE,
        has_module_specifier: false,
        items: Span::new(start, variables.len() as u32),
        type_only: false,
        mode: ResolutionMode::default(),
        stmt: StmtId::NONE,
        attributes: ExprId::NONE,
    });
    file.stmt(StmtKind::ExportNamed(export), at)
}

pub(crate) fn export_stored_names<'s>(
    arena: &'s Arena,
    atoms: &Interner<'s>,
    hir: &mut File<'s>,
    bound: &Bound<'s>,
    decisions: &Decisions<'s>,
) -> TreeChange {
    if !hir.is_js()
        || hir.has_errors
        || hir.ran_out_of_stack
        || !bound.runtime.is_computed()
        || !bound.runtime.eval_scopes().is_empty()
    {
        return TreeChange::Unchanged;
    }
    let Uses {
        members,
        checks,
        used_at,
    } = find_uses(hir, bound, decisions);
    let mut names = find_stored_names(hir, bound, &members);
    if names.is_empty() {
        return TreeChange::Unchanged;
    }
    let may_guard_any_store = |&(check, answer): &(ExprId, Atom)| {
        answer == known::undefined && !guards_uses(hir, bound, check, &used_at)
    };
    if checks.iter().any(may_guard_any_store) {
        // An export made of a store that never runs would hide the one that an `export *` brings.
        let own_variables = find_own_variables(hir, bound);
        let stores = members.iter();
        let stores =
            stores.filter(|member| is_free_of_checks(hir, bound, member.access, &own_variables));
        let stored: FxHashSet<Atom> = stores.map(|member| member.name).collect();
        names.retain(|name| stored.contains(name));
        if names.is_empty() {
            return TreeChange::Unchanged;
        }
    } else if !checks.is_empty() {
        for (check, answer) in checks {
            hir[check].kind = ExprKind::String(answer);
        }
        return TreeChange::ChangedAndUnfinished;
    }
    let variables: Vec<(Atom, Atom)> = names
        .into_iter()
        .map(|name| {
            let variable = [VARIABLE_PREFIX, atoms.bytes(name)].concat();
            (name, atoms.intern(&variable))
        })
        .collect();
    let variable_of: FxHashMap<Atom, Atom> = variables.iter().copied().collect();
    let mut file = FileBuilder::from_file(hir);
    for member in members {
        let Some(&variable) = variable_of.get(&member.name) else {
            continue;
        };
        file[member.access].kind = ExprKind::Ident(variable);
        if let Parent::Expr(parent) = bound.parent_of_expr(member.access)
            && matches!(file[parent].kind, ExprKind::Assign { target, .. } if target == member.access)
        {
            keep_function_unnamed(&mut file, parent);
        }
    }
    let end = hir.written_text_end();
    let mut body: Vec<StmtId> = hir.ids(hir.body).collect();
    body.push(declare_variables(&mut file, &variables, end));
    body.push(export_variables(&mut file, &variables, end));
    file.body = file.list(&body);
    *hir = finish_file(file, arena, atoms);
    TreeChange::Changed
}

#[cfg(test)]
mod tests {
    use bstr::BStr;
    use bun_sema::atom::Atom;

    use crate::compile::testing::{default_settings, with_loaded_build, with_loaded_test_run};
    use crate::load::ProjectId;

    fn list_exports(name: &str, text: &str, is_test_run: bool) -> String {
        let files = [(name, text)];
        let list = |files: &bun_sema::program::Files<'_>| {
            let path = format!("/project/{name}");
            let file = files.by_path.get(path.as_bytes());
            let hir = files.hir(file.expect("the file is in the program"));
            let text_of = |name: Atom| BStr::new(files.atoms.bytes(name)).to_string();
            let specs = hir.export_specs.iter();
            let specs =
                specs.map(|it| format!("{} as {}", text_of(it.local), text_of(it.exported)));
            specs.collect::<Vec<String>>().join(", ")
        };
        match is_test_run {
            true => with_loaded_test_run(&files, &default_settings(), |_, loaded| {
                list(loaded.project(ProjectId::Application).loaded.files())
            }),
            false => with_loaded_build(&files, &default_settings(), |_, loaded| {
                list(loaded.project(ProjectId::Application).loaded.files())
            }),
        }
    }

    #[test]
    fn names_stored_on_exports_are_exported() {
        let rows = [
            ("if (a) exports.b = 1;", "%exports:b as b"),
            (
                "exports.b = 1; module.exports[\"c\"] = exports.b;",
                "%exports:b as b, %exports:c as c",
            ),
            (
                "function f() { [exports.b] = [1]; exports.c++; }",
                "%exports:b as b, %exports:c as c",
            ),
            ("exports.default = class {};", "%exports:default as default"),
            ("console.log(exports.b);", ""),
            ("exports.a = 2;", ""),
            ("exports.b = 1; delete exports.b;", ""),
            ("exports.__proto__ = null;", ""),
            ("if (typeof exports === 'object') exports.b = 1;", ""),
            (
                "if (typeof module.exports === 'object') module.exports.b = 1;",
                "%exports:b as b",
            ),
            (
                "if (a) exports.b = new Function('x', 'return x')(1);",
                "%exports:b as b",
            ),
            (
                "if (typeof exports === 'object' && a) exports.b = 1; exports.c = 1;",
                "%exports:c as c",
            ),
            (
                "typeof exports === 'object' && (exports.b = 1); exports.c = 1;",
                "%exports:c as c",
            ),
            (
                "typeof module === 'undefined' ? 0 : (exports.b = 1); exports.c = 1;",
                "%exports:c as c",
            ),
            (
                "const is = () => typeof exports === 'object'; if (is()) exports.b = 1;",
                "",
            ),
            (
                "function is() { return typeof module !== 'undefined' && !!module.exports; } if (is()) exports.b = 1;",
                "",
            ),
            (
                "let type = typeof exports; if (type === 'object') exports.b = 1;",
                "",
            ),
            (
                "function is() { if (typeof exports === 'object') return true; } if (is()) exports.b = 1;",
                "",
            ),
            (
                "const is = () => typeof exports === 'object' ? true : false; if (is()) exports.b = 1;",
                "",
            ),
            (
                "let is = false; if (typeof exports === 'object') is = true; if (is) exports.b = 1;",
                "",
            ),
            (
                "let is = false; typeof exports === 'object' && (is = true); if (is) exports.b = 1;",
                "",
            ),
            (
                "const is = () => typeof exports === 'object'; if (is()) exports.b = 1; exports.c = exports.d = 1;",
                "%exports:c as c, %exports:d as d",
            ),
            (
                "const is = () => typeof exports === 'object'; if (is()) exports.b = 1; a = exports.b; exports.c = exports.b;",
                "%exports:c as c",
            ),
            (
                "let is = false; typeof exports === 'object' && module.exports && (is = true); if (is) exports.b = 1;",
                "",
            ),
            (
                "const is = () => typeof exports === 'object'; if (!imported) { if (process.env.A) {} else exports.b = 1; }",
                "%exports:b as b",
            ),
            (
                "const is = () => typeof exports === 'object'; if (!imported) { if (is()) exports.b = 1; }",
                "",
            ),
            (
                "const is = () => typeof exports === 'object'; exports.b = 1, exports.c = 2; a = (0, exports.d);",
                "%exports:b as b, %exports:c as c",
            ),
            (
                "const is = () => typeof exports === 'object'; try { if (typeof require === 'function') exports.b = 1; } catch {}",
                "%exports:b as b",
            ),
            (
                "const size = () => typeof module.exports; exports.b = 1;",
                "%exports:b as b",
            ),
            ("{ const exports = {}; exports.b = 1; }", ""),
            ("exports.b = 1; eval(a);", ""),
        ];
        for (text, expected) in rows {
            let text = format!("import imported from 'node:fs'; export const a = 1; {text}");
            assert_eq!(list_exports("main.js", &text, false), expected, "{text}");
        }
    }

    #[test]
    fn other_files_keep_their_stores() {
        let text = "export const a = 1; if (a) exports.b = 1;";
        assert_eq!(list_exports("main.ts", text, false), "");
        assert_eq!(list_exports("main.test.js", text, true), "");
        assert_eq!(list_exports("main.js", "if (1) exports.b = 1;", false), "");
    }
}
