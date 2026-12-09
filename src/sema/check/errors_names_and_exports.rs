//! Property names, names in namespaces, and type-only names used as values: 2464, 2694 2713 2724 2749, 1361 1362.
//!
//! Mirrors `checkComputedPropertyName`, `resolveQualifiedName`, `getTypeOnlyAliasDeclarationEx` and the end of
//! `onSuccessfullyResolvedSymbol` in TypeScript 7.0.2's checker.go, and `IsValidTypeOnlyAliasUseSite` in its
//! ast/utilities.go. Also has the position where `declareSymbolEx` in its binder.go reports a conflicting default
//! export or `export =`.

use super::enclosing_declaration::Enclosing;
use super::errors::{SpellingSuggestion, get_spelling_suggestion_for_name, is_close};
use super::*;
use crate::bind::{Parent, PatParent, ScopeId, SymbolId};

impl Checker<'_, '_> {
    pub(super) fn check_names_and_exports(&mut self, file: FileId) {
        self.check_computed_names(file);
        self.check_type_only_names_used_as_values(file);
    }

    /// `checkComputedPropertyName`
    fn check_computed_names(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let unchecked = self.unchecked_jsdoc_types(file);
        let mut keys: Vec<(ExprId, u32)> = Vec::new();
        keys.extend(hir.props.iter().filter_map(|p| match p.key {
            PropKey::Computed(e) => Some((e, p.pos)),
            _ => None,
        }));
        keys.extend(hir.members.iter().filter_map(|m| match m.key {
            PropKey::Computed(e) => Some((e, m.name_pos)),
            _ => None,
        }));
        keys.extend(hir.pat_props.iter().filter_map(|p| match p.key {
            PropKey::Computed(e) => Some((e, p.key_pos)),
            _ => None,
        }));
        for (e, start) in keys {
            if bound.is_unchecked(e.idx())
                || unchecked.contain(start)
                || self.cached_by_emit.contains(&e)
                || self.is_never_checked(start)
                || self.is_computed_name_never_checked(file, e)
            {
                continue;
            }
            let ty = self.type_of_expr(file, e);
            if self.is_any(ty) {
                continue;
            }
            // `TypeFlagsNullable`: every kind of `undefined` and `null`, widening or declared.
            let is_nullable = ty.is_null() || ty.is_undefined();
            let expected = self.union(&[TypeId::STRING, TypeId::NUMBER, TypeId::SYMBOL]);
            if is_nullable || !self.is_assignable(ty, expected) {
                self.error_at((file, start, self.end_of_name_at(file, start)), 2464, &[]);
            }
        }
    }

