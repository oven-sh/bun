//! A program whose files use threads has none if all of that lies in code that the executable leaves out.

use super::bind_stage::lies_in_left_out_code;
use super::program_reach::{LeftOutCode, package_of};
use crate::builtins::table::{self, BuiltinFlags, BuiltinId};
use crate::diagnostic_codes::Code;
use crate::diagnostics::{Diagnostic, Diagnostics, ProgramView, Span, range_of_node};
use crate::load::sources::{ParsedSource, parsed_source};
use bun_ast::Loader;
use bun_sema::bind::{
    Binding, CodeUnit, CommonJsVariable, FnOwner, MemberOwner, Parent, PatParent, SymbolId,
};
use bun_sema::check::aot::FunctionRef;
use bun_sema::hir::{ExprId, ExprKind, MemberKey, PatKind, PropKey, StmtId, StmtKind};
use bun_sema::node::NodeData;
use bun_sema::program::{CodeAnswer, CodeView, FileId, Files};

const CLASSES: [BuiltinId; 4] = [
    BuiltinId::Thread,
    BuiltinId::Lock,
    BuiltinId::Condition,
    BuiltinId::ThreadLocal,
];

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum ThreadUse {
    None,
    /// By some file. Once the modules are bound: by code that is kept.
    Found,
    /// See [`own_code_needs_thread_class`].
    FoundWithoutThread,
    AskedFor,
}

pub(super) fn warn_if_dependency_turns_threads_off(
    diagnostics: &mut Diagnostics,
    view: ProgramView<'_, '_>,
    left_out: &LeftOutCode,
) {
    let files = view.files();
    let package = |file| package_of(files.file_name(file));
    let resolved = || {
        let compiled = files.compiled_files().iter();
        compiled.filter_map(|&file| Some((file, &parsed_source(files, file)?.builtins)))
    };
    let storing: Vec<FileId> = resolved()
        .filter_map(|(file, it)| it.thread_globals().is_stored().then_some(file))
        .collect();
    if storing.is_empty() || storing.iter().any(|&file| package(file).is_empty()) {
        return;
    }
    let counts = |file| storing.iter().all(|&it| package(it) != package(file));
    let span = find_first_kept_use(files, left_out, BuiltinId::Thread, &counts);
    if span.is_none() {
        return;
    }
    for &file in &storing {
        let path = view.sources.module_paths(file).display_path;
        let warning = Diagnostic::new(Code::DependencyTurnsThreadsOff, span, &[path]);
        diagnostics.add(Some(view), warning);
    }
}

#[inline(never)]
#[optimize(size)]
pub(super) fn warn_if_class_needs_threads(
    diagnostics: &mut Diagnostics,
    view: ProgramView<'_, '_>,
    left_out: &LeftOutCode,
) {
    let files = view.files();
    let compiled = files.compiled_files();
    for &class in &CLASSES[1..] {
        let span = find_first_kept_use(files, left_out, class, &|it| {
            !may_test_for_threads(files, it)
        });
        let name = name_of(class);
        if span.is_some() && !compiled.iter().any(|&it| may_define_class(files, it, name)) {
            let warning = Diagnostic::new(Code::ClassNeedsThreads, span, &[name]);
            diagnostics.add(Some(view), warning);
        }
    }
}

/// The program's own code creates or extends a `Lock`, a `Condition` or a `ThreadLocal`, which could only throw without threads.
#[inline(never)]
#[optimize(size)]
pub(crate) fn own_code_needs_thread_class(files: &Files<'_>) -> bool {
    kept_code_needs_thread_class(files, &LeftOutCode::default())
}

