mod canonical;
mod find;
mod held_early;
mod private_state;
mod published;
mod quiet;
mod resolve;
mod table;
#[cfg(test)]
mod tests;
mod wrappers;

pub use self::find::{
    BindingValues, Certainty, FileHelpers, HeldFunction, KnownFunction, KnownReference,
};
use self::held_early::find_load_order;
pub(crate) use self::held_early::imports_drain_microtasks;
pub use self::private_state::{FilePrivateStates, StateOwner};
pub use self::published::{Helper, Shape};
pub use self::quiet::{Quiet, is_host_call_with_plain_arguments};
pub use self::resolve::{
    KnownCallee, PrivateFieldAccess, PrivateFieldCall, PrivateMemberKind, PrivateStateKind,
    PrivateStateRole, PrivateStateSite, PrivateTarget, PublicFieldAnswer, ResolveInput,
    ResolvedReference, calls_only_published_helpers, resolve_callee, resolve_loaded_reference,
    resolve_private_field_call, resolve_public_field, resolve_reference,
};
use self::table::{Signature, Signatures, Table};
pub use self::wrappers::{AfterThrow, Wrapper, WrapperArgument, WrapperKind};

use crate::builtins::id::BuiltinId;
use crate::ir::{InParallel, for_each_mut};
use crate::modules::ModuleGraph;
use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, Parent, SymbolId};
use bun_sema::hir::{BinOp, ExprId, ExprKind, File, FnId, NodeData, StmtId, StmtKind};
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::util::FxHashSet;
use std::sync::OnceLock;

pub struct PublishedFunction {
    signature: Signature,
    pub shape: Shape,
    pub text: &'static str,
    pub references: &'static [(&'static str, Reference)],
    pub origin: &'static str,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Reference {
    Helper(Helper),
    Global(&'static [&'static str]),
    Holder,
}

#[derive(Default)]
pub struct KnownHelpers {
    files: Vec<FileHelpers>,
    private_states: Vec<OnceLock<FilePrivateStates>>,
    binding_names: FxHashSet<Atom>,
}

fn find_by_key<K: Ord + Copy, V>(sorted: &[(K, V)], key: K) -> Option<&V> {
    let at = sorted.binary_search_by(|entry| entry.0.cmp(&key));
    at.ok().map(|at| &sorted[at].1)
}

fn is_made_behind(hir: &File<'_>, defined: StmtId, position: u32) -> bool {
    let statements = hir.body;
    let find = |position: u32| {
        let (mut first, mut end) = (0, statements.len());
        while first < end {
            let middle = (first + end) / 2;
            match hir[hir.id_at::<StmtId>(statements, middle)].start <= position {
                true => first = middle + 1,
                false => end = middle,
            }
        }
        let at = first.checked_sub(1)?;
        Some((at, hir.id_at::<StmtId>(statements, at)))
    };
    let (Some((before, found)), Some((behind, around))) =
        (find(hir[defined].start), find(position))
    else {
        return false;
    };
    let may_run_earlier = matches!(hir[around].kind, StmtKind::Fn(_) | StmtKind::Labeled { .. });
    found == defined
        && before < behind
        && matches!(hir[defined].kind, StmtKind::Var(_) | StmtKind::Expr(_))
        && (hir[around].start..hir[around].loc.end).contains(&position)
        && hir[defined].loc.end <= hir[around].start
        && !may_run_earlier
}

fn reads_private_state(helper: Helper) -> bool {
    matches!(
        helper,
        Helper::ClassPrivateFieldGet
            | Helper::ClassPrivateFieldSet
            | Helper::ClassPrivateFieldIn
            | Helper::AssertClassBrand
            | Helper::PrivateElementAdd
    )
}

impl KnownHelpers {
    pub fn keep_private_states_in_collections(&mut self, replaced: &[u32]) {
        if private_state::replaces_method_of_collections(replaced) {
            self.private_states = Vec::new();
        }
    }

    #[cfg(test)]
    pub(crate) fn compute(files: &Files<'_>, in_parallel: InParallel<'_>) -> KnownHelpers {
        KnownHelpers::compute_below_added_names(files, &[], false, in_parallel)
    }

