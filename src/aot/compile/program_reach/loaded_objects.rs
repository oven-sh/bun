use bun_sort::SortByNumber;
use core::cell::OnceCell;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{
    Binding, BindingInitializer, BindingKind, BindingStability, Decl, FnOwner, FunctionFlags,
    InitialState, Parent, PatParent, SymbolId,
};
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{
    BinOp, CallId, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, IdList, MemberKey, PatId,
    PatKind, PropKey, PropKind, StmtId, StmtKind, UnOp, VarKind,
};
use bun_sema::program::Sym;
use bun_sema::util::FxHashSet;
use smallvec::{SmallVec, smallvec};

use super::{FileScan, Interest, is_only_read, module_with_code};
use crate::builtins::table::BuiltinId;
use crate::ir::generated::ImportPhase;
use crate::modules::{
    ExportBinding, ExportLookup, ExportOrigin, ImportBinding, ModuleRef, Shape, Site,
    find_function_of_promise, find_method_of_promise,
};

const MOST_STEPS_TO_PROMISE: usize = 16;

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Holds {
    Object,
    Promise,
    /// The list that `Promise.all` makes, with the object at this place.
    List(usize),
    PromiseOfList(usize),
}

impl Holds {
    /// What a promise holds that is resolved with it.
    fn promised(self) -> Holds {
        match self {
            Holds::Object | Holds::Promise => Holds::Promise,
            Holds::List(place) | Holds::PromiseOfList(place) => Holds::PromiseOfList(place),
        }
    }

    fn awaited(self) -> Holds {
        match self {
            Holds::Object | Holds::Promise => Holds::Object,
            Holds::List(place) | Holds::PromiseOfList(place) => Holds::List(place),
        }
    }
}

/// What gets a value that is read off an object.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Reader {
    Expression(ExprId),
    Pattern(PatId),
}

#[derive(Copy, Clone)]
enum ReadOf {
    Member,
    Variable,
    CalledVariable(Sym),
    /// An object whose members the build knows.
    KnownObject(Option<Interest>),
}

#[derive(Copy, Clone)]
pub(super) struct NameRead {
    name: Atom,
    reader: Option<Reader>,
    is_called: bool,
    of: ReadOf,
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
    names: Vec<NameRead>,
    /// Exported functions that give the value to their callers. `None`: such a value is out of sight.
    given_out_by: Option<Vec<(SymbolId, Holds)>>,
}

/// What is read off the object of a module in the file that loads it, and the exported functions that give the object to other files.
pub(super) struct NamesAndCallers {
    pub names: Vec<NameRead>,
    pub given_out_by: Vec<(SymbolId, Holds)>,
}

impl FileScan<'_, '_> {
    /// `find_names_read_off`, which also follows the object through the functions that the file exports.
    pub(super) fn find_names_and_callers(
        &self,
        value: ExprId,
        holds: Holds,
    ) -> Option<NamesAndCallers> {
        if !self.input.makes_executable {
            return None;
        }
        let mut search = Search::new(self);
        search.given_out_by = Some(Vec::new());
        search.pending.push((value, holds));
        while let Some((value, holds)) = search.pending.pop() {
            search.follow(value, holds)?;
        }
        Some(NamesAndCallers {
            names: search.names,
            given_out_by: search.given_out_by.unwrap_or_default(),
        })
    }

    /// The names that the file reads off what it gets by calling `function`, unless it does anything else with the function.
    pub(super) fn find_names_read_by_callers(
        &self,
        references: &[ExprId],
        holds: Holds,
    ) -> Option<Vec<NameRead>> {
        let mut search = Search::new(self);
        for &reference in references {
            let (call, _) = search.find_call_of(reference)?;
            search.pending.push((call, holds));
        }
        search.find_names()
    }

    /// Interests that other files can follow too.
    pub(super) fn list_interests_in_names(
        module: ModuleRef,
        names: &[NameRead],
    ) -> Option<Vec<Interest>> {
        let interests = names.iter().map(|read| match (read.is_called, read.of) {
            (false, ReadOf::Member) => Some(Interest::Export(module, read.name)),
            (true, ReadOf::Member) => Some(Interest::CalledExport(module, read.name)),
            _ => None,
        });
        interests.collect()
    }

    /// The names read off the object of a module that `value` holds or promises, unless the object goes out of sight.
    pub(super) fn find_names_read_off(&self, value: ExprId, holds: Holds) -> Option<Vec<NameRead>> {
        if !self.input.makes_executable {
            return None;
        }
        let mut search = Search::new(self);
        search.pending.push((value, holds));
        search.find_names()
    }

