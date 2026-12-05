//! Checks conditions on values: `number & { x | x >= 0 }`.
//!
//! Each function that says something about its result, or passes something to a function that says something about its
//! parameters, is translated (`lower.rs`) and proved (`prove.rs`). If that fails it's run with many arguments (`run.rs`),
//! to say for which ones the condition is false.

mod ir;
mod laws;
mod linear;
mod lower;
mod predicate;
mod prove;
mod run;
mod solver;
mod term;

use super::sink::Arg;
use super::*;
use crate::bind::PatParent;
use crate::hir::{ExprKind, FnBody, FnId, PatId, PatKind, QualifierKind};
use crate::util::{FxHashSet, SharedSort};
use ir::{Expr, Function, Program};
use lower::Lowering;
use run::Counterexample;

/// Whether a file of the program has a condition.
pub(super) fn are_there_conditions(files: &Files<'_>) -> bool {
    files.order.iter().any(|&file| {
        let mut all = files.hir(file).qualifiers.iter();
        all.any(|it| matches!(it.kind, QualifierKind::That | QualifierKind::Refines))
    })
}

/// Whether the function has to be looked at.
fn says_something(program: &Program, function: &Function) -> bool {
    let has_conditions = |it: &ir::Variable| !it.predicates.is_empty();
    if !function.ensures.is_empty() || function.variables.iter().any(has_conditions) {
        return true;
    }
    let found = std::cell::Cell::new(false);
    let mut see = |e: &Expr| {
        if let Expr::Call { callee, .. } = e {
            let callee = &program.functions[*callee];
            let mut params = callee.params.iter();
            let takes_some = params.any(|&it| has_conditions(&callee.variables[it]));
            found.set(found.get() || takes_some);
        }
    };
    let body = function.body.iter().flatten();
    body.for_each(|it| it.visit(&mut see, &mut |_| {}));
    found.get()
}

fn types_of(
    file: FileId,
    all: &FxHashSet<(FileId, TypeNodeId)>,
) -> impl Iterator<Item = TypeNodeId> {
    (all.iter()).filter(move |it| it.0 == file).map(|it| it.1)
}

/// Those that have none of the others in them.
fn innermost(hir: &hir::File, mut types: Vec<TypeNodeId>) -> Vec<TypeNodeId> {
    types.shared_sort_by_key(|it| (hir[*it].pos, std::cmp::Reverse(hir[*it].end), it.0));
    types.dedup();
    let is_around = |index: usize| {
        let (ty, next) = (types[index], types.get(index + 1));
        next.is_some_and(|it| hir[*it].end <= hir[ty].end)
    };
    (0..types.len())
        .filter(|it| !is_around(*it))
        .map(|it| types[it])
        .collect()
}

impl<'p, 's> Checker<'p, 's> {
    #[optimize(size)]
    pub(super) fn check_conditions(&mut self, file: FileId) {
        if !self.p.has_conditions || self.files().module(file).is_lib {
            return;
        }
        let count = self.hir(file).fns.len();
        let is_strict = self.reports_null_checks(file);
        let mut lowering = Lowering::new(self, file);
        if !is_strict {
            // `null` can be anywhere, whatever the types say.
            let mut all = lowering.unseen();
            all.extend(lowering.odd_uses());
            lowering.look_at_other_types(file);
            let misplaced = std::mem::take(&mut lowering.misplaced);
            let hir = self.hir(file);
            let written = hir
                .qualifiers
                .iter()
                .filter(|it| matches!(it.kind, QualifierKind::That | QualifierKind::Refines));
            let types = written.map(|it| it.ty).chain(types_of(file, &misplaced));
            let types = innermost(hir, types.collect());
            all.extend(types.into_iter().map(|it| (file, hir[it].pos, hir[it].end)));
            for at in all {
                self.error_at(at, 100819, &[]);
            }
            return;
        }
        let mut all = Vec::new();
        for index in 0..count {
            let function = FnId(index as u32);
            let is_there = !matches!(lowering.c.hir(file)[function].body, FnBody::None);
            let translated = lowering.function(file, function);
            if is_there {
                all.push((Some(function), translated));
            }
        }
        for index in 0..lowering.c.hir(file).aliases.len() {
            let ty = lowering.c.hir(file).aliases[index].ty;
            lowering.conditions(file, ty, &mut Vec::new(), &mut Vec::new());
        }
        // Those in a namespace or `declare global` are checked where they're assigned to.
        for index in 0..lowering.c.hir(file).var_decls.len() {
            let hir = lowering.c.hir(file);
            let declaration = &hir.var_decls[index];
            if matches!(hir[declaration.pat].kind, PatKind::Ident(_)) {
                lowering.conditions(file, declaration.ty, &mut Vec::new(), &mut Vec::new());
            }
        }
        let top_level = lowering.top_level(file);
        lowering.program.functions.push(top_level);
        all.push((None, lowering.program.functions.len() - 1));
        lowering.finish();
        lowering.look_at_other_types(file);
        let odd_uses = lowering.odd_uses();
        let unseen = lowering.unseen();
        let Lowering {
            program,
            unreadable,
            checked,
            refined,
            misplaced,
            lambdas,
            ..
        } = lowering;
        for at in odd_uses {
            let text = (self.hir(file).text).get(at.1 as usize..at.2 as usize);
            self.error_at(at, 100816, &[Arg::Bytes(text.unwrap_or_default())]);
        }
        for at in unseen {
            self.error_at(at, 100818, &[]);
        }
        let hir = self.hir(file);
        let unchecked = hir.qualifiers.iter().filter(|it| match it.kind {
            QualifierKind::That => !checked.contains(&(file, it.ty)),
            QualifierKind::Refines => !refined.contains(&(file, it.pos)),
            _ => false,
        });
        let unchecked = unchecked.map(|it| it.ty);
        let misplaced = unchecked.chain(types_of(file, &misplaced)).collect();
        for ty in innermost(hir, misplaced) {
            self.error_at((file, hir[ty].pos, hir[ty].end), 100817, &[]);
        }
        for (at, what) in unreadable {
            self.error_at(at, 100814, &[Arg::Bytes(what.as_bytes())]);
        }
        for (function, index) in all {
            if function.is_some_and(|it| lambdas.contains(&it)) {
                continue;
            }
            if says_something(&program, &program.functions[index]) {
                self.check_function(file, function, &program, index);
            }
        }
    }

