//! Enums and names: where a `const` enum may be used, and the specialized diagnostics for names that resolve, or fail
//! to resolve, in particular ways.
//!
//! 2475 2476, 2397, 1281, 2311 18004, 2690, 2686. At a JSX tag and at the first name of an import alias, also 2448 2449
//! 2450, 2372 2373.
//!
//! Mirrors `isBlockScopedNameDeclaredBeforeUse`, `checkConstEnumAccess`, `checkElementAccessExpression`,
//! `initializeChecker`, `addUndefinedToGlobalsOrErrorOnRedeclaration`, `getCannotFindNameDiagnosticForName`,
//! `checkAndReportErrorForUsingTypeAsValue`, `maybeMappedType`, `allTypesAssignableToKindEx`,
//! `onSuccessfullyResolvedSymbol`, `checkImportEqualsDeclaration` and `markJsxAliasReferenced` in TypeScript 7.1's
//! checker.go, and `Resolve` in its nameresolver.go.
//!
//! Runs after the passes that report unresolved names, because it rewords some of their diagnostics.

use super::errors_names_and_exports::is_valid_type_only_alias_use_site;
use super::*;
use crate::bind::{Decl, ScopeId, ScopeKind};
use crate::check::errors_jsx::JsxFactory;
use crate::program::SymbolTable;

/// `isInRightSideOfImportOrExportAssignment`
fn is_in_right_side_of_import_or_export_assignment(hir: &hir::File, mut node: Node) -> bool {
    while hir.kind(hir.parent(node)) == Kind::QualifiedName {
        node = hir.parent(node);
    }
    let parent = hir.parent(node);
    match hir.kind(parent) {
        // Its other identifier is its name.
        Kind::ImportEqualsDeclaration => hir.name(parent) != node,
        Kind::ExportAssignment => hir.expression(parent) == node,
        _ => false,
    }
}

impl Checker<'_, '_> {
    pub(super) fn check_enums_and_names(&mut self, file: FileId) {
        let hir = self.hir(file);
        if hir.has_errors || hir.kind == FileKind::Json {
            return;
        }
        // `checkEnumDeclaration`, `initializeChecker` and `checkAndReportErrorForUsingTypeAsValue` apply to declaration
        // files too. The other passes only support source files.
        if hir.kind == FileKind::Declaration {
            self.check_built_in_global_names(file);
            self.check_umd_globals(file);
            return;
        }
        self.check_built_in_global_names(file);
        self.check_names_from_other_files(file);
        self.check_umd_globals(file);
        self.check_jsx_factories(file);
    }

    // ───────────────────────────── `const` enums ─────────────────────────────

    /// `checkConstEnumAccess` for `e`, for the other `NonNullExpression`s if `e` is a run of `!`, and for each
    /// parenthesized expression and `JsxExpression` around it. They all have the same type.
    pub(super) fn check_const_enum_access(&mut self, file: FileId, e: ExprId, ty: TypeId) {
        let (hir, files) = (self.hir(file), self.files());
        let TypeData::Anon {
            origin: Origin::EnumObject(symbol),
            ..
        } = *self.data(ty)
        else {
            return;
        };
        // `resolveName(node, GetFirstIdentifier(node).Text(), SymbolFlagsAlias, nil, false, true)`
        // FOR SPEED: nearly always it's the `E` of `E.A`, which needs no table of parents.
        let options = self.module_options(file);
        if let crate::bind::Parent::Expr(parent) = self.bound(file).parent_of_expr(e)
            && parent.is_some()
            && matches!(hir[e].kind, ExprKind::Ident(_))
            && matches!(hir[parent].kind, ExprKind::Dot { .. })
            && !self.bound(file).is_in_type_query(e)
            && !is_parenthesized(hir, e)
            && !((options.isolated_modules_reported || options.verbatim_module_syntax)
                && self.aliases_is_ambient_const_enum(symbol))
        {
            return;
        }
        let first = first_identifier(hir, e);
        let resolves_to_import = match hir[first].kind {
            ExprKind::Ident(name) if self.module_options(file).verbatim_module_syntax => {
                let scope = self.enclosing_scope_of_expr(file, first);
                let lookup = &mut |table: SymbolTable, entry: Option<Sym>, meaning: SymFlags| {
                    // `excludeGlobals`
                    let is_global = matches!(table, SymbolTable::Globals);
                    entry.filter(|&entry| !is_global && files.means(entry, meaning))
                };
                let found = files.resolve_with(file, scope, name, SymFlags::ALIAS, false, lookup);
                matches!(found, Ok(Some(_)))
            }
            _ => false,
        };
        let flag_name = super::errors_modules::isolated_modules_like_flag_name(files);
        let mut node = hir.node(e);
        // Each one's parent is a `NonNullExpression`.
        for &(_, end) in non_null_ends_in(hir, e) {
            let (start, _) = self.get_error_range_for_node(file, node);
            self.error_at((file, start, end), 2475, &[]);
            if self.module_options(file).isolated_modules_reported
                && self.aliases_is_ambient_const_enum(symbol)
                && !is_valid_type_only_alias_use_site(hir, node)
            {
                self.error_at((file, start, end), 2748, &[Arg::Bytes(flag_name)]);
            }
        }
        loop {
            let parent = hir.parent(node);
            // A `TypeQuery`'s other children are types.
            let ok = matches!(
                hir.kind(parent),
                Kind::PropertyAccessExpression | Kind::ElementAccessExpression
            ) && hir.expression(parent) == node
                || matches!(hir.kind(node), Kind::Identifier | Kind::QualifiedName)
                    && is_in_right_side_of_import_or_export_assignment(hir, node)
                || matches!(hir.kind(parent), Kind::TypeQuery | Kind::ExportSpecifier);
            if !ok {
                self.error(file, node, 2475, &[]);
            }
            // Imports of ambient `const` enums are checked in `checkAliasSymbol`.
            if (self.module_options(file).isolated_modules_reported
                || self.module_options(file).verbatim_module_syntax && ok && !resolves_to_import)
                && self.aliases_is_ambient_const_enum(symbol)
                && !is_valid_type_only_alias_use_site(hir, node)
            {
                self.error(file, node, 2748, &[Arg::Bytes(flag_name)]);
            }
            if !matches!(
                hir.kind(parent),
                Kind::ParenthesizedExpression | Kind::JsxExpression
            ) {
                break;
            }
            node = parent;
        }
    }