    pub(super) fn add_names_read(&mut self, at: ExprId, module: ModuleRef, names: &[NameRead]) {
        let mut followed = FxHashSet::default();
        let mut pending = vec![(module, names.to_vec())];
        while let Some((module, names)) = pending.pop() {
            for read in names {
                let interest = match (read.is_called, read.of) {
                    (false, ReadOf::Member) => Interest::Export(module, read.name),
                    (true, ReadOf::Member) => Interest::CalledExport(module, read.name),
                    (_, ReadOf::Variable) => match read.reader {
                        Some(Reader::Expression(_)) => Interest::BoundExport(module, read.name),
                        Some(Reader::Pattern(_)) | None => {
                            Interest::DestructuredExport(module, read.name)
                        }
                    },
                    (_, ReadOf::CalledVariable(variable)) => {
                        Interest::CalledBoundExport(module, read.name, variable)
                    }
                    (_, ReadOf::KnownObject(known)) => {
                        if let Some(interest) = known {
                            self.add_interest(at, interest);
                        }
                        continue;
                    }
                };
                if let Some((shown, reader)) = self.find_namespace_read(module, read)
                    && let Some(names) = self.find_names_read_by(reader)
                {
                    self.add_interest(at, Interest::NamespaceExport(module, read.name));
                    if followed.insert((shown, reader)) {
                        pending.push((shown, names));
                    }
                    continue;
                }
                self.add_interest(at, interest);
            }
        }
    }

    /// `names.call()`, where `names` is the object that `import()` gives.
    pub(super) fn add_calls_off_loaded_modules(&mut self) {
        let graph = self.input.graph;
        let decisions = &self.input.files.analysis(self.file).decisions;
        for &member in graph.members_of_import_calls(self.file) {
            if let Some(ImportBinding::Variable(function)) = graph.member_binding(self.file, member)
                && let Some(module) = graph.find_module_accessed(self.file, member)
                && !decisions.is_dead_expr(member)
                && self.is_called(member)
            {
                self.add_interest(member, Interest::CalledOffNamespace(function, module));
            }
        }
    }

    /// `names.inner.read`, where `inner` is the namespace of another module.
    pub(super) fn add_names_read_off_member(&mut self, object: ExprId, interest: Interest) -> bool {
        let (Interest::Export(module, _), true) = (interest, self.input.makes_executable) else {
            return false;
        };
        let Some((member, name)) = self.find_member_read_from(object) else {
            return false;
        };
        let read = NameRead {
            name,
            reader: Some(Reader::Expression(member)),
            is_called: false,
            of: ReadOf::Member,
        };
        let is_namespace = self.find_namespace_read(module, read).is_some();
        if is_namespace {
            self.add_names_read(object, module, &[read]);
        }
        is_namespace
    }

    /// `export * as name`
    fn find_namespace_read(
        &self,
        module: ModuleRef,
        read: NameRead,
    ) -> Option<(ModuleRef, Reader)> {
        let (graph, atoms) = (self.input.graph, &self.input.files.atoms);
        match graph.find_export(module_with_code(module), read.name, atoms) {
            ExportLookup::Found(ExportBinding::Namespace {
                module: shown,
                phase: ImportPhase::Evaluation,
            }) => Some((shown, read.reader?)),
            _ => None,
        }
    }

