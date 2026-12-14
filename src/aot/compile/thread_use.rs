//! A program whose files use threads has none if all of that lies in code that the executable leaves out.

use super::bind_stage::lies_in_left_out_code;
use super::program_reach::{LeftOutCode, package_of};
use crate::diagnostic_codes::Code;
use crate::diagnostics::{Diagnostic, Diagnostics, ProgramView, Span};
use crate::load::sources::parsed_source;
use bun_sema::bind::{FnOwner, MemberOwner, Parent, PatParent};
use bun_sema::check::aot::FunctionRef;
use bun_sema::hir::ExprId;
use bun_sema::node::NodeData;
use bun_sema::program::{CodeView, FileId, Files};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum ThreadUse {
    None,
    /// By some file. Once the modules are bound: by code that is kept.
    Found,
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
    let uses = resolved()
        .flat_map(|(file, it)| it.uses_of_thread().iter().map(move |&node| (file, node)))
        .filter(|&(file, _)| storing.iter().all(|&it| package(it) != package(file)));
    let spans = uses.filter_map(|(file, node)| {
        let hir = files.hir(file);
        let span = Span::of_node(hir, file, node);
        let is_kept = !expression_of_use(files, file, node)
            .is_some_and(|it| is_left_out(files, left_out, file, it));
        let is_written =
            !hir.is_in_known_evaluation(span.start) && !hir.is_in_copied_factory(span.start);
        (is_kept && is_written).then_some(span)
    });
    // The program's own files come first, since a comment there can silence it.
    let (own, others): (Vec<Span>, Vec<Span>) = spans.partition(|it| package(it.file).is_empty());
    let span =
        (own.into_iter().chain(others)).find(|&it| !lies_in_left_out_code(files, left_out, it));
    if span.is_none() {
        return;
    }
    for &file in &storing {
        let path = view.sources.module_paths(file).display_path;
        let warning = Diagnostic::new(Code::DependencyTurnsThreadsOff, span, &[path]);
        diagnostics.add(Some(view), warning);
    }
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