    /// `resolveQualifiedName`: each name after the first must be an export of the symbol the preceding names resolve
    /// to.
    pub(super) fn check_qualified_name(
        &mut self,
        file: FileId,
        scope: ScopeId,
        names: Span<NameId>,
        meaning: SymFlags,
    ) {
        let (files, hir) = (self.files(), self.hir(file));
        let first = hir[names.at(0)].text;
        let Some(mut namespace) = files.resolve_name(file, scope, first, SymFlags::NAMESPACE)
        else {
            return;
        };
        for (i, right) in names.iter().enumerate().skip(1) {
            let name = hir[right].text;
            // `NodeIsMissing(right)`: the parser has reported the missing name.
            if name == known::empty {
                return;
            }
            // The loop at the end of `resolveEntityName`: an alias that's merged with a namespace isn't resolved
            // further.
            let Some(resolved) =
                files.resolve_alias_as_with(namespace, SymFlags::NAMESPACE, &mut &mut *self)
            else {
                return;
            };
            // A local symbol has none of the exports of its `exportSymbol`, whose meanings count where it is found.
            if !files
                .flags(resolved)
                .intersects(SymFlags::NAMESPACE | SymFlags::EXPORT_VALUE)
            {
                return;
            }
            let is_last = i + 1 == names.len();
            let expected = if is_last {
                meaning
            } else {
                SymFlags::NAMESPACE
            };
            let text = self.atoms().bytes(name);
            let exported = files.namespace_member(resolved, name);
            // `getSymbol`: an alias is matched by its target's meaning.
            let found = self.get_symbol(exported, expected).or_else(|| {
                // The alias target's exports come second. `resolveAlias` stops at the first symbol that has its own
                // meaning.
                if !files.flags(resolved).contains(SymFlags::ALIAS) {
                    return None;
                }
                // The target of a circular alias is `unknownSymbol`, which has no exports.
                let links = files.alias_links(resolved);
                let target = links.immediate_target.filter(|_| !links.is_circular)?;
                let target = files.resolve_alias_as(
                    files.canonical(target),
                    SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE,
                )?;
                files
                    .namespace_member(target, name)
                    .filter(|&m| files.means(m, expected))
            });
            if let Some(member) = found {
                namespace = member;
                continue;
            }
            // `getSuggestedSymbolForNonexistentModule`: an enum member, `export default 1` and `export =` are never
            // suggested.
            let exports = if files.flags(resolved).intersects(SymFlags::MODULE) {
                files.exports_of_module(resolved).to_vec()
            } else {
                files.exports(resolved)
            };
            let is_candidate = |&(other, sym): &(Atom, Sym)| {
                other != known::export_equals
                    && files.flags(sym).intersects(SymFlags::MODULE_MEMBER)
                    && is_close(text, self.atoms().bytes(other))
            };
            let is_misspelt = exports.iter().any(is_candidate);
            if is_misspelt {
                {
                    let candidates = exports.iter().filter(|&candidate| is_candidate(candidate));
                    let candidates = candidates.map(|&(other, sym)| {
                        (self.atoms().bytes(other), SpellingSuggestion::Symbol(sym))
                    });
                    let suggested = get_spelling_suggestion_for_name(files, text, candidates);
                    let arg0 = fully_qualified_name(self, resolved, None);
                    let declaration_name = self.declaration_name_to_string(file, hir.node(right));
                    let arg2 = match suggested {
                        Some(SpellingSuggestion::Symbol(sym)) => Arg::Sym(sym),
                        _ => Arg::Bytes(b""),
                    };
                    let args = [Arg::Bytes(&arg0), Arg::Bytes(&declaration_name), arg2];
                    let subject = self.member_container(resolved);
                    self.error(file, right, 2724, &args).subject = subject;
                }
                return;
            }
            // After `implements`, and after an interface's `extends`, the names form a property access, not a
            // `QualifiedName`.
            if hir.kind(hir.node(names)) == Kind::QualifiedName {
                if expected.intersects(SymFlags::TYPE) {
                    let texts: smallvec::SmallVec<[Atom; 8]> = hir.texts(names).collect();
                    match self.is_qualified_name_a_value(file, scope, &texts) {
                        Some(true) => {
                            // `getContainingQualifiedNameNode`: all of the names. `entityNameToString`
                            let name_texts: Vec<Vec<u8>> = (names.iter())
                                .map(|n| self.declaration_name_to_string(file, hir.node(n)))
                                .collect();
                            self.error(file, names, 2749, &[Arg::Bytes(&name_texts.join(&b'.'))]);
                            return;
                        }
                        Some(false) => {}
                        None => return,
                    }
                }
                // A type where a namespace is expected: the name after it is the one that can't be accessed.
                if !is_last
                    && let Some(exported) = exported.filter(|&m| files.means(m, SymFlags::TYPE))
                {
                    let after = names.at(i + 1);
                    let args = [Arg::Sym(exported), Arg::Atom(hir[after].text)];
                    self.error(file, after, 2713, &args);
                    return;
                }
            }
            let arg0 = fully_qualified_name(self, resolved, None);
            let declaration_name = self.declaration_name_to_string(file, hir.node(right));
            let args = [Arg::Bytes(&arg0), Arg::Bytes(&declaration_name)];
            let subject = self.member_container(resolved);
            self.error(file, right, 2694, &args).subject = subject;
            return;
        }
    }

