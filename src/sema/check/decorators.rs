//! Decorators: builds the signature a decorator is called with and checks that call. Reports 1497, 1329, 1238, 1239,
//! 1240, 1241, 1270, 1271.
//!
//! Mirrors `getLegacyDecoratorCallSignature`, `getESDecoratorCallSignature`, `resolveDecorator`, `checkDecorator` and
//! `checkGrammarDecorator` in TypeScript 7.1's checker.go and grammarchecks.go.

use super::call::{CallLike, CallOutcome, ExpectsReturn, ResolvedCall};
use super::errors_statements::is_binder_diagnostic;
use super::*;
use crate::bind::MemberOwner;
use crate::check::services::SignatureKind;

/// The source span of a decorator.
#[derive(Copy, Clone)]
pub(super) struct DecoratorSpan {
    /// Its `@`.
    pub(super) at_sign: u32,
    /// Start of its expression, including the opening parenthesis if it's parenthesized.
    pub(super) start: u32,
    /// End of the expression, which is also the end of the decorator.
    pub(super) end: u32,
    is_parenthesized: bool,
}

/// The source span of the part of a decorator that the grammar of decorators doesn't allow.
#[derive(Copy, Clone)]
pub(super) struct InvalidDecoratorSyntax {
    pub(super) from: u32,
    pub(super) to: u32,
}

/// A decorator whose call is being resolved, or whose return type is being checked.
pub(super) struct DecoratorInProgress {
    file: FileId,
    decorator: ExprId,
    /// The height of `stack` where it began.
    height: usize,
    /// `links.resolvedSignature`. `None` for `resolvingSignature`.
    resolved: Option<ResolvedCall>,
    /// What the resolutions of it behind its own have reported. `None` if there was none.
    reported_by_nested: Option<Vec<Reported>>,
}

fn read_of_hoisted_import(hir: &File, callee: ExprId) -> Option<ExprId> {
    let ExprKind::Binary {
        op: crate::hir::BinOp::Comma,
        left,
        right,
    } = hir[callee].kind
    else {
        return None;
    };
    (hir[left].pos == hir[left].end).then_some(right)
}

/// `getDiagnosticHeadMessageForDecoratorResolution`
pub(super) fn head_message_for_decorator_resolution(hir: &File, owner: DecoratorOwner) -> u32 {
    match owner {
        DecoratorOwner::Class(_) => 1238,
        DecoratorOwner::Param(_) => 1239,
        DecoratorOwner::Member(m) if hir[m].kind == MemberKind::Property => 1240,
        DecoratorOwner::Member(_) => 1241,
    }
}

impl<'p, 's> Checker<'p, 's> {
    fn class_of_decorated(
        &self,
        file: FileId,
        owner: DecoratorOwner,
    ) -> Option<(ClassId, Option<MemberId>)> {
        let bound = self.bound(file);
        let class_of_member = |m: MemberId| match bound.member_owner[m.idx()] {
            MemberOwner::Class(c) => Some((c, Some(m))),
            _ => None,
        };
        match owner {
            DecoratorOwner::Class(c) => Some((c, None)),
            DecoratorOwner::Member(m) => class_of_member(m),
            DecoratorOwner::Param(p) => match bound.fns[bound.param_fn[p.idx()].idx()].owner {
                crate::bind::FnOwner::Member(m) => class_of_member(m),
                _ => None,
            },
        }
    }

    /// `newCallSignature`
    fn synthetic_signature(
        &mut self,
        this: Option<TypeId>,
        params: &[(&[u8], TypeId)],
        ret: TypeId,
    ) -> SigId {
        let params = params.iter().map(|&(name, ty)| SigParam {
            name: self.atoms().intern(name),
            ty,
            optional: false,
            rest: Rest::No,
            declaration: None,
        });
        self.types().intern_synth_sig(SynthSig {
            type_params: ArenaBox::empty(),
            params: self.list_of(params),
            ret,
            this,
            of: ArenaBox::empty(),
            composite: CompositeKind::Union,
        })
    }