    fn find_names_read_by(&self, reader: Reader) -> Option<Vec<NameRead>> {
        let mut search = Search::new(self);
        match reader {
            Reader::Expression(value) => search.pending.push((value, Holds::Object)),
            Reader::Pattern(pattern) => search.follow_into_pattern(pattern, Holds::Object)?,
        }
        search.find_names()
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

    pub(super) fn references_to(&self, symbol: SymbolId) -> &[ExprId] {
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
    pub(super) fn is_read_by_typescript(&self, symbol: SymbolId) -> bool {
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
        self.is_variable_in_sight(symbol) && !self.is_read_elsewhere(symbol)
    }

    /// Whether other files get at the variable by importing it alone.
    fn is_followed_variable_of_export(&self, symbol: SymbolId) -> bool {
        let exports = self.input.graph.exports(self.file).iter();
        let mut exports = exports.filter(|it| it.origin == ExportOrigin::Own);
        let exported = ExportBinding::Variable(Sym {
            file: self.file,
            id: symbol,
        });
        let analysis = self.input.files.analysis(self.file);
        let mut without_expression =
            analysis.bindings_read_without_expression(self.hir, self.bound);
        self.is_variable_in_sight(symbol)
            && self.bound.is_stable_binding(symbol)
            && exports.any(|it| it.binding == exported)
            && !without_expression.any(|it| it == Binding::Symbol(symbol))
            && !(self.input.graph.commonjs()).is_exported_binding(self.file, symbol)
    }

    fn is_variable_in_sight(&self, symbol: SymbolId) -> bool {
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

impl<'f, 'a, 's> Search<'f, 'a, 's> {
    fn new(scan: &'f FileScan<'a, 's>) -> Search<'f, 'a, 's> {
        Search {
            scan,
            pending: SmallVec::new(),
            variables: SmallVec::new(),
            functions: SmallVec::new(),
            names: Vec::new(),
            given_out_by: None,
        }
    }

    fn find_names(mut self) -> Option<Vec<NameRead>> {
        while let Some((value, holds)) = self.pending.pop() {
            self.follow(value, holds)?;
        }
        Some(self.names)
    }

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
                self.pending.push((user, holds.awaited()));
            }
            ExprKind::Call(call) => return self.follow_into_argument(call, value, holds),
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
            ExprKind::Array(_) if self.is_assigned_to(user) => {}
            ExprKind::Array(_) => return self.follow_into_promise_all(user, value, holds),
            _ => return None,
        }
        Some(())
    }

    /// `[value] = list`
    fn is_assigned_to(&self, list: ExprId) -> bool {
        let (list, Parent::Expr(user)) = self.scan.find_parent(list) else {
            return false;
        };
        user.some().is_some_and(|user| {
            matches!(self.scan.hir[user].kind, ExprKind::Assign { op: None, target, .. } if target == list)
        })
    }

    fn fold(&self, expression: ExprId) -> FoldedValue {
        let scan = self.scan;
        let decisions = &scan.input.files.analysis(scan.file).decisions;
        decisions.constant(scan.hir, scan.hir.skip_type_assertions(expression))
    }

    fn is_null_or_undefined(&self, expression: ExprId) -> bool {
        matches!(
            self.fold(expression),
            FoldedValue::Constant(Constant::Null | Constant::Undefined)
        )
    }

    /// `promise.then(callback); var callback = ..`
    fn may_be_undefined(&self, name: ExprId) -> bool {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        let name = hir.skip_type_assertions(name);
        matches!(hir[name].kind, ExprKind::Ident(_))
            && match bound.binding(name) {
                Binding::Symbol(symbol) => bound.initial_state(symbol) == InitialState::Undefined,
                _ => true,
            }
    }

    /// Resolving a promise with an object calls the object's `then`.
    fn resolve_promise_with(&mut self, holds: Holds) {
        if holds == Holds::Object {
            self.names.push(NameRead {
                name: known::then,
                reader: None,
                is_called: true,
                of: ReadOf::Member,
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
        match op {
            None if !is_assigned => return Some(()),
            None | Some(BinOp::And | BinOp::Or | BinOp::Nullish) => {}
            Some(_) => return None,
        }
        self.pending.push((assignment, holds));
        if !is_assigned {
            return Some(());
        }
        self.follow_into_target(target, holds)
    }

    /// `target = value`
    fn follow_into_target(&mut self, target: ExprId, holds: Holds) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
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
                        PropKey::Name(name) if is_name => {
                            self.read_name_by_pattern(name, None, ReadOf::Member)
                        }
                        _ => return None,
                    }
                }
                Some(())
            }
            ExprKind::Array(items) if let Holds::List(place) = holds => {
                let is_spread = |item: ExprId| matches!(hir[item].kind, ExprKind::Spread(_));
                if hir.ids(items).any(is_spread) {
                    return None;
                }
                let Some(target) = hir.ids::<ExprId>(items).nth(place) else {
                    return Some(());
                };
                match hir[target].kind {
                    ExprKind::Missing => Some(()),
                    ExprKind::Ident(_) | ExprKind::Object(_) => {
                        self.follow_into_target(target, Holds::Object)
                    }
                    _ => None,
                }
            }
            _ => None,
        }
    }

    fn read_name_by_pattern(&mut self, name: Atom, reader: Option<PatId>, of: ReadOf) {
        self.names.push(NameRead {
            name,
            reader: reader.map(Reader::Pattern),
            is_called: false,
            of,
        });
    }