    // ───────────────────────────── reserved names ─────────────────────────────

    /// `initializeChecker`, `addUndefinedToGlobalsOrErrorOnRedeclaration`: 2397
    fn check_built_in_global_names(&mut self, file: FileId) {
        let (bound, files) = (self.bound(file), self.files());
        let report = |c: &mut Self, decl: Decl, name: Atom| {
            if let Some((start, _)) = c.error_range_of_declaration(file, decl) {
                c.error_at((file, start, 0), 2397, &[Arg::Atom(name)]);
            }
        };
        // A script can't declare `globalThis`, with any meaning.
        if !files.module(file).is_module()
            && let Some(symbol) = bound.lookup(bound.scopes[0].locals, known::globalThis)
        {
            // The table has a placeholder for a symbol that `mergeSymbol` rejected (`Files::redirect_name_to`).
            let is_local =
                |part: &&Sym| part.file == file && bound.symbol(part.id).parent.is_none();
            let rejected = files.rejected_merges.iter();
            let rejected = rejected.filter(|it| it.target == files.global_this_symbol);
            let rejected = rejected.flat_map(|it| it.source_parts).find(is_local);
            let symbol = rejected.map_or(symbol, |part| part.id);
            for &decl in bound.symbol(symbol).decls.iter() {
                report(self, decl, known::globalThis);
            }
        }
        if let Some(&symbol) = files.globals.get(known::undefined) {
            for &(of, decl) in files.decls_of(files.canonical(symbol)).iter() {
                // `IsTypeDeclaration`
                let is_type = matches!(
                    decl,
                    Decl::Class(_) | Decl::Interface(_) | Decl::Alias(_) | Decl::Enum(_)
                );
                if of == file && !is_type {
                    report(self, decl, known::undefined);
                }
            }
        }
    }

    // ───────────────────────────── names that resolve after all ─────────────────────────────