    /// `newFunctionType`
    fn new_function_type(
        &mut self,
        this: Option<TypeId>,
        params: &[(&[u8], TypeId)],
        ret: TypeId,
    ) -> TypeId {
        let signature = self.synthetic_signature(this, params, ret);
        self.type_of_signature(signature, SignatureKind::Call)
    }

    /// `tryCreateTypeReference` for the global type `name`, whose resolver has `reportErrors`.
    fn try_create_type_reference(&mut self, name: &[u8], type_arguments: &[TypeId]) -> TypeId {
        let name = self.atoms().intern(name);
        match self.get_global_type(name, type_arguments.len()) {
            Some(target) => self.intern_key(TypeKey::Ref {
                target,
                args: type_arguments,
            }),
            None => TypeId::UNKNOWN,
        }
    }

    /// `newTypedPropertyDescriptorType`
    fn new_typed_property_descriptor_type(&mut self, property_type: TypeId) -> TypeId {
        let name = self.atoms().intern(b"TypedPropertyDescriptor");
        self.global_ref_checked(name, &[property_type])
    }

    /// `getParentTypeOfClassElement`
    fn get_parent_type_of_class_element(
        &mut self,
        file: FileId,
        class: ClassId,
        node: MemberId,
    ) -> TypeId {
        let class_symbol = self.class_sym(file, class);
        if self.hir(file)[node].flags.contains(Flags::STATIC) {
            self.type_of_symbol(class_symbol)
        } else {
            self.declared_type(class_symbol)
        }
    }

    /// `getTypeOfNode(node)`, i.e. `getTypeOfSymbol(getSymbolOfDeclaration(node))`. Returns a method's function type,
    /// or a property's or accessor's value type. `this` isn't substituted.
    fn type_of_decorated_member(&mut self, file: FileId, class: ClassId, m: MemberId) -> TypeId {
        let holder = self.get_parent_type_of_class_element(file, class, m);
        // `declareSymbolEx`: a declaration rejected by the symbol that already has its name gets its own symbol.
        let name = if self.bound(file).is_member_not_in_table(m) {
            None
        } else {
            let key = self.hir(file)[m].key;
            self.declared_member_name(file, key)
        };
        match name.and_then(|name| self.prop_ref(holder, name)) {
            Some((prop, _)) => self.type_of_prop(prop, MapperId::IDENTITY),
            None => self.type_of_member_declaration(file, m),
        }
    }

    /// The function type of just this method declaration, ignoring the method's other declarations:
    /// `getOrCreateTypeFromSignature(getSignatureFromDeclaration(node))`.
    fn type_of_method_declaration(&mut self, file: FileId, m: MemberId) -> TypeId {
        let bound = self.bound(file);
        let func = self.hir(file)[m].func;
        let symbol = bound.symbol_of_function(self.hir(file), func);
        // The type of the symbol also has its exports.
        if symbol.is_some() && bound.symbol(symbol).exports.is_some() {
            // Nothing substitutes the outer type parameters of what is decorated, so an instantiation is the same type.
            let mut shape = Shape::new_in(self.arena);
            shape.call.push(self.sig_of_declaration(file, func));
            shape.has_no_instantiable_symbol = true;
            return self.synth(shape);
        }
        let parent_scope = bound.scopes[bound.fns[func.idx()].scope.idx()].parent;
        let mapper = self.identity_mapper_for_fns(file, parent_scope, &[(file, func)]);
        self.intern_key(TypeKey::Fns {
            decls: &[(file, func)],
            mapper,
        })
    }

    /// `getDecoratorCallSignature`. Returns `None` if the target can't be decorated, and where `links.decoratorSignature` still is
    /// `anySignature`, because what is asked for needs the type of the class.
    pub(super) fn decorator_call_signature(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
    ) -> Option<SigId> {
        if self
            .decorator_signatures_in_progress
            .contains(&(file, owner))
        {
            cold_path();
            return None;
        }
        self.decorator_signatures_in_progress.push((file, owner));
        let signature = if self.hir(file).legacy_decorators {
            self.get_legacy_decorator_call_signature(file, owner)
        } else {
            self.get_es_decorator_call_signature(file, owner)
        };
        self.decorator_signatures_in_progress.pop();
        signature
    }

