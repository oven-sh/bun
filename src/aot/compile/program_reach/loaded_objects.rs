use bun_sort::SortByNumber;
use core::cell::OnceCell;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, CodeUnit, Decl, FnOwner,
    FunctionFlags, Parent, PatParent, SymbolId, has_mapped_arguments,
};
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{
    BinOp, CallId, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, MemberKey, PatId, PatKind,
    PropKey, PropKind, StmtId, StmtKind, UnOp, VarKind,
};
use smallvec::{SmallVec, smallvec};

use super::{FileScan, Interest, is_only_read, module_with_code};
use crate::builtins::table::BuiltinId;
use crate::ir::generated::ImportPhase;
use crate::modules::{
    ExportBinding, ExportLookup, ImportBinding, ModuleRef, Shape, Site, calls_promise_all,
    find_method_of_promise,
};

const MOST_STEPS_TO_PROMISE: usize = 16;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Holds {
    Object,
    Promise,
}

#[derive(Copy, Clone)]
pub(super) struct NameRead {
    name: Atom,
    is_called: bool,
    is_variable: bool,
    /// Of an object whose members the build knows.
    known: Option<Option<Interest>>,
}

/// What the search asks of a file, found when it is asked for the first time.
#[derive(Default)]
pub(super) struct ReferencesOfFile {
    by_symbol: OnceCell<ReferencesBySymbol>,
    /// Sorted: the variables of the file that other files read, or that no expression names where they are read.
    read_elsewhere: OnceCell<Vec<SymbolId>>,
}

struct ReferencesBySymbol {
    /// Where the references to each symbol begin.
    firsts: Vec<u32>,
    references: Vec<ExprId>,
}

impl ReferencesBySymbol {
    fn collect(scan: &FileScan<'_, '_>) -> ReferencesBySymbol {
        let (hir, bound) = (scan.hir, scan.bound);
        let decisions = &scan.input.files.analysis(scan.file).decisions;
        let named: Vec<(SymbolId, ExprId)> = scan
            .expressions()
            .filter(|&reference| {
                bound.is_evaluated_ident(reference)
                    && matches!(hir[reference].kind, ExprKind::Ident(_))
                    && !decisions.is_dead_expr(reference)
                    && !bound.is_in_type_query(reference)
            })
            .filter_map(|reference| match bound.binding(reference) {
                Binding::Symbol(symbol) => Some((symbol, reference)),
                _ => None,
            })
            .collect();
        let symbol_count = named.iter().map(|it| it.0.idx() + 1).max().unwrap_or(0);
        let mut firsts = vec![0u32; symbol_count + 1];
        for (symbol, _) in &named {
            firsts[symbol.idx() + 1] += 1;
        }
        let mut count = 0;
        for first in &mut firsts {
            count += *first;
            *first = count;
        }
        let mut places = firsts.clone();
        let mut references = vec![ExprId(0); named.len()];
        for (symbol, reference) in named {
            let place = &mut places[symbol.idx()];
            references[*place as usize] = reference;
            *place += 1;
        }
        ReferencesBySymbol { firsts, references }
    }

    fn of(&self, symbol: SymbolId) -> &[ExprId] {
        match self.firsts.get(symbol.idx()..symbol.idx() + 2) {
            Some(&[first, end]) => &self.references[first as usize..end as usize],
            _ => &[],
        }
    }
}

struct Search<'f, 'a, 's> {
    scan: &'f FileScan<'a, 's>,
    pending: SmallVec<[(ExprId, Holds); 8]>,
    variables: SmallVec<[(SymbolId, Holds); 4]>,
    functions: SmallVec<[(FnId, Holds); 4]>,
    callbacks_of_then: SmallVec<[(FnId, ExprId); 4]>,
    names: Vec<NameRead>,
}

