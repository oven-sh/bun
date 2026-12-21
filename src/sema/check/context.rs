//! Contextual typing: the type an expression is expected to have, determined by its syntactic
//! position.

use super::infer::{Inference, Parts};
use super::shape::{IgnoreReturnTypes, IgnoreThisTypes, PartialMatch};
use super::symbols::IterationUse;
use super::*;
use crate::bind::{Decl, FnOwner, Parent, PatParent};
use crate::check::services::SignatureKind;
use crate::check::symbols::IterationProtocol;
use crate::util::SharedSort;
use smallvec::SmallVec;

/// A union's discriminant property names, each with the type of the value given for it.
type Discriminants = SmallVec<[(Atom, TypeId); 8]>;

/// How a union member's property compares with the value given for a discriminant.
#[derive(Copy, Clone, Hash)]
pub(super) enum DiscriminantMatch {
    NoProperty,
    Related,
    Unrelated,
}

impl crate::types::Follow for DiscriminantMatch {
    fn visit<V: crate::types::Visitor>(&self, visitor: &mut V) {
        visitor.plain(self);
    }
}

/// What the first `discriminate_contextual_type` of a union found out about its optional discriminants. A union of props
/// types can have hundreds, and every element omits nearly all of them.
pub(super) struct OptionalDiscriminants<'s> {
    /// The optional discriminants in order, each with its offset in `matches`. Among them, without an offset, are the
    /// names that weren't examined because they were given.
    names: ArenaBox<'s, [(Atom, Option<u32>)]>,
    /// For each optional discriminant and each member of the union, how `undefined` compares, if that was needed.
    matches: ArenaBox<'s, [Option<DiscriminantMatch>]>,
}

crate::types::follow_struct!(OptionalDiscriminants<'_> { names, matches });

/// With fewer property names, nothing is stored about the discrimination of a union.
const MIN_NAMES_TO_STORE: usize = 8;

/// Everything that the result of `discriminate_contextual_type` depends on.
#[derive(Clone, PartialEq, Eq, Hash)]
pub(super) struct DiscriminationKey {
    union: TypeId,
    given: Box<[(Atom, TypeId)]>,
    /// Those of `OptionalDiscriminants::names` that are given, with any value.
    not_omitted: Box<[Atom]>,
}

crate::types::follow_struct!(DiscriminationKey {
    union,
    given,
    not_omitted
});

impl crate::local::MaybeLocal for DiscriminationKey {
    fn is_local(&self) -> bool {
        self.union.is_local() || self.given.is_local() || self.not_omitted.is_local()
    }
}

impl crate::util::Windowed for DiscriminationKey {
    fn window(&self) -> crate::util::Window {
        crate::util::Window::of_hash(self)
    }
}

/// `includePatternInType` of `getTypeFromBindingPattern`: the type is the contextual type of the
/// pattern's initializer.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum IncludePatternInType {
    No,
    Yes,
}

/// `reportErrors`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum ReportErrors {
    No,
    Yes,
}

/// The names of a pattern that `patternForType` finds.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum PatternNames {
    AllKnown,
    /// Some are only known at run time (`ObjectFlagsObjectLiteralPatternWithComputedProperties`).
    SomeComputed,
}

