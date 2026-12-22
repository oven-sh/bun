//! The order of two type ids in tsgo, where it doesn't depend on the rest of the program.
//!
//! `invokeOnce` infers nothing from `Box<() => Box<A>>` to `Box<() => Box<T>>` if, on both sides, the inner `Box` is newer
//! than the outer one. That's the case unless something has asked for the inner one before. In general any earlier file
//! may have, and `is_at_least_as_new` estimates. But:
//!
//! - Until the check of a call ends, nothing else gets to what's written in the call (`is_created_after_in_call`).
//! - Only its own check gets to what a file without exports declares (`is_created_after_in_file`).
//! - Only the calls of a signature get to its type parameters (`is_left_to_inference`).
//!
//! An inference that's wrongly cut off causes false errors, so a type that's newer by these rules isn't combined with
//! an estimate about the other side. And an inference goes a limited way past an estimate into a type that's nested in
//! itself (`may_be_nested_by_earlier_use`).

use super::infer::Inference;
use super::relate::OnStack;
use super::*;
use smallvec::SmallVec;

/// True if `file` is the first root file, and no other file is checked before it.
pub(crate) fn is_checked_first(files: &Files<'_>, file: FileId) -> bool {
    (files.options.files.first()).is_some_and(|root| **root == *files.module(file).file_name())
        && (files.order.iter()).find(|&&it| !files.skips_type_checking(it)) == Some(&file)
}

/// How a walk comes back to a declaration that it has been in.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Recurrence {
    /// Through a type argument of the previous instantiation, if at all.
    Descends,
    /// To the same type, like an iterator that returns itself.
    Repeats,
    /// In any other way, which may never end.
    Grows,
}

impl Checker<'_, '_> {
    /// True in a build and for lint rules, where no walk of a file decides which of its nodes is evaluated first.
    pub(super) fn is_asked_in_any_order(&self) -> bool {
        self.expected == Requested::Types || self.files().is_compile_build()
    }

    /// The greatest `Recurrence` on `stack`.
    pub(super) fn recurrence(&mut self, stack: &[(TypeId, u32)]) -> Recurrence {
        let all = (1..stack.len()).map(|at| self.recurrence_of(stack[at].0, &stack[..=at]));
        all.fold(Recurrence::Descends, Ord::max)
    }

    /// `part` is the last type of `path`, or a member of an intersection that it has its recursion identities from.
    fn recurrence_of(&mut self, part: TypeId, path: &[(TypeId, u32)]) -> Recurrence {
        if let TypeData::Intersection(members) = self.recursion_identity_target(part).1 {
            let all = members.iter().map(|&it| self.recurrence_of(it, path));
            return all.fold(Recurrence::Descends, Ord::max);
        }
        let last = path.len() - 1;
        let Some(previous) = self.previous_occurrence(part, &path[..last]) else {
            return Recurrence::Descends;
        };
        let mut since = path.iter().rev().take_while(|it| it.0 != previous);
        if previous == path[last].0 {
            Recurrence::Repeats
        } else if since.any(|it| self.is_type_built_from(previous, it.0)) {
            Recurrence::Descends
        } else {
            Recurrence::Grows
        }
    }

    /// True if `is_at_least_as_new` may end the inference `n` whatever its `Recurrence`.
    #[cold]
    pub(super) fn trusts_estimate(&mut self, n: &Inference) -> bool {
        // `is_asked_no_earlier` knows the requests of one file.
        let call = self.stack.iter().rfind(|it| matches!(it, Query::Call(..)));
        let is_in_first_file = self.are_type_errors_read()
            && matches!(call, Some(&Query::Call(file, _)) if is_checked_first(self.files(), file));
        if self.knows_order_of_creation() || n.is_of_call && is_in_first_file {
            // Any statement of that file can decide where the inference ends, and with that the type of an export.
            if let Some(&Query::Call(file, e)) = call
                && !self.knows_order_of_creation()
            {
                let call = &self.hir(file)[e];
                self.note_encounter((file, call.pos, call.end), n.source_stack.len() as u64);
            }
            return true;
        }
        if n.sig.is_none() {
            return false;
        }
        let (sources, targets) = (&n.source_stack, &n.target_stack);
        // From `Box<() => Box<A>>` to another `Box` of a `Box`. Code that uses Effect relies on tsgo stopping there.
        (2..sources.len()).any(|at| {
            let inner = sources[at].0;
            self.data(inner).is_reference_or_type_literal()
                && self.recursion_identity(inner)
                    == self.recursion_identity_of_family(targets[at].0)
                && self
                    .previous_occurrence(inner, &sources[..at])
                    .is_some_and(|outer| {
                        self.has_function_or_literal(outer)
                            && matches!(self.data(inner), TypeData::Ref { .. })
                            && self.types().nesting_order(inner, outer).is_ge()
                    })
        })
    }