    /// `Resolve`, at an enum declaration: 1281.
    fn check_names_from_other_files(&mut self, file: FileId) {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        if !self.module_options(file).isolated_modules || hir.enums.is_empty() {
            return;
        }
        let enums = hir.enums.iter().zip(bound.enum_symbol.iter());
        let merged = enums.filter(|&(_, &symbol)| {
            symbol.is_some() && bound.symbol(symbol).flags.contains(SymFlags::MERGED)
        });
        let merged: Vec<_> = merged.map(|(it, _)| hir[it.stmt].loc).collect();
        if merged.is_empty() {
            return;
        }
        // A name that the file declares farther out.
        let index = self.exprs_by_kind(file);
        let idents = index.of(ExprTag::Ident).iter();
        let declared = idents.filter_map(|&e| {
            let pos = hir[e].pos;
            if !merged.iter().any(|it| it.pos <= pos && pos < it.end) {
                return None;
            }
            bound.symbol_of_expr(e).some()?;
            self.value_of_other_declaration(file, e)?;
            Some((e, self.enclosing_scope_of_expr(file, e)))
        });
        let declared: Vec<_> = declared.collect();
        for (e, scope) in bound.free_idents.iter().copied().chain(declared) {
            let ExprKind::Ident(name) = hir[e].kind else {
                continue;
            };
            if bound.is_unchecked(e.idx()) {
                continue;
            }
            let mut at = scope;
            while at.is_some() {
                let s = &bound.scopes[at.idx()];
                at = s.parent;
                if s.symbol.is_none()
                    || matches!(s.kind, ScopeKind::File)
                    || !bound.symbol(s.symbol).flags.contains(SymFlags::MERGED)
                {
                    continue;
                }
                // In an enum only its members are in scope. In a namespace, everything is except the members of an enum
                // it's merged with (`SymbolFlagsModuleMember`).
                let expected = if matches!(s.kind, ScopeKind::Enum(_)) {
                    SymFlags::ENUM_MEMBER
                } else {
                    SymFlags::VALUE.intersection(SymFlags::MODULE_MEMBER)
                };
                let Some(found) = files.export(files.sym(file, s.symbol), name) else {
                    continue;
                };
                let flags = files.flags(found);
                // `getSymbol`: an alias is matched by its target's meaning, and an unresolved alias matches any
                // meaning.
                let is_intended = files.symbol_flags(found).intersects(expected);
                if !is_intended || flags.contains(SymFlags::EXPORT_ONLY) {
                    continue;
                }
                let start = hir[e].pos;
                if let ScopeKind::Enum(en) = s.kind
                    && !hir[en].flags.contains(Flags::AMBIENT)
                    && files.decls_of(found).first().is_some_and(|d| d.0 != file)
                {
                    let option = super::errors_modules::isolated_modules_like_flag_name(files);
                    let (of, member) = (self.atoms().bytes(hir[en].name), self.atoms().bytes(name));
                    let qualified = [of, b".", member].concat();
                    self.error_at(
                        (file, start, 0),
                        1281,
                        &[Arg::Atom(name), Arg::Bytes(option), Arg::Bytes(&qualified)],
                    );
                }
                break;
            }
        }
    }

    // ───────────────────────────── unresolved names ─────────────────────────────

    /// `maybeMappedType`
    pub(super) fn maybe_mapped_type(&mut self, file: FileId, mut node: Node, symbol: Sym) -> bool {
        let hir = self.hir(file);
        loop {
            node = hir.parent(node);
            if !matches!(
                hir.kind(node),
                Kind::ComputedPropertyName | Kind::PropertySignature
            ) {
                break;
            }
        }
        if !matches!(hir.data(node), NodeData::Type(t) if matches!(hir[t].kind, TypeNodeKind::Object(members) if members.len() == 1))
        {
            return false;
        }
        let Some(symbol) = self.files().resolve_alias_if_needed(symbol) else {
            return false;
        };
        let ty = self.declared_type(symbol);
        if !self.is_union(ty) {
            return false;
        }
        // `allTypesAssignableToKindEx(t, TypeFlagsStringOrNumberLiteral, strict)`. Strict mode rejects `any`,
        // `unknown`, `void`, `undefined` and `null` by flag, so every kind of `undefined` and `null` counts.
        for &part in self.parts(ty) {
            if self.is_any(part) || part == TypeId::UNKNOWN || self.is_nullish(part) {
                return false;
            }
            if !self.is_assignable(part, TypeId::NUMBER)
                && !self.is_assignable(part, TypeId::STRING)
            {
                return false;
            }
        }
        true
    }

    // ───────────────────────────── names that resolve where they must not be used
    // ─────────────────────────────

    /// `onSuccessfullyResolvedSymbol`: 2686. A module's UMD global name is only for scripts.
    fn check_umd_globals(&mut self, file: FileId) {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        for &(e, scope) in &bound.free_idents {
            if let ExprKind::Ident(name) = hir[e].kind
                && !bound.is_unchecked(e.idx())
                && !hir.is_in_jsdoc(hir[e].pos)
                && resolves_to_umd_global(files, file, scope, name, SymFlags::VALUE)
            {
                self.error_at((file, hir[e].pos, 0), 2686, &[Arg::Atom(name)]);
            }
        }
    }

