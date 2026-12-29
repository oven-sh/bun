#[cfg(test)]
mod tests;

use super::LinkedProject;
use crate::ir::{InParallel, collect_from_each};
use bun_sema::bind::{Binding, BindingKind, Decl, PatParent};
use bun_sema::check::aot::{ClassDeclaration, ClassRef, FunctionRef, NamedValue, NamedValues};
use bun_sema::hir::{ClassId, ExprId, ExprKind, File, Flags, FnBody, FnId, StmtId, StmtKind};
use bun_sema::program::{FileId, Files};
use bun_sema::util::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

type Parameter = (FunctionRef, u32);
type Passed = (Parameter, Option<ClassDeclaration>);

#[derive(Default)]
pub struct ClassesPassedToMixins {
    only_classes: FxHashMap<Parameter, ClassDeclaration>,
    files_referred_to: FxHashMap<FileId, Vec<FileId>>,
}

impl ClassesPassedToMixins {
    pub fn find(project: &LinkedProject<'_, '_>, in_parallel: InParallel<'_>) -> Self {
        let files = project.files;
        let compiled = files.compiled_files();
        let extended = collect_from_each(compiled, in_parallel, &|file, found| {
            found.extend(find_parameters_extended(files, file));
        });
        let extended: FxHashSet<Parameter> = extended.into_iter().collect();
        if extended.is_empty() {
            return ClassesPassedToMixins::default();
        }
        let passed = collect_from_each(compiled, in_parallel, &|file, found| {
            found.extend(find_classes_passed(project, &extended, file));
        });
        let mut known: FxHashMap<Parameter, Option<ClassDeclaration>> = FxHashMap::default();
        for (parameter, class) in passed {
            let only = known.entry(parameter).or_insert(class);
            if *only != class {
                *only = None;
            }
        }
        let mut found = ClassesPassedToMixins::default();
        for (parameter, class) in known {
            let Some(class) = class else {
                continue;
            };
            let file_of_class = match class {
                ClassDeclaration::Class(class) => class.file,
                ClassDeclaration::Function(function) => function.file,
            };
            let of_mixin = found.files_referred_to.entry(parameter.0.file);
            of_mixin.or_default().push(file_of_class);
            found.only_classes.insert(parameter, class);
        }
        found
    }

    pub fn only_class_passed(&self, function: FunctionRef, index: u32) -> Option<ClassDeclaration> {
        self.only_classes.get(&(function, index)).copied()
    }

    pub fn take_files_referred_to(&mut self) -> FxHashMap<FileId, Vec<FileId>> {
        core::mem::take(&mut self.files_referred_to)
    }
}

fn find_parameters_extended(files: &Files<'_>, file: FileId) -> SmallVec<[Parameter; 1]> {
    let (hir, bound) = (files.hir(file), files.bound(file));
    let mut found = SmallVec::new();
    for class in (0..hir.classes.len() as u32).map(ClassId) {
        let Some(heritage) = hir[class].extends.some() else {
            continue;
        };
        let heritage = hir.skip_type_assertions(heritage);
        let (ExprKind::Ident(_), Binding::Symbol(symbol)) =
            (hir[heritage].kind, bound.binding(heritage))
        else {
            continue;
        };
        if bound.binding_kind(symbol) != BindingKind::Parameter {
            continue;
        }
        let &[Decl::Param(pattern)] = bound.symbol(symbol).decls else {
            continue;
        };
        let PatParent::Param(parameter) = bound.pat_parent[pattern.idx()] else {
            continue;
        };
        let function = bound.param_fn[parameter.idx()];
        if function == FnId::NONE {
            continue;
        }
        if let Some(index) = hir[function].params.position_of(parameter.idx()) {
            found.push((FunctionRef { file, function }, index as u32));
        }
    }
    found
}

fn find_classes_passed(
    project: &LinkedProject<'_, '_>,
    extended: &FxHashSet<Parameter>,
    file: FileId,
) -> Vec<Passed> {
    let hir = project.files.hir(file);
    let decisions = &project.files.analysis(file).decisions;
    let mut found = Vec::new();
    for call in (0..hir.exprs.len() as u32).map(ExprId) {
        let ExprKind::Call(site) = hir[call].kind else {
            continue;
        };
        let site = &hir[site];
        let is_spread = |argument: ExprId| matches!(hir[argument].kind, ExprKind::Spread(_));
        let arguments = hir
            .ids(site.args)
            .take_while(|&argument| !is_spread(argument));
        if !arguments
            .clone()
            .any(|argument| may_be_class(hir, argument))
            || decisions.is_dead_expr(call)
        {
            continue;
        }
        let callee = hir.skip_type_assertions(site.callee);
        let Some(function) = find_function(project, file, callee) else {
            continue;
        };
        let is_seen_by_checker =
            function.file == file && !matches!(hir[callee].kind, ExprKind::Call(_));
        if is_seen_by_checker {
            continue;
        }
        for (argument, index) in arguments.zip(0u32..) {
            if extended.contains(&(function, index)) && may_be_class(hir, argument) {
                found.push(((function, index), find_class(project, file, argument)));
            }
        }
    }
    found
}

