//! Errors about `a.b` and `a[k]`: `a` may be null, `b` doesn't exist, or `b` isn't accessible at that location. The
//! last two also apply to the properties a binding pattern destructures, and the second to indexed access types.
//!
//! Mirrors `checkPropertyAccessExpressionOrQualifiedName`, `reportNonexistentProperty`,
//! `checkPropertyAccessibilityAtLocation`, `checkElementAccessExpression`, `getPropertyTypeForIndexType`, and
//! `checkVariableLikeDeclaration` with `getBindingElementTypeFromParentType` for binding elements, in TypeScript
//! 7.1's checker.go.

use super::enclosing_declaration::Enclosing;
use super::errors::is_close;
use super::errors_names_and_exports::fully_qualified_name;
use super::explain::Line;
use super::sink::{Reported, held};
use super::*;
use crate::atom::written_name;
use crate::bind::{Decl, FnOwner, MemberOwner, Parent, PatParent, ScopeId};
use bun_core::strings;
use smallvec::SmallVec;

/// The properties each standard library version added to one of its types: `(lib, properties)`.
type Features = &'static [(&'static str, &'static [&'static str])];

#[rustfmt::skip]
const TYPED_ARRAY_FEATURES: Features = &[
    ("es2022", &["at"]),
    ("es2023", &["findLastIndex", "findLast", "toReversed", "toSorted", "toSpliced", "with"]),
];

/// `getFeatureMap`: the standard library properties introduced by each version, keyed by type.
#[rustfmt::skip]
const LIBRARY_FEATURES: &[(&str, Features)] = &[
    ("Array", &[
        ("es2015", &["find", "findIndex", "fill", "copyWithin", "entries", "keys", "values"]),
        ("es2016", &["includes"]),
        ("es2019", &["flat", "flatMap"]),
        ("es2022", &["at"]),
        ("es2023", &["findLastIndex", "findLast", "toReversed", "toSorted", "toSpliced", "with"]),
    ]),
    ("IteratorConstructor", &[("es2026", &["concat"])]),
    ("JSON", &[("es2026", &["isRawJSON", "rawJSON"])]),
    ("ArrayBuffer", &[
        ("es2024", &["maxByteLength", "resizable", "resize", "detached", "transfer", "transferToFixedLength"]),
    ]),
    ("Atomics", &[
        ("es2017", &[
            "add", "and", "compareExchange", "exchange", "isLockFree", "load", "or", "store", "sub", "wait", "notify", "xor",
        ]),
        ("es2024", &["waitAsync"]),
    ]),
    ("SharedArrayBuffer", &[
        ("es2017", &["byteLength", "slice"]),
        ("es2024", &["growable", "maxByteLength", "grow"]),
    ]),
    ("RegExp", &[
        ("es2015", &["flags", "sticky", "unicode"]),
        ("es2018", &["dotAll"]),
        ("es2024", &["unicodeSets"]),
    ]),
    ("RegExpConstructor", &[("es2025", &["escape"])]),
    ("Reflect", &[
        ("es2015", &[
            "apply", "construct", "defineProperty", "deleteProperty", "get", "getOwnPropertyDescriptor", "getPrototypeOf", "has",
            "isExtensible", "ownKeys", "preventExtensions", "set", "setPrototypeOf",
        ]),
    ]),
    ("ArrayConstructor", &[
        ("es2015", &["from", "of"]),
        ("es2026", &["fromAsync"]),
    ]),
    ("ObjectConstructor", &[
        ("es2015", &["assign", "getOwnPropertySymbols", "keys", "is", "setPrototypeOf"]),
        ("es2017", &["values", "entries", "getOwnPropertyDescriptors"]),
        ("es2019", &["fromEntries"]),
        ("es2022", &["hasOwn"]),
        ("es2024", &["groupBy"]),
    ]),
    ("NumberConstructor", &[
        ("es2015", &["isFinite", "isInteger", "isNaN", "isSafeInteger", "parseFloat", "parseInt"]),
    ]),
    ("Math", &[
        ("es2015", &[
            "clz32", "imul", "sign", "log10", "log2", "log1p", "expm1", "cosh", "sinh", "tanh", "acosh", "asinh", "atanh", "hypot",
            "trunc", "fround", "cbrt",
        ]),
        ("es2025", &["f16round"]),
        ("es2026", &["sumPrecise"]),
    ]),
    ("Map", &[
        ("es2015", &["entries", "keys", "values"]),
        ("es2026", &["getOrInsert", "getOrInsertComputed"]),
    ]),
    ("MapConstructor", &[("es2024", &["groupBy"])]),
    ("Set", &[
        ("es2015", &["entries", "keys", "values"]),
        ("es2025", &[
            "union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom",
        ]),
    ]),
    ("PromiseConstructor", &[
        ("es2015", &["all", "race", "reject", "resolve"]),
        ("es2020", &["allSettled"]),
        ("es2021", &["any"]),
        ("es2024", &["withResolvers"]),
        ("es2025", &["try"]),
    ]),
    ("Symbol", &[
        ("es2015", &["for", "keyFor"]),
        ("es2019", &["description"]),
    ]),
    ("WeakMap", &[("es2026", &["getOrInsert", "getOrInsertComputed"])]),
    ("String", &[
        ("es2015", &[
            "codePointAt", "includes", "endsWith", "normalize", "repeat", "startsWith", "anchor", "big", "blink", "bold", "fixed",
            "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup",
        ]),
        ("es2017", &["padStart", "padEnd"]),
        ("es2019", &["trimStart", "trimEnd", "trimLeft", "trimRight"]),
        ("es2020", &["matchAll"]),
        ("es2021", &["replaceAll"]),
        ("es2022", &["at"]),
        ("es2024", &["isWellFormed", "toWellFormed"]),
    ]),
    ("StringConstructor", &[("es2015", &["fromCodePoint", "raw"])]),
    ("DateTimeFormat", &[("es2017", &["formatToParts"])]),
    ("Promise", &[("es2018", &["finally"])]),
    ("RegExpMatchArray", &[("es2018", &["groups"])]),
    ("RegExpExecArray", &[("es2018", &["groups"])]),
    ("Intl", &[
        ("es2018", &["PluralRules"]),
        ("es2020", &["RelativeTimeFormat", "Locale", "DisplayNames"]),
        ("es2021", &["ListFormat", "DateTimeFormat"]),
        ("es2022", &["Segmenter"]),
        ("es2025", &["DurationFormat"]),
    ]),
    ("NumberFormat", &[("es2018", &["formatToParts"])]),
    ("SymbolConstructor", &[
        ("es2020", &["matchAll"]),
        ("esnext", &["metadata", "dispose", "asyncDispose"]),
    ]),
    ("DataView", &[
        ("es2020", &["setBigInt64", "setBigUint64", "getBigInt64", "getBigUint64"]),
        ("es2025", &["setFloat16", "getFloat16"]),
    ]),
    ("RelativeTimeFormat", &[("es2020", &["format", "formatToParts", "resolvedOptions"])]),
    ("Int8Array", TYPED_ARRAY_FEATURES),
    ("Uint8Array", &[
        ("es2022", &["at"]),
        ("es2023", &["findLastIndex", "findLast", "toReversed", "toSorted", "toSpliced", "with"]),
        ("es2026", &["toBase64", "setFromBase64", "toHex", "setFromHex"]),
    ]),
    ("Uint8ClampedArray", TYPED_ARRAY_FEATURES),
    ("Int16Array", TYPED_ARRAY_FEATURES),
    ("Uint16Array", TYPED_ARRAY_FEATURES),
    ("Int32Array", TYPED_ARRAY_FEATURES),
    ("Uint32Array", TYPED_ARRAY_FEATURES),
    ("Float32Array", TYPED_ARRAY_FEATURES),
    ("Float64Array", TYPED_ARRAY_FEATURES),
    ("BigInt64Array", TYPED_ARRAY_FEATURES),
    ("BigUint64Array", TYPED_ARRAY_FEATURES),
    ("Error", &[("es2022", &["cause"])]),
    ("ErrorConstructor", &[("es2026", &["isError"])]),
    ("Uint8ArrayConstructor", &[("es2026", &["fromBase64", "fromHex"])]),
    ("Date", &[("esnext", &["toTemporalInstant"])]),
];

/// `isSuper` and `writing` of `checkPropertyAccessibilityAtLocation`
#[derive(Copy, Clone)]
pub(super) struct PropertyAccess {
    /// The property is accessed through `super`.
    pub(super) is_super: bool,
    /// The access assigns to the property.
    pub(super) writing: bool,
}

