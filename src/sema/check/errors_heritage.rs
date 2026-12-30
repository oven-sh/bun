//! A class or an interface checked against its base types and implemented types, and members against index signatures:
//! 2415 2416 2417 2420 2720 2430 2884 2320; 2515 2653 2654 2655 2656 2650, 2610 2611, 2423 2425 2426; 2411 2413.
//!
//! Mirrors `checkClassLikeDeclaration`, `issueMemberSpecificError`, `checkKindsOfPropertyMemberOverrides`,
//! `checkInterfaceDeclaration`, `checkInheritedPropertiesAreIdentical` and `checkIndexConstraints` in TypeScript
//! 7.1's checker.go.

use super::relate::Relation;
use super::sink::held;
use super::*;
use crate::bind::{ClassOwner, Decl, FnOwner, MemberOwner};
use crate::util::FxHashSet;
use bun_sort::SortByNumber;
use smallvec::SmallVec;
use std::rc::Rc;

/// The arguments `checkIndexConstraints` passes on.
struct IndexConstraints<'a> {
    file: FileId,
    /// `t`
    ty: TypeId,
    /// `getIndexInfosOfType(t)`
    infos: &'a [IndexInfo],
    /// The members declared directly in the declarations of `t.symbol`, in ascending order.
    locals: &'a [(FileId, Span<MemberId>)],
    /// `interfaceDeclaration`, for a property and an index signature that come from different base interfaces.
    interface: Option<(Node, Sym)>,
}

/// What `Checker::single_prop` finds.
struct SingleProp<'a> {
    /// `singleProp`
    prop: &'a Prop<'a>,
    /// The intersection's property is a clone of `singleProp`, one per intersection.
    merged_instantiations: bool,
    /// `getTargetSymbol(singleProp)`
    target: &'a Prop<'a>,
    /// For a member of a generic class or interface, `instantiation_of_member`.
    instantiation: Option<TypeId>,
}

/// `getParentOfSymbol(getSymbolOfDeclaration(m)) == t.symbol`. `locals` is `IndexConstraints::locals`.
fn is_local(locals: &[(FileId, Span<MemberId>)], f: FileId, m: MemberId) -> bool {
    let next =
        locals.partition_point(|&(local, span)| (local.0, span.start as usize) <= (f.0, m.idx()));
    next != 0 && locals[next - 1].0 == f && locals[next - 1].1.range().contains(&m.idx())
}

impl IndexConstraints<'_> {
    /// `localIndexDeclaration`
    fn local_index(&self, c: &Checker<'_, '_>, info: &IndexInfo) -> Option<(FileId, Node)> {
        let (f, m) = info.declaration?;
        is_local(self.locals, f, m).then(|| (f, c.hir(f).node(m)))
    }
}

/// Where the properties of a type are declared. Each file reports what stands in it, so the check in one file must not
/// look at all the properties.
pub(super) struct LocalProperties {
    /// `IndexConstraints::locals`
    locals: SmallVec<[(FileId, Span<MemberId>); 2]>,
    /// `localPropDeclaration` of each property of the shape.
    declarations: Vec<Option<(FileId, Node)>>,
    /// The properties that have one in a file, and those that have none, as indices.
    in_file: FxHashMap<FileId, Vec<u32>>,
    nowhere: Vec<u32>,
}

/// The facts about all the declarations of an interface that the check of one of them needs. An interface can have a
/// declaration in every file, so the check of one declaration must not look at all the others.
pub(super) struct InterfaceDeclarations {
    /// `ast.GetDeclarationOfKind(t.symbol, ast.KindInterfaceDeclaration)`
    first: Option<(FileId, InterfaceId)>,
    /// The first in program order in each file.
    first_in_file: FxHashMap<FileId, InterfaceId>,
}

impl Checker<'_, '_> {
    pub(super) fn check_class_heritage(&mut self, file: FileId, c: ClassId) {
        let hir = self.hir(file);
        let class = &hir[c];
        let sym = self.class_sym(file, c);
        let class_type = self.declared_type(sym);
        let name_or_node = self.error_range_of_class(file, c).0;
        let this = self.intern(TypeData::ThisParam(sym));
        if class.extends.is_some()
            && let Some(&base) = self.base_types(sym).first()
        {
            match self.unrelated_with_this_argument(class_type, base, this, false) {
                Some(with_this) => {
                    self.members(class_type);
                    self.issue_member_specific_error(file, c, with_this, 2415);
                }
                // The static side is checked only if the instance side has no error.
                None => {
                    let static_type = self.type_of_symbol(sym);
                    let base_constructor = self.base_constructor_type_of_class(sym);
                    let static_base = self.apparent_type(base_constructor);
                    if !self.is_assignable_to_type_without_signatures(static_type, static_base) {
                        let at = (file, name_or_node, 0);
                        self.report_static_side(at, static_type, static_base);
                    }
                }
            }
            self.check_kinds_of_property_member_overrides(file, c, sym, class_type, base);
        }
        for node in hir.ids(class.implements) {
            let implemented = self.type_from_node(file, node);
            let implemented = self.reduced(implemented);
            if self.is_any(implemented) {
                continue;
            }
            // `isValidBaseType`: a type that can't be implemented isn't compared. That error is reported with the other
            // class checks.
            if !self.is_valid_base_type(implemented) {
                continue;
            }
            let is_class = matches!(
                self.symbol_of_type(implemented),
                Some(super::errors_small::SymbolAtLocation::Symbol(symbol))
                    if self.files().flags(symbol).contains(SymFlags::CLASS)
            );
            if let Some(with_this) =
                self.unrelated_with_this_argument(class_type, implemented, this, false)
            {
                let generic_diag = if is_class { 2720 } else { 2420 };
                // A limit that they reach is reported at the class, not at the member that needs them.
                self.members(class_type);
                self.issue_member_specific_error(file, c, with_this, generic_diag);
            }
        }
        let locals = self.members_of_declarations(sym);
        self.check_index_constraints(file, class_type, Ok(&locals), ClassSide::Instance, None);
        let static_type = self.type_of_symbol(sym);
        self.check_index_constraints(file, static_type, Ok(&locals), ClassSide::Static, None);
    }

    /// The members whose `getParentOfSymbol` is `sym`: those of the class and of every interface merged with it.
    fn members_of_declarations(&self, sym: Sym) -> SmallVec<[(FileId, Span<MemberId>); 2]> {
        let mut members = SmallVec::new();
        for &(f, d) in self.files().decls_of(sym).iter() {
            match d {
                Decl::Interface(id) => members.push((f, self.hir(f)[id].members)),
                Decl::Class(c) => members.push((f, self.hir(f)[c].members)),
                _ => {}
            }
        }
        members
    }

