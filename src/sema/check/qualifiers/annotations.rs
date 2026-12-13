//! What annotations say about origins.

use super::super::*;
use super::Origins;
use super::value::{Promise, Value};
use super::vocabulary::{Vocabulary, operand_text, qualifier_of};
use crate::bind::Decl;
use crate::hir::{Func, Keyword, QualifierKind, TupleElem, TupleElemForm, TypeNodeKind};
use crate::util::FxHashSet;
use smallvec::SmallVec;

/// How many aliases and interfaces are followed from one annotation.
const MAX_STEPS: u32 = 8;

/// How deep the parts of a declared type are told apart.
const MAX_DEPTH: u32 = 5;

/// An annotation in a file.
pub(super) type Place = (FileId, TypeNodeId);

/// Whether a type has an origin anywhere in it.
pub(in crate::check) type TypesWithOrigins = FxHashMap<(Place, Held), bool>;

/// What to look for in a type.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
pub(in crate::check) enum Held {
    Origin,
    /// A function type whose qualifiers a function has to agree with.
    Function,
}

impl<'p, 's> Checker<'p, 's> {
    /// The origin after the `by` that is written at `ty` itself.
    pub(super) fn written_origin(
        &self,
        vocabulary: &Vocabulary<'_>,
        (file, ty): Place,
    ) -> Option<Origins> {
        let hir = self.hir(file);
        let by = qualifier_of(hir, ty, QualifierKind::By)?;
        let name = operand_text(hir, &by);
        match hir.kind {
            FileKind::Declaration => vocabulary.find_or_undeclared(&name),
            _ => vocabulary.find(&name),
        }
    }

    /// The origin that a value needs at this type, and the part of the type that says so. A union asks for what its least
    /// trusted member takes.
    pub(super) fn accepted_origin(
        &mut self,
        vocabulary: &Vocabulary<'_>,
        place: Place,
    ) -> Option<(Origins, Place)> {
        self.accepted_origin_in(vocabulary, place, MAX_STEPS)
    }

    #[optimize(size)]
    fn accepted_origin_in(
        &mut self,
        vocabulary: &Vocabulary<'_>,
        place: Place,
        steps: u32,
    ) -> Option<(Origins, Place)> {
        if let Some(origin) = self.written_origin(vocabulary, place) {
            return Some((origin, place));
        }
        let place = self.resolved_place(place);
        if let Some(origin) = self.written_origin(vocabulary, place) {
            return Some((origin, place));
        }
        let hir = self.hir(place.0);
        let (list, is_union) = match hir[place.1].kind {
            TypeNodeKind::Union(list) => (list, true),
            TypeNodeKind::Intersection(list) => (list, false),
            _ => return None,
        };
        let is_nothing = |part: TypeNodeId| {
            let nothing = [Keyword::Undefined, Keyword::Null, Keyword::Void];
            match hir[part].kind {
                TypeNodeKind::Keyword(it) => nothing.contains(&it),
                TypeNodeKind::StringLit(_)
                | TypeNodeKind::NumberLit(_)
                | TypeNodeKind::BoolLit(_) => !self.has_origin_written((place.0, part)),
                _ => false,
            }
        };
        let mut accepted: Option<(Origins, Place)> = None;
        let parts: SmallVec<[TypeNodeId; 4]> =
            hir.ids(list).filter(|&it| !is_nothing(it)).collect();
        for part in parts {
            let part = self.resolved_place((place.0, part));
            let origin = match self.hir(part.0)[part.1].kind {
                TypeNodeKind::Union(_) | TypeNodeKind::Intersection(_) if steps > 0 => self
                    .accepted_origin_in(vocabulary, part, steps - 1)
                    .map(|it| it.0),
                _ => self.written_origin(vocabulary, part),
            };
            match (origin, accepted) {
                (None, _) if is_union => return None,
                (None, _) => {}
                (Some(origin), Some((known, _)))
                    if vocabulary.is_trusted(origin, known) == is_union => {}
                (Some(origin), _) => accepted = Some((origin, part)),
            }
        }
        accepted
    }