impl<'p> Checker<'p, '_> {
    /// Reports private names that are reserved or misplaced. Errors in `a.b` and `a[k]` are reported where the access's
    /// type is computed.
    pub(super) fn check_property_accesses(&mut self, file: FileId) {
        // FOR SPEED: every private name contains a `#`.
        if !strings::contains_char(&self.hir(file).text, b'#') {
            return;
        }
        self.check_private_identifiers(file);
        self.check_private_names(file);
    }

    /// `DeclarationNameToString` of the name at `pos`.
    pub(super) fn declaration_name_at(&self, file: FileId, pos: u32) -> Vec<u8> {
        self.source_text(file, pos, self.end_of_name_at(file, pos))
    }

    /// The name of a property whose declaration can't be read: a `#x` as written in the source, or `[Symbol.iterator]`
    /// for a symbol-named property.
    fn name_of_unread_property(&self, name: Atom) -> Vec<u8> {
        let bytes = self.atoms().bytes(name);
        let Some(symbol) = bytes.strip_prefix(crate::atom::SYMBOL_NAME_PREFIX) else {
            return written_name(bytes).to_vec();
        };
        match strings::index_of_char_usize(symbol, b'@') {
            Some(at) => cat!(b"[", symbol[..at], b"]"),
            None => cat!(b"[Symbol.", symbol, b"]"),
        }
    }

    /// `checkPrivateIdentifier` of binder.go, 18012, for every `PrivateIdentifier` in the file. The binder visits every
    /// node of the tree, whether or not the checker does. `parsePrivateIdentifier`: it's an expression, the name in
    /// `a.#x`, or the name of a member, an object literal property, the property a binding element reads, or an enum
    /// member.
    pub(super) fn check_private_identifiers(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // "Report error only if there are no parse errors in file"
        if has_parse_diagnostics(hir) {
            return;
        }
        let index = self.exprs_by_kind(file);
        let expressions = (index.of(ExprTag::PrivateIdentifier).iter())
            .chain(index.of(ExprTag::Dot))
            .map(|&e| {
                let pos = match hir.checked_kind(e) {
                    ExprKind::Dot { .. } => hir.name_pos(e),
                    _ => hir[e].pos,
                };
                (pos, !matches!(bound.parent_of_expr(e), Parent::None))
            });
        let members = (hir.members.iter().zip(bound.member_owner.iter()))
            .map(|(member, owner)| (member.name_pos, !matches!(owner, MemberOwner::None)));
        // The name of `{ a }` is an expression, and `{ ...a }` has no name. `parseIdentifierName` makes an `Identifier`
        // out of any token that names a `JsxAttribute` or an `ImportAttribute`.
        let properties =
            (hir.props.iter().zip(bound.prop_owner.iter())).map(|(property, &owner)| {
                let has_name = !matches!(property.kind, PropKind::Shorthand | PropKind::Spread);
                let is_in_object_literal = owner.is_some()
                    && matches!(hir[owner].kind, ExprKind::Object(_))
                    && !hir
                        .import_attributes
                        .iter()
                        .any(|attribute_list| attribute_list.1 == owner);
                (property.pos, has_name && is_in_object_literal)
            });
        let elements = hir.pat_props.iter().map(|element| {
            let is_bound = !matches!(bound.pat_parent[element.value.idx()], PatParent::None);
            (element.key_pos, is_bound)
        });
        let enum_members = (hir.enum_members.iter().zip(bound.enum_member_owner.iter()))
            .map(|(member, owner)| (member.pos, owner.is_some()));
        let names = expressions
            .chain(members)
            .chain(properties)
            .chain(elements)
            .chain(enum_members);
        for (pos, is_bound) in names {
            if is_bound && is_private_constructor_name(&hir.text, pos) {
                self.early_error_at((file, pos, 0), 18012, &[]);
            }
        }
    }

    /// Reports misplaced private names: 18016 1451 (`checkGrammarPrivateIdentifierExpression`), 18024
    /// (`checkEnumMember`).
    pub(super) fn check_private_names(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // `checkEnumMember`: a plain error.
        for (i, member) in hir.enum_members.iter().enumerate() {
            if bound.enum_member_owner[i].is_some() && is_private_name_at(hir, member.pos) {
                self.error_at((file, member.pos, 0), 18024, &[]);
            }
        }
        // The rest are grammar errors.
        if has_parse_diagnostics(hir) {
            return;
        }
        let index = self.exprs_by_kind(file);
        for &e in index.of(ExprTag::PrivateIdentifier) {
            let (parent, pos) = (bound.parent_of_expr(e), hir[e].pos);
            if bound.is_unchecked(e.idx()) {
                continue;
            }
            if self.enclosing_classes(file, e).next().is_none() {
                self.early_error_at((file, pos, 0), 18016, &[]);
                continue;
            }
            // Parentheses count as a separate parent node.
            let is_allowed = !is_parenthesized(self.hir(file), e)
                && match parent {
                    // `IsExpressionNode`: only as the left operand of `in`.
                    Parent::Expr(owner) if owner.is_some() => {
                        matches!(hir[owner].kind, ExprKind::Binary { op: BinOp::In, left, .. } if left == e)
                    }
                    // `IsForInStatement(privId.Parent)`: the statement reports 2406 itself.
                    Parent::Stmt(s) if s.is_some() => match hir[s].kind {
                        StmtKind::ForIn { .. } => true,
                        StmtKind::Expr(_) => {
                            matches!(bound.parent_of_stmt(s), Parent::Stmt(outer)
                                    if outer.is_some() && matches!(hir[outer].kind, StmtKind::ForIn { left, .. } if left == s))
                        }
                        _ => false,
                    },
                    _ => false,
                };
            if !is_allowed {
                self.early_error_at((file, pos, 0), 1451, &[]);
            }
        }
    }

    /// `getPropertyTypeForIndexType`: the `noImplicitAny` errors for `a[k]` at `e` when the lookup finds nothing: 2576
    /// 7015 2551 7052 7053. `keys` are `indexType` and `fullIndexType`.
    pub(super) fn report_implicit_any_element(
        &mut self,
        (file, e): (FileId, ExprId),
        object: TypeId,
        (key, keys): (TypeId, TypeId),
        name: Option<Atom>,
    ) {
        let ExprKind::Index { obj, index, .. } = self.hir(file).checked_kind(e) else {
            return;
        };
        if self.may_have_symbol_index_signature(object, key) {
            return;
        }
        let at_access = self.span_of_expr(file, e);
        let at_index = self.span_of_parenthesized_expr(file, index);
        let is_target = self.is_assignment_target(file, e);
        if let Some(name) = name
            && self.static_side_has(object, name)
        {
            let container = self.type_to_string(object);
            let member = cat!(
                container,
                b"[",
                self.source_text(file, at_index.1, at_index.2),
                b"]"
            );
            let args = [Arg::Atom(name), Arg::Bytes(&container), Arg::Bytes(&member)];
            self.error_at(at_access, 2576, &args);
        } else if self.index_type_of_type(object, TypeId::NUMBER).is_some() {
            self.error_at(at_index, 7015, &[]);
        } else if let Some(name) = name
            && let Some(suggestion) = self.spelling_suggestion_for_property(object, name, None)
        {
            let suggestion = self.name_of_unread_property(suggestion);
            let args = [Arg::Atom(name), Arg::Type(object), Arg::Bytes(&suggestion)];
            let subject = self.member_container_of_type(object);
            self.error_at(at_index, 2551, &args).subject = subject;
        } else if self.has_accessor_method_for(object, key, is_target) {
            let method: &[u8] = if is_target { b"set" } else { b"get" };
            let call = match self.access_to_string(file, self.hir(file).child(obj)) {
                Some(receiver) => cat!(receiver, b".", method),
                None => method.to_vec(),
            };
            self.error_at(at_access, 7052, &[Arg::Type(object), Arg::Bytes(&call)]);
        } else {
            let under = (self.lines_under_implicit_any_element(file, object, key)).pop();
            let under = under.map(|line| Reported::new(at_access, line.code, line.args));
            let args = [Arg::Type(keys), Arg::Type(object)];
            let diagnostic = self.new_diagnostic_chain(under, at_access, 7053, &args);
            self.add_diagnostic(diagnostic);
        }
    }

    /// The messages `getPropertyTypeForIndexType` chains under 7053.
    fn lines_under_implicit_any_element(
        &mut self,
        file: FileId,
        object: TypeId,
        key: TypeId,
    ) -> Vec<Line> {
        let (code, first) = match *self.data(key) {
            TypeData::EnumLit { .. } => (2339, cat!(b"[", self.type_to_string(key), b"]")),
            TypeData::UniqueSymbol { symbol, name } => {
                // `indexType.symbol`
                let symbol = match symbol {
                    UniqueSymbolDeclaration::Variable(variable) => Some(variable),
                    UniqueSymbolDeclaration::Member(file, member) => {
                        Some(self.symbol_of_member(file, member))
                    }
                    UniqueSymbolDeclaration::SymbolConstructor => self
                        .global_type_symbol(known::SymbolConstructor)
                        .and_then(|constructor| self.files().member(constructor, name)),
                };
                let symbol_name = match symbol {
                    Some(symbol) => {
                        let at = Some(Enclosing::at_scope(file, ScopeId(0)));
                        fully_qualified_name(self, symbol, at)
                    }
                    None => self.atom_text(name),
                };
                (2339, cat!(b"[", symbol_name, b"]"))
            }
            TypeData::StringLit { .. } | TypeData::NumberLit { .. } => {
                match self.property_name_of_type(key) {
                    Some(name) => (2339, self.atom_text(name)),
                    None => return Vec::new(),
                }
            }
            _ if key == TypeId::STRING || key == TypeId::NUMBER => (7054, self.type_to_string(key)),
            _ => return Vec::new(),
        };
        vec![Line {
            code,
            args: held(vec![first, self.type_to_string(object)]),
            level: 1,
        }]
    }

    /// `tryGetPropertyAccessOrIdentifierToString`. `None` is the empty string. An element access's receiver is never a
    /// `JsxNamespacedName`.
    fn access_to_string(&self, file: FileId, expr: Node) -> Option<Vec<u8>> {
        let hir = self.hir(file);
        match (hir.kind(expr), hir.data(expr)) {
            (Kind::PropertyAccessExpression, _) => {
                let base = self.access_to_string(file, hir.expression(expr))?;
                // `entityNameToString`: the name as written.
                let name = self.declaration_name_at(file, hir.start(hir.name(expr)));
                Some(cat!(base, b".", name))
            }
            (Kind::ElementAccessExpression, NodeData::Expr(access)) => {
                let base = self.access_to_string(file, hir.expression(expr))?;
                let ExprKind::Index { index, .. } = hir.checked_kind(access) else {
                    return None;
                };
                // `IsPropertyName`, `GetPropertyNameForPropertyNameNode`
                let name = match (hir.kind(hir.child(index)), hir[index].kind) {
                    (Kind::Identifier, ExprKind::Ident(name))
                    | (Kind::StringLiteral, ExprKind::String(name)) => self.atom_text(name),
                    (Kind::PrivateIdentifier, ExprKind::PrivateIdentifier(name)) => {
                        self.written_name(name).to_vec()
                    }
                    (Kind::NumericLiteral, ExprKind::Number(n)) => {
                        crate::atom::number_to_string(hir.numbers[n as usize])
                    }
                    _ => return None,
                };
                Some(cat!(base, b".", name))
            }
            (Kind::Identifier, NodeData::Expr(identifier)) => match hir[identifier].kind {
                ExprKind::Ident(name) if name != known::empty => Some(self.atom_text(name)),
                _ => None,
            },
            _ => None,
        }
    }

    /// `getReducedApparentType`
    #[inline]
    pub(super) fn reduced_apparent_type(&mut self, ty: TypeId) -> TypeId {
        if self.is_plain_object_type(ty) {
            return ty;
        }
        self.reduced_apparent_type_of_other(ty)
    }

    pub(super) fn reduced_apparent_type_of_other(&mut self, ty: TypeId) -> TypeId {
        let ty = self.reduced(ty);
        let apparent = self.apparent_type(ty);
        if !self.never_in_progress.is_empty() {
            self.reduce_apparent_type_of_intersection_in_progress(apparent);
        }
        self.reduced(apparent)
    }

    /// True if `name` is a global `let`, `const`, class or enum (`SymbolFlagsBlockScoped`). Those aren't properties of
    /// `globalThis`.
    pub(super) fn is_block_scoped_global(&self, name: Atom) -> bool {
        self.files().globals.get(name).is_some_and(|&global| {
            self.files()
                .flags(global)
                .intersects(SymFlags::BLOCK_SCOPED_VARIABLE | SymFlags::CLASS | SymFlags::ENUM)
        })
    }

    /// `getIndexInfosOfType`: the key type of each index signature of `ty`, which is an apparent type, and whether it's
    /// readonly.
    pub(super) fn index_signatures_of(&mut self, ty: TypeId) -> SmallVec<[(TypeId, bool); 4]> {
        let parts = self.parts(ty);
        (self.union_index_infos(parts).iter())
            .map(|info| (info.key, info.readonly))
            .collect()
    }

    /// `getApplicableIndexInfo` among `infos`, falling back to the string index signature if none applies. Returns its
    /// key type and whether it's readonly. `findApplicableIndexInfo`: the string index signature counts only if no
    /// other applies, and several applicable signatures are combined into one with the key type `unknown`, readonly if
    /// all of them are.
    fn index_signature_for_key(
        &mut self,
        infos: &[(TypeId, bool)],
        key: TypeId,
    ) -> Option<(TypeId, bool)> {
        let mut found: Option<(TypeId, bool)> = None;
        for &(to, is_readonly) in infos {
            if to != TypeId::STRING && self.is_applicable_index_type(key, to) {
                found = Some(match found {
                    None => (to, is_readonly),
                    Some((_, are_readonly)) => (TypeId::UNKNOWN, are_readonly && is_readonly),
                });
            }
        }
        found.or_else(|| infos.iter().copied().find(|info| info.0 == TypeId::STRING))
    }

    /// `getApplicableIndexInfoForName(ty, name).isReadonly`
    pub(super) fn is_index_info_for_name_readonly(&mut self, ty: TypeId, name: Atom) -> bool {
        let infos = self.index_signatures_of(ty);
        let key = self.string_literal(name, false);
        self.index_signature_for_key(&infos, key)
            .is_some_and(|(_, is_readonly)| is_readonly)
    }

    /// `isForInVariableForNumericPropertyNames`: `i` in `for (i in a) a[i]`, where `a` has numeric
    /// property names.
    pub(super) fn is_for_in_variable_for_numeric_names(
        &mut self,
        file: FileId,
        index: ExprId,
    ) -> bool {
        let hir = self.hir(file);
        let ExprKind::Ident(name) = hir[index].kind else {
            return false;
        };
        let Some(symbol) = self.symbol_of_identifier(file, index, name) else {
            return false;
        };
        if !self.files().flags(symbol).intersects(SymFlags::VARIABLE)
            || !self.may_be_in_for_in_statement(file, index)
        {
            return false;
        }
        let (mut child, mut node) = (hir.child(index), hir.parent(hir.child(index)));
        while node.is_some() {
            if let NodeData::Stmt(s) = hir.data(node)
                && let StmtKind::ForIn { expr, body, .. } = hir[s].kind
                && child == hir.node(body)
                && self.get_for_in_variable_symbol(file, s) == Some(symbol)
            {
                let over = self.get_type_of_expression(file, expr);
                if self.has_numeric_property_names(over) {
                    return true;
                }
            }
            (child, node) = (node, hir.parent(node));
        }
        false
    }

    /// Reads the binder's tables, so that a file doesn't allocate `File::parents` for an ordinary `a[i]`.
    fn may_be_in_for_in_statement(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut node = Parent::Expr(e);
        loop {
            node = match self.parent_of_node(file, node) {
                // The tables leave out the statements around an import's attributes and an invalid heritage clause.
                Parent::File => {
                    return !matches!(node, Parent::Stmt(_)) || bound.is_unchecked(e.idx());
                }
                Parent::None => return true,
                Parent::Stmt(s) if s.is_some() && matches!(hir[s].kind, StmtKind::ForIn { .. }) => {
                    return true;
                }
                parent => parent,
            };
        }
    }

    /// `getForInVariableSymbol`
    fn get_for_in_variable_symbol(&mut self, file: FileId, statement: StmtId) -> Option<Sym> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let StmtKind::ForIn { left, .. } = hir[statement].kind else {
            return None;
        };
        match hir[left].kind {
            StmtKind::Var(declarations) => {
                let name = hir[declarations.iter().next()?].pat;
                if !matches!(hir[name].kind, PatKind::Ident(_)) {
                    return None;
                }
                // `getSymbolOfDeclaration`
                let declared = bound.pat_symbol[name.idx()].some()?;
                Some(self.files().sym(file, declared))
            }
            // `(i)` isn't an `Identifier`.
            StmtKind::Expr(e) if !is_parenthesized(hir, e) => {
                let ExprKind::Ident(name) = hir[e].kind else {
                    return None;
                };
                self.symbol_of_identifier(file, e, name)
            }
            _ => None,
        }
    }

    /// `hasNumericPropertyNames`
    fn has_numeric_property_names(&mut self, ty: TypeId) -> bool {
        let ty = self.reduced_apparent_type(ty);
        matches!(self.index_signatures_of(ty)[..], [(TypeId::NUMBER, _)])
    }

    /// `typeHasStaticProperty`
    fn static_side_has(&mut self, instance: TypeId, name: Atom) -> bool {
        let TypeData::Ref { target, .. } = *self.data(instance) else {
            return false;
        };
        if !self.files().flags(target).contains(SymFlags::CLASS) {
            return false;
        }
        let statics = self.type_of_symbol(target);
        // `IsStatic(prop.ValueDeclaration)`. `prototype`, the exports of a namespace merged with the class, and the
        // members of an interface that the class inherits from, aren't declared `static`.
        self.prop_ref(statics, name).is_some_and(|(prop, _)| {
            matches!(
                self.value_declaration_of_prop(prop),
                Some((file, Decl::Member(m))) if self.hir(file)[m].flags.contains(Flags::STATIC)
            )
        })
    }

    /// The suggested property: the one `GetSpellingSuggestion` selects.
    fn spelling_suggestion_for_property(
        &mut self,
        object: TypeId,
        name: Atom,
        access: Option<(FileId, ExprId)>,
    ) -> Option<Atom> {
        let text = written_name(self.atoms().bytes(name));
        let access = access.and_then(|(file, e)| match self.hir(file).checked_kind(e) {
            ExprKind::Dot { obj, chain, .. } => Some((file, e, obj, chain)),
            _ => None,
        });
        let mut candidates: Vec<(((u8, (bool, u32, u32)), &[u8]), Atom)> = Vec::new();
        // `getPropertiesOfUnionOrIntersectionType`: for a union, the properties that all its members have, which are
        // among those of the member that stands for them.
        for &member in self.constituents_naming_properties(object) {
            let member = self.apparent_type(member);
            let Some(members) = self.members(member) else {
                continue;
            };
            for prop in &members.shape().props {
                let candidate = written_name(self.atoms().bytes(prop.name));
                let is_candidate = !candidate.starts_with(crate::atom::SYMBOL_NAME_PREFIX)
                    && is_close(text, candidate);
                // `isValidPropertyAccessForCompletions` comes before the names are compared. For a protected property it
                // requests the base types of the classes around the access.
                let requests_base_types =
                    access.is_some() && prop.flags.contains(PropFlags::PROTECTED);
                if !is_candidate && !requests_base_types
                    || self.is_union(object)
                        && !self.get_property_of_type(object, prop.name).is_some()
                {
                    continue;
                }
                let is_within_reach = match access {
                    None => true,
                    Some((file, e, obj, chain)) => {
                        // `isPropertyAccessible`: a `#x` is accessible inside the class that declares it, but not in an
                        // optional chain.
                        let is_private_name = matches!(self.value_declaration_of_prop(prop), Some((f, Decl::Member(m)))
                            if matches!(self.hir(f)[m].key, PropKey::Private(_)));
                        if is_private_name {
                            chain == Chain::No
                                && self.declaring_class(prop).is_some_and(|class| {
                                    self.enclosing_classes(file, e)
                                        .any(|c| self.class_sym(file, c) == class)
                                })
                        } else {
                            let is_super = matches!(self.hir(file)[obj].kind, ExprKind::Super);
                            self.check_property_accessibility_at_location(
                                file,
                                self.hir(file).node(e),
                                Parent::Expr(e),
                                PropertyAccess {
                                    is_super,
                                    writing: false,
                                },
                                object,
                                prop.name,
                                None,
                            )
                        }
                    }
                };
                if !is_candidate || !is_within_reach {
                    continue;
                }
                // `compareSymbols` breaks ties between equally close candidates.
                candidates.push(((self.order_of_property(prop), candidate), prop.name));
            }
        }
        get_spelling_suggestion(text, candidates.iter(), |c| c.0.1, |a, b| a.0.cmp(&b.0))
            .map(|found| found.1)
    }

    /// `GetErrorRangeForNode(suggestion.ValueDeclaration)` for the property `suggestion` of `object`.
    /// `createUnionOrIntersectionProperty`: a property with different declarations in a union's members has no such
    /// declaration.
    fn span_of_suggested_property(
        &mut self,
        object: TypeId,
        suggestion: Atom,
    ) -> Option<(FileId, u32, u32)> {
        let mut declared = None;
        for &member in self.parts(object) {
            let member = self.apparent_type(member);
            let Some((prop, _)) = self.prop_ref(member, suggestion) else {
                continue;
            };
            let Some(declaration) = self.value_declaration_of_prop(prop) else {
                continue;
            };
            if *declared.get_or_insert(declaration) != declaration {
                return None;
            }
        }
        let (file, decl) = declared?;
        let (start, end) = self.error_range_of_declaration(file, decl)?;
        Some((file, start, end))
    }

    /// `GetErrorRangeForNode(symbol.ValueDeclaration)`, or `None` if `sym` has no value declaration.
    pub(super) fn span_of_value_declaration(&self, sym: Sym) -> Option<(FileId, u32, u32)> {
        let (file, decl) = self
            .files()
            .value_declaration(self.files().canonical(sym))?;
        let (start, end) = self.error_range_of_declaration(file, decl)?;
        Some((file, start, end))
    }

    /// `getSymbolOfDeclaration(memberDecl).Declarations[0]` for the member `literal_member` of an object literal.
    /// `combineSymbolTables`: the early bound symbol's declarations come first, so only a late bound member has to look
    /// up the merged symbol.
    pub(super) fn first_declaration_of_literal_member(
        &mut self,
        file: FileId,
        literal_member: PropId,
    ) -> PropId {
        if !matches!(self.hir(file)[literal_member].key, PropKey::Computed(_)) {
            return self
                .bound(file)
                .first_declaration_of_literal_member(literal_member);
        }
        match self.first_declaration_of_member(file, Decl::Property(literal_member)) {
            Some((_, Decl::Property(first))) => first,
            _ => literal_member,
        }
    }

    /// The position of `Declarations[0]` of the symbol of `literal_member`, a member of an object literal.
    pub(super) fn first_declaration_pos_of_literal_property(
        &mut self,
        file: FileId,
        literal_member: PropId,
    ) -> u32 {
        let hir = self.hir(file);
        // `bindThisPropertyAssignment`: `this.name = value` in a member of the literal declares `name` among its
        // members.
        if hir.is_js()
            && let Some(&(_, Decl::ThisProperty(first))) = self
                .declarations_of_member(file, Decl::Property(literal_member))
                .first()
        {
            return hir[first].pos;
        }
        let first = self.first_declaration_of_literal_member(file, literal_member);
        hir[first].pos
    }

    /// `declareSymbol`: the type parameters of a class or an interface are among its `members`, so an instance member
    /// with the same name as one is a later declaration of the same symbol.
    #[inline]
    pub(super) fn type_parameter_merged_with_member(
        &self,
        file: FileId,
        member: MemberId,
        name: Atom,
    ) -> Option<(FileId, u32)> {
        let trees = self.trees_of_any_file(file);
        let (hir, bound) = (&trees.hir, &trees.bound);
        let type_params = match bound.member_owner[member.idx()] {
            MemberOwner::Class(c) => hir[c].type_params,
            MemberOwner::Interface(i) => hir[i].type_params,
            MemberOwner::None | MemberOwner::TypeLiteral(_) => return None,
        };
        let own = type_params.iter().find(|&it| hir[it].name == name)?;
        self.first_type_parameter_merged_with_member(file, member, name, hir[own].pos)
    }

    #[inline(never)]
    fn first_type_parameter_merged_with_member(
        &self,
        file: FileId,
        member: MemberId,
        name: Atom,
        own_pos: u32,
    ) -> Option<(FileId, u32)> {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        let symbol = match bound.member_owner[member.idx()] {
            MemberOwner::Class(c) => bound.class_symbol[c.idx()],
            MemberOwner::Interface(i) => bound.interface_symbol[i.idx()],
            MemberOwner::None | MemberOwner::TypeLiteral(_) => return None,
        };
        if hir[member].flags.contains(Flags::STATIC) {
            return None;
        }
        let first = symbol.is_some().then(|| {
            let declarations = files.decls_of(files.canonical(files.sym(file, symbol)));
            declarations.into_iter().find_map(|(file, declaration)| {
                let hir = self.hir(file);
                let type_params = declaration.type_params_of_class_or_interface(hir)?;
                let found = type_params.iter().find(|&it| hir[it].name == name)?;
                Some((file, hir[found].pos))
            })
        });
        Some(first.flatten().unwrap_or((file, own_pos)))
    }

    /// The position of `prop`'s first declaration, in `compareSymbols` order. A property without a declaration sorts
    /// last.
    pub(super) fn order_of_property(&mut self, prop: &Prop) -> (u8, (bool, u32, u32)) {
        let declared = match &prop.source {
            PropSource::Literal(file, literal) => Some((
                *file,
                self.first_declaration_pos_of_literal_property(*file, *literal),
            )),
            PropSource::Symbol(symbol) => match self.files().value_declaration(*symbol) {
                Some((file, Decl::Member(first))) => Some(
                    match self.type_parameter_merged_with_member(file, first, prop.name) {
                        Some(merged) => merged,
                        None => (file, self.hir(file)[first].name_pos),
                    },
                ),
                Some((file, Decl::ParameterProperty(first))) => {
                    Some((file, self.hir(file)[first].pos))
                }
                Some((file, Decl::Expando(first) | Decl::ThisProperty(first))) => {
                    Some((file, self.hir(file)[first].pos))
                }
                // Not by symbol id, because the binder declares a block's functions before the rest of it.
                _ => (self.files().decls_of(*symbol).first().copied())
                    .map(|(file, decl)| (file, self.files().start_of_declaration(file, decl))),
            },
            PropSource::Intersected(_, parts)
            | PropSource::Copy(_, parts, _)
            | PropSource::ReverseMapped(_, parts)
                if !parts.is_empty() =>
            {
                return self.order_of_property(&parts[0]);
            }
            PropSource::Mapped(..) => {
                return match prop.declared_by_modifiers_property().first() {
                    Some(first) => self.order_of_property(first),
                    None => (1, (false, 0, 0)),
                };
            }
            _ => None,
        };
        declared.map_or((1, (false, 0, 0)), |(file, pos)| {
            (0, self.position_in_program_order(file, pos))
        })
    }

    /// `getSuggestionForNonexistentIndexSignature`: true if `object` has a `get` or a `set` method that accepts the
    /// key.
    fn has_accessor_method_for(&mut self, object: TypeId, key: TypeId, is_written: bool) -> bool {
        let Some(name) = self
            .atoms()
            .lookup(if is_written { b"set" } else { b"get" })
        else {
            return false;
        };
        let Some((prop, mapper)) = self.get_property_of_object_type(object, name) else {
            return false;
        };
        let ty = self.type_of_prop(prop, mapper);
        let Some(sig) = self.single_call_signature(ty) else {
            return false;
        };
        let params = self.sig_params(sig);
        self.min_argument_count(&params) >= 1
            && self
                .param_type_at(&params, 0)
                .is_some_and(|p| self.is_assignable(key, p))
    }

    /// `checkVariableLikeDeclaration` for the binding element whose name is `element`, in `pattern`: "check
    /// private/protected variable access".
    pub(super) fn check_binding_element_accessibility(
        &mut self,
        file: FileId,
        pattern: PatId,
        element: PatId,
    ) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // "Missing array binding elements have no name"
        if matches!(hir[element].kind, PatKind::Missing) {
            return;
        }
        let parent_type = self.type_for_binding_element_parent(file, element, pattern);
        // `PropertyNameOrName`, if that isn't a pattern, and its `getLiteralTypeFromPropertyName`.
        let own_name = match hir[element].kind {
            PatKind::Ident(name) => Some((self.string_literal(name, false), hir[element].pos)),
            _ => None,
        };
        let name = match bound.pat_parent[element.idx()] {
            PatParent::Prop(_, p) if hir[p].key_pos != hir[element].pos => self
                .literal_type_from_property_name(file, hir[p].key, hir[p].name_kind, hir[p].key_pos)
                .map(|key| (key, hir[p].key_pos)),
            _ => own_name,
        };
        let Some((expr_type, at_name)) = name else {
            return;
        };
        let Some(name_text) = self.property_name_of_type(expr_type) else {
            return;
        };
        let Some((property, _)) = self.get_property_of_type(parent_type, name_text) else {
            return;
        };
        let initializer = bound.pat_parent[pattern.idx()].initializer(hir);
        let is_super = initializer.is_some() && matches!(hir[initializer].kind, ExprKind::Super);
        // `GetRootDeclaration`: the location the access is checked from.
        let at = match bound.pat_parent[root_pattern(bound, pattern).idx()] {
            PatParent::Var(d) => Parent::VarInit(d),
            PatParent::Param(param) => Parent::ParamDefault(param),
            _ => return,
        };
        if property.flags.contains(PropFlags::PRIVATE) && self.may_mark_property(property) {
            self.mark_property_as_referenced(file, parent_type, name_text, None, None);
        }
        let error_node = |c: &Self| (file, at_name, c.end_of_name_at(file, at_name));
        let binding_element = match bound.pat_parent[element.idx()] {
            PatParent::Prop(_, p) => hir.node(p),
            PatParent::Elem(_, e) => hir.node(e),
            _ => hir.parent(hir.node(element)),
        };
        self.check_property_accessibility_at_location(
            file,
            binding_element,
            at,
            PropertyAccess {
                is_super,
                writing: false,
            },
            parent_type,
            name_text,
            Some(&error_node),
        );
    }

    /// The symbol that `cloneTypeAsModuleType` creates for `import * as ns` has a `typeOnlyExportStarMap` of its own. It's empty,
    /// so a lookup finds what `export type *` exports, until a type reference like `ns.T` calls `getExportsOfModule`. Here only
    /// the error of an access in that file follows this order. A type that did would depend on unrelated statements, which
    /// neither other tasks nor an incremental check look at.
    #[inline(never)]
    pub(super) fn check_access_to_module_clone(
        &mut self,
        file: FileId,
        access: ExprId,
        containing: TypeId,
        name: Atom,
    ) {
        let TypeData::Anon {
            origin:
                Origin::Namespace {
                    module,
                    originating_import,
                    ..
                },
            ..
        } = *self.data(containing)
        else {
            return;
        };
        if originating_import.file != file
            || !self.files().is_type_only_star_export(module, name)
            || self.bound(file).is_in_type_query(access)
        {
            return;
        }
        let (hir, ns) = (self.hir(file), self.files().symbol(originating_import).name);
        // `checkNodeDeferred`
        let is_deferred = |&node: &Node| match hir.kind(node) {
            Kind::FunctionExpression | Kind::ArrowFunction | Kind::ClassExpression => true,
            Kind::MethodDeclaration | Kind::GetAccessor | Kind::SetAccessor => {
                hir.kind(hir.parent(node)) == Kind::ObjectLiteralExpression
            }
            _ => false,
        };
        let order = |node: Node| {
            let parent = |&it: &Node| Some(hir.parent(it)).filter(|it| it.is_some());
            let ancestors = std::iter::successors(Some(node), parent);
            (ancestors.filter(is_deferred).count(), hir.start(node))
        };
        let now = order(hir.node(access));
        let has_exports = (0..).map(TypeNodeId).zip(hir.types.iter()).any(|(id, node)| {
            matches!(node.kind, TypeNodeKind::Ref { name, .. } if name.len() > 1 && hir[name.at(0)].text == ns)
                && order(hir.node(id)) < now
        });
        if has_exports {
            let missing = NonexistentProperty {
                access,
                name,
                containing,
                is_unchecked_js: false,
            };
            self.report_nonexistent_property_later((file, hir.name_pos(access)), missing);
        }
    }

    /// The `addDeferredDiagnostic` call in `checkPropertyAccessExpressionOrQualifiedName`: printing the containing type
    /// resolves all of it, which could report a circularity that isn't one. `at` is the start of the name.
    pub(super) fn report_nonexistent_property_later(
        &mut self,
        at: (FileId, u32),
        missing: NonexistentProperty,
    ) {
        let node = (at.0, missing.access);
        if self.non_existent_properties.contains_key(&node) {
            return;
        }
        self.note_error_in(at.0);
        if self.is_reported_too_late(None, (at.0, at.1)) {
            return self.store_nothing_in_progress();
        }
        let reported = self.reported.len();
        let mut callback = Reported::bare(self.span_of_token(at.0, at.1), 2339);
        callback.deferred = Some(Deferred::NonexistentProperty(missing));
        self.add_deferred_diagnostic(callback);
        // The first callback for a node reports. If it was added while analyzing a loop, it has the types collected so
        // far, and the walk's callback with the final type reports nothing. Likewise if it was added while the type
        // arguments of a call were inferred. A callback that wasn't kept reports nothing, so the next one does.
        if self.reported.len() > reported
            && (self.is_in_flow_loop()
                || self.is_rechecking() && self.inference_contexts.len() != self.context_free_level)
        {
            self.log_reported_in_flow_loop(reported, at.0, missing.access);
            self.non_existent_properties.insert(node, false);
        }
    }

    /// `reportNonexistentProperty` for the `#b` at `at`, or for the name at `at`. Returns `None` if the node's error
    /// exists already, or if it's a suggestion that nobody reads.
    pub(super) fn nonexistent_property_error(
        &mut self,
        at: (FileId, u32),
        missing: NonexistentProperty,
    ) -> Option<Reported> {
        let (file, start) = at;
        let NonexistentProperty {
            access: e,
            name,
            containing,
            is_unchecked_js,
        } = missing;
        // `NodeCheckFlagsTypeChecked`
        if self.non_existent_properties.insert((file, e), true) == Some(true) {
            return None;
        }
        let at = self.span_of_token(file, start);
        let missing = self.declaration_name_at(file, start);
        // The static side and the promised type are queried for a `#x` by its source text, which isn't any property's
        // name.
        let is_private = self.atoms().is_private_name(name);
        // `TypeFlagsPrimitive`: `boolean`, and an enum, which is the union of its members.
        let is_enum = match self
            .parts(containing)
            .first()
            .map(|&first| self.data(first))
        {
            Some(&TypeData::EnumLit { member, .. } | &TypeData::Enum { symbol: member, .. }) => {
                self.enum_type_of_member(member) == containing
            }
            _ => false,
        };
        let mut chain = None;
        let mut subject = self.member_container_of_type(containing);
        if !is_private && !self.is_boolean(containing) && !is_enum && self.is_union(containing) {
            for &subtype in self.parts(containing) {
                if self.get_property_of_type(subtype, name).is_none()
                    && (self.members_for_index_infos(subtype))
                        .and_then(|members| self.applicable_index_info_for_name(&members, name))
                        .is_none()
                {
                    let args = [Arg::Bytes(&missing), Arg::Type(subtype)];
                    chain = Some(self.new_diagnostic_chain(None, at, 2339, &args));
                    subject = self.member_container_of_type(subtype);
                    break;
                }
            }
        }
        let container = self.reduced(containing);
        let container = self.type_to_string(container);
        let args = [Arg::Bytes(&missing), Arg::Bytes(&container)];
        let apparent = self.apparent_type(containing);
        let mut diagnostic = if !is_private && self.static_side_has(containing, name) {
            let member = cat!(container, b".", missing);
            let args = [args[0], args[1], Arg::Bytes(&member)];
            self.new_diagnostic_chain(chain, at, 2576, &args)
        } else if self.is_property_of_promised_type(containing, name) {
            let mut diagnostic = self.new_diagnostic_chain(chain, at, 2339, &args);
            diagnostic.add_related_info(self.new_diagnostic(at, 2773, &[]));
            diagnostic
        } else if let Some(lib) = self.library_with_property(apparent, name) {
            let args = [args[0], args[1], Arg::Text(lib)];
            self.new_diagnostic_chain(chain, at, 2550, &args)
        } else if let Some((suggestion, declared_at)) =
            self.suggested_symbol_for_nonexistent_property(file, e, name, apparent)
        {
            let suggested = self.name_of_unread_property(suggestion);
            let args = [args[0], args[1], Arg::Bytes(&suggested)];
            let code = if is_unchecked_js { 2568 } else { 2551 };
            let mut diagnostic = self.new_diagnostic_chain(chain, at, code, &args);
            if let Some(declared_at) = declared_at {
                let declared = self.new_diagnostic(declared_at, 2728, &[Arg::Bytes(&suggested)]);
                diagnostic.add_related_info(declared);
            }
            diagnostic
        } else {
            let chain = self.elaborate_never_intersection(chain, at, containing);
            let code = if self.container_seems_to_be_empty_dom_element(containing) {
                2812
            } else {
                2339
            };
            self.new_diagnostic_chain(chain, at, code, &args)
        };
        diagnostic.subject = subject;
        // `addErrorOrSuggestion`
        diagnostic.is_suggestion = is_unchecked_js && diagnostic.code == 2568;
        (!diagnostic.is_suggestion || self.captures_suggestions()).then_some(diagnostic)
    }

    /// `getSuggestedSymbolForNonexistentProperty` for the name in `e` and the apparent type that lacks it. Returns the
    /// suggested property and `GetErrorRangeForNode` of its `ValueDeclaration`. Inaccessible properties are skipped
    /// only for a property access expression, which the `a.b` of `typeof a.b` in a type isn't.
    fn suggested_symbol_for_nonexistent_property(
        &mut self,
        file: FileId,
        e: ExprId,
        name: Atom,
        apparent: TypeId,
    ) -> Option<(Atom, Option<(FileId, u32, u32)>)> {
        let is_access = matches!(self.hir(file).checked_kind(e), ExprKind::Dot { .. })
            && !self.bound(file).is_in_type_query(e);
        let inspected = self.reduced(apparent);
        let suggestion =
            self.spelling_suggestion_for_property(inspected, name, is_access.then_some((file, e)))?;
        Some((
            suggestion,
            self.span_of_suggested_property(inspected, suggestion),
        ))
    }

    /// `containerSeemsToBeEmptyDomElement`
    fn container_seems_to_be_empty_dom_element(&mut self, containing: TypeId) -> bool {
        // `everyContainedType`: the members of a union or an intersection.
        let contained: &[TypeId] = match self.data(containing) {
            TypeData::Union(parts) | TypeData::Intersection(parts) => &parts[..],
            _ => std::slice::from_ref(&containing),
        };
        !self.p.files.options.has_dom_lib()
            && contained.iter().all(|&m| match self.data(m) {
                // A class expression may be unnamed.
                TypeData::Ref { target, .. } if self.files().symbol(*target).name.is_some() => {
                    let name = self.atoms().bytes(self.files().symbol(*target).name);
                    matches!(name, b"EventTarget" | b"Node" | b"Element")
                        || name.starts_with(b"HTML") && name.ends_with(b"Element")
                }
                _ => false,
            })
            && self.is_empty_object_type(containing)
    }

    /// `GetPromisedTypeOfPromise`: true if the promised type of `containing` has `name`, so an `await` is missing.
    fn is_property_of_promised_type(&mut self, containing: TypeId, name: Atom) -> bool {
        // It's queried for a `#x` by its source text, which isn't any property's name.
        if self.atoms().is_private_name(name) {
            return false;
        }
        let promised = match self.is_global_ref(containing, known::Promise, 1) {
            Some(&[promised]) => Some(promised),
            _ => self.thenable_value(containing),
        };
        match promised {
            Some(promised) => {
                let promised = self.apparent_type(promised);
                self.get_property_of_type(promised, name).is_some()
            }
            None => false,
        }
    }

    /// `getSuggestedLibForNonExistentProperty`: the library version that added `name` to `apparent`. It's keyed by the
    /// type's symbol, whatever kind of type that is.
    fn library_with_property(&self, apparent: TypeId, name: Atom) -> Option<&'static str> {
        let container = match *self.data(apparent) {
            TypeData::Ref { target, .. } => target,
            TypeData::Anon {
                origin:
                    Origin::Module(s)
                    | Origin::Namespace { module: s, .. }
                    | Origin::ClassStatic(s)
                    | Origin::Function(s)
                    | Origin::EnumObject(s),
                ..
            } => s,
            _ => return None,
        };
        let container = self.files().symbol(container).name;
        if container.is_none() {
            return None;
        }
        let (container, missing) = (self.atoms().bytes(container), self.atoms().bytes(name));
        let mut types = LIBRARY_FEATURES.iter();
        let (_, features) = types.find(|(ty, _)| ty.as_bytes() == container)?;
        features
            .iter()
            .find(|(_, props)| props.iter().any(|prop| prop.as_bytes() == missing))
            .map(|&(lib, _)| lib)
    }

    /// `elaborateNeverIntersection`
    pub(super) fn elaborate_never_intersection(
        &mut self,
        chain: Option<Reported>,
        at: (FileId, u32, u32),
        ty: TypeId,
    ) -> Option<Reported> {
        if !self.is_intersection(ty) || !self.is_never_intersection(ty) {
            return chain;
        }
        let Some((code, prop)) = self.why_never_intersection(ty) else {
            return chain;
        };
        let type_text = self.type_to_string_without_reduction(ty);
        let args = [Arg::Bytes(&type_text), Arg::Prop(prop)];
        Some(self.new_diagnostic_chain(chain, at, code, &args))
    }

    /// The classes enclosing `e`, innermost first.
    pub(super) fn enclosing_classes(
        &self,
        file: FileId,
        e: ExprId,
    ) -> impl Iterator<Item = ClassId> {
        let hir = self.hir(file);
        Self::classes_from(hir, hir.get_containing_class(hir.node(e)))
    }

    /// `class`, then `GetContainingClass` applied repeatedly.
    fn classes_from(hir: &File, class: Node) -> impl Iterator<Item = ClassId> {
        let next = |&class: &Node| Some(hir.get_containing_class(class)).filter(|it| it.is_some());
        std::iter::successors(Some(class).filter(|it| it.is_some()), next)
            .map(|class| hir.class_of(class))
    }

    /// FOR SPEED. The first of `enclosing_classes_of_parent`, if `parent` is an expression in the
    /// body of one of its methods, or in function expressions there.
    fn class_of_method_around(&self, file: FileId, parent: Parent) -> Option<Sym> {
        let Parent::Expr(mut inside) = parent else {
            return None;
        };
        loop {
            let function = self.function_directly_around(file, inside)?;
            match self.bound(file).fns[function.idx()].owner {
                FnOwner::Expr(owner) => inside = owner,
                _ => {
                    let class = self.class_of_member_fn(file, function)?;
                    return Some(self.class_sym(file, class));
                }
            }
        }
    }

    /// Same as `enclosing_classes`, for a direct child of `parent`. `Parent::Expr(e)` represents `e` itself, so only
    /// what encloses it counts.
    pub(super) fn enclosing_classes_of_parent(
        &self,
        file: FileId,
        parent: Parent,
    ) -> impl Iterator<Item = ClassId> {
        let hir = self.hir(file);
        let innermost = match parent {
            Parent::Expr(e) => hir.get_containing_class(hir.node(e)),
            _ => hir.find_ancestor(hir.node(parent), |n| hir.kind(n).is_class_like()),
        };
        Self::classes_from(hir, innermost)
    }

    /// `lookupSymbolForPrivateIdentifierDeclaration`: the class enclosing the `a.#b` at `e` that declares `#b`, and the
    /// declaration. Instance members take precedence.
    pub(super) fn lookup_symbol_for_private_identifier_declaration(
        &self,
        file: FileId,
        e: ExprId,
        name: Atom,
    ) -> Option<(ClassId, MemberId)> {
        let hir = self.hir(file);
        let &class = self.bound(file).private_class.get(&e)?;
        const FEW_MEMBERS: usize = 32;
        if hir[class].members.len() > FEW_MEMBERS {
            return Some((class, self.private_member(file, class, name)?));
        }
        let declared = |side: ClassSide| {
            hir[class].members.iter().find(|&m| {
                hir[m].key == PropKey::Private(name) && ClassSide::of(hir[m].flags) == side
            })
        };
        Some((
            class,
            declared(ClassSide::Instance).or_else(|| declared(ClassSide::Static))?,
        ))
    }

    /// The member of `class` that `this.#name` refers to.
    fn private_member(&self, file: FileId, class: ClassId, name: Atom) -> Option<MemberId> {
        let mut known = self.private_members.borrow_mut();
        if known.0 != Some((file, class)) {
            let hir = self.hir(file);
            known.0 = Some((file, class));
            known.1.clear();
            for side in [ClassSide::Static, ClassSide::Instance] {
                for m in hir[class].members.iter().rev() {
                    if let PropKey::Private(name) = hir[m].key
                        && ClassSide::of(hir[m].flags) == side
                    {
                        known.1.insert(name, m);
                    }
                }
            }
        }
        known.1.get(&name).copied()
    }

    /// The class that declares the first property of `ty` whose private name has the same source text as `name`.
    fn class_of_private_property(&mut self, ty: TypeId, name: Atom) -> Option<(FileId, ClassId)> {
        let ty = self.apparent_type(ty);
        if let TypeData::Union(parts) = self.data(ty) {
            // A property common to all members is declared by a single class.
            let first = self.class_of_private_property(*parts.first()?, name)?;
            return parts[1..]
                .iter()
                .all(|&p| self.class_of_private_property(p, name) == Some(first))
                .then_some(first);
        }
        let atoms = &self.atoms();
        let source_name = written_name(atoms.bytes(name));
        let members = self.members(ty)?;
        for prop in &members.shape().props {
            if written_name(atoms.bytes(prop.name)) != source_name {
                continue;
            }
            let Some((file, Decl::Member(m))) = self.value_declaration_of_prop(prop) else {
                continue;
            };
            let MemberOwner::Class(c) = self.bound(file).member_owner[m.idx()] else {
                continue;
            };
            let member = &self.hir(file)[m];
            // Static private members aren't inherited.
            let is_inherited_static = member.flags.contains(Flags::STATIC)
                && !matches!(self.data(ty), TypeData::Anon { origin: Origin::ClassStatic(sym), .. } if *sym == self.class_sym(file, c));
            if matches!(member.key, PropKey::Private(_)) && !is_inherited_static {
                return Some((file, c));
            }
        }
        None
    }

    /// `checkPrivateIdentifierPropertyAccess` for the `a.#b` at `e`, whose name is at `start`. `lexical` is the result
    /// of `lookup_symbol_for_private_identifier_declaration`.
    pub(super) fn check_private_identifier_property_access(
        &mut self,
        file: FileId,
        e: ExprId,
        left: TypeId,
        name: Atom,
        start: u32,
        lexical: Option<(ClassId, MemberId)>,
    ) -> bool {
        let Some((declared_in, type_class)) = self.class_of_private_property(left, name) else {
            return false;
        };
        let hir = self.hir(file);
        let at = self.span_of_token(file, start);
        let diag_name = self.declaration_name_at(file, start);
        // `FindAncestor(lexicalClass, n == typeClass)`
        if let Some((lexical_class, shadowing)) = lexical
            && declared_in == file
            && self
                .classes_enclosing_private_name(file, e)
                .skip_while(|&class| class != lexical_class)
                .any(|class| class == type_class)
        {
            // Private names with the same source text get a distinct name per class.
            let atoms = &self.atoms();
            let source_name = written_name(atoms.bytes(name));
            let suggestion = hir[type_class].members.iter().find(|&m| {
                matches!(hir[m].key, PropKey::Private(key) if written_name(atoms.bytes(key)) == source_name)
            });
            let args = [Arg::Bytes(&diag_name)];
            let shadowing = self.span_of_token(file, hir[shadowing].name_pos);
            let shadowing = self.new_diagnostic(shadowing, 18017, &args);
            let suggestion = suggestion.map(|m| self.span_of_token(file, hir[m].name_pos));
            let suggestion = suggestion
                .map(|declaration_span| self.new_diagnostic(declaration_span, 18018, &args));
            let diagnostic = self.error_at(at, 18014, &[args[0], Arg::Type(left)]);
            diagnostic.add_related_info(shadowing);
            if let Some(suggestion) = suggestion {
                diagnostic.add_related_info(suggestion);
            }
            return true;
        }
        let class = self.class_sym(declared_in, type_class);
        let args = [Arg::Bytes(&diag_name), Arg::Sym(class)];
        if lexical.is_none() {
            self.early_error_at(at, 18013, &args);
        } else {
            self.error_at(at, 18013, &args);
        }
        true
    }
    /// `getContainingClassExcludingClassDecorators`, then `GetContainingClass` applied repeatedly: the classes in which
    /// the private name of `e`, an `a.#b`, is resolved.
    pub(super) fn classes_enclosing_private_name(
        &self,
        file: FileId,
        e: ExprId,
    ) -> impl Iterator<Item = ClassId> {
        let hir = self.hir(file);
        Self::classes_from(
            hir,
            hir.get_containing_class_excluding_class_decorators(hir.node(e)),
        )
    }

    /// `IsWriteAccess`
    pub(super) fn is_write_access(&self, file: FileId, e: ExprId) -> bool {
        self.bound(file).is_write_access(self.hir(file), e)
    }

    /// `getDeclarationModifierFlagsFromSymbolEx`: the setter's modifiers for a write access, otherwise the getter's,
    /// otherwise the value declaration's.
    pub(super) fn get_declaration_modifier_flags_from_symbol_ex(
        &mut self,
        prop: &Prop,
        writing: bool,
    ) -> Flags {
        match (Self::value_declaration(prop), &prop.source) {
            (_, &PropSource::Intersected(of, ref parts)) => {
                // `propSet`, without the types of index signatures.
                let is_property = |part: &&Prop| !part.flags.contains(PropFlags::WRITE_PARTIAL);
                let parts: SmallVec<[&Prop; 4]> = parts.iter().filter(is_property).collect();
                self.modifier_flags_of_synthetic_property(of, &parts, writing)
            }
            (Some(&PropSource::Symbol(sym)), _) => {
                let files = self.files();
                let (symbol_flags, value_declaration) = if files.symbol(sym).name == known::computed
                {
                    let (flags, declaration, _) = self.merged_symbol_of_property(sym);
                    (flags, declaration)
                } else {
                    (files.flags(sym), files.value_declaration(sym))
                };
                let flags = match value_declaration {
                    // Only accessors need the declaration list, because the accessor in use determines the flags.
                    Some((f, declaration @ (Decl::Member(_) | Decl::ParameterProperty(_))))
                        if symbol_flags.intersects(SymFlags::ACCESSOR) =>
                    {
                        let declared = self.members_of_symbol(sym);
                        let accessor_of_kind = |kind: MemberKind| {
                            (declared.iter().copied()).find(|&(f, m)| self.hir(f)[m].kind == kind)
                        };
                        let setter = accessor_of_kind(MemberKind::Setter).filter(|_| writing);
                        let accessor = setter.or_else(|| accessor_of_kind(MemberKind::Getter));
                        match (accessor, declaration) {
                            (Some((f, m)), _) => self.hir(f)[m].flags,
                            (None, Decl::ParameterProperty(p)) => self.hir(f)[p].flags,
                            (None, Decl::Member(m)) => self.hir(f)[m].flags,
                            _ => Flags::empty(),
                        }
                    }
                    Some((f, Decl::ParameterProperty(p))) => self.hir(f)[p].flags,
                    Some((f, Decl::Member(m))) => self.hir(f)[m].flags,
                    // JSDoc modifiers of the first assignment.
                    Some((f, Decl::ThisProperty(first) | Decl::Expando(first))) => {
                        self.hir(f).jsdoc_modifiers_of(first)
                    }
                    _ => return Flags::empty(),
                };
                // Accessibility modifiers only apply to class members.
                let accessibility = Flags::PRIVATE | Flags::PROTECTED | Flags::PUBLIC;
                if flags.intersects(accessibility) && self.declaring_class_of_symbol(sym).is_none()
                {
                    flags.difference(accessibility)
                } else {
                    flags
                }
            }
            _ => Flags::empty(),
        }
    }

    /// `getDeclarationModifierFlagsFromSymbolEx` under `CheckFlagsSynthetic`, for the property that
    /// `createUnionOrIntersectionProperty` combines from `parts`. It's as accessible as the most accessible of them,
    /// except that a union's property is only as writable as the least writable of them, unless they have a declaration
    /// in common. Static if one is.
    fn modifier_flags_of_synthetic_property(
        &mut self,
        containing: TypeId,
        parts: &[&Prop],
        writing: bool,
    ) -> Flags {
        let (mut some, mut is_public) = (Flags::empty(), false);
        for part in parts {
            let modifiers = self.get_declaration_modifier_flags_from_symbol_ex(part, writing);
            some |= modifiers;
            is_public |= !modifiers.intersects(Flags::PRIVATE | Flags::PROTECTED);
        }
        let by_reach = [Flags::PROTECTED, Flags::PRIVATE];
        let access = if writing
            && self.is_union(containing)
            && some.intersects(Flags::PRIVATE | Flags::PROTECTED)
            && !(parts.len() > 1 && Self::has_common_declaration(parts, self.arena))
        {
            by_reach.into_iter().rfind(|&access| some.contains(access))
        } else if is_public {
            None
        } else {
            by_reach.into_iter().find(|&access| some.contains(access))
        };
        access.unwrap_or_default() | (some & Flags::STATIC)
    }

    /// `getPropertyOfObjectType`
    pub(super) fn get_property_of_object_type(
        &mut self,
        ty: TypeId,
        name: Atom,
    ) -> Option<(&'p Prop<'p>, MapperId)> {
        if self.flags(ty) & tf::OBJECT == 0 {
            return None;
        }
        self.prop_ref(ty, name)
    }

    /// `checkPropertyAccessibility` for the `a.b` at `e`, whose name is at `name_pos`.
    pub(super) fn check_property_accessibility(
        &mut self,
        file: FileId,
        e: ExprId,
        is_super: bool,
        containing: TypeId,
        name: Atom,
        name_pos: u32,
    ) {
        let (at, writing) = (Parent::Expr(e), self.is_write_access(file, e));
        let error_node = |c: &Self| c.span_of_right(file, name, name_pos);
        self.check_property_accessibility_at_location(
            file,
            self.hir(file).node(e),
            at,
            PropertyAccess { is_super, writing },
            containing,
            name,
            Some(&error_node),
        );
    }

    /// True if the property `name` of the union `containing` has been made of a property of each member, none of which
    /// `MAY_BE_OUT_OF_REACH`. Each `x.m()` behind n assignments of n classes to `x` would look `m` up in all of them again.
    fn has_union_property_within_reach(&self, containing: TypeId, name: Atom) -> bool {
        let key = (containing, name);
        let Some(Some(holder)) = self.p.union_properties.get(&self.task, &key) else {
            return false;
        };
        let TypeData::Synth(shape) = self.data(holder) else {
            return false;
        };
        let Some(PropSource::Intersected(whole, parts)) = shape.props.first().map(|it| &it.source)
        else {
            return false;
        };
        *whole == containing
            && parts.len() == self.parts(containing).len()
            && parts.iter().all(|part| {
                !matches!(part.source, PropSource::Intersected(..))
                    && !part.flags.intersects(PropFlags::MAY_BE_OUT_OF_REACH)
            })
    }

    /// `checkPropertyAccessibilityAtLocation` for the property `name` of `containing`, accessed at `location`, inside
    /// the node that `at` represents (`Parent::Expr(e)` means by `e` itself). `error_node` returns the error position
    /// and is only called if there's an error.
    pub(super) fn check_property_accessibility_at_location(
        &mut self,
        file: FileId,
        location: Node,
        at: Parent,
        access: PropertyAccess,
        containing: TypeId,
        name: Atom,
        error_node: Option<&dyn Fn(&Self) -> (FileId, u32, u32)>,
    ) -> bool {
        let PropertyAccess { is_super, writing } = access;
        if !is_super && self.has_union_property_within_reach(containing, name) {
            return true;
        }
        // `forEachProperty`: a property of a union or an intersection is composed of the members' properties.
        let mut parts: SmallVec<[&Prop; 4]> = SmallVec::new();
        // The properties of the members themselves. An intersection inside a union contributes a single property.
        let mut constituents: SmallVec<[&Prop; 4]> = SmallVec::new();
        // `getPropertyOfType`, where the caller has the property from, looks in the reduced apparent type. For a
        // pattern, `containing` is the destructured type as it is.
        let reduced = self.reduced_apparent_type(containing);
        for &member in self.parts(reduced) {
            let member = self.apparent_type(member);
            let Some((prop, _)) = self.prop_ref(member, name) else {
                // `propSet` has the properties of the other members.
                if self.has_index_signature_for_missing(member, name) {
                    continue;
                }
                return true;
            };
            constituents.push(prop);
            super::relate::for_each_property(prop, &mut |p| parts.push(p));
        }
        let Some(&first) = parts.first() else {
            return true;
        };
        // Every `a.b` reaches this point. `PropFlags` has the modifiers of the declaration that represents a property.
        if !is_super && !(parts.iter()).any(|p| p.flags.intersects(PropFlags::MAY_BE_OUT_OF_REACH))
        {
            return true;
        }
        let hidden = Flags::PRIVATE | Flags::PROTECTED;
        // If those that have a declaration share it, its parent is used. If they all do, so are its modifiers.
        let declared = Self::prop_with_shared_value_declaration(constituents.iter().copied());
        let is_declared_once = parts.len() == 1 || declared.is_some();
        let first = declared.unwrap_or(first);
        let is_declared = |prop: &&Prop| Self::value_declaration(prop).is_some();
        let flags = if is_declared_once && constituents.iter().all(is_declared) {
            self.get_declaration_modifier_flags_from_symbol_ex(first, writing)
        } else {
            self.modifier_flags_of_synthetic_property(reduced, &constituents, writing)
        };
        let is_static = flags.contains(Flags::STATIC);
        if is_super {
            if flags.contains(Flags::ABSTRACT) {
                let class = self
                    .declaring_class(first)
                    .map(|class| self.declared_type(class));
                return self.report_inaccessible(error_node, 2513, first, class.as_slice());
            }
            // `isClassInstanceProperty`: a field is set on the instance and doesn't exist on the parent's prototype. An
            // `accessor` does.
            let is_field = |&(f, m): &(FileId, MemberId)| {
                let member = &self.hir(f)[m];
                member.kind == MemberKind::Property
                    && !member.flags.contains(Flags::ACCESSOR)
                    && matches!(self.bound(f).member_owner[m.idx()], MemberOwner::Class(_))
            };
            // In JavaScript, so is a property declared by `this.name = value`.
            let is_assigned_field = |f: FileId, e: ExprId| {
                crate::bind::assignment_declaration_kind(self.hir(f), e)
                    == crate::bind::JsDeclarationKind::ThisProperty
            };
            if !is_static
                && parts.iter().any(|p| match &p.source {
                    PropSource::Symbol(sym) => {
                        (self.files().decls_of(*sym).iter()).any(|&(f, decl)| match decl {
                            Decl::Member(m) => is_field(&(f, m)),
                            Decl::Expando(e) | Decl::ThisProperty(e) => is_assigned_field(f, e),
                            _ => false,
                        })
                    }
                    _ => false,
                })
            {
                return self.report_inaccessible(error_node, 2855, first, &[]);
            }
        }
        let hir = self.hir(file);
        // "Referencing abstract properties within their own constructors is not allowed"
        if flags.contains(Flags::ABSTRACT)
            // `symbolHasNonMethodDeclaration`
            && !first.flags.contains(PropFlags::METHOD)
            && (hir.is_this_property(location)
                || is_this_initialized_object_binding_expression(hir, location)
                || hir.kind(hir.parent(location)) == Kind::ObjectBindingPattern
                    && is_this_initialized_declaration(hir, hir.parent(hir.parent(location))))
            && let Some(class) = self.declaring_class(first)
            && is_node_used_during_class_initialization(hir, location)
        {
            if let Some(error_node) = error_node {
                self.error_at(error_node(self), 2715, &[Arg::Prop(first), Arg::Sym(class)]);
            }
            return false;
        }
        if !flags.intersects(hidden) {
            return true;
        }
        // For `a.b` the caller passes `getApparentType`. For a pattern it passes the destructured
        // type. If an intersection has members with a `this` type, its apparent type is a new
        // intersection without an alias, but `apparent_type` returns the original intersection.
        let is_apparent_type =
            matches!(at, Parent::Expr(e) if e.is_some() && hir.node(e) == location);
        // `getDeclaringClass`: a property synthesized from several declarations has no parent.
        let declaring_class = self.declaring_class(first).filter(|_| is_declared_once);
        let declaring_class_or_containing_type = |c: &mut Self| match declaring_class {
            Some(class) => c.declared_type(class),
            None if is_apparent_type => c.apparent_type_of_intersection(containing),
            None => containing,
        };
        if flags.contains(Flags::PRIVATE) {
            if declaring_class.is_some() && declaring_class == self.class_of_method_around(file, at)
            {
                return true;
            }
            let mut enclosing = self.enclosing_classes_of_parent(file, at);
            if declaring_class
                .is_some_and(|declaring| enclosing.any(|c| self.class_sym(file, c) == declaring))
            {
                return true;
            }
            drop(enclosing);
            let class = declaring_class_or_containing_type(self);
            return self.report_inaccessible(error_node, 2341, first, &[class]);
        }
        if is_super {
            return true;
        }
        let enclosing: SmallVec<[Sym; 4]> = (self.enclosing_classes_of_parent(file, at))
            .map(|c| self.class_sym(file, c))
            .collect();
        // `isClassDerivedFromDeclaringClasses`: the classes that declare the protected ones among `parts`.
        let mut declaring: Vec<Sym> = Vec::new();
        for part in &parts {
            if self
                .get_declaration_modifier_flags_from_symbol_ex(part, writing)
                .contains(Flags::PROTECTED)
            {
                let Some(class) = self.declaring_class(part) else {
                    return true;
                };
                declaring.push(class);
            }
        }
        // The innermost enclosing class that is, or derives from, each of `declaring`.
        let mut enclosing_class = None;
        for class in enclosing {
            let declared_type = self.declared_type(class);
            if declaring.iter().all(|&d| self.has_base(declared_type, d)) {
                enclosing_class = Some(class);
                break;
            }
        }
        // `getEnclosingClassFromThisParameter`: it's also enough if the function's `this` type, declared or contextual,
        // is an instance of such a class.
        if enclosing_class.is_none()
            && !is_static
            && let Some(Ok(func)) = self.this_container_from(file, at)
        {
            let sig = self.sig_of_fn(file, func);
            let this = match self.sig_this_type(sig) {
                // The constraint, if the declared type is a type parameter.
                Some(declared_this)
                    if matches!(self.data(declared_this), TypeData::TypeParam(..)) =>
                {
                    self.constraint_of_type_param(declared_this)
                }
                Some(declared_this) => Some(declared_this),
                // `getContextualThisParameterType`
                None => match self.bound(file).fns[func.idx()].owner {
                    FnOwner::Expr(owner) => self.contextual_this_parameter_type(file, func, owner),
                    _ => None,
                },
            };
            if let Some(this) = this
                && let TypeData::Ref { target, .. } = *self.data(this)
                && declaring.iter().all(|&d| self.has_base(this, d))
            {
                enclosing_class = Some(target);
            }
        }
        let Some(enclosing_class) = enclosing_class else {
            let class = declaring_class_or_containing_type(self);
            return self.report_inaccessible(error_node, 2445, first, &[class]);
        };
        if is_static {
            return true;
        }
        // Access is also allowed only through an instance of that class, and a union isn't one
        // (`hasBaseType`). `this is X` narrows `this` to `this & X`, whose apparent type is the
        // intersection of the class and `X`.
        let through = if self.is_deferred(containing) {
            self.base_constraint(containing)
        } else if is_apparent_type {
            self.apparent_type_of_intersection(containing)
        } else {
            containing
        };
        if self.has_base(through, enclosing_class) {
            return true;
        }
        let class = self.declared_type(enclosing_class);
        self.report_inaccessible(error_node, 2446, first, &[class, through])
    }

    /// `if errorNode != nil { c.error_at(errorNode, .., c.symbolToString(prop), ..) }; return false`
    fn report_inaccessible(
        &mut self,
        error_node: Option<&dyn Fn(&Self) -> (FileId, u32, u32)>,
        code: u32,
        prop: &Prop,
        types: &[TypeId],
    ) -> bool {
        if let Some(error_node) = error_node {
            let mut args: SmallVec<[Arg; 3]> = smallvec::smallvec![Arg::Prop(prop)];
            args.extend(types.iter().map(|&ty| Arg::Type(ty)));
            self.error_at(error_node(self), code, &args);
        }
        false
    }
}