    /// True if `source` is assignable to `getTypeWithoutSignatures(ty)`. A source is related to an intersection if it's
    /// related to each member (`typeRelatedToEachType`) and has the properties of the whole (`propertiesRelatedTo`).
    /// tsgo runs the comparison once, with an `errorNode`. That run is `report_static_side`.
    fn is_assignable_to_type_without_signatures(&mut self, source: TypeId, ty: TypeId) -> bool {
        if !self.is_intersection(ty) {
            let target = self.type_without_signatures(ty);
            return self.is_assignable_on_trial(source, target);
        }
        for &member in self.constituents(ty) {
            let target = self.type_without_signatures(member);
            if !self.is_assignable_on_trial(source, target) {
                return false;
            }
        }
        let properties = self.type_of_properties(ty);
        self.is_assignable_on_trial(source, properties)
    }

    /// See `try_is_type_related_to`. Nothing is reported, and an overflow counts as unrelated.
    fn is_assignable_on_trial(&mut self, source: TypeId, target: TypeId) -> bool {
        self.try_is_type_related_to(source, target, Relation::Assignable, true) == Ok(true)
    }

    /// 2417: `checkTypeAssignableTo(staticType, getTypeWithoutSignatures(staticBaseType), ..)` failed.
    fn report_static_side(
        &mut self,
        at: (FileId, u32, u32),
        static_type: TypeId,
        static_base: TypeId,
    ) {
        let members = self.members_of_type_without_signatures(static_base);
        let printed: SmallVec<[TypeId; 4]> = members.iter().map(|member| member.1).collect();
        let printed = match printed[..] {
            [only] => only,
            _ => self.intersection(&printed),
        };
        let (heir, base) = self.type_names_for_error_display(static_type, printed);
        // `typeRelatedToEachType` reports the first member that the source isn't related to. If it's related to each,
        // `propertiesRelatedTo` compares with the intersection's properties.
        let mut unrelated = None;
        if members.len() > 1 {
            for &member in &members {
                if !self.is_assignable_on_trial(static_type, member.0) {
                    unrelated = Some(member);
                    break;
                }
            }
        }
        let (target, display_type, head, level) = match (unrelated, &members[..]) {
            (Some((bare, display_type)), _) => (bare, display_type, None, 1),
            (None, &[(bare, display_type)]) => (bare, display_type, Some(2417), 0),
            (None, _) => (self.type_of_properties(static_base), printed, Some(2417), 0),
        };
        let (lines, related) = self.relation_lines_with_related(static_type, target, head, level);
        // `r.overflow`: that's the whole diagnostic, and it's about the two types passed in.
        if lines.first().is_some_and(|line| line.code == 2859) {
            let types = [Arg::Type(static_type), Arg::Type(printed)];
            let diagnostic = self.new_diagnostic(at, 2859, &types);
            self.add_diagnostic(diagnostic);
            return;
        }
        // tsgo's type has the symbol of `display_type` and is printed like it. `target` has no symbol.
        let from = self.type_to_string(target);
        let to = self
            .type_names_for_error_display(static_type, display_type)
            .1;
        // `reportRelationError` and `reportUnmatchedProperty` print with `getTypeNamesForErrorDisplay`, whose enclosing
        // declaration is a class expression. The other lines print with `TypeToString`.
        let plain = self.type_to_string(display_type);
        let mut reasons: Vec<_> = lines
            .into_iter()
            .skip(usize::from(head.is_some()))
            .collect();
        for line in &mut reasons {
            if line.args.iter().any(|arg| **arg == from[..]) {
                let to = match line.code {
                    2322 | 2375 | 2719 | 2739 | 2740 | 2741 => &to,
                    _ => &plain,
                };
                let args = line.args.iter().map(|arg| match **arg == from[..] {
                    true => to.clone(),
                    false => arg.to_vec(),
                });
                line.args = held(args.collect());
            }
        }
        let mut diagnostic = Reported::new(at, 2417, held(vec![heir, base]));
        super::explain::add_lines(&mut diagnostic.message_chain, reasons);
        diagnostic.related_information = related;
        self.add_diagnostic(diagnostic);
    }

    /// `getTypeWithoutSignatures(ty)`: the members of the intersection it returns, or just that type. Each is returned
    /// both as the type to compare with (`type_without_signatures`) and as a type that's printed like it.
    fn members_of_type_without_signatures(
        &mut self,
        ty: TypeId,
    ) -> SmallVec<[(TypeId, TypeId); 4]> {
        let types: SmallVec<[TypeId; 4]> = match self.is_intersection(ty) {
            true => SmallVec::from_slice(self.constituents(ty)),
            false => SmallVec::from_slice(&[ty]),
        };
        let mut members: SmallVec<[(TypeId, TypeId); 4]> = SmallVec::new();
        for t in types {
            let bare = self.type_without_signatures(t);
            let Some(resolved) = self.members(t).filter(|_| bare != t) else {
                members.push((t, t));
                continue;
            };
            // The result has `t.symbol`, which the node builder uses to choose between `typeof C` and the members.
            let printed = if self.type_to_string(t).starts_with(b"typeof ") {
                t
            } else {
                let mut shape = Shape::new_in(self.arena);
                // tsgo creates a new type on every call, so two with the same properties stay distinct.
                shape.spread_rank = members.len() as u32;
                if let TypeData::Anon {
                    origin: Origin::ClassStatic(class),
                    ..
                } = *self.data(t)
                    && let Some(&(file, Decl::Class(c))) = self.files().decls_of(class).first()
                    && let crate::bind::ClassOwner::Expr(e) = self.bound(file).class_owner[c.idx()]
                {
                    shape.symbol_declared_at = Some((file, self.hir(file)[e].pos, e));
                }
                for prop in &resolved.shape().props {
                    let mut own = prop.clone_in(self.arena);
                    self.instantiate_prop(&mut own, resolved.mapper);
                    shape.props.push(own);
                }
                self.synth(shape)
            };
            members.push((bare, printed));
        }
        // `getIntersectionType` removes an empty object type that's next to another object type.
        if members.len() > 1 {
            let first = members[0];
            members.retain(|member| !self.is_empty_anonymous_object_type(member.1));
            if members.is_empty() {
                members.push(first);
            }
        }
        members
    }