#[inline(never)]
#[optimize(size)]
pub(super) fn kept_code_needs_thread_class(files: &Files<'_>, left_out: &LeftOutCode) -> bool {
    let counts =
        |it| package_of(files.file_name(it)).is_empty() && !may_test_for_threads(files, it);
    let is_used =
        |&class: &BuiltinId| find_first_kept_use(files, left_out, class, &counts).is_some();
    let may_have_own_class = |&file: &FileId| {
        may_define_unnamed_global(files, file)
            || (CLASSES.iter()).any(|&it| may_define_class(files, file, name_of(it)))
    };
    CLASSES[1..].iter().any(is_used) && !files.compiled_files().iter().any(may_have_own_class)
}

/// By a computed name, or by code that the build does not see.
#[optimize(size)]
fn may_define_unnamed_global(files: &Files<'_>, file: FileId) -> bool {
    let (Some(source), Some(compiled)) = (parsed_source(files, file), files.compiled(file)) else {
        return false;
    };
    let builtins = &source.builtins;
    let is_seen = |it: &CodeAnswer<'_>| {
        matches!(
            it,
            CodeAnswer::File(_) | CodeAnswer::HostModule(_) | CodeAnswer::Erased
        )
    };
    !builtins.thread_globals().stored_names().is_empty()
        || builtins.exposes_global_object()
        || builtins.global_object_may_be_looked_through()
        || builtins.mentions_evaluator()
        || builtins.may_call_unnamed_evaluator(files.hir(file))
        || builtins.loads_unknown_modules()
        || source.loader == Loader::Napi
        || !compiled.code_answers.iter().all(is_seen)
}

/// Only for the program's own files. It cannot tell which functions more than one thread calls.
#[inline(never)]
#[optimize(size)]
pub(super) fn warn_if_threads_share_last_index(
    diagnostics: &mut Diagnostics,
    view: ProgramView<'_, '_>,
    left_out: &LeftOutCode,
) {
    let files = view.files();
    if find_first_kept_use(files, left_out, BuiltinId::Thread, &|_| true).is_none() {
        return;
    }
    for &file in files.compiled_files() {
        if !package_of(files.file_name(file)).is_empty() {
            continue;
        }
        let (hir, bound) = (files.hir(file), files.bound(file));
        for variable in hir.var_decls.iter() {
            if let PatKind::Ident(name) = hir[variable.pat].kind
                && let Some(value) = variable.init.some()
                && let ExprKind::Regex { flags, .. } = hir[value].kind
                && bun_core::strings::index_of_any(files.atoms.bytes(flags), b"gy").is_some()
                && let Binding::Symbol(symbol) = bound.initialized_binding(variable.pat)
                && bound.symbol_scope(symbol) == bound.top_scope(hir, CodeUnit::File)
                && let span @ Some(_) = find_match_from_unset_index(files, left_out, file, symbol)
            {
                let name = files.atoms.bytes(name);
                let warning = Diagnostic::new(Code::ThreadsShareLastIndex, span, &[name]);
                diagnostics.add(Some(view), warning);
            }
        }
    }
}

/// The first `exec` or `test` of `regexp` in a function that is kept, unless the file stores to its `lastIndex`.
#[optimize(size)]
fn find_match_from_unset_index(
    files: &Files<'_>,
    left_out: &LeftOutCode,
    file: FileId,
    regexp: SymbolId,
) -> Option<Span> {
    let (hir, bound) = (files.hir(file), files.bound(file));
    let exprs = || (0..hir.exprs.len() as u32).map(ExprId);
    let is_in_function = |span: Span| {
        let holds = |node| {
            let (start, end) = range_of_node(hir, node);
            (start..end).contains(&span.start)
        };
        exprs().any(|it| {
            matches!(hir[it].kind, ExprKind::Fn(_) | ExprKind::Class(_))
                && holds(NodeData::Expr(it))
        }) || (0..hir.stmts.len() as u32).map(StmtId).any(|it| {
            matches!(hir[it].kind, StmtKind::Fn(_) | StmtKind::Class(_))
                && holds(NodeData::Stmt(it))
        })
    };
    let mut first = None;
    for member in exprs() {
        if let Some((object, MemberKey::Name(name))) = hir.member_key(member)
            && matches!(hir[object].kind, ExprKind::Ident(_))
            && bound.binding(object) == Binding::Symbol(regexp)
        {
            match files.atoms.bytes(name) {
                b"lastIndex" if bound.get_assignment_target(hir, member).is_some() => return None,
                b"exec" | b"test"
                    if first.is_none() && !is_left_out(files, left_out, file, member) =>
                {
                    first = Some(Span::of_node(hir, file, NodeData::Expr(member))).filter(|&it| {
                        is_in_function(it) && !lies_in_left_out_code(files, left_out, it)
                    });
                }
                _ => {}
            }
        }
    }
    first
}