    fn follow_into_member(&mut self, member: ExprId, object: ExprId, holds: Holds) -> Option<()> {
        let scan = self.scan;
        if let Holds::List(place) = holds {
            return self.follow_into_element_read(member, object, place);
        }
        let Some((read_from, MemberKey::Name(name))) = scan.hir.member_key(member) else {
            return None;
        };
        if read_from != object {
            return None;
        }
        match holds {
            Holds::Object if is_only_read(scan.hir, scan.bound, member) => {
                let binding = scan.input.graph.member_binding(scan.file, member);
                let is_called = scan.is_called(member);
                self.names.push(NameRead {
                    name,
                    reader: Some(Reader::Expression(member)),
                    is_called,
                    of: match binding {
                        Some(ImportBinding::Variable(variable)) => {
                            match scan.interest_in_known_object(member) {
                                Some(known) => ReadOf::KnownObject(known),
                                None if is_called => ReadOf::CalledVariable(variable),
                                None => ReadOf::Variable,
                            }
                        }
                        _ => ReadOf::Member,
                    },
                });
                Some(())
            }
            Holds::Object | Holds::List(_) => None,
            Holds::Promise | Holds::PromiseOfList(_) => {
                self.follow_into_method_of_promise(member, name, holds)
            }
        }
    }

    fn follow_into_element_read(
        &mut self,
        member: ExprId,
        list: ExprId,
        place: usize,
    ) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        // A call hands the list on as its `this`.
        if !is_only_read(hir, bound, member) || self.scan.is_called(member) {
            return None;
        }
        match hir[member].kind {
            ExprKind::Index { obj, index, .. } if obj == list => {
                let FoldedValue::Constant(Constant::Number(read)) = self.fold(index) else {
                    return None;
                };
                if read == place as f64 {
                    self.pending.push((member, Holds::Object));
                }
                Some(())
            }
            ExprKind::Dot { name, .. } => (name == known::length).then_some(()),
            _ => None,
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

    fn follow_into_method_of_promise(
        &mut self,
        method: ExprId,
        name: Atom,
        holds: Holds,
    ) -> Option<()> {
        let hir = self.scan.hir;
        let (written, call) = self.find_call_of(method)?;
        match find_method_of_promise(&self.scan.input.files.atoms, name)? {
            BuiltinId::PromisePrototypeCatch | BuiltinId::PromisePrototypeFinally => {
                self.pending.push((written, holds));
                Some(())
            }
            BuiltinId::PromisePrototypeThen => {
                let mut arguments = hir.ids::<ExprId>(hir[call].args);
                match arguments.next() {
                    Some(first) if !self.is_null_or_undefined(first) => {
                        if self.may_be_undefined(first) {
                            self.pending.push((written, holds));
                        }
                        self.follow_into_function(first, 0, holds.awaited())
                    }
                    _ => {
                        self.pending.push((written, holds));
                        Some(())
                    }
                }
            }
            _ => None,
        }
    }

    fn follow_into_argument(&mut self, call: CallId, value: ExprId, holds: Holds) -> Option<()> {
        let call = self.scan.hir[call];
        let place = self.find_place_of_argument(call.args, value)?;
        self.follow_into_function(call.callee, place, holds)
    }

    fn find_place_of_argument(&self, arguments: IdList<ExprId>, value: ExprId) -> Option<usize> {
        let hir = self.scan.hir;
        let place = hir.ids(arguments).position(|it: ExprId| it == value)?;
        let is_spread = |it: ExprId| matches!(hir[it].kind, ExprKind::Spread(_));
        let is_in_place = !hir.ids(arguments).take(place).any(is_spread);
        is_in_place.then_some(place)
    }

    /// `callee` is called, and the argument at `place` is the value.
    fn follow_into_function(&mut self, callee: ExprId, place: usize, holds: Holds) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        let id = self.find_called_function(hir.skip_type_assertions(callee))?;
        let function = hir[id];
        let ways_to_arguments = FunctionFlags::USES_ARGUMENTS
            | FunctionFlags::HAS_DIRECT_EVAL
            | FunctionFlags::MENTIONS_OWN_NAME;
        let is_in_sight = match function.kind {
            FnKind::Arrow => true,
            FnKind::Decl | FnKind::Expr => {
                !bound.function_flags(id).intersects(ways_to_arguments) && function.is_strict()
            }
            _ => false,
        };
        if !is_in_sight || matches!(function.body, FnBody::None) {
            return None;
        }
        let mut parameters = function.params.iter().take(place + 1);
        if parameters.any(|parameter| hir[parameter].flags.contains(Flags::REST)) {
            return None;
        }
        match function.params.iter().nth(place) {
            Some(parameter) => self.follow_into_pattern(hir[parameter].pat, holds),
            None => Some(()),
        }
    }