    /// `getLegacyDecoratorCallSignature`
    fn get_legacy_decorator_call_signature(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
    ) -> Option<SigId> {
        let (class, member) = self.class_of_decorated(file, owner)?;
        let hir = self.hir(file);
        match (owner, member) {
            (DecoratorOwner::Class(_), _) => {
                let class_symbol = self.class_sym(file, class);
                let target_type = self.type_of_symbol(class_symbol);
                let return_type = self.union(&[target_type, TypeId::VOID]);
                Some(self.synthetic_signature(None, &[(b"target", target_type)], return_type))
            }
            (DecoratorOwner::Param(p), Some(parent))
                if matches!(
                    hir[parent].kind,
                    MemberKind::Constructor | MemberKind::Method | MemberKind::Setter
                ) =>
            {
                // `params` doesn't include a `this` parameter.
                let index = p.0 - hir[hir[parent].func].params.start;
                let (target_type, key_type) = if hir[parent].kind == MemberKind::Constructor {
                    let class_symbol = self.class_sym(file, class);
                    (self.type_of_symbol(class_symbol), TypeId::UNDEFINED)
                } else {
                    (
                        self.get_parent_type_of_class_element(file, class, parent),
                        self.get_class_element_property_key_type(file, parent),
                    )
                };
                let index_type = self.number_literal(f64::from(index), false);
                Some(self.synthetic_signature(
                    None,
                    &[
                        (b"target", target_type),
                        (b"propertyKey", key_type),
                        (b"parameterIndex", index_type),
                    ],
                    TypeId::VOID,
                ))
            }
            (DecoratorOwner::Member(_), Some(node))
                if matches!(
                    hir[node].kind,
                    MemberKind::Method
                        | MemberKind::Getter
                        | MemberKind::Setter
                        | MemberKind::Property
                ) =>
            {
                let target_type = self.get_parent_type_of_class_element(file, class, node);
                let key_type = self.get_class_element_property_key_type(file, node);
                let is_property_declaration = hir[node].kind == MemberKind::Property;
                if is_property_declaration && !hir[node].flags.contains(Flags::ACCESSOR) {
                    return Some(self.synthetic_signature(
                        None,
                        &[(b"target", target_type), (b"propertyKey", key_type)],
                        TypeId::VOID,
                    ));
                }
                let property_type = self.type_of_decorated_member(file, class, node);
                let descriptor_type = self.new_typed_property_descriptor_type(property_type);
                let return_type = if is_property_declaration {
                    TypeId::VOID
                } else {
                    self.union(&[descriptor_type, TypeId::VOID])
                };
                Some(self.synthetic_signature(
                    None,
                    &[
                        (b"target", target_type),
                        (b"propertyKey", key_type),
                        (b"descriptor", descriptor_type),
                    ],
                    return_type,
                ))
            }
            _ => None,
        }
    }

    /// `getClassElementPropertyKeyType`
    fn get_class_element_property_key_type(&mut self, file: FileId, element: MemberId) -> TypeId {
        let hir = self.hir(file);
        let name = hir.name(hir.node(element));
        match hir.kind(name) {
            Kind::Identifier | Kind::NumericLiteral | Kind::StringLiteral => {
                self.string_literal(hir.text(name), false)
            }
            Kind::ComputedPropertyName => match hir[element].key {
                PropKey::Computed(expression) => {
                    let name_type = self.check_computed_property_name(file, expression);
                    let is_symbol = self.is_assignable_to_kind(
                        name_type,
                        Self::is_symbol_like,
                        TypeId::SYMBOL,
                        false,
                    );
                    if is_symbol { name_type } else { TypeId::STRING }
                }
                // `["a"]`, `[0]`
                _ => TypeId::STRING,
            },
            _ => TypeId::ERROR,
        }
    }

