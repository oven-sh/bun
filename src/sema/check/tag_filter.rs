//! FOR SPEED: `M extends Message<Tag, infer Body> ? Body : never` picks one member of a union by its tag. It's typically
//! instantiated for every tag, which is n * n inferences and comparisons. All but n of them end at two different string
//! literals, and what they do before that doesn't depend on the tag. So that's done twice for each member, not n times.

use super::relate::{ALLOWS_STRUCTURAL_FALLBACK, INDEPENDENT, VARIANCE_MASK};
use super::*;
use smallvec::SmallVec;

/// `FilteredMember::instantiations` is too high for a tag whose mapper is also the member's own. Above this
/// `instantiation_count` every member is evaluated, so that excess alone can't reach the limit of 5,000,000.
const MOST_INSTANTIATIONS: u32 = 3_000_000;

/// For a smaller union, `tag_filter` takes longer than it saves.
const LEAST_MEMBERS: usize = 8;

/// An instantiation of such a conditional type.
#[derive(Copy, Clone)]
pub(super) struct TagFilter {
    root: (FileId, TypeNodeId),
    /// `Message`
    generic: Sym,
    /// Of `Tag` among the type arguments.
    position: usize,
    tag: Atom,
    /// A hash of `instantiation_depth` and of the active mappers that aren't for this tag. They decide whether an evaluation
    /// reaches the depth limit, and what it adds to `instantiation_count`. After a cycle, also of the query in progress.
    context: u64,
}

/// A member of a union for which a `TagFilter` was `never`.
#[derive(Copy, Clone)]
pub(super) struct FilteredMember {
    tag: Atom,
    /// What it adds to `instantiation_count`. `None` after the first time, which includes what's cached from then on.
    instantiations: Option<u32>,
}

impl Checker<'_, '_> {
    fn text_of_tag(&self, ty: TypeId) -> Option<Atom> {
        match *self.data(ty) {
            TypeData::StringLit { value, .. } => Some(value),
            _ => None,
        }
    }

    /// Returns the filter that the conditional type at `node` is under `mapper`, where it's distributed over `union`.
    /// Resolves nothing.
    #[inline(never)]
    pub(super) fn tag_filter(
        &self,
        file: FileId,
        node: TypeNodeId,
        mapper: MapperId,
        union: TypeId,
    ) -> Option<TagFilter> {
        if self.parts(union).len() < LEAST_MEMBERS || self.in_variance_computation {
            return None;
        }
        let hir = self.hir(file);
        let TypeNodeKind::Cond { no, .. } = hir[node].kind else {
            return None;
        };
        if !matches!(hir[no].kind, TypeNodeKind::Keyword(Keyword::Never)) {
            return None;
        }
        let root = self.conditional_roots.get(&(file, node))?;
        let TypeData::Ref { target, args } = self.data(root.extends_declared) else {
            return None;
        };
        // Another type's variances could decide: the base type's (`single_base_for_non_augmenting_subtype`) or the alias's.
        if self.local_type_params_of_symbol(*target).is_empty()
            || self.alias_symbol_of_type(root.extends_declared).is_some()
        {
            return None;
        }
        let args = args.actual()?;
        let (position, tag) = args.iter().enumerate().find_map(|(position, &arg)| {
            Some((position, self.text_of_tag(self.types().map(mapper, arg)?)?))
        })?;
        // Nothing else depends on `mapper`.
        for param in &root.infer_params {
            let constraint = self.p.type_param_constraints.get(&self.task, param)?;
            if constraint.is_some_and(|it| it == TypeId::VOID || self.has_type_variables(it)) {
                return None;
            }
        }
        let mut others = SmallVec::<[TypeId; 8]>::from_slice(args);
        others.remove(position);
        let is_outer = |ty| self.is_type_param(ty) && !root.infer_params.contains(&ty);
        // Each is only `void` where the member has that. See `has_covariant_void_argument`.
        let is_plain = |&arg: &TypeId| match self.data(arg) {
            _ if self.any_type_in(arg, false, is_outer) => false,
            TypeData::TypeParam(..) => {
                others.iter().filter(|&&it| self.mentions(it, arg)).count() == 1
            }
            TypeData::Ref { .. } => true,
            _ => arg != TypeId::VOID && !self.has_type_variables(arg),
        };
        let variances = self.p.variances.get_ref(&self.task, target)?;
        let is_decided_by_tag = variances.get(position)? & VARIANCE_MASK != INDEPENDENT
            && variances
                .iter()
                .all(|it| it & ALLOWS_STRUCTURAL_FALLBACK == 0)
            && others.iter().all(is_plain);
        let mut context = u64::from(self.instantiation_depth);
        for &active in self.active_mappers.all() {
            let mut pairs = self.types().mapping(active).iter();
            if !pairs.any(|pair| self.text_of_tag(pair.1) == Some(tag)) {
                context = crate::util::fx_hash(&(context, active));
            }
        }
        if !self.is_all_settled() {
            // What a cycle has stored isn't replaced before a query around this instantiation ends.
            let around = (self.stack.iter()).rposition(|it| !matches!(it, Query::Cond(..)))?;
            let since = (self.unsettled_at.get(), self.frames[around].serial);
            context = crate::util::fx_hash(&(context, since));
        }
        is_decided_by_tag.then_some(TagFilter {
            root: (file, node),
            generic: *target,
            position,
            tag,
            context,
        })
    }

    /// Returns `evaluate`, which is the conditional type for `member`.
    #[inline(never)]
    pub(super) fn filter_by_tag(
        &mut self,
        filter: TagFilter,
        member: TypeId,
        evaluate: &dyn Fn(&mut Self, TypeId) -> TypeId,
    ) -> TypeId {
        let key = (filter.root, member, filter.context);
        let known = self.members_filtered_by_tag.get(&key).copied();
        if let Some(known) = known
            && let Some(instantiations) = known.instantiations
            && known.tag != filter.tag
            && self.instantiation_count + instantiations < MOST_INSTANTIATIONS
        {
            self.instantiation_count += instantiations;
            return TypeId::NEVER;
        }
        let (count, mark) = (self.instantiation_count, self.non_cacheable_mark());
        let work = self.work;
        let result = evaluate(self, member);
        if result == TypeId::NEVER
            // It's the same if the result was cached.
            && self.instantiation_count > count
            && self.non_cacheable_mark() == mark
            && self.unsettled_at.get() < work
            && !self.has_type_variables(member)
            && matches!(*self.data(member), TypeData::Ref { target, .. } if target == filter.generic)
            && let Some(args) = self.resolved_type_arguments(member)
            && !args.contains(&TypeId::VOID)
            && let Some(tag) = args.get(filter.position).and_then(|&it| self.text_of_tag(it))
            && tag != filter.tag
        {
            let filtered = FilteredMember {
                tag,
                instantiations: known.map(|_| self.instantiation_count - count),
            };
            self.members_filtered_by_tag.insert(key, filtered);
        }
        result
    }
}