    pub fn compute_below_added_names(
        files: &Files<'_>,
        names_added_to_builtins: &[(BuiltinId, Atom)],
        may_use_threads: bool,
        in_parallel: InParallel<'_>,
    ) -> KnownHelpers {
        let file_count = files.modules.len();
        let mut known = KnownHelpers::default();
        known.files.resize_with(file_count, FileHelpers::default);
        let mut found: Vec<(FileId, Vec<FnId>, FileHelpers)> = files
            .compiled_files()
            .iter()
            .map(|&file| (file, Vec::new(), FileHelpers::default()))
            .collect();
        let signatures = Signatures::of_published_functions();
        for_each_mut(&mut found, in_parallel, &|(file, candidates, _)| {
            *candidates = find::find_candidates_in_file(files, *file, &signatures);
        });
        found.retain(|(_, candidates, _)| !candidates.is_empty());
        if found.is_empty() {
            return known;
        }
        let table = Table::get(&signatures);
        let load_order = OnceLock::new();
        for_each_mut(&mut found, in_parallel, &|(file, candidates, helpers)| {
            let is_held_early = || {
                load_order
                    .get_or_init(|| find_load_order(files, may_use_threads))
                    .is_held_early(*file)
            };
            *helpers = find::find_in_file(
                files,
                *file,
                &table,
                candidates,
                names_added_to_builtins,
                &is_held_early,
            );
        });
        let mut has_private_state = false;
        for (file, _, helpers) in found {
            let bound = files.bound(file);
            let names = helpers
                .bindings()
                .map(|(symbol, _)| bound.symbol(symbol).name);
            known.binding_names.extend(names);
            has_private_state |= helpers
                .functions()
                .any(|(_, function)| reads_private_state(function.shape.helper()));
            known.files[file.idx()] = helpers;
        }
        let mut imports: Vec<_> = files
            .compiled_files()
            .iter()
            .map(|&file| (file, Box::default()))
            .collect();
        for_each_mut(&mut imports, in_parallel, &|(file, imports)| {
            let find_order = || load_order.get_or_init(|| find_load_order(files, may_use_threads));
            *imports = find::find_imported_helpers(files, *file, &known.files, &find_order);
        });
        for (file, imports) in imports {
            if imports.is_empty() {
                continue;
            }
            let order = load_order.get_or_init(|| find_load_order(files, may_use_threads));
            let (hir, bound) = (files.hir(file), files.bound(file));
            let functions_may_run_early =
                order.is_held_early(file) && find::exports_function_declaration(hir, bound);
            known.files[file.idx()].set_imports(imports, functions_may_run_early);
        }
        if has_private_state {
            known.private_states.resize_with(file_count, OnceLock::new);
        }
        known
    }

    pub fn leave_replaceable_variables(&mut self, modules: &ModuleGraph) {
        for (index, helpers) in self.files.iter_mut().enumerate() {
            let file = FileId(index as u32);
            if helpers.bindings().len() != 0 && modules.holds_replaceable_variable(file) {
                helpers.leave_replaceable_variables(&|id| modules.is_replaceable(Sym { file, id }));
            }
        }
    }

    pub fn has_bindings(&self) -> bool {
        !self.binding_names.is_empty()
    }

    pub fn is_binding_name(&self, name: Atom) -> bool {
        self.binding_names.contains(&name)
    }

    pub fn file(&self, file: FileId) -> Option<&FileHelpers> {
        self.files.get(file.idx())
    }

    pub fn has_functions(&self, file: FileId) -> bool {
        let helpers = self.file(file);
        helpers.is_some_and(|helpers| helpers.functions().len() != 0)
    }

    /// Whether the file has helpers or imports helpers of another file.
    pub fn may_call_helpers(&self, file: FileId) -> bool {
        self.has_functions(file) || self.file(file).is_some_and(FileHelpers::has_imports)
    }

    pub fn function(&self, file: FileId, function: FnId) -> Option<&KnownFunction> {
        self.file(file)?.function(function)
    }

    pub fn binding(&self, file: FileId, symbol: SymbolId) -> Option<&BindingValues> {
        self.file(file)?.binding(symbol)
    }

    pub fn private_states(
        &self,
        files: &Files<'_>,
        modules: &ModuleGraph,
        file: FileId,
    ) -> Option<&FilePrivateStates> {
        let states = self.private_states.get(file.idx())?;
        Some(states.get_or_init(|| {
            let input = ResolveInput {
                files,
                modules,
                helpers: self,
            };
            private_state::find_in_file(&input, file)
        }))
    }

    fn holds_at_call(
        files: &Files<'_>,
        file: FileId,
        values: &BindingValues,
        callee: ExprId,
    ) -> bool {
        values.holds_from_the_start
            || (values.certainty != Certainty::MayHoldOtherValues
                && values.defined_by.is_some_and(|defined| {
                    let hir = files.hir(file);
                    is_made_behind(hir, defined, hir[callee].pos)
                }))
    }

    fn find_called_symbol(files: &Files<'_>, file: FileId, callee: ExprId) -> Option<SymbolId> {
        let (hir, bound) = (files.hir(file), files.bound(file));
        let mut callee = hir.skip_type_assertions(callee);
        while let ExprKind::Binary {
            op: BinOp::Comma,
            left,
            right,
        } = hir[callee].kind
        {
            if !matches!(
                hir[hir.skip_type_assertions(left)].kind,
                ExprKind::Number(_)
            ) {
                return None;
            }
            callee = hir.skip_type_assertions(right);
        }
        let is_plain_name = matches!(hir[callee].kind, ExprKind::Ident(_))
            && bound.dynamic_lookup_scope(NodeData::Expr(callee)).is_none();
        match bound.binding(callee) {
            Binding::Symbol(symbol) if is_plain_name => Some(symbol),
            _ => None,
        }
    }