fn name_of(class: BuiltinId) -> &'static [u8] {
    table::text_of_name(table::entry(class).name)
}

/// The file spells one of the classes in a string, or does anything with one but create or extend it.
#[optimize(size)]
fn may_test_for_threads(files: &Files<'_>, file: FileId) -> bool {
    let Some(ParsedSource { builtins, .. }) = parsed_source(files, file) else {
        return false;
    };
    let hir = files.hir(file);
    let spells_class = |expr: ExprId| match (hir[expr].kind, hir.member_key(expr)) {
        (ExprKind::Ident(name) | ExprKind::String(name), _)
        | (_, Some((_, MemberKey::Name(name)))) => CLASSES
            .iter()
            .any(|&it| name_of(it) == files.atoms.bytes(name)),
        _ => false,
    };
    let mentions = builtins.mentions_that_observe_threads().iter();
    let uses = builtins.uses_of_thread_classes().iter();
    mentions.filter(|it| it.is_none_or(spells_class)).count()
        > uses.filter(|it| CLASSES[1..].contains(&it.1)).count()
        || (0..hir.exprs.len() as u32)
            .map(ExprId)
            .any(|it| matches!(hir[it].kind, ExprKind::String(_)) && spells_class(it))
}

/// A guess that errs towards yes, which leaves threads to the flag, without a warning.
#[optimize(size)]
fn may_define_class(files: &Files<'_>, file: FileId, class: &[u8]) -> bool {
    let Some(ParsedSource { builtins, .. }) = parsed_source(files, file) else {
        return false;
    };
    let (hir, bound) = (files.hir(file), files.bound(file));
    let name = files.atoms.intern(class);
    let has_global_object = (builtins.mentioned().iter())
        .any(|&it| table::has_flag(it, BuiltinFlags::IS_GLOBAL_OBJECT) || table::stubs_global(it));
    let is_exports = |object: ExprId| {
        matches!(hir[object].kind, ExprKind::Ident(_))
            && bound.binding(object) == Binding::CommonJs(CommonJsVariable::Exports)
    };
    let may_define = |expr| match hir.member_key(expr) {
        Some((object, key)) => {
            key == MemberKey::Name(name)
                && (has_global_object || !is_exports(object))
                && bound.get_assignment_target(hir, expr).is_some()
        }
        None => has_global_object && matches!(hir[expr].kind, ExprKind::String(it) if it == name),
    };
    builtins.thread_globals().stored_names().contains(&class)
        || (has_global_object && hir.props.iter().any(|it| it.key == PropKey::Name(name)))
        || (0..hir.exprs.len() as u32).map(ExprId).any(may_define)
}