fn may_be_class(hir: &File<'_>, value: ExprId) -> bool {
    let value = hir.skip_type_assertions(value);
    matches!(hir[value].kind, ExprKind::Class(_) | ExprKind::Call(_))
        || is_path_of_names(hir, value)
}

fn is_path_of_names(hir: &File<'_>, value: ExprId) -> bool {
    let mut value = value;
    loop {
        value = hir.skip_type_assertions(value);
        match hir[value].kind {
            ExprKind::Ident(_) => return true,
            ExprKind::Dot { obj, .. } => value = obj,
            _ => return false,
        }
    }
}

fn find_function(
    project: &LinkedProject<'_, '_>,
    file: FileId,
    callee: ExprId,
) -> Option<FunctionRef> {
    let hir = project.files.hir(file);
    match hir[callee].kind {
        ExprKind::Call(site) => {
            let maker = hir.skip_type_assertions(hir[site].callee);
            let maker = find_named_function(project, file, maker)?;
            let returned = find_value_returned(project, maker)?;
            find_named_function(project, maker.file, returned)
        }
        _ => find_named_function(project, file, callee),
    }
}

fn find_named_function(
    project: &LinkedProject<'_, '_>,
    file: FileId,
    value: ExprId,
) -> Option<FunctionRef> {
    let hir = project.files.hir(file);
    if let ExprKind::Fn(function) = hir[value].kind {
        return Some(FunctionRef { file, function });
    }
    if !is_path_of_names(hir, value) {
        return None;
    }
    match project.find_named_value(file, value)? {
        NamedValue::Function(function) => Some(function),
        NamedValue::Class(_) | NamedValue::PrototypeOperation(_) => None,
    }
}

fn find_class(
    project: &LinkedProject<'_, '_>,
    file: FileId,
    value: ExprId,
) -> Option<ClassDeclaration> {
    let hir = project.files.hir(file);
    let value = hir.skip_type_assertions(value);
    match hir[value].kind {
        ExprKind::Call(site) => {
            let callee = hir.skip_type_assertions(hir[site].callee);
            let mixin = find_function(project, file, callee)?;
            let returned = find_value_returned(project, mixin)?;
            find_named_class(project, mixin.file, returned)
        }
        _ => find_named_class(project, file, value),
    }
}

fn find_named_class(
    project: &LinkedProject<'_, '_>,
    file: FileId,
    value: ExprId,
) -> Option<ClassDeclaration> {
    let hir = project.files.hir(file);
    if let ExprKind::Class(class) = hir[value].kind {
        return Some(ClassDeclaration::Class(ClassRef { file, class }));
    }
    if !is_path_of_names(hir, value) {
        return None;
    }
    match project.find_named_value(file, value)? {
        NamedValue::Class(class) => Some(ClassDeclaration::Class(class)),
        NamedValue::Function(function) => Some(ClassDeclaration::Function(function)),
        NamedValue::PrototypeOperation(_) => None,
    }
}

fn find_value_returned(project: &LinkedProject<'_, '_>, called: FunctionRef) -> Option<ExprId> {
    let (hir, bound) = (
        project.files.hir(called.file),
        project.files.bound(called.file),
    );
    let function = &hir[called.function];
    if function.flags.intersects(Flags::ASYNC | Flags::GENERATOR) {
        return None;
    }
    let returned = match function.body {
        FnBody::Expr(value) => value,
        FnBody::Block(_) => {
            let mut returns = bound.ids(bound.fns[called.function.idx()].returns);
            let (Some(only), None): (Option<StmtId>, Option<StmtId>) =
                (returns.next(), returns.next())
            else {
                return None;
            };
            let StmtKind::Return(value) = hir[only].kind else {
                return None;
            };
            value.some()?
        }
        FnBody::None => return None,
    };
    Some(hir.skip_type_assertions(returned))
}