    /// The last type on `stack` that has the recursion identity of `t`.
    pub(super) fn previous_occurrence(
        &mut self,
        t: TypeId,
        stack: &[(TypeId, u32)],
    ) -> Option<TypeId> {
        let identity = self.recursion_identity(t);
        let mut types = stack.iter().map(|it| it.0);
        types.rfind(|&it| self.has_matching_recursion_identity(it, identity))
    }

    /// True if the last type on `stack` is at least as new as its `previous_occurrence`. `None` if that isn't known.
    #[inline]
    pub(super) fn is_last_newer_for_certain(
        &mut self,
        stack: &[(TypeId, u32)],
        known: &[OnStack],
    ) -> Option<bool> {
        let (&(t, _), below) = stack.split_last()?;
        let may_be_known = self.visited_file_without_exports.is_some() || self.has_creation(t);
        if !may_be_known || self.knows_order_of_creation() || self.is_asked_in_any_order() {
            return None;
        }
        self.is_newer_by_part(t, t, below, known)
    }

    /// `part` is `t`, or a member of the intersection that `t` has its recursion identities from.
    #[inline(never)]
    fn is_newer_by_part(
        &mut self,
        t: TypeId,
        part: TypeId,
        below: &[(TypeId, u32)],
        known: &[OnStack],
    ) -> Option<bool> {
        match self.recursion_identity_target(part).1 {
            // Some of tsgo's requests for these aren't made here. See `is_asked_no_earlier`.
            TypeData::Fns { .. } => None,
            TypeData::Intersection(members) => {
                let mut is_newer = Some(false);
                for &member in members.iter() {
                    match self.is_newer_by_part(t, member, below, known) {
                        Some(true) => return Some(true),
                        Some(false) => {}
                        None => is_newer = None,
                    }
                }
                is_newer
            }
            _ => {
                let identity = self.recursion_identity(part);
                let previous = below.iter().zip(known).rfind(|(it, known)| {
                    known.may_have(identity) && self.has_matching_recursion_identity(it.0, identity)
                });
                match previous {
                    Some((&(last, _), _)) => (self.is_created_after_in_file(t, last))
                        .or_else(|| self.is_created_after_in_call(t, last)),
                    None => Some(false),
                }
            }
        }
    }

    /// `t.id >= last.id`, if both mention the visited file, and that has no exports.
    fn is_created_after_in_file(&self, t: TypeId, last: TypeId) -> Option<bool> {
        let file = self.visited_file_without_exports?;
        let number = |ty: TypeId| match self.files().module(file).is_leaf() {
            true => ty.is_local().then_some(ty.0),
            false => Some(self.types().creation(ty)?.0),
        };
        let is_after = number(t)? >= number(last)?;
        (self.mentions_file(t, file) && self.mentions_file(last, file)).then_some(is_after)
    }

    /// True if `t` has a `Types::creation` whichever task has created it.
    #[inline]
    fn has_creation(&self, t: TypeId) -> bool {
        self.has_function_or_literal(t) && self.data(t).is_reference_or_type_literal()
    }

    #[inline]
    fn has_function_or_literal(&self, t: TypeId) -> bool {
        (self.types().object_flags(t)).contains(ObjectFlags::HAS_FUNCTION_OR_LITERAL)
    }

    /// `t.id >= last.id`, if the check of a call has created `last`, and both are built from a function or an object literal
    /// that's written in that call.
    ///
    /// Timing has no part in it. Nothing else can create either type before that check ends. Several tasks may be checking
    /// the call, but each asks for the two in the same order, or finds a result of one that has.
    fn is_created_after_in_call(&self, t: TypeId, last: TypeId) -> Option<bool> {
        if !self.has_creation(t) || !self.has_creation(last) {
            return None;
        }
        let (number_of_last, call) = self.types().creation(last)?;
        let (number, _) = self.types().creation(t)?;
        let is_written_in_call = |part: TypeId| match self.data(part) {
            TypeData::Fns { decls, .. } => (decls.first()).is_some_and(|&(file, func)| {
                file == call.file && call.contains(file, self.hir(file)[func].start)
            }),
            &TypeData::Anon {
                origin: Origin::ObjectLiteral(file, e, ..) | Origin::WidenedLiteral(file, e, ..),
                ..
            } => file == call.file && call.contains(file, self.hir(file)[e].pos),
            TypeData::Synth(shape) => {
                (shape.symbol_declared_at).is_some_and(|(file, pos, _)| call.contains(file, pos))
            }
            _ => false,
        };
        let is_entered = |part| self.has_function_or_literal(part);
        let is_of_call = |whole| self.types().has_part(whole, is_entered, is_written_in_call);
        (is_of_call(t) && is_of_call(last)).then_some(number >= number_of_last)
    }