    /// `DeclarationNameToString`
    pub(super) fn declaration_name_to_string(&self, file: FileId, name: Node) -> Vec<u8> {
        let hir = self.hir(file);
        // `name.Pos() == name.End()`
        if name.is_none() || hir.is_missing(name) {
            return b"(Missing)".to_vec();
        }
        let (start, end) = (hir.start(name), self.end_of_node(file, name));
        let start = super::spans::start_of_error_range(hir, start, end);
        let raw_text = self.source_text(file, start, end);
        // The default library's text isn't stored.
        match hir.text(name) {
            text if raw_text.is_empty() && text.is_some() => self.atoms().bytes(text).to_vec(),
            _ => raw_text,
        }
    }

    /// `tryGetQualifiedNameAsValue`: true if all of `a.b.c`, read as an expression, resolves. `None` if undetermined.
    fn is_qualified_name_a_value(
        &mut self,
        file: FileId,
        scope: ScopeId,
        names: &[Atom],
    ) -> Option<bool> {
        let Some(first) = self
            .files()
            .resolve_name(file, scope, names[0], SymFlags::VALUE)
        else {
            return Some(false);
        };
        let mut ty = self.type_of_symbol(first);
        for &name in &names[1..] {
            let Some((prop, mapper)) = self.get_property_of_type(ty, name) else {
                return Some(false);
            };
            ty = self.type_of_prop(prop, mapper);
        }
        Some(true)
    }

    /// `isGlobalSourceFile(GetDeclarationContainer(symbol.Declarations[0]))`
    pub(super) fn is_first_declared_in_global_source_file(&self, sym: Sym) -> bool {
        let files = self.files();
        files
            .decls_of(sym)
            .first()
            .is_some_and(|&(file, declaration)| {
                let hir = files.hir(file);
                !files.module(file).is_module()
                    && hir.kind(hir.get_declaration_container(hir.node(declaration)))
                        == Kind::SourceFile
            })
    }