    /// `getESDecoratorCallSignature`
    fn get_es_decorator_call_signature(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
    ) -> Option<SigId> {
        let (class, member) = self.class_of_decorated(file, owner)?;
        let hir = self.hir(file);
        match (owner, member) {
            (DecoratorOwner::Class(_), _) => {
                let class_symbol = self.class_sym(file, class);
                let target_type = self.type_of_symbol(class_symbol);
                // `newClassDecoratorContextType`
                let context_type =
                    self.try_create_type_reference(b"ClassDecoratorContext", &[target_type]);
                Some(self.new_es_decorator_call_signature(target_type, context_type, target_type))
            }
            (DecoratorOwner::Member(_), Some(node))
                if matches!(
                    hir[node].kind,
                    MemberKind::Method | MemberKind::Getter | MemberKind::Setter
                ) =>
            {
                let value_type = if hir[node].kind == MemberKind::Method {
                    self.type_of_method_declaration(file, node)
                } else {
                    self.type_of_decorated_member(file, class, node)
                };
                let this_type = self.get_parent_type_of_class_element(file, class, node);
                let target_type = match hir[node].kind {
                    // `newGetterFunctionType`
                    MemberKind::Getter => self.new_function_type(None, &[], value_type),
                    // `newSetterFunctionType`
                    MemberKind::Setter => {
                        self.new_function_type(None, &[(b"value", value_type)], TypeId::VOID)
                    }
                    _ => value_type,
                };
                let context_type = self.new_class_member_decorator_context_type_for_node(
                    file, node, this_type, value_type,
                );
                Some(self.new_es_decorator_call_signature(target_type, context_type, target_type))
            }
            (DecoratorOwner::Member(_), Some(node)) if hir[node].kind == MemberKind::Property => {
                let value_type = self.type_of_decorated_member(file, class, node);
                let this_type = self.get_parent_type_of_class_element(file, class, node);
                let type_arguments = [this_type, value_type];
                let (target_type, return_type) = if hir[node].flags.contains(Flags::ACCESSOR) {
                    (
                        self.try_create_type_reference(
                            b"ClassAccessorDecoratorTarget",
                            &type_arguments,
                        ),
                        self.try_create_type_reference(
                            b"ClassAccessorDecoratorResult",
                            &type_arguments,
                        ),
                    )
                } else {
                    // `newClassFieldDecoratorInitializerMutatorType`
                    let value = [(&b"value"[..], value_type)];
                    (
                        TypeId::UNDEFINED,
                        self.new_function_type(Some(this_type), &value, value_type),
                    )
                };
                let context_type = self.new_class_member_decorator_context_type_for_node(
                    file, node, this_type, value_type,
                );
                Some(self.new_es_decorator_call_signature(target_type, context_type, return_type))
            }
            _ => None,
        }
    }

    /// `getClassMemberDecoratorContextOverrideType`
    fn get_class_member_decorator_context_override_type(
        &self,
        name_type: TypeId,
        is_private: bool,
        side: ClassSide,
    ) -> TypeId {
        let boolean = |b: bool| if b { TypeId::TRUE } else { TypeId::FALSE };
        let members = [
            (&b"name"[..], name_type),
            (b"private", boolean(is_private)),
            (b"static", boolean(side == ClassSide::Static)),
        ]
        .into_iter()
        .map(|(name, ty)| Prop {
            name: self.atoms().intern(name),
            flags: PropFlags::empty(),
            source: PropSource::Type(ty),
            mapper: MapperId::IDENTITY,
            name_type: TypeId::UNRESOLVED,
        });
        self.synth(Shape {
            props: vec_from_iter_in(members, self.arena),
            has_no_instantiable_symbol: true,
            ..Shape::new_in(self.arena)
        })
    }

    /// `newClassMemberDecoratorContextTypeForNode`
    fn new_class_member_decorator_context_type_for_node(
        &mut self,
        file: FileId,
        node: MemberId,
        this_type: TypeId,
        value_type: TypeId,
    ) -> TypeId {
        let hir = self.hir(file);
        let member = hir[node];
        let side = ClassSide::of(member.flags);
        let (key, name_kind) = hir.key_of(hir.node(node));
        let is_private = matches!(key, PropKey::Private(_));
        let name_type = match key {
            // `#x` as written in the source, without the part that distinguishes it from other classes' `#x`.
            PropKey::Private(name) => {
                let text = self.atoms().intern(self.written_name(name));
                self.string_literal(text, false)
            }
            _ => self
                .literal_type_from_property_name(file, key, name_kind, member.name_pos)
                .unwrap_or(TypeId::NEVER),
        };
        let context: &[u8] = match member.kind {
            MemberKind::Method => b"ClassMethodDecoratorContext",
            MemberKind::Getter => b"ClassGetterDecoratorContext",
            MemberKind::Setter => b"ClassSetterDecoratorContext",
            _ if member.flags.contains(Flags::ACCESSOR) => b"ClassAccessorDecoratorContext",
            _ => b"ClassFieldDecoratorContext",
        };
        let context_type = self.try_create_type_reference(context, &[this_type, value_type]);
        let override_type =
            self.get_class_member_decorator_context_override_type(name_type, is_private, side);
        self.intersection(&[context_type, override_type])
    }