    pub fn certain_callee(
        &self,
        files: &Files<'_>,
        file: FileId,
        callee: ExprId,
    ) -> Option<&KnownFunction> {
        let values = self.binding(file, KnownHelpers::find_called_symbol(files, file, callee)?)?;
        let [held] = values.functions[..] else {
            return None;
        };
        let known = self.function(file, held.definition)?;
        (values.holds_from_the_start && known.relies_on_facts).then_some(known)
    }

    /// Like `certain_callee`, where the helper may be one of another file. What it names are names of that file.
    pub fn known_callee_in_any_file(
        &self,
        files: &Files<'_>,
        file: FileId,
        callee: ExprId,
    ) -> Option<&KnownFunction> {
        self.certain_callee(files, file, callee).or_else(|| {
            let symbol = KnownHelpers::find_called_symbol(files, file, callee)?;
            let (defined_in, function) = self.file(file)?.imported_function(symbol)?;
            self.function(defined_in, function)
        })
    }

    /// The function that `name` holds for good once its file has run, if all that it calls is known by then.
    pub fn callee_after_load(
        &self,
        files: &Files<'_>,
        file: FileId,
        name: ExprId,
    ) -> Option<&KnownFunction> {
        let settled_values = |symbol: SymbolId| {
            let values = self.binding(file, symbol)?;
            (values.certainty != Certainty::MayHoldOtherValues
                && !files.bound(file).is_visible_to_eval(symbol))
            .then_some(values)
        };
        let symbol = KnownHelpers::find_called_symbol(files, file, name)?;
        let [held] = settled_values(symbol)?.functions[..] else {
            return None;
        };
        let known = self.function(file, held.definition)?;
        let calls_nothing_else = known.references.iter().all(|reference| match *reference {
            KnownReference::Helper { symbol, .. } => settled_values(symbol).is_some_and(|values| {
                let mut called = values.functions.iter();
                !values.functions.is_empty()
                    && called.all(|held| {
                        self.function(file, held.definition).is_some_and(|called| {
                            called.names_locked_globals && called.references.is_empty()
                        })
                    })
            }),
            KnownReference::Global { .. }
            | KnownReference::Loaded { .. }
            | KnownReference::Holder { .. } => false,
        });
        (known.names_locked_globals && calls_nothing_else).then_some(known)
    }

    /// The only function that `callee` ever holds. A call before its initialization throws.
    pub fn only_callee(
        &self,
        files: &Files<'_>,
        file: FileId,
        callee: ExprId,
    ) -> Option<&KnownFunction> {
        let symbol = KnownHelpers::find_called_symbol(files, file, callee)?;
        let values = self.binding(file, symbol)?;
        let [held] = values.functions[..] else {
            return None;
        };
        let known = self.function(file, held.definition)?;
        let is_only_value = values.certainty != Certainty::MayHoldOtherValues
            && held.closure == held.definition
            && !files.bound(file).is_visible_to_eval(symbol);
        (is_only_value && known.relies_on_facts).then_some(known)
    }

    /// A helper that a statement ahead of the call defines, both of them statements of one body.
    pub fn callee_defined_ahead(
        &self,
        files: &Files<'_>,
        file: FileId,
        callee: ExprId,
    ) -> Option<&KnownFunction> {
        let (hir, bound) = (files.hir(file), files.bound(file));
        let values = self.binding(file, KnownHelpers::find_called_symbol(files, file, callee)?)?;
        let [held] = values.functions[..] else {
            return None;
        };
        let known = self.function(file, held.definition)?;
        let (defined, called) = (values.defined_by?, bound.statement_of_expr(callee)?);
        let body = bound.parent_of_stmt(defined);
        let is_ahead = matches!(body, Parent::File | Parent::FnBody(_))
            && body == bound.parent_of_stmt(called)
            && hir[defined].start < hir[called].start;
        (is_ahead && values.certainty != Certainty::MayHoldOtherValues && known.relies_on_facts)
            .then_some(known)
    }

    /// A helper that answers a value with a marker before it asks anything else. What it names for other values does not matter there.
    pub fn callee_returning_marked_value(
        &self,
        files: &Files<'_>,
        file: FileId,
        callee: ExprId,
    ) -> Option<&KnownFunction> {
        let values = self.binding(file, KnownHelpers::find_called_symbol(files, file, callee)?)?;
        let [held] = values.functions[..] else {
            return None;
        };
        let known = self.function(file, held.definition)?;
        let tests_marker_first = known.shape == Shape::ImportStarMarkedOrCopied;
        (values.holds_from_the_start && (known.relies_on_facts || tests_marker_first))
            .then_some(known)
    }
}