/// The program's own files come first, since a comment there can silence a warning.
#[optimize(size)]
fn find_first_kept_use(
    files: &Files<'_>,
    left_out: &LeftOutCode,
    class: BuiltinId,
    counts: &dyn Fn(FileId) -> bool,
) -> Option<Span> {
    let mut in_package = None;
    for &file in files.compiled_files() {
        let source = parsed_source(files, file);
        for &(node, used) in source.map_or_default(|it| it.builtins.uses_of_thread_classes()) {
            let hir = files.hir(file);
            let span = Span::of_node(hir, file, node);
            if used != class
                || expression_of_use(files, file, node)
                    .is_some_and(|it| is_left_out(files, left_out, file, it))
                || hir.is_in_known_evaluation(span.start)
                || hir.is_in_copied_factory(span.start)
            {
                continue;
            }
            if !counts(file) {
                break;
            }
            if lies_in_left_out_code(files, left_out, span) {
                continue;
            }
            if package_of(files.file_name(file)).is_empty() {
                return Some(span);
            }
            in_package = in_package.or(Some(span));
            break;
        }
    }
    in_package
}

fn expression_of_use(files: &Files<'_>, file: FileId, mut node: NodeData) -> Option<ExprId> {
    loop {
        node = match node {
            NodeData::Expr(expression) => return expression.some(),
            NodeData::Pat(pattern) => match files.bound(file).pat_parent[pattern.idx()] {
                PatParent::Prop(outer, _) | PatParent::Elem(outer, _) => NodeData::Pat(outer),
                declaration => NodeData::Expr(declaration.initializer(files.hir(file))),
            },
            _ => return None,
        };
    }
}

pub(super) fn kept_code_can_observe_threads(files: &Files<'_>, left_out: &LeftOutCode) -> bool {
    files.compiled_files().iter().any(|&file| {
        let Some(source) = parsed_source(files, file) else {
            return false;
        };
        let is_kept = |mention: &Option<ExprId>| {
            mention.is_none_or(|expression| !is_left_out(files, left_out, file, expression))
        };
        left_out.files.binary_search(&file).is_err()
            && source
                .builtins
                .mentions_that_observe_threads()
                .iter()
                .any(is_kept)
    })
}

fn is_left_out(files: &Files<'_>, left_out: &LeftOutCode, file: FileId, mention: ExprId) -> bool {
    let (bound, declarations) = (files.bound(file), &left_out.declarations);
    // Of a declaration that is left out, the heritage of a class may still be checked, and an alias may be used.
    let mut is_in_body = false;
    let mut node = Parent::Expr(mention);
    loop {
        is_in_body |= matches!(node, Parent::FnBody(_) | Parent::MemberInit(_));
        node = match node {
            Parent::Stmt(it) if is_in_body && declarations.is_statement_left_out(file, it) => {
                return true;
            }
            Parent::VarInit(it) if is_in_body && declarations.is_declarator_left_out(file, it) => {
                return true;
            }
            Parent::FnBody(function)
                if left_out.functions.contains(&FunctionRef { file, function }) =>
            {
                return true;
            }
            Parent::Expr(expression) => bound.parent_of_expr(expression),
            Parent::Stmt(statement) => bound.parent_of_stmt(statement),
            Parent::VarInit(declarator) => Parent::Stmt(bound.var_stmt[declarator.idx()]),
            Parent::Case(case) => Parent::Stmt(bound.case_stmt[case.idx()]),
            Parent::Prop(property) => Parent::Expr(bound.prop_owner[property.idx()]),
            Parent::ParamDefault(parameter) => Parent::FnBody(bound.param_fn[parameter.idx()]),
            Parent::ClassExtends(class) => bound.class_owner[class.idx()].to_parent(),
            Parent::MemberInit(member) => match bound.member_owner[member.idx()] {
                MemberOwner::Class(class) if declarations.is_class_left_out(file, class) => {
                    return true;
                }
                MemberOwner::Class(class) => bound.class_owner[class.idx()].to_parent(),
                _ => return false,
            },
            Parent::FnBody(function) => match bound.fns[function.idx()].owner {
                FnOwner::Expr(expression) => Parent::Expr(expression),
                FnOwner::Stmt(statement) => Parent::Stmt(statement),
                FnOwner::Member(member) => Parent::MemberInit(member),
                FnOwner::None | FnOwner::Type(_) => return false,
            },
            _ => return false,
        };
    }
}