    /// `const f = (x) => ..`
    pub(super) fn function_in(&self, file: FileId, pat: PatId) -> Option<FnId> {
        let PatParent::Var(declaration) = self.bound(file).pat_parent[pat.idx()] else {
            return None;
        };
        let hir = self.hir(file);
        match hir[hir[declaration].init.some()?].kind {
            ExprKind::Fn(function) => Some(function),
            _ => None,
        }
    }

    #[optimize(size)]
    fn check_function(&mut self, file: FileId, id: Option<FnId>, program: &Program, index: usize) {
        let function = &program.functions[index];
        let hir = self.hir(file);
        let place = match id {
            Some(id) if hir[id].ret.is_some() => {
                let ret = &hir[hir[id].ret];
                (file, ret.pos, ret.end)
            }
            Some(id) => (file, hir[id].start, hir[id].anchor),
            None => (file, 0, 0),
        };
        let mut unproved = match prove::prove(program, index) {
            Some(unproved) if unproved.is_empty() => return,
            Some(unproved) => unproved,
            None => function
                .ensures
                .iter()
                .map(|it| prove::Unproved {
                    predicate: std::rc::Rc::clone(&it.text),
                    at: None,
                })
                .collect(),
        };
        unproved.dedup_by(|a, b| a.at == b.at && a.predicate == b.predicate);
        let shown = |args: &[run::Value]| {
            let args: Vec<String> = args.iter().map(run::print).collect();
            args.join(", ")
        };
        match run::find_counterexample(program, function) {
            Some(Counterexample::Result {
                args,
                result,
                predicate,
            }) => {
                let call = format!("{}({})", function.name, shown(&args));
                let result = run::print(&result);
                let args = [&*predicate, &call, &result].map(|it| Arg::Bytes(it.as_bytes()));
                self.error_at(place, 100811, &args);
                unproved.retain(|it| it.at.is_some() || it.predicate != predicate);
            }
            Some(Counterexample::Call {
                args,
                callee,
                passed,
                predicate,
                at,
            }) => {
                let name = &program.functions[callee].name;
                let call = format!("{name}({})", shown(&passed));
                let reason = match id {
                    Some(_) => format!("{}({})", function.name, shown(&args)),
                    None => String::new(),
                };
                let place = (file, at.0, at.1);
                let (call, predicate_text) = (call.as_bytes(), predicate.as_bytes());
                match reason.is_empty() {
                    true => {
                        let args = [Arg::Bytes(predicate_text), Arg::Bytes(call)];
                        self.error_at(place, 100815, &args);
                    }
                    false => {
                        let reason = Arg::Bytes(reason.as_bytes());
                        let args = [Arg::Bytes(predicate_text), Arg::Bytes(call), reason];
                        self.error_at(place, 100813, &args);
                    }
                }
                unproved.retain(|it| it.at != Some(at) || it.predicate != predicate);
            }
            None => {}
        }
        for it in unproved {
            let place = it.at.map_or(place, |at| (file, at.0, at.1));
            self.error_at(place, 100812, &[Arg::Bytes(it.predicate.as_bytes())]);
        }
    }
}