    pub(super) fn is_or_is_built_from(&mut self, whole: TypeId, part: TypeId) -> bool {
        whole == part || self.is_type_built_from(whole, part)
    }

    /// True if nothing asks for the last type of `path`, to which the others lead, before `target` exists. The inference
    /// to `target` is for `type_params`, which are those of `signature`, if there's one.
    pub(super) fn is_left_to_inference(
        &mut self,
        path: &[(TypeId, u32)],
        target: TypeId,
        type_params: &[TypeId],
        signature: Option<SigId>,
    ) -> bool {
        let Some(&(t, _)) = path.last() else {
            return false;
        };
        let mut mentioned: SmallVec<[TypeId; 4]> = SmallVec::from_slice(type_params);
        mentioned.retain(|&mut param| self.is_type_built_from(t, param));
        if mentioned.is_empty() || self.has_checked_type_node(target, &mentioned) {
            return false;
        }
        let Some(signature) = signature else {
            return true;
        };
        // Every member of a class has the type parameters of its constructor.
        let SigData::Decl { file, func, .. } = *self.types().sig(signature) else {
            return false;
        };
        let params = self.sig_params_with_first(signature, 0);
        let required = params.iter().take_while(|it| !it.optional).count();
        let params = self.sig_params_with_first(signature, required);
        // `hasCorrectArity` asks for the types of the rest parameter and of the last required one first.
        let mut asked_first =
            (params.iter().enumerate()).filter(|&(i, it)| i < required || it.is_rest());
        if asked_first.any(|(_, it)| self.is_or_is_built_from(it.ty, t)) {
            return false;
        }
        let Some(at) = (params.iter()).position(|it| self.is_or_is_built_from(it.ty, target))
        else {
            return false;
        };
        // The type of any other is instantiated after the inferences to the return type and to the earlier ones.
        let mut earlier: SmallVec<[TypeId; 8]> = params[..at].iter().map(|it| it.ty).collect();
        earlier.extend(self.sig_this_type(signature));
        // To infer the return type from the body at this point could close a cycle.
        let is_annotated = self.hir(file)[func].ret.is_some();
        let returned = is_annotated.then(|| self.sig_return(signature));
        match returned {
            _ if at + 1 == required => {}
            Some(returned) => earlier.push(returned),
            None => return false,
        }
        for &param in type_params {
            earlier.extend(self.constraint_of_type_param(param));
            earlier.extend(self.default_of_type_param(param));
        }
        if (earlier.iter()).any(|&ty| mentioned.iter().all(|&it| self.is_type_built_from(ty, it))) {
            return false;
        }
        returned.is_none_or(|ty| !path.iter().any(|it| self.is_or_is_built_from(ty, it.0)))
    }

    /// True if `target` is, or is built from, a function type, a type literal or the like that's written in a checked file where
    /// `type_params` are in scope. `checkSourceElement` creates the types inside it first.
    fn has_checked_type_node(&self, target: TypeId, type_params: &[TypeId]) -> bool {
        let is_checked = |part: TypeId| {
            let (file, mapper) = match self.data(part) {
                TypeData::Fns { decls, mapper } => match decls.first() {
                    Some(first) => (first.0, *mapper),
                    None => return false,
                },
                &TypeData::Anon {
                    origin: Origin::TypeLiteral(file, _) | Origin::Mapped(file, _),
                    mapper,
                }
                | &TypeData::Cond { file, mapper, .. } => (file, mapper),
                _ => match self.types().deferred(part) {
                    Some(reference) => (reference.file, reference.mapper),
                    None => return false,
                },
            };
            let mut pairs = self.types().mapping(mapper).iter();
            pairs.any(|pair| pair.0 == pair.1 && type_params.contains(&pair.0))
                && self.reports_semantic_errors(file)
        };
        is_checked(target) || self.types().has_part(target, |_| true, is_checked)
    }
}