    /// `getTypeWithoutSignatures` of a type that isn't an intersection.
    fn type_without_signatures(&mut self, ty: TypeId) -> TypeId {
        let has_signatures = self.flags(ty) & tf::OBJECT != 0
            && self
                .members(ty)
                .is_some_and(|resolved| resolved.has_signatures());
        if has_signatures {
            self.type_of_properties(ty)
        } else {
            ty
        }
    }

    /// An object type that has the properties of `ty` and nothing else.
    fn type_of_properties(&mut self, ty: TypeId) -> TypeId {
        let Some(members) = self.members(ty) else {
            return ty;
        };
        let mut shape = Shape::new_in(self.arena);
        for prop in &members.shape().props {
            // `propertiesRelatedTo` skips `prototype`. A static `#name` is neither inherited nor required
            // (`isStaticPrivateIdentifierProperty`). A property that `createUnionOrIntersectionProperty` synthesizes
            // from several isn't `SymbolFlagsPrototype`.
            if prop.name == known::prototype && !matches!(prop.source, PropSource::Intersected(..))
                || self.is_static_private_name(prop)
            {
                continue;
            }
            // Kept as declared, because the origin of a private or protected property determines whether it's the same
            // property.
            let mut own = prop.clone_in(self.arena);
            self.instantiate_prop(&mut own, members.mapper);
            shape.props.push(own);
        }
        self.synth(shape)
    }

    /// `getTypeWithThisArgument` of `ty` and of `base`, with `this` for both. Returns `None` if the first is assignable
    /// to the second. For `is_trial`, see `try_is_type_related_to`. If it's false, this is
    /// `checkTypeAssignableTo(typeWithThis, baseWithThis, nil, nil)`.
    fn unrelated_with_this_argument(
        &mut self,
        ty: TypeId,
        base: TypeId,
        this: TypeId,
        is_trial: bool,
    ) -> Option<[TypeId; 2]> {
        // `getTypeWithThisArgument` returns a type that isn't a reference unchanged. Deciding that is expensive
        // (`isThislessInterface`), and whether the two are related doesn't depend on it, so it's only evaluated once
        // they're found to be unrelated.
        let mut with_this = [ty, base].map(|t| self.type_with_this_argument(t, this));
        let [source, target] = with_this;
        if self.try_is_type_related_to(source, target, Relation::Assignable, is_trial) == Ok(true) {
            return None;
        }
        for (t, plain) in with_this.iter_mut().zip([ty, base]) {
            if !self.takes_this_argument(plain) {
                *t = plain;
            }
        }
        Some(with_this)
    }

    /// `issueMemberSpecificError`
    fn issue_member_specific_error(
        &mut self,
        file: FileId,
        c: ClassId,
        [type_with_this, base_with_this]: [TypeId; 2],
        broad_diag: u32,
    ) {
        let hir = self.hir(file);
        let mut issued_member_error = false;
        for m in hir[c].members.iter() {
            let member = &hir[m];
            // The symbol of a constructor is `__constructor`, which is the name of no property.
            if member.flags.contains(Flags::STATIC) || member.kind == MemberKind::Constructor {
                continue;
            }
            // `declaredProp.Name != ast.InternalSymbolNameComputed`
            let Some(name) = self.declared_member_name(file, member.key) else {
                continue;
            };
            let (Some((prop, mapper)), Some((base_prop, base_mapper))) = (
                self.get_property_of_type(type_with_this, name),
                self.get_property_of_type(base_with_this, name),
            ) else {
                continue;
            };
            let (actual, expected) = (
                self.type_of_prop(prop, mapper),
                self.type_of_prop(base_prop, base_mapper),
            );
            let at = (file, member.name_pos, self.end_of_member_name(file, m));
            let mut diags = Vec::new();
            if !self.check_type_assignable_to_ex(actual, expected, Some(at), None, Some(&mut diags))
            {
                let declared = self.prop_to_string(prop);
                let args = [
                    Arg::Bytes(&declared),
                    Arg::Type(type_with_this),
                    Arg::Type(base_with_this),
                ];
                let diagnostic =
                    self.new_diagnostic_chain(diags.into_iter().next(), at, 2416, &args);
                self.add_diagnostic(diagnostic);
                issued_member_error = true;
            }
        }
        if !issued_member_error {
            let (start, end) = self.error_range_of_class(file, c);
            let at = (file, start, end);
            self.check_type_assignable_to(
                type_with_this,
                base_with_this,
                Some(at),
                Some(broad_diag),
            );
        }
    }

    /// `prop.Declarations`
    fn declarations_of_prop(&mut self, prop: &Prop) -> SmallVec<[(FileId, Decl); 2]> {
        let mut declarations = SmallVec::new();
        for declared in Self::declared_properties(&[prop], self.arena) {
            match declared.source {
                PropSource::Symbol(sym) => {
                    declarations.extend_from_slice(&self.declarations_of_property(sym));
                }
                PropSource::Literal(file, literal_prop) => {
                    declarations.push((file, Decl::Property(literal_prop)));
                }
                _ => {}
            }
        }
        declarations
    }

    /// `singleProp` of `createUnionOrIntersectionProperty`, where an intersection's members all have that symbol, or
    /// instantiations of it that `compareProperties` finds equal.
    fn single_prop<'a>(&mut self, prop: &'a Prop<'a>) -> Option<SingleProp<'a>> {
        let PropSource::Intersected(_, parts) = &prop.source else {
            return None;
        };
        let (single_prop, others) = parts.split_first()?;
        let (target, instantiation) = self.target_symbol_and_instantiation(single_prop);
        let mut merged_instantiations = false;
        for other in others {
            let (other_target, other_instantiation) = self.target_symbol_and_instantiation(other);
            if other_target.source != target.source
                && (!matches!(
                    (&target.source, &other_target.source),
                    (PropSource::Intersected(..), PropSource::Intersected(..))
                ) || self.identity_of_target_symbol(other_target, other)
                    != self.identity_of_target_symbol(target, single_prop))
            {
                return None;
            }
            // `prop != singleProp`
            merged_instantiations |= other_instantiation != instantiation;
        }
        let ty = self.type_of_prop(single_prop, MapperId::IDENTITY);
        for other in others {
            let other = self.type_of_prop(other, MapperId::IDENTITY);
            if other != ty && self.regular(other) != self.regular(ty) {
                return None;
            }
        }
        Some(SingleProp {
            prop: single_prop,
            merged_instantiations,
            target,
            instantiation,
        })
    }