    fn follow_into_promise_all(&mut self, list: ExprId, value: ExprId, holds: Holds) -> Option<()> {
        let hir = self.scan.hir;
        let ExprKind::Array(items) = hir[list].kind else {
            return None;
        };
        let place = match holds {
            Holds::Object | Holds::Promise => self.find_place_of_argument(items, value)?,
            Holds::List(_) | Holds::PromiseOfList(_) => return None,
        };
        let (list, Parent::Expr(all)) = self.scan.find_parent(list) else {
            return None;
        };
        let ExprKind::Call(call) = hir[all.some()?].kind else {
            return None;
        };
        let call = hir[call];
        if self.find_function_of_promise(call.callee) != Some(BuiltinId::PromiseAll)
            || call.args.len() != 1
            || hir.id_at::<ExprId>(call.args, 0) != list
        {
            return None;
        }
        self.resolve_promise_with(holds);
        self.pending.push((all, Holds::PromiseOfList(place)));
        Some(())
    }

    fn find_function_of_promise(&self, callee: ExprId) -> Option<BuiltinId> {
        let input = self.scan.input;
        find_function_of_promise(input.sources, input.files, self.scan.file, callee)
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
                let of = match graph.module_of_pattern(self.scan.file, pattern) {
                    Some(_) => ReadOf::Variable,
                    None => ReadOf::Member,
                };
                for property in properties.iter() {
                    let value = hir[property].value;
                    match hir.runtime_binding_key(property) {
                        PropKey::Name(name) if !hir[property].is_rest => {
                            self.read_name_by_pattern(name, Some(value), of);
                        }
                        _ => return None,
                    }
                }
                Some(())
            }
            PatKind::Array(_) if let Holds::List(place) = holds => {
                self.follow_into_element(pattern, place)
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

    fn is_then_catch_or_finally(&self, method: Atom) -> bool {
        matches!(
            find_method_of_promise(&self.scan.input.files.atoms, method),
            Some(
                BuiltinId::PromisePrototypeThen
                    | BuiltinId::PromisePrototypeCatch
                    | BuiltinId::PromisePrototypeFinally
            )
        )
    }

    /// `None` if the promise in the variable may have got a `then` of its own.
    fn prove_has_no_own_then(&self, promise: SymbolId) -> Option<()> {
        let scan = self.scan;
        if !scan.is_followed_variable(promise) {
            return None;
        }
        for &reference in scan.references_to(promise) {
            scan.bound.static_binding(reference)?;
            let (reference, Parent::Expr(user)) = scan.find_parent(reference) else {
                return None;
            };
            let user = user.some()?;
            match scan.hir[user].kind {
                ExprKind::Await(_) => {}
                ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                    let Some((object, MemberKey::Name(name))) = scan.hir.member_key(user) else {
                        return None;
                    };
                    if object != reference {
                        return None;
                    }
                    self.find_call_of(user)?;
                    if !self.is_then_catch_or_finally(name) {
                        return None;
                    }
                }
                _ => return None,
            }
        }
        Some(())
    }