    /// The position where `declareSymbolEx` reports a conflict for the statement `s`, an `export default e` or `export
    /// = e`: the start of `GetNameOfDeclaration(node)`, or of the node if it has no name.
    pub(super) fn export_assignment_name_start(&self, file: FileId, s: StmtId) -> u32 {
        let hir = self.hir(file);
        // `GetNonAssignedNameOfDeclaration`: an Identifier is the declaration's name. Any other expression leaves it
        // without one.
        match hir[s].kind {
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) if !is_parenthesized(hir, e) => {
                match hir[e].kind {
                    ExprKind::Ident(_) => hir[e].pos,
                    // `createMissingIdentifier`. `GetErrorRangeForNode` doesn't skip trivia before a missing node.
                    ExprKind::Missing => self.end_of_expr(file, e),
                    _ => hir[s].start,
                }
            }
            _ => hir[s].start,
        }
    }

    /// `addTypeOnlyDeclarationRelatedInfo` for `getTypeOnlyAliasDeclarationEx(sym, SymbolFlagsValue)`. `name` is the
    /// alias's name at the error location.
    pub(super) fn type_only_declaration_related(&self, sym: Sym, name: Vec<u8>) -> Vec<Reported> {
        let type_only = self.files().type_only_alias_declaration_ex(sym);
        type_only.map_or_else(Vec::new, |type_only| {
            self.aliases_type_only_related(type_only, type_only.is_export(), name)
        })
    }

    /// `onSuccessfullyResolvedSymbol`: 1361, 1362.
    fn check_type_only_names_used_as_values(&mut self, file: FileId) {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        if hir.kind == FileKind::Declaration {
            return;
        }
        // Indexed by symbol, allocated lazily when the first name is checked. Each symbol is examined once, however
        // often it's used. 0 means not computed yet, 1 means nothing is reported.
        let mut inspected: Vec<u8> = Vec::new();
        // What an import shares with an exported value is a local symbol that names the value's own.
        let shared = SymFlags::ALIAS | SymFlags::EXPORT_VALUE;
        let locals = bound
            .scopes
            .first()
            .map_or(&[][..], |it| bound.table(it.locals));
        let shared_locals: smallvec::SmallVec<[(SymbolId, SymbolId); 2]> = (locals.iter())
            .filter(|it| bound.symbol_flags(it.1) & (shared | SymFlags::VALUE) == shared)
            .map(|it| (bound.export_symbol_of_value_symbol_if_exported(it.1), it.1))
            .collect();
        let index = (!shared_locals.is_empty()).then(|| self.exprs_by_kind(file));
        let idents = index.as_ref().map_or(&[][..], |it| it.of(ExprTag::Ident));
        let named = idents.iter().filter_map(|&e| {
            let symbol = bound.symbol_of_expr(e);
            let found = shared_locals.iter().find(|it| it.0 == symbol)?;
            Some((e, found.1))
        });
        let aliases = bound.alias_idents.iter();
        for (e, local) in aliases
            .map(|it| (it.0, bound.symbol_of_expr(it.0)))
            .chain(named)
        {
            if local.is_none() || bound.is_unchecked(e.idx()) {
                continue;
            }
            let symbol = bound.symbol(local);
            if inspected.is_empty() {
                inspected.resize(bound.symbols.len(), 0);
            }
            if inspected[local.idx()] == 1 {
                continue;
            }
            let sym = files.sym(file, local);
            // `getSymbol`: it's an exported value or resolves as a value. An unresolved alias matches the value meaning
            // like any other meaning.
            let type_only = files.type_only_alias_declaration_ex(sym).filter(|_| {
                symbol.flags.contains(SymFlags::EXPORT_VALUE)
                    || self.get_symbol_flags(sym).intersects(SymFlags::VALUE)
            });
            inspected[local.idx()] = 1 + u8::from(type_only.is_some());
            let Some(type_only) = type_only else {
                continue;
            };
            if is_valid_type_only_alias_use_site(hir, hir.node(e))
                || self.is_never_checked(hir[e].pos)
                || self.is_left_of_misplaced_export(file, e, sym)
            {
                continue;
            }
            let is_export = type_only.is_export();
            let at = self.span_of_token(file, hir[e].pos);
            self.aliases_error_about_type_only(
                at,
                if is_export { 1362 } else { 1361 },
                &[Arg::Atom(symbol.name)],
                Some((type_only, is_export)),
                symbol.name,
            );
        }
    }

    /// True if `e` is `a` in `export = a.b` or `export default a.b` in a function or block, and the alias `a` is
    /// `unknownSymbol`. `resolveEntityName` returns that for `a.b`, so `a.b` isn't checked.
    fn is_left_of_misplaced_export(&mut self, file: FileId, e: ExprId, alias: Sym) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut whole = e;
        while let Parent::Expr(parent) = bound.parent_of_expr(whole)
            && matches!(hir[parent].kind, ExprKind::Dot { obj, .. } if obj == whole)
        {
            whole = parent;
        }
        let is_misplaced = matches!(bound.parent_of_expr(whole), Parent::Stmt(s)
            if matches!(hir[s].kind, StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_))
                && !matches!(bound.parent_of_stmt(s), Parent::File | Parent::Module(_)));
        whole != e && is_misplaced && self.flags_of_alias_target(alias).is_none()
    }
}

/// `IsValidTypeOnlyAliasUseSite`
pub(super) fn is_valid_type_only_alias_use_site(hir: &hir::File, use_site: Node) -> bool {
    hir.is_ambient(use_site)
        || hir.is_in_jsdoc(hir.start(use_site))
        || hir.is_in_type_query(use_site)
        || is_identifier_in_non_emitting_heritage_clause(hir, use_site)
        || is_part_of_possibly_valid_type_or_abstract_computed_property_name(hir, use_site)
        || !(hir.is_expression_node(use_site) || is_shorthand_property_name_use_site(hir, use_site))
}

/// `isIdentifierInNonEmittingHeritageClause`
fn is_identifier_in_non_emitting_heritage_clause(hir: &hir::File, node: Node) -> bool {
    if hir.kind(node) != Kind::Identifier {
        return false;
    }
    let mut parent = hir.parent(node);
    while matches!(
        hir.kind(parent),
        Kind::PropertyAccessExpression | Kind::ExpressionWithTypeArguments
    ) {
        parent = hir.parent(parent);
    }
    hir.kind(parent) == Kind::HeritageClause
        && (parent.part() == Some(Part::Implements)
            || hir.kind(hir.parent(parent)) == Kind::InterfaceDeclaration)
}