impl FileScan<'_, '_> {
    /// The names read off the object of a module that `value` holds or promises, unless the object goes out of sight.
    pub(super) fn find_names_read_off(&self, value: ExprId, holds: Holds) -> Option<Vec<NameRead>> {
        if !self.input.makes_executable {
            return None;
        }
        let mut search = Search {
            scan: self,
            pending: smallvec![(value, holds)],
            variables: SmallVec::new(),
            functions: SmallVec::new(),
            callbacks_of_then: SmallVec::new(),
            names: Vec::new(),
        };
        while let Some((value, holds)) = search.pending.pop() {
            search.follow(value, holds)?;
        }
        Some(search.names)
    }

    pub(super) fn add_names_read(&mut self, at: ExprId, module: ModuleRef, names: &[NameRead]) {
        for read in names {
            if let Some(known) = read.known {
                if let Some(interest) = known {
                    self.add_interest(at, interest);
                }
                continue;
            }
            let interest = match (read.is_called, read.is_variable) {
                (false, false) => Interest::Export(module, read.name),
                (true, false) => Interest::CalledExport(module, read.name),
                (false, true) => Interest::BoundExport(module, read.name),
                (true, true) => Interest::CalledBoundExport(module, read.name),
            };
            self.add_interest(at, interest);
        }
    }

    /// `import * as names`, where what is read off the object is in sight though the object itself goes somewhere.
    pub(super) fn add_names_read_off_namespace(
        &mut self,
        (symbol, reference): (SymbolId, ExprId),
        binding: ImportBinding,
        interest: Interest,
    ) -> bool {
        let (
            ImportBinding::Namespace {
                module,
                phase: ImportPhase::Evaluation,
            },
            Interest::EveryExport(_),
            true,
        ) = (binding, interest, self.input.makes_executable)
        else {
            return false;
        };
        let names = self.find_names_read_off(reference, Holds::Object);
        let Some(names) = names else {
            return false;
        };
        self.add_interest(reference, Interest::Evaluation(module));
        let imported_from = self.find_module_imported_from(symbol);
        if imported_from.is_some_and(|it| module_with_code(it) != module_with_code(module)) {
            let handed_on = Interest::HandedOnNamespace(module_with_code(module));
            self.add_interest(reference, handed_on);
        }
        self.add_names_read(reference, module, &names);
        true
    }

    pub(super) fn find_names_read_off_required(
        &self,
        call: ExprId,
        module: ModuleRef,
    ) -> Option<Vec<NameRead>> {
        match self.input.graph.shape(module) {
            Shape::EsModule => self.find_names_read_off(call, Holds::Object),
            Shape::Names | Shape::Value | Shape::AsToday => None,
        }
    }

    pub(super) fn is_every_name_read_in_sight(&self, call: ExprId, module: ModuleRef) -> bool {
        let is_site = matches!(
            self.input.graph.site(self.file, call),
            Some(Site::Evaluate { target, .. }) if target == module
        );
        let names = || self.find_names_read_off_required(call, module);
        call.is_some() && is_site && names().is_some()
    }

    pub(super) fn add_names_that_require_looks_for(&mut self, module: ModuleRef, region: u32) {
        let (graph, atoms) = (self.input.graph, &self.input.files.atoms);
        let names = [Some(known::__esModule), atoms.lookup(b"module.exports")];
        for name in names.into_iter().flatten() {
            if let ExportLookup::Found(_) = graph.find_export(module, name, atoms) {
                let interests = &mut self.units.interests[region as usize];
                interests.push(Interest::Export(module, name));
            }
        }
    }

    fn references_to(&self, symbol: SymbolId) -> &[ExprId] {
        let found = &self.references.by_symbol;
        found
            .get_or_init(|| ReferencesBySymbol::collect(self))
            .of(symbol)
    }