    /// `newESDecoratorCallSignature`
    fn new_es_decorator_call_signature(
        &mut self,
        target: TypeId,
        context: TypeId,
        non_optional_return_type: TypeId,
    ) -> SigId {
        let return_type = self.union(&[non_optional_return_type, TypeId::VOID]);
        self.synthetic_signature(
            None,
            &[(b"target", target), (b"context", context)],
            return_type,
        )
    }

    /// `getDecoratorArgumentCount`
    pub(super) fn decorator_argument_count(
        &self,
        file: FileId,
        owner: DecoratorOwner,
        params: &[SigParam],
    ) -> usize {
        let hir = self.hir(file);
        if !hir.legacy_decorators {
            return self.parameter_count(params).clamp(1, 2);
        }
        match owner {
            DecoratorOwner::Class(_) => 1,
            DecoratorOwner::Param(_) => 3,
            DecoratorOwner::Member(m) if hir[m].kind == MemberKind::Property => {
                if hir[m].flags.contains(Flags::ACCESSOR) {
                    3
                } else {
                    2
                }
            }
            DecoratorOwner::Member(_) => {
                if self.parameter_count(params) <= 2 {
                    2
                } else {
                    3
                }
            }
        }
    }

    /// The span of the decorator whose expression is `e`.
    pub(super) fn decorator_position(&self, file: FileId, e: ExprId) -> DecoratorSpan {
        let start = self.start_of(file, e);
        let at_sign = start_of_token_before(&self.hir(file).text, start, b"@");
        DecoratorSpan {
            at_sign: at_sign.unwrap_or(start),
            start,
            end: self.end_of_expr(file, e),
            is_parenthesized: start != self.start_inside_parentheses(file, e),
        }
    }

    pub(super) fn report_decorators(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `checkDecorators` never visits decorators on a missing declaration or on a `this` parameter.
        for &(start, end) in &hir.stray_decorators {
            self.never_checked.borrow_mut().push((start, end));
            self.reported
                .retain(|d| d.start < start || d.start >= end || is_binder_diagnostic(d.code));
        }
        for i in 0..hir.decorators.len() {
            let (owner, e) = hir.decorators[i];
            // `checkWithStatement` doesn't check the body.
            if bound.is_unchecked(e.idx())
                || hir.is_in_with(hir[e].pos) && self.is_never_checked(hir[e].pos)
            {
                continue;
            }
            let decorator_span = self.decorator_position(file, e);
            let at_sign = decorator_span.at_sign;
            // `checkGrammarModifiers` reports a decorator in an invalid position, and then nothing else is reported
            // between it and the declaration.
            if bound.rejected_decorators.contains(&e) {
                let end = match owner {
                    DecoratorOwner::Class(c) => hir[c].name_pos,
                    DecoratorOwner::Member(m) => hir[m].name_pos,
                    DecoratorOwner::Param(p) => hir[hir[p].pat].pos,
                };
                self.never_checked.borrow_mut().push((at_sign + 1, end));
                self.reported.retain(|d| {
                    d.start <= at_sign || d.start >= end || is_binder_diagnostic(d.code)
                });
                continue;
            }
            // `checkClassDeclaration`, on the first decorator of the class.
            if hir.legacy_decorators
                && !hir.has_parse_diagnostics
                && let DecoratorOwner::Class(class) = owner
                && hir
                    .decorators
                    .iter()
                    .find(|d| d.0 == owner)
                    .is_some_and(|d| d.1 == e)
                && hir[class].members.iter().any(|m| {
                    hir[m].flags.contains(Flags::STATIC)
                        && matches!(hir[m].key, PropKey::Private(_))
                })
            {
                self.error_at((file, at_sign, decorator_span.end), 18036, &[])
                    .class = DiagnosticClass::TypeScriptGrammar;
            }
            if !hir.has_parse_diagnostics
                && !decorator_span.is_parenthesized
                && let Some(invalid) = self.invalid_syntax_in_decorator(file, e)
            {
                let diagnostic =
                    self.error_at((file, decorator_span.start, decorator_span.end), 1497, &[]);
                diagnostic.class = DiagnosticClass::early_error_if(
                    !hir.legacy_decorators,
                    DiagnosticClass::TypeScriptGrammar,
                );
                diagnostic.add_related_info(Reported::bare((file, invalid.from, invalid.to), 1498));
            }
            if self.accepted_decorators.remove(&(file, e)) {
                continue;
            }
            // The errors of a visit that isn't kept are lost, and the class isn't visited again if a nested visit was kept.
            let since = self.reported.len();
            self.check_decorator(file, owner, e);
            if self.reported.len() > since {
                cold_path();
                let again = self.reported.split_off(since);
                let is_reported = |again: &Reported| {
                    let is_same = |d: &Reported| {
                        (d.file, d.start, d.code) == (again.file, again.start, again.code)
                    };
                    self.reported.iter().any(is_same)
                };
                let new: Vec<Reported> = again.into_iter().filter(|d| !is_reported(d)).collect();
                self.reported.extend(new);
            }
        }
    }