    /// `getTargetSymbol`
    fn target_symbol<'a>(&mut self, prop: &'a Prop<'a>) -> &'a Prop<'a> {
        match self.single_prop(prop) {
            Some(single) if !single.merged_instantiations => single.target,
            _ => prop,
        }
    }

    /// What identifies `target`, the target symbol of `prop`. An intersection's property is one symbol per instantiation
    /// of the intersection.
    fn identity_of_target_symbol<'a>(
        &mut self,
        target: &'a Prop<'a>,
        prop: &Prop,
    ) -> Result<TypeId, &'a PropSource<'a>> {
        let PropSource::Intersected(whole, _) = target.source else {
            return Err(&target.source);
        };
        let containing_type = self.instantiate(whole, target.mapper);
        Ok(match std::ptr::eq(target, prop) {
            true => containing_type,
            false => self.instantiate(containing_type, prop.mapper),
        })
    }

    /// What identifies `getTargetSymbol(prop)`, where the type that has `prop` has `mapper`.
    fn target_symbol_identity<'a>(
        &mut self,
        prop: &'a Prop<'a>,
        mapper: MapperId,
    ) -> Result<TypeId, &'a PropSource<'a>> {
        let target = self.target_symbol(prop);
        self.identity_of_target_symbol(target, prop)
            .map(|containing_type| self.instantiate(containing_type, mapper))
    }

    /// `getTargetSymbol`, and, for a member of a generic class or interface, `instantiation_of_member`.
    fn target_symbol_and_instantiation<'a>(
        &mut self,
        prop: &'a Prop<'a>,
    ) -> (&'a Prop<'a>, Option<TypeId>) {
        let (target, instantiation) = match self.single_prop(prop) {
            Some(single) if !single.merged_instantiations => (single.target, single.instantiation),
            _ => (prop, None),
        };
        let PropSource::Symbol(symbol) = target.source else {
            return (target, None);
        };
        let is_generic = (self.files().parent_of_symbol(symbol))
            .is_some_and(|parent| !self.local_type_params_of_symbol(parent).is_empty());
        let instantiation = match instantiation {
            _ if !is_generic => None,
            Some(ty) => Some(self.instantiate(ty, prop.mapper)),
            None => self.instantiation_of_member(symbol, prop.mapper),
        };
        (target, instantiation)
    }

    /// `prop.Flags&SymbolFlagsClassMember`. It has `SymbolFlagsMethod` for `CheckFlagsSyntheticMethod` too
    /// (`isPrototypeProperty`).
    fn kinds_of_prop(&mut self, prop: &Prop) -> SymFlags {
        match &prop.source {
            PropSource::Symbol(sym) => self.flags_of_property(*sym) & SymFlags::CLASS_MEMBER,
            // `checkObjectLiteral`: an accessor is the member's symbol. For any other member it creates a symbol with
            // `SymbolFlagsProperty | member.Flags`.
            PropSource::Literal(file, literal_prop) => {
                let bound = self.bound(*file);
                let member = bound.symbol_of_declaration(Decl::Property(*literal_prop));
                let flags = match member.is_some() {
                    true => bound.symbol(member).flags & SymFlags::CLASS_MEMBER,
                    false => SymFlags::empty(),
                };
                match flags.intersects(SymFlags::ACCESSOR) {
                    true => flags,
                    false => flags | SymFlags::PROPERTY,
                }
            }
            // `createSymbolWithType`
            PropSource::Copy(_, of, true) => self.kinds_of_prop(&of[0]),
            // `createUnionOrIntersectionProperty`: `propFlags` and `syntheticFlag`.
            PropSource::Intersected(_, parts) => {
                if let Some(single) = self.single_prop(prop) {
                    return self.kinds_of_prop(single.prop);
                }
                let (mut flags, mut is_method) = (SymFlags::empty(), true);
                for part in parts.iter() {
                    let part_kinds = self.kinds_of_prop(part);
                    let accessors = part_kinds & SymFlags::ACCESSOR;
                    flags = match flags.is_empty() || flags == accessors {
                        true if !accessors.is_empty() => accessors,
                        _ => SymFlags::PROPERTY,
                    };
                    is_method &= part_kinds.contains(SymFlags::METHOD);
                }
                match is_method {
                    true => flags | SymFlags::METHOD,
                    false => flags,
                }
            }
            PropSource::Type(_)
            | PropSource::Mapped(..)
            | PropSource::Copy(_, _, false)
            | PropSource::ReverseMapped(..) => SymFlags::PROPERTY,
        }
    }

    /// `arePropertiesAbstractOrInterface`
    fn are_properties_abstract_or_interface(
        &mut self,
        base: &Prop,
        base_declaration_flags: Flags,
    ) -> bool {
        let declarations = self.declarations_of_prop(base);
        // `CheckFlagsSynthetic`
        let is_synthetic =
            matches!(base.source, PropSource::Intersected(..)) && self.single_prop(base).is_none();
        let is_abstract_or_interface = |&declaration: &(FileId, Decl)| {
            self.is_property_abstract_or_interface(declaration, base_declaration_flags)
        };
        match is_synthetic {
            true => declarations.iter().any(is_abstract_or_interface),
            false => declarations.iter().all(is_abstract_or_interface),
        }
    }

    /// `isPropertyAbstractOrInterface`
    fn is_property_abstract_or_interface(
        &self,
        (file, declaration): (FileId, Decl),
        base_declaration_flags: Flags,
    ) -> bool {
        let Decl::Member(m) = declaration else {
            return base_declaration_flags.contains(Flags::ABSTRACT);
        };
        let member = &self.hir(file)[m];
        matches!(
            self.bound(file).member_owner[m.idx()],
            MemberOwner::Interface(_)
        ) || base_declaration_flags.contains(Flags::ABSTRACT)
            && (member.kind != MemberKind::Property || member.init.is_none())
    }

    /// `checkKindsOfPropertyMemberOverrides`
    fn check_kinds_of_property_member_overrides(
        &mut self,
        file: FileId,
        c: ClassId,
        sym: Sym,
        class_type: TypeId,
        base_type: TypeId,
    ) {
        let hir = self.hir(file);
        let base_properties = self.properties_of_type(base_type);
        let Some(own_members) = self.members(class_type) else {
            return;
        };
        let property_or_accessor = SymFlags::PROPERTY | SymFlags::ACCESSOR;
        let mut missed_properties: Vec<&Prop> = Vec::new();
        'base_property_check: for base_property in base_properties {
            let base = self.target_symbol(base_property);
            if self.is_prototype_of_class(base) {
                continue;
            }
            let Some(derived) = own_members.resolved.prop(base.name) else {
                continue;
            };
            let derived = self.target_symbol(derived);
            let base_declaration_flags =
                self.get_declaration_modifier_flags_from_symbol_ex(base, false);
            if derived.source == base.source {
                // Inherited unchanged. An abstract member must be implemented, unless the class is abstract too.
                if base_declaration_flags.contains(Flags::ABSTRACT)
                    && !hir[c].flags.contains(Flags::ABSTRACT)
                {
                    for &other_base_type in self.base_types(sym).iter() {
                        if other_base_type != base_type
                            && let Some((base_symbol, _)) =
                                self.get_property_of_object_type(other_base_type, base.name)
                            && self.target_symbol(base_symbol).source != base.source
                        {
                            continue 'base_property_check;
                        }
                    }
                    missed_properties.push(base_property);
                }
                continue;
            }
            let derived_declaration_flags =
                self.get_declaration_modifier_flags_from_symbol_ex(derived, false);
            if (base_declaration_flags | derived_declaration_flags).contains(Flags::PRIVATE) {
                continue;
            }
            let value_declaration = self.value_declaration_of_prop(derived);
            let (base_flags, derived_flags) =
                (self.kinds_of_prop(base), self.kinds_of_prop(derived));
            let base_property_flags = base_flags & property_or_accessor;
            let derived_property_flags = derived_flags & property_or_accessor;
            let code = if !base_property_flags.is_empty() && !derived_property_flags.is_empty() {
                let is_binary_expression = matches!(
                    value_declaration,
                    Some((of, Decl::Expando(e) | Decl::ThisProperty(e)))
                        if matches!(self.hir(of)[e].kind, ExprKind::Assign { .. })
                );
                // `CheckFlagsMapped`
                if matches!(base.source, PropSource::Mapped(..))
                    || is_binary_expression
                    || self.are_properties_abstract_or_interface(base, base_declaration_flags)
                {
                    continue;
                }
                if base_property_flags != SymFlags::PROPERTY
                    && derived_property_flags == SymFlags::PROPERTY
                {
                    2610
                } else if base_property_flags == SymFlags::PROPERTY
                    && derived_property_flags != SymFlags::PROPERTY
                {
                    2611
                } else if self.module_options(file).reports_define_for_class_fields
                    && !(base_declaration_flags | derived_declaration_flags)
                        .contains(Flags::ABSTRACT)
                    && self.is_redefined_without_initializer(file, c, derived, class_type)
                {
                    2612
                } else {
                    continue;
                }
            } else if base_flags.contains(SymFlags::METHOD) {
                if derived_flags.intersects(SymFlags::METHOD | SymFlags::PROPERTY) {
                    continue;
                }
                2423
            } else if base_flags.intersects(SymFlags::ACCESSOR) {
                2426
            } else {
                2425
            };
            // The name of `derived.ValueDeclaration`, in whatever file it is. The diagnostics of a file that was
            // checked before this one have already been collected.
            let Some((of, declaration)) = value_declaration else {
                continue;
            };
            let Some(start) = self.declaration_name_start(of, declaration) else {
                continue;
            };
            if !self.is_checked_no_later_than(file, of) {
                continue;
            }
            let at = (of, start, self.end_of_name_at(of, start));
            let name = Arg::Prop(base);
            let (base_name, type_name) = (Arg::Type(base_type), Arg::Type(class_type));
            match code {
                2610 | 2611 => self.error_at(at, code, &[name, base_name, type_name]),
                2612 => self.error_at(at, code, &[name, base_name]),
                _ => self.error_at(at, code, &[base_name, name, type_name]),
            };
        }
        if !missed_properties.is_empty() {
            let is_expression =
                matches!(self.bound(file).class_owner[c.idx()], ClassOwner::Expr(_));
            let code = match (missed_properties.len(), is_expression) {
                (1, false) => 2515,
                (1, true) => 2653,
                (2..=5, false) => 2654,
                (2..=5, true) => 2656,
                (_, false) => 2655,
                (_, true) => 2650,
            };
            let names: Vec<Vec<u8>> = missed_properties
                .iter()
                .map(|prop| self.prop_to_string(prop))
                .collect();
            let listed = if names.len() > 5 { 4 } else { names.len() };
            let list = match &names[..] {
                [only] => only.clone(),
                _ => names[..listed]
                    .iter()
                    .map(|name| cat!(b"'", name, b"'"))
                    .collect::<Vec<_>>()
                    .join(&b", "[..]),
            };
            let mut args = Vec::new();
            if !is_expression {
                args.push(self.type_to_string(class_type));
            }
            let base_name = self.type_to_string(base_type);
            if names.len() == 1 {
                args.extend([list, base_name]);
            } else {
                args.extend([base_name, list]);
            }
            if names.len() > 5 {
                args.push(super::sink::number_text(names.len() - 4));
            }
            self.add_diagnostic(super::sink::Reported::new(
                (file, self.error_range_of_class(file, c).0, 0),
                code,
                held(args),
            ));
        }
    }

    /// The end of `checkKindsOfPropertyMemberOverrides`, under `useDefineForClassFields`: true if a declaration of
    /// `derived`, a property of the class `c`, has no initializer, so that it redefines the property, and the
    /// constructor doesn't assign to it either.
    fn is_redefined_without_initializer(
        &mut self,
        file: FileId,
        c: ClassId,
        derived: &Prop,
        class_type: TypeId,
    ) -> bool {
        let hir = self.hir(file);
        let declarations = self.declarations_of_prop(derived);
        let members = members_among(&declarations);
        // `IsPropertyDeclaration`: of a class, not of an interface merged with it.
        let uninitialized = members.iter().find(|&&(f, m)| {
            let member = &self.hir(f)[m];
            member.kind == MemberKind::Property
                && member.init.is_none()
                && matches!(self.bound(f).member_owner[m.idx()], MemberOwner::Class(_))
        });
        let Some(&(of, uninitialized)) = uninitialized else {
            return false;
        };
        // `SymbolFlagsTransient`: the checker created the symbol. `cloneSymbol` sets the flag, and
        // `lateBindMember` created the symbol of a dynamic name.
        let PropSource::Symbol(symbol) = derived.source else {
            return false;
        };
        if self.files().flags(symbol).contains(SymFlags::TRANSIENT)
            || members.iter().any(|&(f, m)| {
                matches!(self.hir(f)[m].key, PropKey::Computed(name) if is_dynamic_name(self.hir(f), name))
            })
            || (declarations.iter()).any(|&(f, d)| self.hir(f).is_ambient(self.hir(f).node(d)))
        {
            return false;
        }
        let member = &self.hir(of)[uninitialized];
        let is_identifier = !member.flags.contains(Flags::LITERAL_NAME)
            && self.hir(of).text.get(member.name_pos as usize) != Some(&b'[');
        // `FindConstructorDeclaration`: the first one that has a body.
        let constructor = hir[c].members.iter().find(|&m| {
            hir[m].kind == MemberKind::Constructor && !matches!(hir[hir[m].func].body, FnBody::None)
        });
        let (Some(constructor), PropKey::Name(name), true) =
            (constructor, member.key, is_identifier)
        else {
            return true;
        };
        member.flags.contains(Flags::DEFINITE)
            || !self.p.files.options.strict_null_checks
            || !self.is_assigned_in_constructor(
                file,
                hir[constructor].func,
                super::flow::AccessKey::Name(name),
                class_type,
            )
    }

    fn interface_declarations(&mut self, sym: Sym) -> Rc<InterfaceDeclarations> {
        if let Some(known) = self.interface_declarations.get(&sym) {
            return Rc::clone(known);
        }
        let decls = self.files().decls_of(sym);
        let interfaces = decls.iter().filter_map(|&(f, d)| match d {
            Decl::Interface(id) => Some((f, id)),
            _ => None,
        });
        // `decls` is in merge order, where the scripts come before every `declare global`.
        let order = |&(f, id): &(FileId, InterfaceId)| {
            self.position_in_program_order(f, self.hir(f)[id].name_pos)
        };
        let mut first_in_file: FxHashMap<FileId, InterfaceId> = FxHashMap::default();
        for (f, id) in interfaces.clone() {
            let first = first_in_file.entry(f).or_insert(id);
            if order(&(f, id)) < order(&(f, *first)) {
                *first = id;
            }
        }
        let declarations = Rc::new(InterfaceDeclarations {
            first: interfaces.clone().next(),
            first_in_file,
        });
        self.interface_declarations
            .insert(sym, Rc::clone(&declarations));
        declarations
    }

    pub(super) fn check_interface_heritage(&mut self, file: FileId, i: InterfaceId) {
        let sym = self
            .files()
            .sym(file, self.bound(file).interface_symbol[i.idx()]);
        let declarations = self.interface_declarations(sym);
        // `interfaceChecked`: once per interface, reported at `firstInterfaceDeclaration`.
        let is_first = declarations.first == Some((file, i));
        let is_first_in_file = declarations.first_in_file.get(&file) == Some(&i);
        let interface_declaration = declarations.first;
        let ty = self.declared_type(sym);
        let name_pos = self.hir(file)[i].name_pos;
        let mut bases = self.base_types(sym);
        if !is_first && !is_first_in_file {
            return;
        }
        // The checks below are those of `getSymbolOfDeclaration(node)`: the first clone, without the base types that the
        // later declarations name, which are the last ones. tsgo checks the second clone at one of those declarations,
        // and reports at `firstInterfaceDeclaration` too, which is lost if the errors of that file are collected by then.
        if let Some(count) = self.files().declarations_of_first_clone(sym)
            && let Some((first, _)) = interface_declaration
        {
            let mut later = 0;
            for &(f, declaration) in self.files().decls_of(sym).iter().skip(count) {
                if self.position_in_check_order(f) <= self.position_in_check_order(first) {
                    later = 0;
                    break;
                }
                let Decl::Interface(id) = declaration else {
                    continue;
                };
                for node in self.hir(f).ids(self.hir(f)[id].extends) {
                    let base = self.type_from_node(f, node);
                    later += usize::from(bases.contains(&self.reduced(base)));
                }
            }
            let count = bases.len().saturating_sub(later);
            bases = List::from(bases.iter().copied().take(count).collect::<Vec<_>>());
        }
        if is_first {
            let at = self.span_of_token(file, name_pos);
            let identical =
                self.check_inherited_properties_are_identical(sym, ty, &bases, Some(at));
            self.identical_inherited_properties.insert(sym, identical);
            if !identical {
                return;
            }
            for &base in bases.iter() {
                // `resolveBaseTypesOfInterface`: a type that can't be extended isn't a base type.
                if !self.is_valid_base_type(base) {
                    continue;
                }
                let this = self.this_argument_for_base_type(sym, base);
                if let Some([type_with_this, base_with_this]) =
                    self.unrelated_with_this_argument(ty, base, this, true)
                {
                    let message = if self.is_type_param(base) { 2884 } else { 2430 };
                    self.check_type_assignable_to(
                        type_with_this,
                        base_with_this,
                        Some(at),
                        Some(message),
                    );
                }
            }
        } else {
            let identical = match self.identical_inherited_properties.get(&sym) {
                Some(&known) => known,
                None => self.check_inherited_properties_are_identical(sym, ty, &bases, None),
            };
            self.identical_inherited_properties.insert(sym, identical);
            if !identical {
                return;
            }
        }
        // `check_index_constraints` only reports what's in `file`, and nothing for a type without index signatures.
        if !is_first_in_file
            || (self.members(ty))
                .is_none_or(|members| self.structured(members).index_infos().is_empty())
        {
            return;
        }
        let locals = Err(sym);
        // There's no `interfaceDeclaration` if a class has the same name, because the type is then the class's
        // (`ObjectFlagsInterface`).
        let is_class = self.files().flags(sym).contains(SymFlags::CLASS);
        let fallback = interface_declaration
            .filter(|&(f, _)| f == file && !is_class)
            .map(|(_, id)| (self.hir(file).node(id), sym));
        self.check_index_constraints(file, ty, locals, ClassSide::Instance, fallback);
    }

    /// `checkInheritedPropertiesAreIdentical`. `type_node` is where to report, if at all.
    fn check_inherited_properties_are_identical(
        &mut self,
        sym: Sym,
        ty: TypeId,
        bases: &[TypeId],
        type_node: Option<(FileId, u32, u32)>,
    ) -> bool {
        if bases.len() < 2 {
            return true;
        }
        // `resolveDeclaredMembers(t).declaredMembers`: a property it declares itself resolves any conflict. Don't call
        // `members(ty)` here. In tsgo a base type `M<t>` is the first to request those, in the loop below, which leaves
        // `t` without the members of `M<t>`.
        let own: FxHashSet<Atom> = (self.resolve_declared_members(sym).props.iter())
            .map(|prop| prop.name)
            .collect();
        let access = PropFlags::PRIVATE | PropFlags::PROTECTED;
        let mut seen: FxHashMap<Atom, (TypeId, PropFlags, TypeId)> = FxHashMap::default();
        // Of the private and protected properties.
        let mut target_symbols: FxHashMap<Atom, Result<TypeId, &PropSource>> = FxHashMap::default();
        // Each declaration lists what it extends. A base without a conflict has none when it comes again.
        let mut without_conflict: FxHashSet<TypeId> = FxHashSet::default();
        let mut identical = true;
        for &declared_base in bases {
            // In each base, `this` is instantiated with the derived type's `this` type.
            let this = self.this_argument_for_base_type(sym, declared_base);
            let base = self.type_with_this_argument(declared_base, this);
            if without_conflict.contains(&base) {
                continue;
            }
            // `getPropertiesOfType`
            let Some((_, members)) = self.members_of_base_type(base, None) else {
                continue;
            };
            let mut has_conflict = false;
            for prop in &members.shape().props {
                if own.contains(&prop.name) {
                    continue;
                }
                let prop_type = self.type_of_prop_as_read(prop, members.mapper);
                match seen.get(&prop.name) {
                    None => {
                        if prop.flags.intersects(access) {
                            let target = self.target_symbol_identity(prop, members.mapper);
                            target_symbols.insert(prop.name, target);
                        }
                        seen.insert(prop.name, (prop_type, prop.flags, declared_base));
                    }
                    // `isPropertyIdenticalTo`, `compareProperties`
                    Some(&(other, flags, from)) => {
                        // Non-public properties are identical only if they have the same declaration. For the rest,
                        // optionality is compared.
                        let same = if flags.intersects(access) {
                            PropFlags::READONLY
                        } else {
                            PropFlags::OPTIONAL | PropFlags::READONLY
                        };
                        if flags & access == prop.flags & access
                            && (!flags.intersects(access)
                                || target_symbols.get(&prop.name)
                                    == Some(&self.target_symbol_identity(prop, members.mapper)))
                            && flags & same == prop.flags & same
                            && (self.is_identical(other, prop_type))
                        {
                            continue;
                        }
                        let Some(at) = type_node else {
                            return false;
                        };
                        (identical, has_conflict) = (false, true);
                        let (first, second) = (
                            self.type_to_string(from),
                            self.type_to_string(declared_base),
                        );
                        let name = self.prop_to_string(prop);
                        let args = [Arg::Bytes(&name), Arg::Bytes(&first), Arg::Bytes(&second)];
                        let error_info = self.new_diagnostic(at, 2319, &args);
                        let args = [Arg::Type(ty), args[1], args[2]];
                        let diagnostic =
                            self.new_diagnostic_chain(Some(error_info), at, 2320, &args);
                        self.add_diagnostic(diagnostic);
                    }
                }
            }
            if !has_conflict {
                without_conflict.insert(base);
            }
        }
        identical
    }

    /// `checkIndexConstraints`. For `locals` and `interface`, see `IndexConstraints`. An interface is given instead of its
    /// `members_of_declarations`, and what is found out about them is kept for its other files.
    pub(super) fn check_index_constraints(
        &mut self,
        file: FileId,
        ty: TypeId,
        locals: Result<&[(FileId, Span<MemberId>)], Sym>,
        side: ClassSide,
        interface: Option<(Node, Sym)>,
    ) {
        let Some(members) = self.members(ty) else {
            return;
        };
        if self.structured(members).index_infos().is_empty() {
            return;
        }
        let infos: Vec<IndexInfo> = (self.structured(members).index_infos().iter())
            .map(|i| IndexInfo {
                value: self.instantiate(i.value, members.mapper),
                ..*i
            })
            .collect();
        // The static side of a class whose base constructor is a type variable is an intersection.
        let is_object = self.is_object_type(ty);
        // `getPropertiesOfObjectType(t)`
        let props: &[Prop] = if is_object {
            &members.shape().props[..]
        } else {
            &[]
        };
        let kept = (self.local_properties.get(&ty))
            .filter(|kept| locals.is_err() && kept.declarations.len() == props.len());
        let local = match kept {
            Some(kept) => Rc::clone(kept),
            None => {
                let found = match locals {
                    Ok(locals) => self.find_local_properties(locals, props),
                    Err(sym) => {
                        let locals = self.members_of_declarations(sym);
                        self.find_local_properties(&locals, props)
                    }
                };
                let found = Rc::new(found);
                if locals.is_err() {
                    self.local_properties.insert(ty, Rc::clone(&found));
                }
                found
            }
        };
        let cx = IndexConstraints {
            file,
            ty,
            infos: &infos,
            locals: if is_object { &local.locals } else { &[] },
            interface,
        };
        let mut reported_here = local.in_file.get(&file).cloned().unwrap_or_default();
        if interface.is_some()
            || (infos.iter()).any(|info| cx.local_index(self, info).is_some_and(|at| at.0 == file))
        {
            reported_here.extend(&local.nowhere);
            reported_here.sort_numbers();
        }
        for index in reported_here {
            let prop = &props[index as usize];
            if !(side == ClassSide::Static && prop.name == known::prototype) {
                let prop_type = self.type_of_prop_as_read(prop, members.mapper);
                let declaration = local.declarations[index as usize];
                self.check_index_constraint_for_property(&cx, prop, None, prop_type, declaration);
            }
        }
        // The members of a class whose names are only known at run time (`hasBindableName`). Each is a separate
        // property.
        let from = local.locals.partition_point(|it| it.0 < file);
        for &(f, span) in local.locals[from..].iter().take_while(|it| it.0 == file) {
            for m in span.iter() {
                let member = self.hir(f)[m];
                let PropKey::Computed(key) = member.key else {
                    continue;
                };
                if !matches!(self.bound(f).member_owner[m.idx()], MemberOwner::Class(_))
                    || ClassSide::of(member.flags) != side
                    || !matches!(
                        member.kind,
                        MemberKind::Property
                            | MemberKind::Method
                            | MemberKind::Getter
                            | MemberKind::Setter
                    )
                    || self.declared_member_name(f, member.key).is_some()
                {
                    continue;
                }
                let name_type = self.get_type_of_expression(f, key);
                let flags = if member.flags.contains(Flags::OPTIONAL) {
                    PropFlags::OPTIONAL
                } else {
                    PropFlags::empty()
                };
                let prop = Prop {
                    name: Atom::NONE,
                    flags,
                    source: PropSource::Symbol(self.symbol_of_member(f, m)),
                    mapper: MapperId::IDENTITY,
                    name_type: TypeId::UNRESOLVED,
                };
                let prop_type = self.type_of_prop_as_read(&prop, members.mapper);
                let declaration = self.local_declaration_of_property(cx.locals, &prop);
                let name_type = Some(name_type);
                self.check_index_constraint_for_property(
                    &cx,
                    &prop,
                    name_type,
                    prop_type,
                    declaration,
                );
            }
        }
        if infos.len() > 1 {
            for check in &infos {
                self.check_index_constraint_for_index_signature(&cx, check);
            }
        }
    }

    /// `localPropDeclaration`. `locals` is `IndexConstraints::locals`.
    fn local_declaration_of_property(
        &mut self,
        locals: &[(FileId, Span<MemberId>)],
        prop: &Prop,
    ) -> Option<(FileId, Node)> {
        let declarations = match prop.source {
            PropSource::Symbol(sym) => self.declarations_of_property(sym),
            _ => List::default(),
        };
        declarations.iter().find_map(|&(f, decl)| match decl {
            Decl::ParameterProperty(p) => {
                let bound = self.bound(f);
                matches!(bound.fns[bound.param_fn[p.idx()].idx()].owner, FnOwner::Member(m) if is_local(locals, f, m))
                    .then(|| (f, self.hir(f).node(p)))
            }
            Decl::Member(m) if is_local(locals, f, m) => Some((f, self.hir(f).node(m))),
            Decl::ThisProperty(e) => {
                let class = self.class_of_this_property(f, e)?;
                let hir = self.hir(f);
                (locals.contains(&(f, hir[class].members))).then(|| (f, hir.node(e)))
            }
            _ => None,
        })
    }

    fn find_local_properties(
        &mut self,
        locals: &[(FileId, Span<MemberId>)],
        props: &[Prop],
    ) -> LocalProperties {
        let mut locals: SmallVec<[(FileId, Span<MemberId>); 2]> = (locals.iter().copied())
            .filter(|local| !local.1.is_empty())
            .collect();
        locals.sort_by_number(|local| (local.0.0, local.1.start));
        let mut found = LocalProperties {
            locals,
            declarations: Vec::with_capacity(props.len()),
            in_file: FxHashMap::default(),
            nowhere: Vec::new(),
        };
        for (index, prop) in props.iter().enumerate() {
            let declaration = self.local_declaration_of_property(&found.locals, prop);
            found.declarations.push(declaration);
            match declaration {
                Some((file, _)) => found.in_file.entry(file).or_default().push(index as u32),
                None => found.nowhere.push(index as u32),
            }
        }
        found
    }

    /// `checkIndexConstraintForProperty`. `name_type` is `propNameType`, for a name only known at run time.
    fn check_index_constraint_for_property(
        &mut self,
        cx: &IndexConstraints<'_>,
        prop: &Prop,
        name_type: Option<TypeId>,
        prop_type: TypeId,
        local_prop: Option<(FileId, Node)>,
    ) {
        let is_private = name_type.is_none() && self.atoms().is_private_symbol_name(prop.name);
        if is_private {
            return;
        }
        for info in cx.infos {
            let applies = match name_type {
                Some(name_type) => self.is_applicable_index_type(name_type, info.key),
                None => self.is_property_applicable_to_index(cx.ty, prop, info.key),
            };
            if !applies {
                continue;
            }
            let mut error_node = local_prop.or_else(|| cx.local_index(self, info));
            if error_node.is_none()
                && let Some((interface, sym)) = cx.interface
                && !self.base_types(sym).iter().any(|&base| {
                    // `getPropertyOfObjectType` doesn't find anything in an intersection.
                    self.is_object_type(base)
                        && self.prop_ref(base, prop.name).is_some()
                        && (self.structured_members(base))
                            .is_some_and(|m| m.index_infos().iter().any(|i| i.key == info.key))
                })
            {
                error_node = Some((cx.file, interface));
            }
            let Some((_, error_node)) = error_node.filter(|at| at.0 == cx.file) else {
                continue;
            };
            if self.is_assignable(prop_type, info.value) {
                continue;
            }
            // `propDeclaration`
            let mut related = None;
            let declarations = match prop.source {
                PropSource::Symbol(sym) if local_prop.is_none() => {
                    self.declarations_of_property(sym)
                }
                _ => List::default(),
            };
            if let Some(&(of, Decl::Member(m))) = declarations.first()
                && let (text, member) = (&self.hir(of).text, &self.hir(of)[m])
                && (matches!(member.key, PropKey::Computed(_))
                    || text.get(member.name_pos as usize) == Some(&b'['))
            {
                let declaration_span = if text.is_empty() {
                    self.span_of_token(of, member.name_pos)
                } else {
                    let (from, to) = self.error_range_of_member(of, m);
                    (of, from, to)
                };
                let name = self.prop_to_string(prop);
                related = Some(self.declared_here(declaration_span, name));
            }
            let (start, end) = self.get_error_range_for_node(cx.file, error_node);
            // `symbolToString`: a name only known at run time is printed as its source text.
            let name = match name_type {
                Some(_) => self.source_text(cx.file, start, end),
                None => self.prop_to_string(prop),
            };
            let (key, value) = (Arg::Type(info.key), Arg::Type(info.value));
            let args = [Arg::Bytes(&name), Arg::Type(prop_type), key, value];
            let diagnostic = self.error_at((cx.file, start, end), 2411, &args);
            diagnostic.related_information.extend(related);
        }
    }

    /// `checkIndexConstraintForIndexSignature`
    fn check_index_constraint_for_index_signature(
        &mut self,
        cx: &IndexConstraints<'_>,
        check: &IndexInfo,
    ) {
        for info in cx.infos {
            if info.key == check.key || !self.is_applicable_index_type(check.key, info.key) {
                continue;
            }
            let mut error_node = cx
                .local_index(self, check)
                .or_else(|| cx.local_index(self, info));
            if error_node.is_none()
                && let Some((interface, sym)) = cx.interface
                && !self.base_types(sym).iter().any(|&base| {
                    // `getIndexInfoOfType(base, ..)`
                    self.members_for_index_infos(base).is_some_and(|m| {
                        let index = m.index_infos();
                        index.iter().any(|i| i.key == check.key)
                            && index.iter().any(|i| i.key == info.key)
                    })
                })
            {
                error_node = Some((cx.file, interface));
            }
            if let Some((_, error_node)) = error_node.filter(|at| at.0 == cx.file)
                && !self.is_assignable(check.value, info.value)
            {
                let (checked, applicable) = (Arg::Type(check.value), Arg::Type(info.value));
                let args = [
                    Arg::Type(check.key),
                    checked,
                    Arg::Type(info.key),
                    applicable,
                ];
                self.error(cx.file, error_node, 2413, &args);
            }
        }
    }
}