    /// `markJsxAliasReferenced`, where a name it looks up resolves: the JSX factory at every tag name, plus the
    /// fragment factory at an opening fragment.
    fn check_jsx_factories(&mut self, file: FileId) {
        let (hir, bound, files) = (self.hir(file), self.bound(file), self.files());
        let options = self.module_options(file);
        // `jsxFactoryRefErr`: otherwise `Resolve` doesn't report anything.
        if hir.jsx.is_empty() || options.jsx != crate::resolve::JsxEmit::React {
            return;
        }
        // `getJsxNamespaceContainerForImplicitImport`
        let path = files.module(file).language_file_name();
        let implicit_import = crate::program::jsx_runtime_of(options, hir, &files.atoms)
            .filter(|_| crate::resolve::imports_jsx_runtime(path))
            .and_then(|spec| files.module_of_specifier(file, self.atoms().intern(&spec)));
        if implicit_import.is_some() {
            return;
        }
        let (factory, fragment_factory) = (
            super::errors_jsx::jsx_namespace(options, self.atoms(), hir, JsxFactory::Element),
            super::errors_jsx::jsx_namespace(options, self.atoms(), hir, JsxFactory::Fragment),
        );
        let looks_up_fragment_factory =
            fragment_factory != factory && self.atoms().bytes(fragment_factory) != b"null";
        let index = self.exprs_by_kind(file);
        for &e in index.of(ExprTag::Jsx) {
            let ExprKind::Jsx(jsx) = hir[e].kind else {
                continue;
            };
            if bound.is_unchecked(e.idx()) {
                continue;
            }
            let scope = bound.expr_scope.get(&e).copied().unwrap_or(ScopeId(0));
            let is_opening_fragment = hir[jsx].tag.is_none();
            let jsx_factory_location = if is_opening_fragment {
                hir.node(e).with(Part::Opening)
            } else {
                hir.node(hir[jsx].tag)
            };
            let names = [
                (is_opening_fragment && looks_up_fragment_factory).then_some(fragment_factory),
                Some(factory),
            ];
            for name in names.into_iter().flatten() {
                let meaning = SymFlags::VALUE;
                if let Some(result) = files.resolve_name(file, scope, name, meaning) {
                    self.on_successfully_resolved_symbol(
                        file,
                        jsx_factory_location,
                        scope,
                        result,
                        meaning,
                    );
                }
            }
        }
    }

    /// `onSuccessfullyResolvedSymbol` for `result`, which a name looked up from `scope` resolved to, at an
    /// `error_location` that isn't an identifier expression. Identifier expressions are checked by the passes over a
    /// file's identifiers. 1361 and 1362 at a tag name are reported by `check_type_only_jsx_factory`, and the first
    /// name of an import alias is a valid use site.
    pub(super) fn on_successfully_resolved_symbol(
        &mut self,
        file: FileId,
        error_location: Node,
        scope: ScopeId,
        result: Sym,
        meaning: SymFlags,
    ) {
        let (hir, files) = (self.hir(file), self.files());
        let classes_and_enums = SymFlags::CLASS | SymFlags::ENUM;
        if meaning.intersects(SymFlags::BLOCK_SCOPED_VARIABLE)
            || meaning.intersects(classes_and_enums) && meaning.contains(SymFlags::VALUE)
        {
            let export_or_local_symbol = files.export_symbol_of_value_symbol_if_exported(result);
            if files
                .flags(export_or_local_symbol)
                .intersects(SymFlags::BLOCK_SCOPED_VARIABLE | classes_and_enums)
            {
                self.check_resolved_block_scoped_variable(
                    file,
                    export_or_local_symbol,
                    error_location,
                );
            }
        }
        if !meaning.contains(SymFlags::VALUE) {
            return;
        }
        let name = files.symbol(result).name;
        if !hir.is_in_jsdoc(hir.start(error_location))
            && resolves_to_umd_global(files, file, scope, name, meaning)
        {
            self.error(file, error_location, 2686, &[Arg::Atom(name)]);
        }
        let associated_declaration =
            associated_declaration_for_containing_initializer_or_binding_name(hir, error_location);
        if associated_declaration.is_some() {
            self.check_reference_in_parameter(file, error_location, result, associated_declaration);
        }
        self.aliases_import_hiding_global_value(file, result, meaning);
    }
}

// ───────────────────────────── constant expressions ─────────────────────────────

/// The `location` of `evaluate`. Declarations are classified as before or after it.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Location {
    Member(FileId, EnumMemberId),
    Variable(FileId, VarDeclId),
    Expr(FileId, ExprId),
}

impl Location {
    pub(super) fn file(self) -> FileId {
        match self {
            Location::Member(file, _) | Location::Variable(file, _) | Location::Expr(file, _) => {
                file
            }
        }
    }