    /// The declaration that a type reference names, and for an interface all of them.
    #[optimize(size)]
    pub(in crate::check) fn declarations_named_by(
        &mut self,
        (file, ty): Place,
    ) -> SmallVec<[(FileId, Decl); 2]> {
        let TypeNodeKind::Ref { name, .. } = self.hir(file)[ty].kind else {
            return SmallVec::new();
        };
        let scope = self.bound(file).type_scope.get(ty.idx());
        let symbol =
            scope.and_then(|&scope| self.resolve_type_reference_name(file, scope, name, true));
        let Some(symbol) = symbol else {
            return SmallVec::new();
        };
        let declarations = self.files().decls_of(symbol);
        let is_type = |it: &&(FileId, Decl)| {
            matches!(it.1, Decl::Alias(_) | Decl::Interface(_) | Decl::Class(_))
        };
        declarations.iter().filter(is_type).copied().collect()
    }

    fn is_named(&self, (file, ty): Place, names: &[&[u8]]) -> bool {
        let hir = self.hir(file);
        match hir[ty].kind {
            TypeNodeKind::Ref { name, .. } if name.len() == 1 => {
                names.contains(&self.files().atoms.bytes(hir[name.at(0)].text))
            }
            _ => false,
        }
    }

    /// The type that `place` stands for: the target of an alias, and the argument of a type that keeps the properties of
    /// what it's given.
    #[optimize(size)]
    pub(super) fn resolved_place(&mut self, mut place: Place) -> Place {
        for _ in 0..MAX_STEPS {
            let hir = self.hir(place.0);
            place = match hir[place.1].kind {
                TypeNodeKind::Readonly(inner) => (place.0, inner),
                // `T | null`
                TypeNodeKind::Union(list) => {
                    let mut parts = hir.ids(list).filter(|&part| !is_nothing(hir, part));
                    match (parts.next(), parts.next()) {
                        (Some(only), None) => (place.0, only),
                        _ => return place,
                    }
                }
                TypeNodeKind::Ref { args, .. }
                    if args.len() == 1
                        && self.is_named(place, &[b"Readonly", b"Partial", b"Required"]) =>
                {
                    (place.0, hir.id_at(args, 0))
                }
                TypeNodeKind::Ref { args, .. }
                    if args.len() == 2 && self.is_named(place, &[b"Omit", b"Pick"]) =>
                {
                    (place.0, hir.id_at(args, 0))
                }
                TypeNodeKind::Ref { .. } => {
                    let declarations = self.declarations_named_by(place);
                    let Some(&(file, Decl::Alias(alias))) = declarations.first() else {
                        return place;
                    };
                    // The origins of the arguments belong to this reference.
                    let args = self.argument_places(place);
                    if args.iter().any(|&it| self.has_origin_written(it)) {
                        return place;
                    }
                    (file, self.hir(file)[alias].ty)
                }
                _ => return place,
            };
            if place.1.is_none() || self.has_origin_written(place) {
                return place;
            }
        }
        place
    }

    fn argument_places(&self, (file, ty): Place) -> SmallVec<[Place; 2]> {
        let hir = self.hir(file);
        match hir[ty].kind {
            TypeNodeKind::Ref { args, .. } => hir.ids(args).map(|it| (file, it)).collect(),
            _ => SmallVec::new(),
        }
    }

    fn has_origin_written(&self, (file, ty): Place) -> bool {
        qualifier_of(self.hir(file), ty, QualifierKind::By).is_some()
    }

    /// The members of an object type, with those that it inherits behind its own.
    #[optimize(size)]
    fn members_of_place(&mut self, place: Place, steps: u32) -> Vec<(FileId, MemberId)> {
        let hir = self.hir(place.0);
        let in_file =
            |file: FileId, members: Span<MemberId>| members.iter().map(move |m| (file, m));
        match hir[place.1].kind {
            TypeNodeKind::Object(members) => in_file(place.0, members).collect(),
            TypeNodeKind::Intersection(list) | TypeNodeKind::Union(list) if steps > 0 => {
                let parts: SmallVec<[TypeNodeId; 4]> = hir.ids(list).collect();
                let parts = parts.into_iter();
                parts
                    .flat_map(|part| {
                        let part = self.resolved_place((place.0, part));
                        match part.1.some() {
                            Some(_) => self.members_of_place(part, steps - 1),
                            None => Vec::new(),
                        }
                    })
                    .collect()
            }
            TypeNodeKind::Ref { .. } if steps > 0 => {
                let (mut all, mut bases) = (Vec::new(), Vec::new());
                for (file, declaration) in self.declarations_named_by(place) {
                    let hir = self.hir(file);
                    match declaration {
                        Decl::Interface(interface) => {
                            all.extend(in_file(file, hir[interface].members));
                            let extended = hir.ids(hir[interface].extends);
                            bases.extend(extended.map(|base| (file, base)));
                        }
                        Decl::Class(class) => all.extend(in_file(file, hir[class].members)),
                        _ => {}
                    }
                }
                for base in bases {
                    all.extend(self.members_of_place(base, steps - 1));
                }
                all
            }
            _ => Vec::new(),
        }
    }

