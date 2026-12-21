//! The types of named values (variables, parameters, functions, classes, imports) and the return
//! types of functions.

use super::context::{IncludePatternInType, ReportErrors};
use super::errors_operators::check_yield_result;
use super::mapped::AccessNode;
use super::related::FileSpan;
use super::shape::{SpreadSymbolOptions, assignment_declaration};
use super::*;
use crate::bind::{Decl, FnOwner, Parent, PatParent, ScopeId, UNREACHABLE};
use crate::check::services::SignatureKind;
use crate::program::{EntityNameLookup, ExcludedMeanings, TransientKind, alias_like_expression};
use smallvec::SmallVec;
use std::rc::Rc;

/// `WideningContext`
pub(super) struct WideningContext<'p> {
    of: Widened,
    resolved_properties: Option<Rc<[&'p Prop<'p>]>>,
    child_contexts: FxHashMap<Atom, usize>,
    widened_types: FxHashMap<TypeId, TypeId>,
}

/// What a `WideningContext` is the context of.
enum Widened {
    Union {
        siblings: Rc<[TypeId]>,
    },
    Property {
        parent: usize,
        name: Atom,
        /// Filled by `get_siblings_of_context`.
        siblings: Option<Rc<[TypeId]>>,
    },
}

/// The result of `checkAndAggregateReturnExpressionTypes`.
enum ReturnExpressionTypes {
    /// The function never returns.
    Never,
    Types(SmallVec<[TypeId; 4]>),
}

/// The result of `resolveAlias`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum AliasTarget {
    Symbol(Sym),
    /// A property, which has no `Sym`: its owner type (`never` if it has none), its name, and its
    /// type if finding the property already resolved it. The type is `None` if `resolveAlias`
    /// doesn't request it. See `type_of_alias_target`.
    Property(TypeId, Atom, Option<TypeId>),
    /// `unknownSymbol`
    Unknown,
}

impl From<Sym> for AliasTarget {
    fn from(symbol: Sym) -> Self {
        AliasTarget::Symbol(symbol)
    }
}

impl AliasTarget {
    pub(super) fn symbol(self) -> Option<Sym> {
        match self {
            AliasTarget::Symbol(symbol) => Some(symbol),
            _ => None,
        }
    }
}

/// For a borrowed checker, because a `dyn EntityNameLookup` of a checker would have the code that drops it.
impl EntityNameLookup for &mut Checker<'_, '_> {
    fn get_symbol(&mut self, table_symbol: Option<Sym>, meaning: SymFlags) -> Option<Sym> {
        Checker::get_symbol(self, table_symbol, meaning)
    }

    fn resolve_alias(&mut self, alias: Sym) -> Option<Sym> {
        let files = self.files();
        let target = files.resolve_alias(alias);
        if files.has_symbol_to_combine(alias)
            || target.is_none() && files.may_be_property_of_export_equals(alias)
        {
            return self.alias_target_by_types(alias).or(target);
        }
        target
    }
}

/// The lookups of `resolveEntityName` for a name that starts at `pos` of `file`.
struct EntityNameAt<'a, 'p, 's> {
    checker: &'a mut Checker<'p, 's>,
    file: FileId,
    pos: u32,
}

impl EntityNameLookup for EntityNameAt<'_, '_, '_> {
    fn get_symbol(&mut self, table_symbol: Option<Sym>, meaning: SymFlags) -> Option<Sym> {
        self.checker.get_symbol(table_symbol, meaning)
    }

    fn resolve_alias(&mut self, alias: Sym) -> Option<Sym> {
        EntityNameLookup::resolve_alias(&mut self.checker, alias)
    }

    fn first_name_resolved(&mut self, found: Sym, meaning: SymFlags) {
        (self.checker).symbol_referenced(self.file, self.pos, found, meaning);
    }
}

#[derive(Copy, Clone)]
enum WideningKind {
    FunctionReturn,
    GeneratorNext,
    GeneratorYield,
}

/// The type `reportCircularityError` returns for a declaration whose type annotation is
/// `annotation`.
pub(super) fn circularity_error_type(annotation: TypeNodeId) -> TypeId {
    if annotation.is_some() {
        TypeId::ERROR
    } else {
        TypeId::ANY
    }
}

/// True if `getTypeOfSymbol` calls `getTypeOfVariableOrParameterOrProperty` for a symbol with
/// `flags` and `value_declaration`. It tests for an accessor first, and neither
/// `getTypeOfAccessors` nor `getTypeOfAlias` assigns or reports anything when `pushTypeResolution`
/// fails.
fn is_variable_or_property(flags: SymFlags, value_declaration: Option<(FileId, Decl)>) -> bool {
    !flags.intersects(SymFlags::ACCESSOR)
        && (flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY)
            || matches!(
                value_declaration,
                Some((_, Decl::Expando(_) | Decl::ThisProperty(_)))
            ))
}

#[derive(Copy, Clone, Debug)]
pub struct IterationTypes {
    pub yielded: TypeId,
    pub returned: TypeId,
    pub next: TypeId,
}

/// `IterationTypes`: the yield type, the return type and the next type. Any of them may be missing.
/// If all are missing, the type isn't iterable.
#[derive(Copy, Clone, Default)]
pub(super) struct Iter3 {
    pub y: Option<TypeId>,
    pub r: Option<TypeId>,
    pub n: Option<TypeId>,
}

impl Iter3 {
    pub(super) fn has_types(&self) -> bool {
        self.y.is_some() || self.r.is_some() || self.n.is_some()
    }

    /// `IterationTypes{c.anyType, c.anyType, c.anyType}`, whichever kind of `any` `found` is,
    /// except that an unresolved type stays unresolved.
    fn any(found: TypeId) -> Iter3 {
        let ty = if found == TypeId::UNRESOLVED {
            found
        } else {
            TypeId::ANY
        };
        Iter3 {
            y: Some(ty),
            r: Some(ty),
            n: Some(ty),
        }
    }
}

/// `IterationUse`
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum IterationUse {
    Element,
    ForOf,
    ForAwaitOf,
    Spread,
    Destructuring,
    /// `IterationUseForOf` from `getExplicitTypeOfSymbol`, which passes no `errorNode`.
    ForOfInFlow,
    /// `IterationUseForAwaitOf` from `getExplicitTypeOfSymbol`, which passes no `errorNode`.
    ForAwaitOfInFlow,
    /// `IterationUseDestructuring` from `getTypeOfDestructuredArrayElement`,
    /// `getTypeOfDestructuredSpreadExpression` and the rest element of a destructuring pattern in
    /// `checkArrayLiteral`, which pass no `errorNode`.
    DestructuringInFlow,
    YieldStar,
    AsyncYieldStar,
    GeneratorReturnType,
    AsyncGeneratorReturnType,
}

/// `syncIterationTypesResolver` or `asyncIterationTypesResolver`
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum IterationProtocol {
    Sync,
    Async,
}

impl IterationProtocol {
    /// `[Symbol.iterator]` or `[Symbol.asyncIterator]`
    fn method_name(self) -> Atom {
        match self {
            IterationProtocol::Async => known::sym_async_iterator,
            IterationProtocol::Sync => known::sym_iterator,
        }
    }

    /// The protocol of a generator with these modifiers.
    pub(super) fn of(flags: Flags) -> IterationProtocol {
        match flags.contains(Flags::ASYNC) {
            true => IterationProtocol::Async,
            false => IterationProtocol::Sync,
        }
    }
}

impl IterationUse {
    fn yield_star(protocol: IterationProtocol) -> IterationUse {
        match protocol {
            IterationProtocol::Async => IterationUse::AsyncYieldStar,
            IterationProtocol::Sync => IterationUse::YieldStar,
        }
    }

    /// `IterationUseAllowsSyncIterablesFlag`
    fn allows_sync(self) -> bool {
        self != IterationUse::AsyncGeneratorReturnType
    }

    /// `IterationUseAllowsAsyncIterablesFlag`
    pub(super) fn allows_async(self) -> bool {
        matches!(
            self,
            IterationUse::ForAwaitOf
                | IterationUse::ForAwaitOfInFlow
                | IterationUse::AsyncYieldStar
                | IterationUse::AsyncGeneratorReturnType
        )
    }

    /// `IterationUseForOfFlag`, which always comes with `IterationUseAllowsStringInputFlag`.
    fn is_for_of(self) -> bool {
        matches!(
            self,
            IterationUse::ForOf
                | IterationUse::ForAwaitOf
                | IterationUse::ForOfInFlow
                | IterationUse::ForAwaitOfInFlow
        )
    }

    /// `use & IterationUseCacheFlags`
    fn cache_flags(self) -> u8 {
        u8::from(self.allows_sync())
            | u8::from(self.allows_async()) << 1
            | u8::from(self.is_for_of()) << 2
    }

    /// No caller in tsgo passes an `errorNode` with it.
    fn has_no_error_node(self) -> bool {
        self.code_for_sent_type().is_none()
    }

    /// The error code reported when `next` doesn't accept the sent type. `None` if nothing is sent.
    fn code_for_sent_type(self) -> Option<u32> {
        match self {
            IterationUse::ForOf | IterationUse::ForAwaitOf => Some(2763),
            IterationUse::Spread => Some(2764),
            IterationUse::Destructuring => Some(2765),
            IterationUse::YieldStar | IterationUse::AsyncYieldStar => Some(2766),
            IterationUse::Element
            | IterationUse::ForOfInFlow
            | IterationUse::ForAwaitOfInFlow
            | IterationUse::DestructuringInFlow
            | IterationUse::GeneratorReturnType
            | IterationUse::AsyncGeneratorReturnType => None,
        }
    }
}

/// The global types whose type arguments are the iteration types of an iterable (`getIterationTypesOfIterableFast`).
fn global_iterables(protocol: IterationProtocol) -> [Atom; 4] {
    match protocol {
        IterationProtocol::Async => [
            known::AsyncIterable,
            known::AsyncIteratorObject,
            known::AsyncIterableIterator,
            known::AsyncGenerator,
        ],
        IterationProtocol::Sync => [
            known::Iterable,
            known::IteratorObject,
            known::IterableIterator,
            known::Generator,
        ],
    }
}

/// The global types whose type arguments are the iteration types of an iterator (`getIterationTypesOfIteratorFast`).
fn global_iterators(protocol: IterationProtocol) -> [Atom; 4] {
    match protocol {
        IterationProtocol::Async => [
            known::AsyncIterator,
            known::AsyncIteratorObject,
            known::AsyncIterableIterator,
            known::AsyncGenerator,
        ],
        IterationProtocol::Sync => [
            known::Iterator,
            known::IteratorObject,
            known::IterableIterator,
            known::Generator,
        ],
    }
}