/// `isThisInitializedObjectBindingExpression`
fn is_this_initialized_object_binding_expression(hir: &File, node: Node) -> bool {
    matches!(
        hir.kind(node),
        Kind::ShorthandPropertyAssignment | Kind::PropertyAssignment
    ) && matches!(hir.data(hir.parent(hir.parent(node))), NodeData::Expr(e)
        if matches!(hir[e].kind, ExprKind::Assign { op: None, value, .. }
            if hir.kind(hir.child(value)) == Kind::ThisKeyword))
}

/// `isThisInitializedDeclaration`
fn is_this_initialized_declaration(hir: &File, node: Node) -> bool {
    hir.kind(node) == Kind::VariableDeclaration
        && hir.kind(hir.initializer(node)) == Kind::ThisKeyword
}

/// `isNodeUsedDuringClassInitialization`
fn is_node_used_during_class_initialization(hir: &File, node: Node) -> bool {
    use std::ops::ControlFlow;
    let found = hir.find_ancestor_or_quit(node, |element| {
        let kind = hir.kind(element);
        let has_body = || !matches!(hir[hir.function_of(element)].body, FnBody::None);
        if kind == Kind::Constructor && has_body() || kind == Kind::PropertyDeclaration {
            ControlFlow::Break(true)
        } else if kind.is_class_like() || kind.is_function_like_declaration() {
            ControlFlow::Break(false)
        } else {
            ControlFlow::Continue(())
        }
    });
    found.is_some()
}

/// True if a `PrivateIdentifier` starts at `pos` and its `node.Text()` is `#constructor`.
fn is_private_constructor_name(text: &[u8], pos: u32) -> bool {
    text.get(pos as usize) == Some(&b'#')
        && *super::spans::unescaped_identifier(word_at(text, pos as usize + 1)) == *b"constructor"
}