    fn list_variables_read_elsewhere(&self) -> Vec<SymbolId> {
        let exports = self.input.graph.exports(self.file).iter();
        let exported = exports.filter_map(|export| match export.binding {
            ExportBinding::Variable(variable) if variable.file == self.file => Some(variable.id),
            _ => None,
        });
        let analysis = self.input.files.analysis(self.file);
        let without_expression = analysis.bindings_read_without_expression(self.hir, self.bound);
        let without_expression = without_expression.filter_map(|binding| match binding {
            Binding::Symbol(symbol) => Some(symbol),
            _ => None,
        });
        let mut found: Vec<SymbolId> = exported.chain(without_expression).collect();
        found.sort_numbers();
        found.dedup();
        found
    }

    fn is_read_elsewhere(&self, symbol: SymbolId) -> bool {
        let read_elsewhere = &self.references.read_elsewhere;
        let read_elsewhere = read_elsewhere.get_or_init(|| self.list_variables_read_elsewhere());
        self.bound.is_named_by_export(symbol)
            || read_elsewhere.binary_search(&symbol).is_ok()
            || (self.input.graph.commonjs()).is_exported_binding(self.file, symbol)
    }

    /// The code that TypeScript writes for an export of a namespace or a parameter property reads the variable.
    fn is_read_by_typescript(&self, symbol: SymbolId) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let mut declarations = bound.symbol(symbol).decls.iter();
        bound.exported_value(symbol) != symbol
            || declarations.any(|&declaration| match declaration {
                Decl::Param(name) => matches!(
                    bound.pat_parent[name.idx()],
                    PatParent::Param(it) if hir[it].flags.contains(Flags::PARAMETER_PROPERTY)
                ),
                _ => false,
            })
    }

    fn is_followed_variable(&self, symbol: SymbolId) -> bool {
        let bound = self.bound;
        let is_variable = matches!(
            bound.binding_kind(symbol),
            BindingKind::Var
                | BindingKind::Let
                | BindingKind::Const
                | BindingKind::Function
                | BindingKind::Parameter
        );
        let is_in_sight = match bound.binding_stability(symbol) {
            BindingStability::Stable | BindingStability::NotInitializedOnce => true,
            BindingStability::Stored => !bound.stores_to(symbol).is_empty(),
            BindingStability::NoBinding
            | BindingStability::Linked
            | BindingStability::VisibleToEval
            | BindingStability::MappedArgument
            | BindingStability::ContainerMember => false,
        };
        let mut functions_of_blocks = bound.runtime.annex_b_functions().iter();
        let mut copied_parameters = bound.runtime.parameter_var_copies().iter();
        is_variable
            && is_in_sight
            && !functions_of_blocks.any(|it| it.block_symbol == symbol)
            && !copied_parameters.any(|it| it.parameter == symbol)
            && !bound.is_visible_to_eval(symbol)
            && !self.is_read_elsewhere(symbol)
            && !self.is_read_by_typescript(symbol)
    }

    fn find_function_around(&self, mut statement: StmtId) -> Option<FnId> {
        loop {
            statement = match self.bound.parent_of_stmt(statement) {
                Parent::Stmt(outer) => outer.some()?,
                Parent::Case(case) => self.bound.case_stmt[case.idx()].some()?,
                Parent::FnBody(function) => return Some(function),
                _ => return None,
            };
        }
    }
}