    /// `None` if `value` may be an object that is no promise, or one with a `then` of its own.
    fn prove_promise(&self, value: ExprId) -> Option<()> {
        let hir = self.scan.hir;
        let mut pending: SmallVec<[ExprId; 4]> = smallvec![value];
        for _ in 0..MOST_STEPS_TO_PROMISE {
            let Some(value) = pending.pop() else {
                return Some(());
            };
            let value = hir.skip_type_assertions(value);
            match hir[value].kind {
                ExprKind::ImportCall { .. } => {}
                ExprKind::Ident(_) => {
                    let BindingInitializer::Expression(initializer) =
                        self.find_initializer_of_stable(value)?
                    else {
                        return None;
                    };
                    let Binding::Symbol(promise) = self.scan.bound.binding(value) else {
                        return None;
                    };
                    self.prove_has_no_own_then(promise)?;
                    pending.push(initializer);
                }
                ExprKind::Cond { branches, .. } => {
                    let branches = hir.branches(branches);
                    pending.extend([branches.yes, branches.no]);
                }
                ExprKind::New(call) => {
                    let made = self.find_function_of_promise(hir[call].callee)?;
                    if made != BuiltinId::Promise {
                        return None;
                    }
                }
                ExprKind::Call(call) => {
                    let callee = hir.skip_type_assertions(hir[call].callee);
                    if let Some(function) = self.find_function_of_promise(callee) {
                        // It gives a promise back that it is given.
                        let given = match (function, hir.ids::<ExprId>(hir[call].args).next()) {
                            (BuiltinId::PromiseResolve, given) => given,
                            (BuiltinId::PromiseTry, Some(callback)) => {
                                let callback = hir.skip_type_assertions(callback);
                                let callback = self.find_called_function(callback)?;
                                match hir[callback].flags.contains(Flags::ASYNC) {
                                    true => None,
                                    false => Some(self.find_only_result(callback)?),
                                }
                            }
                            _ => None,
                        };
                        if let Some(given) = given
                            && !matches!(self.fold(given), FoldedValue::Constant(_))
                        {
                            pending.push(given);
                        }
                        continue;
                    }
                    if let Some((promise, MemberKey::Name(name))) = hir.member_key(callee) {
                        if !self.is_then_catch_or_finally(name) {
                            return None;
                        }
                        pending.push(promise);
                    } else {
                        let function = self.find_called_function(callee)?;
                        if !hir[function].flags.contains(Flags::ASYNC) {
                            pending.push(self.find_only_result(function)?);
                        }
                    }
                }
                _ => return None,
            }
        }
        None
    }

    /// Whoever calls `function` gets the value.
    fn follow_into_caller(&mut self, function: ExprId, holds: Holds) -> Option<()> {
        if let Some((call, _)) = self.find_call_of(function) {
            self.pending.push((call, holds));
            return Some(());
        }
        let scan = self.scan;
        let (function, Parent::Expr(user)) = scan.find_parent(function) else {
            return None;
        };
        let ExprKind::Call(call) = scan.hir[user.some()?].kind else {
            return None;
        };
        let call = scan.hir[call];
        let place = self.find_place_of_argument(call.args, function)?;
        let callee = scan.hir.skip_type_assertions(call.callee);
        let Some((_, MemberKey::Name(name))) = scan.hir.member_key(callee) else {
            return None;
        };
        let gives_result = match find_method_of_promise(&scan.input.files.atoms, name)? {
            BuiltinId::PromisePrototypeThen if place < 2 => true,
            BuiltinId::PromisePrototypeCatch if place == 0 => true,
            BuiltinId::PromisePrototypeFinally if place == 0 => false,
            _ => return None,
        };
        // The `then` of another object sees what its callback returns.
        self.prove_promise(user)?;
        self.resolve_promise_with(holds);
        if gives_result {
            self.pending.push((user, holds.promised()));
        }
        Some(())
    }

    fn follow_out_of(&mut self, function: FnId, holds: Holds) -> Option<()> {
        let (hir, bound) = (self.scan.hir, self.scan.bound);
        if self.functions.contains(&(function, holds)) {
            return Some(());
        }
        self.functions.push((function, holds));
        let flags = hir[function].flags;
        if flags.contains(Flags::GENERATOR) {
            return None;
        }
        // Whom such a function calls may ask for its caller.
        if !hir[function].is_strict() {
            return None;
        }
        let result = match flags.contains(Flags::ASYNC) {
            true => {
                self.resolve_promise_with(holds);
                holds.promised()
            }
            false => holds,
        };
        let name = match bound.fns[function.idx()].owner {
            FnOwner::Stmt(_) => bound.declared_symbol(Decl::Fn(function)).some()?,
            FnOwner::Expr(written) => {
                if bound.finds_itself(hir, function) {
                    return None;
                }
                let (_, Parent::VarInit(declaration)) = self.scan.find_parent(written) else {
                    return self.follow_into_caller(written, result);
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
        ) {
            return None;
        }
        let scan = self.scan;
        if !scan.is_followed_variable(name) {
            let given_out_by = self.given_out_by.as_mut()?;
            if !scan.is_followed_variable_of_export(name) {
                return None;
            }
            given_out_by.push((name, result));
        }
        for &reference in scan.references_to(name) {
            bound.static_binding(reference)?;
            self.follow_into_caller(reference, result)?;
        }
        Some(())
    }
}