    pub(super) fn type_of_member(&self, (file, member): (FileId, MemberId)) -> Option<Place> {
        let hir = self.hir(file);
        let Member { kind, ty, func, .. } = hir[member];
        let ty = match kind {
            MemberKind::Property => ty,
            MemberKind::IndexSignature if ty.is_none() => hir[func.some()?].ret,
            MemberKind::IndexSignature => ty,
            MemberKind::Getter => hir[func.some()?].ret,
            MemberKind::Setter => hir[hir[func.some()?].params.iter().next()?].ty,
            _ => return None,
        };
        ty.some().map(|ty| (file, ty))
    }

    /// The annotation of the property `name`, or of the elements if there is no `name`.
    #[optimize(size)]
    pub(super) fn property_place(&mut self, place: Place, name: Option<Atom>) -> Option<Place> {
        place.1.some()?;
        let place = self.resolved_place(place);
        let hir = self.hir(place.0);
        match hir[place.1].kind {
            TypeNodeKind::Array(element) => {
                return name.is_none().then_some((place.0, element));
            }
            TypeNodeKind::Ref { args, .. } if !args.is_empty() => {
                if args.len() == 2 && self.is_named(place, &[b"Record"]) {
                    return Some((place.0, hir.id_at(args, 1)));
                }
                let maps: [&[u8]; 3] = [b"Map", b"ReadonlyMap", b"WeakMap"];
                if name.is_none() && args.len() == 2 && self.is_named(place, &maps) {
                    return Some((place.0, hir.id_at(args, 1)));
                }
                let lists: [&[u8]; 10] = [
                    b"Array",
                    b"ReadonlyArray",
                    b"Set",
                    b"Iterable",
                    b"IterableIterator",
                    b"Iterator",
                    b"Generator",
                    b"AsyncIterable",
                    b"AsyncIterableIterator",
                    b"AsyncGenerator",
                ];
                if name.is_none() && self.is_named(place, &lists) {
                    return Some((place.0, hir.id_at(args, 0)));
                }
            }
            _ => {}
        }
        let members = self.members_of_place(place, MAX_STEPS);
        let hir_of = |it: &(FileId, MemberId)| self.hir(it.0);
        let named = members.iter().find(|it| {
            let member = &hir_of(it)[it.1];
            name.is_some() && member.key.name() == name && !member.flags.contains(Flags::STATIC)
        });
        let index = members
            .iter()
            .find(|it| hir_of(it)[it.1].kind == MemberKind::IndexSignature);
        self.type_of_member(*named.or(index)?)
    }

    /// `T` of `Promise<T>`, or `None` for any other type.
    pub(super) fn promised_place(&mut self, place: Place) -> Option<Place> {
        place.1.some()?;
        let place = self.resolved_place(place);
        let hir = self.hir(place.0);
        match hir[place.1].kind {
            TypeNodeKind::Ref { args, .. }
                if !args.is_empty() && self.is_named(place, &[b"Promise", b"PromiseLike"]) =>
            {
                Some((place.0, hir.id_at(args, 0)))
            }
            _ => None,
        }
    }

    /// What a promise of this type rejects with: `E` of `Promise<T, E>`.
    pub(super) fn rejection_place(&mut self, place: Place) -> Option<Place> {
        place.1.some()?;
        let place = self.resolved_place(place);
        let rejects = qualifier_of(self.hir(place.0), place.1, QualifierKind::Rejects)?;
        Some((place.0, rejects.operand_ty))
    }

    /// `throws never` or `Promise<T, never>`, on a return type.
    pub(super) fn says_never(&self, file: FileId, ret: TypeNodeId) -> bool {
        let hir = self.hir(file);
        let mut all = super::qualifiers_of(hir, ret).iter();
        let thrown =
            all.find(|it| matches!(it.kind, QualifierKind::Throws | QualifierKind::Rejects));
        thrown.is_some_and(|it| is_never(hir, it.operand_ty))
    }

    pub(in crate::check) fn only_call_signature(&mut self, ty: TypeId) -> Option<SigId> {
        match self.structured_members(ty)?.call_signatures() {
            &[only] => Some(only),
            _ => None,
        }
    }