    /// Returns the span of `checkGrammarDecorator`'s `errorNode`: the first part of `e` that isn't a name, `a.b.c`, or
    /// a call of either. For a `?.` it's the token, not the node containing it.
    pub(super) fn invalid_syntax_in_decorator(
        &self,
        file: FileId,
        e: ExprId,
    ) -> Option<InvalidDecoratorSyntax> {
        let hir = self.hir(file);
        let question_dot_after = |before: ExprId| {
            let from = self.skip_trivia_from(file, self.end_of_expr(file, before));
            InvalidDecoratorSyntax { from, to: from + 2 }
        };
        // Reads the source text, so it's only computed for the reported node.
        let whole = |node: ExprId| InvalidDecoratorSyntax {
            from: self.start_of(file, node),
            to: self.end_of_expr(file, node),
        };
        let (mut node, mut can_have_call, mut found) = (e, true, None);
        loop {
            if let Some(read) = read_of_hoisted_import(hir, node) {
                node = read;
                continue;
            }
            if node != e && is_parenthesized(hir, node) {
                return Some(whole(node));
            }
            match hir.checked_kind(node) {
                ExprKind::Instantiation { expr: inner, .. } | ExprKind::NonNull(inner) => {
                    node = inner
                }
                ExprKind::Call(c) => {
                    if !can_have_call {
                        found = Some(whole(node));
                    }
                    if hir[c].chain == Chain::Start {
                        found = Some(question_dot_after(hir[c].callee));
                    }
                    (node, can_have_call) = (hir[c].callee, false);
                }
                ExprKind::Dot { obj, chain, .. } => {
                    if chain == Chain::Start {
                        found = Some(question_dot_after(obj));
                    }
                    (node, can_have_call) = (obj, false);
                }
                ExprKind::Ident(_) => return found,
                _ => return Some(whole(node)),
            }
        }
    }