/// `indexOfNode`: returns the index of `e` in `items`, which are in source order.
pub(super) fn index_of_node(hir: &File, items: IdList<ExprId>, e: ExprId) -> Option<usize> {
    let pos = hir[e].pos;
    let (mut low, mut high) = (0, items.len());
    while low < high {
        let middle = low + (high - low) / 2;
        if hir[hir.id_at(items, middle)].pos < pos {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    // Missing nodes have no text, so several items can start at the same position.
    (low..items.len())
        .take_while(|&i| hir[hir.id_at(items, i)].pos == pos)
        .find(|&i| hir.id_at(items, i) == e)
        .or_else(|| hir.ids(items).position(|i| i == e))
}

/// `contextualInfos`
#[derive(Default)]
pub(super) struct PushedContextualTypes {
    infos: Vec<ContextualInfo>,
    /// Among the lowest `examined` entries.
    with_type_variables: SmallVec<[u32; 4]>,
    examined: usize,
    pushed_by_callers: u32,
    /// Indexes into `infos` from `SEARCHED_ONE_BY_ONE` on, lowest first.
    higher: FxHashMap<(FileId, ExprId), SmallVec<[u32; 1]>>,
}

impl PushedContextualTypes {
    const SEARCHED_ONE_BY_ONE: usize = 64;

    #[inline]
    pub(super) fn len(&self) -> usize {
        self.infos.len()
    }

    pub(super) fn is_empty(&self) -> bool {
        self.infos.is_empty()
    }

    #[inline]
    pub(super) fn has_only_caches(&self) -> bool {
        self.pushed_by_callers == 0
    }

    #[inline]
    fn next_unexamined(&self) -> Option<Option<TypeId>> {
        self.infos.get(self.examined).map(|info| info.t)
    }

    #[inline]
    fn examined(&mut self, has_type_variables: bool) {
        if has_type_variables {
            self.with_type_variables.push(self.examined as u32);
        }
        self.examined += 1;
    }

    #[inline]
    fn nodes_with_type_variables(&self, file: FileId) -> SmallVec<[ExprId; 4]> {
        let infos = (self.with_type_variables.iter()).map(|&at| &self.infos[at as usize]);
        let mut nodes = SmallVec::new();
        for info in infos.filter(|info| info.file == file) {
            nodes.push(info.node);
        }
        nodes
    }

    /// True if a type that may contain type variables is pushed for `node`, among the lowest `examined` entries.
    fn has_type_variables(&self, file: FileId, node: ExprId) -> bool {
        let lower = (self.with_type_variables)
            .partition_point(|&at| (at as usize) < Self::SEARCHED_ONE_BY_ONE);
        let is_lower = self.with_type_variables[..lower].iter().any(|&at| {
            let info = &self.infos[at as usize];
            info.file == file && info.node == node
        });
        let mut places = self.higher.get(&(file, node)).into_iter().flatten();
        is_lower || places.any(|at| self.with_type_variables.binary_search(at).is_ok())
    }

    #[inline]
    fn has_node_with_type_variables(&self, file: FileId) -> bool {
        let mut infos = (self.with_type_variables.iter()).map(|&at| &self.infos[at as usize]);
        infos.any(|info| info.file == file)
    }

    #[inline]
    fn push(&mut self, info: ContextualInfo) {
        let at = self.infos.len();
        self.pushed_by_callers += u32::from(!info.is_cache);
        if at >= Self::SEARCHED_ONE_BY_ONE {
            let places = self.higher.entry((info.file, info.node)).or_default();
            places.push(at as u32);
        }
        self.infos.push(info);
    }

    #[inline]
    fn pop(&mut self) {
        let Some(info) = self.infos.pop() else {
            return;
        };
        let at = self.infos.len();
        if self.examined > at {
            self.examined = at;
            if self.with_type_variables.last() == Some(&(at as u32)) {
                self.with_type_variables.pop();
            }
        }
        self.pushed_by_callers -= u32::from(!info.is_cache);
        if at >= Self::SEARCHED_ONE_BY_ONE {
            self.forget_highest_place_of(info);
        }
    }

    fn forget_highest_place_of(&mut self, info: ContextualInfo) {
        let key = (info.file, info.node);
        if let Some(places) = self.higher.get_mut(&key) {
            places.pop();
            if places.is_empty() {
                self.higher.remove(&key);
            }
        }
    }

    #[inline]
    fn find(&self, file: FileId, node: ExprId, include_caches: bool) -> Option<ContextualInfo> {
        let place = self.place_of(file, node, include_caches)?;
        Some(self.infos[place])
    }

    #[inline]
    pub(super) fn place_of(
        &self,
        file: FileId,
        node: ExprId,
        include_caches: bool,
    ) -> Option<usize> {
        let lower = &self.infos[..self.infos.len().min(Self::SEARCHED_ONE_BY_ONE)];
        let found = lower.iter().position(|info| {
            info.file == file && info.node == node && (include_caches || !info.is_cache)
        });
        if found.is_some() || self.infos.len() <= Self::SEARCHED_ONE_BY_ONE {
            return found;
        }
        self.higher_place_of(file, node, include_caches)
    }

    #[cold]
    #[inline(never)]
    fn higher_place_of(&self, file: FileId, node: ExprId, include_caches: bool) -> Option<usize> {
        let mut places = self
            .higher
            .get(&(file, node))?
            .iter()
            .map(|&at| at as usize);
        places.find(|&at| include_caches || !self.infos[at].is_cache)
    }

    #[inline]
    pub(super) fn are_literals_around_pushed(&mut self, place: usize) -> &mut Option<bool> {
        &mut self.infos[place].are_literals_around_pushed
    }
}

impl<'p, 's> Checker<'p, 's> {
    /// `getSpreadIndices`: returns the first and the last spread among `items`, which are the
    /// elements of the array literal or the arguments of the call `owner`.
    pub(super) fn spread_indices(
        &mut self,
        file: FileId,
        owner: ExprId,
        items: IdList<ExprId>,
    ) -> Option<(usize, usize)> {
        let hir = self.hir(file);
        let is_spread = |i: ExprId| matches!(hir[i].kind, ExprKind::Spread(_));
        let find = || {
            let first = hir.ids(items).position(is_spread)?;
            Some((first, hir.ids(items).rposition(is_spread)?))
        };
        if items.len() <= 16 {
            return find();
        }
        *self
            .spread_indices_of_many
            .entry((file, owner))
            .or_insert_with(find)
    }

    /// `getContainingFunctionOrClassStaticBlock`
    #[inline]
    pub fn enclosing_fn_of_expr(&self, file: FileId, e: ExprId) -> Option<FnId> {
        self.enclosing_fn(file, self.bound(file).parent_of_expr(e))
    }

    /// Same for a direct child of `parent`.
    pub fn enclosing_fn(&self, file: FileId, mut parent: Parent) -> Option<FnId> {
        // As in `enclosing_scope_of_expr`.
        const UNCACHED_STEPS: usize = 32;
        let bound = self.bound(file);
        for _ in 0..UNCACHED_STEPS {
            parent = match parent {
                // FOR SPEED: most steps are these two.
                Parent::Expr(e) if e.is_some() => bound.parent_of_expr(e),
                Parent::Stmt(s) if s.is_some() => bound.parent_of_stmt(s),
                Parent::FnBody(f) => return Some(f),
                Parent::ParamDefault(p) => return Some(bound.param_fn[p.idx()]),
                Parent::None | Parent::File => return None,
                _ => self.parent_of_node(file, parent),
            };
        }
        self.enclosing_fn_far_out(file, parent)
    }

    #[cold]
    #[inline(never)]
    fn enclosing_fn_far_out(&self, file: FileId, mut parent: Parent) -> Option<FnId> {
        let bound = self.bound(file);
        let mut passed = Vec::new();
        let func = loop {
            if let Some(at) = super::errors::Passed::of(parent) {
                if let Some(&known) = self.fns_around.borrow().get(&(file, at)) {
                    break known;
                }
                passed.push(at);
            }
            parent = match parent {
                Parent::FnBody(f) => break Some(f),
                Parent::ParamDefault(p) => break Some(bound.param_fn[p.idx()]),
                Parent::None | Parent::File => break None,
                _ => self.parent_of_node(file, parent),
            };
        };
        let mut known = self.fns_around.borrow_mut();
        known.extend(passed.into_iter().map(|at| ((file, at), func)));
        func
    }

    /// Resolves the calls that determine the parameter types of the functions enclosing `e`,
    /// outermost first, so that a query about something inside doesn't become circular through
    /// them.
    pub fn prepare_enclosing(&mut self, file: FileId, e: ExprId) {
        self.prepare_ancestors(file, e);
        self.prepare_context(file, e);
    }

    /// `prepare_parent` for the ancestors of `e`. In the file being checked, `e` and its ancestor
    /// expressions are marked on the way up. A descendant of a marked expression is in the same
    /// function, which has already been through `prepare_outermost_first`.
    fn prepare_ancestors(&mut self, file: FileId, e: ExprId) {
        let bound = self.bound(file);
        if self.prepared_exprs.0 != file {
            if self.task.file != Some(file) {
                return self.prepare_parent(file, bound.parent_of_expr(e));
            }
            self.prepared_exprs = (file, vec![false; self.hir(file).exprs.len()]);
        }
        let mut at = e;
        while !std::mem::replace(&mut self.prepared_exprs.1[at.idx()], true) {
            at = match bound.parent_of_expr(at) {
                Parent::Expr(parent) => parent,
                Parent::Prop(p) => bound.prop_owner[p.idx()],
                parent => return self.prepare_parent(file, parent),
            };
        }
    }

    /// Same for a query about the parameters or the return type of `func`.
    pub fn prepare_fn(&mut self, file: FileId, func: FnId) {
        self.prepare_parent(file, Parent::FnBody(func));
    }

    pub fn prepare_parent(&mut self, file: FileId, parent: Parent) {
        if let Some(func) = self.enclosing_fn(file, parent) {
            self.prepare_outermost_first(file, func);
        }
    }

    /// Prepares the functions enclosing `func` first. If `func` has been through here before, all
    /// of them are already prepared.
    fn prepare_outermost_first(&mut self, file: FileId, func: FnId) {
        // Consecutive queries are about the same function.
        if self.last_prepared == (file, func) || !self.prepared.insert((file, func)) {
            self.last_prepared = (file, func);
            return;
        }
        let info = &self.bound(file).fns[func.idx()];
        let (enclosing, owner) = (info.enclosing, info.owner);
        if enclosing.is_some() {
            self.prepare_outermost_first(file, enclosing);
        }
        if let FnOwner::Expr(owner) = owner {
            self.prepare_context(file, owner);
        }
        self.last_prepared = (file, func);
    }

    /// If `e` is (part of) an argument, resolves the call.
    pub(super) fn prepare_context(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        let bound = self.bound(file);
        let mut at = e;
        for _ in 0..64 {
            match bound.parent_of_expr(at) {
                Parent::Expr(parent) => match hir[parent].kind {
                    ExprKind::Call(c) | ExprKind::New(c) => {
                        if hir[c].callee != at
                            && self.p.calls.get(&self.task, &(file, parent)).is_none()
                            && !self.is_in_flight(Query::Call(file, parent))
                        {
                            // No query is entered on the way up through calls nested in call arguments, so nothing else
                            // checks the stack.
                            if self.is_stack_low() {
                                return;
                            }
                            // The call may itself be an argument, so resolve the outermost enclosing call first. As the
                            // outermost query, `resolved_signature` does that itself. Doing it twice doubles the work
                            // per nesting level if the enclosing calls are non-cacheable.
                            if !self.is_top_level_query() {
                                self.prepare_context(file, parent);
                            }
                            self.resolved_signature(file, parent);
                        }
                        return;
                    }
                    ExprKind::Jsx(_) => {
                        self.prepare_jsx(file, parent);
                        return;
                    }
                    ExprKind::Array(_)
                    | ExprKind::Spread(_)
                    | ExprKind::NonNull(_)
                    | ExprKind::AsConst(_)
                    | ExprKind::Satisfies { .. }
                    | ExprKind::Await(_) => at = parent,
                    ExprKind::Cond { test, .. } if test != at => at = parent,
                    ExprKind::Binary {
                        op: BinOp::Or | BinOp::Nullish | BinOp::And | BinOp::Comma,
                        ..
                    } => at = parent,
                    _ => return,
                },
                Parent::Prop(p) => {
                    let owner = bound.prop_owner[p.idx()];
                    if let ExprKind::Jsx(_) = hir[owner].kind {
                        self.prepare_jsx(file, owner);
                        return;
                    }
                    at = owner;
                }
                Parent::FnBody(f) => match bound.fns[f.idx()].owner {
                    FnOwner::Expr(owner) => at = owner,
                    _ => return,
                },
                Parent::Stmt(s) if matches!(hir[s].kind, StmtKind::Return(_)) => {
                    match self
                        .enclosing_fn(file, Parent::Stmt(s))
                        .map(|f| bound.fns[f.idx()].owner)
                    {
                        Some(FnOwner::Expr(owner)) => at = owner,
                        _ => return,
                    }
                }
                _ => return,
            }
        }
    }

    /// Resolves what the component of the JSX element `e` accepts, after whatever encloses the
    /// element.
    fn prepare_jsx(&mut self, file: FileId, e: ExprId) {
        if self.p.calls.get(&self.task, &(file, e)).is_none()
            && !self.is_in_flight(Query::Call(file, e))
        {
            self.prepare_context(file, e);
            self.resolved_signature(file, e);
        }
    }

    /// `implied_by_pattern`, as the contextual type of the pattern's initializer. Meanwhile, the
    /// pattern's names that its own defaults reference have type `any`, because their types depend
    /// on the initializer.
    pub(super) fn context_implied_by_pattern(
        &mut self,
        file: FileId,
        pat: PatId,
    ) -> Option<TypeId> {
        self.implied_by_pattern(file, pat, IncludePatternInType::Yes, ReportErrors::No)
    }

    /// `getTypeFromBindingPattern(pat, includePatternInType, reportErrors)`. `None` for a plain name.
    pub(super) fn implied_by_pattern(
        &mut self,
        file: FileId,
        pat: PatId,
        for_context: IncludePatternInType,
        report_errors: ReportErrors,
    ) -> Option<TypeId> {
        if for_context == IncludePatternInType::No
            || matches!(
                self.hir(file)[pat].kind,
                PatKind::Missing | PatKind::Ident(_)
            )
        {
            return self.implied_by_pattern_inner(file, pat, for_context, report_errors);
        }
        if self.contextual_binding_patterns.is_empty() {
            self.taints_before_patterns = if self.is_innermost_tainted() {
                u64::MAX
            } else {
                self.taints
            };
        }
        self.contextual_binding_patterns
            .push((file, pat, self.stack.len()));
        let ty = self.implied_by_pattern_inner(file, pat, for_context, report_errors);
        self.contextual_binding_patterns.pop();
        ty
    }

    /// True if `e` references a binding of a pattern whose implied type is in progress, from within
    /// that pattern.
    #[inline]
    pub(super) fn is_reference_within_contextual_pattern(
        &mut self,
        file: FileId,
        e: ExprId,
        sym: Sym,
    ) -> bool {
        !self.contextual_binding_patterns.is_empty()
            && sym.file == file
            && self.is_reference_within_one_of_the_patterns(file, e, sym)
    }

    /// True if the first identifier in `e` is declared in a pattern that contains `e`.
    pub(super) fn refers_to_enclosing_pattern(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if e.is_none() {
            return false;
        }
        let symbol = bound.symbol_of_expr(first_identifier(hir, e));
        if symbol.is_none() {
            return false;
        }
        let Some(&(crate::bind::Decl::Var(declared) | crate::bind::Decl::Param(declared))) =
            bound.symbol(symbol).decls.first()
        else {
            return false;
        };
        let (PatParent::Prop(pattern, _) | PatParent::Elem(pattern, _)) =
            bound.pat_parent[declared.idx()]
        else {
            return false;
        };
        hir.find_ancestor(hir.node(e), |n| n == hir.node(pattern))
            .is_some()
    }

    fn is_reference_within_one_of_the_patterns(
        &mut self,
        file: FileId,
        e: ExprId,
        sym: Sym,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Some(&(crate::bind::Decl::Var(declared) | crate::bind::Decl::Param(declared))) =
            bound.symbol(sym.id).decls.first()
        else {
            return false;
        };
        let (PatParent::Prop(pattern, _) | PatParent::Elem(pattern, _)) =
            bound.pat_parent[declared.idx()]
        else {
            return false;
        };
        let Some(&(_, _, floor)) = self
            .contextual_binding_patterns
            .iter()
            .find(|p| p.0 == file && p.1 == pattern)
        else {
            return false;
        };
        if hir
            .find_ancestor(hir.node(e), |n| n == hir.node(pattern))
            .is_none()
        {
            return false;
        }
        // Results derived from it are only valid while the implied type is in progress, except from
        // the innermost resolution down. tsgo stores `links.resolvedType` and
        // `signature.resolvedReturnType` no matter what's in progress, and reports what it finds.
        let floor = floor.min(self.stack.len());
        let is_stored = |q: &Query| {
            matches!(
                q,
                Query::Pat(..)
                    | Query::ParameterSymbol(..)
                    | Query::Symbol(_)
                    | Query::TypeNode(..)
                    | Query::Return(..)
                    | Query::ReturnAtFirstLook(..)
            )
        };
        let innermost = self.stack[floor..].iter().rposition(is_stored);
        self.mark_tainted_by_pattern_from(innermost.map_or(floor, |at| floor + at + 1));
        self.note_cycle();
        true
    }

    /// `getTypeFromBindingPattern`
    fn implied_by_pattern_inner(
        &mut self,
        file: FileId,
        pat: PatId,
        for_context: IncludePatternInType,
        report_errors: ReportErrors,
    ) -> Option<TypeId> {
        if self.is_stack_low() {
            return Some(TypeId::UNRESOLVED);
        }
        let hir = self.hir(file);
        match hir[pat].kind {
            PatKind::Missing | PatKind::Ident(_) => None,
            // `getTypeFromArrayBindingPattern`
            PatKind::Array(elems) => {
                let rest_element = elems.iter().next_back().filter(|&e| hir[e].is_rest);
                if elems.is_empty() || (elems.len() == 1 && rest_element.is_some()) {
                    if self.p.files.options.target == crate::resolve::ScriptTarget::ES5 {
                        return Some(self.array_of(TypeId::ANY));
                    }
                    // `createIterableType`, `getGlobalIterableTypeChecked`
                    return Some(self.global_ref_checked(
                        known::Iterable,
                        &[TypeId::ANY, TypeId::VOID, TypeId::UNDEFINED],
                    ));
                }
                let min_length = elems
                    .iter()
                    .rposition(|e| {
                        !(Some(e) == rest_element
                            || matches!(hir[hir[e].pat].kind, PatKind::Missing)
                            || hir[e].default.is_some())
                    })
                    .map_or(0, |last| last + 1);
                let mut types = Vec::with_capacity(elems.len());
                let mut flags = Vec::with_capacity(elems.len());
                for (i, e) in elems.iter().enumerate() {
                    let elem = &hir[e];
                    types.push(if matches!(hir[elem.pat].kind, PatKind::Missing) {
                        TypeId::ANY
                    } else {
                        self.type_from_binding_element(
                            file,
                            elem.pat,
                            elem.default,
                            for_context,
                            report_errors,
                        )
                    });
                    flags.push(if Some(e) == rest_element {
                        ElemFlags::REST
                    } else if i >= min_length {
                        ElemFlags::OPTIONAL
                    } else {
                        ElemFlags::REQUIRED
                    });
                }
                let result = self.tuple(&types, &flags, false);
                if for_context == IncludePatternInType::No {
                    return Some(result);
                }
                // `cloneTypeReference`, `patternForType`
                Some(self.types().intern_key_with(
                    TypeKey::Data(self.data(result)),
                    &ProvenanceKey {
                        alias: None,
                        origin: OriginKey::None,
                        is_enum: false,
                        stored_under: None,
                        array_clone: ArrayClone::OfPattern,
                        has_other_instantiation: false,
                    },
                ))
            }
            // `getTypeFromObjectBindingPattern`
            PatKind::Object(props) => {
                let mut shape = Shape::new_in(self.arena);
                let mut has_computed_names = false;
                // Maps a name to its property's index in `shape.props`, if the pattern has many
                // properties.
                let has_many = props.len() > 16;
                let mut prop_indexes: FxHashMap<Atom, usize> = FxHashMap::default();
                for p in props.iter() {
                    let prop = &hir[p];
                    if prop.is_rest {
                        shape
                            .index
                            .push(IndexInfo::new(TypeId::STRING, TypeId::ANY, false));
                        continue;
                    }
                    // A name that's only known at run time is omitted, and so is a private name,
                    // whose `getLiteralTypeFromPropertyName` is `never`.
                    let name = match prop.key {
                        PropKey::Private(_) => None,
                        key => self.member_name(file, key),
                    };
                    let Some(name) = name else {
                        has_computed_names = true;
                        continue;
                    };
                    let ty = self.type_from_binding_element(
                        file,
                        prop.value,
                        prop.default,
                        for_context,
                        report_errors,
                    );
                    let flags = if prop.default.is_some() {
                        PropFlags::OPTIONAL
                    } else {
                        PropFlags::empty()
                    };
                    // The last of two with the same name wins.
                    let implied = Prop {
                        name,
                        flags,
                        source: PropSource::Type(ty),
                        mapper: MapperId::IDENTITY,
                        name_type: TypeId::UNRESOLVED,
                    };
                    let earlier = if has_many {
                        prop_indexes.get(&name).copied()
                    } else {
                        shape.props.iter().position(|p| p.name == name)
                    };
                    match earlier {
                        Some(earlier) => shape.props[earlier] = implied,
                        None => {
                            if has_many {
                                prop_indexes.insert(name, shape.props.len());
                            }
                            shape.props.push(implied);
                        }
                    }
                }
                // `getNamedMembers`: members without a declaration are ordered by name.
                let atoms = &self.atoms();
                shape
                    .props
                    .shared_sort_by_as_go(|a, b| atoms.bytes(a.name).cmp(atoms.bytes(b.name)));
                // `patternForType`
                if for_context == IncludePatternInType::Yes {
                    shape.literal = if has_computed_names {
                        Literalness::PatternWithComputedNames
                    } else {
                        Literalness::Pattern
                    };
                } else {
                    // `ObjectFlagsObjectLiteral`, not fresh.
                    (shape.literal, shape.is_regular) = (Literalness::Literal, true);
                }
                shape.has_no_instantiable_symbol = true;
                shape.pattern_at = Some((file, hir[pat].pos));
                Some(self.synth(shape))
            }
        }
    }

    /// `getTypeFromBindingElement` for the element of a pattern that binds `pat` and has the
    /// initializer `default`.
    pub(super) fn type_from_binding_element(
        &mut self,
        file: FileId,
        pat: PatId,
        default: ExprId,
        for_context: IncludePatternInType,
        report_errors: ReportErrors,
    ) -> TypeId {
        if default.is_some() {
            let contextual_type = self
                .context_implied_by_pattern(file, pat)
                .unwrap_or(TypeId::UNKNOWN);
            // `checkDeclarationInitializer(element, CheckModeNormal, contextualType)`
            let root = root_declaration(self.bound(file), pat);
            let ty = match self.quick_type_of_expr(file, default) {
                Some(quick) => quick,
                None => {
                    if let PatParent::Param(root) = root {
                        self.note_checked_with_contextual_type(file, root, default);
                    }
                    self.check_expression_with_contextual_type(
                        file,
                        default,
                        contextual_type,
                        None,
                        CheckMode::empty(),
                    )
                }
            };
            let ty = match root {
                PatParent::Param(_) => self.padded_for_pattern(file, pat, ty),
                _ => ty,
            };
            let ty = self.get_widened_literal_type_for_initializer(file, pat, ty);
            return self.optional(ty);
        }
        if let Some(implied) = self.implied_by_pattern(file, pat, for_context, report_errors) {
            return implied;
        }
        if report_errors == ReportErrors::Yes
            && !self.declaration_belongs_to_private_ambient_member(file, pat)
        {
            self.report_implicit_any_of_name(file, pat, TypeId::ANY);
        }
        if for_context == IncludePatternInType::Yes {
            TypeId::NON_INFERRABLE_ANY
        } else {
            TypeId::ANY
        }
    }

    /// `patternForType`, as `checkObjectLiteral` queries it. Returns `Some` if `ty` was created
    /// from an object pattern as the contextual type of its initializer, or is the type of an
    /// object literal that's an assignment target.
    pub(super) fn pattern_of_type(&mut self, ty: TypeId) -> Option<PatternNames> {
        let (file, e) = match *self.data(ty) {
            TypeData::Synth(ref shape) => match shape.literal {
                Literalness::Pattern => return Some(PatternNames::AllKnown),
                Literalness::PatternWithComputedNames => return Some(PatternNames::SomeComputed),
                // `object_literal_with_shape`
                Literalness::Literal | Literalness::Partial => {
                    let (file, _, e) = shape.symbol_declared_at?;
                    (file, e)
                }
                _ => return None,
            },
            TypeData::Anon {
                origin: Origin::ObjectLiteral(file, e, ..),
                ..
            } => (file, e),
            _ => return None,
        };
        if e.is_none() || !self.is_assignment_target(file, e) {
            return None;
        }
        let hir = self.hir(file);
        let ExprKind::Object(props) = hir[e].kind else {
            return None;
        };
        let keys = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
        let mut names = PatternNames::AllKnown;
        for p in props.iter() {
            if let PropKey::Computed(k) = hir[p].key
                && self.member_name(file, hir[p].key).is_none()
            {
                let key = self.type_of_expr(file, k);
                if self.is_assignable(key, keys) {
                    names = PatternNames::SomeComputed;
                }
            }
        }
        Some(names)
    }

    /// `patternForType[t] != nil`
    fn is_expected_by_pattern(&mut self, t: TypeId) -> bool {
        self.types().is_array_pattern(t) || self.pattern_of_type(t).is_some()
    }

    fn type_implied_by_pattern_with_elements(
        &mut self,
        file: FileId,
        pat: PatId,
    ) -> Option<TypeId> {
        match self.hir(file)[pat].kind {
            PatKind::Array(elems) if elems.is_empty() => None,
            PatKind::Object(props) if props.is_empty() => None,
            _ => self.context_implied_by_pattern(file, pat),
        }
    }

    /// `pushCachedContextualType`
    pub(super) fn push_cached_contextual_type(&mut self, file: FileId, node: ExprId) {
        let t = self.contextual_type(file, node, ContextFlags::empty());
        // `isConstContext` also requests the contextual type of the parentheses around `node`. No type is cached for those, so
        // what it depends on is checked again, even if `node` is already being checked further down the stack.
        // But `checkExpressionWithContextualType` pushes a type for the parentheses.
        if is_parenthesized(self.hir(file), node)
            && self.find_contextual_node(file, node, true).is_some()
            && self.find_contextual_node(file, node, false).is_none()
        {
            cold_path();
            self.contextual_type_from_parent(file, node, ContextFlags::empty());
        }
        self.push_contextual_type(file, node, t, true);
    }

    /// `pushContextualType`
    #[inline]
    pub(super) fn push_contextual_type(
        &mut self,
        file: FileId,
        node: ExprId,
        t: Option<TypeId>,
        is_cache: bool,
    ) {
        self.contextual.push(ContextualInfo {
            file,
            node,
            t,
            is_cache,
            are_literals_around_pushed: None,
        });
    }

    /// True if `node` is one of `pushed_with_type_variables`, after `has_pushed_with_type_variables`.
    pub(super) fn is_pushed_with_type_variables(&self, file: FileId, node: ExprId) -> bool {
        self.contextual.has_type_variables(file, node)
    }

    /// The nodes of `file` with a pushed type that may contain type variables.
    pub(super) fn pushed_with_type_variables(&mut self, file: FileId) -> SmallVec<[ExprId; 4]> {
        self.examine_pushed_contextual_types();
        self.contextual.nodes_with_type_variables(file)
    }

    #[inline]
    pub(super) fn has_pushed_with_type_variables(&mut self, file: FileId) -> bool {
        self.examine_pushed_contextual_types();
        self.contextual.has_node_with_type_variables(file)
    }

    #[inline]
    fn examine_pushed_contextual_types(&mut self) {
        while let Some(t) = self.contextual.next_unexamined() {
            let has_type_variables = t.is_some_and(|t| self.has_type_variables(t));
            self.contextual.examined(has_type_variables);
        }
    }

    /// `popContextualType`
    #[inline]
    pub(super) fn pop_contextual_type(&mut self) {
        self.contextual.pop();
    }

    /// `findContextualNode`. A node that's checked again while it's being checked has several
    /// entries. The search starts at the one pushed first.
    #[inline]
    pub(super) fn find_contextual_node(
        &self,
        file: FileId,
        node: ExprId,
        include_caches: bool,
    ) -> Option<ContextualInfo> {
        self.contextual.find(file, node, include_caches)
    }

    /// `getContextualType`
    #[inline]
    pub(super) fn contextual_type(
        &mut self,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let ty = self.contextual_type_or_unresolved(file, e, context_flags)?;
        (ty != TypeId::UNRESOLVED).then_some(ty)
    }

    /// Same, but `UNRESOLVED` where what says it is being resolved.
    pub(super) fn contextual_type_or_unresolved(
        &mut self,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        // `getContextualType`: a node inside a `with` statement has no contextual type.
        if !hir.with_bodies.is_empty() && hir.is_in_with(hir[e].pos) {
            return None;
        }
        // "Cached contextual types are obtained with no ContextFlags, so we can only consult them
        // for requests with no ContextFlags."
        if let Some(info) = self.find_contextual_node(file, e, context_flags.is_empty()) {
            return info.t;
        }
        self.contextual_type_from_parent(file, e, context_flags)
    }

    /// `getContextualTypeForDecorator`
    fn type_of_decorator(&mut self, file: FileId, decorated: DecoratorOwner) -> Option<TypeId> {
        let sig = self.decorator_call_signature(file, decorated)?;
        Some(self.type_of_signature(sig, SignatureKind::Call))
    }

    #[inline(never)]
    fn contextual_type_from_parent(
        &mut self,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        if !bun_core::StackCheck::init().is_safe_to_recurse() && self.is_stack_low() {
            return None;
        }
        let hir = self.hir(file);
        let bound = self.bound(file);
        // `getContextualType` has no case for a TypeQuery or QualifiedName parent. The binder
        // parents the operand of a `typeof` type to the enclosing function or property only so that
        // `this` resolves.
        if !bound.type_query_operands.is_empty() && bound.is_in_type_query(e) {
            return None;
        }
        match bound.parent_of_expr(e) {
            Parent::VarInit(d) => {
                let decl = &hir[d];
                if decl.ty.is_some() {
                    return Some(self.type_from_node(file, decl.ty));
                }
                if context_flags.contains(ContextFlags::SKIP_BINDING_PATTERNS) {
                    return None;
                }
                self.type_implied_by_pattern_with_elements(file, decl.pat)
            }
            Parent::ParamDefault(p) => {
                if hir[p].ty.is_some() {
                    return Some(self.type_from_node(file, hir[p].ty));
                }
                let func = bound.param_fn[p.idx()];
                match self.contextual_param_type(
                    file,
                    func,
                    (p.0 - hir[func].params.start) as usize,
                ) {
                    Some(ty) => Some(ty),
                    None if context_flags.contains(ContextFlags::SKIP_BINDING_PATTERNS) => None,
                    None => self.type_implied_by_pattern_with_elements(file, hir[p].pat),
                }
            }
            Parent::MemberInit(m) => {
                if hir[m].ty.is_some() {
                    return Some(self.type_from_node(file, hir[m].ty));
                }
                // `getContextualTypeForStaticPropertyDeclaration`
                if hir[m].flags.contains(Flags::STATIC)
                    && let crate::bind::MemberOwner::Class(c) = bound.member_owner[m.idx()]
                    && let crate::bind::ClassOwner::Expr(class) = bound.class_owner[c.idx()]
                {
                    let expected = self.contextual_type(file, class, context_flags)?;
                    // The class's own type may still be in progress.
                    let symbol = self.symbol_of_type(expected);
                    if symbol.and_then(|it| it.as_binder_symbol()) == Some(self.class_sym(file, c))
                    {
                        return None;
                    }
                    let name = self.declared_member_name(file, hir[m].key)?;
                    return self.contextual_property(expected, name);
                }
                None
            }
            Parent::FnBody(f) => self.contextual_return_type(file, f, context_flags),
            Parent::Stmt(s) => match hir[s].kind {
                StmtKind::Return(_) => {
                    let f = self.enclosing_fn(file, Parent::Stmt(s))?;
                    self.contextual_return_type(file, f, context_flags)
                }
                // `tryGetTypeFromTypeNode(parent)`
                StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => {
                    let annotation = hir.jsdoc_type(JsDocTypeOwner::Export(s));
                    annotation
                        .is_some()
                        .then(|| self.type_from_node(file, annotation))
                }
                _ => None,
            },
            Parent::Prop(p) => {
                // `getContextualTypeForObjectLiteralElement`: `element.Type()`
                if !hir.jsdoc_types.is_empty() {
                    let annotation = hir.jsdoc_type(JsDocTypeOwner::Prop(p));
                    if annotation.is_some() {
                        return Some(self.type_from_node(file, annotation));
                    }
                }
                let owner = bound.prop_owner[p.idx()];
                let prop = &hir[p];
                if let ExprKind::Jsx(_) = hir[owner].kind {
                    if prop.kind == PropKind::Spread {
                        return self.contextual_jsx_element_attributes_type(file, owner);
                    }
                    let props = self.apparent_type_of_contextual_type_of_jsx_attributes(
                        file,
                        owner,
                        context_flags,
                    )?;
                    let name = self.member_name(file, prop.key)?;
                    return self.contextual_property_of_value(file, e, props, name, None);
                }
                // A spread expression's contextual type is the literal's, unmodified, so a type
                // parameter stays a type parameter.
                if prop.kind == PropKind::Spread {
                    return self.contextual_type(file, owner, context_flags);
                }
                let context = self.context_of_object_literal_member(file, owner, context_flags)?;
                let name_expression = match prop.key {
                    PropKey::Computed(k) if is_dynamic_name(hir, k) => k,
                    // `symbol.Name`, as the binder has it. A missing name is the empty string.
                    key => {
                        return match self.declared_member_name(file, key) {
                            Some(name) => {
                                self.contextual_property_of_value(file, e, context, name, None)
                            }
                            None => self.contextual_index(context, TypeId::STRING),
                        };
                    }
                };
                let expr_type = self.type_of_expr(file, name_expression);
                let name_type = self.regular(expr_type);
                if let Some(name) = self.member_name(file, prop.key) {
                    // `hasLateBindableName`: `[zero]` is a number.
                    if is_entity_name_expression(hir, name_expression) {
                        let name_type = Some(name_type);
                        return self
                            .contextual_property_of_value(file, e, context, name, name_type);
                    }
                    let found = self.contextual_property_of_value(file, e, context, name, None);
                    if found.is_some() {
                        return found;
                    }
                }
                // `getLiteralTypeFromPropertyName`
                self.contextual_index(
                    context,
                    if name_type == TypeId::UNRESOLVED {
                        TypeId::STRING
                    } else {
                        name_type
                    },
                )
            }
            Parent::Expr(parent) => self.contextual_type_in_expr(file, e, parent, context_flags),
            Parent::ClassDecorator(c) => self.type_of_decorator(file, DecoratorOwner::Class(c)),
            Parent::MemberDecorator(m) => self.type_of_decorator(file, DecoratorOwner::Member(m)),
            Parent::ParamDecorator(p) => self.type_of_decorator(file, DecoratorOwner::Param(p)),
            Parent::PatPropDefault(p) => {
                self.contextual_type_for_default_of_element(file, hir[p].value, context_flags)
            }
            Parent::PatElemDefault(p) => {
                self.contextual_type_for_default_of_element(file, hir[p].pat, context_flags)
            }
            _ => None,
        }
    }

    /// `getContextualTypeForInitializerExpression` for the default of `pat`, an element of a
    /// pattern.
    fn contextual_type_for_default_of_element(
        &mut self,
        file: FileId,
        pat: PatId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        match self.contextual_type_for_binding_element(file, pat) {
            Some(ty) => Some(ty),
            None if context_flags.contains(ContextFlags::SKIP_BINDING_PATTERNS) => None,
            None => self.type_implied_by_pattern_with_elements(file, pat),
        }
    }

    /// `getContextualTypeForBindingElement`: the type of the value that the default of `pat`, an
    /// element of a pattern, replaces.
    fn contextual_type_for_binding_element(&mut self, file: FileId, pat: PatId) -> Option<TypeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (parent, key_or_index) = match bound.pat_parent[pat.idx()] {
            PatParent::Prop(parent, prop) if !hir[prop].is_rest => {
                // `IsComputedNonLiteralName`: a name that has to be evaluated isn't looked up.
                if let PropKey::Computed(k) = hir[prop].key
                    && !is_string_or_numeric_literal_like(hir, k)
                {
                    return None;
                }
                (parent, Ok(hir[prop].key))
            }
            PatParent::Elem(parent, elem) if !hir[elem].is_rest => {
                let PatKind::Array(elems) = hir[parent].kind else {
                    return None;
                };
                // A pattern in place of a name provides its own implied type.
                if !matches!(hir[pat].kind, PatKind::Ident(_)) {
                    return None;
                }
                (parent, Err((elem.0 - elems.start) as usize))
            }
            _ => return None,
        };
        let parent_ty = match bound.pat_parent[parent.idx()] {
            PatParent::Var(d) if hir[d].ty.is_some() => self.type_from_node(file, hir[d].ty),
            PatParent::Var(d) if hir[d].init.is_some() => {
                self.check_declaration_initializer(file, parent, hir[d].init, false)?
            }
            PatParent::Param(p) if hir[p].ty.is_some() => self.type_from_node(file, hir[p].ty),
            PatParent::Param(p) => {
                let func = bound.param_fn[p.idx()];
                match self.contextual_param_type(
                    file,
                    func,
                    (p.0 - hir[func].params.start) as usize,
                ) {
                    Some(ty) => ty,
                    None if hir[p].default.is_some() => {
                        self.check_declaration_initializer(file, parent, hir[p].default, true)?
                    }
                    None => return None,
                }
            }
            PatParent::Prop(..) | PatParent::Elem(..) => {
                self.contextual_type_for_binding_element(file, parent)?
            }
            _ => return None,
        };
        match key_or_index {
            Ok(key) => {
                let name = self.member_name(file, key)?;
                self.type_of_property_of_type(parent_ty, name)
            }
            Err(index) => self.contextual_element_at(parent_ty, index, None, None, None),
        }
    }

    /// `checkDeclarationInitializer(parent, CheckModeNormal, nil)` for `getContextualTypeForBindingElement`: `parent`
    /// is the variable, or the parameter if `is_parameter`, whose name is the pattern `name`. For `None`, see
    /// `check_initializer_cached`.
    fn check_declaration_initializer(
        &mut self,
        file: FileId,
        name: PatId,
        initializer: ExprId,
        is_parameter: bool,
    ) -> Option<TypeId> {
        let ty = self.check_initializer_cached(file, initializer)?;
        Some(if is_parameter {
            self.padded_for_pattern(file, name, ty)
        } else {
            ty
        })
    }

    /// `getQuickTypeOfExpression`, then `checkExpressionCached`. The latter has no re-entrancy guard, so an initializer
    /// that's being checked is checked again, until one of the visits returns and assigns `links.resolvedType`.
    ///
    /// A function whose first check (`NodeCheckFlagsContextChecked`) leads here starts a visit, which skips that
    /// function and reaches the next one. So there are as many nested visits as there are such functions. tsgo's stack
    /// grows on demand. Here, once half of the stack is in use, a nested visit doesn't start another visit and returns
    /// `None` instead. The caller's result isn't stored, so it asks again from lower on the stack, after
    /// `links.resolvedType` is assigned.
    fn check_initializer_cached(&mut self, file: FileId, initializer: ExprId) -> Option<TypeId> {
        let q = Query::Expr(file, initializer);
        let from = self.resolution_start.min(self.stack.len());
        let Some(outermost) = self.outermost_in_flight(q, from) else {
            let outer = self.suspend_recheck();
            let ty = self.type_of_declaration_initializer(file, initializer);
            self.end_recheck(outer);
            return Some(ty);
        };
        // `type_of_declaration_initializer` would enter the expression again.
        if let Some(quick) = self.quick_type_of_expr(file, initializer) {
            return Some(quick);
        }
        let serial = self.frames[outermost].serial;
        let frames = &self.frames;
        self.initializers_resolved_by_nested_visit
            .retain(|it| frames.get(it.0).is_some_and(|frame| frame.serial == it.1));
        let mut resolved = self.initializers_resolved_by_nested_visit.iter();
        if let Some(&(.., ty)) = resolved.find(|it| it.1 == serial) {
            return Some(ty);
        }
        let innermost = self.innermost_in_flight(q);
        if let Some(innermost) = innermost.filter(|&innermost| innermost != outermost)
            && self.is_half_of_stack_in_use()
        {
            // A visit's frames don't store anything, up to the first frame that isn't rechecked.
            let is_stored = |in_flight: &Query| match *in_flight {
                Query::LiteralProp(..) => false,
                Query::Expr(of, e) => matches!(
                    self.hir(of)[e].kind,
                    ExprKind::Ident(_)
                        | ExprKind::This
                        | ExprKind::Dot { .. }
                        | ExprKind::Index { .. }
                ),
                _ => true,
            };
            let stored = self.stack[innermost + 1..].iter().position(is_stored);
            let top = (self.stack.len() - 1).max(innermost + 1);
            self.bailed_out_from(stored.map_or(top, |above| innermost + 1 + above));
            return None;
        }
        // Results rechecked under a pushed contextual type aren't valid for this recheck, which has
        // nothing pushed, and vice versa.
        let found_outside = self.set_rechecked_aside();
        let outer = self.begin_recheck();
        let ty = self.check_expression_ex(file, initializer, CheckMode::empty());
        self.end_recheck(outer);
        self.restore_rechecked(found_outside);
        // Of two nested visits, the outer one assigns last. A visit that was rejected assigns
        // nothing.
        if ty != TypeId::UNRESOLVED {
            match self
                .initializers_resolved_by_nested_visit
                .iter_mut()
                .find(|it| it.1 == serial)
            {
                Some(it) => it.2 = ty,
                None => self
                    .initializers_resolved_by_nested_visit
                    .push((outermost, serial, ty)),
            }
        }
        Some(ty)
    }

    /// `contextual_property` for the property's value `e`. A literal or a function is queried again
    /// for everything nested in it, so its result is cached if it's final.
    fn contextual_property_of_value(
        &mut self,
        file: FileId,
        e: ExprId,
        context: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        if !matches!(
            self.hir(file)[e].kind,
            ExprKind::Object(_) | ExprKind::Array(_) | ExprKind::Fn(_)
        ) || !self.contextual_binding_patterns.is_empty()
        {
            return self.contextual_property_ex(context, name, name_type);
        }
        let key = (context, name, name_type);
        if let Some(&found) = self.contextual_properties.get(&key) {
            return found;
        }
        let before = self.non_cacheable_mark();
        let found = self.contextual_property_ex(context, name, name_type);
        if self.is_cacheable_since(before) {
            self.contextual_properties.insert(key, found);
        }
        found
    }

    /// `getTypeOfPropertyOfContextualType`
    pub(super) fn contextual_property(&mut self, context: TypeId, name: Atom) -> Option<TypeId> {
        self.contextual_property_ex(context, name, None)
    }

    /// `getTypeOfPropertyOfContextualTypeEx`: the type of the property `name` in each member of
    /// `context`. `name_type` is the key type used to look for an index signature, if it isn't the
    /// name.
    fn contextual_property_ex(
        &mut self,
        context: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        // FOR SPEED: with several object types it takes a lookup in each, and a union of types that can be large.
        let has_properties = |&&it: &&TypeId| self.is_kind(it, tf::OBJECT | tf::INTERSECTION);
        if !self.is_union(context)
            || name_type.is_some()
            || self
                .parts(context)
                .iter()
                .rev()
                .filter(has_properties)
                .nth(1)
                .is_none()
            || !self.contextual_binding_patterns.is_empty()
            || !self.has_no_partial_results()
        {
            return self.contextual_property_uncached(context, name, name_type);
        }
        let table = &self.p.contextual_properties_of_unions;
        if let Some(known) = table.get(&self.task, &(context, name)) {
            return known;
        }
        let (found, stored) =
            self.run_undisturbed(|c| c.contextual_property_uncached(context, name, None));
        if let Some(stored) = stored {
            table.insert(&self.task, (context, name), found, stored);
        }
        found
    }

    fn contextual_property_uncached(
        &mut self,
        context: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        // `mapTypeEx`
        if context.is_never() {
            return Some(context);
        }
        let parts = self.parts(context);
        let members_to_search = self.members_to_search_for_context(context, name);
        let mut types = Parts::new();
        match &members_to_search {
            Some(members_to_search) => {
                for at in members_to_search.iter() {
                    if let Some(t) = self.contextual_property_of_member(parts[at], name, name_type)
                    {
                        types.push(t);
                    }
                }
            }
            None => {
                for &part in parts {
                    if let Some(t) = self.contextual_property_of_member(part, name, name_type) {
                        types.push(t);
                    }
                }
            }
        }
        if types.is_empty() {
            None
        } else {
            Some(self.union_unreduced(&types))
        }
    }

    /// The `mapTypeEx` callback in `getTypeOfPropertyOfContextualTypeEx`.
    fn contextual_property_of_member(
        &mut self,
        part: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        if self.is_intersection(part) {
            self.contextual_property_of_intersection(part, name, name_type)
        } else if !self.is_object_type(part) {
            None
        } else if self.is_generic_mapped_without_remapping(part) {
            self.contextual_property_of_generic_mapped(part, name, name_type)
        } else {
            match self.concrete_contextual_property(part, name) {
                Some(declared) => Some(declared),
                None => self.contextual_type_from_index_infos(part, name, name_type),
            }
        }
    }

    /// Same for the intersection `whole`: the declared properties of its members and, only if none
    /// declares it, their index signatures.
    fn contextual_property_of_intersection(
        &mut self,
        whole: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        let TypeData::Intersection(members) = self.data(whole) else {
            return None;
        };
        // `appendContextualPropertyTypeConstituent`: `any` carries no information, and must not
        // absorb the other constituents.
        let reported = |c: &Self, t: TypeId| {
            if c.has_any_flag(t) {
                TypeId::UNKNOWN
            } else {
                t
            }
        };
        let (mut found, mut candidates) = (Parts::new(), Parts::new());
        let mut ignore_index_infos = false;
        for &m in members.iter() {
            if !self.is_object_type(m) {
                continue;
            }
            // A generic mapped type contributes no index signatures.
            if self.is_generic_mapped_without_remapping(m) {
                let property = self.contextual_property_of_generic_mapped(m, name, name_type);
                found.extend(property.map(|t| reported(self, t)));
                continue;
            }
            match self.concrete_contextual_property(m, name) {
                Some(declared) => {
                    ignore_index_infos = true;
                    candidates.clear();
                    found.push(reported(self, declared));
                }
                None if !ignore_index_infos => candidates.push(m),
                None => {}
            }
        }
        for m in candidates {
            let indexed = self.contextual_type_from_index_infos(m, name, name_type);
            found.extend(indexed.map(|t| reported(self, t)));
        }
        match found[..] {
            [] => None,
            [only] => Some(only),
            _ => Some(self.intersection(&found)),
        }
    }

    /// `isGenericMappedType(t) && getMappedTypeNameTypeKind(t) != MappedTypeNameTypeKindRemapping`
    fn is_generic_mapped_without_remapping(&mut self, t: TypeId) -> bool {
        if !self.is_mapped_type(t) || !self.is_generic(t) {
            return false;
        }
        match self.mapped_name_type(t) {
            // An `as` clause that yields the key or `never` only filters keys.
            Some(renamed) => {
                let key = self.mapped_type_param(t);
                self.is_assignable(renamed, key)
            }
            None => true,
        }
    }

    /// `getIndexedMappedTypeSubstitutedTypeOfContextualType`: the property type a generic mapped
    /// type produces for the key `name`.
    fn contextual_property_of_generic_mapped(
        &mut self,
        t: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        let key = match name_type {
            Some(key) => key,
            // A symbol name represents that symbol.
            None if self.atoms().is_symbol_name(name) => self.key_type_of_name(name)?,
            None => self.string_literal(name, false),
        };
        let keys = self.mapped_keys(t);
        if let Some(renamed) = self.mapped_name_type(t)
            && self.is_excluded_mapped_property_name(renamed, key)
        {
            return None;
        }
        if self.is_excluded_mapped_property_name(keys, key) {
            return None;
        }
        // `getBaseConstraintOrType`
        let widest = self.base_constraint_of(keys).unwrap_or(keys);
        if !self.is_assignable(key, widest) {
            return None;
        }
        // `undefined` is preserved where the mapped type makes properties optional.
        self.substitute_indexed_generic_mapped(t, key)
    }

    /// `isExcludedMappedPropertyName`: `K extends X ? never : K` means "not an `X`".
    fn is_excluded_mapped_property_name(&mut self, t: TypeId, key: TypeId) -> bool {
        match self.data(t) {
            TypeData::Cond { .. } => {
                let (check, yes, no) = (
                    self.cond_piece(t, 0),
                    self.cond_piece(t, 2),
                    self.cond_piece(t, 3),
                );
                if !self.reduced(yes).is_never()
                    || self.actual_type_variable(no) != self.actual_type_variable(check)
                {
                    return false;
                }
                let extends = self.cond_piece(t, 1);
                self.is_assignable(key, extends)
            }
            TypeData::Intersection(parts) => parts
                .iter()
                .any(|&p| self.is_excluded_mapped_property_name(p, key)),
            _ => false,
        }
    }

    /// `getTypeOfConcretePropertyOfContextualType`
    fn concrete_contextual_property(&mut self, part: TypeId, name: Atom) -> Option<TypeId> {
        let members = self.members(part)?;
        let (prop, mapper) = self.property_in_type(part, &members, name)?;
        // `isCircularMappedProperty`
        if let PropSource::Mapped(of, ..) = prop.source
            && let containing_type = self.containing_type_of_mapped_prop(of, prop)
            && self.is_resolving(Query::MappedProp(containing_type, prop.name))
        {
            return None;
        }
        let ty = self.type_of_prop(prop, mapper);
        Some(self.remove_missing_type(ty, prop.flags.contains(PropFlags::OPTIONAL)))
    }

    /// `getTypeFromIndexInfosOfContextualType`
    fn contextual_type_from_index_infos(
        &mut self,
        part: TypeId,
        name: Atom,
        name_type: Option<TypeId>,
    ) -> Option<TypeId> {
        // An index past the fixed prefix of a tuple falls in the part covered by its rest element.
        if let TypeData::Tuple { flags, .. } = self.data(part)
            && self.is_numeric_name(name)
            && bun_core::fmt::parse_f64(self.atoms().bytes(name)).is_some_and(|n| n >= 0.0)
        {
            let elems = self.type_arguments(part);
            let fixed = Self::fixed_length(flags);
            if let Some(rest) = self.element_type_of_slice(elems, flags, fixed, 0, true) {
                return Some(rest);
            }
        }
        let members = self.structured_members(part)?;
        let info = match name_type {
            Some(key) => self.applicable_index_info(&members, key),
            // A symbol name uses the index signature for symbols.
            None if self.atoms().is_symbol_name(name) => {
                self.applicable_index_info(&members, TypeId::SYMBOL)
            }
            None => self.applicable_index_info_for_name(&members, name),
        };
        Some(info?.value)
    }

    /// `getApplicableIndexInfo`, member by member, for a name whose type `key` is all that's known.
    fn contextual_index(&mut self, context: TypeId, key: TypeId) -> Option<TypeId> {
        // `mapTypeEx`
        if context.is_never() {
            return Some(context);
        }
        let mut types = Vec::new();
        for &part in self.parts(context) {
            if let Some(members) = self.structured_members(part)
                && let Some(info) = self.applicable_index_info(&members, key)
            {
                types.push(info.value);
            }
        }
        (!types.is_empty()).then(|| self.union_unreduced(&types))
    }

    /// `apparent_type_of_contextual_type` of the object literal `literal`, for one of its members. `checkObjectLiteral`
    /// requests it without flags before it checks a member. So a limit is reported at the literal, and the
    /// instantiations don't count for the member.
    fn context_of_object_literal_member(
        &mut self,
        file: FileId,
        literal: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        // With the inferences made so far, it can be another type.
        let may_differ = !context_flags.is_empty()
            && (self.get_inference_context(file, literal))
                .is_some_and(|level| self.inference_contexts[level].context.is_some());
        if may_differ || !self.is_in_flight(Query::Expr(file, literal)) {
            return self.apparent_type_of_contextual_type(file, literal, context_flags);
        }
        let current = (CurrentNode::Expr(file, literal), self.stack.len());
        let outer_expression = self.expression_without_query.replace(current);
        let count = self.instantiation_count;
        self.restart_instantiation_count();
        let context = self.apparent_type_of_contextual_type(file, literal, context_flags);
        if !self.task.was_discarded() {
            self.instantiation_count = count;
        }
        self.expression_without_query = outer_expression;
        context
    }

    /// `getApparentTypeOfContextualType`
    pub(super) fn apparent_type_of_contextual_type(
        &mut self,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let contextual_type = self.contextual_type(file, e, context_flags)?;
        let apparent = self.apparent_contextual_type(contextual_type, file, e, context_flags)?;
        Some(self.discriminate_by_object_members(file, e, apparent))
    }

    /// Same for the JSX element `e`'s attributes, which aren't a separate node.
    pub(super) fn apparent_type_of_contextual_type_of_jsx_attributes(
        &mut self,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let contextual_type = self.contextual_jsx_element_attributes_type(file, e)?;
        let apparent = self.apparent_contextual_type(contextual_type, file, e, context_flags)?;
        Some(self.discriminate_by_jsx_attributes(file, e, apparent))
    }

    /// `getApparentTypeOfContextualType`, between `getContextualType` and the discrimination.
    fn apparent_contextual_type(
        &mut self,
        contextual_type: TypeId,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let instantiated =
            self.instantiate_contextual_type(contextual_type, file, e, context_flags);
        if context_flags.contains(ContextFlags::NO_CONSTRAINTS)
            && self.is_type_variable(instantiated)
        {
            return None;
        }
        // A type parameter isn't cloned with the signature it belongs to, so the signature's outer
        // type arguments aren't applied to its constraint.
        let is_deferred = tf::INSTANTIABLE_NON_PRIMITIVE | tf::INDEX;
        let sig = if self.maybe_type_of_kind(instantiated, is_deferred) {
            self.get_inference_context(file, e)
                .and_then(|level| self.inference_contexts[level].context.as_ref()?.sig)
        } else {
            None
        };
        let outer_mapper = match sig {
            Some(sig) => self.outer_mapper_of_sig(sig),
            None => MapperId::IDENTITY,
        };
        // FOR SPEED: each of n literals in a list of a union of n object types has that union as its contextual type.
        let is_cached = matches!(self.data(instantiated), TypeData::Union(types) if types.len() > 8)
            && self.has_no_partial_types();
        let key = (instantiated, outer_mapper);
        if is_cached && let Some(known) = (self.p.apparent_contextual_unions).get(&self.task, &key)
        {
            return Some(known);
        }
        let apparent_member = |c: &mut Self, t: TypeId| {
            if c.mapped_origin(t).is_some() {
                return t;
            }
            // `getApparentType`
            let constraint = if c.is_deferred(t) {
                cold_path();
                let constraint = c.base_constraint(t);
                c.with_outer_type_arguments(t, constraint, outer_mapper)
            } else {
                t
            };
            if c.is_intersection(constraint) {
                c.apparent_type_of_intersection_type(constraint, t)
            } else if constraint == t {
                c.apparent_type(t)
            } else {
                let constraint = c.type_with_this_argument(constraint, t);
                c.apparent_type(constraint)
            }
        };
        let compute = |c: &mut Self| c.map_type_unreduced(instantiated, apparent_member);
        if !is_cached {
            return Some(compute(self));
        }
        let (apparent, stored) = self.run_undisturbed(compute);
        if let Some(stored) = stored {
            (self.p.apparent_contextual_unions).insert(&self.task, key, apparent, stored);
        }
        Some(apparent)
    }

    /// `getApparentTypeOfIntersectionType`. `apparent_type` skips it where the members of the
    /// intersection as a whole don't depend on it.
    pub(super) fn apparent_type_of_intersection_type(
        &mut self,
        t: TypeId,
        this_argument: TypeId,
    ) -> TypeId {
        let key = (t, this_argument);
        let cached = match t == this_argument {
            true => self.apparent_types_of_intersections.get(t),
            false => self.apparent_types_with_this_argument.get(&key).copied(),
        };
        if let Some(cached) = cached {
            return cached;
        }
        let before = self.non_cacheable_mark();
        let result = self.type_with_this_argument_ex(t, this_argument, true);
        if before != self.non_cacheable_mark() {
            return result;
        }
        if t == this_argument {
            self.apparent_types_of_intersections.insert(t, result);
        } else {
            (self.apparent_types_with_this_argument).insert(key, result);
        }
        result
    }

    /// `instantiateContextualType`
    pub(super) fn instantiate_contextual_type(
        &mut self,
        contextual_type: TypeId,
        file: FileId,
        e: ExprId,
        context_flags: ContextFlags,
    ) -> TypeId {
        if self.inference_contexts.is_empty()
            || !self.maybe_type_of_kind(contextual_type, tf::INSTANTIABLE)
        {
            return contextual_type;
        }
        let has_content = |c: &Self, ty: TypeId| !c.is_any(ty) && ty != TypeId::UNKNOWN;
        self.get_inference_context(file, e)
            .and_then(|level| {
                self.with_inference_context(level, |c, n| {
                    if context_flags.contains(ContextFlags::SIGNATURE)
                        && c.has_inference_candidates_or_default(n)
                    {
                        let mut mapper_for = |c: &mut Self, t| c.non_fixing_mapper(n, t);
                        let ty = c.instantiate_instantiable_types(contextual_type, &mut mapper_for);
                        if has_content(c, ty) {
                            return ty;
                        }
                    }
                    let ty = c.with_return_context(level, |c, returned| {
                        let mut mapper_for = |c: &mut Self, t| c.fixing_mapper(returned, t);
                        c.instantiate_instantiable_types(contextual_type, &mut mapper_for)
                    });
                    // `never` from `returnMapper` isn't used either. An intersection that only reduces to `never` is.
                    match ty {
                        Some(ty) if has_content(c, ty) && !ty.is_never() => c.without_boolean(ty),
                        _ => contextual_type,
                    }
                })
            })
            .unwrap_or(contextual_type)
    }

    /// `instantiateContextualType(getContextualType(e, ContextFlagsNone), e, ContextFlagsNone)`
    pub(super) fn instantiated_contextual_type(
        &mut self,
        file: FileId,
        e: ExprId,
    ) -> Option<TypeId> {
        let contextual_type = self.contextual_type(file, e, ContextFlags::empty())?;
        Some(self.instantiate_contextual_type(contextual_type, file, e, ContextFlags::empty()))
    }

    /// Takes the context at `level` out of `inference_contexts` while `f` runs. The placeholder
    /// left in its slot has its `returnMapper` and no type parameters. See `with_return_context`.
    /// Returns `None` for `pushInferenceContext(node, nil)`.
    pub(super) fn with_inference_context<R>(
        &mut self,
        level: usize,
        f: impl FnOnce(&mut Self, &mut Inference) -> R,
    ) -> Option<R> {
        let mut context = self.take_inference_context(level)?;
        let result = f(self, &mut context);
        self.put_back_inference_context(level, context);
        Some(result)
    }

    /// `infer` in the context at `level`. It may resolve types that ask for the contextual type of a node under this context.
    /// They see what it has inferred before.
    pub(super) fn infer_in_visible_context(
        &mut self,
        level: usize,
        source: TypeId,
        target: TypeId,
    ) {
        let Some(mut context) = self.take_inference_context(level) else {
            return;
        };
        if let Some(visible) = &mut self.inference_contexts[level].context {
            let return_context = visible.return_context.take();
            **visible = (*context).clone();
            visible.return_context = return_context;
        }
        self.infer(&mut context, source, target, 0);
        self.put_back_inference_context(level, context);
    }

    fn take_inference_context(&mut self, level: usize) -> Option<Box<Inference>> {
        self.inference_contexts[level].context.as_ref()?;
        let mut placeholder = self.spare_inference();
        let context = self.inference_contexts[level].context.as_mut()?;
        placeholder.return_context = context.return_context.take();
        Some(std::mem::replace(context, placeholder))
    }

    fn put_back_inference_context(&mut self, level: usize, mut context: Box<Inference>) {
        let slot = &mut self.inference_contexts[level].context;
        context.return_context = (slot.as_mut()).and_then(|it| it.return_context.take());
        if let Some(mut placeholder) = slot.replace(context) {
            placeholder.reset_to_empty();
            self.spare_inferences.push(placeholder);
        }
    }

    /// Empties `rechecked_exprs` and `rechecked_members`. Returns their contents for `restore_rechecked`.
    pub(super) fn set_rechecked_aside(&mut self) -> Rechecked {
        let (exprs, members) = self.spare_rechecked.pop().unwrap_or_default();
        (
            std::mem::replace(&mut self.rechecked_exprs, exprs),
            std::mem::replace(&mut self.rechecked_members, members),
        )
    }

    /// Discards `rechecked_exprs` and `rechecked_members` and puts back what `set_rechecked_aside` returned.
    pub(super) fn restore_rechecked(&mut self, (exprs, members): Rechecked) {
        let mut exprs = std::mem::replace(&mut self.rechecked_exprs, exprs);
        let mut members = std::mem::replace(&mut self.rechecked_members, members);
        // Clearing a map costs time proportional to its capacity, so large maps are dropped instead.
        if exprs.capacity() + members.capacity() <= 1024 {
            exprs.clear();
            members.clear();
            self.spare_rechecked.push((exprs, members));
        }
    }

    /// Returns an empty context equal to `Inference::for_params(&[], None)`, reusing a spare one if possible.
    pub(super) fn spare_inference(&mut self) -> Box<Inference> {
        (self.spare_inferences.pop()).unwrap_or_else(|| Box::new(Inference::for_params(&[], None)))
    }

    /// Takes the context of `returnMapper` out of the slot at `level` of `inference_contexts` while
    /// `f` runs. Returns `None` if `returnMapper` is nil or is already mapping something.
    pub(super) fn with_return_context<R>(
        &mut self,
        level: usize,
        f: impl FnOnce(&mut Self, &mut Inference) -> R,
    ) -> Option<R> {
        let mut returned = self.take_return_context(level)?;
        let result = f(self, &mut returned);
        self.put_back_return_context(level, returned);
        Some(result)
    }

    fn take_return_context(&mut self, level: usize) -> Option<Box<Inference>> {
        let context = self.inference_contexts[level].context.as_mut()?;
        context.return_context.take()
    }

    fn put_back_return_context(&mut self, level: usize, returned: Box<Inference>) {
        if let Some(context) = &mut self.inference_contexts[level].context {
            context.return_context = Some(returned);
        }
    }

    /// `discriminateContextualTypeByObjectMembers`: narrows the union `context` to the members the
    /// object literal `literal` can match. Returns `context` unchanged if it isn't a union.
    pub(super) fn discriminate_by_object_members(
        &mut self,
        file: FileId,
        literal: ExprId,
        context: TypeId,
    ) -> TypeId {
        let ExprKind::Object(props) = self.hir(file)[literal].kind else {
            return context;
        };
        if !self.is_union(context) {
            return context;
        }
        self.discriminate_once(file, literal, context, |c| {
            c.discriminate_by_members(file, props, context)
        })
    }

    /// `discriminatedContextualTypes`. `literal` is an object literal or a JSX element, and `discriminate` returns what
    /// `discriminate_by_members` does.
    fn discriminate_once(
        &mut self,
        file: FileId,
        literal: ExprId,
        context: TypeId,
        discriminate: impl FnOnce(&mut Self) -> (TypeId, bool),
    ) -> TypeId {
        // While the implied type of a pattern is in progress, its names don't have the types any
        // other caller sees.
        if !self.contextual_binding_patterns.is_empty() {
            return discriminate(self).0;
        }
        // It's requested for every member of the literal, and again for everything nested in them.
        if let Some(&narrowed) = self.discriminated.get(&(file, literal, context)) {
            return narrowed;
        }
        let before = self.non_cacheable_mark();
        let (narrowed, all_values_are_final) = discriminate(self);
        if all_values_are_final && self.is_cacheable_since(before) {
            self.discriminated
                .insert((file, literal, context), narrowed);
        }
        narrowed
    }

    /// Same for a literal's members `props` and a `context` that's a union. Also returns true if
    /// the types of all member values are cached and primitive. A value that may have a generic
    /// signature is rechecked for a call that's being resolved.
    fn discriminate_by_members(
        &mut self,
        file: FileId,
        props: Span<PropId>,
        context: TypeId,
    ) -> (TypeId, bool) {
        let hir = self.hir(file);
        // `getMatchingUnionConstituentForObjectLiteral`
        if let Some((name, constituents)) = self.key_property(context)
            && let Some(p) = props.iter().find(|&p| {
                hir[p].kind == PropKind::Init
                    && hir[p].key.name() == Some(*name)
                    && Self::is_possibly_discriminant_value(hir, hir[p].value)
            })
        {
            let (actual, is_final) = self.context_free_discriminant_type(file, hir[p].value);
            if let Some(&member) = constituents.get(&self.regular(actual))
                && member != TypeId::UNKNOWN
            {
                return (member, is_final);
            }
        }
        // Only names the binder knows count. A computed name is skipped.
        let (mut items, mut given_names) = (Discriminants::new(), SmallVec::<[Atom; 16]>::new());
        let mut all_values_are_final = true;
        for p in props.iter() {
            let prop = &hir[p];
            if prop.kind == PropKind::Spread {
                continue;
            }
            let Some(name) = prop.key.name() else {
                continue;
            };
            given_names.push(name);
            let counts = prop.value.is_some()
                && match prop.kind {
                    PropKind::Init => Self::is_possibly_discriminant_value(hir, prop.value),
                    PropKind::Shorthand => matches!(hir[prop.value].kind, ExprKind::Ident(_)),
                    _ => false,
                };
            if counts && self.is_discriminant_property(context, name) {
                let (actual, is_final) = self.context_free_discriminant_type(file, prop.value);
                all_values_are_final &= is_final;
                items.push((name, actual));
            }
        }
        (
            self.discriminate_contextual_type(context, &items, &given_names),
            all_values_are_final,
        )
    }

    /// True if the types computed since `before` (the value `non_cacheable_mark` returned then) are
    /// what any caller would get at any other time, with no flag raised or query marked in between.
    fn is_cacheable_since(&self, before: (u64, u64)) -> bool {
        self.non_cacheable_mark() == before
            // A result that depends on a call being resolved marks the queries started since the
            // call. If the call is the innermost query there is nothing to mark.
            && !self.is_innermost_tainted()
            && !matches!(self.stack.last(), Some(Query::Call(..)))
            // These are raised for the caller, every time.
            && !self.relation_too_complex
            && self.reliability == 0
            && self.has_no_partial_results()
    }

    /// A computation in progress is silently skipped, or its partial result is used, by any caller that reaches it in
    /// the meantime. True if there's no such computation.
    fn has_no_partial_results(&self) -> bool {
        self.has_no_partial_types()
            && self.constraint_stack.is_empty()
            && self.flow_loops.is_empty()
            && self.reporting_nonexistent.is_empty()
            && self.do_queries_in_progress_allow_caching()
    }

    /// The part of `has_no_partial_results` that's about instantiating, reducing and comparing types.
    pub(super) fn has_no_partial_types(&self) -> bool {
        self.instantiation_depth == 0
            && self.never_in_progress.is_empty()
            && self.variances_in_progress.is_empty()
            && self.awaiting.is_empty()
            && self.reverse_mapped_source_stack.is_empty()
    }

    fn do_queries_in_progress_allow_caching(&self) -> bool {
        let (forbidding, serial) = self.query_that_forbids_caching.get();
        if (self.frames.get(forbidding)).is_some_and(|frame| frame.serial == serial) {
            return false;
        }
        let seen = self.queries_seen_to_allow_caching.get();
        for (at, frame) in self.frames.iter().enumerate().rev() {
            if frame.serial <= seen {
                break;
            }
            if !matches!(
                self.stack[at],
                Query::Expr(..)
                    | Query::Call(..)
                    | Query::LiteralProp(..)
                    | Query::Pat(..)
                    | Query::ParameterSymbol(..)
                    | Query::Symbol(_)
                    | Query::Return(..)
                    | Query::ReturnOfSignature(_)
                    | Query::ReturnAtFirstLook(..)
            ) {
                self.query_that_forbids_caching.set((at, frame.serial));
                return false;
            }
        }
        self.queries_seen_to_allow_caching.set(self.work);
        true
    }

    /// `discriminateContextualTypeByJSXAttributes`: narrows the union `context`, the contextual
    /// type of the attributes of `element`, to the members the attributes can match.
    pub(super) fn discriminate_by_jsx_attributes(
        &mut self,
        file: FileId,
        element: ExprId,
        context: TypeId,
    ) -> TypeId {
        if !self.is_union(context) {
            return context;
        }
        self.discriminate_once(file, element, context, |c| {
            c.discriminate_by_attributes(file, element, context)
        })
    }

    /// `discriminate_by_members` for the attributes of `element`.
    fn discriminate_by_attributes(
        &mut self,
        file: FileId,
        element: ExprId,
        context: TypeId,
    ) -> (TypeId, bool) {
        let hir = self.hir(file);
        let ExprKind::Jsx(j) = hir[element].kind else {
            return (context, false);
        };
        let mut all_values_are_final = true;
        let (mut items, mut given_names) = (Discriminants::new(), SmallVec::<[Atom; 16]>::new());
        for p in hir[j].attrs.iter() {
            let attr = &hir[p];
            if attr.kind == PropKind::Spread {
                continue;
            }
            let Some(name) = attr.key.name() else {
                continue;
            };
            given_names.push(name);
            if (attr.value.is_none() || Self::is_possibly_discriminant_value(hir, attr.value))
                && self.is_discriminant_property(context, name)
            {
                // An attribute without a value is `true`.
                let actual = if attr.value.is_none() {
                    TypeId::TRUE
                } else {
                    let (actual, is_final) = self.context_free_discriminant_type(file, attr.value);
                    all_values_are_final &= is_final;
                    actual
                };
                items.push((name, actual));
            }
        }
        // The children between the tags count as given too.
        if hir
            .ids(hir[j].children)
            .any(|child| !matches!(hir[child].kind, ExprKind::Missing))
            && let super::jsx::JsxName::Name(children) =
                self.jsx_children_property_name(file, hir.node(element))
        {
            given_names.push(children);
        }
        (
            self.discriminate_contextual_type(context, &items, &given_names),
            all_values_are_final,
        )
    }

    /// `isPossiblyDiscriminantValue`: the kinds of expression whose type doesn't depend on their
    /// contextual type.
    fn is_possibly_discriminant_value(hir: &File, e: ExprId) -> bool {
        match hir.checked_kind(e) {
            ExprKind::String(_)
            | ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::Template { .. }
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Null
            | ExprKind::Ident(_) => true,
            ExprKind::Dot { obj, .. } => Self::is_possibly_discriminant_value(hir, obj),
            _ => false,
        }
    }

    /// `getContextFreeTypeOfExpression` for such an expression. Also returns true if the type is
    /// the same for any caller, because it's a literal in the source or it's cached and primitive.
    /// A value that may have a generic signature is rechecked for a call that's being resolved.
    fn context_free_discriminant_type(&mut self, file: FileId, e: ExprId) -> (TypeId, bool) {
        let actual = self.check_expression_with_contextual_type(
            file,
            e,
            TypeId::ANY,
            None,
            CheckMode::SKIP_CONTEXT_SENSITIVE,
        );
        // A literal in the source doesn't depend on the caller.
        let is_final = matches!(
            self.hir(file)[e].kind,
            ExprKind::String(_)
                | ExprKind::Number(_)
                | ExprKind::BigInt(_)
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Null
        ) || self.is_every_type_of_kind(actual, tf::PRIMITIVE)
            && self.cached_type_of_expr(file, e) == Some(actual);
        (actual, is_final)
    }

    /// The second half of the discriminators: discriminates the union `context` by `given`, and then by `undefined` for
    /// each optional discriminant property that isn't in `given_names`.
    fn discriminate_contextual_type(
        &mut self,
        context: TypeId,
        given: &[(Atom, TypeId)],
        given_names: &[Atom],
    ) -> TypeId {
        let is_final = self.contextual_binding_patterns.is_empty() && self.has_no_partial_results();
        let known = match is_final {
            true => self.p.optional_discriminants.get_ref(&self.task, &context),
            false => None,
        };
        // Whether an object is related can depend on the call that's being resolved.
        let is_primitive = |it: &(Atom, TypeId)| self.is_every_type_of_kind(it.1, tf::PRIMITIVE);
        let key = known
            .filter(|it| it.names.len() >= MIN_NAMES_TO_STORE && given.iter().all(is_primitive))
            .map(|known| DiscriminationKey {
                union: context,
                given: given.into(),
                not_omitted: (given_names.iter().copied())
                    .filter(|&name| known.names.iter().any(|it| it.0 == name))
                    .collect(),
            });
        if let Some(key) = &key
            && let Some(narrowed) = self.p.discriminated_unions.get(&self.task, key)
        {
            return narrowed;
        }
        let mut matches = known.map_or(Vec::new(), |it| it.matches.to_vec());
        let (mut names, mut listed) = (SmallVec::<[_; 8]>::new(), 0);
        let (narrowed, stored) = self.run_undisturbed(|c| {
            // `getPropertiesOfType`
            let reduced = c.reduced(context);
            let mut omitted: SmallVec<[(Atom, u32); 8]> = SmallVec::new();
            let mut visit = |c: &mut Self, name: Atom, mut offset: Option<u32>| {
                if given_names.contains(&name) {
                    return None;
                }
                if offset.is_none() && c.is_optional_discriminant(context, reduced, name) {
                    offset = Some(matches.len() as u32);
                    matches.resize(matches.len() + c.parts(context).len(), None);
                }
                omitted.push((name, offset?));
                offset
            };
            match known {
                Some(known) => {
                    for &(name, offset) in known.names.iter() {
                        visit(c, name, offset);
                    }
                }
                None => c.for_each_property_name_of_union(reduced, |c, name| {
                    listed += 1;
                    let offset = visit(c, name, None);
                    if offset.is_some() || given_names.contains(&name) {
                        names.push((name, offset));
                    }
                }),
            }
            let count = given.len() + omitted.len();
            c.discriminate(context, count, |c, item, at, member| {
                if let Some(&item) = given.get(item) {
                    return c.match_discriminant(member, item, Self::is_assignable);
                }
                let (name, offset) = omitted[item - given.len()];
                *matches[offset as usize + at].get_or_insert_with(|| {
                    c.match_discriminant(member, (name, TypeId::UNDEFINED), Self::is_assignable)
                })
            })
        });
        let Some(stored) = stored.filter(|_| is_final) else {
            return narrowed;
        };
        if let Some(key) = key {
            (self.p.discriminated_unions).insert(&self.task, key, narrowed, stored);
        } else if listed >= MIN_NAMES_TO_STORE {
            let found = OptionalDiscriminants {
                names: self.list(&names),
                matches: self.list(&matches),
            };
            (self.p.optional_discriminants).insert_ref(&self.task, context, found, stored);
        }
        narrowed
    }

    /// Calls `visit` with each name that `getPropertiesOfType` looks up in `reduced`, the reduced type of a union.
    fn for_each_property_name_of_union(
        &mut self,
        reduced: TypeId,
        mut visit: impl FnMut(&mut Self, Atom),
    ) {
        let mut visited: SmallVec<[Members<'p>; 2]> = SmallVec::new();
        for &part in self.constituents_naming_properties(reduced) {
            let Some(members) = self.listed_members_of_constituent(part) else {
                continue;
            };
            for prop in &members.shape().props {
                let name = prop.name;
                // Visit each name once.
                if visited
                    .iter()
                    .any(|earlier| earlier.resolved.prop(name).is_some())
                    || members
                        .resolved
                        .prop(name)
                        .is_some_and(|first| !std::ptr::eq(first, prop))
                {
                    continue;
                }
                visit(self, name);
            }
            // `getPropertiesOfUnionOrIntersectionType` reads several members only if each has an index signature.
            visited.push(members);
        }
    }

    /// True if `name` is an optional discriminant property of the union `context`, whose reduced type is `reduced`.
    fn is_optional_discriminant(&mut self, context: TypeId, reduced: TypeId, name: Atom) -> bool {
        if !self.is_discriminant_property(context, name) {
            return false;
        }
        // `createUnionOrIntersectionProperty`: it's optional if it's optional in some member.
        let mut is_optional = false;
        for &m in self.parts(reduced) {
            is_optional |= self
                .prop_ref(m, name)
                .is_some_and(|(p, _)| p.flags.contains(PropFlags::OPTIONAL));
        }
        // A property that some member lacks isn't a property of the union.
        is_optional && self.type_of_property(reduced, name).is_some()
    }

    /// `discriminateTypeByDiscriminableItems`. `items` has property names, each with the type of
    /// the value given for it. `is_related_to` is a `TypeDiscriminator`'s `isRelatedTo`, reduced to
    /// "is not `TernaryFalse`".
    pub(super) fn discriminate_by_items(
        &mut self,
        context: TypeId,
        items: &[(Atom, TypeId)],
        mut is_related_to: impl FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> TypeId {
        self.discriminate(context, items.len(), |c, item, _, member| {
            c.match_discriminant(member, items[item], &mut is_related_to)
        })
    }

    /// `discriminator.matches` for the property `name` of `member`.
    fn match_discriminant(
        &mut self,
        member: TypeId,
        (name, actual): (Atom, TypeId),
        mut is_related_to: impl FnMut(&mut Self, TypeId, TypeId) -> bool,
    ) -> DiscriminantMatch {
        let Some(expected) = self.type_of_property_or_index_signature_of_type(member, name) else {
            return DiscriminantMatch::NoProperty;
        };
        // `Distributed`: `never` is one type, and it is related to every type.
        if actual.is_never()
            || (self.parts(actual).iter()).any(|&s| is_related_to(self, s, expected))
        {
            DiscriminantMatch::Related
        } else {
            DiscriminantMatch::Unrelated
        }
    }

    /// `discriminateTypeByDiscriminableItems` for `count` items. `matches` gets the index of an item, the index of a
    /// member of `context`, and that member.
    fn discriminate(
        &mut self,
        context: TypeId,
        count: usize,
        mut matches: impl FnMut(&mut Self, usize, usize, TypeId) -> DiscriminantMatch,
    ) -> TypeId {
        const OUT: u8 = 0;
        const IN: u8 = 1;
        const MAYBE: u8 = 2;
        let types = self.parts(context);
        let mut include: SmallVec<[u8; 16]> = SmallVec::with_capacity(types.len());
        for &t in types {
            include.push(if !self.is_primitive(t) && !self.reduced(t).is_never() {
                IN
            } else {
                OUT
            });
        }
        for item in 0..count {
            // Non-matching members are removed only if some member matches. A discriminant that
            // matches nothing excludes nothing.
            let mut matched = false;
            for (i, &t) in types.iter().enumerate() {
                if include[i] == OUT {
                    continue;
                }
                match matches(self, item, i, t) {
                    DiscriminantMatch::NoProperty => {}
                    DiscriminantMatch::Related => matched = true,
                    DiscriminantMatch::Unrelated => include[i] = MAYBE,
                }
            }
            for slot in &mut include {
                if *slot == MAYBE {
                    *slot = if matched { OUT } else { IN };
                }
            }
        }
        if !include.contains(&OUT) {
            return context;
        }
        let included: Parts = types
            .iter()
            .zip(&include)
            .filter(|(_, slot)| **slot == IN)
            .map(|(&t, _)| t)
            .collect();
        if included.is_empty() {
            context
        } else {
            self.union_unreduced(&included)
        }
    }

    /// `contextual_type` of a `||` or `??`. A chain of them nests on the left, as deep as it is long.
    fn contextual_type_of_chain(
        &mut self,
        file: FileId,
        mut e: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        let bound = self.bound(file);
        while let Parent::Expr(parent) = bound.parent_of_expr(e)
            && let ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish,
                left,
                ..
            } = hir[parent].kind
            && left == e
            && self
                .find_contextual_node(file, e, context_flags.is_empty())
                .is_none()
        {
            e = parent;
        }
        self.contextual_type(file, e, context_flags)
    }

    fn contextual_type_in_expr(
        &mut self,
        file: FileId,
        e: ExprId,
        parent: ExprId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let hir = self.hir(file);
        match hir[parent].kind {
            ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c) => {
                if hir[c].callee == e || hir.template_of(c) == e {
                    return None;
                }
                self.contextual_type_for_argument(file, parent, e)
            }
            // `getContextualTypeForYieldOperand`
            ExprKind::Yield { star, .. } => {
                let func = self.get_containing_function(file, parent)?;
                let declared =
                    self.declared_or_contextual_return_type(file, func, context_flags)?;
                let protocol = IterationProtocol::of(hir[func].flags);
                if !star {
                    let declared = self.members_with_iteration_return_type(declared, protocol);
                    let types =
                        self.iteration_type_of_generator_function_return_type(declared, protocol);
                    return types.y;
                }
                // An iterable that yields the contextual yield type.
                let types = self.generator_return_types(declared, protocol);
                let yielded = types.y.unwrap_or(TypeId::SILENT_NEVER);
                let returned = self
                    .contextual_type(file, parent, context_flags)
                    .unwrap_or(TypeId::SILENT_NEVER);
                let next = types.n.unwrap_or(TypeId::UNKNOWN);
                let generator = self.generator_of(yielded, returned, next, IterationProtocol::Sync);
                if protocol == IterationProtocol::Async {
                    let asynchronous =
                        self.generator_of(yielded, returned, next, IterationProtocol::Async);
                    return Some(self.union(&[generator, asynchronous]));
                }
                Some(generator)
            }
            ExprKind::Array(items) => {
                let context = self.apparent_type_of_contextual_type(file, parent, context_flags)?;
                let index = index_of_node(hir, items, e)?;
                let (first, last) = self.spread_indices(file, parent, items).unzip();
                self.contextual_element_at(context, index, Some(items.len()), first, last)
            }
            // An expression spread into an array or an argument list has no contextual type. A
            // spread child of an element is a `JsxExpression`.
            ExprKind::Spread(_) => match self.bound(file).parent_of_expr(parent) {
                Parent::Expr(element) if matches!(hir[element].kind, ExprKind::Jsx(_)) => {
                    self.contextual_type(file, parent, context_flags)
                }
                _ => None,
            },
            ExprKind::Cond { test, .. } => {
                if test == e {
                    return None;
                }
                self.contextual_type(file, parent, context_flags)
            }
            // `getContextualTypeForBinaryOperand`
            ExprKind::Binary { op, left, right } => match op {
                // A pattern's implied type isn't a contextual type for the right operand. The left
                // operand's type is.
                BinOp::Or | BinOp::Nullish => {
                    let context = self.contextual_type_of_chain(file, parent, context_flags);
                    if e == right && context.is_none_or(|t| self.is_expected_by_pattern(t)) {
                        return Some(self.get_type_of_expression(file, left));
                    }
                    context
                }
                BinOp::And | BinOp::Comma if e == right => {
                    self.contextual_type(file, parent, context_flags)
                }
                _ => None,
            },
            ExprKind::Assign { op, target, value } => {
                // `binary.Type`
                let annotation = hir.jsdoc_type(JsDocTypeOwner::Assign(parent));
                if annotation.is_some() {
                    return Some(self.type_from_node(file, annotation));
                }
                // `{ a = e }` is a `ShorthandPropertyAssignment`, the parent of `a` and of `e`:
                // `getContextualTypeForObjectLiteralElement`.
                if op.is_none()
                    && matches!(self.bound(file).parent_of_expr(parent), Parent::Prop(p) if hir[p].kind == PropKind::Shorthand)
                {
                    return self.contextual_type(file, parent, context_flags);
                }
                if e != value || !matches!(op, None | Some(BinOp::Or | BinOp::Nullish | BinOp::And))
                {
                    return None;
                }
                let mut leftmost = target;
                while !is_parenthesized(hir, leftmost) {
                    leftmost = match hir.checked_kind(leftmost) {
                        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
                        ExprKind::Call(c) | ExprKind::TaggedTemplate(c) => hir[c].callee,
                        ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } => expr,
                        ExprKind::AsConst(x) | ExprKind::NonNull(x) => x,
                        _ => break,
                    };
                }
                if !is_parenthesized(hir, leftmost)
                    && let ExprKind::Ident(name) = hir[leftmost].kind
                    && self
                        .symbol_of_identifier(file, leftmost, name)
                        .is_some_and(|s| self.files().flags(s).contains(SymFlags::MODULE_EXPORTS))
                {
                    return None;
                }
                self.contextual_type_for_assignment(file, parent, target)
            }
            ExprKind::As { ty, .. } | ExprKind::Satisfies { ty, .. } => {
                Some(self.type_from_node(file, ty))
            }
            ExprKind::NonNull(_) | ExprKind::AsConst(_) => {
                self.contextual_type(file, parent, context_flags)
            }
            // `getContextualTypeForAwaitOperand`
            ExprKind::Await(_) => {
                let context = self.contextual_type(file, parent, context_flags)?;
                self.awaited_or_promise_like(context)
            }
            // `getContextualTypeForArgumentAtIndex`: for an `import()`, a string, an
            // `ImportCallOptions`, and `any`.
            ExprKind::ImportCall { args, .. } => {
                if e == hir.id_at(args, 0) {
                    return Some(TypeId::STRING);
                }
                if hir.ids(args).nth(1) != Some(e) {
                    return Some(TypeId::ANY);
                }
                // `getGlobalImportCallOptionsType`
                let name = self.atoms().lookup(b"ImportCallOptions");
                Some(
                    match name.and_then(|name| self.global_type_of_arity(name, 0)) {
                        Some(sym) => self.declared_type(sym),
                        None => TypeId::EMPTY_OBJECT,
                    },
                )
            }
            // `getContextualTypeForChildJsxExpression`
            ExprKind::Jsx(j) => {
                // `GetSemanticJsxChildren`: `{}` isn't a child. Neither are the names in the tags.
                let (mut count, mut index) = (0usize, None);
                for child in hir.ids(hir[j].children) {
                    if matches!(hir[child].kind, ExprKind::Missing) {
                        continue;
                    }
                    if child == e {
                        index = Some(count);
                    }
                    count += 1;
                }
                let index = index?;
                let props = self.apparent_type_of_contextual_type_of_jsx_attributes(
                    file,
                    parent,
                    context_flags,
                )?;
                let super::jsx::JsxName::Name(children) =
                    self.jsx_children_property_name(file, hir.node(parent))
                else {
                    return None;
                };
                let field = self.contextual_property(props, children)?;
                if count == 1 {
                    return Some(field);
                }
                // With several children, the contextual type of each is the element type of the
                // list at its index.
                let key = self.number_literal(index as f64, false);
                let mut types = Parts::with_capacity(self.parts(field).len());
                for &t in self.parts(field) {
                    types.push(if self.is_array_like(t) {
                        self.indexed_access(t, key)
                    } else {
                        t
                    });
                }
                Some(self.union_unreduced(&types))
            }
            _ => None,
        }
    }

    /// `getContextualTypeForAssignmentExpression`: the contextual type of the assigned value is the
    /// declared type of the target, unless the assignment is itself the declaration.
    fn contextual_type_for_assignment(
        &mut self,
        file: FileId,
        assignment: ExprId,
        target: ExprId,
    ) -> Option<TypeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        if let ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } = hir.checked_kind(target) {
            match hir.checked_kind(obj) {
                // `f.id = value`, where that makes `id` a property of the function `f`.
                ExprKind::Ident(name) => {
                    // The values exported by `module.exports = value` and `exports.a = value` have
                    // no contextual type.
                    let symbol = self.symbol_of_identifier(file, obj, name);
                    if symbol
                        .is_some_and(|s| self.files().flags(s).contains(SymFlags::MODULE_EXPORTS))
                    {
                        return None;
                    }
                    // `binary.Symbol != nil`: `bindExportsOrObjectDefineProperty` and
                    // `bindModuleExportsAssignment` are purely syntactic, whatever `exports` and
                    // `module` resolve to here.
                    if bound.is_expando_declaration(assignment)
                        || bound.commonjs_indicator.is_some()
                            && matches!(
                                crate::bind::assignment_declaration_kind(hir, assignment),
                                crate::bind::JsDeclarationKind::ModuleExports
                                    | crate::bind::JsDeclarationKind::ExportsProperty(_)
                            )
                    {
                        // An annotated variable provides the contextual types of its properties. It's
                        // in another file if a script declares a function with its name (2300).
                        let declaration = symbol.and_then(|s| self.files().value_declaration(s));
                        if let Some((of, Decl::Var(pat))) = declaration
                            && let PatParent::Var(d) = self.bound(of).pat_parent[pat.idx()]
                            && self.hir(of)[d].ty.is_some()
                        {
                            let declared = self.type_from_node(of, self.hir(of)[d].ty);
                            return match hir.checked_kind(target) {
                                ExprKind::Dot { name, .. } => {
                                    self.contextual_property(declared, name)
                                }
                                ExprKind::Index { index, .. } => {
                                    let key = self.type_of_expr(file, index);
                                    match self.property_name_of_type(key) {
                                        Some(name) => {
                                            self.contextual_property_ex(declared, name, Some(key))
                                        }
                                        None => Some(self.get_type_of_expression(file, target)),
                                    }
                                }
                                _ => None,
                            };
                        }
                        return None;
                    }
                }
                // Same for `a.f.id = value` and `module.exports.id = value`.
                ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                    if bound.is_expando_declaration(assignment)
                        || !matches!(
                            crate::bind::assignment_declaration_kind(hir, assignment),
                            crate::bind::JsDeclarationKind::None
                        )
                    {
                        return None;
                    }
                }
                ExprKind::This => {
                    let this = self.get_type_of_expression(file, obj);
                    let this = self.apparent_type(this);
                    let name = match hir.checked_kind(target) {
                        ExprKind::Dot { name, .. } => Some(name),
                        ExprKind::Index { index, .. } => {
                            let key = self.type_of_expr(file, index);
                            self.property_name_of_type(key)
                        }
                        _ => None,
                    };
                    if let Some(name) = name
                        && let Some((prop, _)) = self.prop_ref(this, name)
                        && let PropSource::Symbol(sym) = prop.source
                        && let Some((of, Decl::Member(m))) = self.files().value_declaration(sym)
                    {
                        // "No contextual type for 'this.xxx = expr', where xxx is declared as a
                        // property with no type annotation or initializer."
                        let member = &self.hir(of)[m];
                        if member.kind == MemberKind::Property
                            && member.ty.is_none()
                            && member.init.is_none()
                        {
                            return None;
                        }
                    }
                    // "We have an assignment declaration 'this.xxx = expr' with no (synthetic) type
                    // annotation"
                    let symbol = bound.symbol_of_declaration(Decl::ThisProperty(assignment));
                    let symbol = bound.computed_symbol_in_table(symbol);
                    if symbol.is_some()
                        && let Some((of, declaration)) = self
                            .files()
                            .value_declaration(self.files().sym(file, symbol))
                        && self.type_node_of_declaration(of, declaration).is_none()
                    {
                        return None;
                    }
                }
                _ => {}
            }
        }
        let ty = self.get_type_of_expression(file, target);
        self.requested_assignment_target = Some((file, target));
        Some(ty)
    }

    /// `getContextualTypeForElementExpression`. `length` is the number of elements, if known.
    /// `first_spread` and `last_spread` are the indexes of the first and the last `...` among them.
    pub(super) fn contextual_element_at(
        &mut self,
        context: TypeId,
        index: usize,
        length: Option<usize>,
        first_spread: Option<usize>,
        last_spread: Option<usize>,
    ) -> Option<TypeId> {
        // `mapTypeEx`
        if context.is_never() {
            return Some(context);
        }
        let variable = ElemFlags::REST | ElemFlags::VARIADIC;
        let before_spreads = first_spread.is_none_or(|s| index < s);
        let mut types = Parts::new();
        for &part in self.parts(context) {
            if let TypeData::Tuple { flags, .. } = self.data(part) {
                let elems = self.type_arguments(part);
                let fixed = match self.fixed_length_asked_last {
                    Some((asked, fixed)) if asked == part => fixed,
                    _ => {
                        let fixed = Self::fixed_length(flags);
                        self.fixed_length_asked_last = Some((part, fixed));
                        fixed
                    }
                };
                if before_spreads && index < fixed {
                    let element = elems[index];
                    // An optional element also includes `undefined`, whether or not that is stored
                    // with the element.
                    let is_optional = flags[index].contains(ElemFlags::OPTIONAL);
                    let element = if is_optional {
                        self.optional_property(element)
                    } else {
                        element
                    };
                    types.push(self.remove_missing_type(element, is_optional));
                    continue;
                }
                // The distance of the element from the end, if known, and the length of the fixed
                // suffix of the tuple.
                let offset = match length {
                    Some(n) if last_spread.is_none_or(|s| index > s) => n.saturating_sub(index),
                    _ => 0,
                };
                let fixed_end = if offset > 0 && fixed < flags.len() {
                    flags
                        .iter()
                        .rev()
                        .take_while(|f| !f.intersects(variable))
                        .count()
                } else {
                    0
                };
                if offset > 0 && offset <= fixed_end {
                    types.push(elems[elems.len() - offset]);
                    continue;
                }
                let from = first_spread.map_or(fixed, |s| fixed.min(s));
                let end_skip = match (length, last_spread) {
                    (Some(n), Some(s)) => fixed_end.min(n.saturating_sub(s)),
                    _ => fixed_end,
                };
                if let Some(t) = self.element_type_of_slice(elems, flags, from, end_skip, true) {
                    types.push(t);
                }
                continue;
            }
            // FOR SPEED: both its index signature and what it yields.
            if let Some(element) = self.array_element(part) {
                types.push(element);
                continue;
            }
            if before_spreads {
                let name = self.number_name(index as f64);
                if let Some(t) = self.contextual_property(part, name) {
                    types.push(t);
                    continue;
                }
            }
            let usage = IterationUse::Element;
            let element = self.iterated_type_or_element_type(usage, part, TypeId::UNDEFINED, None);
            if let Some(element) = element.filter(|&element| element != TypeId::UNRESOLVED) {
                types.push(element);
            }
        }
        if types.is_empty() {
            None
        } else {
            Some(self.union_unreduced(&types))
        }
    }

    // ───────────────────────────── functions ─────────────────────────────

    #[inline]
    pub(super) fn takes_context(&self, file: FileId, func: FnId) -> Option<ExprId> {
        let trees = self.trees_of_any_file(file);
        match (trees.hir[func].kind, trees.bound.fns[func.idx()].owner) {
            (FnKind::Expr | FnKind::Arrow | FnKind::Method, FnOwner::Expr(owner)) => Some(owner),
            _ => None,
        }
    }

    // Where Bun's types are not installed a package without types is of type `any`, which does not say what a function that it is given is called with.
    pub(super) fn is_given_to_what_has_no_declaration(&mut self, file: FileId, func: FnId) -> bool {
        if !self.lacks_installed_bun_types() {
            return false;
        }
        let Some(mut given) = self.takes_context(file, func) else {
            return false;
        };
        let (hir, bound) = (self.hir(file), self.bound(file));
        let literal_around = |inner: ExprId| match bound.parent_of_expr(inner) {
            Parent::Prop(p) => Some(bound.prop_owner[p.idx()]),
            Parent::Expr(list) if matches!(hir[list].kind, ExprKind::Array(_)) => Some(list),
            _ => None,
        };
        loop {
            if let Some(context) = self.contextual_type(file, given, ContextFlags::empty()) {
                if context != TypeId::ANY {
                    return false;
                }
                while let Some(literal) = literal_around(given) {
                    given = literal;
                }
                return !self.is_argument_of_declared_signature(file, given);
            }
            let Some(literal) = literal_around(given) else {
                return false;
            };
            given = literal;
        }
    }

    // A signature that declares a parameter as `any` does so with Bun's types too.
    fn is_argument_of_declared_signature(&mut self, file: FileId, given: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Parent::Expr(call) = bound.parent_of_expr(given) else {
            return false;
        };
        let (ExprKind::Call(c) | ExprKind::New(c) | ExprKind::TaggedTemplate(c)) = hir[call].kind
        else {
            return false;
        };
        let Call { callee, chain, .. } = hir[c];
        if callee == given {
            return false;
        }
        // The type of a parameter is asked for while the call is resolved, so the call is not.
        let callee = self.chain_receiver(file, callee, chain).0;
        let callee = self.non_null_type(callee);
        !self.signatures(callee, SignatureKind::Call).is_empty()
            || !self.signatures(callee, SignatureKind::Construct).is_empty()
    }

    /// `getContextualSignature`: the signature a function expression is expected to have.
    pub fn contextual_signature(&mut self, file: FileId, func: FnId) -> Option<SigId> {
        if let Some(known) = self.contextual_signature_in_check
            && known.function == (file, func)
            && known.contextual_types == self.contextual.len()
            && known.inference_contexts == self.inference_contexts.len()
        {
            return known.signature;
        }
        let owner = self.takes_context(file, func)?;
        let context =
            self.apparent_type_of_contextual_type(file, owner, ContextFlags::SIGNATURE)?;
        self.contextual_signature_in(file, func, context)
    }

    /// Same for a function expression whose contextual type is `context`.
    pub(super) fn contextual_signature_in(
        &mut self,
        file: FileId,
        func: FnId,
        context: TypeId,
    ) -> Option<SigId> {
        // `getApparentType`: a type parameter is replaced by its constraint, even inside an
        // intersection.
        let context = self.map_type_unreduced(context, |c, m| {
            if c.is_deferred(m) || c.is_intersection(m) {
                c.base_constraint(m)
            } else {
                m
            }
        });
        let mut found: SmallVec<[SigId; 4]> = SmallVec::new();
        for &part in self.parts(context) {
            // Only the members that can have a signature.
            if self.is_primitive(part) {
                continue;
            }
            let Some(sig) = self.contextual_call_signature(file, func, part) else {
                continue;
            };
            // The members of a union must agree on everything but `this` and the return type.
            if let Some(&first) = found.first()
                && !self
                    .compare_signatures_identical(
                        first,
                        sig,
                        PartialMatch::No,
                        IgnoreThisTypes::Yes,
                        IgnoreReturnTypes::Yes,
                        &mut Self::compare_types_identical,
                    )
                    .holds()
            {
                return None;
            }
            found.push(sig);
        }
        // One of the members can be what the enclosing call inferred from `func` itself. TypeScript knows what `func` returns
        // once that call is resolved. Here another task may have resolved the call, and then the answer isn't known yet.
        if found.len() > 1
            && let Some(own) = found
                .iter()
                .position(|&sig| self.is_signature_of_declaration(sig, file, func))
            && (self.p.fn_return_types.get(&self.task, &(file, func))).is_none()
        {
            found.remove(own);
        }
        match found[..] {
            [] => None,
            [only] => Some(only),
            [first, ..] if found.iter().all(|&s| s == first) => Some(first),
            // `createUnionSignature`: the first, returning the union of their return types.
            [first, ..] => {
                let (type_params, params, this) = (
                    self.sig_type_params(first),
                    self.sig_params(first),
                    self.sig_this_type(first),
                );
                Some(self.types().intern_synth_sig(SynthSig {
                    type_params: self.list(&type_params),
                    params: self.list(&params),
                    ret: TypeId::UNRESOLVED,
                    this,
                    of: self.list(&found),
                    composite: CompositeKind::Union,
                }))
            }
        }
    }

    /// `getContextualCallSignature`: the call signature of `ty` that is applicable to `func`, based
    /// on the number of parameters it requires.
    pub(super) fn contextual_call_signature(
        &mut self,
        file: FileId,
        func: FnId,
        ty: TypeId,
    ) -> Option<SigId> {
        let required = self.required_own_params(file, func);
        let mut fitting: SmallVec<[SigId; 4]> = SmallVec::new();
        for s in self.signatures(ty, SignatureKind::Call) {
            if !self.is_arity_smaller(s, required) {
                fitting.push(s);
            }
        }
        self.remove_compiler_signatures(&mut fitting);
        match fitting[..] {
            [] => None,
            [only] => Some(only),
            _ => self.intersected_signature(file, &fitting),
        }
    }

    /// `getIntersectedSignatures`: a single signature for a function that must satisfy all of
    /// `sigs`.
    pub(super) fn intersected_signature(&mut self, file: FileId, sigs: &[SigId]) -> Option<SigId> {
        if !self.module_options(file).no_implicit_any {
            return None;
        }
        let mut combined: Option<SigId> = None;
        for &sig in sigs {
            combined = Some(match combined {
                None => sig,
                Some(so_far) if so_far == sig => sig,
                Some(so_far) => {
                    let (left, right) = (self.sig_type_params(so_far), self.sig_type_params(sig));
                    if !self.type_parameters_identical(&left, &right) {
                        return None;
                    }
                    self.combine_member_signatures(so_far, sig, CompositeKind::Intersection)
                }
            });
        }
        combined
    }

    /// The `targetParameterCount` of `isAritySmaller`: the number of parameters of `func` before
    /// the first optional one.
    fn required_own_params(&self, file: FileId, func: FnId) -> usize {
        let hir = self.hir(file);
        hir[func]
            .params
            .iter()
            .take_while(|&p| {
                !hir[p].flags.intersects(Flags::OPTIONAL | Flags::REST) && hir[p].default.is_none()
            })
            .count()
    }

    /// `isAritySmaller`: `sig`, a contextual signature candidate for `func`, accepts fewer
    /// arguments than `func` has parameters (`required`), so it doesn't apply.
    fn is_arity_smaller(&mut self, sig: SigId, required: usize) -> bool {
        // `signatureHasRestParameter`: without one, no parameter type is requested. In a JSDoc type
        // that's never checked, requesting one would report an error that nothing else reports.
        if let SigData::Decl { file, func, .. } = *self.types().sig(sig) {
            let hir = self.hir(file);
            let params = hir[func].params;
            if matches!(hir[func].body, FnBody::None)
                && !params.iter().any(|p| hir[p].flags.contains(Flags::REST))
            {
                return params.len() < required;
            }
        }
        let params = self.sig_params_with_first(sig, 0);
        !self.has_effective_rest_parameter(&params) && self.parameter_count(&params) < required
    }

    /// `getInferenceContext`: the index in `inference_contexts` of the context `e` is checked
    /// under.
    pub(super) fn get_inference_context(&self, file: FileId, e: ExprId) -> Option<usize> {
        let mut contexts = self.inference_contexts.iter();
        if self.inference_contexts.are_many() {
            let hir = self.hir(file);
            let mut highest = None;
            hir.find_ancestor(hir.node(e), |node| {
                if let NodeData::Expr(e) = hir.data(node) {
                    highest = highest.max(self.inference_contexts.highest_place_of(file, e));
                }
                false
            });
            if highest.is_some() {
                return highest;
            }
            contexts = self.inference_contexts[..InferenceContexts::SEARCHED_ONE_BY_ONE].iter();
        }
        contexts
            .rposition(|info| info.file == file && self.is_node_descendant_of(file, e, info.node))
    }

    /// `IsNodeDescendantOf`
    pub(super) fn is_node_descendant_of(&self, file: FileId, e: ExprId, ancestor: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut at = Parent::Expr(e);
        loop {
            at = match at {
                Parent::Expr(above) if above == ancestor => return true,
                // A node is created after its children.
                Parent::Expr(above) if above.0 > ancestor.0 => return false,
                Parent::Expr(above) => bound.parent_of_expr(above),
                Parent::Stmt(above) if above.is_some() => bound.parent_of_stmt(above),
                Parent::VarInit(declaration) => Parent::Stmt(bound.var_stmt[declaration.idx()]),
                Parent::Case(case) => Parent::Stmt(bound.case_stmt[case.idx()]),
                Parent::Prop(property) => Parent::Expr(bound.prop_owner[property.idx()]),
                Parent::FnBody(function) => match bound.fns[function.idx()].owner {
                    FnOwner::Expr(written) => Parent::Expr(written),
                    FnOwner::Stmt(written) => Parent::Stmt(written),
                    _ => break,
                },
                Parent::File => return false,
                _ => break,
            };
        }
        let ancestor = hir.node(ancestor);
        hir.find_ancestor(hir.node(e), |n| n == ancestor).is_some()
    }

    /// True if `sig` is the signature `func` declares, not an instantiation of it.
    pub(super) fn is_signature_of_declaration(&self, sig: SigId, file: FileId, func: FnId) -> bool {
        matches!(
            *self.types().sig(sig),
            SigData::Decl { file: f, func: g, mapper }
                if f == file
                    && g == func
                    && self.types().mapping(mapper).iter().all(|&(from, to)| from == to)
        )
    }

    /// `contextualSignature == c.getSignatureFromDeclaration(fn)`
    pub(super) fn is_own_contextual_signature(&mut self, file: FileId, func: FnId) -> bool {
        self.contextual_signature(file, func)
            .is_some_and(|sig| self.is_signature_of_declaration(sig, file, func))
    }

    /// The signature passed to `assignContextualParameterTypes` for `func`. Before `func` is
    /// checked, that's `getContextualSignature`.
    pub(super) fn assigned_contextual_signature(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> Option<SigId> {
        if let Some(assigned) = self.context_checked(file, func) {
            return assigned;
        }
        if self.repeat_unseen_check_of_fn(file, func)
            && let Some(assigned) = self.context_checked(file, func)
        {
            return assigned;
        }
        let pulled = self.contextual_signature(file, func);
        // `getResolvedSignature` of the enclosing call may have reached the function.
        self.context_checked(file, func).unwrap_or(pulled)
    }

    /// The signature from which that of `func` has its type parameters and its `this` parameter. The check of a file reaches
    /// a function before anything in it. A question can come earlier, and finds neither.
    pub(super) fn adopted_signature(&mut self, file: FileId, func: FnId) -> Option<SigId> {
        match self.is_asked_before_check() {
            true => self.context_checked(file, func)?,
            false => self.assigned_contextual_signature(file, func),
        }
    }

    /// `getContextuallyTypedParameterType` for parameter `index` of `func`. Once `func` is checked,
    /// that's what `assignContextualParameterTypes` read from the signature it was passed.
    pub fn contextual_param_type(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
    ) -> Option<TypeId> {
        self.contextual_param_type_from(file, func, index, true)
    }

    /// `getContextuallyTypedParameterType` as `getTypeForVariableLikeDeclaration` calls it while
    /// the parameter's `links.resolvedType` is nil. It uses `getContextualSignature` as it is now.
    pub(super) fn get_contextually_typed_parameter_type(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
    ) -> Option<TypeId> {
        self.contextual_param_type_from(file, func, index, false)
    }

    fn contextual_param_type_from(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
        is_assigned: bool,
    ) -> Option<TypeId> {
        // `isContextSensitiveFunctionOrObjectLiteralMethod`
        let owner = self.takes_context(file, func)?;
        if !self.is_context_sensitive(file, owner) {
            return None;
        }
        if let Some(actual) = self.iife_param_type(file, func, index) {
            return actual;
        }
        let sig = match is_assigned {
            true => self.assigned_contextual_signature(file, func)?,
            false => self.contextual_signature(file, func)?,
        };
        self.contextual_param_type_in(file, func, index, sig)
    }

    /// `getContextuallyTypedParameterType`, where `contextualSignature` is `sig`.
    pub(super) fn contextual_param_type_in(
        &mut self,
        file: FileId,
        func: FnId,
        index: usize,
        sig: SigId,
    ) -> Option<TypeId> {
        // `tryGetTypeAtPosition` requests the type of one parameter. A type in JavaScript that nothing requests isn't
        // checked either.
        if self.hir(file).is_js()
            && let SigData::Decl {
                file: of,
                func: context,
                ..
            } = *self.types().sig(sig)
            && self.hir(of).is_js()
            && let Some(p) = self.hir(of)[context].params.iter().nth(index)
            && !self.hir(of)[p].flags.contains(Flags::REST)
            && !self.hir(file)[func]
                .params
                .iter()
                .nth(index)
                .is_some_and(|own| self.hir(file)[own].flags.contains(Flags::REST))
        {
            let ty = self.type_of_parameter_asked_for(sig, index);
            if ty != TypeId::UNRESOLVED {
                return Some(ty);
            }
        }
        let params = self.sig_params(sig);
        let own = self.hir(file)[func].params;
        if self.hir(file)[own.at(index)].flags.contains(Flags::REST) && index + 1 == own.len() {
            return Some(self.rest_type_at_position(&params, index, false));
        }
        // `tryGetTypeAtPosition`: there's nothing past the end of a rest tuple of fixed length.
        // `assignParameterType` then calls `getContextuallyTypedParameterType`, which sees the
        // signature as the callee declares it. For `...args: U`, that's `U[index]`.
        if let Some(ty) = self.param_type_at(&params, index) {
            return Some(ty);
        }
        let open = self.contextual_signature(file, func)?;
        let open = self.sig_params(open);
        self.param_type_at(&open, index)
    }

    /// `getContextualReturnType`: the annotated return type of `func`, or its contextual return
    /// type, as a whole.
    pub(super) fn declared_or_contextual_return_type(
        &mut self,
        file: FileId,
        func: FnId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let f = &self.hir(file)[func];
        if let Some(returned) = self.return_type_from_annotation(file, func) {
            return Some(returned);
        }
        // The contextual type of a function may be the type of the function itself, where a type
        // argument was inferred from it. On its first check TypeScript then computes the return
        // type again, this time with that resolution in progress, and caches the result.
        if let Some(sig) = self.contextual_signature(file, func)
            && !self.is_resolving_return_type(sig)
            && !(self.is_at_first_look(sig) && self.ignores_first_look(sig, file, func))
        {
            let expected = self.return_type_not_in_resolution(sig);
            let (is_generator, is_async) = (
                f.flags.contains(Flags::GENERATOR),
                f.flags.contains(Flags::ASYNC),
            );
            if !is_generator && !is_async {
                return Some(expected);
            }
            // The union members that the result of such a function can be. For a non-union type,
            // that type or nothing.
            let fitting = self.filter(expected, |c, t| {
                if c.is_any(t)
                    || t == TypeId::UNKNOWN
                    || t == TypeId::VOID
                    || c.is_instantiable_non_primitive(t)
                {
                    return true;
                }
                if !is_generator {
                    // `getAwaitedTypeOfPromise(t) != nil`
                    return match c.thenable_value(t) {
                        Some(promised) => c.awaited_or_none(promised).is_some(),
                        None => false,
                    };
                }
                c.check_generator_instantiation_assignability_to_return_type(
                    t,
                    IterationProtocol::of(f.flags),
                    None,
                )
            });
            return Some(fitting);
        }
        // For an immediately invoked function, the contextual type of the call.
        let (hir, bound) = (self.hir(file), self.bound(file));
        let FnOwner::Expr(e) = bound.fns[func.idx()].owner else {
            return None;
        };
        let Parent::Expr(call) = bound.parent_of_expr(e) else {
            return None;
        };
        if !matches!(hir[call].kind, ExprKind::Call(c) if hir[c].callee == e) {
            return None;
        }
        self.contextual_type(file, call, context_flags)
    }

    /// `TypeFlagsInstantiableNonPrimitive`: a type variable, a conditional type or `NoInfer<T>`, but not `keyof T`.
    pub(super) fn is_instantiable_non_primitive(&self, ty: TypeId) -> bool {
        self.is_type_variable(ty)
            || self.is_no_infer(ty)
            || matches!(
                self.data(ty),
                TypeData::Cond { .. } | TypeData::Substitution { .. }
            )
    }

    /// True if `sig` belongs to a function that's being checked for the first time. See
    /// `Query::ReturnAtFirstLook`.
    fn is_at_first_look(&self, sig: SigId) -> bool {
        match *self.types().sig(sig) {
            SigData::Decl { file, func, .. } => {
                let q = Query::ReturnAtFirstLook(file, func);
                self.is_in_flight(q)
            }
            SigData::Synth(SynthSig { of, .. }) => of.iter().any(|&s| self.is_at_first_look(s)),
            _ => false,
        }
    }

    /// `sig`, the contextual signature of `func`, belongs to a function that's being checked for the first time. True if its
    /// return type isn't a contextual type. In TypeScript it is, unless that function is `func` itself: no resolution has
    /// been pushed for it, so it's resolved again, which can be circular. The values of a nested pattern with a default are
    /// checked in another order here, so it isn't used for those either.
    fn ignores_first_look(&self, sig: SigId, file: FileId, func: FnId) -> bool {
        match *self.types().sig(sig) {
            SigData::Decl {
                file: of_file,
                func: of_func,
                ..
            } => {
                (of_file, of_func) == (file, func)
                    || self.is_in_default_of_nested_pattern(of_file, of_func)
                    || self.is_in_default_of_nested_pattern(file, func)
            }
            _ => true,
        }
    }

    /// True if `func` is part of the default of a pattern that's an element of another pattern, or of the default of an
    /// element of such a pattern.
    fn is_in_default_of_nested_pattern(&self, file: FileId, func: FnId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let FnOwner::Expr(mut e) = bound.fns[func.idx()].owner else {
            return false;
        };
        let mut pat = loop {
            match bound.parent_of_expr(e) {
                Parent::Expr(parent) => e = parent,
                Parent::Prop(prop) => e = bound.prop_owner[prop.idx()],
                Parent::PatPropDefault(prop) => break hir[prop].value,
                Parent::PatElemDefault(elem) => break hir[elem].pat,
                _ => return false,
            }
        };
        loop {
            let (parent, default) = match bound.pat_parent[pat.idx()] {
                PatParent::Prop(parent, prop) => (parent, hir[prop].default),
                PatParent::Elem(parent, elem) => (parent, hir[elem].default),
                _ => return false,
            };
            if default.is_some() && !matches!(hir[pat].kind, PatKind::Ident(_)) {
                return true;
            }
            pat = parent;
        }
    }

    /// True if the return type of `sig`'s declaration is being resolved, whatever `sig`'s mapper
    /// is. For callers that must not read a return type at a point where tsgo doesn't read it.
    pub(super) fn is_resolving_return_type_of_declaration(&self, sig: SigId) -> bool {
        match *self.types().sig(sig) {
            SigData::Decl { file, func, .. } => self.is_resolving(Query::Return(file, func)),
            SigData::Synth(SynthSig { of, .. }) => of
                .iter()
                .any(|&s| self.is_resolving_return_type_of_declaration(s)),
            _ => false,
        }
    }

    /// `isResolvingReturnTypeOfSignature`
    pub(super) fn is_resolving_return_type(&self, sig: SigId) -> bool {
        match *self.types().sig(sig) {
            SigData::Decl { mapper, .. } if self.is_instantiating(mapper) => {
                self.is_resolving(Query::ReturnOfSignature(sig))
            }
            SigData::Synth(SynthSig { of, .. }) => {
                of.iter().any(|&s| self.is_resolving_return_type(s))
                    || self.is_resolving(Query::ReturnOfSignature(sig))
            }
            _ => self.is_resolving_return_type_of_declaration(sig),
        }
    }

    /// `getContextualTypeForReturnExpression`, `getContextualTypeForYieldOperand`: returns the
    /// union members of a generator's return type that have an iteration return type.
    fn members_with_iteration_return_type(
        &mut self,
        declared: TypeId,
        protocol: IterationProtocol,
    ) -> TypeId {
        if self.is_union(declared) {
            self.filter(declared, |c, t| {
                let types = c.iteration_type_of_generator_function_return_type(t, protocol);
                types.r.is_some()
            })
        } else {
            declared
        }
    }

    /// The contextual type of `func`'s `return` expressions.
    pub(super) fn contextual_return_type(
        &mut self,
        file: FileId,
        func: FnId,
        context_flags: ContextFlags,
    ) -> Option<TypeId> {
        let f = &self.hir(file)[func];
        // `getTypeFromTypeNode` for a type predicate.
        if f.ret.is_some()
            && let TypeNodeKind::Predicate { asserts, .. } = self.hir(file)[f.ret].kind
        {
            return Some(if asserts {
                TypeId::VOID
            } else {
                TypeId::BOOLEAN
            });
        }
        let mut declared = self.declared_or_contextual_return_type(file, func, context_flags)?;
        if f.flags.contains(Flags::GENERATOR) {
            // Its return value is the last result delivered to the consumer of the iterator.
            let protocol = IterationProtocol::of(f.flags);
            declared = self.members_with_iteration_return_type(declared, protocol);
            let types = self.iteration_type_of_generator_function_return_type(declared, protocol);
            declared = types.r?;
        }
        if f.flags.contains(Flags::ASYNC) {
            return self.awaited_or_promise_like(declared);
        }
        Some(declared)
    }

    /// `A | PromiseLike<A>`, where `A` is `getAwaitedTypeNoAlias(ty)`. A type variable that may be
    /// a promise stays itself instead of becoming `Awaited<T>`. Returns `None` if `ty` has no
    /// awaited type, or the awaited type is unknown.
    pub(super) fn awaited_or_promise_like(&mut self, ty: TypeId) -> Option<TypeId> {
        let awaited = self.awaited_no_alias(ty)?;
        if awaited == TypeId::UNRESOLVED {
            return None;
        }
        let promise = self.create_promise_like_type(awaited);
        Some(self.union(&[awaited, promise]))
    }

    /// `createPromiseLikeType`: `unknown` if `getGlobalPromiseLikeType` finds no `PromiseLike`.
    fn create_promise_like_type(&mut self, promised_type: TypeId) -> TypeId {
        let Some(target) = self.get_global_type(known::PromiseLike, 1) else {
            return TypeId::UNKNOWN;
        };
        let unwrapped = self.unwrap_awaited_type(promised_type);
        let promised_type = self.awaited_no_alias(unwrapped);
        self.intern_key(TypeKey::Ref {
            target,
            args: &[promised_type.unwrap_or(TypeId::UNKNOWN)],
        })
    }
}