    /// The parts of a type that hold an origin, with their names. Elements have none.
    #[optimize(size)]
    pub(super) fn parts_with_origins(
        &mut self,
        place: Place,
    ) -> SmallVec<[(Option<Atom>, Place); 2]> {
        let mut parts = SmallVec::new();
        if !self.holds_origin(place) {
            return parts;
        }
        let resolved = self.resolved_place(place);
        if let TypeNodeKind::Tuple(elements) = self.hir(resolved.0)[resolved.1].kind {
            for (index, it) in elements.iter().enumerate() {
                let TupleElem { ty, form, .. } = self.hir(resolved.0)[it];
                let part = (resolved.0, ty);
                if self.holds_origin(part) {
                    let name = (form != TupleElemForm::Rest).then(|| self.name_of_element(index));
                    parts.push((name, part));
                }
            }
            return parts;
        }
        let mut seen: SmallVec<[Atom; 8]> = SmallVec::new();
        for it in self.members_of_place(resolved, MAX_STEPS) {
            let Some(name) = self.hir(it.0)[it.1].key.name() else {
                continue;
            };
            if seen.contains(&name) {
                continue;
            }
            seen.push(name);
            if let Some(part) = self.type_of_member(it)
                && self.holds_origin(part)
            {
                parts.push((Some(name), part));
            }
        }
        if let Some(part) = self.property_place(place, None)
            && self.holds_origin(part)
        {
            parts.push((None, part));
        }
        parts
    }

    pub(super) fn name_of_element(&self, index: usize) -> Atom {
        (self.files().atoms).intern(index.to_string().as_bytes())
    }

    /// The types of the elements of a tuple.
    pub(super) fn tuple_places(&mut self, place: Place) -> Option<Vec<Place>> {
        let (file, ty) = self.resolved_place(place);
        let hir = self.hir(file);
        match hir[ty.some()?].kind {
            TypeNodeKind::Tuple(elements) => {
                Some(elements.iter().map(|it| (file, hir[it].ty)).collect())
            }
            _ => None,
        }
    }

    /// True if `by` is written somewhere in the type.
    pub(super) fn holds_origin(&mut self, place: Place) -> bool {
        self.holds(place, Held::Origin)
    }

    #[optimize(size)]
    pub(super) fn holds(&mut self, place: Place, what: Held) -> bool {
        if place.1.is_none() {
            return false;
        }
        if let Some(&known) = self.types_with_origins.get(&(place, what)) {
            return known;
        }
        // If it's nowhere, it's in none of the types that were looked at.
        let mut seen: FxHashSet<Place> = FxHashSet::default();
        let mut open = vec![place];
        while let Some(next) = open.pop() {
            if next.1.is_none() || !seen.insert(next) {
                continue;
            }
            match self.types_with_origins.get(&(next, what)) {
                Some(true) => {
                    self.types_with_origins.insert((place, what), true);
                    return true;
                }
                Some(false) => continue,
                None => {}
            }
            let is_found = match what {
                Held::Origin => self.has_origin_written(next),
                Held::Function => self.is_checked_function(next),
            };
            if is_found {
                self.types_with_origins.insert((next, what), true);
                self.types_with_origins.insert((place, what), true);
                return true;
            }
            self.push_parts(next, &mut open);
        }
        (self.types_with_origins).extend(seen.into_iter().map(|it| ((it, what), false)));
        false
    }

    fn is_checked_function(&mut self, (file, ty): Place) -> bool {
        let TypeNodeKind::Fn(function) = self.hir(file)[ty].kind else {
            return false;
        };
        let hir = self.hir(file);
        let Func { ret, params, .. } = hir[function];
        self.says_never(file, ret)
            || self.holds_origin((file, ret))
            || params
                .iter()
                .any(|it| self.holds_origin((file, hir[it].ty)))
    }

    #[optimize(size)]
    fn push_parts(&mut self, place: Place, open: &mut Vec<Place>) {
        let resolved = self.resolved_place(place);
        if resolved != place {
            open.push(resolved);
            return;
        }
        let hir = self.hir(place.0);
        match hir[place.1].kind {
            TypeNodeKind::Array(element) => open.push((place.0, element)),
            TypeNodeKind::Union(list)
            | TypeNodeKind::Intersection(list)
            | TypeNodeKind::Ref { args: list, .. } => {
                open.extend(hir.ids(list).map(|part| (place.0, part)));
            }
            TypeNodeKind::Tuple(elements) => {
                open.extend(elements.iter().map(|it| (place.0, hir[it].ty)));
            }
            _ => {}
        }
        // A type of the standard library has no origins of its own.
        for it in self.members_of_place(place, MAX_STEPS) {
            if !self.files().module(it.0).is_lib() {
                open.extend(self.type_of_member(it));
            }
        }
    }