/// `isPartOfPossiblyValidTypeOrAbstractComputedPropertyName`
fn is_part_of_possibly_valid_type_or_abstract_computed_property_name(
    hir: &hir::File,
    mut node: Node,
) -> bool {
    while matches!(
        hir.kind(node),
        Kind::Identifier | Kind::PropertyAccessExpression
    ) {
        node = hir.parent(node);
    }
    let named = hir.parent(node);
    hir.kind(node) == Kind::ComputedPropertyName
        && (hir.flags(named).contains(Flags::ABSTRACT)
            || matches!(
                hir.kind(hir.parent(named)),
                Kind::InterfaceDeclaration | Kind::TypeLiteral
            ))
}

/// `isShorthandPropertyNameUseSite`
fn is_shorthand_property_name_use_site(hir: &hir::File, use_site: Node) -> bool {
    let parent = hir.parent(use_site);
    hir.kind(use_site) == Kind::Identifier
        && hir.kind(parent) == Kind::ShorthandPropertyAssignment
        && hir.name(parent) == use_site
}

/// `getFullyQualifiedName`
pub(super) fn fully_qualified_name(
    c: &mut Checker<'_, '_>,
    sym: Sym,
    containing_location: Option<Enclosing>,
) -> Vec<u8> {
    // `combineValueAndTypeSymbols`: `result.Parent` is that of the value symbol, if it has one.
    if let Some((alias, true)) = c.files().alias_of_transient_symbol(sym)
        && let Some((object, name)) = c.symbol_from_variable(alias)
        && let (qualified, true) = fully_qualified_name_of_property(c, object, name)
    {
        return qualified;
    }
    match c.files().symbol_parent(sym) {
        Some(parent) => {
            let parent = fully_qualified_name(c, parent, containing_location);
            cat!(parent, b".", c.symbol_to_string(sym))
        }
        None => c.symbol_to_string_at(sym, containing_location),
    }
}

/// `getFullyQualifiedName` for an `AliasTarget`.
pub(super) fn fully_qualified_name_of(c: &mut Checker<'_, '_>, symbol: AliasTarget) -> Vec<u8> {
    match symbol {
        AliasTarget::Symbol(symbol) => fully_qualified_name(c, symbol, None),
        AliasTarget::Property(object, name, _) => {
            fully_qualified_name_of_property(c, object, name).0
        }
        AliasTarget::Unknown => b"unknown".to_vec(),
    }
}

/// `getFullyQualifiedName` of the property `name` of `object`, and whether it has a `Parent`. A synthesized property
/// (of a union, an intersection, a mapped type, a tuple) has none.
fn fully_qualified_name_of_property(
    c: &mut Checker<'_, '_>,
    object: TypeId,
    name: Atom,
) -> (Vec<u8>, bool) {
    let Some((mut prop, _)) = c.get_property_of_type(object, name) else {
        return (c.atoms().bytes(name).to_vec(), false);
    };
    // `getSpreadSymbol` keeps the `Parent` of the original property.
    while let PropSource::Copy(_, of, true) = &prop.source {
        prop = &of[0];
    }
    let mut qualified = match prop.source {
        PropSource::Symbol(symbol) => {
            let has_parent = c.files().symbol_parent(symbol).is_some();
            return (fully_qualified_name(c, symbol, None), has_parent);
        }
        PropSource::Literal(file, property) => {
            let owner = c.bound(file).prop_owner[property.idx()];
            let mut parent = c.name_of_object_literal(file, owner);
            parent.push(b'.');
            parent
        }
        _ => Vec::new(),
    };
    let has_parent = !qualified.is_empty();
    qualified.append(&mut c.prop_to_string(prop));
    (qualified, has_parent)
}

/// `GetRootDeclaration`: the variable or parameter whose binding pattern contains `pat`.
pub(super) fn root_declaration(bound: &Bound, pat: PatId) -> PatParent {
    bound.pat_parent[root_pattern(bound, pat).idx()]
}

/// The name of `root_declaration`: the outermost binding pattern that contains `pat`.
pub(super) fn root_pattern(bound: &Bound, mut pat: PatId) -> PatId {
    while let PatParent::Prop(outer, _) | PatParent::Elem(outer, _) = bound.pat_parent[pat.idx()] {
        pat = outer;
    }
    pat
}