    /// `checkDecorator`
    pub(super) fn check_decorator(&mut self, file: FileId, owner: DecoratorOwner, e: ExprId) {
        if let Some(reported) = (self.p.decorator_diagnostics).get_ref(&self.task, &(file, e)) {
            cold_path();
            return self.report_decorator_again(reported.clone());
        }
        let is_this = |it: &DecoratorInProgress| it.file == file && it.decorator == e;
        let outer = self.decorators_in_progress.iter().rposition(is_this);
        if outer.is_none() {
            self.decorators_in_progress.push(DecoratorInProgress {
                file,
                decorator: e,
                height: self.stack.len(),
                resolved: None,
                reported_by_nested: None,
            });
        }
        let at = outer.unwrap_or(self.decorators_in_progress.len() - 1);
        let (serial, since) = (self.work, self.reported.len());
        let before = (self.non_cacheable_mark(), self.interruptions());
        let DecoratorInProgress {
            height,
            resolved: known,
            ..
        } = self.decorators_in_progress[at];
        if outer.is_some() && known.is_none() && self.reject_decorator_behind_barrier(height) {
            return;
        }
        let mut resolved = known;
        if known.is_none() {
            // `getResolvedSignature` resets the resolution stack only the first time.
            let resolution_start = self.resolution_start;
            if outer.is_none() {
                self.resolution_start = self.stack.len();
            }
            let outer_errors = self.call_resolution_errors.take();
            self.last_call_outcome = CallOutcome::Chosen;
            let own = self.resolve_decorator(file, owner, e);
            let outcome = std::mem::replace(&mut self.last_call_outcome, CallOutcome::Chosen);
            self.call_resolution_errors = outer_errors;
            self.resolution_start = resolution_start;
            // "this inner resolution sets the resolvedSignature first". For a decorator that no candidate accepts,
            // `resolveCall` has assigned its own result since ("Preemptively cache the result").
            let assigned = match outcome {
                CallOutcome::Chosen => self.decorators_in_progress[at].resolved,
                _ => None,
            };
            resolved = assigned.or(own);
            if assigned.is_none() && self.assigns_links_since(serial) {
                self.decorators_in_progress[at].resolved = resolved;
            }
        }
        if let Some(resolved) = resolved {
            self.check_return_type_of_decorator(file, owner, e, resolved);
        }
        if outer.is_some() {
            if known.is_none() && self.assigns_links_since(serial) {
                let reported = self.reported[since..].to_vec();
                let all = &mut self.decorators_in_progress[at].reported_by_nested;
                all.get_or_insert_default().extend(reported);
            }
            return;
        }
        let nested = self
            .decorators_in_progress
            .pop()
            .and_then(|it| it.reported_by_nested);
        let is_in_cycle = nested.is_some()
            || !self.decorators_in_progress.is_empty()
            || (self.frames.last()).is_some_and(|frame| frame.marks.tainted());
        if !is_in_cycle
            && self.stack.is_empty()
            && self.reported.len() == since
            && self.assigns_links_since(serial)
            && before == (self.non_cacheable_mark(), self.interruptions())
        {
            self.accepted_decorators.insert((file, e));
        }
        if !is_in_cycle || !self.assigns_links_since(serial) {
            return;
        }
        self.store_decorator(file, e, since, nested.unwrap_or_default());
    }

    /// False if a loop, a limit, a rejected query or a request that TypeScript doesn't make has changed the result.
    pub(super) fn assigns_links_since(&self, serial: u64) -> bool {
        self.rejected_at < serial
            && self.limit_at < serial
            && !self.is_in_flow_loop()
            && self.eager.len() <= self.loop_values.len()
    }

    /// `links.resolvedSignature` of a decorator is assigned in a cycle as well, and its errors aren't reported again.
    #[cold]
    fn store_decorator(&mut self, file: FileId, e: ExprId, since: usize, nested: Vec<Reported>) {
        self.accepted_decorators.remove(&(file, e));
        self.task.stop_writing_immediately();
        for diagnostic in nested {
            if !self.reported[since..].contains(&diagnostic) {
                self.reported.push(diagnostic);
            }
        }
        let reported = self.reported[since..].to_vec();
        if !reported.is_empty() {
            self.note_reported();
        }
        (self.p.decorator_diagnostics).insert_ref(&self.task, (file, e), reported, Stored::new());
    }

    #[cold]
    fn report_decorator_again(&mut self, reported: Vec<Reported>) {
        if !reported.is_empty() {
            self.note_reported();
            self.reported.extend(reported);
        }
    }

    /// Replaces `links.resolvedSignature` of a decorator that's being resolved. Returns what it was.
    pub(super) fn replace_resolved_decorator(
        &mut self,
        file: FileId,
        e: ExprId,
        resolved: Option<ResolvedCall>,
    ) -> Option<ResolvedCall> {
        let is_this = |it: &&mut DecoratorInProgress| it.file == file && it.decorator == e;
        let known = self.decorators_in_progress.iter_mut().rfind(is_this)?;
        std::mem::replace(&mut known.resolved, resolved)
    }