    /// What a value of this type has. `None` if the annotation says nothing about it.
    pub(super) fn declared_value(
        &mut self,
        vocabulary: &Vocabulary<'_>,
        place: Place,
    ) -> Option<Value> {
        self.declared_value_in(vocabulary, place, MAX_DEPTH)
    }

    #[optimize(size)]
    fn declared_value_in(
        &mut self,
        vocabulary: &Vocabulary<'_>,
        place: Place,
        depth: u32,
    ) -> Option<Value> {
        if depth == 0 {
            return None;
        }
        if let Some(inner) = self.promised_place(place) {
            let promise = self.resolved_place(place);
            let written = self.written_origin(vocabulary, promise).map(Value::of);
            let value = match written {
                Some(value) => Some(value),
                None => self.declared_value_in(vocabulary, inner, depth - 1),
            };
            let rejection = self.rejection_place(place);
            if value.is_none() && rejection.is_none() {
                return None;
            }
            let rejects = match rejection {
                Some((file, ty)) if is_never(self.hir(file), ty) => None,
                Some(place) => {
                    let thrown = self.declared_value_in(vocabulary, place, depth - 1);
                    Some(thrown.map_or(0, |it| it.whole().origins))
                }
                None => None,
            };
            return Some(Value::of_promise(Promise {
                value: value.unwrap_or_default(),
                rejects,
                gives: Vec::new(),
            }));
        }
        if place.1.is_none() || !self.holds_origin(place) {
            return None;
        }
        if let Some((origin, _)) = self.accepted_origin(vocabulary, place) {
            return Some(Value::of(origin));
        }
        let resolved = self.resolved_place(place);
        if let Some(origin) = self.written_origin(vocabulary, resolved) {
            return Some(Value::of(origin));
        }
        let hir = self.hir(resolved.0);
        if let TypeNodeKind::Union(list) = hir[resolved.1].kind {
            let parts: SmallVec<[TypeNodeId; 4]> = hir.ids(list).collect();
            let mut all = Value::default();
            for part in parts {
                let part = self.declared_value_in(vocabulary, (resolved.0, part), depth - 1);
                all.join(&part.unwrap_or_default());
            }
            return Some(all);
        }
        let (mut named, mut rest) = (Vec::new(), Value::default());
        // What a generic type of any other kind holds.
        let held: SmallVec<[TypeNodeId; 4]> = match hir[resolved.1].kind {
            TypeNodeKind::Ref { args, .. } => hir.ids(args).collect(),
            _ => SmallVec::new(),
        };
        for part in held {
            let part = self.declared_value_in(vocabulary, (resolved.0, part), depth - 1);
            rest.join(&part.unwrap_or_default());
        }
        for (name, part) in self.parts_with_origins(place) {
            let part = self.declared_value_in(vocabulary, part, depth - 1);
            match (name, part) {
                (Some(name), Some(part)) => named.push((name, part)),
                (None, Some(part)) => rest.join(&part),
                (_, None) => {}
            }
        }
        Some(Value::of_parts(named, rest))
    }

    /// The text of an annotation up to its first qualifier.
    pub(super) fn text_before_qualifiers(&self, (file, ty): Place) -> Vec<u8> {
        let hir = self.hir(file);
        let all = super::qualifiers_of(hir, ty);
        let start = hir[ty].pos as usize;
        let end = all.iter().map(|it| it.pos).min().unwrap_or(hir[ty].end) as usize;
        (hir.text.get(start..end).unwrap_or_default())
            .trim_ascii()
            .to_vec()
    }
}

fn is_nothing(hir: &hir::File<'_>, ty: TypeNodeId) -> bool {
    let nothing = [Keyword::Undefined, Keyword::Null, Keyword::Void];
    matches!(hir[ty].kind, TypeNodeKind::Keyword(it) if nothing.contains(&it))
}

pub(super) fn is_never(hir: &hir::File<'_>, ty: TypeNodeId) -> bool {
    ty.is_some() && matches!(hir[ty].kind, TypeNodeKind::Keyword(Keyword::Never))
}
