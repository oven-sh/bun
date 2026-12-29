//! Caches the parts of a signature that tsgo stores in fields of the signature and assigns on first use:
//! `Signature.resolvedReturnType` and `resolvedTypePredicate`.
//!
//! Here a signature is a declaration plus a mapper, and each part is derived from them on every read. Deriving a part
//! reads the signature's record, finds the function in its file, looks up an entry in a per-node table, and
//! instantiates the result. `SignatureLinks` caches the derived part per signature, so the next read is a single load.
//!
//! The rule is the same as in `links`: a part is cached once deriving it again would compute nothing and return the
//! same value for the rest of the task.
//! - All of this belongs to one checker, and therefore to one task. None of it is shared, and no id in it outlives
//!   the task.
//! - A return type is cached if it's in `Program::resolved_return_types`, or if it's `instantiate(declared, mapper)`
//!   with `declared` in `Program::fn_return_types`. Nothing in progress may be about to overwrite the entry: the query
//!   that writes it isn't on the stack, and the mapper passes `is_mapper_idle`. The derivation runs under
//!   `derive_settled`.
//! - A type predicate follows the same rule. Its type is `instantiate(declared, mapper)`, where `declared` is the type
//!   of a type node that passes `is_type_node_settled`, or the type in a `Program::type_predicates_from_body` entry
//!   whose function isn't being analyzed. No mapper may be active.
//! - Nothing is read while `index_infos_in_instantiation` is non-empty.
//!
//! A cache hit skips the work that `instantiate` does before it looks anything up. See `links`.

use super::decl::Predicate;
use super::*;
use crate::bind::FnOwner;
use crate::table::{Id, Packed};

/// A `Packed` type, or 0 if the return type isn't cached.
const RETURN_TYPE: usize = 0;
/// 0 if the type predicate isn't cached, 1 if the signature doesn't have one, otherwise 2 + its index in
/// `SignatureLinks::type_predicates`.
const TYPE_PREDICATE: usize = 1;

const CELLS: usize = 2;

type Row = [u32; CELLS];

/// See the module docs.
#[derive(Default)]
pub(super) struct SignatureLinks {
    /// Rows of task-local signatures, indexed by `local_number`.
    own: Vec<Row>,
    /// The directory of `published`.
    directory: Vec<u32>,
    /// Rows of published signatures, one after the other.
    published: crate::local::Pages,
    type_predicates: Vec<Predicate>,
}

impl SignatureLinks {
    /// Resets it to `SignatureLinks::default()` but keeps the allocations.
    pub(super) fn clear(&mut self) {
        let SignatureLinks {
            own,
            directory,
            published,
            type_predicates,
        } = self;
        own.clear();
        directory.clear();
        published.clear();
        type_predicates.clear();
    }

    #[inline]
    fn cell(&self, sig: SigId, at: usize) -> u32 {
        match sig.local_number() {
            Some(index) => self.own.get(index as usize).map_or(0, |row| row[at]),
            None => self
                .published
                .get(&self.directory, sig.0 as usize * CELLS + at),
        }
    }

    fn cell_mut(&mut self, sig: SigId, at: usize) -> &mut u32 {
        match sig.local_number() {
            Some(index) => &mut crate::local::cell_mut(&mut self.own, index)[at],
            None => self
                .published
                .cell(&mut self.directory, sig.0 as usize * CELLS + at),
        }
    }

    fn cache_return_type(&mut self, sig: SigId, ty: TypeId, _: Stored) {
        *self.cell_mut(sig, RETURN_TYPE) = ty.pack();
    }

    /// Returns `None` if the type predicate isn't cached.
    #[inline]
    fn type_predicate(&self, sig: SigId) -> Option<Option<Predicate>> {
        match self.cell(sig, TYPE_PREDICATE) {
            0 => None,
            1 => Some(None),
            at => Some(Some(self.type_predicates[at as usize - 2])),
        }
    }

    fn cache_type_predicate(&mut self, sig: SigId, predicate: Option<Predicate>, _: Stored) {
        let raw = match predicate {
            None => 1,
            Some(predicate) => {
                self.type_predicates.push(predicate);
                self.type_predicates.len() as u32 + 1
            }
        };
        *self.cell_mut(sig, TYPE_PREDICATE) = raw;
    }
}

/// Where `derive_return_type` reads a signature's return type from.
enum ReturnTypeSource {
    /// `Program::resolved_return_types`
    Signature,
    /// `Program::fn_return_types`, instantiated with the mapper, which maps every type parameter to itself.
    Declaration(FileId, FnId, MapperId),
    /// The signature's record, or a class's declared type. Not cached.
    Other,
}