    /// `hir` must be the HIR of `file()`.
    pub(super) fn node(self, hir: &hir::File) -> Node {
        match self {
            Location::Member(_, member) => hir.node(member),
            Location::Variable(_, d) => hir.node(d),
            Location::Expr(_, e) => hir.node(e),
        }
    }
}

pub(super) fn is_ambient_enum(hir: &hir::File, en: EnumId) -> bool {
    hir[en].flags.contains(Flags::AMBIENT) || hir.kind == FileKind::Declaration
}

// ───────────────────────────── declaration order ─────────────────────────────

/// `isBlockScopedNameDeclaredBeforeUse`
pub(super) fn is_declared_before_use(
    c: &mut Checker<'_, '_>,
    (of, declaration): (FileId, Node),
    usage: Location,
) -> bool {
    let file = usage.file();
    let used = usage.node(c.hir(file));
    // The order across files is undetermined.
    of != file || c.is_block_scoped_name_declared_before_use(file, declaration, used)
}

// ───────────────────────────── kinds of types and symbols ─────────────────────────────

/// `onSuccessfullyResolvedSymbol`: true if `name`, resolved from `scope` of `file`, a module, is a module's UMD global
/// name, which is only for scripts.
pub(super) fn resolves_to_umd_global(
    files: &Files,
    file: FileId,
    scope: ScopeId,
    name: Atom,
    meaning: SymFlags,
) -> bool {
    !files.module_options(file).allow_umd_global_access
        && files.module(file).is_module()
        && umd_global(files, name).is_some_and(|global| {
            // `getSymbol`: an alias is matched by its target's meaning, which is every meaning if it can't be resolved.
            files.resolve_name(file, scope, name, meaning) == Some(global)
                && files.symbol_flags(global).intersects(meaning)
        })
}

/// `Resolve`: `associatedDeclarationForContainingInitializerOrBindingName` of a name looked up from `location`. `NONE`
/// if it has none, or if it's already `withinDeferredContext` at that point.
fn associated_declaration_for_containing_initializer_or_binding_name(
    hir: &hir::File,
    mut location: Node,
) -> Node {
    let mut last_location = Node::NONE;
    while location.is_some() {
        if get_is_deferred_context(hir, location, last_location) {
            return Node::NONE;
        }
        match hir.kind(location) {
            Kind::Decorator => {
                if hir.kind(hir.parent(location)) == Kind::Parameter {
                    location = hir.parent(location);
                }
                let parent = hir.kind(hir.parent(location));
                if parent.is_class_element() || parent == Kind::ClassDeclaration {
                    location = hir.parent(location);
                }
            }
            Kind::Parameter | Kind::BindingElement
                if last_location.is_some()
                    && (last_location == hir.initializer(location)
                        || last_location == hir.name(location)
                            && matches!(
                                hir.kind(last_location),
                                Kind::ObjectBindingPattern | Kind::ArrayBindingPattern
                            ))
                    && hir.kind(hir.get_root_declaration(location)) == Kind::Parameter =>
            {
                return location;
            }
            _ => {}
        }
        last_location = location;
        location = hir.parent(location);
    }
    Node::NONE
}

/// `getIsDeferredContext`
fn get_is_deferred_context(hir: &hir::File, location: Node, last_location: Node) -> bool {
    let kind = hir.kind(location);
    let is_in_name = last_location.is_some() && last_location == hir.name(location);
    if !matches!(kind, Kind::ArrowFunction | Kind::FunctionExpression) {
        return kind == Kind::TypeQuery
            || (kind.is_function_like_declaration()
                || kind == Kind::PropertyDeclaration && !hir.is_static(location))
                && !is_in_name;
    }
    !is_in_name
        && (hir
            .flags(location)
            .intersects(Flags::ASYNC | Flags::GENERATOR)
            || hir
                .get_immediately_invoked_function_expression(location)
                .is_none())
}

/// The global symbol named `name`, if it's declared only by `export as namespace name`.
fn umd_global(files: &Files, name: Atom) -> Option<Sym> {
    let symbol = *files.globals.get(name)?;
    (files.flags(symbol).contains(SymFlags::ALIAS)
        && files
            .decls_of(symbol)
            .iter()
            .all(|d| matches!(d.1, Decl::UmdGlobal(_))))
    .then_some(symbol)
}

const PRIMITIVE_TYPE_NAMES: [&[u8]; 6] = [
    b"any", b"string", b"number", b"boolean", b"never", b"unknown",
];

/// `isPrimitiveTypeName`
pub(super) fn is_primitive_type_name(name: &[u8]) -> bool {
    PRIMITIVE_TYPE_NAMES.contains(&name)
}

// ───────────────────────────── source positions ─────────────────────────────