    /// `resolveDecorator`. Returns `None` if `getEffectiveDecoratorArguments` gets no signature.
    fn resolve_decorator(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
        e: ExprId,
    ) -> Option<ResolvedCall> {
        let any_signature = Some(ResolvedCall {
            sig: None,
            ret: TypeId::ANY,
        });
        self.check_expression(file, e);
        let hir = self.hir(file);
        let decorator_span = self.decorator_position(file, e);
        let DecoratorSpan {
            at_sign,
            start,
            end,
            is_parenthesized,
        } = decorator_span;
        let function = self.type_of_expr(file, e);
        let apparent = self.apparent_type(function);
        // `resolveErrorCall`
        if self.is_error_type(apparent) {
            return any_signature;
        }
        let sigs = self.signatures(apparent, SignatureKind::Call);
        let constructs = self.signatures(apparent, SignatureKind::Construct).len();
        if self.is_untyped_function_call(function, apparent, sigs.len(), constructs) {
            return any_signature;
        }
        if self
            .decorator_signatures_in_progress
            .contains(&(file, owner))
        {
            return None;
        }
        // `isPotentiallyUncalledDecorator` uses the declared parameters, so a parameter of type `void` counts as
        // required.
        if !sigs.is_empty()
            && !is_parenthesized
            && sigs.iter().all(|&sig| {
                // The type of a rest parameter isn't requested.
                let has_rest_parameter = self.sig_decl(sig).is_some_and(|(file, func, _)| {
                    let hir = self.hir(file);
                    let mut params = hir[func].params.iter();
                    params.any(|p| hir[p].flags.contains(Flags::REST))
                });
                let params = match has_rest_parameter {
                    true => return false,
                    false => self.sig_params_with_first(sig, 0),
                };
                Self::min_args(&params) == 0
                    && !params.last().is_some_and(|p| p.is_rest())
                    && params.len() < self.decorator_argument_count(file, owner, &params)
            })
        {
            self.error_at(
                (file, at_sign, end),
                1329,
                &[Arg::Bytes(&self.source_text(file, start, end))],
            );
            return any_signature;
        }
        if sigs.is_empty() {
            self.invocation_error(
                (file, start, end),
                2349,
                e,
                apparent,
                (SignatureKind::Call, false),
                Some(head_message_for_decorator_resolution(hir, owner)),
            );
            return any_signature;
        }
        if self.decorator_call_signature(file, owner).is_none() {
            return any_signature;
        }
        let node = CallLike::Decorator(owner);
        let args = self.effective_call_arguments(file, e, node);
        let this_arg = self.this_argument_of_call(file, e, node);
        let resolved = self.resolve_call(
            file,
            e,
            node,
            &sigs,
            &[],
            &args,
            this_arg,
            ExpectsReturn::Yes,
        );
        // A decorator has no entry in `calls`.
        if let Some(reported) = self.call_resolution_errors.take() {
            self.reported.extend(reported);
        }
        Some(resolved)
    }

    /// The part of `checkDecorator` behind `getResolvedSignature`.
    fn check_return_type_of_decorator(
        &mut self,
        file: FileId,
        owner: DecoratorOwner,
        e: ExprId,
        resolved: ResolvedCall,
    ) {
        let hir = self.hir(file);
        let returned = self.with_return_type(resolved).ret;
        if self.is_any(returned) {
            return;
        }
        let Some(expected) = self.decorator_call_signature(file, owner) else {
            return;
        };
        let expected_type = self.sig_return(expected);
        let DecoratorSpan { start, end, .. } = self.decorator_position(file, e);
        let code = match owner {
            DecoratorOwner::Param(_) => 1271,
            DecoratorOwner::Member(m)
                if hir[m].kind == MemberKind::Property && hir.legacy_decorators =>
            {
                1271
            }
            _ => 1270,
        };
        self.check_type_assignable_to(
            returned,
            expected_type,
            Some((file, start, end)),
            Some(code),
        );
    }
}