/// The message of `reportTypeNotIterableError`.
fn type_not_iterable_code(allows_async: bool) -> u32 {
    if allows_async { 2504 } else { 2488 }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum IteratorMethod {
    Next,
    Return,
    Throw,
}

impl<'p, 's> Checker<'p, 's> {
    /// The type of `sym` as a value.
    #[inline]
    pub fn type_of_symbol(&mut self, sym: Sym) -> TypeId {
        let snapshot = match self.task.view() {
            Some(view) if self.task.file != Some(sym.file) => {
                view.snapshot_without_hidden_commits(sym.file)
            }
            _ => None,
        };
        if let Some(snapshot) = snapshot
            && let Some(known) = self.recent_symbol_types.get(sym, snapshot)
        {
            return known;
        }
        if let Some(known) = self.p.symbol_types.get(&self.task, &sym) {
            if let Some(snapshot) = snapshot {
                self.recent_symbol_types.put(sym, snapshot, known);
            }
            return known;
        }
        self.resolve_type_of_symbol(sym)
    }

    #[inline(never)]
    fn resolve_type_of_symbol(&mut self, sym: Sym) -> TypeId {
        let evaluations = self.evaluations.len();
        if self.awaits_evaluations
            && self.files().flags(sym).intersects(SymFlags::VARIABLE)
            && self.waits_for_evaluation(Query::Symbol(sym), sym.file)
            && let Some(known) = self.p.symbol_types.get(&self.task, &sym)
        {
            return known;
        }
        loop {
            let ty = self.resolve_type_of_symbol_once(sym);
            if self.unwind_to != self.stack.len() || !self.retry_too_deep_query(Query::Symbol(sym))
            {
                self.evaluated(evaluations);
                return ty;
            }
            if let Some(known) = self.p.symbol_types.get(&self.task, &sym) {
                self.evaluated(evaluations);
                return known;
            }
        }
    }

    /// Inlined, because a separate stack frame would add one frame per variable in a chain.
    #[inline(always)]
    fn resolve_type_of_symbol_once(&mut self, sym: Sym) -> TypeId {
        let mut value_declaration = self.files().value_declaration(sym);
        // A parameter property has the type of its parameter, which is a separate query, unless it's one symbol with
        // an accessor: `getTypeOfSymbol` tests for an accessor first.
        if let Some((file, Decl::ParameterProperty(p))) = value_declaration
            && !self.files().flags(sym).intersects(SymFlags::ACCESSOR)
        {
            let param = &self.hir(file)[p];
            let pat = param.pat;
            let parameter = Query::Pat(file, pat);
            // The two symbols evaluate one declaration, each for itself. Only the type of a default depends on when.
            let is_typed_by_default = param.ty.is_none() && param.default.is_some();
            if self.may_be_in_flight(parameter)
                && let Some(at) = self.stack.iter().rposition(|&q| q == parameter)
            {
                if !self.parameters_resolved_as_properties.contains(&at) {
                    return self.type_of_property_of_parameter_in_flight(sym, file, pat);
                }
                // A request that stands for the property's and that a call in resolution hides isn't found in progress
                // (`resolutionStart`), so this one is another resolution of the property.
                if is_typed_by_default && at < self.resolution_start {
                    self.begin_again_above(at);
                    return self.type_of_property_of_parameter_in_flight(sym, file, pat);
                }
            }
            // The parameter has its type. The first request for the property evaluates the default as it is by now.
            if is_typed_by_default && self.p.pat_types.get(&self.task, &(file, pat)).is_some() {
                cold_path();
                return self.type_of_property_of_parameter_in_flight(sym, file, pat);
            }
            let scope = self.begin_scope();
            self.parameters_resolved_as_properties
                .push(self.stack.len());
            let (ty, is_unassigned) = self.type_of_param_and_is_unassigned(file, p);
            self.parameters_resolved_as_properties.pop();
            // Cached here once it's cached there, because every `this.x` queries it. The cached value is copied,
            // because `ty` can be provisional while the final type is stored.
            let cached = (self.p.pat_types.get(&self.task, &(file, pat))).map(|(ty, _)| ty);
            if let (Ok(stored), Some(cached)) = (self.end_scope(scope), cached) {
                // The request stood for the property's, so `ty` is `links.resolvedType` of the property. A request inside
                // it that assigned another type was for the parameter.
                let assigned = if is_unassigned { ty } else { cached };
                (self.p.symbol_types).insert(&self.task, sym, assigned, stored);
            }
            return ty;
        }
        // This comes before the query is entered, because `lateBindMember` resolves the names of
        // the other members, which may re-enter this query.
        let table_flags = self.files().flags(sym);
        let mut flags = table_flags;
        let (mut members, mut declarations) = (SmallVec::new(), List::default());
        if flags.intersects(SymFlags::CLASS_MEMBER) {
            (flags, value_declaration, declarations) = self.merged_symbol_of_property(sym);
            members = members_among(&declarations);
            if let Some(known) = self.p.symbol_types.get(&self.task, &sym) {
                return known;
            }
            // `getTypeOfVariableOrParameterOrPropertyWorker`, "Handle prototype property": before
            // `pushTypeResolution`, and after the test for an accessor in `getTypeOfSymbol`.
            if !flags.intersects(SymFlags::ACCESSOR)
                && self.is_prototype_symbol(sym)
                && let Some(class) = self.files().parent_of_symbol(sym)
            {
                return self.get_type_of_prototype_property(class);
            }
        }
        // `getSymbol` and `symbolIsValue` find an alias by `getSymbolFlags`, which resolves it, so
        // it has its `aliasTarget` before `getTypeOfAlias` pushes a resolution. Nothing finds
        // `export=` that way (`resolveExportByName`).
        if flags.contains(SymFlags::ALIAS)
            && !flags.intersects(SymFlags::VALUE)
            && self.files().symbol(sym).name != known::export_equals
            && !self.is_resolving(Query::Symbol(sym))
        {
            self.resolve_alias(sym);
            if let Some(known) = self.p.symbol_types.get(&self.task, &sym) {
                return known;
            }
        }
        if let Some(raw) = self.provisional(Query::Symbol(sym)) {
            return TypeId(raw as u32);
        }
        if !self.enter(Query::Symbol(sym)) {
            if !self.found_cycle {
                // `getTypeOfFuncClassEnumModule` has no guard against re-entry. For a class whose
                // base expression refers to it, `getBaseConstructorTypeOfClass` finds the cycle,
                // and the reference has the type of the class without a base type variable.
                let from = self.resolution_start.min(self.stack.len());
                if self.files().flags(sym).contains(SymFlags::CLASS)
                    && self.stack[from..].contains(&Query::Symbol(sym))
                {
                    let ty = self.type_of_class_value(sym);
                    if !self.found_cycle {
                        return ty;
                    }
                    // `links.resolvedType`
                    let stored = self.cycle_result();
                    return self.p.symbol_types.insert(&self.task, sym, ty, stored);
                }
                return TypeId::UNRESOLVED;
            }
            let ty = self.type_of_circular_symbol(sym, flags, value_declaration, None);
            let ty = self.cache_circularity_error_type(sym, flags, value_declaration, ty);
            if let Some((file, Decl::Var(pat) | Decl::Param(pat))) = value_declaration {
                self.report_circularity_error_of_pat(Query::Pat(file, pat), file, pat);
            } else if is_variable_or_property(flags, value_declaration) {
                let first = declarations.first().copied();
                self.report_circularity_error_of_property(sym, value_declaration, first, ty);
            }
            return ty;
        }
        // `getTypeOfSymbol` tests for an accessor, then for a property, then for a method.
        let is_property =
            flags.contains(SymFlags::PROPERTY) && !flags.intersects(SymFlags::ACCESSOR);
        let ty = match value_declaration {
            // `getTypeOfVariableOrParameterOrPropertyWorker`, `case ast.KindMethodDeclaration`:
            // `checkObjectLiteralMethod` ends with `getTypeOfSymbol(getSymbolOfDeclaration(node))`.
            Some((file, Decl::Member(m)))
                if is_property && self.hir(file)[m].kind == MemberKind::Method =>
            {
                self.type_of_symbol(sym)
            }
            _ if members.is_empty() => self.type_of_symbol_uncached(sym),
            _ => self.type_of_members_uncached(&members),
        };
        // For `module` and `exports`, `getTypeOfVariableOrParameterOrPropertyWorker` returns
        // without `popTypeResolution`: only a `pushTypeResolution` that fails reports.
        let is_module_exports = table_flags.contains(SymFlags::MODULE_EXPORTS);
        let serial = self.frames.last().map_or(0, |frame| frame.serial);
        // A stale entry above the alias hides it from `findResolutionCycleStartIndex`, so a nested
        // call may have resolved it too.
        let is_hidden_alias = table_flags.contains(SymFlags::ALIAS)
            && self.hir(sym.file).is_js()
            && self.is_below_stale_resolution(self.stack.len() - 1);
        let is_alias_in_cycle = table_flags.contains(SymFlags::ALIAS)
            && self.frames.last().is_some_and(|frame| frame.circular)
            && self.hir(sym.file).is_js();
        let left = match is_module_exports {
            true => self.leave_without_pop(sym),
            false => self.leave(Query::Symbol(sym)),
        };
        // In the cycle the alias had the error type.
        if is_alias_in_cycle && left.is_ok() {
            // As in `cycle_result`.
            self.task.stop_writing_immediately();
            self.cache_types_of_exprs_in_cycle(sym.file, serial);
        }
        if self.left_a_cycle && !is_module_exports {
            let ty = self.type_of_circular_symbol(sym, flags, value_declaration, Some(ty));
            let is_unassigned = matches!(value_declaration,
                Some((file, Decl::Var(pat) | Decl::Param(pat)))
                    if self.is_deferred_to_assign_parameter_type(file, pat, ty));
            let stored_type = if is_unassigned {
                ty
            } else if table_flags.contains(SymFlags::ALIAS) {
                // `getTypeOfAlias` assigns it regardless of what a nested call assigned.
                let stored = self.cycle_result();
                self.assign_type_of_alias(sym, ty, stored, serial)
            } else {
                let stored = self.cycle_result();
                self.p.symbol_types.insert(&self.task, sym, ty, stored)
            };
            let first = declarations.first().copied();
            match value_declaration {
                Some((_, Decl::Member(_))) if flags.intersects(SymFlags::ACCESSOR) => {
                    self.report_circular_accessors(sym, &members);
                }
                Some((_, Decl::Member(_) | Decl::Expando(_) | Decl::ThisProperty(_))) => {
                    self.report_circularity_error_of_property(sym, value_declaration, first, ty);
                }
                _ if flags.contains(SymFlags::ALIAS) && !flags.intersects(SymFlags::VALUE) => {
                    self.report_circularity_error_of_alias(sym);
                }
                _ if flags.intersects(SymFlags::VARIABLE | SymFlags::PROPERTY) => {
                    self.report_circularity_error_of_property(sym, value_declaration, first, ty);
                }
                _ => {}
            }
            // `getTypeOfVariableOrParameterOrProperty` returns its own result, whatever a resolution inside it assigned.
            // The caller gets the same as below.
            if !is_variable_or_property(flags, value_declaration)
                && (flags.intersects(SymFlags::ACCESSOR) || table_flags.contains(SymFlags::ALIAS))
            {
                return stored_type;
            }
            if stored_type != ty {
                self.note_unassigned_type();
            }
            // Its next request reports the cycle.
            if is_unassigned
                && self.serialization_level >= super::sink::MAX_SERIALIZATION_LEVEL
                && let Some(&floor) = self.printing_floors.last()
            {
                self.mark_tainted_from(floor);
            }
            return ty;
        }
        // `getTypeOfAccessors`: `links.resolvedType` is assigned only if it's nil, and the caller
        // gets that value. `getTypeOfVariableOrParameterOrProperty` returns its own.
        if flags.intersects(SymFlags::ACCESSOR)
            && let Some(known) = self.p.symbol_types.get(&self.task, &sym)
        {
            return known;
        }
        match left {
            // As in `resolve_type_of_pat`.
            _ if matches!(value_declaration, Some((file, Decl::Var(pat) | Decl::Param(pat)))
                if self.is_deferred_to_assign_parameter_type(file, pat, ty)) => {}
            // `getTypeOfEnumMember` assigns `links.resolvedType` regardless of what a nested call
            // assigned.
            Ok(stored) if table_flags.contains(SymFlags::ENUM_MEMBER) => {
                self.p.symbol_types.rewrite(&self.task, sym, ty, stored);
                self.recent_symbol_types.forget(sym);
            }
            Ok(stored) => {
                let assigned = self.p.symbol_types.insert(&self.task, sym, ty, stored);
                if assigned != ty {
                    // So does `getTypeOfAlias`.
                    if !table_flags.contains(SymFlags::ALIAS)
                        || self.assign_type_of_alias(sym, ty, stored, serial) != ty
                    {
                        self.note_unassigned_type();
                    }
                    // A resolution inside this one assigned another type, which every later request gets. Each pass of
                    // `resolveCall` checks the arguments again, so an argument that's being checked with `ty` isn't cached.
                    if !flags.contains(SymFlags::ALIAS) {
                        self.note_checked_again_with_assigned_type(match value_declaration {
                            Some((_, Decl::Var(_))) => CheckedAgain::Variable,
                            _ => CheckedAgain::Property,
                        });
                    }
                }
            }
            // As for a getter of an object literal (`type_of_literal_prop`): the first visit that ends assigns.
            Err(_)
                if flags.intersects(SymFlags::ACCESSOR)
                    && self.stack.contains(&Query::Symbol(sym))
                    && (self.left_frame).is_some_and(|frame| self.rejected_at < frame.serial)
                    && !(self.types().object_flags(ty)).contains(ObjectFlags::HAS_UNRESOLVED) =>
            {
                let first = Query::Symbol(sym);
                self.p
                    .symbol_types
                    .insert(&self.task, sym, ty, Stored::new());
                self.note_result(first);
                self.store_results_below_first_result(first);
            }
            Err(open) => {
                // As above. In JavaScript only if a nested call has assigned another type.
                if table_flags.contains(SymFlags::ALIAS)
                    && ty != TypeId::UNRESOLVED
                    && (!self.hir(sym.file).is_js()
                        || (self.p.symbol_types.get(&self.task, &sym))
                            .is_some_and(|assigned| assigned != ty))
                    && let Some(stored) = self.stored_in_cycle()
                {
                    return self.assign_type_of_alias(sym, ty, stored, serial);
                }
                let is_pattern_element = self.is_assigned_in_cycle(value_declaration, ty);
                if is_pattern_element && let Some(stored) = self.stored_in_cycle() {
                    self.p.symbol_types.insert(&self.task, sym, ty, stored);
                    return ty;
                }
                let left_frame = self.left_frame;
                if is_pattern_element
                    && let Some(stored) = self.incomplete_flow_result(Query::Symbol(sym))
                {
                    self.p.symbol_types.insert(&self.task, sym, ty, stored);
                    return ty;
                }
                self.left_frame = left_frame;
                self.cache_provisionally(Query::Symbol(sym), u64::from(ty.0), open);
                let assigned = self.p.symbol_types.get(&self.task, &sym);
                if assigned.is_none()
                    && table_flags.contains(SymFlags::ALIAS)
                    && self.hir(sym.file).is_js()
                {
                    self.provisional_aliases.insert(sym);
                }
                if assigned.is_some_and(|assigned| assigned != ty)
                    && (!is_hidden_alias
                        || self.assign_type_of_alias(sym, ty, Stored::new(), serial) != ty)
                {
                    self.note_unassigned_type();
                }
            }
        }
        ty
    }

    /// `getTypeOfSymbol` of the property `sym` that the parameter named `pat` declares, while the type of the parameter
    /// is being resolved or once it's assigned. They're two symbols, so the property gets a resolution of its own, which
    /// evaluates the declaration again, whatever the parameter has been assigned in the meantime.
    #[cold]
    #[inline(never)]
    fn type_of_property_of_parameter_in_flight(
        &mut self,
        sym: Sym,
        file: FileId,
        pat: PatId,
    ) -> TypeId {
        let query = Query::Symbol(sym);
        if let Some(raw) = self.provisional(query) {
            return TypeId(raw as u32);
        }
        let is_entered = self.enter(query);
        if !is_entered && !self.found_cycle {
            return TypeId::UNRESOLVED;
        }
        if is_entered {
            let ty = self.type_of_pat_uncached(file, pat);
            match self.leave(query) {
                _ if self.left_a_cycle => {}
                Ok(stored) => {
                    self.p.symbol_types.insert(&self.task, sym, ty, stored);
                    return ty;
                }
                Err(open) => {
                    self.cache_provisionally(query, u64::from(ty.0), open);
                    return ty;
                }
            }
        }
        let ty = circularity_error_type(self.type_annotation_of_pat(file, pat));
        let stored = self.cycle_result();
        self.p.symbol_types.insert(&self.task, sym, ty, stored);
        self.report_circularity_error_of_pat(query, file, pat);
        ty
    }

    /// Call after storing the result of a visit inside another visit of the same query, for which `leave` has returned
    /// `Err`. tsc has also assigned the types of the variables and the return types that were resolved on the way to it,
    /// and nothing asks for them again from there.
    /// The same is true of them: their frames only inherited that they're non-cacheable. What was reported on the way
    /// isn't reported again either, so it belongs to `first`, the query of that result.
    pub(super) fn store_results_below_first_result(&mut self, first: Query) {
        let Some(frame) = self.left_frame.take() else {
            return;
        };
        let reported_from = (frame.reported_from as usize).min(self.reported.len());
        self.log_reported_of(first, reported_from);
        // Bit 128 is no event: what it reported moves to `first` above.
        let is_below = |entry: &Provisional| {
            entry.own_serial > frame.serial
                && entry.from == u32::MAX
                && entry.event_bits & !128 == 0
        };
        let below = (self.provisional.iter()).filter(|(_, entry)| is_below(entry));
        let below: Vec<(Query, TypeId)> = below
            .map(|(&q, entry)| (q, TypeId(entry.raw as u32)))
            .collect();
        for (q, ty) in below {
            let stored = Stored::new();
            match q {
                // `getTypeOfAlias` assigns what the outer call returns.
                Query::Symbol(sym)
                    if is_variable_or_property(
                        self.files().flags(sym),
                        self.files().value_declaration(sym),
                    ) =>
                {
                    self.p.symbol_types.insert(&self.task, sym, ty, stored);
                }
                Query::Pat(file, pat) | Query::ParameterSymbol(file, pat) => {
                    (self.p.pat_types).insert(&self.task, (file, pat), (ty, false), stored);
                }
                Query::Return(file, func) => {
                    (self.p.fn_return_types).insert(&self.task, (file, func), (ty, false), stored);
                }
                Query::LiteralProp(file, p) => {
                    (self.p.literal_prop_types).insert(&self.task, (file, p), ty, stored);
                }
                _ => continue,
            }
            self.note_result(q);
        }
    }

    /// `getTypeOfAlias` assigns `links.resolvedType` regardless of what a nested call assigned. `serial` is that of the
    /// frame of `alias`. Returns `links.resolvedType`.
    #[cold]
    #[inline(never)]
    fn assign_type_of_alias(
        &mut self,
        alias: Sym,
        ty: TypeId,
        stored: Stored,
        serial: u64,
    ) -> TypeId {
        if self.hir(alias.file).is_js()
            && let Some(assigned) = self.p.symbol_types.get(&self.task, &alias)
            && assigned != ty
        {
            if self.provisional_aliases.contains(&alias) {
                return assigned;
            }
            // As in `cycle_result`.
            self.task.stop_writing_immediately();
            self.cache_types_of_exprs_in_cycle(alias.file, serial);
        }
        (self.p.symbol_types).rewrite(&self.task, alias, ty, stored);
        self.recent_symbol_types.forget(alias);
        ty
    }

    /// `reportCircularityError`, where `popTypeResolution` finds the cycle. `at` is the range of
    /// `symbol.ValueDeclaration`. `ty` is the result of `circularity_error_type` for it.
    /// `is_bare_parameter` means it's a parameter without an initializer.
    pub(super) fn report_circularity_error(
        &mut self,
        owner: Query,
        at: (FileId, u32, u32),
        name: Arg<'_>,
        ty: TypeId,
        is_bare_parameter: bool,
    ) {
        let code = if ty == TypeId::ERROR {
            2502
        } else if self.module_options(at.0).no_implicit_any && !is_bare_parameter {
            7022
        } else {
            return;
        };
        let err = self.new_diagnostic(at, code, &[name]);
        self.add_diagnostic_of(Some(owner), err);
    }

    /// `reportCircularityError(symbol)` in `getTypeOfVariableOrParameterOrPropertyWorker`, both
    /// where `pushTypeResolution` fails and where `popTypeResolution` finds the cycle, for a `sym`
    /// whose `value_declaration` isn't a variable, parameter or binding element. `first` is
    /// `symbol.Declarations[0]`. `ty` is the type it returns.
    #[cold]
    #[inline(never)]
    fn report_circularity_error_of_property(
        &mut self,
        sym: Sym,
        value_declaration: Option<(FileId, Decl)>,
        first: Option<(FileId, Decl)>,
        ty: TypeId,
    ) {
        let owner = Query::Symbol(sym);
        match value_declaration {
            Some((file, Decl::Member(member))) => {
                let (hir, end) = (self.hir(file), self.end_of_member_name(file, member));
                let start = hir[member].name_pos;
                // `getNameOfSymbolAsWritten`: the name in the first declaration that has one. The default library's text
                // isn't stored.
                let name = match first {
                    Some(named) if named != (file, Decl::Member(member)) => Arg::Sym(sym),
                    _ if hir.text.is_empty() => Arg::Sym(sym),
                    _ => Arg::Bytes(&hir.text[start as usize..end as usize]),
                };
                self.report_circularity_error(owner, (file, start, end), name, ty, false);
            }
            Some((file, Decl::Expando(declaration) | Decl::ThisProperty(declaration))) => {
                let source_name = self.name_of_assignment_declaration(file, declaration);
                let name = match &source_name {
                    Some(source_name) => Arg::Bytes(source_name),
                    None => Arg::Atom(self.files().symbol(sym).name),
                };
                let at = (
                    file,
                    self.start_inside_parentheses(file, declaration),
                    self.end_inside_parentheses(file, declaration),
                );
                self.report_circularity_error(owner, at, name, ty, false);
            }
            _ => {
                if let Some(at) = self.span_of_export_value_declaration(sym) {
                    self.report_circularity_error(owner, at, Arg::Sym(sym), ty, false);
                }
            }
        }
    }

    /// `report_circularity_error` for the variable, parameter or binding element whose name is
    /// `pat`.
    pub(super) fn report_circularity_error_of_pat(
        &mut self,
        owner: Query,
        file: FileId,
        pat: PatId,
    ) {
        let hir = self.hir(file);
        // `symbolToString`: `DeclarationNameToString` of a pattern is its text.
        let name = match hir[pat].kind {
            PatKind::Ident(name) => Arg::Atom(name),
            PatKind::Object(_) | PatKind::Array(_) => {
                Arg::Bytes(&hir.text[hir[pat].pos as usize..hir[pat].end as usize])
            }
            PatKind::Missing => return,
        };
        // `GetErrorRangeForNode`: a parameter's range isn't its name. It begins at the parameter's
        // start, modifiers and `...` included.
        let (is_bare_parameter, start, end) = match self.bound(file).pat_parent[pat.idx()] {
            PatParent::Param(p) => (
                hir[p].default.is_none(),
                hir[p].pos,
                self.end_of_param(file, p),
            ),
            _ => (
                false,
                hir[pat].pos,
                self.end_of_token_at(file, hir[pat].pos),
            ),
        };
        let ty = circularity_error_type(self.type_annotation_of_pat(file, pat));
        self.report_circularity_error(owner, (file, start, end), name, ty, is_bare_parameter);
    }

    /// The tail of `getTypeOfAlias`, where `popTypeResolution` finds the cycle:
    /// `reportCircularityError(core.OrElse(exportSymbol, symbol))`.
    fn report_circularity_error_of_alias(&mut self, alias: Sym) {
        let (owner, files) = (Query::Symbol(alias), self.files());
        match self.target_of_alias_declaration(alias) {
            AliasTarget::Property(object, name, _) => {
                if let Some(prop) = self.property_of_alias_target(object, name)
                    && let Some(declaration) = self.value_declaration_of_prop(prop)
                    && self.is_cycle_found_in_time(declaration.0)
                {
                    self.report_circularity_error_at(owner, declaration, Arg::Prop(prop));
                }
            }
            export_symbol => {
                let symbol = export_symbol.symbol().unwrap_or(alias);
                let declaration = (files.value_declaration(symbol))
                    .or_else(|| files.declaration_of_alias_symbol(symbol));
                if declaration.is_some_and(|(file, _)| self.is_cycle_found_in_time(file)) {
                    self.report_circularity_error_of_symbol(owner, symbol);
                }
            }
        }
    }

    /// True if a single checker, which visits the files in program order, would find the cycle of
    /// the frame `leave` has just popped before it collects `file`'s diagnostics. A file's check
    /// reaches the same cycle only from a query that encloses all of it, so not from a query above
    /// the lowest circular frame. `is_reported_in_time` considers every frame.
    fn is_cycle_found_in_time(&self, file: FileId) -> bool {
        let Some(start) = self.frames.iter().position(|frame| frame.circular) else {
            return true;
        };
        let is_in_time = |visited: FileId| self.is_checked_no_later_than(visited, file);
        self.task.file.is_none_or(is_in_time)
            || self.stack[..=start].iter().any(|&q| match q {
                // `checkAliasSymbol`
                Query::AliasTarget(alias) => is_in_time(alias.file),
                _ => q.syntax().is_none_or(is_in_time),
            })
    }

    /// `reportCircularityError`
    fn report_circularity_error_of_symbol(&mut self, owner: Query, symbol: Sym) {
        let files = self.files();
        if let Some(declaration) = files.value_declaration(symbol) {
            self.report_circularity_error_at(owner, declaration, Arg::Sym(symbol));
        } else if files.flags(symbol).contains(SymFlags::ALIAS)
            && let Some((file, node)) = files.declaration_of_alias_symbol(symbol)
            && let Some(at) = self.span_of_alias_declaration(Sym { file, ..symbol }, node)
        {
            let diagnostic = self.new_diagnostic(at, 2303, &[Arg::Sym(symbol)]);
            self.add_diagnostic_of(Some(owner), diagnostic);
        }
    }

    /// `reportCircularityError` for a symbol that has the `ValueDeclaration` `declaration` and is
    /// printed as `name`.
    fn report_circularity_error_at(
        &mut self,
        owner: Query,
        (file, declaration): (FileId, Decl),
        name: Arg<'_>,
    ) {
        if let Decl::Var(pat) | Decl::Param(pat) = declaration {
            return self.report_circularity_error_of_pat(owner, file, pat);
        }
        let Some((start, end)) = self.error_range_of_declaration(file, declaration) else {
            return;
        };
        let ty = circularity_error_type(self.type_node_of_declaration(file, declaration));
        let is_bare_parameter = matches!(declaration, Decl::ParameterProperty(p) if self.hir(file)[p].default.is_none());
        self.report_circularity_error(owner, (file, start, end), name, ty, is_bare_parameter);
    }

    /// `declaration.Type()`
    pub(super) fn type_node_of_declaration(&self, file: FileId, declaration: Decl) -> TypeNodeId {
        let hir = self.hir(file);
        match declaration {
            Decl::Var(pat) | Decl::Param(pat) => self.type_annotation_of_pat(file, pat),
            Decl::ParameterProperty(p) => hir[p].ty,
            Decl::Fn(func) => hir[func].ret,
            Decl::Member(m) if hir[m].func.is_some() => hir[hir[m].func].ret,
            Decl::Member(m) => hir[m].ty,
            Decl::Property(p) => match hir[p].kind {
                PropKind::Init | PropKind::Shorthand => hir.jsdoc_type(JsDocTypeOwner::Prop(p)),
                PropKind::Spread => TypeNodeId::NONE,
                _ if hir[p].value.is_none() => TypeNodeId::NONE,
                PropKind::Method | PropKind::Getter | PropKind::Setter => {
                    match hir[hir[p].value].kind {
                        ExprKind::Fn(func) => hir[func].ret,
                        _ => TypeNodeId::NONE,
                    }
                }
            },
            Decl::ExportExpr(statement) => hir.jsdoc_type(JsDocTypeOwner::Export(statement)),
            Decl::ModuleExports(assignment)
            | Decl::ExportsProperty(assignment)
            | Decl::Expando(assignment)
            | Decl::ThisProperty(assignment) => hir.jsdoc_type(JsDocTypeOwner::Assign(assignment)),
            _ => TypeNodeId::NONE,
        }
    }

    /// The error range of `symbol.ValueDeclaration` for `export default e`, `export = e`, `module.exports = e`, `exports.a = e`, and for
    /// the CommonJS variables `exports` and `module`, whose declaration is the source file (`declareCommonJSVariable`).
    fn span_of_export_value_declaration(&self, sym: Sym) -> Option<(FileId, u32, u32)> {
        let (file, declaration) = self.files().value_declaration(sym)?;
        let is_export = matches!(
            declaration,
            Decl::ExportExpr(_)
                | Decl::ModuleExports(_)
                | Decl::ExportsProperty(_)
                | Decl::CommonJsVariable
        );
        let (start, end) = self.error_range_of_declaration(file, declaration)?;
        is_export.then_some((file, start, end))
    }

    /// The type of `sym`, which has `flags` and `value_declaration`, when the resolution of its
    /// type depends on itself. `resolved` is the resolved type if `popTypeResolution` found the
    /// cycle, or `None` if `pushTypeResolution` found it.
    fn type_of_circular_symbol(
        &self,
        sym: Sym,
        flags: SymFlags,
        value_declaration: Option<(FileId, Decl)>,
        resolved: Option<TypeId>,
    ) -> TypeId {
        // `getTypeOfAlias`
        if flags.contains(SymFlags::ALIAS) && !flags.intersects(SymFlags::VALUE) {
            return resolved.unwrap_or(TypeId::ERROR);
        }
        // `getTypeOfAccessors`: `errorType` where `pushTypeResolution` finds the cycle, `anyType`
        // where `popTypeResolution` does.
        if flags.intersects(SymFlags::ACCESSOR) {
            return resolved.map_or(TypeId::ERROR, |_| TypeId::ANY);
        }
        // `symbol.ValueDeclaration.Type()`
        if let Some((file, member @ Decl::Member(_))) = value_declaration {
            return circularity_error_type(self.type_node_of_declaration(file, member));
        }
        for (file, decl) in self.files().decls_of(sym) {
            let hir = self.hir(file);
            let annotation = match decl {
                Decl::Var(pat) | Decl::Param(pat) => self.type_annotation_of_pat(file, pat),
                Decl::Member(m) => hir[m].ty,
                Decl::ExportExpr(stmt) => hir.jsdoc_type(JsDocTypeOwner::Export(stmt)),
                Decl::Expando(e) | Decl::ThisProperty(e) => {
                    hir.jsdoc_type(JsDocTypeOwner::Assign(e))
                }
                Decl::ModuleExports(_) | Decl::ExportsProperty(_) => {
                    match self.commonjs_value_declaration(self.files().symbol(sym)) {
                        Some(assignment) => hir.jsdoc_type(JsDocTypeOwner::Assign(assignment)),
                        None => TypeNodeId::NONE,
                    }
                }
                _ => continue,
            };
            return circularity_error_type(annotation);
        }
        TypeId::ANY
    }

    /// `getTypeOfVariableOrParameterOrProperty` when `pushTypeResolution` fails: the type
    /// `reportCircularityError` returns is assigned to `links.resolvedType`. The next request
    /// doesn't reach `pushTypeResolution`, so a resolution that begins after this one isn't in the
    /// cycle. In `const a = [g(), h()]`, where both functions return `a`, only `g` is.
    /// `typeResolutionHasProperty` is also true for the resolution in progress.
    fn cache_circularity_error_type(
        &mut self,
        sym: Sym,
        flags: SymFlags,
        value_declaration: Option<(FileId, Decl)>,
        ty: TypeId,
    ) -> TypeId {
        if !is_variable_or_property(flags, value_declaration) {
            return ty;
        }
        if let Some((file, Decl::Var(pat) | Decl::Param(pat))) = value_declaration
            && !self.cache_circularity_error_type_of_pat(file, pat, ty)
        {
            return ty;
        }
        let stored = self.cycle_result();
        self.note_result(Query::Symbol(sym));
        self.p.symbol_types.insert(&self.task, sym, ty, stored)
    }

    /// `cache_circularity_error_type` for the name `pat`. Returns `false` without caching anything
    /// for `isParameterOfContextSensitiveSignature`.
    pub(super) fn cache_circularity_error_type_of_pat(
        &mut self,
        file: FileId,
        pat: PatId,
        ty: TypeId,
    ) -> bool {
        if let PatParent::Param(p) = root_declaration(self.bound(file), pat)
            && self.is_parameter_of_context_sensitive_signature(file, p)
        {
            return false;
        }
        if self.is_in_pattern_assigned_unknown(file, pat) {
            return false;
        }
        self.note_circular_before_parameter_symbol(file, pat);
        let stored = self.cycle_result();
        self.note_result(Query::Pat(file, pat));
        self.note_result(Query::ParameterSymbol(file, pat));
        self.p
            .pat_types
            .insert(&self.task, (file, pat), (ty, true), stored);
        true
    }

    /// Called when `reportCircularityError` gives the name `pat` its type. See
    /// `circular_before_parameter_symbol`.
    fn note_circular_before_parameter_symbol(&mut self, file: FileId, pat: PatId) {
        if let PatParent::Param(p) = root_declaration(self.bound(file), pat)
            && self.is_resolved_on_request(file, p)
            && !self.is_parameter_symbol_resolved(file, p)
        {
            self.circular_before_parameter_symbol.insert((file, pat));
        }
    }

    /// `isParameterOfContextSensitiveSignature`, where `GetRootDeclaration` is the parameter `p`.
    pub(super) fn is_parameter_of_context_sensitive_signature(
        &self,
        file: FileId,
        p: ParamId,
    ) -> bool {
        let bound = self.bound(file);
        let func = bound.param_fn[p.idx()];
        matches!(bound.fns[func.idx()].owner, FnOwner::Expr(owner)
            if self.is_context_sensitive_function_or_method(file, func, owner))
    }

    /// `declaration.Type()` of the variable declaration, parameter or binding element whose name is `pat`.
    pub(super) fn type_annotation_of_pat(&self, file: FileId, pat: PatId) -> TypeNodeId {
        match self.bound(file).pat_parent[pat.idx()] {
            PatParent::Var(d) => self.hir(file)[d].ty,
            PatParent::Param(p) => self.hir(file)[p].ty,
            _ => TypeNodeId::NONE,
        }
    }

    fn type_of_symbol_uncached(&mut self, sym: Sym) -> TypeId {
        // `c.valueSymbolLinks.Get(c.undefinedSymbol).resolvedType = c.undefinedWideningType`
        if sym == self.files().undefined_symbol {
            return self.undefined_widening();
        }
        // `cloneTypeAsModuleType` assigns the type of the symbol it creates. A symbol created by
        // `combineValueAndTypeSymbols` has the type of the value.
        if let Some((alias, kind)) = self.files().alias_of_transient_symbol(sym)
            && let Some(ty) = match kind {
                TransientKind::Combined => {
                    self.symbol_from_variable(alias).map(|(object, name)| {
                        self.type_of_alias_target(AliasTarget::Property(object, name, None))
                    })
                }
                TransientKind::ModuleClone => self.type_of_namespace_import(alias),
            }
        {
            return ty;
        }
        let flags = self.files().flags(sym);
        // `getTypeOfSymbol`: the alias case comes last, so a local value declaration of the name
        // takes precedence.
        if flags.contains(SymFlags::ALIAS) && !flags.intersects(SymFlags::VALUE) {
            return self.type_of_alias(sym);
        }
        // `getTypeOfVariableOrParameterOrPropertyWorker`: `exports` has the type of the module as
        // `require` returns it, and `module` contains it.
        if flags.contains(SymFlags::MODULE_EXPORTS) {
            if self.files().symbol(sym).name == known::exports {
                let module = self.files().file_symbol(sym.file);
                let value = self.resolve_external_module_symbol(module);
                return self.type_of_alias_target(value);
            }
            // `newAnonymousType(symbol, symbol.Members, ..)`
            let property = self.bound(sym.file).module_exports_property;
            let prop = Prop {
                name: known::exports,
                flags: PropFlags::empty(),
                source: PropSource::Symbol(self.files().sym(sym.file, property)),
                mapper: MapperId::IDENTITY,
                name_type: TypeId::UNRESOLVED,
            };
            return self.synth(Shape {
                props: vec_from_iter_in([prop], self.arena),
                ..Shape::new_in(self.arena)
            });
        }
        if flags.intersects(SymFlags::VARIABLE) {
            for (file, decl) in self.files().decls_of(sym) {
                if let Decl::Var(pat) | Decl::Param(pat) = decl {
                    return self.type_of_pat(file, pat);
                }
                // `getTargetOfImportClause` for `import source x from "m"`
                if matches!(decl, Decl::ImportDefault(_)) && !flags.contains(SymFlags::ALIAS) {
                    return self.global_ref_checked(known::AbstractModuleSource, &[]);
                }
            }
        }
        if let Some(ty) = self.type_of_assignment_declarations(sym) {
            return ty;
        }
        if flags.contains(SymFlags::CLASS) {
            return self.type_of_class_value(sym);
        }
        if flags.contains(SymFlags::FUNCTION) {
            let mut mapper = MapperId::IDENTITY;
            for (file, decl) in self.files().decls_of(sym) {
                if let Decl::Fn(f) = decl {
                    let scope = self.bound(file).fns[f.idx()].scope;
                    let parent = self.bound(file).scopes[scope.idx()].parent;
                    mapper = self.identity_mapper(file, parent);
                    // `checkFunctionExpressionOrObjectLiteralMethod`: the type of a function expression is the type of its symbol.
                    if matches!(self.bound(file).fns[f.idx()].owner, FnOwner::Expr(_)) {
                        return self.intern_key(TypeKey::Fns {
                            decls: &[(file, f)],
                            mapper,
                        });
                    }
                    break;
                }
            }
            // `couldContainTypeVariables` is false for the type of a module wrapper symbol, so it's never instantiated.
            if self.files().is_module_wrapper_symbol(sym) {
                mapper = MapperId::IDENTITY;
            }
            return self.intern(TypeData::Anon {
                origin: Origin::Function(sym),
                mapper,
            });
        }
        if flags.intersects(SymFlags::ENUM) {
            return self.intern(TypeData::Anon {
                origin: Origin::EnumObject(sym),
                mapper: MapperId::IDENTITY,
            });
        }
        if flags.contains(SymFlags::ENUM_MEMBER) {
            let ty = self.declared_type(sym);
            return self.fresh(ty);
        }
        if flags.contains(SymFlags::VALUE_MODULE) {
            if sym == self.files().global_this_symbol {
                return self.intern(TypeData::Anon {
                    origin: Origin::GlobalThis,
                    mapper: MapperId::IDENTITY,
                });
            }
            // Nothing is known about `declare module "m";`.
            if self.files().is_shorthand_ambient_module_symbol(sym) {
                return TypeId::ANY;
            }
            if self.p.aot_symbols.is_bun_module_without_values(sym) {
                return TypeId::ANY;
            }
            return self.intern(TypeData::Anon {
                origin: Origin::Module(sym),
                mapper: MapperId::IDENTITY,
            });
        }
        if flags.contains(SymFlags::PROPERTY) {
            for (file, decl) in self.files().decls_of(sym) {
                if let Decl::ExportExpr(stmt) = decl
                    && let StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) =
                        self.hir(file)[stmt].kind
                {
                    // `declaration.Type()`
                    let annotation = self.hir(file).jsdoc_type(JsDocTypeOwner::Export(stmt));
                    if annotation.is_some() {
                        return self.type_from_node(file, annotation);
                    }
                    // A literal type is preserved, except in a JSON file
                    // (`getTypeOfVariableOrParameterOrPropertyWorker`).
                    let hir = self.hir(file);
                    let is_json = hir.kind == FileKind::Json;
                    // `len(statements) == 0`: the value of a text without a token is an object
                    // literal at its end (`json_text`).
                    if is_json && hir.text.get(hir[e].pos as usize).is_none() {
                        return TypeId::EMPTY_OBJECT;
                    }
                    let ty = self.type_of_expr(file, e);
                    return if is_json || self.is_made_by_loader(file) {
                        self.widened(ty)
                    } else {
                        self.widened_for_declaration(ty, None)
                    };
                }
            }
        }
        if !flags.intersects(SymFlags::VALUE) {
            // A symbol that isn't a value has the error type.
            return TypeId::ERROR;
        }
        TypeId::UNRESOLVED
    }

    /// `getTypeOfVariableOrParameterOrPropertyWorker`, `case KindBinaryExpression, KindCallExpression`. `None` if
    /// `symbol.ValueDeclaration` is neither.
    fn type_of_assignment_declarations(&mut self, sym: Sym) -> Option<TypeId> {
        let files = self.files();
        // Fast path, since every class, function and enum gets here: late binding only adds to
        // symbols that assignments declare.
        let (value_declaration, declarations) =
            match files.flags(sym).contains(SymFlags::ASSIGNMENT) {
                true => {
                    let (_, value_declaration, declarations) = self.merged_symbol_of_property(sym);
                    (value_declaration, declarations)
                }
                false => (files.value_declaration(sym), files.decls_of(sym)),
            };
        let (file, value_declaration) = assignment_declaration(value_declaration?)?;
        Some(self.get_widened_type_for_assignment_declaration(
            file,
            files.symbol(sym).name,
            &declarations,
            value_declaration,
        ))
    }

    /// `getTypeOfAlias`
    pub(super) fn type_of_alias(&mut self, sym: Sym) -> TypeId {
        let target_symbol = self.resolve_alias(sym);
        // `exportSymbol`: whatever it requests is resolved from here on, even if `resolveAlias` was
        // rejected. `report_circularity_error_of_alias` requests the symbol itself.
        self.target_of_alias_declaration(sym);
        if target_symbol == AliasTarget::Unknown {
            self.check_export_symbol_of_alias(sym);
        }
        match target_symbol {
            AliasTarget::Symbol(target) if target == sym => TypeId::ERROR,
            // "It only makes sense to get the type of a value symbol." Only a target that's merged with another alias
            // needs the test here.
            AliasTarget::Symbol(target)
                if self.files().flags(target).contains(SymFlags::ALIAS)
                    && !self.get_symbol_flags(target).intersects(SymFlags::VALUE) =>
            {
                TypeId::ERROR
            }
            target => self.type_of_alias_target(target),
        }
    }

    /// `resolveAlias`. `Files::alias_links` has `getTargetOfAliasDeclaration` as far as it can be
    /// resolved by name. The part that needs types is added here.
    pub(super) fn resolve_alias(&mut self, alias: Sym) -> AliasTarget {
        self.resolve_alias_ex(alias, false)
    }

    /// `getTargetOfAliasDeclaration(getDeclarationOfAliasSymbol(alias))` when `resolveAlias` isn't
    /// the caller. It doesn't push a resolution, recomputes regardless of `aliasTarget`, and
    /// doesn't resolve an alias it finds. `Unknown` means nil.
    fn target_of_alias_declaration(&mut self, alias: Sym) -> AliasTarget {
        self.resolve_alias_ex(alias, true)
    }

    /// For `dont_resolve_alias`, see `target_of_alias_declaration`.
    #[inline(never)]
    fn resolve_alias_ex(&mut self, alias: Sym, dont_resolve_alias: bool) -> AliasTarget {
        let files = self.files();
        let mut at = alias;
        // The aliases from `alias` to `at`. `resolveIndirectionAlias`: each is being resolved while
        // the next one is. They're only entered where a type is requested.
        let mut resolving: SmallVec<[Sym; 4]> = SmallVec::new();
        // Every alias in a cycle has a `circularity`, so the walk ends.
        loop {
            if !files.flags(at).contains(SymFlags::ALIAS) {
                return AliasTarget::Symbol(at);
            }
            let links = files.alias_links(at);
            if !dont_resolve_alias {
                if links.circularity.is_some() {
                    return AliasTarget::Unknown;
                }
                resolving.push(at);
            }
            if let Some(module) = self.module_of_namespace_import_or_export(at) {
                if !self.enter_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
                let created = self.resolve_es_module_symbol(at, module);
                if !self.leave_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
                if let Some(created) = created {
                    return created;
                }
            }
            let immediate_target = match self.target_of_module_default(at, &resolving) {
                Some(AliasTarget::Symbol(target)) => Some(target),
                Some(target) => return target,
                None => links.immediate_target,
            };
            // `getExportOfModule` of `getExternalModuleMember`, which comes after `symbolFromVariable`.
            let mut module_with_exports_to_resolve = self.module_with_exports_to_resolve(at);
            // `symbolFromVariable` of `getExternalModuleMember`, where the result depends on it:
            // the tables have no `symbolFromModule`, or one to combine it with.
            let combined = files.combined_symbol(at);
            let mut symbol_from_variable = None;
            if (immediate_target.is_none() || combined.is_some())
                && let Some((module, name)) = self.imported_from_export_equals(at)
            {
                if !self.enter_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
                let object = self.owner_of_exported_property(module, name);
                let type_or_namespace = object.and_then(|object| {
                    let property = self.symbol_declaring_property(object, name)?;
                    let symbol = match dont_resolve_alias || combined.is_some() {
                        true => property,
                        false => self.resolve_symbol(property).symbol()?,
                    };
                    let is_type_or_namespace =
                        (files.flags(symbol)).intersects(SymFlags::TYPE | SymFlags::NAMESPACE);
                    is_type_or_namespace.then_some(symbol)
                });
                if let Some(module) = module_with_exports_to_resolve.take() {
                    self.resolve_exports_of_module(module);
                }
                if !self.leave_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
                // `combineValueAndTypeSymbols` returns such a `valueSymbol` unchanged.
                if let Some(symbol) = type_or_namespace {
                    return AliasTarget::Symbol(symbol);
                }
                symbol_from_variable = object.map(|object| (object, name));
            }
            if let Some(module) = module_with_exports_to_resolve {
                if !self.enter_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
                self.resolve_exports_of_module(module);
                if !self.leave_alias_targets(&resolving) {
                    return AliasTarget::Unknown;
                }
            }
            let Some(next) = immediate_target else {
                let symbol_from_module = self.synthetic_default_from_module(at, &resolving);
                // `combineValueAndTypeSymbols`: the property is the value. The `default` that
                // `createDefaultPropertyWrapperForModule` creates is an alias without a
                // declaration. Combined with the `export =`, it resolves the way the `export =`
                // does.
                let symbol_from_variable = symbol_from_variable.filter(|&(object, _)| {
                    symbol_from_module.is_none() || !self.has_default_property_wrapper(object)
                });
                if let Some((object, name)) = symbol_from_variable {
                    return AliasTarget::Property(object, name, None);
                }
                let Some(next) = symbol_from_module else {
                    // `getExternalModuleMember`: `errorNoModuleMemberSymbol`
                    if let Some((file, member)) = self.missing_module_member_of(at) {
                        if !self.enter_alias_targets(&resolving) {
                            return AliasTarget::Unknown;
                        }
                        self.resolve_exports_for_missing_member(at, file, member);
                        if !self.leave_alias_targets(&resolving) {
                            return AliasTarget::Unknown;
                        }
                    }
                    return self.resolved_symbol_of_alias_like_expression(at, &resolving);
                };
                if dont_resolve_alias {
                    return AliasTarget::Symbol(next);
                }
                at = next;
                continue;
            };
            if let (Some(combined), Some(_)) = (combined, symbol_from_variable) {
                return AliasTarget::Symbol(combined);
            }
            if dont_resolve_alias {
                return AliasTarget::Symbol(next);
            }
            // As in `aliasTarget` of the symbol links: a target resolved while symbols were merged is the symbol that
            // existed at that time.
            if next == at || !files.is_non_local_alias(next) {
                // `resolveIndirectionAlias`: `getMergedSymbol(resolveAlias(target))`.
                return AliasTarget::Symbol(match at == alias {
                    true => next,
                    false => files.canonical(next),
                });
            }
            at = next;
        }
    }

    /// `resolveSymbol`
    pub(super) fn resolve_symbol(&mut self, symbol: impl Into<AliasTarget>) -> AliasTarget {
        match symbol.into() {
            AliasTarget::Symbol(alias) if self.files().is_non_local_alias(alias) => {
                self.resolve_alias(alias)
            }
            symbol => symbol,
        }
    }

    /// `resolveExternalModuleSymbol(module, false /*dontResolveAlias*/)`. `Files::module_value`
    /// follows an `export =` past an `import * as ns` to what that imports, even where
    /// `resolveESModuleSymbol` creates a symbol for `ns`.
    pub(super) fn resolve_external_module_symbol(&mut self, module: Sym) -> AliasTarget {
        let files = self.files();
        match files.export(module, known::export_equals) {
            Some(equals) if files.is_non_local_alias(equals) => match self.resolve_alias(equals) {
                AliasTarget::Symbol(symbol) => AliasTarget::Symbol(files.canonical(symbol)),
                target => target,
            },
            _ => AliasTarget::Symbol(files.module_value(module)),
        }
    }

    /// The symbol whose exports are the members of `getTypeOfSymbol(symbol)`. `bindCommonJSTypeExports` gives an
    /// `export =` symbol exports of its own, the types and namespaces beside it, which its type doesn't have.
    pub(super) fn symbol_of_module_value(&mut self, symbol: Sym) -> Option<Sym> {
        let files = self.files();
        if files.symbol(symbol).name != known::export_equals {
            return Some(symbol);
        }
        match files.flags(symbol).contains(SymFlags::ALIAS) {
            true => self.resolve_alias(symbol).symbol(),
            false => None,
        }
    }

    /// `getTypeOfSymbol`
    pub(super) fn type_of_alias_target(&mut self, symbol: AliasTarget) -> TypeId {
        match symbol {
            AliasTarget::Symbol(symbol) => self.type_of_symbol(symbol),
            AliasTarget::Property(_, _, Some(ty)) => ty,
            AliasTarget::Property(object, name, None) => {
                match self.get_property_of_type_ex(object, name, true) {
                    Some((prop, mapper)) => self.type_of_prop(prop, mapper),
                    None => TypeId::ERROR,
                }
            }
            AliasTarget::Unknown => TypeId::ERROR,
        }
    }

    /// The tail of `getTargetOfAliasLikeExpression`: in `export = e`, `export default e`,
    /// `module.exports = e` and `exports.x = e`, an entity name `e` that `resolveEntityName`
    /// doesn't resolve is an alias for the `resolvedSymbol` that checking `e` records. `alias` is
    /// the last of the aliases in `resolving` (`enter_alias_targets`).
    fn resolved_symbol_of_alias_like_expression(
        &mut self,
        alias: Sym,
        resolving: &[Sym],
    ) -> AliasTarget {
        let Some((file, decl)) = self.files().declaration_of_alias_symbol(alias) else {
            return AliasTarget::Unknown;
        };
        let hir = self.hir(file);
        // `getTargetOfExportAssignment`: an `export =` or `export default` in a namespace has no target.
        if let Decl::ExportExpr(stmt) = decl
            && self.bound(file).parent_of_stmt(stmt).is_namespace(hir)
        {
            return AliasTarget::Unknown;
        }
        let Some(e) = alias_like_expression(hir, decl) else {
            return AliasTarget::Unknown;
        };
        // `resolveAlias`: `e` is checked while every one of them is being resolved.
        if !self.enter_alias_targets(resolving) {
            return AliasTarget::Unknown;
        }
        let target = self.resolved_symbol_of_checked_expression(file, e);
        match self.leave_alias_targets(resolving) {
            true => target,
            false => AliasTarget::Unknown,
        }
    }

    /// `checkExpressionCached(e)`, then `getResolvedSymbolOrNil(e)`, for an entity name expression
    /// `e` that `resolveEntityName` doesn't resolve.
    fn resolved_symbol_of_checked_expression(&mut self, file: FileId, e: ExprId) -> AliasTarget {
        let hir = self.hir(file);
        let before = self.non_cacheable_mark();
        let ty = self.check_expression_cached_ex(file, e, CheckMode::empty());
        match hir.checked_kind(e) {
            // `argumentsSymbol` isn't a property of any type.
            ExprKind::Ident(name)
                if name == known::arguments
                    && self.symbol_of_identifier(file, e, name).is_none() =>
            {
                AliasTarget::Property(TypeId::NEVER, name, Some(ty))
            }
            // `checkPropertyAccessExpressionOrQualifiedName` records a property, never an index
            // signature, and nothing for `any`.
            ExprKind::Dot { obj, name, .. } => {
                // `getResolvedSymbolOrNil` evaluates nothing. The type of `obj` isn't cached if it depends on a
                // resolution in progress, and in that case it's `any` or an error, for which nothing is recorded.
                let object = match self.cached_type_of_expr(file, obj) {
                    Some(object) => object,
                    None if self.non_cacheable_mark() != before => return AliasTarget::Unknown,
                    None => self.type_of_expr(file, obj),
                };
                // `checkNonNullExpression`
                let object = self.non_null_type(object);
                if self.is_any(object) {
                    return AliasTarget::Unknown;
                }
                if let Some((property, _)) = self.declared_property(object, name) {
                    return AliasTarget::Property(object, name, Some(property));
                }
                // `getPropertyOfTypeEx` also finds the members of `Object` and `Function`, except on a `const enum` object.
                let apparent = self.reduced_apparent_type(object);
                if !self.is_union(apparent)
                    && !self.is_const_enum_object(apparent)
                    && let Some(members) = self.members(apparent)
                    && members.resolved.prop(name).is_none()
                    && let Some((prop, mapper)) = self.property_in_type(apparent, &members, name)
                {
                    let ty = self.type_of_prop(prop, mapper);
                    return AliasTarget::Property(object, name, Some(ty));
                }
                AliasTarget::Unknown
            }
            _ => AliasTarget::Unknown,
        }
    }

    /// `resolveAlias(alias)`, where `alias` or an alias on the chain to its target may refer to a property of the value
    /// of an `export =`. The symbol tables have any other target.
    #[cold]
    #[inline(never)]
    fn alias_target_by_types(&mut self, alias: Sym) -> Option<Sym> {
        self.resolve_alias(alias).symbol()
    }

    /// `getSymbolFlags`
    pub(super) fn get_symbol_flags(&mut self, sym: Sym) -> SymFlags {
        let table_flags = self.files().symbol_flags(sym);
        self.symbol_flags_by_types(sym, table_flags, false)
    }

    /// `getSymbolFlagsEx(symbol, true /*excludeTypeOnlyMeanings*/, false /*excludeLocalMeanings*/)`
    pub(super) fn get_symbol_flags_ex(&mut self, symbol: Sym) -> SymFlags {
        let table_flags = self
            .files()
            .symbol_flags_ex(symbol, ExcludedMeanings::TypeOnly);
        self.symbol_flags_by_types(symbol, table_flags, true)
    }

    /// `getSymbolFlagsEx`. `table_flags` is the value the symbol tables compute and cache. That's
    /// the result unless types are needed, which is when the alias chain doesn't resolve to a
    /// symbol, or there's a symbol to combine on it. `combineValueAndTypeSymbols` returns a
    /// `typeSymbol` that's already a value unchanged, so flags with a value meaning are final too.
    #[inline]
    fn symbol_flags_by_types(
        &mut self,
        symbol: Sym,
        table_flags: SymFlags,
        exclude_type_only_meanings: bool,
    ) -> SymFlags {
        let files = self.files();
        if table_flags != SymFlags::all()
            && (table_flags.intersects(SymFlags::VALUE) || !files.has_symbol_to_combine(symbol))
        {
            return table_flags;
        }
        self.symbol_flags_along_aliases(symbol, exclude_type_only_meanings)
    }

    #[inline(never)]
    fn symbol_flags_along_aliases(
        &mut self,
        mut symbol: Sym,
        exclude_type_only_meanings: bool,
    ) -> SymFlags {
        let files = self.files();
        let mut flags = files.flags(symbol);
        let mut seen_symbols: SmallVec<[Sym; 4]> = SmallVec::new();
        while files.flags(symbol).contains(SymFlags::ALIAS)
            && !(exclude_type_only_meanings
                && files.alias_links(symbol).type_only_declaration.is_some())
        {
            seen_symbols.push(symbol);
            match self.symbol_of_alias_target(symbol) {
                Ok(target) => {
                    let target = files.export_symbol_of_value_symbol_if_exported(target);
                    if seen_symbols.contains(&target) {
                        break;
                    }
                    symbol = target;
                }
                Err(target_flags) => return flags | target_flags,
            }
            flags |= files.flags(symbol);
        }
        match self.alias_in_combined_symbol(symbol) {
            Some(alias) => flags | files.symbol_flags(alias).intersection(SymFlags::TYPE),
            None => flags,
        }
    }

    /// `resolveAlias(alias)`. `Err` has its flags if it isn't a symbol in the tables: a property
    /// that no symbol declares, or `unknownSymbol`, which has every meaning.
    fn symbol_of_alias_target(&mut self, alias: Sym) -> Result<Sym, SymFlags> {
        match self.resolve_alias(alias) {
            AliasTarget::Symbol(target) => Ok(target),
            // An export of a namespace or a module is a property of its type, and has the meaning
            // it has there.
            AliasTarget::Property(..) => match self.property_of_alias(alias) {
                Some(&Prop {
                    source: PropSource::Symbol(member),
                    ..
                }) => Ok(member),
                _ => Err(SymFlags::PROPERTY),
            },
            AliasTarget::Unknown => Err(SymFlags::all()),
        }
    }

    /// `getSymbolFlags(resolveAlias(alias))`. `None` for `unknownSymbol`.
    pub(super) fn flags_of_alias_target(&mut self, alias: Sym) -> Option<SymFlags> {
        match self.symbol_of_alias_target(alias) {
            Ok(target) => Some(self.get_symbol_flags(target)),
            Err(target_flags) => (target_flags != SymFlags::all()).then_some(target_flags),
        }
    }

    /// `getSymbol`
    pub(super) fn get_symbol(
        &mut self,
        table_symbol: Option<Sym>,
        meaning: SymFlags,
    ) -> Option<Sym> {
        table_symbol.filter(|&symbol| self.get_symbol_flags(symbol).intersects(meaning))
    }

    /// `resolveName`
    pub(super) fn resolve(
        &mut self,
        file: FileId,
        scope: ScopeId,
        name: Atom,
        meaning: SymFlags,
        reports_errors: bool,
    ) -> Result<Option<Sym>, (u32, MemberId)> {
        let files = self.files();
        let scope = self.bound(file).scope_to_resolve_from(scope, name);
        files.resolve_with(
            file,
            scope,
            name,
            meaning,
            reports_errors,
            &mut |_, table_symbol, meaning| self.get_symbol(table_symbol, meaning),
        )
    }

    /// `resolveEntityName`, `dontResolveAlias`
    pub(super) fn resolve_entity_name(
        &mut self,
        file: FileId,
        scope: ScopeId,
        names: Span<NameId>,
        meaning: SymFlags,
        ignore_errors: bool,
    ) -> Option<Sym> {
        let files = self.files();
        let written = self.hir(file).texts(names);
        let mut few = [Atom::NONE; 4];
        let many;
        let texts: &[Atom] = match few.get_mut(..names.len()) {
            Some(texts) => {
                for (text, name) in texts.iter_mut().zip(written) {
                    *text = name;
                }
                &*texts
            }
            None => {
                many = written.collect::<Vec<Atom>>();
                &many[..]
            }
        };
        let first = names.iter().next();
        let pos = first.map_or(0, |first| self.hir(file)[first].pos());
        let mut symbols = EntityNameAt {
            checker: self,
            file,
            pos,
        };
        let found =
            files.resolve_entity_with(file, scope, texts, meaning, !ignore_errors, &mut symbols);
        // A name that doesn't resolve to a namespace is looked up again, as an alias.
        if found.is_none()
            && texts.len() > 1
            && let Ok(None) = self.resolve(file, scope, texts[0], SymFlags::NAMESPACE, false)
            && let Ok(Some(alias)) = self.resolve(file, scope, texts[0], SymFlags::ALIAS, false)
        {
            self.symbol_referenced(file, pos, alias, SymFlags::ALIAS);
        }
        if found.is_none() && !ignore_errors {
            self.report_unresolved_entity_name(file, scope, names, meaning);
        }
        found
    }

    /// `resolveAlias` of `sym`, if it resolves to a property.
    pub(super) fn property_of_alias(&mut self, sym: Sym) -> Option<&'p Prop<'p>> {
        let AliasTarget::Property(object, name, _) = self.resolve_alias(sym) else {
            return None;
        };
        self.property_of_alias_target(object, name)
    }

    /// The property that `AliasTarget::Property(object, name, _)` represents.
    fn property_of_alias_target(&mut self, object: TypeId, name: Atom) -> Option<&'p Prop<'p>> {
        // `getReducedApparentType`
        let apparent = self.reduced_apparent_type(object);
        Some(self.prop_ref(apparent, name)?.0)
    }

    /// The symbol that declares the property `name` of `object`.
    pub(super) fn symbol_declaring_property(&mut self, object: TypeId, name: Atom) -> Option<Sym> {
        match self.property_of_alias_target(object, name)?.source {
            PropSource::Symbol(symbol) => Some(symbol),
            _ => None,
        }
    }

    /// The `valueSymbol` of a `combined` symbol, if it's an alias. `combined` is then an alias for its target too.
    pub(super) fn alias_in_combined_symbol(&mut self, combined: Sym) -> Option<Sym> {
        let files = self.files();
        let (import, TransientKind::Combined) = files.alias_of_transient_symbol(combined)? else {
            return None;
        };
        let (object, name) = self.symbol_from_variable(import)?;
        let symbol = self.symbol_declaring_property(object, name)?;
        files.is_non_local_alias(symbol).then_some(symbol)
    }

    /// The module that `getTargetOfNamespaceImport` or `getTargetOfNamespaceExport` passes to
    /// `resolveESModuleSymbol` for `alias`: `import * as ns`, `export * as ns`.
    fn module_of_namespace_import_or_export(&self, alias: Sym) -> Option<Sym> {
        let files = self.files();
        let mut declarations = files.symbol(alias).decls.iter();
        let is_namespace =
            |it: &&Decl| matches!(it, Decl::ImportNamespace(_) | Decl::ExportStarAs(_));
        files.module_of_alias_declaration(alias.file, *declarations.find(is_namespace)?)
    }

    /// `resolveESModuleSymbol` for `alias`, which refers to `module`, if the result is a symbol
    /// created by `cloneTypeAsModuleType`. `None` if the tables have the target.
    fn resolve_es_module_symbol(&mut self, alias: Sym, module: Sym) -> Option<AliasTarget> {
        let files = self.files();
        // No symbol is created for the copy of a target that has none itself: `export = a`, where
        // `a` resolves to a property.
        if let Some(ty) = self.type_of_namespace_import(alias) {
            // `getSpreadType(typ, { default })` runs while `alias` is being resolved:
            // `getSpreadSymbol` requests the type of every property that it recreates.
            if self.has_default_property_wrapper(ty) {
                let _ = self.members(ty);
            }
            return Some(match files.module_clone(alias) {
                Some(clone) => AliasTarget::Symbol(clone),
                None => AliasTarget::Property(TypeId::NEVER, files.symbol(alias).name, Some(ty)),
            });
        }
        // For another `import * as ns`, through which the `export =` of `module` resolves.
        let symbol = self.resolve_external_module_symbol(module).symbol()?;
        let target = files.target_of_module_clone(symbol);
        target.map(|_| AliasTarget::Symbol(symbol))
    }

    /// `resolveESModuleSymbol`: the type of the symbol `cloneTypeAsModuleType` creates for the
    /// `import * as ns` that declares `sym`. It has no signatures, and has a `default` if one is
    /// synthesized. `None` if `sym` is declared differently, or aliases the module or its
    /// `export =` target directly.
    fn type_of_namespace_import(&mut self, sym: Sym) -> Option<TypeId> {
        let import = self
            .files()
            .symbol(sym)
            .decls
            .iter()
            .find_map(|d| match *d {
                Decl::ImportNamespace(i) => Some(i),
                _ => None,
            })?;
        let file = sym.file;
        let import = &self.hir(file)[import];
        // `IsImportDeclaration(referenceParent)`: the `JSImportDeclaration` of an `@import` tag isn't one.
        if self.hir(file).is_in_jsdoc(import.namespace_pos) {
            return None;
        }
        let module = self.files().module_of_import(file, import)?;
        let symbol = self.resolve_external_module_symbol(module);
        let ty = self.type_of_alias_target(symbol);
        let files = self.files();
        // A property has no symbol, so the `export =` that resolves to it represents it.
        let value = symbol
            .symbol()
            .unwrap_or_else(|| files.module_value(module));
        // `getTypeWithSyntheticDefaultOnly`
        if files.is_only_importable_as_default(file, module)
            || self.has_only_default_at_run_time(file, ty)
        {
            return Some(self.intern(TypeData::Anon {
                origin: Origin::Namespace {
                    module: value,
                    default: SyntheticDefault::Only,
                    originating_import: sym,
                },
                mapper: MapperId::IDENTITY,
            }));
        }
        // `exportModuleDotExportsSymbol`, which `alias_target` returns.
        if files.is_commonjs_import_of_esm_file(file, module)
            && files.module_exports_export(value).is_some()
        {
            return None;
        }
        // `hasSignatures(typ) || getPropertyOfTypeEx(typ, "default", ..) != nil || isEsmCjsRef`
        if self.signatures(ty, SignatureKind::Call).is_empty()
            && self.signatures(ty, SignatureKind::Construct).is_empty()
            && self
                .get_property_of_type_ex(ty, known::default, true)
                .is_none()
            && !files.is_commonjs_to_node(file, module)
        {
            return None;
        }
        let default = match self.has_synthetic_default_import_type(ty, file, module) {
            true => SyntheticDefault::Overrides,
            false => SyntheticDefault::Absent,
        };
        Some(self.intern(TypeData::Anon {
            origin: Origin::Namespace {
                module: value,
                default,
                originating_import: sym,
            },
            mapper: MapperId::IDENTITY,
        }))
    }

    /// `hasSyntheticDefault` of `getTypeWithSyntheticDefaultImportType`. The result is cached only
    /// under the id of `ty`, the type of `module`, although it depends on `usage`, so the first use
    /// decides for all.
    pub(super) fn has_synthetic_default_import_type(
        &mut self,
        ty: TypeId,
        usage: impl crate::program::Usage,
        module: Sym,
    ) -> bool {
        if self.files().has_disputed_synthetic_default(module) {
            return self.has_disputed_synthetic_default_import_type(ty, usage, module);
        }
        if let Some(&known) = self.synthetic_default_import_types.get(&ty) {
            return known;
        }
        let before = self.non_cacheable_mark();
        let has_synthetic_default = self.can_have_synthetic_default(usage, module);
        if before == self.non_cacheable_mark() {
            self.synthetic_default_import_types
                .insert(ty, has_synthetic_default);
        }
        has_synthetic_default
    }

    /// The first use in program order decides.
    fn has_disputed_synthetic_default_import_type(
        &mut self,
        ty: TypeId,
        usage: impl crate::program::Usage,
        module: Sym,
    ) -> bool {
        self.note_disputed_synthetic_default();
        if let Some(known) = self.p.disputed_synthetic_defaults.get(&self.task, &ty) {
            return known;
        }
        let scope = self.begin_scope();
        let answer = self.can_have_synthetic_default(usage, module);
        self.task.discard_unless_first(|| false);
        match self.end_scope_by_counters(scope) {
            Ok(stored) => {
                (self.p.disputed_synthetic_defaults).insert(&self.task, ty, answer, stored)
            }
            Err(_) => answer,
        }
    }

    /// `canHaveSyntheticDefault`. `resolveExportByName` of a module with `export =` looks up a
    /// property of the type of the value.
    pub(super) fn can_have_synthetic_default(
        &mut self,
        usage: impl crate::program::Usage,
        module: Sym,
    ) -> bool {
        let files = self.files();
        if files.export(module, known::export_equals).is_none() {
            return files.synthetic_default(usage, module).is_some();
        }
        let resolve_export_by_name = &mut |name| {
            let (_, prop, _) = self.resolve_export_by_name(module, name)?;
            Some(
                matches!(prop.source, PropSource::Symbol(symbol) if files.has_syntactic_default(symbol)),
            )
        };
        files
            .synthetic_default_with(usage, module, resolve_export_by_name)
            .is_some()
    }

    /// `resolveExportByName` of `module`, which has `export =`. Returns the exported value's type,
    /// then that type's property `name`.
    pub(super) fn resolve_export_by_name(
        &mut self,
        module: Sym,
        name: Atom,
    ) -> Option<(TypeId, &'p Prop<'p>, MapperId)> {
        let export_value = self.files().export(module, known::export_equals)?;
        let ty = self.type_of_symbol(export_value);
        if self.is_any(ty) {
            return None;
        }
        let (prop, mapper) = self.get_property_of_type_ex(ty, name, true)?;
        Some((ty, prop, mapper))
    }

    /// The module that `getTargetOfImportClause` passes to `getTargetOfModuleDefault` for `alias`,
    /// or `getTargetOfImportSpecifier` or `getTargetOfExportSpecifier` for the name `default`. Only
    /// returns a module with an `export =` whose properties the tables don't have.
    fn module_of_default_import(&self, alias: Sym) -> Option<Sym> {
        let (file, files) = (alias.file, self.files());
        let hir = self.hir(file);
        let mut declarations = files.symbol(alias).decls.iter();
        let is_default = |decl: &&Decl| match **decl {
            Decl::ImportDefault(_) => true,
            Decl::ImportSpec(s) if hir[s].imported != known::default => false,
            Decl::ExportSpec(s) if hir[s].local != known::default => false,
            Decl::ImportSpec(_) | Decl::ExportSpec(_) => (files
                .external_module_member_of(file, **decl))
            .is_some_and(|it| it.2 == known::default),
            _ => false,
        };
        let module = files.module_of_alias_declaration(file, *declarations.find(is_default)?)?;
        files.export(module, known::export_equals)?;
        let needs_type_lookup = SymFlags::VARIABLE | SymFlags::PROPERTY | SymFlags::ALIAS;
        let value = files.module_value(module);
        (files.flags(value).intersects(needs_type_lookup)).then_some(module)
    }

    /// `getTargetOfModuleDefault`, without its errors, for `alias`, the last of the aliases in
    /// `resolving` (`enter_alias_targets`). `None` if the tables have its target
    /// (`module_of_default_import`).
    fn target_of_module_default(&mut self, alias: Sym, resolving: &[Sym]) -> Option<AliasTarget> {
        let module = self.module_of_default_import(alias)?;
        let (file, files) = (alias.file, self.files());
        if !self.enter_alias_targets(resolving) {
            return Some(AliasTarget::Unknown);
        }
        // `exportModuleDotExportsSymbol`, or else `exportDefaultSymbol`
        let mut export_symbol = match files.module_exports_name() {
            Some(name) if files.is_commonjs_import_of_esm_file(file, module) => {
                self.resolve_export_by_name(module, name)
            }
            _ => None,
        };
        let mut has_synthetic_default_or_default_only = false;
        if export_symbol.is_none() {
            export_symbol = self.resolve_export_by_name(module, known::default);
            let has_default_only = files.is_only_importable_as_default(file, module);
            let has_synthetic_default = self.can_have_synthetic_default(file, module);
            has_synthetic_default_or_default_only = has_synthetic_default || has_default_only;
        }
        if !self.leave_alias_targets(resolving) {
            return Some(AliasTarget::Unknown);
        }
        // "a synthetic default overrides a "real" .default member if `__esModule` is not present"
        if has_synthetic_default_or_default_only {
            let export_equals = files.export(module, known::export_equals);
            return export_equals.map(AliasTarget::Symbol);
        }
        Some(match export_symbol {
            Some((object, prop, _)) => AliasTarget::Property(object, prop.name, None),
            None => AliasTarget::Unknown,
        })
    }

    /// `getTypeOfFuncClassEnumModuleWorker` for a class: its static side, in terms of the outer
    /// type parameters of the class (`getObjectTypeInstantiation`). The constructor type of a class
    /// that extends a value whose type is a type variable also includes that type variable.
    pub(super) fn type_of_class_value(&mut self, sym: Sym) -> TypeId {
        let class = self
            .files()
            .decls_of(sym)
            .into_iter()
            .find_map(|(file, decl)| match decl {
                Decl::Class(c) => Some((file, c)),
                _ => None,
            });
        let mut mapper = MapperId::IDENTITY;
        // `couldContainTypeVariables` is false for the type of a module wrapper symbol, so it's never instantiated.
        if let Some((file, c)) = class
            && !self.files().is_module_wrapper_symbol(sym)
        {
            let scope = self.bound(file).class_scope[c.idx()];
            if scope.is_some() {
                let outer_scope = self.bound(file).scopes[scope.idx()].parent;
                mapper = self.identity_mapper(file, outer_scope);
            }
        }
        let statics = self.intern(TypeData::Anon {
            origin: Origin::ClassStatic(sym),
            mapper,
        });
        match self.base_type_variable_of_class(sym) {
            Some(variable) => self.intersection(&[statics, variable]),
            None => statics,
        }
    }

    /// `getBaseTypeVariableOfClass`
    pub(super) fn base_type_variable_of_class(&mut self, class: Sym) -> Option<TypeId> {
        let base = self.base_constructor_type_of_class(class);
        match self.data(base) {
            TypeData::Intersection(parts) => {
                parts.iter().copied().find(|&p| self.is_type_variable(p))
            }
            _ => self.is_type_variable(base).then_some(base),
        }
    }

    /// `symbolFromVariable` of `getExternalModuleMember`: `import { a } from "m"`,
    /// `export { a } from "m"` and `const { a } = require("m")` refer to a property of the value
    /// when `m` has `export = value`. Returns the type of the value and `a`. It doesn't push a
    /// resolution, and finds the property regardless of what `sym`'s `aliasTarget` has become.
    pub(super) fn symbol_from_variable(&mut self, sym: Sym) -> Option<(TypeId, Atom)> {
        let (module, name) = self.imported_from_export_equals(sym)?;
        let object = self.owner_of_exported_property(module, name)?;
        Some((object, name))
    }

    /// The type of the value of `module`, which has `export = value`, if that type has a property
    /// `name`.
    fn owner_of_exported_property(&mut self, module: Sym, name: Atom) -> Option<TypeId> {
        let value = self.resolve_external_module_symbol(module);
        let ty = self.type_of_alias_target(value);
        if self.is_any(ty) {
            return None;
        }
        self.get_property_of_type_ex(ty, name, true).map(|_| ty)
    }

    /// `symbolFromModule` of `getExternalModuleMember` when the module doesn't export a `default`,
    /// for `alias`, the last of the aliases in `resolving` (`enter_alias_targets`). Only a binding
    /// element gets there with that name: `const { default: d } = require("m")`.
    fn synthetic_default_from_module(&mut self, alias: Sym, resolving: &[Sym]) -> Option<Sym> {
        let (file, files) = (alias.file, self.files());
        let mut declarations = files.symbol(alias).decls.iter();
        let (spec, mode, name) = declarations.find_map(|&decl| match decl {
            Decl::Require(_) => files.external_module_member_of(file, decl),
            _ => None,
        })?;
        if name != known::default {
            return None;
        }
        let module = files.module_of_specifier_as(file, spec, mode)?;
        if !self.enter_alias_targets(resolving) {
            return None;
        }
        // `getEmitSyntaxForModuleSpecifierExpression` of the argument of `require`.
        let usage = (file, ResolutionMode::Require);
        let has_synthetic_default = files.is_only_importable_as_default(usage, module)
            || self.can_have_synthetic_default(usage, module);
        if !self.leave_alias_targets(resolving) || !has_synthetic_default {
            return None;
        }
        // `resolveExternalModuleSymbol(moduleSymbol, true /*dontResolveAlias*/)`
        let export_equals = files.export(module, known::export_equals);
        Some(export_equals.map_or(module, |it| files.canonical(it)))
    }

    /// True if the `default` of `ty` is the one `createDefaultPropertyWrapperForModule` creates for
    /// an `import * as ns`.
    fn has_default_property_wrapper(&self, ty: TypeId) -> bool {
        let TypeData::Anon { origin, .. } = self.data(ty) else {
            return false;
        };
        matches!(
            origin,
            Origin::Namespace {
                default: SyntheticDefault::Overrides | SyntheticDefault::Only,
                ..
            }
        )
    }

    /// The start of `resolveAlias`. Returns `false` if `aliasTarget` has been `unknownSymbol` since
    /// an earlier cycle, or `pushTypeResolution` finds a cycle.
    pub(super) fn enter_alias_target(&mut self, alias: Sym) -> bool {
        let circular = &self.p.circular_alias_targets;
        circular.get(&self.task, &alias).is_none() && self.enter(Query::AliasTarget(alias))
    }

    /// `findResolutionCycleStartIndex(alias, TypeSystemPropertyNameAliasTarget)`, an index in `stack`
    pub(super) fn alias_target_in_progress(&self, alias: Sym) -> Option<usize> {
        let start = self.resolution_start.min(self.stack.len());
        let i = (self.stack[start..].iter()).rposition(|&q| q == Query::AliasTarget(alias))?;
        Some(start + i)
    }

    pub(super) fn is_any_alias_target_in_progress(&self) -> bool {
        (self.stack.iter()).any(|q| matches!(q, Query::AliasTarget(_)))
    }

    /// The end of `resolveAlias`, after `enter_alias_target(alias)`. Returns `false` if
    /// `popTypeResolution` found a cycle, which makes `aliasTarget` `unknownSymbol`.
    pub(super) fn leave_alias_target(&mut self, alias: Sym) -> bool {
        let _ = self.leave(Query::AliasTarget(alias));
        if !self.left_a_cycle {
            return true;
        }
        let stored = self.cycle_result();
        (self.p.circular_alias_targets).insert(&self.task, alias, (), stored);
        if let Some((file, node)) = self.files().declaration_of_alias_symbol(alias)
            && let Some(at) = self.span_of_alias_declaration(Sym { file, ..alias }, node)
        {
            let diagnostic = self.new_diagnostic(at, 2303, &[Arg::Sym(alias)]);
            self.add_diagnostic_of(Some(Query::AliasTarget(alias)), diagnostic);
        }
        false
    }

    /// `enter_alias_target` for each of `resolving`, where `resolveAlias` of each reached the next
    /// one through `resolveIndirectionAlias`. Returns `false` if the target of all of them is
    /// `unknownSymbol`, in which case none is left entered.
    fn enter_alias_targets(&mut self, resolving: &[Sym]) -> bool {
        for (entered, &alias) in resolving.iter().enumerate() {
            if !self.enter_alias_target(alias) {
                self.leave_alias_targets(&resolving[..entered]);
                return false;
            }
        }
        true
    }

    /// `leave_alias_target` for each of `resolving`, last first. Returns `false` if it's `false`
    /// for any of them.
    fn leave_alias_targets(&mut self, resolving: &[Sym]) -> bool {
        let mut is_resolved = true;
        for &alias in resolving.iter().rev() {
            is_resolved &= self.leave_alias_target(alias);
        }
        is_resolved
    }

    /// `m` and the name `a`, for `symbol_from_variable`.
    fn imported_from_export_equals(&self, sym: Sym) -> Option<(Sym, Atom)> {
        let files = self.files();
        let mut members = self.external_module_members(sym);
        members.find(|&(module, _)| files.module_value(module) != module)
    }

    /// The module and the name that `getExternalModuleMember` looks up, for each declaration of `sym` that calls it:
    /// `import { a } from "m"`, `export { a } from "m"`, `const { a } = require("m")`.
    fn external_module_members(&self, sym: Sym) -> impl Iterator<Item = (Sym, Atom)> + use<'p, 's> {
        let (file, files) = (sym.file, self.files());
        files.symbol(sym).decls.iter().filter_map(move |&decl| {
            let (.., name) = files.external_module_member_of(file, decl)?;
            // `{ default as d }` is the default import by another spelling, but not in a binding pattern.
            if name == known::default && !matches!(decl, Decl::Require(_)) {
                return None;
            }
            Some((files.module_of_alias_declaration(file, decl)?, name))
        })
    }

    /// The module whose exports `getExternalModuleMember` looks `alias` up in (`getExportOfModule`), if
    /// `resolve_exports_of_module` resolves anything for it.
    fn module_with_exports_to_resolve(&mut self, alias: Sym) -> Option<Sym> {
        let files = self.files();
        if !files.may_resolve_exports_by_types() {
            return None;
        }
        // FOR SPEED: every alias gets here each time it is resolved, and nearly none has such a module. So the ones
        // of a file are found once, for all tasks.
        let file = alias.file;
        if let Some(of_file) = self.p.aliases_with_exports_to_resolve.get_ref(&file) {
            let at = of_file.binary_search_by_key(&alias.id, |it| it.0).ok()?;
            return Some(of_file[at].1);
        }
        let mut of_file = Vec::new();
        for (id, symbol) in self.bound(file).symbols.iter().enumerate() {
            let id = crate::bind::SymbolId(id as u32);
            let mut members = self.external_module_members(Sym { file, id });
            if symbol.flags.contains(SymFlags::ALIAS)
                && let Some((module, _)) = members.find(|&(_, name)| name.is_some())
                && files.module_links(module).asks_for_types
            {
                of_file.push((id, module));
            }
        }
        let found = of_file.iter().find(|it| it.0 == alias.id).map(|it| it.1);
        (self.p.aliases_with_exports_to_resolve).insert_ref(file, of_file.into_boxed_slice());
        found
    }

    /// What the first `getExportsOfModule(module)` resolves with types, in the order of `getExportsOfModuleWorker`: an
    /// `export =`, the two symbols of each name that two `export *` bring (`extendExportSymbols`), and every alias
    /// that is exported next to an `export =` (`getSymbolFlags`). `Files::module_links` has what the worker returns.
    pub(super) fn resolve_exports_of_module(&mut self, module: Sym) {
        let files = self.files();
        if !files.may_resolve_exports_by_types() {
            return;
        }
        let links = files.module_links(module);
        if !links.asks_for_types
            || self.modules_with_resolved_exports.contains(&module)
            || self.is_stack_low()
        {
            return;
        }
        let has_export_equals = files.export(module, known::export_equals).is_some();
        if has_export_equals {
            self.resolve_external_module_symbol(module);
        }
        for collision in links.export_collisions {
            if collision.needs_types {
                let (target, source) = collision.symbols;
                self.resolve_symbol(target);
                self.resolve_symbol(source);
            }
        }
        if has_export_equals {
            for (name, symbol) in files.each_export(module) {
                if name != known::export_equals && files.flags(symbol).contains(SymFlags::ALIAS) {
                    self.resolve_alias(symbol);
                    self.get_symbol_flags(symbol);
                }
            }
        }
        // `links.resolvedExports` is assigned when the worker returns: a call from within it runs the worker again.
        self.modules_with_resolved_exports.insert(module);
    }

    /// The declared type of a mutable location initialized with a value of type `ty`.
    pub fn widened(&mut self, ty: TypeId) -> TypeId {
        let ty = self.widen_literal(ty);
        self.get_widened_type(ty)
    }

    /// `widened`, except that each member of a union is widened by itself: `getWidenedType` gives each object literal of a
    /// union the names of all the others, as properties that are `undefined`, which for n literals with a name of their
    /// own is n * n properties.
    pub fn widened_member_by_member(&mut self, ty: TypeId) -> TypeId {
        let ty = self.widen_literal(ty);
        let TypeData::Union(types) = self.data(ty) else {
            return self.get_widened_type(ty);
        };
        let widened_types: SmallVec<[TypeId; 8]> = types
            .iter()
            .map(|&t| match self.is_nullish(t) {
                true => t,
                false => self.get_widened_type(t),
            })
            .collect();
        if widened_types[..] == types[..] {
            ty
        } else if widened_types.iter().any(|&t| self.is_empty_object_type(t)) {
            self.union_reduced(&widened_types)
        } else {
            self.union(&widened_types)
        }
    }

    /// `widenTypeForVariableLikeDeclaration`: the type of a named declaration, given the type it's
    /// inferred from. A `unique symbol` belongs to the declaration it was created for, which
    /// doesn't reach this function. For any other declaration it's a `symbol`. `name` is the
    /// declaration the type is for, or `None` if `reportErrors` is false.
    pub(super) fn widened_for_declaration(
        &mut self,
        ty: TypeId,
        name: Option<(FileId, PatId)>,
    ) -> TypeId {
        self.widen_type_for_variable_like_declaration(ty, name, false)
    }

    /// `widenTypeForVariableLikeDeclaration`. `has_type_node` is `declaration.Type() != nil` on a
    /// declaration that isn't a binding element, which preserves a `unique symbol`.
    fn widen_type_for_variable_like_declaration(
        &mut self,
        ty: TypeId,
        name: Option<(FileId, PatId)>,
        has_type_node: bool,
    ) -> TypeId {
        let ty = if !has_type_node
            && matches!(self.data(ty), TypeData::UniqueSymbol { .. })
            && !self.keeps_unique_symbol(name)
        {
            TypeId::SYMBOL
        } else {
            ty
        };
        let widened = self.get_widened_type(ty);
        // `getTypeOfVariableOrParameterOrPropertyWorker` uses `symbol.ValueDeclaration`.
        if let Some((file, pat)) = name
            && self.contains_widening_type(ty)
            && self.module_options(file).no_implicit_any
            && self.value_declaration_of_variable_name(file, pat) == (file, pat)
            && self.report_errors_from_widening(ty)
        {
            self.report_implicit_any_of_name(file, pat, widened);
        }
        widened
    }

    /// `t.objectFlags&ObjectFlagsContainsWideningType != 0`
    #[inline]
    pub(super) fn contains_widening_type(&self, ty: TypeId) -> bool {
        (self.types().object_flags(ty)).contains(ObjectFlags::CONTAINS_WIDENING_TYPE)
    }

    /// `reportErrorsFromWidening`. Returns true if `reportImplicitAny` still has to be called,
    /// which is left to the caller, since it knows the declaration. So is `noImplicitAny`, which it asks of the declaration's file.
    pub(super) fn report_errors_from_widening(&mut self, ty: TypeId) -> bool {
        self.contains_widening_type(ty) && !self.report_widening_errors_in_type(ty)
    }

    /// `reportWideningErrorsInType`: 7018
    fn report_widening_errors_in_type(&mut self, ty: TypeId) -> bool {
        if !self.contains_widening_type(ty) {
            return false;
        }
        let mut error_reported = false;
        match self.data(ty) {
            TypeData::Union(members) => {
                if members.iter().any(|&m| self.is_empty_object_type(m)) {
                    return true;
                }
                for &m in members.iter() {
                    error_reported = error_reported || self.report_widening_errors_in_type(m);
                }
            }
            TypeData::Tuple { .. } | TypeData::Ref { .. } if self.is_array_or_tuple(ty) => {
                for &argument in self.type_arguments(ty) {
                    error_reported =
                        error_reported || self.report_widening_errors_in_type(argument);
                }
            }
            _ if self.is_object_literal_type(ty) => {
                let Some(members) = self.members(ty) else {
                    return false;
                };
                let literal = self.symbol_declaration_of_object_type(ty);
                for prop in &members.shape().props {
                    let prop_type = self.type_of_prop(prop, members.mapper);
                    if !self.contains_widening_type(prop_type) {
                        continue;
                    }
                    error_reported = self.report_widening_errors_in_type(prop_type);
                    if error_reported {
                        continue;
                    }
                    // "we need to account for property types coming from object literal type normalization in unions"
                    let literal_member = Self::declared_properties(&[prop], self.arena)
                        .iter()
                        .find_map(|declared| {
                            let PropSource::Literal(file, p) = declared.source else {
                                return None;
                            };
                            let owner = self.bound(file).prop_owner[p.idx()];
                            (owner.is_some()
                                && literal.is_some_and(|it| {
                                    (it.0, it.1) == (file, self.hir(file)[owner].pos)
                                }))
                            .then_some((file, p))
                        });
                    if let Some((file, p)) = literal_member {
                        let start = self.hir(file)[p].pos;
                        let name = self.declaration_name_at(file, start);
                        let widened = self.get_widened_type(prop_type);
                        self.error_at(
                            (file, start, self.end_of_prop(file, p)),
                            7018,
                            &[Arg::Bytes(&name), Arg::Type(widened)],
                        );
                        error_reported = true;
                    }
                }
            }
            _ => {}
        }
        error_reported
    }

    /// `reportErrorsFromWidening` for the yield, return or next type of the function `func`.
    fn report_errors_from_widening_of_function(
        &mut self,
        file: FileId,
        func: FnId,
        ty: TypeId,
        kind: WideningKind,
    ) {
        if !self.module_options(file).no_implicit_any || !self.contains_widening_type(ty) {
            return;
        }
        let f = &self.hir(file)[func];
        // `shouldReportErrorsFromWideningWithContextualSignature`
        if let Some(signature) = self.contextual_signature(file, func) {
            let returned = self.sig_return(signature);
            let is_async = f.flags.contains(Flags::ASYNC);
            let is_generator = f.flags.contains(Flags::GENERATOR);
            let iteration = if is_generator {
                self.iteration_types(returned, IterationProtocol::of(f.flags))
            } else {
                None
            };
            let expected = match kind {
                WideningKind::GeneratorYield => iteration.map(|types| types.yielded),
                WideningKind::GeneratorNext => iteration.map(|types| types.next),
                WideningKind::FunctionReturn if is_generator => {
                    Some(iteration.map_or(returned, |types| types.returned))
                }
                WideningKind::FunctionReturn if is_async => {
                    Some(self.awaited_no_alias(returned).unwrap_or(returned))
                }
                WideningKind::FunctionReturn => Some(returned),
            };
            if !expected.is_some_and(|expected| self.is_generic(expected)) {
                return;
            }
        }
        if !self.report_errors_from_widening(ty)
            || self.hir(file).is_js() && !self.is_check_js(file)
        {
            return;
        }
        // `reportImplicitAny`
        let at = self.span_of_signature_declaration(file, func);
        let widened = self.get_widened_type(ty);
        let is_yield = matches!(kind, WideningKind::GeneratorYield);
        if f.name.is_some() || matches!(f.kind, FnKind::Method | FnKind::Getter | FnKind::Setter) {
            let name = self.declaration_name_at(file, at.1);
            let code = if is_yield { 7055 } else { 7010 };
            self.error_at(at, code, &[Arg::Bytes(&name), Arg::Type(widened)]);
        } else {
            let code = if is_yield { 7025 } else { 7011 };
            self.error_at(at, code, &[Arg::Type(widened)]);
        }
    }

    /// `declarationBelongsToPrivateAmbientMember` for the variable, parameter or binding element
    /// whose name is `pat`.
    pub(super) fn declaration_belongs_to_private_ambient_member(
        &self,
        file: FileId,
        pat: PatId,
    ) -> bool {
        let bound = self.bound(file);
        match root_declaration(bound, pat) {
            PatParent::Param(root) => {
                self.is_private_within_ambient(file, bound.param_fn[root.idx()])
            }
            _ => false,
        }
    }

    /// `reportImplicitAny` for the variable, parameter or binding element whose name is `pat` and
    /// whose type resolves to `ty`: 7005, 7006 7019 7051, 7031.
    pub(super) fn report_implicit_any_of_name(&mut self, file: FileId, pat: PatId, ty: TypeId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if !self.module_options(file).no_implicit_any || hir.is_js() && !self.is_check_js(file) {
            return;
        }
        if let PatParent::Param(root) = root_declaration(bound, pat)
            && self.is_given_to_what_has_no_declaration(file, bound.param_fn[root.idx()])
        {
            return;
        }
        // `getTypeOfVariableOrParameterOrPropertyWorker` leaves this to `assignParameterType`.
        #[cfg(feature = "baselines")]
        if self.questions.have_begun() && self.is_unassigned_parameter_request(file, pat) {
            return;
        }
        let start = hir[pat].pos;
        // `reparseJSDocSignature` names the parameter of a tag without a name `_0`, at the empty
        // range of the missing name.
        let is_missing = matches!(
            hir[pat].kind,
            PatKind::Missing | PatKind::Ident(known::empty)
        ) || hir[pat].end == start;
        let (name_end, name) = match hir[pat].kind {
            _ if is_missing => (start, Arg::Bytes(b"(Missing)")),
            // `DeclarationNameToString`: the name as written. The default library's text isn't
            // retained.
            PatKind::Ident(name) => {
                let end = self.end_of_name_at(file, start);
                match hir.text.get(start as usize..end as usize) {
                    Some(text) => (end, Arg::Bytes(text)),
                    None => (end, Arg::Atom(name)),
                }
            }
            _ => {
                let end = self.end_of_pat(file, pat);
                (end, Arg::Bytes(&hir.text[start as usize..end as usize]))
            }
        };
        let PatParent::Param(p) = bound.pat_parent[pat.idx()] else {
            let is_element = matches!(
                bound.pat_parent[pat.idx()],
                PatParent::Prop(..) | PatParent::Elem(..)
            );
            let code = if is_element { 7031 } else { 7005 };
            self.error_at((file, start, name_end), code, &[name, Arg::Type(ty)]);
            return;
        };
        // A missing parameter has an empty span.
        let end = self.end_of_param(file, p).max(hir[p].pos);
        let node = (file, hir.skip_trivia_of_node_at(hir[p].pos), end);
        let (func, is_rest) = (bound.param_fn[p.idx()], hir[p].flags.contains(Flags::REST));
        if let Some(param_name) = self.identifier_of_signature_parameter(file, p)
            && self.is_name_of_a_type(file, func, param_name)
        {
            // A leading `this` parameter is counted, but isn't in `params`.
            let position = p.0 - hir[func].params.start + hir[func].this_param.is_some() as u32;
            let atoms = &self.atoms();
            let new_name = [b"arg", atoms.bytes(self.number_name(position as f64))].concat();
            let array_name = match name {
                Arg::Bytes(text) => [text, b"[]"].concat(),
                _ => [atoms.bytes(param_name), b"[]"].concat(),
            };
            let type_name = if is_rest && !is_missing {
                Arg::Bytes(&array_name)
            } else {
                name
            };
            self.error_at(node, 7051, &[Arg::Bytes(&new_name), type_name]);
            return;
        }
        let code = if is_rest { 7019 } else { 7006 };
        self.error_at(node, code, &[name, Arg::Type(ty)]);
    }

    /// `isObjectLiteralType`: true if `ty` is the type of an object literal expression, fresh or
    /// not, as opposed to the type of a declaration initialized with one, or the type implied by a
    /// binding pattern (`getTypeFromObjectBindingPattern`).
    #[inline]
    pub fn is_object_literal_type(&self, ty: TypeId) -> bool {
        super::relate::is_object_literal_kind(self.data(ty))
    }

    /// `isObjectLiteralType(t) && t.objectFlags&ObjectFlagsFreshLiteral != 0`
    #[inline]
    pub fn is_fresh_object_literal_type(&self, ty: TypeId) -> bool {
        super::relate::is_fresh_object_literal_kind(self.data(ty))
    }

    /// `isObjectLiteralType(t) && t.objectFlags&ObjectFlagsContainsSpread == 0`: an object literal
    /// without spreads, which has exactly the declared properties.
    pub fn is_closed_object_literal_type(&self, ty: TypeId) -> bool {
        match self.data(ty) {
            TypeData::Anon {
                origin: Origin::ObjectLiteral(..),
                ..
            } => true,
            TypeData::Synth(shape) => match shape.literal {
                Literalness::Literal => true,
                Literalness::Partial => shape.created_from.is_none(),
                // `createJsxAttributesTypeFromAttributesProperty`: an element's attributes go
                // through `getSpreadType`, with or without a spread attribute.
                Literalness::JsxAttributes => shape.props.is_empty(),
                literal => literal.is_of_pattern(),
            },
            _ => false,
        }
    }

    /// `t.ObjectFlags() & ObjectFlagsRequiresWidening`
    pub(super) fn requires_widening(&mut self, ty: TypeId) -> bool {
        self.types()
            .object_flags(ty)
            .contains(ObjectFlags::CONTAINS_OBJECT_OR_ARRAY_LITERAL)
            || self.get_widened_type(ty) != ty
    }

    /// `getWidenedType`
    #[inline]
    pub fn get_widened_type(&mut self, ty: TypeId) -> TypeId {
        if self.may_require_widening(ty) {
            self.get_widened_type_with_context(ty, None)
        } else {
            ty
        }
    }

    /// `t.objectFlags&ObjectFlagsRequiresWidening != 0`
    #[inline]
    fn may_require_widening(&self, ty: TypeId) -> bool {
        (self.types().object_flags(ty)).intersects(ObjectFlags::REQUIRES_WIDENING)
    }

    /// `getWidenedTypeWithContext`. A type that widening leaves entirely unchanged is returned as
    /// is.
    fn get_widened_type_with_context(&mut self, ty: TypeId, context: Option<usize>) -> TypeId {
        if !self.may_require_widening(ty) {
            return ty;
        }
        match self.data(ty) {
            TypeData::Intrinsic(_) => return TypeId::ANY,
            // Without a context it's interned, which acts as a cache. The type implied by a pattern
            // is widened into a type that `patternForType` doesn't know.
            data if super::relate::is_object_literal_kind(data) => {
                return self.get_widened_type_of_object_literal(ty, context);
            }
            _ => {}
        }
        if context.is_none()
            && let Some(cached) = self.widened_types.get(ty)
        {
            return cached;
        }
        let before = self.non_cacheable_mark();
        let result = match self.data(ty) {
            TypeData::Union(types) => {
                let union_context = context.unwrap_or_else(|| {
                    let siblings = Rc::from(&types[..]);
                    self.new_widening_context(Widened::Union { siblings })
                });
                let each_by_itself =
                    context.is_none() && self.are_widened_each_by_itself(types, union_context);
                let widened_types: SmallVec<[TypeId; 8]> = types
                    .iter()
                    .map(|&t| {
                        if self.is_nullish(t) {
                            t
                        } else if each_by_itself {
                            self.get_widened_type(t)
                        } else {
                            self.get_widened_type_with_context(t, Some(union_context))
                        }
                    })
                    .collect();
                if context.is_none() {
                    self.widening_contexts.truncate(union_context);
                }
                if widened_types[..] == types[..] {
                    ty
                } else if !each_by_itself
                    && widened_types.iter().any(|&t| self.is_empty_object_type(t))
                {
                    self.union_reduced(&widened_types)
                } else {
                    self.union(&widened_types)
                }
            }
            TypeData::Intersection(types) => match self.get_widened_types(types) {
                Some(widened) => self.intersection(&widened),
                None => ty,
            },
            TypeData::Tuple {
                elems: TypeArguments::Given(elems),
                flags,
                readonly,
            } => match self.get_widened_types(elems) {
                Some(widened) => self.tuple(&widened, flags, *readonly),
                // `createTypeReference` doesn't return the clone of `createArrayLiteralType` or
                // `getTypeFromArrayBindingPattern`.
                None if self.types().is_array_literal(ty) || self.types().is_array_pattern(ty) => {
                    self.intern_key(TypeKey::Tuple {
                        elems,
                        flags,
                        readonly: *readonly,
                    })
                }
                None => ty,
            },
            TypeData::Ref {
                target,
                args: TypeArguments::Given(args),
            } if self.is_array(ty) => match self.get_widened_types(args) {
                Some(widened) => self.intern_key(TypeKey::Ref {
                    target: *target,
                    args: &widened,
                }),
                None if self.types().is_array_literal(ty) => self.intern_key(TypeKey::Ref {
                    target: *target,
                    args,
                }),
                None => ty,
            },
            _ => return ty,
        };
        if context.is_none() && before == self.non_cacheable_mark() {
            self.widened_types.insert(ty, result);
        }
        result
    }

    /// `getWidenedType` gives each object literal of a union the names of all the others, as properties that are `undefined`:
    /// n literals with a name of their own get n * n properties. In a compile build the types of an untyped file are only
    /// expected, and an object type stands for the objects that have its names. Where no literal of the union has every name,
    /// no object has them all, and each literal is widened by itself. `context` is that of the union `types`.
    /// A symbol, a number and `__proto__` may be no field of an object, so the literals are held by their other names.
    fn are_widened_each_by_itself(&mut self, types: &[TypeId], context: usize) -> bool {
        if !self.p.files.is_compile_build() {
            return false;
        }
        let atoms = self.atoms();
        let is_surely_field = |name: Atom| {
            !atoms.is_symbol_name(name) && !atoms.is_numeric_name(name) && name != known::__proto__
        };
        let (mut literals, mut most_names) = (0, 0);
        for &t in types {
            if !self.is_object_literal_type(t) {
                continue;
            }
            if !self.has_js_literal_flag(t) {
                return false;
            }
            let Some(members) = self.members(t) else {
                return false;
            };
            let names = (members.shape().props.iter()).filter(|prop| is_surely_field(prop.name));
            most_names = most_names.max(names.count());
            literals += 1;
        }
        if literals < 2 {
            return false;
        }
        let all = self.get_properties_of_context(context);
        most_names < all.iter().filter(|prop| is_surely_field(prop.name)).count()
    }

    /// `core.SameMap(types, c.getWidenedType)`. `None` if nothing changed.
    fn get_widened_types(&mut self, types: &[TypeId]) -> Option<SmallVec<[TypeId; 8]>> {
        let widened: SmallVec<[TypeId; 8]> =
            types.iter().map(|&t| self.get_widened_type(t)).collect();
        (widened[..] != *types).then_some(widened)
    }

    fn new_widening_context(&mut self, of: Widened) -> usize {
        self.widening_contexts.push(WideningContext {
            of,
            resolved_properties: None,
            child_contexts: FxHashMap::default(),
            widened_types: FxHashMap::default(),
        });
        self.widening_contexts.len() - 1
    }

    /// `undefinedWideningType`
    #[inline]
    pub(super) fn undefined_widening(&self) -> TypeId {
        if self.p.files.options.strict_null_checks {
            TypeId::UNDEFINED
        } else {
            TypeId::UNDEFINED_WIDENING
        }
    }

    /// `nullWideningType`
    #[inline]
    pub(super) fn null_widening(&self) -> TypeId {
        if self.p.files.options.strict_null_checks {
            TypeId::NULL
        } else {
            TypeId::NULL_WIDENING
        }
    }

    /// `getUndefinedProperty`
    fn get_undefined_property(&mut self, prop: &Prop) -> Prop<'s> {
        // `undefinedOrMissingType`, which isn't widened again wherever it's copied to.
        let missing = if self.p.files.options.exact_optional_property_types {
            TypeId::MISSING
        } else {
            TypeId::UNDEFINED
        };
        Prop {
            name: prop.name,
            // `createSymbolWithType`
            flags: PropFlags::OPTIONAL
                | prop.flags & (PropFlags::READONLY | PropFlags::ACCESSOR | PropFlags::WRITE_ONLY),
            source: Self::copy_of(missing, &[prop], true, self.arena),
            mapper: MapperId::IDENTITY,
            name_type: self.name_type_of_copy(TypeId::UNRESOLVED, prop),
        }
    }

    /// `getWidenedTypeOfObjectLiteral`
    fn get_widened_type_of_object_literal(&mut self, ty: TypeId, context: Option<usize>) -> TypeId {
        if let Some(context) = context
            && let Some(&cached) = self.widening_contexts[context].widened_types.get(&ty)
        {
            return cached;
        }
        // The own properties are widened before `getPropertiesOfContext` resolves those of the
        // siblings.
        if let Some(context) = context
            && let Widened::Property { siblings: None, .. } = self.widening_contexts[context].of
            && let Some(members) = self.members(ty)
        {
            let mapper = match self.data(ty) {
                TypeData::Anon { mapper, .. } => *mapper,
                _ => members.mapper,
            };
            for prop in &members.shape().props {
                if !prop
                    .flags
                    .intersects(PropFlags::METHOD | PropFlags::ACCESSOR)
                {
                    self.get_widened_type_of_property(prop, mapper, context);
                }
            }
        }
        // Without a sibling literal, no nested widening context has anything to add.
        let context = context.filter(|&context| {
            let siblings = self.get_siblings_of_context(context);
            siblings
                .iter()
                .any(|&t| t != ty && self.is_object_literal_type(t))
        });
        let Some(context) = context else {
            if let Some(cached) = self.widened_types.get(ty) {
                return cached;
            }
            let before = self.non_cacheable_mark();
            self.resolve_spread_symbols_of_widened_literal(ty);
            // Each property is widened lazily.
            let widened = match self.data(ty) {
                TypeData::Anon {
                    origin:
                        Origin::ObjectLiteral(
                            file,
                            e,
                            is_js_literal,
                            in_const_context,
                            created_by,
                            object_flags,
                            _,
                        ),
                    mapper,
                } => self.intern(TypeData::Anon {
                    origin: Origin::WidenedLiteral(
                        *file,
                        *e,
                        *is_js_literal,
                        *in_const_context,
                        *created_by,
                        object_flags.contains(ObjectFlags::NON_INFERRABLE_TYPE),
                    ),
                    mapper: *mapper,
                }),
                TypeData::Synth(shape) => {
                    let mut shape = shape.to_shape(self.arena);
                    (shape.literal, shape.is_regular) = (shape.literal.widened(), false);
                    shape.contains_widening_type = false;
                    for prop in &mut shape.props {
                        prop.flags.remove(PropFlags::REGULAR);
                        if !prop
                            .flags
                            .intersects(PropFlags::METHOD | PropFlags::ACCESSOR)
                        {
                            prop.flags |= PropFlags::WIDEN;
                        }
                    }
                    for info in &mut shape.index {
                        info.value = self.get_widened_type(info.value);
                        // A new `IndexInfo`.
                        info.is_enum_number_index_info = false;
                    }
                    // tsgo instantiates the widened type, so that's the `t.target` of the next instantiation.
                    shape.instantiation_target = shape
                        .instantiation_target
                        .map(|target| self.get_widened_type(target));
                    self.intern(TypeData::synth_in(shape, self.arena))
                }
                _ => ty,
            };
            if before == self.non_cacheable_mark() {
                self.widened_types.insert(ty, widened);
            }
            return widened;
        };
        let Some(members) = self.members(ty) else {
            return ty;
        };
        // `Types::object_flags` finds the type variables of a property that stays unresolved in its
        // mapper, and `members.mapper` omits a mapper that maps every type parameter to itself.
        let mapper = match self.data(ty) {
            TypeData::Anon { mapper, .. } => *mapper,
            _ => members.mapper,
        };
        let mut shape = Shape::new_in(self.arena);
        for prop in &members.shape().props {
            let widened = self.get_widened_property(prop, mapper, context);
            shape.props.push(widened);
        }
        // The names in the context are distinct, so only the type's own properties can have one of them.
        for &prop in self.get_properties_of_context(context).iter() {
            if members.resolved.prop(prop.name).is_none() {
                let undefined = self.get_undefined_property(prop);
                shape.props.push(undefined);
            }
        }
        self.get_named_members(&mut shape.props);
        for info in self.structured(members).index_infos() {
            let value = self.instantiate(info.value, members.mapper);
            let value = self.get_widened_type(value);
            shape.index.push(IndexInfo {
                value,
                is_enum_number_index_info: false,
                ..*info
            });
        }
        shape.symbol_declared_at = self.symbol_declaration_of_object_type(ty);
        shape.mapper = self.mapper_of_object_literal_type(ty);
        if let TypeData::Synth(widened) = self.data(ty) {
            (shape.created_from, shape.spread_rank) = (widened.created_from, widened.spread_rank);
            shape.has_no_instantiable_symbol = widened.has_no_instantiable_symbol();
            shape.pattern_at = widened.pattern_at();
            shape.default_of = widened.default_of();
            shape.literal = widened.literal.widened();
        }
        shape.is_js_literal = self.has_js_literal_flag(ty);
        let result = self.synth(shape);
        if let Widened::Property { .. } = self.widening_contexts[context].of {
            self.widening_contexts[context]
                .widened_types
                .insert(ty, result);
        }
        result
    }

    /// `getWidenedProperty`
    fn get_widened_property(&mut self, prop: &Prop, mapper: MapperId, context: usize) -> Prop<'s> {
        // `prop.Flags&SymbolFlagsProperty == 0`: the symbol stays, and its type isn't resolved.
        if prop
            .flags
            .intersects(PropFlags::METHOD | PropFlags::ACCESSOR)
        {
            let mut same = prop.clone_in(self.arena);
            self.compose_mapper_of_prop(&mut same, mapper);
            return same;
        }
        let widened = self.get_widened_type_of_property(prop, mapper, context);
        Prop {
            name: prop.name,
            flags: prop.flags,
            source: Self::copy_of(widened, &[prop], true, self.arena),
            mapper: MapperId::IDENTITY,
            name_type: self.name_type_of_copy(TypeId::UNRESOLVED, prop),
        }
    }

    /// The type `getWidenedProperty` gives a `prop` that has `SymbolFlagsProperty`.
    fn get_widened_type_of_property(
        &mut self,
        prop: &Prop,
        mapper: MapperId,
        context: usize,
    ) -> TypeId {
        let original = self.type_of_prop(prop, mapper);
        let widened = if self.may_require_widening(original) {
            let prop_context = self.get_child_context(context, prop.name);
            self.get_widened_type_with_context(original, Some(prop_context))
        } else {
            original
        };
        self.widened_type_of_literal_member(prop, widened)
    }

    /// `WideningContext.getChildContext`
    fn get_child_context(&mut self, context: usize, property_name: Atom) -> usize {
        if let Some(&cached) = self.widening_contexts[context]
            .child_contexts
            .get(&property_name)
        {
            return cached;
        }
        let result = self.new_widening_context(Widened::Property {
            parent: context,
            name: property_name,
            siblings: None,
        });
        self.widening_contexts[context]
            .child_contexts
            .insert(property_name, result);
        result
    }

    /// `getPropertiesOfContext`
    fn get_properties_of_context(&mut self, context: usize) -> Rc<[&'p Prop<'p>]> {
        if let Some(resolved) = &self.widening_contexts[context].resolved_properties {
            return Rc::clone(resolved);
        }
        let mut names: Vec<&'p Prop<'p>> = Vec::new();
        let mut name_indexes: FxHashMap<Atom, usize> = FxHashMap::default();
        for &t in self.get_siblings_of_context(context).iter() {
            if !self.is_closed_object_literal_type(t) {
                continue;
            }
            let Some(members) = self.members(t) else {
                continue;
            };
            for prop in &members.shape().props {
                let name_index = *name_indexes.entry(prop.name).or_insert(names.len());
                match names.get_mut(name_index) {
                    Some(set) => *set = prop,
                    None => names.push(prop),
                }
            }
        }
        let resolved: Rc<[&'p Prop<'p>]> = names.into();
        self.widening_contexts[context].resolved_properties = Some(Rc::clone(&resolved));
        resolved
    }

    /// `getSiblingsOfContext`
    fn get_siblings_of_context(&mut self, context: usize) -> Rc<[TypeId]> {
        let (parent, name) = match self.widening_contexts[context].of {
            Widened::Union { ref siblings }
            | Widened::Property {
                siblings: Some(ref siblings),
                ..
            } => return Rc::clone(siblings),
            Widened::Property {
                parent,
                name,
                siblings: None,
            } => (parent, name),
        };
        let mut siblings: Vec<TypeId> = Vec::new();
        for &t in self.get_siblings_of_context(parent).iter() {
            if self.is_object_literal_type(t)
                && let Some((prop, mapper)) = self.prop_ref(t, name)
            {
                let prop_type = self.type_of_prop(prop, mapper);
                siblings.extend_from_slice(self.parts(prop_type));
            }
        }
        let siblings: Rc<[TypeId]> = siblings.into();
        self.widening_contexts[context].of = Widened::Property {
            parent,
            name,
            siblings: Some(Rc::clone(&siblings)),
        };
        siblings
    }

    // ───────────────────────────── bindings ─────────────────────────────

    /// The type of the value `pat` binds or destructures.
    #[inline]
    pub fn type_of_pat(&mut self, file: FileId, pat: PatId) -> TypeId {
        if pat.is_none() {
            return TypeId::UNRESOLVED;
        }
        if let Some((known, _)) = self.p.pat_types.get(&self.task, &(file, pat)) {
            return known;
        }
        self.resolve_type_of_pat(file, pat, Query::Pat(file, pat))
    }

    /// `query` is `Query::Pat` or `Query::ParameterSymbol` of `pat`.
    #[inline(never)]
    fn resolve_type_of_pat(&mut self, file: FileId, pat: PatId, query: Query) -> TypeId {
        if matches!(self.bound(file).pat_parent[pat.idx()], PatParent::None)
            && let Some(func) = self.function_of_this_parameter(file, pat)
        {
            return self.type_of_this_parameter(file, func);
        }
        if self.prepare_query_for_pat(file, pat)
            && let Some((known, _)) = self.p.pat_types.get(&self.task, &(file, pat))
        {
            return known;
        }
        if let Some(raw) = self.provisional(query) {
            return TypeId(raw as u32);
        }
        if !self.early_reads.is_empty()
            && let Some(raw) = self.early_read(query)
        {
            return TypeId(raw as u32);
        }
        if self.is_flow_loop_or_exhaustive_state_in_progress()
            && let Some(ty) = self.recheck_pat_in_flow_loop(file, pat, query)
        {
            return ty;
        }
        // `assignParameterType` pushes no resolution, so it doesn't find one that a reference to the parameter has begun.
        let resolution_start = self.resolution_start;
        if self.assigned_parameters.last() == Some(&self.stack.len()) {
            self.resolution_start = self.stack.len();
        }
        let is_entered = self.enter(query);
        self.resolution_start = resolution_start;
        if !is_entered {
            if !self.found_cycle {
                return TypeId::UNRESOLVED;
            }
            let ty = circularity_error_type(self.type_annotation_of_pat(file, pat));
            if self.cache_circularity_error_type_of_pat(file, pat, ty) {
                // The two queries are one resolution in tsgo.
                let symbol = self.bound(file).pat_symbol[pat.idx()];
                if symbol.is_some() {
                    let sym = self.files().sym(file, symbol);
                    self.note_result(Query::Symbol(sym));
                }
            }
            // `reportCircularityError`, as where `popTypeResolution` finds the cycle.
            self.report_circularity_error_of_pat(query, file, pat);
            return ty;
        }
        // `checkWithStatement` doesn't check the body.
        let hir = self.hir(file);
        if !hir.with_bodies.is_empty() && hir.is_in_with(hir[pat].pos) {
            cold_path();
            self.keep_until_checked();
        }
        let is_unassigned = self.is_unassigned_parameter_request(file, pat);
        let ty = self.type_of_pat_uncached(file, pat);
        if !self.assigned_parameters.is_empty()
            && let Some(frame) = self.frames.last()
            && frame.marks.tainted()
        {
            cold_path();
            let from = (frame.reported_from as usize).min(self.reported.len());
            self.reported_in_cycle = (frame.serial, self.reported[from..].to_vec());
        }
        // `report_on_circular_pat` evaluates an element of a pattern again only if something is reported here. After the
        // cycle, the pattern may destructure another type than `any`.
        let has_errors_to_report = !matches!(
            self.bound(file).pat_parent[pat.idx()],
            PatParent::Prop(..) | PatParent::Elem(..)
        ) || (self.frames.last())
            .is_some_and(|frame| self.reported.len() > frame.reported_from as usize);
        let left = self.leave(query);
        if self.left_a_cycle {
            let ty = circularity_error_type(self.type_annotation_of_pat(file, pat));
            // `isParameterOfContextSensitiveSignature`: `links.resolvedType` stays nil, for
            // `assignParameterType` or `assignBindingElementTypes`, which is in progress further
            // down the stack.
            let mut assigned = self.assigned_parameters.iter();
            if !assigned.any(|&at| self.stack.get(at) == Some(&query))
                && !self.is_in_pattern_assigned_unknown(file, pat)
                && !is_unassigned
            {
                self.note_circular_before_parameter_symbol(file, pat);
                let stored = self.cycle_result();
                self.p.pat_types.insert(
                    &self.task,
                    (file, pat),
                    (ty, has_errors_to_report),
                    stored,
                );
            }
            if self.is_resolution(query) {
                self.report_circularity_error_of_pat(query, file, pat);
            }
            return ty;
        }
        let is_unassigned = is_unassigned
            || !self.assigned_parameters.is_empty() && self.is_parameter_being_assigned(query);
        // `getTypeOfVariableOrParameterOrProperty`: `links.resolvedType` is assigned only if it's nil, and the caller
        // gets `t`.
        match left {
            // `isParameterOfContextSensitiveSignature`: `links.resolvedType` stays nil, and
            // `assignBindingElementTypes` assigns the type from that of the pattern. A parameter list
            // isn't stored with such a type either.
            _ if is_unassigned || self.is_in_pattern_assigned_unknown(file, pat) => {
                self.cut_parameters += u32::from(is_unassigned);
            }
            Ok(stored) => {
                let (assigned, _) =
                    (self.p.pat_types).insert(&self.task, (file, pat), (ty, false), stored);
                if assigned != ty {
                    cold_path();
                    self.unassigned_type_of_name = Some(((file, pat), ty));
                }
            }
            Err(open) => {
                if self.assigned_parameters.is_empty()
                    || !self.assign_parameter_type_in_cycle(file, pat, query, ty)
                {
                    self.cache_provisionally(query, u64::from(ty.0), open);
                }
            }
        }
        ty
    }

    /// `assignParameterType` assigns `ty` whatever is in progress. Returns false if that isn't the caller, or the type can't be
    /// stored.
    #[cold]
    #[inline(never)]
    fn assign_parameter_type_in_cycle(
        &mut self,
        file: FileId,
        pat: PatId,
        query: Query,
        ty: TypeId,
    ) -> bool {
        if self.assigned_parameters.last() != Some(&self.stack.len()) || ty == TypeId::UNRESOLVED {
            return false;
        }
        let Some(stored) = self.stored_in_cycle() else {
            return false;
        };
        self.log_reported_in_cycle(query);
        self.p
            .pat_types
            .insert(&self.task, (file, pat), (ty, false), stored);
        true
    }

    /// The function whose `this` parameter has the name `pat`.
    #[cold]
    #[inline(never)]
    fn function_of_this_parameter(&self, file: FileId, pat: PatId) -> Option<FnId> {
        let hir = self.hir(file);
        let p = ParamId(hir.params.iter().position(|it| it.pat == pat)? as u32);
        let func = self.bound(file).param_fn[p.idx()];
        (hir[func].this_param == p).then_some(func)
    }

    /// `type_of_pat` for a caller of `getTypeOfSymbol` that keeps the `t` it returns. The flag is true if `t` isn't
    /// `links.resolvedType`: the request computed it, and a request inside it had assigned another type.
    pub(super) fn type_of_pat_and_is_unassigned(
        &mut self,
        file: FileId,
        pat: PatId,
    ) -> (TypeId, bool) {
        self.type_of_name_and_is_unassigned(file, pat, |c| c.type_of_pat(file, pat))
    }

    /// `type_of_pat_and_is_unassigned`, for `type_of_param`.
    fn type_of_param_and_is_unassigned(&mut self, file: FileId, p: ParamId) -> (TypeId, bool) {
        let pat = self.hir(file)[p].pat;
        self.type_of_name_and_is_unassigned(file, pat, |c| c.type_of_param(file, p))
    }

    /// `request` asks for the type of the name `pat`. See `type_of_pat_and_is_unassigned`.
    fn type_of_name_and_is_unassigned(
        &mut self,
        file: FileId,
        pat: PatId,
        request: impl FnOnce(&mut Self) -> TypeId,
    ) -> (TypeId, bool) {
        self.unassigned_type_of_name = None;
        let ty = request(self);
        let unassigned = self.unassigned_type_of_name.take();
        (ty, unassigned == Some(((file, pat), ty)))
    }

    /// True if `pat` is in the pattern of a parameter whose `links.resolvedType` is `unknown` while
    /// `assignParameterType` computes the type of that pattern.
    fn is_in_pattern_assigned_unknown(&self, file: FileId, pat: PatId) -> bool {
        !self.assigned_unknown.is_empty() && {
            let root = super::errors_names_and_exports::root_pattern(self.bound(file), pat);
            root != pat && self.assigned_unknown.contains(&(file, root))
        }
    }

    /// `isParameterOfContextSensitiveSignature` for the name `pat`, for which
    /// `getTypeOfVariableOrParameterOrProperty` has computed `ty`. Nothing is stored for the symbol
    /// until `assignParameterType` or `assignBindingElementTypes` has assigned that type.
    fn is_deferred_to_assign_parameter_type(&self, file: FileId, pat: PatId, ty: TypeId) -> bool {
        if self.is_in_pattern_assigned_unknown(file, pat) {
            return true;
        }
        let bound = self.bound(file);
        matches!(root_declaration(bound, pat), PatParent::Param(p)
            if bound.param_fn[p.idx()].is_some()
                && self.is_parameter_of_context_sensitive_signature(file, p))
            && (self.p.pat_types.get(&self.task, &(file, pat))).is_none_or(|(known, _)| known != ty)
    }

    /// True if the innermost query is the request made by `assignParameterType` or
    /// `assignBindingElementTypes` (`assigned_parameters`).
    fn is_request_of_assign_parameter_type(&self) -> bool {
        (self.assigned_parameters.last()).is_some_and(|&at| at + 1 == self.stack.len())
    }

    /// True if the innermost query, for the name or pattern `pat`, is
    /// `getTypeOfVariableOrParameterOrProperty` for a parameter of a context sensitive function
    /// whose `links.resolvedType` is nil. It then uses `getContextualSignature` as it is at that
    /// moment, and nothing is stored.
    fn is_unassigned_parameter_request(&mut self, file: FileId, pat: PatId) -> bool {
        let bound = self.bound(file);
        let PatParent::Param(p) = root_declaration(bound, pat) else {
            return false;
        };
        let func = bound.param_fn[p.idx()];
        if func.is_none()
            || !self.is_parameter_of_context_sensitive_signature(file, p)
            || self.is_request_of_assign_parameter_type()
        {
            return false;
        }
        let params = self.hir(file)[func].params;
        match p.0.checked_sub(params.start) {
            Some(index) if (index as usize) < params.len() => {
                self.is_parameter_type_unassigned(file, func, index as usize)
            }
            _ => false,
        }
    }

    /// `recheck_in_flow_loop` for `pat`. For a declaration whose name is a pattern,
    /// `getTypeForVariableLikeDeclaration` doesn't push a type resolution and has no re-entrancy
    /// guard either.
    fn recheck_pat_in_flow_loop(
        &mut self,
        file: FileId,
        pat: PatId,
        query: Query,
    ) -> Option<TypeId> {
        if self.is_resolution(query) {
            return None;
        }
        let first = self.innermost_in_flight(query)?;
        // The resolutions of the binding element that requests the pattern haven't called
        // `checkExpressionCached`, and what they find is stored.
        let resolutions = self.resolutions_below(self.stack.len());
        self.quick_initializers.push(resolutions);
        let entered = (self.flow_loop_pushed_since(first))
            .map(|_| self.enter_again_in_flow_loop(query).flatten());
        if let Some(Some(pushed_at)) = entered {
            self.taint_from(pushed_at);
        }
        self.pop_quick_initializer();
        if entered?.is_none() {
            return Some(TypeId::UNRESOLVED);
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_checked_cached = matches!(bound.pat_parent[pat.idx()], PatParent::Var(d)
        if hir[d].ty.is_none()
            && hir[d].init.is_some()
            && !matches!(
                hir[hir[d].init].kind,
                ExprKind::Call(_) | ExprKind::New(_) | ExprKind::Await(_) | ExprKind::As { .. }
            ));
        let is_flow_loop_in_view = self.is_in_flow_loop();
        let ty = if is_checked_cached && is_flow_loop_in_view {
            // `checkDeclarationInitializer` finds no `links.resolvedType`, so
            // `checkExpressionCached` checks the initializer again, with an empty `flowLoopStack`
            // and `flowTypeCache`.
            let loops = std::mem::take(&mut self.flow_loops);
            let cache = FlowTypeCache::empty(self.stack.len());
            let cache = std::mem::replace(&mut self.flow_type_cache, cache);
            let found_outside = self.set_rechecked_aside();
            let mode = std::mem::replace(&mut self.mode_of_recheck, CheckMode::empty());
            let outer = self.begin_recheck();
            let ty = self.type_of_pat_uncached(file, pat);
            self.end_recheck(outer);
            self.mode_of_recheck = mode;
            self.restore_rechecked(found_outside);
            self.flow_type_cache = cache;
            self.flow_loops = loops;
            ty
        } else {
            self.type_of_pat_uncached(file, pat)
        };
        let _ = self.leave(query);
        Some(ty)
    }

    /// `enter`, for a query that has no re-entrancy guard in tsgo. A visit in progress is hidden
    /// from it if a loop's back edge has led here again. In that case the result contains the depth
    /// of `stack` when that loop was pushed. `None` if the query wasn't entered.
    fn enter_again_in_flow_loop(&mut self, query: Query) -> Option<Option<usize>> {
        let first = self.innermost_in_flight(query);
        let Some(pushed_at) = first.and_then(|first| self.flow_loop_pushed_since(first)) else {
            return self.enter(query).then_some(None);
        };
        let resolution_start = std::mem::replace(&mut self.resolution_start, self.stack.len());
        let entered = self.enter(query);
        self.resolution_start = resolution_start;
        entered.then_some(Some(pushed_at))
    }

    /// Diagnostics reported inside a cycle are dropped with the results that depend on it, and
    /// `pat` has received its result (`reportCircularityError`) without being evaluated again. tsgo
    /// continues through the cycle with `any` and reports what it finds, so the walk evaluates it
    /// once more, with `links.resolvedType` of its parameter's symbol as it was.
    pub(super) fn report_on_circular_pat(&mut self, file: FileId, pat: PatId) {
        // The caller has just requested the type, so the first read is a hit.
        let key = (file, pat);
        let is_circular = (self.p.pat_types.get(&self.task, &key)).is_some_and(|(_, flag)| flag)
            || self.p.circular_initializers.get(&self.task, &key).is_some();
        if is_circular && self.enter(Query::Pat(file, pat)) {
            if self.circular_before_parameter_symbol.contains(&key)
                && let PatParent::Param(p) = root_declaration(self.bound(file), pat)
            {
                self.parameter_symbol_taken_as_unresolved = Some((file, p));
            }
            self.type_of_pat_uncached(file, pat);
            self.parameter_symbol_taken_as_unresolved = None;
            // The frame stores nothing, so its diagnostics don't belong to the `pat_types` entry.
            self.settle_reported_without_entry();
            let _ = self.leave(Query::Pat(file, pat));
        }
    }

    /// `checkDeclarationInitializer`, `getTypeOfExpression`: `getQuickTypeOfExpression` comes
    /// first. A call or a `new` with a single, non-generic signature has that signature's return
    /// type. Its arguments aren't checked, so nothing in them can re-enter this query.
    pub(super) fn type_of_declaration_initializer(&mut self, file: FileId, e: ExprId) -> TypeId {
        self.type_of_declaration_initializer_ex(file, e, None)
    }

    /// `type_of_declaration_initializer`. With `check_mode` it's `getTypeOfExpression`: `e` is
    /// checked under that mode, regardless of the mode of the recheck in progress.
    pub(super) fn type_of_declaration_initializer_ex(
        &mut self,
        file: FileId,
        e: ExprId,
        check_mode: Option<CheckMode>,
    ) -> TypeId {
        // For an assertion no expression is checked at all, so `c.currentNode` doesn't change.
        if e.is_some()
            && matches!(self.hir(file)[e].kind, ExprKind::As { .. })
            && let Some(quick) = self.quick_type_of_expr(file, e)
        {
            return quick;
        }
        if e.is_some()
            && matches!(
                self.hir(file)[e].kind,
                ExprKind::Call(_) | ExprKind::New(_) | ExprKind::Await(_)
            )
            && let Some(loop_pushed_at) = {
                self.reset_instantiation_count();
                // The resolutions of the declaration itself are right below the frame of `e`. They
                // don't hide any loop from here on, including from the check for whether a loop has
                // led here again.
                let resolutions = self.resolutions_below(self.stack.len());
                self.quick_initializers.push(resolutions);
                let entered = self.enter_again_in_flow_loop(Query::Expr(file, e));
                if entered.is_none() {
                    self.pop_quick_initializer();
                }
                entered
            }
        {
            let at = self.stack.len() - 1;
            self.frames[at].is_quick_type = true;
            // The loop type is incomplete, so nothing else computed since the loop was pushed is
            // cached.
            if let Some(pushed_at) = loop_pushed_at {
                self.taint_from(pushed_at);
            }
            // The quick type checks the callee. That's the first visit of `check_callee_in_flow_loop`.
            let before = self.before_check_in_flow_loop();
            // Nothing keeps the type of the callee. The check of the call checks it again.
            let quick = if self.flow_type_cache.depth == usize::MAX {
                self.outside_flow_loops(|c| c.quick_type_of_expr(file, e))
            } else {
                self.quick_type_of_expr(file, e)
            };
            self.check_callee_in_flow_loop(file, e, before);
            self.pop_quick_initializer();
            let _ = self.leave(Query::Expr(file, e));
            let checked_inside = (self.initializers_checked_inside.iter())
                .position(|it| it.quick_type_frame == at)
                .map(|it| self.initializers_checked_inside.swap_remove(it));
            if let Some(quick) = quick {
                return quick;
            }
            if let Some(checked_inside) = checked_inside
                && self.enter(Query::Expr(file, e))
            {
                self.reported.extend(checked_inside.reported);
                let ty = checked_inside.ty;
                match self.leave(Query::Expr(file, e)) {
                    Ok(stored) => {
                        (self.p.expr_types).rewrite(&self.task, (file, e), ty, stored);
                        for (key, ty) in checked_inside.return_types {
                            (self.p.fn_return_types).insert(&self.task, key, (ty, false), stored);
                            self.note_result(Query::Return(key.0, key.1));
                        }
                        if let Some(signature) = checked_inside.signature {
                            if let Some(reported) = checked_inside.call_errors {
                                (self.p.call_diagnostics).insert_ref(
                                    &self.task,
                                    (file, e),
                                    reported,
                                    stored,
                                );
                            }
                            self.cache_call(file, e, signature, stored);
                        }
                    }
                    Err(open) => {
                        self.cache_provisionally(Query::Expr(file, e), u64::from(ty.0), open);
                    }
                }
                return ty;
            }
        }
        let Some(check_mode) = check_mode else {
            return self.type_of_expr(file, e);
        };
        // When nothing is being rechecked, no mode is carried, so `is_checked_type_only` tracks it
        // down from this node.
        let outside = self.type_only_node.replace((file, e));
        let check = |c: &mut Self| match c.is_rechecking() {
            true => c.check_expression_ex(file, e, check_mode),
            false => c.check_expression_again_ex(file, e, check_mode),
        };
        let before = self.before_check_in_flow_loop();
        if !self.begin_flow_loop_check(false) {
            let ty = check(self);
            // No loop is being analyzed, so only the check outside is put back.
            self.check_expression_in_flow_loop(file, e, before);
            self.type_only_node = outside;
            return ty;
        }
        let ty = check(self);
        // The second visit has the mode of the first, also if a recheck has led here.
        let mode_outside = std::mem::replace(&mut self.mode_of_recheck, check_mode);
        if let Some(check) = self.flow_loop_checks.last_mut() {
            check.is_walk = true;
        }
        self.check_expression_in_flow_loop(file, e, before);
        self.flow_loop_checks.pop();
        self.mode_of_recheck = mode_outside;
        self.type_only_node = outside;
        ty
    }

    /// `getQuickTypeOfExpression` checks the callee of `e`. The argument is from before the quick type.
    fn check_callee_in_flow_loop(
        &mut self,
        file: FileId,
        e: ExprId,
        [check, outer_check]: [Option<CheckInFlowLoop>; 2],
    ) {
        let hir = self.hir(file);
        let callee = match hir[e].kind {
            ExprKind::Await(awaited) => {
                return self.check_callee_in_flow_loop(file, awaited, [check, outer_check]);
            }
            ExprKind::Call(call) | ExprKind::New(call) => hir[call].callee,
            _ => ExprId::NONE,
        };
        // `checkExpression` of a function expression does nothing the second time (`NodeCheckFlagsContextChecked`). The
        // walk would check its signature, and ask for the parameters of a function that's called where it's written.
        let is_visited =
            callee.is_some() && !matches!(hir[callee].kind, ExprKind::Super | ExprKind::Fn(_));
        // Without a check, only the check outside is put back.
        let check = check.filter(|_| is_visited);
        self.check_expression_in_flow_loop(file, callee, [check, outer_check]);
    }

    /// Call before `type_of_expr(e)`. Returns the arguments for `check_expression_in_flow_loop`, which visits `e` a
    /// second time. The two are one `checkExpression` call, so the second visit finds what the first has computed.
    pub(super) fn before_check_in_flow_loop(&mut self) -> [Option<CheckInFlowLoop>; 2] {
        let check = CheckInFlowLoop {
            work: self.work,
            height: self.stack.len(),
            reported: self.reported.len(),
            interruptions: self.interruptions(),
            is_second_visit: false,
        };
        let check = (!self.flow_loops.is_empty()).then_some(check);
        [
            check,
            std::mem::replace(&mut self.check_in_flow_loop, check),
        ]
    }

    /// Computes the type of `e` by `compute`, and then calls `check_expression_in_flow_loop`.
    pub(super) fn with_check_in_flow_loop<R>(
        &mut self,
        file: FileId,
        e: ExprId,
        compute: impl FnOnce(&mut Self) -> R,
    ) -> R {
        let before = self.before_check_in_flow_loop();
        if !self.begin_flow_loop_check(true) {
            let computed = compute(self);
            // No loop is being analyzed, so only the check outside is put back.
            self.check_expression_in_flow_loop(file, e, before);
            return computed;
        }
        let computed = compute(self);
        if let Some(check) = self.flow_loop_checks.last_mut() {
            check.is_walk = true;
        }
        self.check_expression_in_flow_loop(file, e, before);
        self.flow_loop_checks.pop();
        computed
    }

    /// Call after `type_of_expr(e)`. tsgo's `checkExpression` is the whole check of `e`, and nothing it reports is
    /// dropped. While a loop is being analyzed it reports based on the types the loop has collected so far. The walk,
    /// with the final types, doesn't report those errors: `last = last.next = node` after `last === null` assigns to
    /// `never`.
    pub(super) fn check_expression_in_flow_loop(
        &mut self,
        file: FileId,
        e: ExprId,
        [check, outer_check]: [Option<CheckInFlowLoop>; 2],
    ) {
        if let Some(check) = check
            && self.is_in_flow_loop()
        {
            self.check_in_flow_loop = Some(CheckInFlowLoop {
                is_second_visit: true,
                ..check
            });
            // What was reported before the type was cut short isn't everything.
            let from = if check.interruptions == self.interruptions() {
                check.reported.min(self.reported.len())
            } else {
                self.reported.len()
            };
            self.check_expression_in_flow_loop_since(file, e, from);
        }
        self.check_in_flow_loop = outer_check;
        if outer_check.is_none() && !self.checked_in_flow_loop.is_empty() {
            // Those of `check_type_only_root_again` are for a `getTypeOfExpression` that's still in progress.
            (self.checked_in_flow_loop).retain(|_, kept| kept.1 & Self::CHECK_OF_ROOT != 0);
        }
    }

    /// `check_expression_in_flow_loop` where no loop is being analyzed, for the `e` of a `getTypeOfExpression` that
    /// `note_unassigned_type_under_type_only_roots` found. `root` is its entry of `type_only_roots`. tsgo's
    /// `checkExpressionEx(e, CheckModeTypeOnly)` reports what it finds with the types it read. The check of the
    /// statement reads the assigned ones, and may find something else or nothing.
    #[cold]
    #[inline(never)]
    pub(super) fn check_type_only_root_again(&mut self, file: FileId, e: ExprId, root: u32) {
        let id = Self::CHECK_OF_ROOT | u64::from(root);
        let check = CheckInFlowLoop {
            work: id,
            height: Self::height_of_type_only_root(root),
            reported: self.reported.len(),
            interruptions: self.interruptions(),
            is_second_visit: true,
        };
        let outer_check = self.check_in_flow_loop.replace(check);
        let outer = std::mem::replace(&mut self.is_checking_in_flow_loop, true);
        let node_outside = self.type_only_node.replace((file, e));
        let mode_outside = std::mem::replace(&mut self.mode_of_recheck, CheckMode::TYPE_ONLY);
        self.check_expression(file, e);
        self.mode_of_recheck = mode_outside;
        self.type_only_node = node_outside;
        self.is_checking_in_flow_loop = outer;
        if check.interruptions == self.interruptions() {
            self.log_reported_in_flow_loop(check.reported, file, e);
        }
        self.check_in_flow_loop = outer_check;
        self.checked_in_flow_loop.retain(|_, kept| kept.1 != id);
    }

    /// The innermost frame, of `e` with the type `ty`, has just been left and stores nothing. If it was above a
    /// `getTypeOfExpression` that has `READ_UNASSIGNED_TYPE`, `check_type_only_root_again` finds `ty`.
    #[cold]
    #[inline(never)]
    pub(super) fn keep_type_under_type_only_root(&mut self, file: FileId, e: ExprId, ty: TypeId) {
        let at = self.stack.len();
        let is_below = |&&root: &&u32| {
            root & Self::READ_UNASSIGNED_TYPE != 0 && Self::height_of_type_only_root(root) <= at
        };
        if let Some(&root) = self.type_only_roots.iter().rfind(is_below) {
            let kept = (u64::from(ty.0), Self::CHECK_OF_ROOT | u64::from(root));
            (self.checked_in_flow_loop).insert(Query::Expr(file, e), kept);
        }
    }

    /// `check_expression_in_flow_loop`. The diagnostics reported from index `reported` on are those of `type_of_expr(e)`,
    /// which belongs to the same check in tsgo.
    pub(super) fn check_expression_in_flow_loop_since(
        &mut self,
        file: FileId,
        e: ExprId,
        reported: usize,
    ) {
        if !self.is_in_flow_loop() {
            return;
        }
        let cuts = self.interruptions();
        let outer = std::mem::replace(&mut self.is_checking_in_flow_loop, true);
        self.check_expression(file, e);
        self.is_checking_in_flow_loop = outer;
        // A check that was cut short hasn't reported everything. Its diagnostics stay with the frames in progress,
        // which drop them, and the task that completes the check becomes the owner.
        if cuts == self.interruptions() {
            self.log_reported_in_flow_loop(reported, file, e);
        }
    }

    /// The tail of `getBindingElementTypeFromParentType`: the type bound to `pat`, an element of a
    /// pattern, when `ty` is the type found for it and `default` is its initializer.
    fn with_default(&mut self, file: FileId, pat: PatId, ty: TypeId, default: ExprId) -> TypeId {
        if default.is_none() {
            return ty;
        }
        // The annotated type is used, and the default only removes `undefined` from it. Without
        // strictNullChecks the default isn't checked.
        let hir = self.hir(file);
        let root = root_declaration(self.bound(file), pat);
        let is_annotated = root.has_type_annotation(hir);
        if is_annotated && !self.p.files.options.strict_null_checks {
            return ty;
        }
        let default_ty = self.type_of_declaration_initializer(file, default);
        // `checkDeclarationInitializer`: under a parameter a default is padded with the members its
        // own pattern has defaults for.
        let default_ty = if matches!(root, PatParent::Param(_)) {
            self.padded_for_pattern(file, pat, default_ty)
        } else {
            default_ty
        };
        if is_annotated {
            // An `UNRESOLVED` type might be `undefined`.
            let may_be_missing =
                default_ty == TypeId::UNRESOLVED || self.is_possibly_undefined(default_ty);
            return if may_be_missing {
                ty
            } else {
                self.non_undefined_type(ty)
            };
        }
        if self.is_any(ty) {
            // `TypeFlagsIncludesError`: a union doesn't keep the name of an unresolved type.
            return if self.is_error_type(ty) {
                TypeId::ERROR
            } else {
                ty
            };
        }
        let present = self.non_undefined_type(ty);
        // `getTypeFromBindingElement` checks the default uncached, and its type is widened. Now it's checked again, so the
        // type of an object literal in it is newer than the widened one, and `removeSubtypes` removes the newer one.
        let rest = self.filter(default_ty, |c, member| {
            let widened = c.get_widened_type(member);
            widened == member
                || !(c.parts(present).iter())
                    .any(|&it| it == widened || c.is_same_literal_but_for_context(it, widened))
        });
        // Another default that reads the name has checked this one before the type of the pattern was widened.
        let is_checked_before = rest != default_ty && self.is_read_by_default_in_pattern(file, pat);
        // `widenTypeInferredFromInitializer` of the union of both: a default that is one of the
        // existing literals isn't widened.
        // A pattern without a declared type gets `present` from `getTypeFromBindingElement`, which
        // doesn't cache the type of the default. tsc creates that type again here, so it has the
        // higher id of the two and `removeSubtypes` removes it.
        let whole = if is_checked_before {
            self.union_reduced(&[present, default_ty])
        } else if present == self.get_widened_type(default_ty) {
            present
        } else {
            self.union_reduced(&[present, rest])
        };
        self.widen_type_inferred_from_initializer(file, pat, whole)
    }

    /// True if both are the widened type of one object literal, which has `ObjectFlagsJSLiteral` only where it has no
    /// contextual type.
    fn is_same_literal_but_for_context(&self, a: TypeId, b: TypeId) -> bool {
        let literal = |ty: TypeId| match *self.data(ty) {
            TypeData::Anon {
                origin: Origin::WidenedLiteral(file, e, is_js_literal, ..),
                ..
            } => Some(((file, e), is_js_literal)),
            _ => None,
        };
        (literal(a).zip(literal(b))).is_some_and(|(a, b)| a.0 == b.0 && a.1 != b.1)
    }

    /// True if a default in the same pattern as the name `pat` reads that name, other than in a function.
    fn is_read_by_default_in_pattern(&self, file: FileId, pat: PatId) -> bool {
        fn reads(hir: &File, node: Node, name: Atom) -> bool {
            hir.for_each_child(node, &mut |child| match hir.data(child) {
                NodeData::Expr(e) => match hir[e].kind {
                    ExprKind::Ident(read) => read == name,
                    ExprKind::Fn(_) => false,
                    _ => reads(hir, child, name),
                },
                _ => reads(hir, child, name),
            })
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        let PatKind::Ident(name) = hir[pat].kind else {
            return false;
        };
        let mut pattern = pat;
        while let PatParent::Prop(outer, _) | PatParent::Elem(outer, _) =
            bound.pat_parent[pattern.idx()]
        {
            pattern = outer;
        }
        reads(hir, hir.node(pattern), name)
    }

    /// `isEmptyArrayLiteralType`
    pub(super) fn is_empty_array_literal_type(&mut self, ty: TypeId) -> bool {
        self.array_element(ty)
            .is_some_and(|element| self.is_empty_literal_type(element))
    }

    /// `isEmptyLiteralType`
    fn is_empty_literal_type(&self, ty: TypeId) -> bool {
        if self.p.files.options.strict_null_checks {
            ty == TypeId::IMPLICIT_NEVER
        } else {
            ty == TypeId::UNDEFINED_WIDENING
        }
    }

    /// The tail of `widenTypeInferredFromInitializer`, without the report: the type of a
    /// declaration in `file` whose initializer type is `widened`, if the file is JavaScript and
    /// `widened` is an empty literal type or an empty array literal type.
    pub(super) fn implicit_any_of_empty_literal(
        &mut self,
        file: FileId,
        widened: TypeId,
    ) -> Option<TypeId> {
        if !self.hir(file).is_js() {
            self.implicit_any_in_non_strict_file(file, widened)
        } else if self.is_empty_literal_type(widened) {
            Some(TypeId::ANY)
        } else if self.is_empty_array_literal_type(widened) {
            Some(self.array_of(TypeId::ANY))
        } else {
            None
        }
    }

    /// Without `strictNullChecks`, `getWidenedType` turns `null` and `undefined` into `any`, and `[]` into `any[]`.
    fn implicit_any_in_non_strict_file(&mut self, file: FileId, widened: TypeId) -> Option<TypeId> {
        if self.hir(file).is_js() || !self.is_non_strict_file_in_strict_program(file) {
            None
        } else if matches!(widened, TypeId::NULL | TypeId::UNDEFINED) {
            Some(TypeId::ANY)
        } else if self.is_empty_array_literal_type(widened) {
            Some(self.array_of(TypeId::ANY))
        } else {
            None
        }
    }

    /// `widened` is the widened type of `prop`.
    pub(super) fn widened_type_of_literal_member(
        &mut self,
        prop: &Prop,
        widened: TypeId,
    ) -> TypeId {
        let PropSource::Literal(file, _) = prop.source else {
            return widened;
        };
        self.implicit_any_in_non_strict_file(file, widened)
            .unwrap_or(widened)
    }

    /// `getNonUndefinedType`: `ty` without `undefined`. If the constraint of some generic member
    /// can be `undefined`, every such member is first replaced by its constraint.
    pub(super) fn non_undefined_type(&mut self, ty: TypeId) -> TypeId {
        let mut type_or_constraint = ty;
        if (self.parts(ty).iter()).any(|&m| self.is_generic_type_with_undefined_constraint(m)) {
            type_or_constraint = self.map_type(ty, |c, m| {
                if c.is_instantiable(m) {
                    c.base_constraint_or_type(m)
                } else {
                    m
                }
            });
        }
        self.type_with_ne_undefined(type_or_constraint)
    }

    /// `isGenericTypeWithUndefinedConstraint`
    fn is_generic_type_with_undefined_constraint(&mut self, ty: TypeId) -> bool {
        self.is_instantiable(ty)
            && self
                .base_constraint_of(ty)
                .is_some_and(|constraint| self.maybe_type_of_kind(constraint, tf::UNDEFINED))
    }

    fn type_of_pat_uncached(&mut self, file: FileId, pat: PatId) -> TypeId {
        let hir = self.hir(file);
        match self.bound(file).pat_parent[pat.idx()] {
            PatParent::None => TypeId::UNRESOLVED,
            PatParent::Var(d) => self.type_of_var_decl(file, d),
            PatParent::Param(p) => self.type_of_param_uncached(file, p),
            // `getTypeOfAlias`: a name directly in the pattern of `const { a } = require("m")`.
            PatParent::Prop(..) | PatParent::Elem(..)
                if matches!(hir[pat].kind, PatKind::Ident(_))
                    && self.bound(file).required_by(hir, pat).is_some() =>
            {
                let symbol = self.bound(file).pat_symbol[pat.idx()];
                self.type_of_alias(self.files().sym(file, symbol))
            }
            PatParent::Prop(parent, _) | PatParent::Elem(parent, _) => {
                // `CheckModeRestBindingElement` is passed to the declaration that has the pattern,
                // and `getTypeOfInitializer` finds no `links.resolvedType`, so there's no
                // `checkExpressionCached`.
                let bound = self.bound(file);
                let is_uncached = bound.pat_parent[pat.idx()].has_dot_dot_dot_token(hir)
                    && matches!(
                        bound.pat_parent[parent.idx()],
                        PatParent::Var(_) | PatParent::Param(_)
                    );
                if is_uncached {
                    let resolutions = self.resolutions_below(self.stack.len());
                    self.quick_initializers.push(resolutions);
                }
                let is_parent_unassigned =
                    matches!(bound.pat_parent[parent.idx()], PatParent::Param(_))
                        && self.is_unassigned_parameter_request(file, pat);
                let parent_ty = self.type_for_binding_element_parent(file, pat, parent);
                // Properties missing from `unknown` are reported once, here. By the time `assignBindingElementTypes`
                // runs, the parameter has its pattern's type. tsgo reports them no matter which resolution is in
                // progress, and a cycle through the element drops nothing.
                // Before `assignParameterType`, `getTypeForBindingElementParent` returns `unknown` itself.
                let is_of_unknown = self.assigned_unknown.contains(&(file, parent))
                    || is_parent_unassigned && parent_ty == TypeId::UNKNOWN;
                let reported = self.reported.len();
                let ty = self.type_of_binding_element(file, pat, parent_ty, false);
                if is_of_unknown {
                    let owner = Some(Query::ParameterSymbol(file, parent));
                    for diagnostic in self.take_reported_from(reported) {
                        self.add_diagnostic_of(owner, diagnostic);
                    }
                }
                if is_uncached {
                    self.pop_quick_initializer();
                }
                // A destructured value isn't widened, but the elements extracted from it are, once
                // bound to a name.
                if !matches!(hir[pat].kind, PatKind::Ident(_)) {
                    return ty;
                }
                // `assignBindingElementTypes` assigns the type as it is.
                if self.is_request_of_assign_parameter_type() {
                    return ty;
                }
                self.widened_for_declaration(ty, Some((file, pat)))
            }
        }
    }

    /// True if `e` is a call, possibly awaited, of a function whose return type is being resolved.
    fn calls_function_in_progress(&mut self, file: FileId, mut e: ExprId) -> bool {
        let hir = self.hir(file);
        while e.is_some()
            && let ExprKind::Await(awaited) = hir[e].kind
        {
            e = awaited;
        }
        if e.is_none() {
            return false;
        }
        let ExprKind::Call(call) = hir[e].kind else {
            return false;
        };
        let callee = hir[call].callee;
        if matches!(hir[callee].kind, ExprKind::Super) {
            return false;
        }
        let ty = self.type_of_expr(file, callee);
        let signature = self.single_call_signature(ty);
        let declaration = signature.and_then(|signature| self.sig_decl(signature));
        declaration.is_some_and(|(of, func, _)| self.is_resolving(Query::Return(of, func)))
    }

    /// `getTypeForBindingElementParent`: the type the pattern `parent` destructures, for its
    /// element `pat`.
    pub(super) fn type_for_binding_element_parent(
        &mut self,
        file: FileId,
        pat: PatId,
        parent: PatId,
    ) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let is_rest = bound.pat_parent[pat.idx()].has_dot_dot_dot_token(hir);
        // `getTypeForBindingElement`
        let check_mode = if is_rest {
            CheckMode::REST_BINDING_ELEMENT
        } else {
            CheckMode::empty()
        };
        match bound.pat_parent[parent.idx()] {
            PatParent::Param(_) if self.assigned_unknown.contains(&(file, parent)) => {
                TypeId::UNKNOWN
            }
            // Without the `undefined` that `?` adds. An annotated `undefined` stays.
            PatParent::Param(p)
                if hir[p].ty.is_some() && hir[p].flags.contains(Flags::OPTIONAL) =>
            {
                self.type_from_node(file, hir[p].ty)
            }
            // `links.resolvedType == nil`. The parameters of function expressions and of object
            // literal methods are typed (`assignParameterType`, widened) before their patterns are
            // checked. Any other parameter is typed once something requests its symbol's type.
            PatParent::Param(p)
                if self.is_resolved_on_request(file, p)
                    && (is_rest
                        || !self.is_parameter_symbol_resolved(file, p)
                        || self.p.files.options.strict_null_checks
                            && hir[p].flags.contains(Flags::OPTIONAL)) =>
            {
                self.type_for_parameter_of_declaration(file, p, check_mode)
            }
            // `strictNullChecks && isOptionalDeclaration(node)`: not `links.resolvedType`, to which
            // `assignParameterType` has added `undefined` and which `assignBindingElementTypes` passes.
            PatParent::Param(p)
                if hir[p].flags.contains(Flags::OPTIONAL)
                    && self.p.files.options.strict_null_checks
                    && bound.param_fn[p.idx()].is_some()
                    && self.is_parameter_of_context_sensitive_signature(file, p)
                    && !self.is_request_of_assign_parameter_type() =>
            {
                let func = bound.param_fn[p.idx()];
                let index = (p.0 - hir[func].params.start) as usize;
                match self.get_contextually_typed_parameter_type(file, func, index) {
                    Some(ty) => ty,
                    None => self.type_for_parameter_of_declaration(file, p, check_mode),
                }
            }
            // `links.resolvedType == nil` while `assignParameterType` widens the parameter's type,
            // so this is `getTypeForVariableLikeDeclaration`, which doesn't widen. For `...rest`,
            // `links.resolvedType` isn't read.
            PatParent::Param(p)
                if hir[p].ty.is_none()
                    && hir[p].default.is_some()
                    && hir[bound.param_fn[p.idx()]].kind != FnKind::Setter
                    && (is_rest
                        || !self.is_resolved_on_request(file, p)
                            && (self.is_in_flight(Query::Pat(file, parent))
                                || self.is_in_flight(Query::ParameterSymbol(file, parent)))
                            && !self.is_circular_parameter(file, parent))
                    && {
                        let func = bound.param_fn[p.idx()];
                        let index = (p.0 - hir[func].params.start) as usize;
                        self.contextual_param_type(file, func, index).is_none()
                    } =>
            {
                self.type_from_param_default(file, p, check_mode)
            }
            // `CheckModeRestBindingElement`: for `...rest` the initializer is checked again,
            // without the pattern causing a type parameter to be abandoned.
            PatParent::Var(d) if is_rest && hir[d].ty.is_none() && hir[d].init.is_some() => {
                let ty = self.check_declaration_initializer_for_rest(file, hir[d].init);
                self.widen_type_inferred_from_initializer(file, parent, ty)
            }
            // A declaration whose name is a pattern has no symbol, and `getQuickTypeOfExpression` doesn't store the type
            // of a call. So the second name of the pattern is in the same cycle as the first.
            PatParent::Var(d)
                if hir[d].ty.is_none()
                    && self.provisional.contains_key(&Query::Pat(file, parent))
                    && self.calls_function_in_progress(file, hir[d].init)
                    && self.enter(Query::Pat(file, parent)) =>
            {
                let ty = self.type_of_pat_uncached(file, parent);
                let _ = self.leave(Query::Pat(file, parent));
                ty
            }
            // Nothing stores the type of the pattern, or what `getQuickTypeOfExpression` gets from a signature. So if the return
            // type of the function is being resolved, each element is circular.
            PatParent::Var(d)
                if hir[d].ty.is_none()
                    && hir[d].init.is_some()
                    && matches!(
                        hir[hir[d].init].kind,
                        ExprKind::Call(_) | ExprKind::Await(_)
                    ) =>
            {
                let ty = self.type_of_pat(file, parent);
                let quick = match self.has_any_flag(ty) && !self.stack.is_empty() {
                    true => self.quick_type_of_expr(file, hir[d].init),
                    false => None,
                };
                quick.unwrap_or(ty)
            }
            // A binding element whose name is a pattern has no symbol, so
            // `getTypeForBindingElement` runs again instead of reading what `pat_types` has from
            // the parameter's resolved type.
            PatParent::Prop(..) | PatParent::Elem(..)
                if self
                    .parameter_symbol_taken_as_unresolved
                    .is_some_and(|(of, p)| {
                        of == file && root_declaration(bound, parent) == PatParent::Param(p)
                    })
                    && self.enter(Query::Pat(file, parent)) =>
            {
                let ty = self.type_of_pat_uncached(file, parent);
                let _ = self.leave(Query::Pat(file, parent));
                ty
            }
            _ => self.type_of_pat(file, parent),
        }
    }

    /// `getTypeForVariableLikeDeclaration(declaration, false /*includeOptionality*/,
    /// checkMode)`, which doesn't widen, for the parameter `p`. `p` `is_resolved_on_request`, so
    /// its function has no contextual type.
    fn type_for_parameter_of_declaration(
        &mut self,
        file: FileId,
        p: ParamId,
        check_mode: CheckMode,
    ) -> TypeId {
        let hir = self.hir(file);
        let func = self.bound(file).param_fn[p.idx()];
        if hir[func].kind == FnKind::Setter
            && let Some((of, getter)) =
                self.sibling_accessor_at_this_moment(file, func, FnKind::Getter)
        {
            return self.return_type_of_fn(of, getter);
        }
        let index = (p.0 - hir[func].params.start) as usize;
        if let Some(ty) = self.param_type_of_full_signature(file, func, index) {
            return ty;
        }
        if hir[p].default.is_some() {
            return self.type_from_param_default(file, p, check_mode);
        }
        self.type_from_binding_pattern_of_param(file, p)
            .unwrap_or(TypeId::ANY)
    }

    /// `getTypeFromBindingPattern(declaration.Name(), false /*includePatternInType*/, true
    /// /*reportErrors*/)` for the parameter `p`. `None` for a plain name.
    fn type_from_binding_pattern_of_param(&mut self, file: FileId, p: ParamId) -> Option<TypeId> {
        let pat = self.hir(file)[p].pat;
        self.implied_by_pattern(file, pat, IncludePatternInType::No, ReportErrors::Yes)
    }

    /// The head of `getBindingElementTypeFromParentType`: the type `pattern` destructures, given
    /// that its declaration has type `ty`. Under strictNullChecks, a parameter of an ambient
    /// declaration is assumed to be present, and a declaration whose initializer can't be
    /// `undefined` isn't `undefined`.
    pub(super) fn type_destructured_by_pattern(
        &mut self,
        file: FileId,
        pattern: PatId,
        ty: TypeId,
    ) -> TypeId {
        if !self.p.files.options.strict_null_checks {
            return ty;
        }
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `IsPartOfParameterDeclaration`. Nothing between a pattern and its parameter can be declared ambient.
        if let PatParent::Param(parameter) = root_declaration(bound, pattern)
            && hir.is_ambient(hir.node(parameter))
        {
            return self.non_nullable(ty);
        }
        let initializer = bound.pat_parent[pattern.idx()].initializer(hir);
        if initializer.is_none() {
            return ty;
        }
        // `getTypeOfInitializer` is called regardless of `ty`, so an initializer that reads a name
        // of the pattern is a cycle.
        // `checkDeclarationInitializer` has assigned `links.resolvedType` of the initializer unless
        // the declaration has a type annotation.
        let is_annotated = bound.pat_parent[pattern.idx()].has_type_annotation(hir);
        let actual = if is_annotated || self.is_rechecking() {
            self.get_type_of_initializer(file, initializer)
        } else {
            self.type_of_declaration_initializer(file, initializer)
        };
        let without_undefined = self.type_with_ne_undefined(ty);
        if without_undefined == ty {
            return ty;
        }
        if self.can_equal_undefined(actual) {
            return ty;
        }
        without_undefined
    }

    /// `getBindingElementTypeFromParentType`: the type bound to `pat`, an element of a pattern,
    /// when the pattern destructures a value of type `parent_ty`.
    pub(super) fn type_of_binding_element(
        &mut self,
        file: FileId,
        pat: PatId,
        parent_ty: TypeId,
        no_tuple_bounds_check: bool,
    ) -> TypeId {
        // Destructuring `any` yields `any`, and nothing else is checked, not even a default.
        if self.is_any(parent_ty) {
            let listed = self.type_predicate_listed_for_element_of_any(file, pat);
            return listed.unwrap_or(parent_ty);
        }
        let hir = self.hir(file);
        let parent_ty = match self.bound(file).pat_parent[pat.idx()] {
            PatParent::Prop(parent, _) | PatParent::Elem(parent, _) => {
                self.type_destructured_by_pattern(file, parent, parent_ty)
            }
            _ => parent_ty,
        };
        match self.bound(file).pat_parent[pat.idx()] {
            PatParent::None | PatParent::Var(_) | PatParent::Param(_) => TypeId::UNRESOLVED,
            PatParent::Prop(parent, id) => {
                let prop = &hir[id];
                if prop.is_rest {
                    let PatKind::Object(props) = hir[parent].kind else {
                        return TypeId::UNRESOLVED;
                    };
                    let parent_ty = self.reduced(parent_ty);
                    if self.is_rest_of_invalid_type(parent_ty) {
                        self.error_at(self.span_of_token(file, hir[pat].pos), 2700, &[]);
                        return TypeId::ERROR;
                    }
                    // A non-numeric name omits exactly the property with that name. Any other name
                    // omits by its type.
                    let (mut omitted, mut keys) = (Vec::new(), Vec::new());
                    for p in props.iter() {
                        let PatProp {
                            key,
                            name_kind,
                            key_pos,
                            ..
                        } = hir[p];
                        if hir[p].is_rest {
                            continue;
                        }
                        match key {
                            PropKey::Name(name) if !self.is_numeric_name(name) => {
                                omitted.push(name)
                            }
                            _ => keys.extend(
                                self.literal_type_from_property_name(file, key, name_kind, key_pos),
                            ),
                        }
                    }
                    let keys = self.union(&keys);
                    // `declaration.Symbol()`
                    let symbol = matches!(hir[pat].kind, PatKind::Ident(_)).then_some((file, pat));
                    let ty = self.rest_of_object(parent_ty, &omitted, keys, symbol, None);
                    return self.with_default(file, pat, ty, prop.default);
                }
                let mut access_flags = AccessFlags::EXPRESSION_POSITION;
                let allow_missing = no_tuple_bounds_check || prop.default.is_some();
                access_flags.set(AccessFlags::ALLOW_MISSING, allow_missing);
                let PatProp {
                    key,
                    name_kind,
                    key_pos,
                    ..
                } = *prop;
                let Some(index_type) =
                    self.literal_type_from_property_name(file, key, name_kind, key_pos)
                else {
                    return TypeId::UNRESOLVED;
                };
                let name = AccessNode::PropertyName(file, id);
                let types = (parent_ty, index_type);
                let ty = self
                    .indexed_access_of_property_in_pattern(types, access_flags, name, (file, key))
                    .unwrap_or(TypeId::ERROR);
                let ty = self.narrow_destructured(file, pat, ty);
                self.with_default(file, pat, ty, prop.default)
            }
            PatParent::Elem(parent, elem) => {
                let PatKind::Array(elems) = hir[parent].kind else {
                    return TypeId::UNRESOLVED;
                };
                let index = (elem.0 - elems.start) as usize;
                let e = &hir[elem];
                let allow_missing = no_tuple_bounds_check || e.default.is_some();
                let nodes = Some((parent, AccessNode::BindingName(file, pat), allow_missing));
                let ty = self.element_of_destructured(parent_ty, index, e.is_rest, nodes);
                // `getFlowTypeOfDestructuring` is called only in the `isArrayLikeType(parentType)`
                // branch, so not for a rest element or the iterated type.
                let ty = if e.is_rest {
                    ty
                } else {
                    let reduced = self.reduced(parent_ty);
                    if self.is_array_like(reduced) {
                        self.narrow_destructured(file, pat, ty)
                    } else {
                        ty
                    }
                };
                self.with_default(file, pat, ty, e.default)
            }
        }
    }

    /// `isArrayLikeType`. Comparing a tuple can find a cycle.
    pub(super) fn is_array_like(&mut self, ty: TypeId) -> bool {
        if self.is_array(ty) || self.is_tuple_that_compares_without_cycles(ty) {
            return true;
        }
        if ty.is_undefined() || ty.is_null() {
            return false;
        }
        let any_list = self.readonly_array_of(TypeId::ANY);
        self.is_assignable(ty, any_list)
    }

    /// FOR SPEED: true if `ty` is a tuple, and comparing it with `readonly any[]` resolves nothing.
    /// `getNormalizedType` is called with the union of the element types. If they're all the same,
    /// that resolves the type arguments or the base types of a reference. It resolves the
    /// properties of an intersection even if it's only one of the union's types.
    fn is_tuple_that_compares_without_cycles(&self, ty: TypeId) -> bool {
        let TypeData::Tuple { elems, .. } = self.data(ty) else {
            return false;
        };
        let Some(elems) = elems.actual() else {
            return false;
        };
        if self.is_generic_tuple_type(ty) || elems.iter().any(|&elem| self.may_be_reduced(elem)) {
            return false;
        }
        // `getUnionType` doesn't add these to the union, or not in every program.
        let is_dropped =
            |elem: TypeId| elem == TypeId::NEVER || elem.is_undefined() || elem.is_null();
        let mut types = elems.iter().copied().filter(|&elem| !is_dropped(elem));
        let Some(first) = types.next() else {
            return true;
        };
        types.any(|elem| elem != first)
            || matches!(
                self.data(first),
                TypeData::Intrinsic(_)
                    | TypeData::StringLit { .. }
                    | TypeData::NumberLit { .. }
                    | TypeData::BigIntLit { .. }
                    | TypeData::BoolLit { .. }
                    | TypeData::EnumLit { .. }
                    | TypeData::Enum { .. }
                    | TypeData::UniqueSymbol { .. }
                    | TypeData::TypeParam(..)
                    | TypeData::Union(_)
                    | TypeData::Anon { .. }
                    | TypeData::Fns { .. }
                    | TypeData::Synth(_)
            )
    }

    /// `getBindingElementTypeFromParentType`, for an array pattern: element `index` of the
    /// destructured type, or the elements from `index` on if `rest`.
    /// `nodes` has the pattern, the element's name and `AccessFlagsAllowMissing`, for error
    /// reporting.
    pub(super) fn element_of_destructured(
        &mut self,
        ty: TypeId,
        index: usize,
        rest: bool,
        nodes: Option<(PatId, AccessNode, bool)>,
    ) -> TypeId {
        if self.is_any(ty) {
            return ty;
        }
        // "This call also checks that the parentType is in fact an iterable or array". FOR SPEED:
        // an array or a tuple is, as the default library declares them, so the call is skipped.
        if let Some((pattern, AccessNode::BindingName(file, _), _)) = nodes {
            if self.is_array_or_tuple(ty) && self.is_iterable_by_default_library(ty) {
                self.note_iteration_asked(ty);
            } else {
                let pattern = (
                    file,
                    self.hir(file)[pattern].pos,
                    self.end_of_pat(file, pattern),
                );
                let usage = IterationUse::Destructuring;
                self.iterated_type_or_element_type(usage, ty, TypeId::UNDEFINED, Some(pattern));
            }
        }
        // `getReducedType`: an intersection that reduces to `never` is `never`, and drops out of a
        // union.
        let ty = self.reduced(ty);
        // `getReducedApparentType`: a type parameter is replaced by its constraint.
        let apparent = if self.is_deferred(ty) {
            let apparent = self.apparent_type(ty);
            self.reduced(apparent)
        } else {
            ty
        };
        // `never` isn't iterable, which is an error and yields `any`. Yet it counts as array-like,
        // and `never[0]` is `never`.
        if apparent.is_never() {
            return if rest {
                self.array_of(TypeId::ANY)
            } else {
                TypeId::NEVER
            };
        }
        if rest {
            // A tuple, or a type constrained to one, is sliced (`sliceTupleType`). Anything else
            // gives an array of the iterated type of the whole.
            let constraint = self.map_type(ty, |c, m| {
                if c.is_deferred(m) {
                    c.base_constraint_of(m).unwrap_or(m)
                } else {
                    m
                }
            });
            if self.every_type(constraint, |c, m| c.is_tuple(m)) {
                return self.map_type(constraint, |c, m| match c.data(m) {
                    TypeData::Tuple { flags, .. } => {
                        let elems = c.type_arguments(m);
                        c.slice_tuple(elems, flags, index, 0)
                    }
                    _ => m,
                });
            }
            let element = self.iterated_type_of_destructuring(ty);
            return self.array_of(element);
        }
        // Elements are looked up by index only in an array-like type:
        // `interface RegExpExecArray extends Array<string> { 0: string }`.
        if self.is_array_like(ty) {
            let key = self.number_literal(index as f64, false);
            let (_, name, allow_missing) = nodes.unwrap_or((PatId::NONE, AccessNode::Other, false));
            let mut access_flags = AccessFlags::EXPRESSION_POSITION;
            access_flags.set(AccessFlags::ALLOW_MISSING, allow_missing);
            return self
                .indexed_access_of_binding_element(ty, key, access_flags, name)
                .unwrap_or(TypeId::ERROR);
        }
        // For anything else it's the iterated type of the whole, if the iteration gets that far
        // (`includeUndefinedInIndexSignature`).
        let element = self.iterated_type_of_destructuring(ty);
        if self.no_unchecked_indexed_access_at(nodes.map_or(AccessNode::Other, |it| it.1)) {
            self.optional(element)
        } else {
            element
        }
    }

    /// `getBindingElementTypeFromParentType`: true if `...rest` can't be applied to `parent_ty`
    /// (2700), because it's `unknown` or not `isValidSpreadType`.
    pub(super) fn is_rest_of_invalid_type(&mut self, parent_ty: TypeId) -> bool {
        let reduced = self.reduced(parent_ty);
        reduced == TypeId::UNKNOWN || !self.is_valid_spread_type(reduced)
    }

    /// `getLiteralTypeFromPropertyName` of the name `key` at `pos` of a class member or of a
    /// property of an object literal or a binding pattern. `None` if the name is missing.
    pub(super) fn literal_type_from_property_name(
        &mut self,
        file: FileId,
        key: PropKey,
        name_kind: NameKind,
        pos: u32,
    ) -> Option<TypeId> {
        match key {
            PropKey::Private(_) => Some(TypeId::NEVER),
            // `0`, `[0]`: the text is `String(n)`.
            PropKey::Name(name)
                if matches!(
                    name_kind,
                    NameKind::NumericLiteral | NameKind::ComputedNumber
                ) =>
            {
                let text = std::str::from_utf8(self.atoms().bytes(name)).ok()?;
                Some(self.number_literal(text.parse::<f64>().ok()?, false))
            }
            PropKey::Name(name) => Some(self.string_literal(name, false)),
            PropKey::Computed(e) => {
                let key = self.check_computed_property_name(file, e);
                Some(self.regular(key))
            }
            // A name that declares nothing (`getDeclarationName`) isn't stored.
            PropKey::None if is_private_name_at(self.hir(file), pos) => Some(TypeId::NEVER),
            PropKey::None => {
                let text = self.get_property_name_for_property_name_node(file, key, pos)?;
                Some(self.string_literal(text, false))
            }
        }
    }

    /// `getGlobalTypeAliasSymbol`: the global type alias `name` that has `arity` type parameters.
    /// Any other declaration of that name counts as missing.
    pub(super) fn get_global_type_alias_symbol(
        &mut self,
        name: Atom,
        arity: usize,
        report_errors: bool,
    ) -> Option<Sym> {
        let diagnostic = report_errors.then_some(2318);
        let symbol = self.get_global_symbol(name, SymFlags::TYPE_ALIAS, diagnostic)?;
        if self.files().type_argument_arity(symbol).1 == arity {
            return Some(symbol);
        }
        let declarations = self.files().decls_of(symbol);
        if report_errors
            && let Some(&(file, declaration)) =
                (declarations.iter()).find(|found| matches!(found.1, Decl::Alias(_)))
            && let Some(error_node) = self.error_span_of_declaration(file, declaration)
        {
            let args = [Arg::Atom(name), Arg::Number(arity)];
            let diagnostic = self.new_diagnostic(error_node, 2317, &args);
            let owner = self.stack.last().copied();
            self.add_diagnostic_of(owner, diagnostic);
        }
        None
    }

    /// `getRestType`, the type of `...rest`: `ty` without the properties `omitted` and without
    /// those whose name is in `omitted_keys`. `omitted_keys` is the union of the types of the names
    /// that are omitted by type, which are the computed ones that don't name a single property, and
    /// the numeric ones. It's `never` if there are none. `symbol` is the name of the binding
    /// element that declares the symbol the type gets. `assigned_symbol` is the symbol it gets in a
    /// destructuring assignment.
    pub fn rest_of_object(
        &mut self,
        ty: TypeId,
        omitted: &[Atom],
        omitted_keys: TypeId,
        symbol: Option<(FileId, PatId)>,
        assigned_symbol: Option<Sym>,
    ) -> TypeId {
        let ty = self.filter(ty, |_, m| !m.is_null() && !m.is_undefined());
        if ty.is_never() {
            return TypeId::EMPTY_OBJECT;
        }
        if self.is_union(ty) {
            return self.map_type(ty, |c, m| {
                c.rest_of_object(m, omitted, omitted_keys, symbol, assigned_symbol)
            });
        }
        // `getPropertiesOfType`: a type parameter has the properties of its constraint.
        let apparent = self.reduced_apparent_type(ty);
        let members = self.members(apparent);
        // Which properties go into the rest, and the names of the others.
        let (mut rest_indexes, mut excluded_keys): (Vec<usize>, Vec<TypeId>) =
            (Vec::new(), Vec::new());
        let omitted_names: crate::util::FxHashSet<Atom> = omitted.iter().copied().collect();
        if let Some(members) = &members {
            for (i, prop) in members.shape().props.iter().enumerate() {
                // `getLiteralTypeFromProperty`: a property that isn't public, or is named `#name`,
                // has no key type to be omitted by.
                if prop
                    .flags
                    .intersects(PropFlags::PRIVATE | PropFlags::PROTECTED)
                {
                    continue;
                }
                let Some(key) = self.key_type_of_prop(apparent, prop) else {
                    continue;
                };
                let is_omitted = omitted_names.contains(&prop.name)
                    || !omitted_keys.is_never() && self.is_assignable(key, omitted_keys);
                if !is_omitted && self.is_spreadable_property(prop) {
                    rest_indexes.push(i);
                } else {
                    excluded_keys.push(key);
                }
            }
        }
        // `isGenericObjectType`, `isGenericIndexType`
        let is_generic =
            self.is_generic_object_type(ty) || self.is_generic_index_type(omitted_keys);
        if is_generic {
            // `Omit<T, "a" | K>`, and the properties that can't go into the rest are omitted by
            // name as well.
            let mut keys: Vec<TypeId> = Vec::with_capacity(omitted.len() + 1 + excluded_keys.len());
            for &name in omitted {
                keys.extend(self.key_type_of_name(name));
            }
            keys.push(omitted_keys);
            keys.extend(excluded_keys);
            let keys = self.union(&keys);
            if keys.is_never() {
                return ty;
            }
            let Some(omit) = self.get_global_type_alias_symbol(known::Omit, 2, true) else {
                return TypeId::ERROR;
            };
            return self.type_reference(omit, &[ty, keys]);
        }
        let Some(members) = members else {
            return TypeId::EMPTY_OBJECT;
        };
        let mut shape = Shape::new_in(self.arena);
        let options = SpreadSymbolOptions {
            owner: apparent,
            owner_is_generic: self.has_type_variables(apparent),
            readonly: false,
            resolves: false,
        };
        for i in rest_indexes {
            let prop = &members.shape().props[i];
            let member = self.get_spread_symbol(prop, members.mapper, options);
            shape.props.push(member);
        }
        for info in self.structured(members).index_infos() {
            let value = self.instantiate(info.value, members.mapper);
            shape.index.push(IndexInfo { value, ..*info });
        }
        if let Some((file, name)) = symbol {
            shape.symbol_declared_at = Some((file, self.hir(file)[name].pos, ExprId::NONE));
            let scope = self.enclosing_scope_of_pat(file, name);
            shape.mapper = self.identity_mapper_with_adopted(file, scope);
        }
        shape.symbol = assigned_symbol;
        shape.is_object_rest_type = true;
        shape.created_from = Some((ty, TypeId::NEVER));
        self.synth(shape)
    }

    /// `getExtractStringType`
    pub(super) fn get_extract_string_type(&mut self, ty: TypeId) -> TypeId {
        match self.get_global_type_alias_symbol(known::Extract, 2, true) {
            Some(extract) => self.type_reference(extract, &[ty, TypeId::STRING]),
            None => TypeId::STRING,
        }
    }

    /// Runs `check` for an expression that a type resolution checks with `checkExpression` or
    /// `getTypeOfExpression` instead of `checkExpressionCached`. The loops whose types are being
    /// computed stay visible, and the resolutions right below store results derived from their
    /// incomplete types.
    pub(super) fn with_flow_loops_visible<T>(&mut self, check: impl FnOnce(&mut Self) -> T) -> T {
        let resolutions = self.resolutions_below(self.stack.len());
        self.quick_initializers.push(resolutions);
        let checked = check(self);
        self.pop_quick_initializer();
        checked
    }

    /// `getTypeForVariableLikeDeclaration`, followed by `widenTypeForVariableLikeDeclaration` if
    /// the variable has a name. A destructured value isn't widened
    /// (`getTypeForBindingElementParent`).
    fn type_of_var_decl(&mut self, file: FileId, d: VarDeclId) -> TypeId {
        let hir = self.hir(file);
        let decl = &hir[d];
        let is_name = matches!(hir[decl.pat].kind, PatKind::Ident(_));
        let is_constant = matches!(
            decl.kind,
            VarKind::Const | VarKind::Using | VarKind::AwaitUsing
        );
        // The statement is the `try` for a catch variable, and the head of the loop for a loop variable.
        let stmt = self.bound(file).var_stmt[d.idx()];
        let stmt_parent = if stmt.is_some() {
            self.bound(file).parent_of_stmt(stmt)
        } else {
            Parent::None
        };
        // The iterated expression decides, regardless of any annotation after the name.
        if let Parent::Stmt(parent) = stmt_parent {
            match hir[parent].kind {
                StmtKind::ForIn { left, expr, .. } if left == stmt => {
                    // The keys of a generic type are its own keys, restricted to strings.
                    // `checkForInStatement` checks the expression too, before or after this.
                    let object = self.with_flow_loops_visible(|c| match c.flow_type_cache.depth {
                        usize::MAX => {
                            c.outside_flow_loops(|c| c.check_expression_again(file, expr))
                        }
                        _ => c.check_expression_again(file, expr),
                    });
                    let object = self.non_nullable_type_if_needed(object);
                    let keys = self.keyof(object);
                    if matches!(
                        self.data(keys),
                        TypeData::Keyof(_) | TypeData::TypeParam(..)
                    ) {
                        return self.get_extract_string_type(keys);
                    }
                    return TypeId::STRING;
                }
                // `checkRightHandSideOfForOf`
                StmtKind::ForOf {
                    left,
                    expr,
                    is_await,
                    ..
                } if left == stmt => {
                    let element = self.with_flow_loops_visible(|c| {
                        c.check_right_hand_side_of_for_of(file, expr, is_await)
                    });
                    return if is_name {
                        self.widen_type_for_variable_like_declaration(
                            element,
                            Some((file, decl.pat)),
                            decl.ty.is_some(),
                        )
                    } else {
                        element
                    };
                }
                _ => {}
            }
        }
        // A catch variable can only be annotated `any` or `unknown`.
        if stmt.is_some() && matches!(hir[stmt].kind, StmtKind::Try { .. }) {
            if decl.ty.is_none() {
                return if self.module_options(file).use_unknown_in_catch_variables {
                    TypeId::UNKNOWN
                } else {
                    TypeId::ANY
                };
            }
            let declared = self.type_from_node(file, decl.ty);
            return if self.is_any(declared) || declared == TypeId::UNKNOWN {
                declared
            } else {
                TypeId::ERROR
            };
        }
        // `isValidESSymbolDeclaration`: a `const` with a name, in its own statement. For anything
        // else a `unique symbol` is a `symbol`.
        let unique_symbol_name = match hir[decl.pat].kind {
            PatKind::Ident(name)
                if decl.kind == VarKind::Const
                    && stmt.is_some()
                    && matches!(hir[stmt].kind, StmtKind::Var(_))
                    && !matches!(stmt_parent, Parent::Stmt(parent) if matches!(hir[parent].kind, StmtKind::For { init, .. } if init == stmt)) =>
            {
                Some(name)
            }
            _ => None,
        };
        if decl.ty.is_some() {
            if matches!(hir[decl.ty].kind, TypeNodeKind::UniqueSymbol)
                && let Some(name) = unique_symbol_name
            {
                return self.unique_symbol_of_variable(file, decl.pat, name);
            }
            return self.type_from_node(file, decl.ty);
        }
        // When an implicit `any` is an error, control flow analysis determines the type of the
        // variable at each position. This depends on the syntax of the initializer, not on its
        // type.
        if self.follows_variables_that_start_empty(file)
            && is_name
            && !decl.flags.intersects(Flags::EXPORT | Flags::AMBIENT)
            && hir.kind != FileKind::Declaration
        {
            match decl.init.is_some().then(|| hir[decl.init].kind) {
                None if !is_constant && self.follows_untyped_variables(file) => {
                    return TypeId::AUTO;
                }
                // `isNullOrUndefined`
                Some(ExprKind::Null) if !is_constant => return TypeId::AUTO,
                Some(ExprKind::Ident(known::undefined))
                    if !is_constant && self.bound(file).symbol_of_expr(decl.init).is_none() =>
                {
                    return TypeId::AUTO;
                }
                // `isEmptyArrayLiteral`, which doesn't skip parentheses.
                Some(ExprKind::Array(items))
                    if items.is_empty() && !is_parenthesized(hir, decl.init) =>
                {
                    return self.auto_array_type;
                }
                _ => {}
            }
        }
        if decl.init.is_none() {
            // `getTypeFromBindingPattern`: the type implied by the pattern itself.
            if !is_name {
                return self
                    .implied_by_pattern(file, decl.pat, IncludePatternInType::No, ReportErrors::Yes)
                    .unwrap_or(TypeId::ANY);
            }
            // `widenTypeForVariableLikeDeclaration` with no type.
            // `getTypeOfVariableOrParameterOrPropertyWorker` uses `symbol.ValueDeclaration`.
            if self.bound(file).pat_symbol[decl.pat.idx()].is_some()
                && self.value_declaration_of_variable_name(file, decl.pat) == (file, decl.pat)
            {
                self.report_implicit_any_of_name(file, decl.pat, TypeId::ANY);
            }
            return TypeId::ANY;
        }
        // `const s = Symbol()`
        if let Some(name) = unique_symbol_name
            && self.is_symbol_or_symbol_for_call(file, decl.init)
        {
            return self.unique_symbol_of_variable(file, decl.pat, name);
        }
        let ty = self.type_of_declaration_initializer(file, decl.init);
        let ty = self.widen_type_inferred_from_initializer(file, decl.pat, ty);
        if is_name {
            self.widened_for_declaration(ty, Some((file, decl.pat)))
        } else {
            ty
        }
    }

    /// True if `links.resolvedType` of parameter `p`'s symbol stays nil until something requests
    /// the symbol's type. That's the case if its name is a pattern, for which
    /// `checkVariableLikeDeclaration` calls
    /// `getWidenedTypeForVariableLikeDeclaration(node, false /*reportErrors*/)` and stores nothing,
    /// and `assignParameterType` isn't involved in its function. With an annotation nothing depends
    /// on this.
    #[inline]
    pub(super) fn is_resolved_on_request(&self, file: FileId, p: ParamId) -> bool {
        let hir = self.hir(file);
        if !matches!(hir[hir[p].pat].kind, PatKind::Object(_) | PatKind::Array(_))
            || hir[p].ty.is_some()
        {
            return false;
        }
        let func = self.bound(file).param_fn[p.idx()];
        func.is_some() && !self.is_function_expression_or_object_literal_method(file, func)
    }

    /// `IsFunctionExpressionOrArrowFunction(func) || IsObjectLiteralMethod(func)`: the functions
    /// that `checkFunctionExpressionOrObjectLiteralMethod` checks and whose parameters
    /// `assignParameterType` types. An object literal's accessor is checked by
    /// `checkAccessorDeclaration` instead.
    #[inline]
    pub(super) fn is_function_expression_or_object_literal_method(
        &self,
        file: FileId,
        func: FnId,
    ) -> bool {
        matches!(self.bound(file).fns[func.idx()].owner, FnOwner::Expr(_))
            && !matches!(self.hir(file)[func].kind, FnKind::Getter | FnKind::Setter)
    }

    /// True if `reportCircularityError` has assigned the type of the parameter whose name is `pat`.
    pub(super) fn is_circular_parameter(&self, file: FileId, pat: PatId) -> bool {
        let known = (self.p.pat_types).get(&self.task, &(file, pat));
        known.is_some_and(|(_, is_circular)| is_circular)
    }

    /// `links.resolvedType != nil` for the symbol of `p`, which `is_resolved_on_request`.
    pub(super) fn is_parameter_symbol_resolved(&self, file: FileId, p: ParamId) -> bool {
        if self.parameter_symbol_taken_as_unresolved == Some((file, p)) {
            return false;
        }
        let resolved = (self.p.resolved_parameter_symbols).get(&self.task, &(file, p));
        // `reportCircularityError` has assigned it as well.
        let known = (self.p.pat_types).get(&self.task, &(file, self.hir(file)[p].pat));
        resolved.is_some() || known.is_some_and(|(_, is_circular)| is_circular)
    }

    /// `get_type_of_parameter` for a parameter whose name isn't an identifier.
    #[inline(never)]
    pub(super) fn resolve_parameter_symbol_on_request(&mut self, file: FileId, p: ParamId) {
        if self.is_resolved_on_request(file, p) {
            self.type_of_param_on_request(file, p);
        }
    }

    /// `getTypeOfSymbol(p.Symbol())` when `is_resolved_on_request`. `pat_types` has what
    /// `getWidenedTypeForVariableLikeDeclaration` returns, with either `reportErrors`.
    #[inline(never)]
    fn type_of_param_on_request(&mut self, file: FileId, p: ParamId) -> TypeId {
        let pat = self.hir(file)[p].pat;
        let known = self.p.pat_types.get(&self.task, &(file, pat));
        if let Some((ty, true)) = known {
            return ty;
        }
        // tsgo doesn't request it here (`sig_params_of_declaration`). A request that it does make in the meantime has
        // to find this one.
        if self.is_requested_eagerly(self.stack.len()) {
            return self.resolve_type_of_pat(file, pat, Query::ParameterSymbol(file, pat));
        }
        // It requests it after every file is checked (a baseline writer).
        if self.is_type_checked {
            return self.type_of_pat(file, pat);
        }
        let resolved = (self.p.resolved_parameter_symbols).get(&self.task, &(file, p));
        if resolved.is_some() {
            return self.type_of_pat(file, pat);
        }
        // `reportErrorsFromWidening`. Under strictNullChecks there's no widening type.
        let options = &self.p.files.options;
        let reports = self.module_options(file).no_implicit_any && !options.strict_null_checks;
        // A single checker would already have collected `file`'s diagnostics and resolved the names
        // in the pattern.
        if reports && !self.is_reported_in_time(None, file) {
            return self.type_of_pat(file, pat);
        }
        let query = Query::ParameterSymbol(file, pat);
        let ty = match known {
            Some((ty, _)) => ty,
            None => {
                let ty = self.resolve_type_of_pat(file, pat, query);
                let entry = self.p.pat_types.get(&self.task, &(file, pat));
                if !matches!(entry, Some((_, false))) {
                    return ty;
                }
                ty
            }
        };
        let stored = if reports {
            if !self.enter(query) {
                return ty;
            }
            let unwidened = self.type_for_parameter_of_declaration(file, p, CheckMode::empty());
            self.widened_for_declaration(unwidened, Some((file, pat)));
            let Ok(stored) = self.leave(query) else {
                return ty;
            };
            stored
        } else {
            Stored::new()
        };
        // Behind a barrier (`eager`), tsgo doesn't request it.
        if self.eager.len() <= self.loop_values.len() {
            (self.p.resolved_parameter_symbols).insert(&self.task, (file, p), (), stored);
        }
        ty
    }

    /// `getTypeOfSymbol(p.Symbol())`
    #[inline]
    pub fn type_of_param(&mut self, file: FileId, p: ParamId) -> TypeId {
        if self.is_resolved_on_request(file, p) {
            return self.type_of_param_on_request(file, p);
        }
        let pat = self.hir(file)[p].pat;
        if let Some((known, _)) = self.p.pat_types.get(&self.task, &(file, pat)) {
            return known;
        }
        let query = match self.hir(file)[pat].kind {
            PatKind::Object(_) | PatKind::Array(_) => Query::ParameterSymbol(file, pat),
            PatKind::Ident(_) | PatKind::Missing => Query::Pat(file, pat),
        };
        self.resolve_type_of_pat(file, pat, query)
    }

    /// `sig_params_up_to` for the parameters in `range` of `params`, for `compareSignaturesRelated` after `sig_params(sig)`
    /// couldn't be stored. `assignParameterType` has given the parameters of a function expression that have no
    /// annotation their types, so `tryGetTypeAtPosition` doesn't push a resolution for those. It
    /// does for one whose type `assignParameterType` is still computing.
    pub(super) fn request_compared_parameters(
        &mut self,
        sig: SigId,
        params: &mut List<'p, SigParam>,
        range: std::ops::Range<usize>,
    ) {
        let List::Own(params) = params else {
            return;
        };
        let params = std::sync::Arc::make_mut(params);
        if let Some(declared) = self.default_construct_base_sig(sig)
            && let SigData::Decl { file, func, .. } | SigData::Construct { file, func, .. } =
                *self.types().sig(declared)
        {
            let hir = self.hir(file);
            let is_expression = matches!(self.bound(file).fns[func.idx()].owner, FnOwner::Expr(_));
            for p in hir[func].params.iter().take(range.end).skip(range.start) {
                let name = hir[p].pat;
                let is_being_assigned = self.assigned_parameters.iter().any(|&at| {
                    matches!(self.stack.get(at),
                        Some(&(Query::Pat(of, it) | Query::ParameterSymbol(of, it)))
                            if (of, it) == (file, name))
                });
                if hir[p].ty.is_some() || !is_expression || is_being_assigned {
                    self.type_of_param(file, p);
                }
            }
        }
        let params = params.iter_mut().enumerate();
        for (i, param) in params.take(range.end).skip(range.start) {
            let ty = self.type_of_parameter_asked_for(sig, i);
            if ty != TypeId::UNRESOLVED {
                param.ty = ty;
            }
        }
    }

    /// `getNonCircularReturnTypeOfSignature`. FOR SPEED: with `signature.resolvedReturnType != nil`
    /// the return type isn't being resolved, and `getReturnTypeOfSignature` doesn't push a
    /// resolution for `on_reentry` to find. It doesn't push one when the return type needs no query
    /// either.
    #[inline]
    pub(super) fn non_circular_return_type_of_signature(&mut self, sig: SigId) -> TypeId {
        // A cached return type is already resolved, so its resolution is never re-entered.
        if let Some(cached_type) = self.cached_return_type(sig) {
            return cached_type;
        }
        match *self.types().sig(sig) {
            SigData::Decl { file, func, mapper } if !self.is_instantiating(mapper) => {
                let key = (file, func);
                if let Some((declared, _)) = self.p.fn_return_types.get(&self.task, &key) {
                    return self.instantiate_result_of_sig(declared, file, func, mapper);
                }
            }
            SigData::Decl { .. } => {
                if let Some(resolved) = self.p.resolved_return_types.get(&self.task, &sig) {
                    return resolved;
                }
            }
            // `signature.composite != nil`
            SigData::Synth(&SynthSig {
                ret: TypeId::UNRESOLVED,
                ref of,
                ..
            }) if of.len() > 1 => {}
            SigData::Synth(&SynthSig { ret, .. }) => {
                return if self.is_resolving_return_type(sig) {
                    self.any_for_return_type_in_resolution()
                } else {
                    ret
                };
            }
            SigData::WithReturn {
                sig: of,
                ret: TypeId::UNRESOLVED,
            } if self.is_optional_call_signature_of(of) => return self.sig_return(sig),
            SigData::WithReturn { ret, .. } => return ret,
            SigData::Construct { .. } | SigData::DefaultConstruct { .. } => {
                return self.sig_return(sig);
            }
        }
        self.resolve_non_circular_return_type_of_signature(sig)
    }

    /// `anyType` for `isResolvingReturnTypeOfSignature`. If a comparison is waiting for a return type, it is still in
    /// progress, and `r.relation.set` stores its result over the result of this one. `relations` retains the first
    /// entry, so this one isn't stored there. See `keep_any_return_comparison`.
    #[cold]
    fn any_for_return_type_in_resolution(&mut self) -> TypeId {
        let height = self.stack.len();
        if self.non_circular_returns.iter().any(|&at| at < height) {
            self.any_returns_in_resolution += 1;
            self.mark_tainted_from(self.frames.len());
        }
        TypeId::ANY
    }

    #[inline(never)]
    fn resolve_non_circular_return_type_of_signature(&mut self, sig: SigId) -> TypeId {
        if self.is_resolving_return_type(sig) {
            return self.any_for_return_type_in_resolution();
        }
        self.return_type_not_in_resolution(sig)
    }

    /// `getReturnTypeOfSignature(sig)`, for a caller that has checked `isResolvingReturnTypeOfSignature(sig)` first. A
    /// path that leads here a second time ends here.
    pub(super) fn return_type_not_in_resolution(&mut self, sig: SigId) -> TypeId {
        self.non_circular_returns.push(self.stack.len());
        let ty = self.sig_return(sig);
        self.non_circular_returns.pop();
        ty
    }

    fn type_of_param_uncached(&mut self, file: FileId, p: ParamId) -> TypeId {
        let hir = self.hir(file);
        let param = &hir[p];
        if param.ty.is_some() {
            let ty = self.type_from_node(file, param.ty);
            // `isOptionalDeclaration`: the `?` decides, with or without a default.
            if param.flags.contains(Flags::OPTIONAL) {
                return self.optional(ty);
            }
            return ty;
        }
        let func = self.bound(file).param_fn[p.idx()];
        let index = (p.0 - hir[func].params.start) as usize;
        // The getter determines the type.
        if hir[func].kind == FnKind::Setter
            && let Some((of, getter)) =
                self.sibling_accessor_at_this_moment(file, func, FnKind::Getter)
        {
            let ty = self.return_type_of_fn(of, getter);
            return self.widened_for_declaration(ty, Some((file, param.pat)));
        }
        if let Some(ty) = self.param_type_of_full_signature(file, func, index) {
            return ty;
        }
        // `getTypeForVariableLikeDeclaration`, requested before `assignParameterType` has assigned
        // the type. It uses `getContextualSignature` as it is at that moment and the `?`, but
        // neither the default nor the pattern.
        let is_unassigned = self.is_unassigned_parameter_request(file, param.pat);
        if is_unassigned
            && let Some(ty) = self.get_contextually_typed_parameter_type(file, func, index)
        {
            let ty = if param.flags.contains(Flags::OPTIONAL) {
                self.optional(ty)
            } else {
                ty
            };
            return self.widened_for_declaration(ty, Some((file, param.pat)));
        }
        // `getContextuallyTypedParameterType`, `isContextSensitiveFunctionOrObjectLiteralMethod`: a
        // setter has no contextual type.
        if !is_unassigned
            && hir[func].kind != FnKind::Setter
            && let Some(mut ty) = self.contextual_param_type(file, func, index)
        {
            // An immediately invoked function has no contextual signature, so it goes through
            // `assignNonContextualParameterTypes` and `getWidenedTypeForVariableLikeDeclaration`.
            if self.is_immediately_invoked(file, func) {
                ty = self.widened_for_declaration(ty, Some((file, param.pat)));
            }
            // `assignContextualParameterTypes`: a default that isn't assignable to the contextual
            // type decides, if the contextual type is assignable to the widened type of the
            // default. An immediately invoked function has no contextual signature.
            if param.default.is_some()
                && !param.flags.contains(Flags::REST)
                && !self.is_immediately_invoked(file, func)
            {
                // `assignContextualParameterTypes` checks the default with no resolution pushed, so
                // a default that refers back to the parameter reads its contextual type. Any other
                // request for the type is one tsgo doesn't make.
                let is_assigning = self.is_request_of_assign_parameter_type();
                if !is_assigning {
                    self.eager.push(self.stack.len());
                }
                let actual = self.type_of_declaration_initializer(file, param.default);
                let actual = self.padded_for_pattern(file, param.pat, actual);
                if !self.is_assignable(actual, ty) {
                    let widened =
                        self.widen_type_inferred_from_initializer(file, param.pat, actual);
                    if self.is_assignable(ty, widened) {
                        ty = widened;
                    }
                }
                if !is_assigning {
                    self.eager.pop();
                }
            }
            // `assignParameterType`: if the contextual type is just `unknown`, the pattern
            // determines the type.
            if ty == TypeId::UNKNOWN && !matches!(hir[param.pat].kind, PatKind::Ident(_)) {
                // A default in the pattern that names another of its elements reads `unknown`.
                self.assigned_unknown.push((file, param.pat));
                let implied = self.implied_by_pattern(
                    file,
                    param.pat,
                    IncludePatternInType::No,
                    ReportErrors::No,
                );
                self.assigned_unknown.pop();
                return implied.unwrap_or(ty);
            }
            if param.default.is_none() {
                return if param.flags.contains(Flags::OPTIONAL) {
                    self.optional(ty)
                } else {
                    ty
                };
            }
            // The types excluded by the default are removed where the parameter is read or
            // destructured.
            return ty;
        }
        if param.default.is_some() {
            let ty = self.type_from_param_default(file, p, CheckMode::empty());
            // `checkVariableLikeDeclaration` requests the type of a name, `assignParameterType`
            // that of any parameter of a function expression. For a pattern in a declaration
            // `type_of_param_on_request` reports.
            let is_requested_for = matches!(hir[param.pat].kind, PatKind::Ident(_))
                || self.is_function_expression_or_object_literal_method(file, func);
            let ty =
                self.widened_for_declaration(ty, is_requested_for.then_some((file, param.pat)));
            // `addOptionalityEx`
            return if param.flags.contains(Flags::OPTIONAL) {
                self.optional(ty)
            } else {
                ty
            };
        }
        // `getTypeFromBindingPattern`, even for a rest parameter: `any[]` is only for one with no
        // type information at all.
        if let Some(implied) = self.type_from_binding_pattern_of_param(file, p) {
            // As for a pattern with a default.
            let name = self
                .is_function_expression_or_object_literal_method(file, func)
                .then_some((file, param.pat));
            let ty = self.widened_for_declaration(implied, name);
            // `assignParameterType`, `addOptionalityEx`. `getTypeForVariableLikeDeclaration` returns
            // the type of the pattern as it is.
            return if !is_unassigned && self.is_optional_in_assign_parameter_type(file, func, p) {
                self.optional(ty)
            } else {
                ty
            };
        }
        // `widenTypeForVariableLikeDeclaration` with no type.
        let reports = !matches!(hir[param.pat].kind, PatKind::Missing)
            && !self.is_private_within_ambient(file, func);
        if param.flags.contains(Flags::REST) {
            let ty = self.array_of(TypeId::ANY);
            if reports {
                self.report_implicit_any_of_name(file, param.pat, ty);
            }
            // `assignNonContextualParameterTypes`, `assignParameterType`: only a context sensitive function adds the `?`.
            return if self.is_optional_in_assign_parameter_type(file, func, p) {
                self.optional(ty)
            } else {
                ty
            };
        }
        if reports {
            self.report_implicit_any_of_name(file, param.pat, TypeId::ANY);
        }
        TypeId::ANY
    }

    /// `widenTypeInferredFromInitializer` of `checkDeclarationInitializer`: the type the parameter
    /// `p` gets from its default, when it has no annotation and no contextual type.
    fn type_from_param_default(
        &mut self,
        file: FileId,
        p: ParamId,
        check_mode: CheckMode,
    ) -> TypeId {
        let param = &self.hir(file)[p];
        let ty = match check_mode.contains(CheckMode::REST_BINDING_ELEMENT) {
            true => self.check_declaration_initializer_for_rest(file, param.default),
            false => self.type_of_declaration_initializer(file, param.default),
        };
        let ty = self.padded_for_pattern(file, param.pat, ty);
        let widened = self.get_widened_literal_type_for_initializer(file, param.pat, ty);
        if let Some(any) = self.implicit_any_of_empty_literal(file, widened) {
            let func = self.bound(file).param_fn[p.idx()];
            if self.hir(file)[func].kind != FnKind::Setter {
                self.report_implicit_any_of_name(file, param.pat, any);
            }
            return any;
        }
        widened
    }

    /// `widenTypeInferredFromInitializer` for the variable, parameter or binding element whose name
    /// is `pat`.
    fn widen_type_inferred_from_initializer(
        &mut self,
        file: FileId,
        pat: PatId,
        ty: TypeId,
    ) -> TypeId {
        let widened = self.get_widened_literal_type_for_initializer(file, pat, ty);
        match self.implicit_any_of_empty_literal(file, widened) {
            Some(any) => {
                self.report_implicit_any_of_name(file, pat, any);
                any
            }
            None => widened,
        }
    }

    /// `getWidenedLiteralTypeForInitializer` for the variable, parameter or binding element whose
    /// name is `pat`.
    pub(super) fn get_widened_literal_type_for_initializer(
        &mut self,
        file: FileId,
        pat: PatId,
        ty: TypeId,
    ) -> TypeId {
        let hir = self.hir(file);
        let is_constant_or_readonly = match root_declaration(self.bound(file), pat) {
            // `NodeFlagsConstant`
            PatParent::Var(d) => matches!(
                hir[d].kind,
                VarKind::Const | VarKind::Using | VarKind::AwaitUsing
            ),
            // `isDeclarationReadonly`: a binding element isn't a parameter property.
            PatParent::Param(p) => {
                hir[p].flags.contains(Flags::READONLY)
                    && !(hir[p].pat == pat && hir.is_parameter_property_declaration(hir.node(p)))
            }
            _ => false,
        };
        if is_constant_or_readonly {
            ty
        } else {
            self.widen_literal(ty)
        }
    }

    /// `padObjectLiteralType`, `padTupleType`: `ty`, the type of the default of a parameter or of a
    /// part of one that `pat` destructures, is padded with the members that only the pattern has.
    /// An object is padded with those that have their own default, a tuple with all of them.
    pub(super) fn padded_for_pattern(&mut self, file: FileId, pat: PatId, ty: TypeId) -> TypeId {
        let hir = self.hir(file);
        match hir[pat].kind {
            PatKind::Object(props) if self.is_object_literal_type(ty) => {
                let mut missing_elements = Vec::new();
                for p in props.iter() {
                    let prop = &hir[p];
                    if prop.default.is_none() {
                        continue;
                    }
                    // `getPropertyNameFromBindingElement`: `PropertyNameOrName` of a rest element
                    // is the name it binds.
                    let name = match (prop.key, hir[prop.value].kind) {
                        (PropKey::None, PatKind::Ident(name)) => Some(name),
                        // `getLiteralTypeFromPropertyName` is `never`.
                        (PropKey::Private(_), _) => None,
                        (key, _) => self.member_name(file, key),
                    };
                    if let Some(name) = name
                        && self.get_property_of_type(ty, name).is_none()
                    {
                        missing_elements.push((name, prop.value, prop.default));
                    }
                }
                if missing_elements.is_empty() {
                    return ty;
                }
                let Some(members) = self.members(ty) else {
                    return ty;
                };
                // `result.objectFlags = t.objectFlags`
                let (literal, mapper) = match self.data(ty) {
                    TypeData::Synth(shape) => (shape.literal, members.mapper),
                    // See `get_widened_type_of_object_literal`.
                    TypeData::Anon { mapper, .. } => (Literalness::Literal, *mapper),
                    _ => (Literalness::Literal, members.mapper),
                };
                let mut shape = Shape {
                    literal,
                    is_regular: !self.is_fresh_object_literal_type(ty),
                    contains_widening_type: self.contains_widening_type(ty),
                    is_js_literal: self.has_js_literal_flag(ty),
                    symbol_declared_at: self.symbol_declaration_of_object_type(ty),
                    mapper: self.mapper_of_object_literal_type(ty),
                    ..Shape::new_in(self.arena)
                };
                for prop in &members.shape().props {
                    let mut prop = prop.clone_in(self.arena);
                    self.compose_mapper_of_prop(&mut prop, mapper);
                    shape.props.push(prop);
                }
                // `members.Set`: of two elements with the same name, the last one is the member.
                let mut padded_indexes: FxHashMap<Atom, usize> = FxHashMap::default();
                for (name, value, default) in missing_elements {
                    let ty = self.type_from_binding_element(
                        file,
                        value,
                        default,
                        IncludePatternInType::No,
                        ReportErrors::No,
                    );
                    let padded = Prop {
                        name,
                        flags: PropFlags::OPTIONAL,
                        source: PropSource::Type(ty),
                        mapper: MapperId::IDENTITY,
                        name_type: TypeId::UNRESOLVED,
                    };
                    let index = *padded_indexes.entry(name).or_insert(shape.props.len());
                    match shape.props.get_mut(index) {
                        Some(earlier) => *earlier = padded,
                        None => shape.props.push(padded),
                    }
                }
                for info in self.structured(members).index_infos() {
                    let value = self.instantiate(info.value, members.mapper);
                    shape.index.push(IndexInfo { value, ..*info });
                }
                self.synth(shape)
            }
            PatKind::Array(elems) => {
                let TypeData::Tuple {
                    flags, readonly, ..
                } = self.data(ty)
                else {
                    return ty;
                };
                let types = self.type_arguments(ty);
                if flags
                    .iter()
                    .any(|f| f.intersects(ElemFlags::REST | ElemFlags::VARIADIC))
                    || types.len() >= elems.len()
                {
                    return ty;
                }
                let (mut types, mut flags) = (types.to_vec(), flags.to_vec());
                for (i, e) in elems.iter().enumerate().skip(types.len()) {
                    let elem = &hir[e];
                    if i + 1 == elems.len() && elem.is_rest {
                        break;
                    }
                    types.push(if elem.default.is_some() {
                        self.type_from_binding_element(
                            file,
                            elem.pat,
                            elem.default,
                            IncludePatternInType::No,
                            ReportErrors::No,
                        )
                    } else {
                        // A hole is an element without a name, and is reported like the others.
                        self.report_implicit_any_of_name(file, elem.pat, TypeId::ANY);
                        TypeId::ANY
                    });
                    flags.push(ElemFlags::OPTIONAL);
                }
                self.tuple(&types, &flags, *readonly)
            }
            _ => ty,
        }
    }

    /// `GetDeclarationOfKind(symbol, kind)`: the getter or setter, whichever `expected` is, that
    /// shares a symbol with the accessor `func` in a class, interface, type literal or object
    /// literal, once that container's members are resolved.
    pub(super) fn sibling_accessor(
        &mut self,
        file: FileId,
        func: FnId,
        expected: FnKind,
    ) -> Option<(FileId, FnId)> {
        let accessor = self.declaration_of_accessor(file, func)?;
        let declarations = self.declarations_of_member(file, accessor);
        self.get_accessor_of_kind(declarations, expected)
    }

    /// `GetDeclarationOfKind(getSymbolOfDeclaration(accessor), kind)` at this moment, while `func`
    /// is checked.
    pub(super) fn sibling_accessor_at_this_moment(
        &mut self,
        file: FileId,
        func: FnId,
        expected: FnKind,
    ) -> Option<(FileId, FnId)> {
        let accessor = self.declaration_of_accessor(file, func)?;
        let declarations = self.declarations_of_symbol_of_checked_declaration(file, accessor);
        self.get_accessor_of_kind(declarations, expected)
    }

    pub(super) fn declaration_of_accessor(&self, file: FileId, func: FnId) -> Option<Decl> {
        let bound = self.bound(file);
        match bound.fns[func.idx()].owner {
            FnOwner::Member(m) => Some(Decl::Member(m)),
            FnOwner::Expr(e) => match bound.parent_of_expr(e) {
                Parent::Prop(p) => Some(Decl::Property(p)),
                _ => None,
            },
            _ => None,
        }
    }

    fn get_accessor_of_kind(
        &self,
        declarations: List<'p, (FileId, Decl)>,
        expected: FnKind,
    ) -> Option<(FileId, FnId)> {
        declarations.into_iter().find_map(|(of, declaration)| {
            let hir = self.hir(of);
            let other = match declaration {
                Decl::Member(m) => hir[m].func,
                Decl::Property(p) if hir[p].value.is_some() => match hir[hir[p].value].kind {
                    ExprKind::Fn(f) => f,
                    _ => FnId::NONE,
                },
                _ => FnId::NONE,
            };
            (other.is_some() && hir[other].kind == expected).then_some((of, other))
        })
    }

    // ───────────────────────────── return types of functions ─────────────────────────────

    /// The return type of `func` as declared or as inferred from its body, in terms of the type
    /// parameters in scope.
    #[inline]
    pub fn return_type_of_fn(&mut self, file: FileId, func: FnId) -> TypeId {
        if let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func)) {
            return known;
        }
        self.resolve_return_type_of_fn(file, func)
    }

    #[inline(never)]
    fn resolve_return_type_of_fn(&mut self, file: FileId, func: FnId) -> TypeId {
        let evaluations = self.evaluations.len();
        if self.awaits_evaluations
            && self.hir(file)[func].ret.is_none()
            && self.waits_for_evaluation(Query::Return(file, func), file)
            && let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func))
        {
            return known;
        }
        loop {
            let ty = self.resolve_return_type_of_fn_once(file, func);
            if self.unwind_to != self.stack.len()
                || !self.retry_too_deep_query(Query::Return(file, func))
            {
                self.evaluated(evaluations);
                return ty;
            }
            if let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func)) {
                self.evaluated(evaluations);
                return known;
            }
        }
    }

    /// Inlined. See `resolve_type_of_symbol_once`.
    #[inline(always)]
    fn resolve_return_type_of_fn_once(&mut self, file: FileId, func: FnId) -> TypeId {
        if self.prepare_query_for_fn(file, func)
            && let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func))
        {
            return known;
        }
        // tsgo has the signature of a function expression from `checkFunctionExpressionOrObjectLiteralMethod`.
        if self.hir(file)[func].ret.is_none()
            && self.function_without_parameter_types != Some((file, func))
            && let Some(e) = self.takes_context(file, func)
        {
            self.contextually_check_function_expression_or_object_literal_method(
                file,
                e,
                func,
                CheckMode::empty(),
            );
            if let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func)) {
                return known;
            }
        }
        if let Some(raw) = self.provisional(Query::Return(file, func)) {
            return TypeId(raw as u32);
        }
        let other_taints = self.taints_not_by_circular_returns;
        if !self.enter(Query::Return(file, func)) {
            // `getReturnTypeOfSignature`
            return if self.found_cycle {
                self.taints_not_by_circular_returns = other_taints;
                TypeId::ERROR
            } else {
                TypeId::UNRESOLVED
            };
        }
        let ty = self.return_type_of_fn_uncached(file, func, CheckMode::empty());
        let closed_a_cycle = self.frames.last().filter(|frame| frame.circular);
        let closed_a_cycle = closed_a_cycle.map(|frame| frame.serial);
        let left = self.leave(Query::Return(file, func));
        if let Some(serial) = closed_a_cycle
            && self.hir(file).is_js()
        {
            self.keep_types_found_in_cycle(file, func, ty, serial, left.is_err());
        }
        if self.left_a_cycle {
            return self.store_circular_return_type(file, func);
        }
        // `getReturnTypeOfSignature`: `sig.resolvedReturnType` is assigned only if it's nil, and
        // the caller gets that value.
        if let Some((known, _)) = self.p.fn_return_types.get(&self.task, &(file, func)) {
            return known;
        }
        let ty = match self.return_types_assigned_within.is_empty() {
            true => ty,
            false => self.return_type_assigned_within(file, func).unwrap_or(ty),
        };
        match left {
            Ok(stored) => {
                self.p
                    .fn_return_types
                    .insert(&self.task, (file, func), (ty, false), stored);
                if self.is_in_flight(Query::Return(file, func)) {
                    self.keep_types_of_literal_members(ty, stored);
                }
            }
            Err(open) => {
                self.note_return_type_assigned_within(file, func, ty);
                self.cache_provisionally(Query::Return(file, func), u64::from(ty.0), open);
            }
        }
        ty
    }

    /// True if `links.resolvedType` of `module.exports` or of the element of a pattern is assigned `ty`, which depends on
    /// queries in progress.
    #[cold]
    #[inline(never)]
    fn is_assigned_in_cycle(&self, declaration: Option<(FileId, Decl)>, ty: TypeId) -> bool {
        ty != TypeId::UNRESOLVED
            && match declaration {
                Some((_, Decl::ModuleExports(_))) => true,
                Some((file, Decl::Var(pat) | Decl::Param(pat))) => matches!(
                    self.bound(file).pat_parent[pat.idx()],
                    PatParent::Prop(..) | PatParent::Elem(..)
                ),
                _ => false,
            }
    }

    /// Call after `leave` for the return type `ty` of a function in a JavaScript file, if a cycle closed there. The expressions
    /// that it returns are checked once, in the cycle. `serial` is that of its frame, and `is_open` is true if `leave` returned
    /// `Err`.
    #[cold]
    #[inline(never)]
    fn keep_types_found_in_cycle(
        &mut self,
        file: FileId,
        func: FnId,
        ty: TypeId,
        serial: u64,
        is_open: bool,
    ) {
        // As in `cycle_result`.
        self.task.stop_writing_immediately();
        if self.is_in_flight(Query::Return(file, func))
            || self.checked_for_predicates.remove(&(file, func))
        {
            // They're checked once more: in the resolution around it, which overwrites `links.resolvedType`, or here after
            // the cycle, with the types that `getTypePredicateFromBody` found.
            self.take_cached_in_cycle(file, serial);
            return;
        }
        self.cache_types_of_exprs_in_cycle(file, serial);
        // `popTypeResolution` has popped one of the `stale_resolutions`, so it isn't circular.
        if is_open
            && !self.left_a_cycle
            && ty != TypeId::UNRESOLVED
            && let Some(stored) = self.stored_in_cycle()
        {
            let ty = self.return_type_assigned_within(file, func).unwrap_or(ty);
            (self.p.fn_return_types).insert(&self.task, (file, func), (ty, false), stored);
        }
    }

    /// Call when a resolution of the return type of `func` ends that depends on queries in progress. If another one encloses it,
    /// the type that it has assigned is the one that stays.
    #[cold]
    #[inline(never)]
    fn note_return_type_assigned_within(&mut self, file: FileId, func: FnId, ty: TypeId) {
        if ty != TypeId::UNRESOLVED
            && self.is_in_flight(Query::Return(file, func))
            && !self
                .return_types_assigned_within
                .contains_key(&(file, func))
            && let Some(stored) = self.stored_in_cycle()
        {
            (self.return_types_assigned_within).insert((file, func), ty);
            self.keep_types_of_literal_members(ty, stored);
        }
    }

    /// Call when a nested resolution of a return type has assigned `ty`. If it's an object literal, its members keep the types
    /// that they have, whatever the visits around it compute.
    #[cold]
    #[inline(never)]
    fn keep_types_of_literal_members(&mut self, ty: TypeId, stored: Stored) {
        let TypeData::Anon {
            origin: Origin::ObjectLiteral(file, e, ..) | Origin::WidenedLiteral(file, e, ..),
            ..
        } = *self.data(ty)
        else {
            return;
        };
        let hir = self.hir(file);
        let ExprKind::Object(members) = hir[e].kind else {
            return;
        };
        for member in members.iter() {
            let key = (file, member);
            let known = self.p.literal_prop_types.get(&self.task, &key);
            let provisional = self.provisional.get(&Query::LiteralProp(file, member));
            let Some(ty) = known.or_else(|| provisional.map(|entry| TypeId(entry.raw as u32)))
            else {
                continue;
            };
            if self.literal_members_assigned_within.insert(key) {
                (self.p.literal_prop_types).insert(&self.task, key, ty, stored);
                self.keep_types_of_literal_members(ty, stored);
            }
        }
    }

    /// Returns the type that a nested resolution of the return type of `func` has assigned.
    #[cold]
    #[inline(never)]
    fn return_type_assigned_within(&mut self, file: FileId, func: FnId) -> Option<TypeId> {
        match self.is_in_flight(Query::Return(file, func)) {
            true => (self.return_types_assigned_within)
                .get(&(file, func))
                .copied(),
            false => self.return_types_assigned_within.remove(&(file, func)),
        }
    }

    #[cold]
    pub(super) fn store_circular_return_type(&mut self, file: FileId, func: FnId) -> TypeId {
        // `getReturnTypeOfSignature`: `sig.resolvedReturnType` is assigned only if it's nil, and
        // the caller gets that value.
        let known = self.p.fn_return_types.get(&self.task, &(file, func));
        let stored = self.cycle_result();
        // `sig.resolvedReturnType` is assigned only if it's nil.
        let assigned = self.return_types_assigned_within.remove(&(file, func));
        let ty = assigned.unwrap_or(TypeId::ANY);
        if known.is_none() {
            (self.p.fn_return_types).insert(&self.task, (file, func), (ty, true), stored);
        }
        self.report_circular_return_type(Some(Query::Return(file, func)), file, func);
        known.map_or(ty, |(known, _)| known)
    }

    /// True if running `checkExpression` on `node` again would have a different result or effect
    /// than the first time, because a reference in it got `errorType` from
    /// `getFlowTypeOfReference`, under `flowAnalysisDisabled` or at the depth limit of
    /// `getTypeAtFlowNode`, and the flag has since been reset. A reference's type isn't stored, so
    /// its flow is walked again. `getResolvedSignature` stores its result, and the check of a
    /// function or class is deferred.
    fn has_reference_without_flow_type(&mut self, file: FileId, node: Node) -> bool {
        if self.flow_analysis_disabled.contains(&file)
            || !self.bound(file).can_reach_flow_depth_limit()
        {
            return false;
        }
        let hir = self.hir(file);
        let kind = hir.kind(node);
        if kind.is_function_like()
            || kind.is_class_like()
            || matches!(
                kind,
                Kind::CallExpression | Kind::NewExpression | Kind::TaggedTemplateExpression
            )
        {
            return false;
        }
        if (kind.is_access_expression() || matches!(kind, Kind::Identifier | Kind::ThisKeyword))
            && matches!(hir.data(node), NodeData::Expr(e)
                if self.cached_type_of_expr(file, e) == Some(TypeId::ERROR))
        {
            return true;
        }
        let mut children: SmallVec<[Node; 8]> = SmallVec::new();
        hir.for_each_child(node, &mut |child| {
            children.push(child);
            false
        });
        (children.into_iter()).any(|child| self.has_reference_without_flow_type(file, child))
    }

    /// `getReturnTypeFromAnnotation`, then `getReturnTypeFromBody`. It doesn't push a resolution or cache anything.
    pub(super) fn return_type_of_fn_uncached(
        &mut self,
        file: FileId,
        func: FnId,
        check_mode: CheckMode,
    ) -> TypeId {
        let check_mode = check_mode - CheckMode::SKIP_GENERIC_FUNCTIONS;
        let hir = self.hir(file);
        let f = &hir[func];
        if let Some(ty) = self.return_type_from_annotation(file, func) {
            return ty;
        }
        let owner = self.bound(file).fns[func.idx()].owner;
        self.returns_inferred += u64::from(matches!(owner, FnOwner::Expr(_)));
        match f.kind {
            FnKind::StaticBlock => return TypeId::VOID,
            FnKind::Constructor | FnKind::ConstructSignature | FnKind::ConstructorType => {
                return TypeId::ANY;
            }
            _ => {}
        }
        // `getReturnTypeOfSignature`: `NodeIsMissing(body)`, a block whose `{` is missing.
        if f.flags.contains(Flags::MISSING_BODY) {
            return TypeId::ANY;
        }
        let is_async = f.flags.contains(Flags::ASYNC);
        let is_generator = f.flags.contains(Flags::GENERATOR);
        let mut ret = match f.body {
            // `getReturnTypeOfSignature`
            FnBody::None => return TypeId::ANY,
            FnBody::Expr(e) => {
                let ty = self.check_expression_cached_ex(file, e, check_mode);
                let ty = self.regular_in_const_context(file, e, ty);
                if is_async {
                    let error_node = self.span_of_signature_declaration(file, func);
                    let ty = self.check_awaited_type(ty, false, error_node, 1058);
                    self.unwrap_awaited_type(ty)
                } else {
                    ty
                }
            }
            FnBody::Block(_) => {
                let aggregated =
                    self.check_and_aggregate_return_expression_types(file, func, check_mode);
                let returns_promise = is_async && !is_generator;
                match aggregated {
                    ReturnExpressionTypes::Never => {
                        // "For an async function, the return type will not be never, but rather a Promise for never."
                        if returns_promise {
                            let error_node = self.span_of_signature_declaration(file, func);
                            return self.create_promise_return_type(
                                error_node,
                                PromiseSite::AsyncFunction,
                                TypeId::NEVER,
                            );
                        }
                        TypeId::NEVER
                    }
                    ReturnExpressionTypes::Types(types) if types.is_empty() => {
                        // `undefinedType` if the contextual return type includes `undefined`. A
                        // generator that returns nothing returns `void`, regardless of the contextual
                        // type.
                        let expected = if is_generator {
                            None
                        } else {
                            self.declared_or_contextual_return_type(
                                file,
                                func,
                                ContextFlags::empty(),
                            )
                        };
                        let expected = expected.map(|t| self.unwrap_return_type(file, func, t));
                        let returned = if expected
                            .is_some_and(|t| self.is_some_type_of_kind(t, tf::UNDEFINED))
                        {
                            TypeId::UNDEFINED
                        } else {
                            TypeId::VOID
                        };
                        if returns_promise {
                            let error_node = self.span_of_signature_declaration(file, func);
                            return self.create_promise_return_type(
                                error_node,
                                PromiseSite::AsyncFunction,
                                returned,
                            );
                        }
                        returned
                    }
                    ReturnExpressionTypes::Types(types) => self.union_reduced(&types),
                }
            }
        };
        if !is_generator {
            self.report_errors_from_widening_of_function(
                file,
                func,
                ret,
                WideningKind::FunctionReturn,
            );
            // `getWidenedLiteralLikeTypeForContextualReturnTypeIfNeeded`
            if self.is_unit(ret) {
                let mut contextual = if self.is_own_contextual_signature(file, func) {
                    Some(ret)
                } else {
                    self.return_type_of_contextual_signature(file, func)
                };
                if is_async {
                    // `GetPromisedTypeOfPromise`
                    contextual = contextual.and_then(|t| self.thenable_value(t));
                }
                ret = self.widen_literal_for_context(ret, contextual);
            }
            ret = self.get_widened_type(ret);
            // A function that returns nothing where `undefined` is expected has `undefined` too.
            if ret != TypeId::UNDEFINED
                && let Some(any) = self.implicit_any_in_non_strict_file(file, ret)
            {
                ret = any;
            }
            if is_async {
                return self.promise_of(ret);
            }
            return ret;
        }
        // `checkAndAggregateYieldOperandTypes`
        let (mut yields, mut nexts) = (Vec::new(), Vec::new());
        let protocol = IterationProtocol::of(f.flags);
        let mut yields_listed = crate::util::FxHashSet::default();
        let mut nexts_listed = crate::util::FxHashSet::default();
        for e in self.bound(file).ids(self.bound(file).yields_of(func)) {
            let ExprKind::Yield { value, star } = hir[e].kind else {
                continue;
            };
            if self.is_yield_in_parameter(file, e) {
                continue;
            }
            let operand = if value.is_none() {
                self.undefined_widening()
            } else {
                // FOR SPEED: `checkExpressionEx` stores nothing. It leaves `flowLoopStack` unchanged, so the return
                // type being resolved doesn't hide any loop from the operand.
                let is_resolving = self.stack.last() == Some(&Query::Return(file, func));
                if is_resolving {
                    let resolutions = self.resolutions_below(self.stack.len());
                    self.quick_initializers.push(resolutions);
                }
                let mut ty = self.check_expression_cached_ex(file, value, check_mode);
                if self.has_reference_without_flow_type(file, hir.node(value)) {
                    ty = self.check_expression_uncached(file, value, check_mode);
                }
                if is_resolving {
                    self.pop_quick_initializer();
                }
                self.regular_in_const_context(file, value, ty)
            };
            let yielded =
                self.get_yielded_type_of_yield_expression(file, e, operand, TypeId::ANY, protocol);
            if let Some(ty) = yielded
                && !crate::util::is_listed(&yields, &mut yields_listed, ty)
            {
                yields.push(ty);
            }
            // The next type: the contextual types of the `yield` expressions.
            let next = if star {
                let usage = IterationUse::yield_star(protocol);
                let error_node = value
                    .is_some()
                    .then(|| self.span_of_parenthesized_expr(file, value));
                self.iterable_types(operand, usage, error_node).n
            } else {
                self.contextual_type(file, e, ContextFlags::empty())
            };
            if let Some(next) = next
                && !crate::util::is_listed(&nexts, &mut nexts_listed, next)
            {
                nexts.push(next);
            }
        }
        let mut yielded = self.union_reduced(&yields);
        let mut next = if nexts.is_empty() {
            None
        } else {
            Some(self.intersection(&nexts))
        };
        for (ty, kind) in [
            (Some(yielded), WideningKind::GeneratorYield),
            (Some(ret), WideningKind::FunctionReturn),
            (next, WideningKind::GeneratorNext),
        ] {
            if let Some(ty) = ty {
                self.report_errors_from_widening_of_function(file, func, ty, kind);
            }
        }
        // `getWidenedLiteralLikeTypeForContextualIterationTypeIfNeeded`: only a unit type is
        // widened, and only where no literal type is expected. A union of literals is preserved.
        if self.is_unit(ret) || self.is_unit(yielded) || next.is_some_and(|t| self.is_unit(t)) {
            // `getIterationTypeOfGeneratorFunctionReturnType`: `any` provides no information.
            // `contextualSignature == getSignatureFromDeclaration(fn)`: nothing is expected of a generator.
            let expected = match self.is_own_contextual_signature(file, func) {
                true => None,
                false => self.return_type_of_contextual_signature(file, func),
            };
            let expected = expected.filter(|&t| !self.has_any_flag(t));
            let expected = expected.and_then(|t| self.iteration_types(t, protocol));
            if self.is_unit(yielded) {
                yielded = self.widen_literal_for_context(yielded, expected.map(|t| t.yielded));
            }
            if self.is_unit(ret) {
                ret = self.widen_literal_for_context(ret, expected.map(|t| t.returned));
            }
            if let Some(ty) = next
                && self.is_unit(ty)
            {
                next = Some(self.widen_literal_for_context(ty, expected.map(|t| t.next)));
            }
        }
        // `getWidenedType`
        let yielded = self.get_widened_type(yielded);
        let ret = self.get_widened_type(ret);
        let next = match next {
            Some(next) => self.get_widened_type(next),
            // `getContextualIterationType`, for which `any` provides no contextual type either.
            None => {
                let expected = self
                    .declared_or_contextual_return_type(file, func, ContextFlags::empty())
                    .filter(|&t| !self.has_any_flag(t));
                expected
                    .and_then(|t| self.iteration_types(t, protocol))
                    .map_or(TypeId::UNKNOWN, |t| t.next)
            }
        };
        self.generator_of(yielded, ret, next, protocol)
    }

    /// True if the `yield` `e` is in a parameter of its function. `forEachYieldExpression` only
    /// visits the body.
    fn is_yield_in_parameter(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let enclosing = hir.find_ancestor(hir.node(e), |n| {
            hir.kind(n) == Kind::Parameter || hir.kind(n).is_function_like()
        });
        hir.kind(enclosing) == Kind::Parameter
    }

    /// `ty` is the type of `e`, which is returned or yielded. Applies `getRegularTypeOfLiteralType` to it if
    /// `isConstContext(e)`.
    fn regular_in_const_context(&mut self, file: FileId, e: ExprId, ty: TypeId) -> TypeId {
        if !self.some_type(ty, |c, m| c.is_fresh_literal(m)) {
            return ty;
        }
        if self.is_valid_const_assertion_argument(file, e) && self.is_const_context(file, e) {
            self.regular(ty)
        } else {
            ty
        }
    }

    /// The return type of the contextual signature of `func`, which determines whether a literal it
    /// returns is preserved (`getReturnTypeFromBody`). An immediately invoked function has no
    /// contextual signature.
    fn return_type_of_contextual_signature(&mut self, file: FileId, func: FnId) -> Option<TypeId> {
        let owner = self.takes_context(file, func)?;
        let sig = self.contextual_signature(file, func)?;
        let returned = self.sig_return(sig);
        Some(self.instantiate_contextual_type(returned, file, owner, ContextFlags::empty()))
    }

    /// `checkAndAggregateReturnExpressionTypes`
    fn check_and_aggregate_return_expression_types(
        &mut self,
        file: FileId,
        func: FnId,
        check_mode: CheckMode,
    ) -> ReturnExpressionTypes {
        let hir = self.hir(file);
        let f = &hir[func];
        let info = self.bound(file).fns[func.idx()];
        let is_async = f.flags.contains(Flags::ASYNC);
        let mut aggregated_types: SmallVec<[TypeId; 4]> = SmallVec::new();
        let mut listed: crate::util::FxHashSet<TypeId> = Default::default();
        // `functionHasImplicitReturn`
        let mut has_return_with_no_expression =
            info.end != UNREACHABLE && self.is_reachable(file, info.end);
        let mut has_return_of_type_never = false;
        for stmt in self.bound(file).ids(info.returns) {
            let StmtKind::Return(expr) = hir[stmt].kind else {
                continue;
            };
            if expr.is_none() {
                has_return_with_no_expression = true;
                continue;
            }
            // "`return await` is also safe to unwrap here"
            let expr = match hir[expr].kind {
                ExprKind::Await(operand) if is_async => operand,
                _ => expr,
            };
            if self.is_recursive_call(file, func, expr) {
                has_return_of_type_never = true;
                continue;
            }
            self.begin_next_check_expression_cached();
            let mut ty = self.check_expression_cached_ex(file, expr, check_mode);
            if is_async {
                let error_node = self.span_of_signature_declaration(file, func);
                ty = self.check_awaited_type(ty, false, error_node, 1058);
                ty = self.unwrap_awaited_type(ty);
            }
            if ty.is_never() {
                has_return_of_type_never = true;
            }
            ty = self.regular_in_const_context(file, expr, ty);
            if !crate::util::is_listed(&aggregated_types, &mut listed, ty) {
                aggregated_types.push(ty);
            }
        }
        // `mayReturnNever`
        let may_return_never = matches!(f.kind, FnKind::Expr | FnKind::Arrow)
            || (f.kind == FnKind::Method && matches!(info.owner, FnOwner::Expr(_)));
        if aggregated_types.is_empty()
            && !has_return_with_no_expression
            && (has_return_of_type_never || may_return_never)
        {
            // The call that `func` returns wasn't checked. `getTypePredicateFromBody` checks it until something asks for
            // this return type, and only a task that's first knows if the check of an earlier file has asked.
            if has_return_of_type_never
                && self.returned_expression_of_type_guard(file, func).is_some()
            {
                self.discard_task_unless_first();
            }
            return ReturnExpressionTypes::Never;
        }
        if self.p.files.options.strict_null_checks
            && !aggregated_types.is_empty()
            && has_return_with_no_expression
            && !aggregated_types.contains(&TypeId::UNDEFINED)
        {
            aggregated_types.push(TypeId::UNDEFINED);
        }
        ReturnExpressionTypes::Types(aggregated_types)
    }

    /// `checkAndAggregateReturnExpressionTypes`: "Bare calls to this same function don't contribute
    /// to inference". `checkExpressionCached(expr.Expression())` runs for any callee that is an
    /// identifier, outside `getResolvedSignature`, which resets the resolution stack, so a
    /// resolution in progress that the callee re-enters is a cycle.
    fn is_recursive_call(&mut self, file: FileId, func: FnId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let ExprKind::Call(call) = hir[e].kind else {
            return false;
        };
        let callee = hir[call].callee;
        if !matches!(hir[callee].kind, ExprKind::Ident(_)) || is_parenthesized(hir, callee) {
            return false;
        }
        let outer = self.suspend_recheck();
        let ty = self.outside_flow_loops(|c| c.check_expression_again(file, callee));
        self.end_recheck(outer);
        self.is_type_of_function_symbol(ty, file, func)
            && (!matches!(hir[func].kind, FnKind::Expr | FnKind::Arrow) || {
                let reference = self.reference_of(file, callee);
                self.is_constant_reference(&reference)
            })
    }

    /// `ty.symbol == getMergedSymbol(fn.Symbol())`
    fn is_type_of_function_symbol(&mut self, ty: TypeId, file: FileId, func: FnId) -> bool {
        match self.data(ty) {
            TypeData::Anon {
                origin: Origin::Function(symbol),
                ..
            } => {
                let own = self.bound(file).fn_symbol[func.idx()];
                own.is_some() && *symbol == self.files().sym(file, own)
            }
            TypeData::Fns { decls, .. } => {
                if decls.contains(&(file, func)) {
                    return true;
                }
                // The implementation of an overloaded method isn't in `decls`.
                let (FnOwner::Member(member), Some(&(first_file, first))) =
                    (self.bound(file).fns[func.idx()].owner, decls.first())
                else {
                    return false;
                };
                let FnOwner::Member(first) = self.bound(first_file).fns[first.idx()].owner else {
                    return false;
                };
                self.symbol_of_member(file, member) == self.symbol_of_member(first_file, first)
            }
            _ => false,
        }
    }

    /// `getWidenedLiteralLikeTypeForContextualType`: a literal type is preserved where a literal
    /// type is expected.
    pub fn widen_literal_for_context(&mut self, ty: TypeId, contextual: Option<TypeId>) -> TypeId {
        match contextual {
            // The regular literal type from here on, so it isn't widened later.
            Some(contextual) if self.is_literal_context(ty, contextual) => self.regular(ty),
            _ => {
                let ty = self.widen_literal(ty);
                // `getWidenedUniqueESSymbolType`
                if !self.is_some_type_of_kind(ty, tf::UNIQUE_ES_SYMBOL) {
                    return ty;
                }
                self.map_type(ty, |c, m| {
                    if matches!(c.data(m), TypeData::UniqueSymbol { .. }) {
                        TypeId::SYMBOL
                    } else {
                        m
                    }
                })
            }
        }
    }

    /// `isLiteralOfContextualType`: true if `contextual` accepts the literal type `candidate`, as
    /// opposed to its base type only.
    pub fn is_literal_context(&mut self, candidate: TypeId, contextual: TypeId) -> bool {
        // If `contextual` has no type variable, no constraint is needed and only the kind of each constituent matters.
        let kinds = self.types().member_flags(contextual);
        if kinds & tf::INSTANTIABLE_NON_PRIMITIVE != 0 {
            return self.is_literal_context_slow(candidate, contextual);
        }
        let candidates = self.types().member_flags(candidate);
        let accepts_string_literals =
            tf::STRING_LITERAL | tf::TEMPLATE_LITERAL | tf::STRING_MAPPING | tf::INDEX;
        let others =
            tf::NUMBER_LITERAL | tf::BIGINT_LITERAL | tf::BOOLEAN_LITERAL | tf::UNIQUE_ES_SYMBOL;

        kinds & accepts_string_literals != 0 && candidates & tf::STRING_LITERAL != 0
            || kinds & candidates & others != 0
    }

    /// `is_literal_context`, computed by walking the constituents.
    fn is_literal_context_slow(&mut self, candidate: TypeId, contextual: TypeId) -> bool {
        if let TypeData::Union(parts) | TypeData::Intersection(parts) = self.data(contextual) {
            return parts.iter().any(|&p| self.is_literal_context(candidate, p));
        }
        // `TypeFlagsInstantiableNonPrimitive`: the caller found it, and `contextual` has no constituents.
        // A type parameter constrained to a primitive requests the literal type, even if the
        // constraint is `string & {}`.
        let constraint = self.base_constraint(contextual);
        let is_literal_of = |primitive: u32, literal: u32| {
            self.maybe_type_of_kind(constraint, primitive)
                && self.maybe_type_of_kind(candidate, literal)
        };
        is_literal_of(tf::STRING, tf::STRING_LITERAL)
            || is_literal_of(tf::NUMBER, tf::NUMBER_LITERAL)
            || is_literal_of(tf::BIGINT, tf::BIGINT_LITERAL)
            || is_literal_of(tf::ES_SYMBOL, tf::UNIQUE_ES_SYMBOL)
            || (!self.is_deferred(constraint) && self.is_literal_context(candidate, constraint))
    }

    // ───────────────────────────── promises and iterables ─────────────────────────────

    /// `X`, if `ty` is an `Awaited<X>` that is deferred because `X` is generic.
    pub(super) fn awaited_argument(&mut self, ty: TypeId) -> Option<TypeId> {
        let TypeData::Cond {
            file, node, mapper, ..
        } = *self.data(ty)
        else {
            return None;
        };
        // `getGlobalAwaitedSymbolOrNil`
        let alias = self.get_global_type_alias_symbol(known::Awaited, 1, false)?;
        if alias.file != file {
            return None;
        }
        let &Decl::Alias(a) = self.files().symbol(alias).decls.first()? else {
            return None;
        };
        let hir = self.hir(file);
        if hir[a].ty != node {
            return None;
        }
        let param = self.type_param(file, hir[a].type_params.iter().next()?);
        Some(self.instantiate(param, mapper))
    }

    /// `unwrapAwaitedType`
    pub(super) fn unwrap_awaited_type(&mut self, ty: TypeId) -> TypeId {
        self.map_type(ty, |c, m| c.awaited_argument(m).unwrap_or(m))
    }

    /// `checkAwaitedType`: the type of `await` applied to a value of type `ty`. `message` is the
    /// error reported at `error_node` for a type that has a callable `then` and isn't a promise.
    pub(super) fn check_awaited_type(
        &mut self,
        ty: TypeId,
        with_alias: bool,
        error_node: FileSpan,
        message: u32,
    ) -> TypeId {
        let error = Some((error_node, message));
        let awaited = if with_alias {
            self.awaited_type_ex(ty, error)
        } else {
            self.awaited_no_alias_ex(ty, error)
        };
        awaited.unwrap_or(TypeId::ERROR)
    }

    /// The same, without reporting.
    pub fn awaited(&mut self, ty: TypeId) -> TypeId {
        self.awaited_or_none(ty).unwrap_or(TypeId::ERROR)
    }

    /// `getAwaitedType`. `None` if awaiting `ty` is an error.
    pub(super) fn awaited_or_none(&mut self, ty: TypeId) -> Option<TypeId> {
        self.awaited_type_ex(ty, None)
    }

    fn awaited_if_async(
        &mut self,
        protocol: IterationProtocol,
        ty: TypeId,
        error: Option<(FileSpan, u32)>,
    ) -> TypeId {
        match protocol {
            IterationProtocol::Async => self.awaited_type_ex(ty, error).unwrap_or(TypeId::ANY),
            IterationProtocol::Sync => ty,
        }
    }

    /// `getAwaitedTypeEx`. `error` is `errorNode` and `diagnosticMessage`.
    fn awaited_type_ex(&mut self, ty: TypeId, error: Option<(FileSpan, u32)>) -> Option<TypeId> {
        let awaited = self.awaited_no_alias_ex(ty, error)?;
        // `createAwaitedTypeIfNeeded`, applied to the whole: `T | U` is `Awaited<T | U>` if either
        // may turn out to be a promise.
        if self.is_awaited_type_needed(awaited) {
            // `getGlobalAwaitedSymbol`
            let Some(alias) = self.get_global_type_alias_symbol(known::Awaited, 1, true) else {
                return Some(awaited);
            };
            // `Awaited<T | U>` is enough for `Awaited<Awaited<T> | U>`.
            let unwrapped = self.unwrap_awaited_type(awaited);
            return Some(self.type_reference(alias, &[unwrapped]));
        }
        Some(awaited)
    }

    /// `getAwaitedTypeNoAlias`: the same, but a type that may turn out to be a promise is left as
    /// is, not wrapped in `Awaited`.
    pub(super) fn awaited_no_alias(&mut self, ty: TypeId) -> Option<TypeId> {
        self.awaited_no_alias_ex(ty, None)
    }

    /// `getAwaitedTypeNoAliasEx`
    fn awaited_no_alias_ex(
        &mut self,
        ty: TypeId,
        error: Option<(FileSpan, u32)>,
    ) -> Option<TypeId> {
        if self.is_any(ty) || self.is_primitive(ty) || self.awaited_argument(ty).is_some() {
            return Some(ty);
        }
        if self.has_type_variables(ty) || !self.is_no_type_resolution_in_progress() {
            return self.awaited_no_alias_uncached(ty, error);
        }
        // `c.cachedTypes[key]`, which never contains nil. A caller that finds a result reports
        // nothing, not even what the first caller found in a member of a union. The requests for
        // the members of a union and for a promised type go through it like any other.
        let cached = self.p.awaited_types.get(&self.task, &ty);
        if let Some(awaited) = cached
            && (awaited.is_some() || error.is_none())
        {
            return awaited;
        }
        let is_union = self.is_union(ty);
        let error = error.filter(|_| !is_union || !self.was_union_awaited(ty));
        let (scope, reported) = (self.begin_scope(), self.reported.len());
        let lost_before = self.unions_with_lost_members;
        let awaited = self.awaited_no_alias_uncached(ty, error);
        let has_lost_members = self.unions_with_lost_members != lost_before;
        if let Ok(stored) = self.end_scope_by_counters(scope)
            && cached.is_none()
            // A missing result can be caused by `awaitedTypeStack`. If that's empty it's cached,
            // for a caller that doesn't report.
            && (awaited.is_some() || self.awaiting.is_empty())
            // A result that depends on one of these isn't cacheable, and `non_cacheable_mark` doesn't always show it.
            && self.inference_contexts.is_empty()
            && self.provisional.is_empty()
            // It's set for the current caller, every time.
            && !self.relation_too_complex
            && self.reliability == 0
            // A frame that drops its diagnostics reports them when it is evaluated again.
            && !(self.reported.len() > reported
                && (self.frames.last()).is_some_and(|frame| frame.marks.drops_reported()))
        {
            if !has_lost_members || ty.is_bound(&self.task.own) {
                self.p.awaited_types.insert(&self.task, ty, awaited, stored);
            } else if is_union && let Some(file) = self.task.file {
                let rank = self.p.files.rank_of_file(file);
                self.unions_awaited.entry(ty).or_insert(rank);
            }
        }
        awaited
    }

    /// True if the file being checked, or an earlier one, has awaited the union `ty`, and a member of it has no result.
    /// The first caller reported that, or was one that doesn't report, and the others report nothing.
    fn was_union_awaited(&self, ty: TypeId) -> bool {
        self.unions_awaited.contains_key(&ty)
            || self.task.file.is_some_and(|file| {
                let first = self.p.unions_awaited.lock().get(&ty).copied();
                first.is_some_and(|first| first <= self.p.files.rank_of_file(file))
            })
    }

    /// For a union that has a member with no result. The check of an earlier file may await it first, unless only files
    /// that import this one can get to it. A caller that reports nothing only has to know that nothing of its own import
    /// cycle awaits it first.
    fn note_union_with_lost_members(&mut self, ty: TypeId, reports: bool) {
        self.unions_with_lost_members += 1;
        if ty.is_bound(&self.task.own) {
            return;
        }
        self.task.commit_only_between_files();
        let visited = self.task.file;
        // Only the first of the files that await it can get the error.
        if !self.discard_if_ahead() {
            self.p.files_that_share_errors.lock().extend(visited);
        }
        self.task.discard_unless_first(|| {
            visited.is_some_and(|file| self.files().module(file).is_closed())
                && (!reports && self.stack.iter().all(|q| q.syntax() == visited)
                    || self.are_reachable_only_by_importers(&[Query::Shape(ty)]))
        });
    }

    /// A resolution in progress for a type is silently skipped by any caller that re-enters it.
    /// Returns true if there's none, in which case a result computed from a type now is valid at
    /// any time. It looks at a query in flight once.
    fn is_no_type_resolution_in_progress(&self) -> bool {
        if self.instantiation_depth != 0
            || !self.never_in_progress.is_empty()
            || !self.variances_in_progress.is_empty()
            || !self.constraint_stack.is_empty()
            || !self.reverse_mapped_source_stack.is_empty()
        {
            return false;
        }
        let (height, work) = self.no_type_resolution.get();
        let seen = match height {
            0 => 0,
            _ => height.min(self.frames.partition_point(|frame| frame.serial < work)),
        };
        let is_none = self.stack[seen..].iter().all(|q| {
            matches!(
                q,
                Query::Expr(..)
                    | Query::Call(..)
                    | Query::LiteralProp(..)
                    | Query::Pat(..)
                    | Query::ParameterSymbol(..)
                    | Query::Symbol(_)
                    | Query::Return(..)
                    | Query::ReturnOfSignature(_)
                    | Query::ReturnAtFirstLook(..)
            )
        });
        if is_none && self.stack.len() > 64 {
            self.no_type_resolution.set((self.stack.len(), self.work));
        }
        is_none
    }

    /// `awaited_no_alias_ex` for a `ty` that isn't `any`, a primitive or a deferred `Awaited<T>`.
    fn awaited_no_alias_uncached(
        &mut self,
        ty: TypeId,
        error: Option<(FileSpan, u32)>,
    ) -> Option<TypeId> {
        if self.is_union(ty) {
            // `type S = string | Promise<S>` never terminates.
            if self.awaiting.contains(&ty) {
                if let Some((error_node, _)) = error {
                    self.error_at(error_node, 1062, &[]);
                }
                return None;
            }
            self.awaiting.push(ty);
            let parts = self.parts(ty);
            let mut mapped: SmallVec<[TypeId; 8]> = SmallVec::new();
            for &part in parts {
                mapped.extend(self.awaited_no_alias_ex(part, error));
            }
            self.awaiting.pop();
            if !mapped.is_empty() && mapped.len() < parts.len() {
                self.note_union_with_lost_members(ty, error.is_some());
            }
            // `mapType`: a member with no result is omitted, and if none is left there is no
            // result.
            if mapped[..] == parts[..] {
                return Some(ty);
            }
            return if mapped.is_empty() {
                None
            } else {
                Some(self.union(&mapped))
            };
        }
        if self.is_awaited_type_needed(ty) {
            return Some(ty);
        }
        let mut this_type_for_error = None;
        if let Some(promised) = self.thenable_value_ex(ty, &mut this_type_for_error) {
            // A promise of itself, or of a promise of itself, is never settled.
            if promised == ty || self.awaiting.contains(&promised) {
                if let Some((error_node, _)) = error {
                    self.error_at(error_node, 1062, &[]);
                }
                return None;
            }
            // `Awaited<ty>` ends after as many promises: `tailCount` in `getConditionalType`.
            if self.awaiting.len() + 1 >= 1000 {
                if let Some((error_node, _)) = error {
                    self.error_at(error_node, 2589, &[]);
                }
                return None;
            }
            if self.is_stack_low() {
                return Some(TypeId::UNRESOLVED);
            }
            self.awaiting.push(ty);
            let awaited = self.awaited_no_alias_ex(promised, error);
            self.awaiting.pop();
            return awaited;
        }
        // A type that has a callable `then` and isn't a promise would never be settled either.
        if !self.is_thenable(ty) {
            return Some(ty);
        }
        if let Some((error_node, message)) = error {
            let chain = this_type_for_error.map(|this| {
                self.new_diagnostic(error_node, 2684, &[Arg::Type(ty), Arg::Type(this)])
            });
            let diagnostic = self.new_diagnostic_chain(chain, error_node, message, &[]);
            self.add_diagnostic(diagnostic);
        }
        None
    }

    /// `isAwaitedTypeNeeded`: true if `ty` is a generic type that may turn out to be a promise.
    fn is_awaited_type_needed(&mut self, ty: TypeId) -> bool {
        if self.is_any(ty)
            || self.awaited_argument(ty).is_some()
            || !self.is_generic_object_type(ty)
        {
            return false;
        }
        match self.base_constraint_of(ty) {
            Some(constraint) => {
                self.is_any(constraint)
                    || constraint == TypeId::UNKNOWN
                    || self.is_empty_object_type(constraint)
                    || self.parts(constraint).iter().any(|&m| self.is_thenable(m))
            }
            None => self.maybe_type_of_kind(ty, tf::TYPE_VARIABLE),
        }
    }

    /// `allTypesAssignableToKind(getBaseConstraintOrType(ty), TypeFlagsPrimitive | TypeFlagsNever)`
    fn is_all_primitive_or_never(&mut self, ty: TypeId) -> bool {
        let base = self.base_constraint_of(ty).unwrap_or(ty);
        base.is_never()
            || self.every_type(base, |c, m| match c.data(m) {
                // `string & { tag: 1 }` is a string.
                TypeData::Intersection(parts) => parts.iter().any(|&p| c.is_primitive(p)),
                _ => c.is_primitive(m),
            })
    }

    /// `getPropertyOfType`, and `getTypeOfSymbol` of that: the type of the property `name` of `ty`,
    /// and whether it's optional.
    fn declared_property(&mut self, ty: TypeId, name: Atom) -> Option<(TypeId, bool)> {
        let (prop, mapper) = self.get_property_of_type(ty, name)?;
        let found = self.type_of_prop(prop, mapper);
        Some((found, prop.flags.contains(PropFlags::OPTIONAL)))
    }

    /// `getTypeOfFirstParameterOfSignature`
    pub(super) fn type_of_first_parameter(&mut self, sig: SigId) -> TypeId {
        self.type_of_first_parameter_with_fallback(sig, TypeId::NEVER)
    }

    /// `getTypeOfFirstParameterOfSignatureWithFallback`
    pub(super) fn type_of_first_parameter_with_fallback(
        &mut self,
        sig: SigId,
        fallback_type: TypeId,
    ) -> TypeId {
        let params = self.sig_params_with_first(sig, 1);
        if params.is_empty() {
            fallback_type
        } else {
            self.param_type_at(&params, 0).unwrap_or(TypeId::ANY)
        }
    }

    /// `isThenableType`: true if `ty` has a callable `then`.
    pub(super) fn is_thenable(&mut self, ty: TypeId) -> bool {
        if self.is_all_primitive_or_never(ty) {
            return false;
        }
        let Some((then, _)) = self.declared_property(ty, known::then) else {
            return false;
        };
        // `TypeFactsNEUndefinedOrNull`
        let then = self.filter(then, |c, m| !c.is_nullish(m));
        !self.signatures(then, SignatureKind::Call).is_empty()
    }

    /// `getPromisedTypeOfPromise`: the parameter type of the callback passed to `ty.then`. `None`
    /// if `ty` isn't a promise.
    pub(super) fn thenable_value(&mut self, ty: TypeId) -> Option<TypeId> {
        self.thenable_value_ex(ty, &mut None)
    }

    /// `getPromisedTypeOfPromiseEx`. `this_type_for_error_out` receives the `this` type that a
    /// `then` requires, if no `then` accepts `ty` as `this`.
    /// (No caller passes an `errorNode`.)
    fn thenable_value_ex(
        &mut self,
        ty: TypeId,
        this_type_for_error_out: &mut Option<TypeId>,
    ) -> Option<TypeId> {
        if self.is_any(ty) {
            return None;
        }
        if let Some(args) = self.is_global_ref(ty, known::Promise, 1) {
            return args.first().copied();
        }
        // A type that isn't an object is never treated as a promise, regardless of its `then`
        // member.
        if self.is_all_primitive_or_never(ty) {
            return None;
        }
        let (then, _) = self.declared_property(ty, known::then)?;
        // `then` is unresolved, so the promised type is unresolved too.
        if then == TypeId::UNRESOLVED {
            return Some(then);
        }
        if self.is_any(then) {
            return None;
        }
        // The call signatures of `then` on `ty`.
        let mut callbacks: SmallVec<[TypeId; 4]> = SmallVec::new();
        let mut this_type_for_error = None;
        for sig in self.signatures(then, SignatureKind::Call) {
            if let Some(this) = self.sig_this_type(sig)
                && this != TypeId::VOID
                && !self.is_subtype(ty, this)
            {
                this_type_for_error = Some(this);
                continue;
            }
            callbacks.push(self.type_of_first_parameter(sig));
        }
        if callbacks.is_empty() {
            *this_type_for_error_out = this_type_for_error;
            return None;
        }
        let on_fulfilled = self.union(&callbacks);
        // `TypeFactsNEUndefinedOrNull`
        let on_fulfilled = self.filter(on_fulfilled, |c, m| !c.is_nullish(m));
        if on_fulfilled == TypeId::UNRESOLVED {
            return Some(on_fulfilled);
        }
        if self.is_any(on_fulfilled) {
            return None;
        }
        let mut values: SmallVec<[TypeId; 4]> = SmallVec::new();
        for callback in self.signatures(on_fulfilled, SignatureKind::Call) {
            values.push(self.type_of_first_parameter(callback));
        }
        if values.is_empty() {
            return None;
        }
        Some(self.union_reduced(&values))
    }

    /// `checkIteratedTypeOrElementType`: the type that `for (const x of ty)` binds `x` to
    /// (`for await` if `is_async`), and the element type that `...ty` and `yield* ty` produce. A
    /// type that isn't iterable, such as `never`, is an error, and the result of an error is `any`.
    pub fn iterated_type(&mut self, ty: TypeId, is_async: bool) -> TypeId {
        self.iterated_type_if_any(ty, is_async)
            .unwrap_or(TypeId::ANY)
    }

    /// `checkIteratedTypeOrElementType(IterationUseSpread, ..)`
    pub(super) fn check_iterated_type_of_spread(
        &mut self,
        ty: TypeId,
        error_node: FileSpan,
    ) -> TypeId {
        let usage = IterationUse::Spread;
        self.iterated_type_or_element_type(usage, ty, TypeId::UNDEFINED, Some(error_node))
            .unwrap_or(TypeId::ANY)
    }

    /// `checkIteratedTypeOrElementType(IterationUseSpread, ..)` without reporting.
    pub(super) fn iterated_type_of_spread(&mut self, ty: TypeId) -> TypeId {
        self.iterated_type_or_element_type(IterationUse::Spread, ty, TypeId::UNDEFINED, None)
            .unwrap_or(TypeId::ANY)
    }

    /// `checkIteratedTypeOrElementType(IterationUseDestructuring, ..)` without reporting.
    pub(super) fn iterated_type_of_destructuring(&mut self, ty: TypeId) -> TypeId {
        let usage = IterationUse::Destructuring;
        self.iterated_type_or_element_type(usage, ty, TypeId::UNDEFINED, None)
            .unwrap_or(TypeId::ANY)
    }

    /// `checkIteratedTypeOrElementType(IterationUseDestructuring, .., nil /*errorNode*/)`
    pub(super) fn iterated_type_of_destructuring_in_flow(&mut self, ty: TypeId) -> TypeId {
        let usage = IterationUse::DestructuringInFlow;
        self.iterated_type_or_element_type(usage, ty, TypeId::UNDEFINED, None)
            .unwrap_or(TypeId::ANY)
    }

    /// `getIteratedTypeOrElementType` without reporting. `None` if `ty` isn't iterable. Only
    /// `for..of` allows strings (`IterationUseAllowsStringInputFlag`), but callers aren't
    /// distinguished here.
    pub(super) fn iterated_type_if_any(&mut self, ty: TypeId, is_async: bool) -> Option<TypeId> {
        let usage = if is_async {
            IterationUse::ForAwaitOf
        } else {
            IterationUse::ForOf
        };
        self.iterated_type_or_element_type(usage, ty, TypeId::UNDEFINED, None)
    }

    /// `getIteratedTypeOrElementType`. `sent` is the type that will be passed to `next`. An
    /// `error_node` also implies `checkAssignability`.
    pub(super) fn iterated_type_or_element_type(
        &mut self,
        usage: IterationUse,
        ty: TypeId,
        sent: TypeId,
        error_node: Option<FileSpan>,
    ) -> Option<TypeId> {
        if self.is_any(ty) {
            return Some(ty);
        }
        let allows_async = usage.allows_async();
        if ty.is_never() {
            if let Some(error_node) = error_node {
                let is_for_of = usage.is_for_of();
                let diagnostic =
                    self.type_not_iterable_error(error_node, ty, allows_async, is_for_of);
                self.add_diagnostic(diagnostic);
            }
            return None;
        }
        let iterable_exists = self.global_type_of_arity(known::Iterable, 3).is_some();
        if iterable_exists || allows_async {
            let types = self.iterable_types(ty, usage, error_node.filter(|_| iterable_exists));
            let head_message = usage.code_for_sent_type();
            if error_node.is_some()
                && head_message.is_some()
                && let Some(next) = types.n
            {
                self.check_type_assignable_to(sent, next, error_node, head_message);
            }
            if types.y.is_some() || iterable_exists {
                return types.y;
            }
        }
        // Without `Iterable`, only strings (where allowed) and array-like types are iterable.
        let mut arrays = ty;
        if usage.is_for_of() {
            if self.is_union(ty) {
                let members = self.parts(ty);
                let is_other = |t: &TypeId| !self.is_string_like(*t);
                let filtered: SmallVec<[TypeId; 8]> =
                    members.iter().copied().filter(is_other).collect();
                if filtered.len() != members.len() {
                    arrays = self.union_reduced(&filtered);
                }
            } else if self.is_string_like(ty) {
                arrays = TypeId::NEVER;
            }
            if arrays != ty && arrays.is_never() {
                return Some(TypeId::STRING);
            }
        }
        let has_string = arrays != ty;
        if !self.is_array_like(arrays) {
            if let Some(error_node) = error_node {
                let allows_strings = usage.is_for_of() && !has_string;
                let (code, maybe_missing_await) =
                    self.get_iteration_diagnostic_details(usage, ty, allows_strings);
                // `getAwaitedTypeOfPromise`
                let is_missing_await = maybe_missing_await
                    && (self.thenable_value(arrays))
                        .and_then(|promised| self.awaited_or_none(promised))
                        .is_some();
                let args = [Arg::Type(arrays)];
                self.error_and_maybe_suggest_await(error_node, is_missing_await, code, &args);
            }
            return has_string.then_some(TypeId::STRING);
        }
        let element = self.index_type_of_type(arrays, TypeId::NUMBER)?;
        let options = error_node.map_or(self.p.files.options, |at| self.module_options(at.0));
        Some(if !has_string {
            element
        } else if self.is_string_like(element) && !options.no_unchecked_indexed_access {
            TypeId::STRING
        } else {
            self.union_reduced(&[element, TypeId::STRING])
        })
    }

    /// `getIterationDiagnosticDetails`: the message, and `maybeMissingAwait`.
    fn get_iteration_diagnostic_details(
        &mut self,
        usage: IterationUse,
        input_type: TypeId,
        allows_strings: bool,
    ) -> (u32, bool) {
        if self.iterable_types(input_type, usage, None).y.is_some() {
            return (2802, false);
        }
        // `isES2015OrLaterIterable(inputType.symbol.Name)`
        let is_later_iterable = matches!(self.data(input_type), TypeData::Ref { target, .. } if matches!(
            self.atoms().bytes(self.files().symbol(*target).name),
            b"Float32Array" | b"Float64Array" | b"Int16Array" | b"Int32Array" | b"Int8Array" | b"NodeList" | b"Uint16Array" | b"Uint32Array" | b"Uint8Array" | b"Uint8ClampedArray"
        ));
        if is_later_iterable {
            (2802, true)
        } else if allows_strings {
            (2495, true)
        } else {
            (2461, true)
        }
    }

    /// `reportTypeNotIterableError`. The diagnostic isn't added yet. `is_for_of_expression` means
    /// `error_node` is the iterated expression of a `for..of`.
    fn type_not_iterable_error(
        &mut self,
        error_node: FileSpan,
        ty: TypeId,
        allows_async: bool,
        is_for_of_expression: bool,
    ) -> Reported {
        // `getAwaitedTypeOfPromise`
        let mut suggests_await = self
            .thenable_value(ty)
            .and_then(|promised| self.awaited_or_none(promised))
            .is_some();
        if !suggests_await
            && !allows_async
            && is_for_of_expression
            && self.global_type_of_arity(known::AsyncIterable, 3).is_some()
        {
            let any_async_iterable = self.global_ref(known::AsyncIterable, &[TypeId::ANY; 3]);
            suggests_await = self.is_assignable(ty, any_async_iterable);
        }
        let code = type_not_iterable_code(allows_async);
        let mut diagnostic = self.new_diagnostic(error_node, code, &[Arg::Type(ty)]);
        if suggests_await {
            diagnostic.add_related_info(Reported::bare(error_node, 2773));
        }
        diagnostic
    }

    /// `checkYieldExpression`
    pub(super) fn type_of_yield(
        &mut self,
        file: FileId,
        e: ExprId,
        value: ExprId,
        star: bool,
    ) -> TypeId {
        let yield_expression_type = if value.is_some() {
            self.type_of_expr(file, value)
        } else {
            self.undefined_widening()
        };
        let Some(func) = self.containing_generator(file, e) else {
            return TypeId::ANY;
        };
        let protocol = IterationProtocol::of(self.hir(file)[func].flags);
        // "There is no point in doing an assignability check if the function has no explicit return type"
        let mut return_type = self.return_type_from_annotation(file, func);
        if let Some(declared) = return_type
            && self.is_union(declared)
        {
            return_type = Some(self.filter(declared, |c, t| {
                c.check_generator_instantiation_assignability_to_return_type(t, protocol, None)
            }));
        }
        let iteration_types = match return_type {
            Some(it) => self.iteration_type_of_generator_function_return_type(it, protocol),
            None => Iter3::default(),
        };
        let yielded_type = self.get_yielded_type_of_yield_expression(
            file,
            e,
            yield_expression_type,
            iteration_types.n.unwrap_or(TypeId::ANY),
            protocol,
        );
        if return_type.is_some()
            && let Some(yielded_type) = yielded_type
        {
            let error_node = self.error_node_of_yield(file, e, value);
            self.check_type_assignable_to_and_optionally_elaborate(
                yielded_type,
                iteration_types.y.unwrap_or(TypeId::ANY),
                Some(error_node),
                value.is_some().then_some((file, value)),
                false,
                None,
                None,
            );
        }
        if star {
            let usage = IterationUse::yield_star(protocol);
            let error_node = value
                .is_some()
                .then(|| self.span_of_parenthesized_expr(file, value));
            let types = self.iterable_types(yield_expression_type, usage, error_node);
            return types.r.unwrap_or(TypeId::ANY);
        }
        if return_type.is_some() {
            return iteration_types.n.unwrap_or(TypeId::ANY);
        }
        // `getContextualIterationType`
        let contextual = self.declared_or_contextual_return_type(file, func, ContextFlags::empty());
        let types = contextual.map(|it| self.generator_return_types(it, protocol));
        if let Some(next) = types.and_then(|it| it.n) {
            return next;
        }
        // While the type arguments of a call are inferred, less is known than later.
        check_yield_result(self, file, e);
        TypeId::ANY
    }

    /// `getYieldedTypeOfYieldExpression`
    fn get_yielded_type_of_yield_expression(
        &mut self,
        file: FileId,
        node: ExprId,
        expression_type: TypeId,
        sent_type: TypeId,
        protocol: IterationProtocol,
    ) -> Option<TypeId> {
        let ExprKind::Yield { value, star } = self.hir(file)[node].kind else {
            return None;
        };
        if !star && protocol == IterationProtocol::Sync {
            return Some(expression_type);
        }
        let error_node = self.error_node_of_yield(file, node, value);
        // "A `yield*` expression effectively yields everything that its operand yields"
        let yielded_type = if star {
            // `checkIteratedTypeOrElementType`
            let usage = IterationUse::yield_star(protocol);
            self.iterated_type_or_element_type(usage, expression_type, sent_type, Some(error_node))
                .unwrap_or(TypeId::ANY)
        } else {
            expression_type
        };
        if protocol == IterationProtocol::Sync {
            return Some(yielded_type);
        }
        let message = if star { 1322 } else { 1321 };
        self.awaited_type_ex(yielded_type, Some((error_node, message)))
    }

    /// `core.OrElse(node.Expression(), node)` of the `yield` expression `node`.
    fn error_node_of_yield(&self, file: FileId, node: ExprId, value: ExprId) -> FileSpan {
        if value.is_some() {
            self.span_of_parenthesized_expr(file, value)
        } else {
            self.span_of_token(file, self.hir(file)[node].pos)
        }
    }

    /// The generator function that contains the `yield` expression `e`. Without one,
    /// `checkYieldExpression` returns `any`.
    pub(super) fn containing_generator(&self, file: FileId, e: ExprId) -> Option<FnId> {
        self.get_containing_function(file, e)
            .filter(|&func| self.hir(file)[func].flags.contains(Flags::GENERATOR))
    }

    /// `checkGeneratorInstantiationAssignabilityToReturnType`
    pub(super) fn check_generator_instantiation_assignability_to_return_type(
        &mut self,
        return_type: TypeId,
        protocol: IterationProtocol,
        error_node: Option<FileSpan>,
    ) -> bool {
        let generator = self.generator_instantiation_of_return_type(return_type, protocol);
        self.check_type_assignable_to(generator, return_type, error_node, None)
    }

    /// `generatorInstantiation` of `checkGeneratorInstantiationAssignabilityToReturnType`: the generator type built from
    /// the iteration types of `return_type`.
    pub(super) fn generator_instantiation_of_return_type(
        &mut self,
        return_type: TypeId,
        protocol: IterationProtocol,
    ) -> TypeId {
        let types = self.iteration_type_of_generator_function_return_type(return_type, protocol);
        let yielded = types.y.unwrap_or(TypeId::ANY);
        self.generator_of(
            yielded,
            types.r.unwrap_or(yielded),
            types.n.unwrap_or(TypeId::UNKNOWN),
            protocol,
        )
    }

    /// `getIterationTypesOfGeneratorFunctionReturnType`: the yield, return and next types of a
    /// generator function whose declared return type is `ty`. `None` if `ty` is neither an iterable
    /// nor an iterator. If only some of the three exist, callers get `any` for a missing one, and
    /// `unknown` for a missing next type.
    pub fn iteration_types(
        &mut self,
        ty: TypeId,
        protocol: IterationProtocol,
    ) -> Option<IterationTypes> {
        let types = self.generator_return_types(ty, protocol);
        types.has_types().then(|| IterationTypes {
            yielded: types.y.unwrap_or(TypeId::ANY),
            returned: types.r.unwrap_or(TypeId::ANY),
            next: types.n.unwrap_or(TypeId::UNKNOWN),
        })
    }

    /// `getIterationTypeOfGeneratorFunctionReturnType`, for the three kinds at once. `any` provides
    /// no information.
    pub(super) fn iteration_type_of_generator_function_return_type(
        &mut self,
        return_type: TypeId,
        protocol: IterationProtocol,
    ) -> Iter3 {
        if self.is_any(return_type) {
            Iter3::default()
        } else {
            self.generator_return_types(return_type, protocol)
        }
    }

    /// `getIterationTypesOfGeneratorFunctionReturnType`: missing types stay missing.
    pub(super) fn generator_return_types(
        &mut self,
        ty: TypeId,
        protocol: IterationProtocol,
    ) -> Iter3 {
        let usage = match protocol {
            IterationProtocol::Async => IterationUse::AsyncGeneratorReturnType,
            IterationProtocol::Sync => IterationUse::GeneratorReturnType,
        };
        let types = self.iterable_types(ty, usage, None);
        if types.has_types() {
            types
        } else {
            self.iterator_types(ty, protocol, None, None)
        }
    }

    /// `getIterationTypesOfIterable`: the iteration types of `ty`, through its
    /// `[Symbol.asyncIterator]` if `usage` allows async iterables, otherwise through its
    /// `[Symbol.iterator]` if it allows sync ones.
    pub(super) fn iterable_types(
        &mut self,
        ty: TypeId,
        usage: IterationUse,
        error_node: Option<FileSpan>,
    ) -> Iter3 {
        let ty = self.reduced(ty);
        if self.is_any(ty) {
            return Iter3::any(ty);
        }
        self.note_iteration_asked(ty);
        let key = (ty, usage.cache_flags());
        let cached = self.iteration_types_cache.get(&key).copied();
        // Some callers compute a type without an error node where tsgo passes one, and report
        // from another pass. Such a request reads and writes the table as a memo only.
        let is_request = error_node.is_some() || usage.has_no_error_node();
        if let Some((types, is_requested)) = cached
            && (error_node.is_none() || is_requested && types.has_types())
        {
            if is_request && !is_requested {
                self.iteration_types_cache.insert(key, (types, true));
            }
            return types;
        }
        let (before, reported) = (self.non_cacheable_mark(), self.reported.len());
        let types = self.iterable_types_worker(ty, usage, error_node);
        // `noCache`
        if !matches!(cached, Some((_, true))) && before == self.non_cacheable_mark() {
            self.iteration_types_cache.insert(key, (types, is_request));
            if self.reported.len() > reported && !self.frames.is_empty() {
                self.reported_iteration_requests.push((self.work, key));
            }
        }
        types
    }

    /// Notes that the check of the visited file asks for the iteration types of `ty`, as a `for..of` or an array pattern
    /// does. `getIterationTypesOfIterableSlow` then asks for the type of its `[Symbol.iterator]`, which
    /// `yield_type_by_default_library` doesn't read and `iteration_types_cache` spares the next visit. See
    /// `is_asked_by_iteration`.
    #[inline]
    fn note_iteration_asked(&mut self, ty: TypeId) {
        for &part in self.parts(ty) {
            if self.is_object_type(part) {
                let asked_before = self.requests_noted();
                let first = *(self.iterations_asked.entry(part)).or_insert(asked_before);
                // The types that it asks for get their `Types::serial` now.
                if self.knows_order_of_creation()
                    && first == asked_before
                    && self.is_iterable_by_default_library(part)
                {
                    self.iterable_types_slow(part, IterationProtocol::Sync, None, &mut Vec::new());
                }
            }
        }
    }

    /// True if `getIterationTypesOfIterableSlow` and `getIterationTypesOfIteratorSlow` ask for `method` on the way to
    /// the iteration types of `ty`: it's the type of the `[Symbol.iterator]` of `ty`, or of the `next`, `return` or
    /// `throw` of the iterator that it returns, unless the type arguments of that one are the iteration types.
    pub(super) fn is_asked_by_iteration(&mut self, method: TypeId, ty: TypeId) -> bool {
        for protocol in [IterationProtocol::Async, IterationProtocol::Sync] {
            let names = global_iterables(protocol);
            if self.iteration_type_arguments(ty, names, protocol).is_some() {
                continue;
            }
            let name = protocol.method_name();
            let Some((iterate, false)) = self.declared_property(ty, name) else {
                continue;
            };
            if iterate == method {
                return true;
            }
            // The iterator of an array is one of the library's.
            if self.is_iterable_by_default_library(ty) {
                continue;
            }
            let mut iterators = Vec::new();
            for sig in self.signatures(iterate, SignatureKind::Call) {
                let params = self.sig_params_with_first(sig, 0);
                if self.min_argument_count_for(Some(sig), &params) == 0 {
                    iterators.push(self.sig_return(sig));
                }
            }
            if !iterators.is_empty() {
                let iterator = self.intersection(&iterators);
                if self.is_asked_of_iterator(method, iterator, protocol) {
                    return true;
                }
            }
        }
        false
    }

    /// The part of `is_asked_by_iteration` for the iterator.
    fn is_asked_of_iterator(
        &mut self,
        method: TypeId,
        iterator: TypeId,
        protocol: IterationProtocol,
    ) -> bool {
        let names = global_iterators(protocol);
        if self.is_any(iterator)
            || (self.iteration_type_arguments(iterator, names, protocol)).is_some()
        {
            return false;
        }
        let returns = self.atoms().intern(b"return");
        let names = [known::next, returns, self.atoms().intern(b"throw")];
        names.into_iter().any(|name| {
            // An optional method is in a union with `undefined`.
            matches!(self.declared_property(iterator, name), Some((found, is_optional))
                if !(name == known::next && is_optional) && self.parts(found).contains(&method))
        })
    }

    /// Settles the diagnostics of the requests `reported_iteration_requests[from..]`. They're
    /// either final or, if `is_dropped`, reported again by the next evaluation, in which case the
    /// requests' entries become a memo only. tsgo never drops a diagnostic, so there the first
    /// request is the one that reports.
    pub(super) fn settle_iteration_requests(&mut self, from: usize, is_dropped: bool) {
        let from = from.min(self.reported_iteration_requests.len());
        for (_, key) in self.reported_iteration_requests.drain(from..) {
            if is_dropped && let Some(entry) = self.iteration_types_cache.get_mut(&key) {
                entry.1 = false;
            }
        }
    }

    /// `getIterationTypesOfIterableWorker`
    fn iterable_types_worker(
        &mut self,
        ty: TypeId,
        usage: IterationUse,
        error_node: Option<FileSpan>,
    ) -> Iter3 {
        let (sync, asynchronous) = (usage.allows_sync(), usage.allows_async());
        let for_of = usage.is_for_of();
        // Every member must be iterable. No error is reported for an individual member.
        if self.is_union(ty) {
            let parts = self.parts(ty);
            let mut all = Vec::with_capacity(parts.len());
            for &part in parts {
                let types = self.iterable_types_worker(part, usage, None);
                if !types.has_types() {
                    self.report_type_not_iterable(error_node, ty, asynchronous, for_of, Vec::new());
                    return Iter3::default();
                }
                all.push(types);
            }
            return self.combine_iteration_types(&all);
        }
        if sync && let Some(element) = self.yield_type_by_default_library(ty) {
            let types = Iter3 {
                y: Some(element),
                r: Some(self.builtin_iterator_return()),
                n: Some(TypeId::UNKNOWN),
            };
            return if asynchronous {
                self.async_from_sync(types, error_node)
            } else {
                types
            };
        }
        let mut diags = Vec::new();
        if asynchronous {
            let names = global_iterables(IterationProtocol::Async);
            let types =
                self.iteration_types_of_global_reference(ty, names, IterationProtocol::Async);
            if types.has_types() {
                return if for_of {
                    self.async_from_sync(types, error_node)
                } else {
                    types
                };
            }
            let types =
                self.iterable_types_slow(ty, IterationProtocol::Async, error_node, &mut diags);
            if types.has_types() {
                self.reported.append(&mut diags);
                return types;
            }
        }
        if sync {
            let names = global_iterables(IterationProtocol::Sync);
            let mut types =
                self.iteration_types_of_global_reference(ty, names, IterationProtocol::Sync);
            if !types.has_types() {
                types =
                    self.iterable_types_slow(ty, IterationProtocol::Sync, error_node, &mut diags);
                if types.has_types() {
                    self.reported.append(&mut diags);
                }
            }
            if types.has_types() {
                return if asynchronous {
                    self.async_from_sync(types, error_node)
                } else {
                    types
                };
            }
        }
        self.report_type_not_iterable(error_node, ty, asynchronous, for_of, diags);
        Iter3::default()
    }

    /// FOR SPEED: the yield type of `ty`, an array, a tuple or a string-like type, as
    /// lib.es2015.iterable.d.ts declares the `[Symbol.iterator]` of `Array`, `ReadonlyArray` and
    /// `String`. `None` if `ty` is something else, or the members of its interface decide.
    fn yield_type_by_default_library(&mut self, ty: TypeId) -> Option<TypeId> {
        if !self.is_iterable_by_default_library(ty) {
            return None;
        }
        match self.data(ty) {
            TypeData::Tuple { flags, .. } => {
                let elems = self.type_arguments(ty);
                Some(self.tuple_element_union(elems, flags))
            }
            TypeData::Ref { .. } => self.array_element(ty),
            _ => Some(TypeId::STRING),
        }
    }

    /// True if `yield_type_by_default_library` has a result for `ty`.
    fn is_iterable_by_default_library(&self, ty: TypeId) -> bool {
        let (interface, arity) = match self.data(ty) {
            TypeData::Tuple { readonly: true, .. } => (known::ReadonlyArray, 1),
            TypeData::Tuple { .. } => (known::Array, 1),
            TypeData::Ref { target, .. } if self.is_array(ty) => {
                (self.files().symbol(*target).name, 1)
            }
            _ if self.is_string_like(ty) => (known::String, 0),
            _ => return false,
        };
        self.has_iteration_methods_of_default_library(interface, arity)
    }

    /// True if only the default library declares the `[Symbol.iterator]` of the global interface
    /// `getGlobalType(name, arity)`, and nothing declares a `[Symbol.asyncIterator]`. That's the
    /// case if the library declares `Iterable`, and no other file adds a member with a computed
    /// name to the interface.
    fn has_iteration_methods_of_default_library(&self, name: Atom, arity: usize) -> bool {
        let files = self.files();
        // A library can be any file.
        if files.options.lib_replacement {
            return false;
        }
        let is_lib = |file: FileId| files.module(file).is_lib();
        let (Some(iterable), Some(interface)) = (
            files.global_type_of_arity(known::Iterable, 3),
            files.global_type_of_arity(name, arity),
        ) else {
            return false;
        };
        files.decls_of(iterable).iter().any(|it| is_lib(it.0))
            && files
                .decls_of(interface)
                .iter()
                .all(|&(file, declaration)| {
                    let hir = files.hir(file);
                    is_lib(file)
                        || declaration
                            .members_of_class_or_interface(hir)
                            .is_none_or(|members| {
                                !members
                                    .iter()
                                    .any(|m| matches!(hir[m].key, PropKey::Computed(_)))
                            })
                })
    }

    /// The tail of `getIterationTypesOfIterableWorker`: `ty` isn't iterable, and `diags` becomes
    /// the related information of that error. "We defer the diagnostic because TypeToString may
    /// attempt to resolve symbols that are already being resolved".
    fn report_type_not_iterable(
        &mut self,
        error_node: Option<FileSpan>,
        ty: TypeId,
        allows_async: bool,
        for_of: bool,
        diags: Vec<Reported>,
    ) {
        if let Some(error_node) = error_node {
            let mut callback = Reported::bare(error_node, type_not_iterable_code(allows_async));
            callback.deferred = Some(Deferred::TypeNotIterable(TypeNotIterable {
                ty,
                allows_async,
                is_for_of_expression: for_of,
            }));
            callback.related_information = diags;
            self.add_deferred_diagnostic(callback);
        }
    }

    /// `produceDeferredDiagnostics`, for the callbacks whose message prints a type. No query is in
    /// progress, so the task's callbacks are in `reported` and those of queries are in
    /// `task.diagnostics`. `logged` is the length of `task.diagnostics` when
    /// `save_deferred_diagnostics` was set.
    ///
    /// Printing a type can be the first to check an expression in another file, which can add a callback. tsc drops it,
    /// and adds it again if the check of that file checks the expression again. Here the entry of the expression is
    /// stored, so the callback is called now, and `finish_file` drops the errors of `lost_callbacks`.
    pub(super) fn call_deferred_diagnostics(&mut self, logged: usize) {
        let (mut of_task, mut of_queries) = (0, logged);
        self.is_producing_deferred_diagnostics = true;
        loop {
            if let Some(callback) = self.reported.get(of_task) {
                if callback.deferred.is_some() {
                    self.reported[of_task] = self.call_deferred_diagnostic(callback.clone());
                }
                of_task += 1;
            } else if let Some((_, callback)) = self.task.diagnostics.get(of_queries) {
                if callback.deferred.is_some() {
                    self.task.diagnostics[of_queries].1 =
                        self.call_deferred_diagnostic(callback.clone());
                }
                of_queries += 1;
            } else {
                break;
            }
        }
        for (file, start, once) in std::mem::take(&mut self.lost_callbacks) {
            if !matches!(once, sink::CheckedOnce::UnlessCallFails(call)
                if self.p.call_diagnostics.get_ref(&self.task, &(file, call)).is_some())
            {
                self.note_error_met_in_later_file(file, start, true);
            }
        }
        self.is_producing_deferred_diagnostics = false;
        self.save_deferred_diagnostics = false;
        self.reported.retain(|it| !it.is_placeholder());
        let checked = self.task.file;
        self.non_existent_properties
            .retain(|node, _| Some(node.0) != checked);
    }

    /// Calls `callback` and returns it as the diagnostic, or a placeholder if it reports nothing.
    fn call_deferred_diagnostic(&mut self, mut callback: Reported) -> Reported {
        let deferred = match callback.deferred.take() {
            Some(Deferred::TypeNotIterable(deferred)) => deferred,
            Some(Deferred::NonexistentProperty(deferred)) => {
                let at = (callback.file, callback.start);
                let diagnostic = self.nonexistent_property_error(at, deferred);
                return Reported {
                    is_dropped_by_first: true,
                    ..diagnostic.unwrap_or_else(Reported::placeholder)
                };
            }
            None => return callback,
        };
        let diagnostic = self.type_not_iterable_error(
            (callback.file, callback.start, callback.end),
            deferred.ty,
            deferred.allows_async,
            deferred.is_for_of_expression,
        );
        callback.is_dropped_by_first = true;
        callback.args = diagnostic.args;
        let diags = std::mem::replace(
            &mut callback.related_information,
            diagnostic.related_information,
        );
        callback.related_information.extend(diags);
        callback
    }

    /// `getBuiltinIteratorReturnType`
    pub(super) fn builtin_iterator_return(&self) -> TypeId {
        if self.p.files.options.strict_builtin_iterator_return {
            TypeId::UNDEFINED
        } else {
            TypeId::ANY
        }
    }

    /// `getIterationTypesOfIterableFast`, `getIterationTypesOfIteratorFast`: for an instantiation
    /// of one of the global types `names`, or of one of the library's iterators for its built-in
    /// collections, the iteration types are read from the type arguments.
    fn iteration_types_of_global_reference(
        &mut self,
        ty: TypeId,
        names: [Atom; 4],
        protocol: IterationProtocol,
    ) -> Iter3 {
        match self.iteration_type_arguments(ty, names, protocol) {
            Some([y, r, n]) => self.resolved_iteration_types(y, r, n, protocol),
            None => Iter3::default(),
        }
    }

    /// The yield, return and next types that `iteration_types_of_global_reference` reads from the type arguments of
    /// `ty`.
    fn iteration_type_arguments(
        &mut self,
        ty: TypeId,
        names: [Atom; 4],
        protocol: IterationProtocol,
    ) -> Option<[TypeId; 3]> {
        if !matches!(self.data(ty), TypeData::Ref { .. }) {
            return None;
        }
        for name in names {
            if let Some(&[y, r, n]) = self.is_global_ref(ty, name, 3) {
                return Some([y, r, n]);
            }
        }
        const BUILTIN: [&[u8]; 4] = [
            b"ArrayIterator",
            b"MapIterator",
            b"SetIterator",
            b"StringIterator",
        ];
        const BUILTIN_ASYNC: [&[u8]; 1] = [b"ReadableStreamAsyncIterator"];
        let builtin: &[&[u8]] = match protocol {
            IterationProtocol::Async => &BUILTIN_ASYNC,
            IterationProtocol::Sync => &BUILTIN,
        };
        for &name in builtin {
            if let Some(name) = self.atoms().lookup(name)
                && let Some(&[y]) = self.is_global_ref(ty, name, 1)
            {
                return Some([y, self.builtin_iterator_return(), TypeId::UNKNOWN]);
            }
        }
        None
    }

    /// `getResolvedIterationTypes`: an async iterator awaits its yield type and its return type. A
    /// type that can't be awaited is left unchanged.
    fn resolved_iteration_types(
        &mut self,
        mut y: TypeId,
        mut r: TypeId,
        n: TypeId,
        protocol: IterationProtocol,
    ) -> Iter3 {
        if protocol == IterationProtocol::Async {
            y = self.awaited_or_none(y).unwrap_or(y);
            r = self.awaited_or_none(r).unwrap_or(r);
        }
        Iter3 {
            y: Some(y),
            r: Some(r),
            n: Some(n),
        }
    }

    /// `combineIterationTypes`: for each kind, the union of the types that are present.
    fn combine_iteration_types(&mut self, all: &[Iter3]) -> Iter3 {
        let (mut y, mut r, mut n) = (Vec::new(), Vec::new(), Vec::new());
        for types in all {
            y.extend(types.y);
            r.extend(types.r);
            n.extend(types.n);
        }
        let mut union_of = |types: Vec<TypeId>| {
            if types.is_empty() {
                None
            } else {
                Some(self.union(&types))
            }
        };
        Iter3 {
            y: union_of(y),
            r: union_of(r),
            n: union_of(n),
        }
    }

    /// `getAsyncFromSyncIterationTypes`
    fn async_from_sync(&mut self, types: Iter3, error_node: Option<FileSpan>) -> Iter3 {
        let any = Some(TypeId::ANY);
        if !types.has_types() || (types.y == any && types.r == any && types.n == any) {
            return types;
        }
        // "if we're requesting diagnostics, report errors for a missing `Awaited<T>`."
        if error_node.is_some() {
            self.get_global_type_alias_symbol(known::Awaited, 1, true);
        }
        // tsgo passes no message, and panics for a type that has a callable `then` and isn't a
        // promise. The message is that of `resolveIterationType`.
        let error = error_node.map(|error_node| (error_node, 1320));
        let y = types.y.and_then(|y| self.awaited_type_ex(y, error));
        let r = types.r.and_then(|r| self.awaited_type_ex(r, error));
        let (y, r) = (y.unwrap_or(TypeId::ANY), r.unwrap_or(TypeId::ANY));
        Iter3 {
            y: Some(y),
            r: Some(r),
            n: types.n,
        }
    }

    /// `getIterationTypesOfIterableSlow`
    fn iterable_types_slow(
        &mut self,
        ty: TypeId,
        protocol: IterationProtocol,
        error_node: Option<FileSpan>,
        diagnostic_output: &mut Vec<Reported>,
    ) -> Iter3 {
        // `getPropertyNameForKnownSymbolName`
        let name = protocol.method_name();
        let Some((method, false)) = self.declared_property(ty, name) else {
            return Iter3::default();
        };
        if self.is_any(method) {
            return Iter3::any(method);
        }
        // The intersection of the return types of its call signatures that accept zero arguments.
        let mut iterators = Vec::new();
        let all_signatures = self.signatures(method, SignatureKind::Call);
        for &sig in &all_signatures {
            let params = self.sig_params_with_first(sig, 0);
            if self.min_argument_count_for(Some(sig), &params) == 0 {
                iterators.push(self.sig_return(sig));
            }
        }
        if iterators.is_empty() {
            let iterable = match protocol {
                IterationProtocol::Async => known::AsyncIterable,
                IterationProtocol::Sync => known::Iterable,
            };
            // `getGlobalIterableTypeChecked`
            if error_node.is_some()
                && !all_signatures.is_empty()
                && let Some(iterable) = self.global_type_of_arity(iterable, 3)
            {
                let iterable = self.declared_type(iterable);
                let output = Some(diagnostic_output);
                self.check_type_assignable_to_ex(ty, iterable, error_node, None, output);
            }
            return Iter3::default();
        }
        let iterator = self.intersection(&iterators);
        self.iterator_types(iterator, protocol, error_node, Some(diagnostic_output))
    }

    /// `getIterationTypesOfIterator`
    pub(super) fn iterator_types(
        &mut self,
        ty: TypeId,
        protocol: IterationProtocol,
        error_node: Option<FileSpan>,
        mut diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> Iter3 {
        if self.is_any(ty) {
            return Iter3::any(ty);
        }
        let names = global_iterators(protocol);
        let types = self.iteration_types_of_global_reference(ty, names, protocol);
        if types.has_types() {
            return types;
        }
        // `getIterationTypesOfIteratorSlow`
        let all = [
            IteratorMethod::Next,
            IteratorMethod::Return,
            IteratorMethod::Throw,
        ]
        .map(|which| {
            let output = diagnostic_output.as_deref_mut();
            self.iteration_types_of_method(ty, protocol, which, error_node, output)
        });
        self.combine_iteration_types(&all)
    }

    /// `getIterationTypesOfMethod`: the iteration types implied by the `next`, `return` or `throw`
    /// method of the iterator `ty`.
    fn iteration_types_of_method(
        &mut self,
        ty: TypeId,
        protocol: IterationProtocol,
        which: IteratorMethod,
        error_node: Option<FileSpan>,
        diagnostic_output: Option<&mut Vec<Reported>>,
    ) -> Iter3 {
        let is_next = which == IteratorMethod::Next;
        let name = match which {
            IteratorMethod::Next => known::next,
            IteratorMethod::Return => self.atoms().intern(b"return"),
            IteratorMethod::Throw => self.atoms().intern(b"throw"),
        };
        let found = self.declared_property(ty, name);
        // `return` and `throw` may be missing.
        if found.is_none() && !is_next {
            return Iter3::default();
        }
        let mut method = TypeId::NEVER;
        if let Some((declared, is_optional)) = found
            && !(is_next && is_optional)
        {
            // `TypeFactsNEUndefinedOrNull`
            method = if is_next {
                declared
            } else {
                self.filter(declared, |c, m| !c.is_nullish(m))
            };
            if self.is_any(method) {
                return Iter3::any(method);
            }
        }
        let signatures = self.signatures(method, SignatureKind::Call);
        if signatures.is_empty() {
            if let Some(error_node) = error_node {
                let code = match (is_next, protocol) {
                    (true, IterationProtocol::Sync) => 2489,
                    (true, IterationProtocol::Async) => 2519,
                    (false, IterationProtocol::Sync) => 2767,
                    (false, IterationProtocol::Async) => 2768,
                };
                let diagnostic = self.new_diagnostic(error_node, code, &[Arg::Atom(name)]);
                self.report_diagnostic(diagnostic, diagnostic_output);
            }
            return Iter3::default();
        }
        // The method of that name declared by the global `Generator` or `Iterator` itself uses
        // their type arguments, which don't include the `undefined` of an optional parameter.
        if let TypeData::Fns { decls, mapper } = self.data(method)
            && let [(of, func)] = decls[..]
            && let FnOwner::Member(member) = self.bound(of).fns[func.idx()].owner
            && let crate::bind::MemberOwner::Interface(interface) =
                self.bound(of).member_owner[member.idx()]
            && self.hir(of)[member].key.name() == Some(name)
        {
            let mapper = *mapper;
            let owner = self
                .files()
                .sym(of, self.bound(of).interface_symbol[interface.idx()]);
            let (generator, iterator) = match protocol {
                IterationProtocol::Async => (known::AsyncGenerator, known::AsyncIterator),
                IterationProtocol::Sync => (known::Generator, known::Iterator),
            };
            // A method's mapper maps the type parameters of its enclosing declaration.
            let own = self.hir(of)[interface].type_params;
            if own.len() == 3
                && (self.global_type_of_arity(generator, 3) == Some(owner)
                    || self.global_type_of_arity(iterator, 3) == Some(owner))
            {
                let (y, r, n) = (
                    self.type_param(of, own.at(0)),
                    self.type_param(of, own.at(1)),
                    self.type_param(of, own.at(2)),
                );
                return Iter3 {
                    y: Some(self.instantiate(y, mapper)),
                    r: Some(self.instantiate(r, mapper)),
                    n: if is_next {
                        Some(self.instantiate(n, mapper))
                    } else {
                        None
                    },
                };
            }
        }
        let (mut parameters, mut results) = (Vec::new(), Vec::new());
        for &sig in &signatures {
            let params = self.sig_params_with_first(sig, 1);
            if which != IteratorMethod::Throw && !params.is_empty() {
                // `getTypeAtPosition`
                parameters.push(self.param_type_at(&params, 0).unwrap_or(TypeId::ANY));
            }
            results.push(self.sig_return(sig));
        }
        // `resolveIterationType`
        let awaiting = error_node.map(|error_node| (error_node, 1320));
        let mut returned = Vec::new();
        let mut next = None;
        if which != IteratorMethod::Throw {
            let parameter = if parameters.is_empty() {
                TypeId::UNKNOWN
            } else {
                self.union(&parameters)
            };
            if is_next {
                // The parameter type of `next` isn't awaited. That of `return` is.
                next = Some(parameter);
            } else {
                returned.push(self.awaited_if_async(protocol, parameter, awaiting));
            }
        }
        let result = self.intersection(&results);
        let result = self.awaited_if_async(protocol, result, awaiting);
        let types = self.iteration_types_of_iterator_result(result);
        let mut yielded = types.y;
        if types.has_types() {
            returned.extend(types.r);
        } else {
            if let Some(error_node) = error_node {
                let code = match protocol {
                    IterationProtocol::Async => 2547,
                    IterationProtocol::Sync => 2490,
                };
                let diagnostic = self.new_diagnostic(error_node, code, &[Arg::Atom(name)]);
                self.report_diagnostic(diagnostic, diagnostic_output);
            }
            yielded = Some(TypeId::ANY);
            returned.push(TypeId::ANY);
        }
        Iter3 {
            y: yielded,
            r: if returned.is_empty() {
                None
            } else {
                Some(self.union(&returned))
            },
            n: next,
        }
    }

    /// `getIterationTypesOfIteratorResult`: the yield and return types implied by `ty`, the return
    /// type of `next`.
    fn iteration_types_of_iterator_result(&mut self, ty: TypeId) -> Iter3 {
        if self.is_any(ty) {
            return Iter3::any(ty);
        }
        if let Some(name) = self.atoms().lookup(b"IteratorYieldResult")
            && let Some(&[value]) = self.is_global_ref(ty, name, 1)
        {
            return Iter3 {
                y: Some(value),
                ..Iter3::default()
            };
        }
        if let Some(name) = self.atoms().lookup(b"IteratorReturnResult")
            && let Some(&[value]) = self.is_global_ref(ty, name, 1)
        {
            return Iter3 {
                r: Some(value),
                ..Iter3::default()
            };
        }
        let yielded = self.value_of_iterator_results(ty, TypeId::FALSE);
        let returned = self.value_of_iterator_results(ty, TypeId::TRUE);
        if yielded.is_none() && returned.is_none() {
            return Iter3::default();
        }
        // An iterator that returns no value may omit `value` in its final result.
        Iter3 {
            y: yielded,
            r: Some(returned.unwrap_or(TypeId::VOID)),
            n: None,
        }
    }

    /// The `value` type of the members of `ty` whose `done` can be `done`, which is `false` while
    /// iteration continues and `true` at the end (`isIteratorResult`). An omitted `done` counts as
    /// `false`.
    fn value_of_iterator_results(&mut self, ty: TypeId, done: TypeId) -> Option<TypeId> {
        let results = self.filter(ty, |c, m| {
            let declared = c
                .declared_property(m, known::done)
                .map_or(TypeId::FALSE, |found| found.0);
            c.is_assignable(done, declared)
        });
        if results.is_never() {
            None
        } else {
            self.declared_property(results, known::value)
                .map(|found| found.0)
        }
    }
}