impl Search<'_, '_, '_> {
    fn follow(&mut self, value: ExprId, holds: Holds) -> Option<()> {
        let (value, parent) = self.scan.find_parent(value);
        match parent {
            Parent::Expr(user) => self.follow_into_expression(user.some()?, value, holds),
            Parent::Stmt(statement) => self.follow_into_statement(statement.some()?, value, holds),
            Parent::VarInit(declaration) => {
                let declaration = self.scan.hir[declaration];
                match declaration.kind {
                    VarKind::Var | VarKind::Let | VarKind::Const => {
                        self.follow_into_pattern(declaration.pat, holds)
                    }
                    _ => None,
                }
            }
            Parent::FnBody(function) => self.follow_out_of(function, holds),
            _ => None,
        }
    }

    fn follow_into_statement(
        &mut self,
        statement: StmtId,
        value: ExprId,
        holds: Holds,
    ) -> Option<()> {
        match self.scan.hir[statement].kind {
            StmtKind::Expr(_) => Some(()),
            StmtKind::If { test, .. }
            | StmtKind::While { test, .. }
            | StmtKind::DoWhile { test, .. } => (test == value).then_some(()),
            StmtKind::For { test, update, .. } => (test == value || update == value).then_some(()),
            StmtKind::Return(_) => {
                let function = self.scan.find_function_around(statement)?;
                self.follow_out_of(function, holds)
            }
            _ => None,
        }
    }

    fn follow_into_expression(&mut self, user: ExprId, value: ExprId, holds: Holds) -> Option<()> {
        match self.scan.hir[user].kind {
            ExprKind::Await(_) => {
                self.resolve_promise_with(holds);
                self.pending.push((user, Holds::Object));
            }
            ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                return self.follow_into_member(user, value, holds);
            }
            ExprKind::Unary {
                op: UnOp::Not | UnOp::Typeof | UnOp::Void,
                ..
            } => {}
            ExprKind::Binary { op, left, right } => match op {
                BinOp::And | BinOp::Comma if left == value => {}
                BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma => {
                    self.pending.push((user, holds));
                }
                BinOp::EqEqEq | BinOp::NotEqEq => {}
                BinOp::EqEq | BinOp::NotEq => {
                    let other = if left == value { right } else { left };
                    return self.is_null_or_undefined(other).then_some(());
                }
                _ => return None,
            },
            ExprKind::Cond { test, .. } => {
                if test != value {
                    self.pending.push((user, holds));
                }
            }
            ExprKind::Assign {
                op,
                target,
                value: assigned,
            } => return self.follow_assignment(user, op, target, assigned == value, holds),
            ExprKind::Array(_) => return self.follow_into_promise_all(user, value, holds),
            _ => return None,
        }
        Some(())
    }

    fn is_null_or_undefined(&self, expression: ExprId) -> bool {
        let scan = self.scan;
        let decisions = &scan.input.files.analysis(scan.file).decisions;
        matches!(
            decisions.constant(scan.hir, scan.hir.skip_type_assertions(expression)),
            FoldedValue::Constant(Constant::Null | Constant::Undefined)
        )
    }

    /// Resolving a promise with an object calls the object's `then`.
    fn resolve_promise_with(&mut self, holds: Holds) {
        if holds == Holds::Object {
            self.names.push(NameRead {
                name: known::then,
                is_called: true,
                is_variable: false,
                known: None,
            });
        }
    }

    fn follow_assignment(
        &mut self,
        assignment: ExprId,
        op: Option<BinOp>,
        target: ExprId,
        is_assigned: bool,
        holds: Holds,
    ) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        match op {
            None if !is_assigned => return Some(()),
            None | Some(BinOp::And | BinOp::Or | BinOp::Nullish) => {}
            Some(_) => return None,
        }
        self.pending.push((assignment, holds));
        if !is_assigned {
            return Some(());
        }
        let target = hir.skip_type_assertions(target);
        match hir[target].kind {
            ExprKind::Ident(_) => match bound.static_binding(target)? {
                Binding::Symbol(variable) => self.follow_into_variable(variable, holds),
                _ => None,
            },
            ExprKind::Object(properties) if holds == Holds::Object => {
                for property in properties.iter() {
                    let is_name =
                        matches!(hir[property].kind, PropKind::Init | PropKind::Shorthand);
                    match hir.runtime_property_key(property) {
                        PropKey::Name(name) if is_name => self.read_name_by_pattern(name, false),
                        _ => return None,
                    }
                }
                Some(())
            }
            _ => None,
        }
    }

    fn read_name_by_pattern(&mut self, name: Atom, is_variable: bool) {
        self.names.push(NameRead {
            name,
            is_called: false,
            is_variable,
            known: None,
        });
    }

    fn follow_into_member(&mut self, member: ExprId, object: ExprId, holds: Holds) -> Option<()> {
        let scan = self.scan;
        let Some((read_from, MemberKey::Name(name))) = scan.hir.member_key(member) else {
            return None;
        };
        if read_from != object {
            return None;
        }
        match holds {
            Holds::Object if is_only_read(scan.hir, scan.bound, member) => {
                let binding = scan.input.graph.member_binding(scan.file, member);
                let is_variable = matches!(binding, Some(ImportBinding::Variable(_)));
                self.names.push(NameRead {
                    name,
                    is_called: scan.is_called(member),
                    is_variable,
                    known: match is_variable {
                        true => scan.interest_in_known_object(member),
                        false => None,
                    },
                });
                Some(())
            }
            Holds::Object => None,
            Holds::Promise => self.follow_into_method_of_promise(member, name),
        }
    }

    fn find_call_of(&self, callee: ExprId) -> Option<(ExprId, CallId)> {
        let (callee, Parent::Expr(user)) = self.scan.find_parent(callee) else {
            return None;
        };
        match self.scan.hir[user.some()?].kind {
            ExprKind::Call(call) if self.scan.hir[call].callee == callee => Some((user, call)),
            _ => None,
        }
    }

    fn follow_into_method_of_promise(&mut self, method: ExprId, name: Atom) -> Option<()> {
        let hir = self.scan.hir;
        let (written, call) = self.find_call_of(method)?;
        match find_method_of_promise(&self.scan.input.files.atoms, name)? {
            BuiltinId::PromisePrototypeCatch | BuiltinId::PromisePrototypeFinally => {
                self.pending.push((written, Holds::Promise));
                Some(())
            }
            BuiltinId::PromisePrototypeThen => {
                let mut arguments = hir.ids::<ExprId>(hir[call].args);
                let Some(first) = arguments.next() else {
                    self.pending.push((written, Holds::Promise));
                    return Some(());
                };
                if self.is_null_or_undefined(first) {
                    self.pending.push((written, Holds::Promise));
                    return Some(());
                }
                match self.enter_callback_of_then(written, first)? {
                    Some(parameter) => self.follow_into_pattern(parameter, Holds::Object),
                    None => Some(()),
                }
            }
            _ => None,
        }
    }

    /// The first parameter of the function that is written as the argument of a call of `then`.
    fn enter_callback_of_then(&mut self, call: ExprId, argument: ExprId) -> Option<Option<PatId>> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        let ExprKind::Fn(callback) = hir[hir.skip_type_assertions(argument)].kind else {
            return None;
        };
        let function = hir[callback];
        let ways_to_arguments = FunctionFlags::USES_ARGUMENTS
            | FunctionFlags::HAS_DIRECT_EVAL
            | FunctionFlags::MENTIONS_OWN_NAME;
        let is_in_sight = match function.kind {
            FnKind::Arrow => true,
            FnKind::Expr => !bound.function_flags(callback).intersects(ways_to_arguments),
            _ => false,
        };
        if !is_in_sight || function.flags.contains(Flags::GENERATOR) {
            return None;
        }
        self.callbacks_of_then.push((callback, call));
        match function.params.iter().next() {
            Some(parameter) if hir[parameter].flags.contains(Flags::REST) => None,
            parameter => Some(parameter.map(|parameter| hir[parameter].pat)),
        }
    }

    fn follow_into_promise_all(&mut self, list: ExprId, value: ExprId, holds: Holds) -> Option<()> {
        let (hir, files) = (self.scan.hir, self.scan.input.files);
        let ExprKind::Array(items) = hir[list].kind else {
            return None;
        };
        let is_spread = |item: ExprId| matches!(hir[item].kind, ExprKind::Spread(_));
        if hir.ids(items).any(is_spread) {
            return None;
        }
        let place = hir.ids(items).position(|item: ExprId| item == value)?;
        let (list, Parent::Expr(all)) = self.scan.find_parent(list) else {
            return None;
        };
        let ExprKind::Call(call) = hir[all.some()?].kind else {
            return None;
        };
        let call = hir[call];
        if !calls_promise_all(files, self.scan.file, call.callee)
            || call.args.len() != 1
            || hir.id_at::<ExprId>(call.args, 0) != list
        {
            return None;
        }
        self.resolve_promise_with(holds);
        let (all, parent) = self.scan.find_parent(all);
        match parent {
            Parent::Stmt(statement) => {
                matches!(hir[statement].kind, StmtKind::Expr(_)).then_some(())
            }
            Parent::Expr(user) => match hir[user].kind {
                ExprKind::Await(_) => match self.scan.find_parent(user) {
                    (_, Parent::VarInit(declaration)) => {
                        let pattern = hir[declaration].pat;
                        self.follow_into_element(pattern, place)
                    }
                    (_, Parent::Stmt(statement)) => {
                        matches!(hir[statement].kind, StmtKind::Expr(_)).then_some(())
                    }
                    _ => None,
                },
                ExprKind::Dot { obj, name, .. } if obj == all => {
                    let method = find_method_of_promise(&files.atoms, name)?;
                    if method != BuiltinId::PromisePrototypeThen {
                        return None;
                    }
                    let (written, call) = self.find_call_of(user)?;
                    let first = hir.ids::<ExprId>(hir[call].args).next()?;
                    match self.enter_callback_of_then(written, first)? {
                        Some(pattern) => self.follow_into_element(pattern, place),
                        None => Some(()),
                    }
                }
                _ => None,
            },
            _ => None,
        }
    }

    fn follow_into_element(&mut self, list: PatId, index: usize) -> Option<()> {
        let hir = self.scan.hir;
        let PatKind::Array(elements) = hir[list].kind else {
            return None;
        };
        if elements.iter().any(|element| hir[element].is_rest) {
            return None;
        }
        match elements.iter().nth(index) {
            Some(element) => self.follow_into_pattern(hir[element].pat, Holds::Object),
            None => Some(()),
        }
    }

    fn follow_into_pattern(&mut self, pattern: PatId, holds: Holds) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        match hir[pattern].kind {
            PatKind::Missing => Some(()),
            PatKind::Ident(_) => {
                self.follow_into_variable(bound.static_initialized_symbol(pattern)?, holds)
            }
            PatKind::Object(properties) if holds == Holds::Object => {
                let graph = self.scan.input.graph;
                let is_variable = graph.module_of_pattern(self.scan.file, pattern).is_some();
                for property in properties.iter() {
                    match hir.runtime_binding_key(property) {
                        PropKey::Name(name) if !hir[property].is_rest => {
                            self.read_name_by_pattern(name, is_variable);
                        }
                        _ => return None,
                    }
                }
                Some(())
            }
            PatKind::Object(_) | PatKind::Array(_) => None,
        }
    }

    fn follow_into_variable(&mut self, variable: SymbolId, holds: Holds) -> Option<()> {
        if self.variables.contains(&(variable, holds)) {
            return Some(());
        }
        self.variables.push((variable, holds));
        if !self.scan.is_followed_variable(variable) {
            return None;
        }
        let scan = self.scan;
        for &reference in scan.references_to(variable) {
            scan.bound.static_binding(reference)?;
            self.pending.push((reference, holds));
        }
        Some(())
    }

    fn find_initializer_of_stable(&self, name: ExprId) -> Option<BindingInitializer> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        match bound.static_binding(name)? {
            Binding::Symbol(symbol) if bound.is_stable_binding(symbol) => {
                Some(bound.binding_initializer(hir, symbol))
            }
            _ => None,
        }
    }

    fn find_called_function(&self, callee: ExprId) -> Option<FnId> {
        let hir = self.scan.hir;
        let function = match hir[callee].kind {
            ExprKind::Fn(function) => function,
            ExprKind::Ident(_) => self.find_initializer_of_stable(callee)?.function(hir)?,
            _ => return None,
        };
        (!hir[function].flags.contains(Flags::GENERATOR)).then_some(function)
    }

    fn find_only_result(&self, function: FnId) -> Option<ExprId> {
        let hir = self.scan.hir;
        match hir[function].body {
            FnBody::Expr(result) => Some(result),
            FnBody::Block(statements) => match hir[hir.ids(statements).next()?].kind {
                StmtKind::Return(result) => result.some(),
                _ => None,
            },
            FnBody::None => None,
        }
    }

    /// `None` if `value` may be an object that is no promise.
    fn prove_promise(&self, mut value: ExprId) -> Option<()> {
        let (hir, files) = (self.scan.hir, self.scan.input.files);
        for _ in 0..MOST_STEPS_TO_PROMISE {
            value = hir.skip_type_assertions(value);
            value = match hir[value].kind {
                ExprKind::ImportCall { .. } => return Some(()),
                ExprKind::Ident(_) => match self.find_initializer_of_stable(value)? {
                    BindingInitializer::Expression(initializer) => initializer,
                    _ => return None,
                },
                ExprKind::Call(call) => {
                    let callee = hir.skip_type_assertions(hir[call].callee);
                    if calls_promise_all(files, self.scan.file, callee) {
                        return Some(());
                    }
                    if let Some((promise, MemberKey::Name(name))) = hir.member_key(callee) {
                        find_method_of_promise(&files.atoms, name)?;
                        promise
                    } else {
                        let function = self.find_called_function(callee)?;
                        if hir[function].flags.contains(Flags::ASYNC) {
                            return Some(());
                        }
                        self.find_only_result(function)?
                    }
                }
                _ => return None,
            };
        }
        None
    }

    fn follow_out_of(&mut self, function: FnId, holds: Holds) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        let callbacks = &self.callbacks_of_then;
        if let Some(&(_, call)) = callbacks.iter().find(|it| it.0 == function) {
            // The `then` of another object sees what its callback returns.
            self.prove_promise(call)?;
            self.resolve_promise_with(holds);
            self.pending.push((call, Holds::Promise));
            return Some(());
        }
        if self.functions.contains(&(function, holds)) {
            return Some(());
        }
        self.functions.push((function, holds));
        let flags = hir[function].flags;
        if flags.contains(Flags::GENERATOR) {
            return None;
        }
        let result = match flags.contains(Flags::ASYNC) {
            true => {
                self.resolve_promise_with(holds);
                Holds::Promise
            }
            false => holds,
        };
        let name = match bound.fns[function.idx()].owner {
            FnOwner::Stmt(_) => {
                let has_callee = has_mapped_arguments(hir, CodeUnit::Function(function));
                if has_callee && bound.finds_itself(hir, function) {
                    return None;
                }
                bound.declared_symbol(Decl::Fn(function)).some()?
            }
            FnOwner::Expr(written) => {
                if bound.finds_itself(hir, function) {
                    return None;
                }
                if let Some((call, _)) = self.find_call_of(written) {
                    self.pending.push((call, result));
                    return Some(());
                }
                let (_, Parent::VarInit(declaration)) = self.scan.find_parent(written) else {
                    return None;
                };
                let pattern = hir[declaration].pat;
                match hir[pattern].kind {
                    PatKind::Ident(_) => bound.static_initialized_symbol(pattern)?,
                    _ => return None,
                }
            }
            FnOwner::Member(_) | FnOwner::Type(_) | FnOwner::None => return None,
        };
        if !matches!(
            hir[function].kind,
            FnKind::Decl | FnKind::Expr | FnKind::Arrow
        ) || !self.scan.is_followed_variable(name)
        {
            return None;
        }
        let scan = self.scan;
        for &reference in scan.references_to(name) {
            bound.static_binding(reference)?;
            let (call, _) = self.find_call_of(reference)?;
            self.pending.push((call, result));
        }
        Some(())
    }
}