impl<'p, 's> Checker<'p, 's> {
    #[inline]
    pub(super) fn sig_facts(&self, sig: SigId) -> SigFacts {
        match self.types().sig_facts(sig) {
            facts if facts.is_empty() => self.compute_sig_facts(sig),
            facts => facts,
        }
    }

    #[inline(never)]
    fn compute_sig_facts(&self, sig: SigId) -> SigFacts {
        let mut facts = SigFacts::COMPUTED;
        if let SigData::Construct { class, .. } = *self.types().sig(sig) {
            let list = self.files().only_type_param_list(class);
            facts.set(
                SigFacts::NO_TYPE_PARAMETERS,
                list.is_some_and(|it| it.1.is_empty()),
            );
            facts |= SigFacts::NO_THIS_PARAMETER;
        }
        if let SigData::Decl { file, func, mapper } = *self.types().sig(sig) {
            let trees = self.trees_of_any_file(file);
            let declaration = &trees.hir[func];
            // A function expression can take both from its contextual signature.
            if !matches!(trees.bound.fns[func.idx()].owner, FnOwner::Expr(owner) if trees.bound.is_context_sensitive(owner))
            {
                let own = declaration.type_params;
                let is_generic = !own.is_empty() && !self.has_type_arguments_for(mapper, file, own);
                facts.set(SigFacts::NO_TYPE_PARAMETERS, !is_generic);
                // An accessor takes that of the other accessor.
                let may_have_this = declaration.this_param.is_some()
                    || matches!(declaration.kind, FnKind::Getter | FnKind::Setter);
                facts.set(SigFacts::NO_THIS_PARAMETER, !may_have_this);
            }
            // Without a return type, a predicate can be inferred.
            let may_have_predicate = declaration.ret.is_none()
                || matches!(
                    trees.hir[declaration.ret].kind,
                    TypeNodeKind::Predicate { .. }
                );
            facts.set(SigFacts::NO_TYPE_PREDICATE, !may_have_predicate);
        }
        self.types().set_sig_facts(sig, facts);
        facts
    }

    /// True if `mapper` maps each of `type_params` to something else than a clone of it, so that
    /// `sig_type_params_of_declaration` would find none.
    fn has_type_arguments_for(
        &self,
        mapper: MapperId,
        file: FileId,
        type_params: Span<TypeParamId>,
    ) -> bool {
        let is_type_argument = |&&(from, to): &&(TypeId, TypeId)| {
            matches!(*self.data(from), TypeData::TypeParam(of, own, MapperId::IDENTITY)
                if of == file
                    && own.0.wrapping_sub(type_params.start) < type_params.len() as u32
                    && !(self.is_kind(to, tf::TYPE_PARAMETER)
                        && matches!(*self.data(to), TypeData::TypeParam(f, tp, _) if (f, tp) == (of, own))))
        };
        let pairs = self.types().mapping(mapper);
        pairs.iter().filter(is_type_argument).count() == type_params.len()
    }

    /// Returns `signature.resolvedReturnType` if it's cached and safe to read now.
    #[inline]
    pub(super) fn cached_return_type(&mut self, sig: SigId) -> Option<TypeId> {
        let raw = self.signature_links.cell(sig, RETURN_TYPE);
        if raw == 0 || !self.index_infos_in_instantiation.is_empty() {
            return None;
        }
        let return_type = TypeId::unpack(raw);

        Some(return_type)
    }

    fn return_type_source(&self, sig: SigId) -> ReturnTypeSource {
        match *self.types().sig(sig) {
            SigData::Synth(&SynthSig {
                ret: TypeId::UNRESOLVED,
                ref of,
                ..
            }) if of.len() > 1 => ReturnTypeSource::Signature,
            SigData::WithReturn {
                sig: of,
                ret: TypeId::UNRESOLVED,
            } if self.is_optional_call_signature_of(of) => ReturnTypeSource::Signature,
            SigData::Decl { mapper, .. } if self.is_instantiating(mapper) => {
                ReturnTypeSource::Signature
            }
            SigData::Decl { file, func, mapper } => {
                ReturnTypeSource::Declaration(file, func, mapper)
            }
            _ => ReturnTypeSource::Other,
        }
    }

    /// `sig_return` on a cache miss.
    #[inline(never)]
    pub(super) fn derive_and_cache_return_type(&mut self, sig: SigId) -> TypeId {
        let source = self.return_type_source(sig);
        if matches!(source, ReturnTypeSource::Other) {
            return self.derive_return_type(sig);
        }
        let is_idle = |c: &Self, q: Query| !c.is_in_flight(q);
        let (ty, stored) = self.derive_settled(
            |c| c.derive_return_type(sig),
            |c, _| match source {
                ReturnTypeSource::Signature => {
                    (c.p.resolved_return_types.get(&c.task, &sig)).is_some()
                        && is_idle(c, Query::ReturnOfSignature(sig))
                }
                ReturnTypeSource::Declaration(file, func, mapper) => {
                    (c.p.fn_return_types.get(&c.task, &(file, func))).is_some()
                        && is_idle(c, Query::Return(file, func))
                        && c.is_mapper_idle(mapper)
                }
                ReturnTypeSource::Other => false,
            },
        );
        if let Some(stored) = stored {
            self.signature_links.cache_return_type(sig, ty, stored);
        }
        ty
    }

    /// Returns `signature.resolvedTypePredicate` if it's cached and safe to read now.
    #[inline]
    pub(super) fn cached_type_predicate(&mut self, sig: SigId) -> Option<Option<Predicate>> {
        let predicate_entry = self.signature_links.type_predicate(sig)?;
        if !self.index_infos_in_instantiation.is_empty() {
            return None;
        }

        Some(predicate_entry)
    }

    /// `sig_predicate` on a cache miss.
    #[inline(never)]
    pub(super) fn derive_and_cache_type_predicate(&mut self, sig: SigId) -> Option<Predicate> {
        // Every other kind of signature forwards to another signature, doesn't have a predicate, or combines several
        // predicates.
        let SigData::Decl { file, func, .. } = *self.types().sig(sig) else {
            return self.derive_type_predicate(sig);
        };
        let (predicate, stored) = self.derive_settled(
            |c| c.derive_type_predicate(sig),
            |c, _| c.is_type_predicate_settled(file, func),
        );
        if let Some(stored) = stored {
            (self.signature_links).cache_type_predicate(sig, predicate, stored);
        }
        predicate
    }

    /// True if the entries that `derive_type_predicate` reads for a signature of `func` won't be overwritten. This
    /// check must not create anything, so it can't recompute which mappers `instantiate_result_of_sig` used. It
    /// requires that no mapper is active instead.
    fn is_type_predicate_settled(&self, file: FileId, func: FnId) -> bool {
        let hir = &self.trees_of_any_file(file).hir;
        let annotation = hir[func].ret;
        let is_declared_type_settled = if annotation.is_none() {
            self.is_inferred_predicate_settled(file, func)
        } else {
            match hir[annotation].kind {
                TypeNodeKind::Predicate { ty, .. } if ty.is_some() => {
                    self.is_type_node_settled(file, ty)
                }
                _ => true,
            }
        };
        is_declared_type_settled && self.active_mappers.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::{CELLS, SignatureLinks};
    use crate::atom::known;
    use crate::check::decl::Predicate;
    use crate::check::task::Stored;
    use crate::local::{LOCAL, PAGE};
    use crate::types::{SigId, TypeId};

    #[test]
    fn each_signature_has_its_own_row() {
        let page = (PAGE / CELLS) as u32;
        let sigs = [0, page - 1, page, 5 * page, LOCAL, LOCAL | 1, LOCAL | 1000].map(SigId);
        let mut links = SignatureLinks::default();
        let predicate = |at: usize| Predicate {
            param: Some(at),
            name: known::value,
            ty: Some(TypeId(at as u32)),
            asserts: false,
        };
        for sig in sigs {
            assert_eq!(links.cell(sig, super::RETURN_TYPE), 0);
            assert_eq!(links.type_predicate(sig), None);
        }
        for (at, sig) in sigs.into_iter().enumerate() {
            links.cache_return_type(sig, TypeId(at as u32), Stored::new());
            let expected_predicate = (at % 2 == 0).then(|| predicate(at));
            links.cache_type_predicate(sig, expected_predicate, Stored::new());
        }
        for (at, sig) in sigs.into_iter().enumerate() {
            assert_eq!(links.cell(sig, super::RETURN_TYPE), at as u32 + 1);
            let expected_predicate = (at % 2 == 0).then(|| predicate(at));
            assert_eq!(links.type_predicate(sig), Some(expected_predicate));
        }
        for other in [1, page + 1, 6 * page, LOCAL | 2, LOCAL | 1001].map(SigId) {
            assert_eq!(links.cell(other, super::RETURN_TYPE), 0);
            assert_eq!(links.type_predicate(other), None);
        }
        // Only pages with a cached row are allocated.
        assert_eq!(links.published.len(), 3);
        links.clear();
        for sig in sigs {
            assert_eq!(links.cell(sig, super::RETURN_TYPE), 0);
            assert_eq!(links.type_predicate(sig), None);
        }
        // A row added after `clear` starts empty.
        links.cache_type_predicate(sigs[0], None, Stored::new());
        assert_eq!(links.cell(sigs[0], super::RETURN_TYPE), 0);
    }
}
