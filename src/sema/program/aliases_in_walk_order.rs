//! The links of a file whose aliases end in a cycle in symbol order, resolved again in the order of tsgo's walk.

use super::{AliasResolver, FileId, Files, Resolve, Sym};
use crate::atom::{Atom, known};
use crate::bind::{Decl, ScopeId, SymFlags, SymbolId};
use crate::check::is_in_appropriate_context;
use crate::hir::{
    ExprKind, Flags, ImportEqualsTarget, Keyword, ModifierKind, ModuleName, PatKind, Stmt, StmtId,
    StmtKind, TypeNodeKind, VarKind,
};
use crate::util::SharedSort;
use bun_core::strings;

/// A place in tsgo's walk of a file: where a statement ends comes before where the next one starts.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Place(u64);

impl Place {
    /// Where the check of the statement that ends at `end` is done.
    fn behind(end: u32) -> Place {
        Place(u64::from(end) << 1)
    }

    /// Where the check of what starts at `start` begins.
    fn at(start: u32) -> Place {
        Place(u64::from(start) << 1 | 1)
    }
}

#[derive(Copy, Clone)]
enum AskedBy {
    /// `checkAliasSymbol` of the statement that declares the alias.
    OwnStatement {
        /// The statement exports the name.
        exports_name: bool,
        /// The export symbol of the alias, if `checkAliasSymbol` asks for that one too.
        export_symbol: Option<Sym>,
    },
    /// `checkExportsOnMergedDeclarations` of another declaration of its name: `getDeclarationSpaces` resolves it.
    MergedDeclarations,
}

struct Ask {
    place: Place,
    alias: Sym,
    by: AskedBy,
}

impl AliasResolver<'_, '_> {
    /// Enters the aliases that tsgo's walk of `file` asks for before `end_of_followed_walk`, in the order of the walk.
    fn enter_aliases_in_walk_order(&self, file: FileId) {
        let asked = self.files.aliases_asked_for_by_walk(file);
        for ask in &asked {
            self.alias_links(ask.alias);
            match ask.by {
                AskedBy::OwnStatement {
                    exports_name,
                    export_symbol,
                } => {
                    // `getSymbolFlags` of the target asks for each alias on the way from it.
                    let leads_to_nothing = self.symbol_flags(ask.alias) == SymFlags::all();
                    // `markAliasReferenced`: a value lookup that fails here asks for every alias in scope.
                    if exports_name && leads_to_nothing {
                        break;
                    }
                    if let Some(export_symbol) = export_symbol.filter(|_| !leads_to_nothing) {
                        self.alias_links(export_symbol);
                    }
                }
                AskedBy::MergedDeclarations => {}
            }
        }
    }

    /// True if an alias of `file` is circular here. A cycle that closes in another file counts in `cycles` too.
    fn has_circular_alias_of(&self, file: FileId) -> bool {
        let Some(buffer) = &self.buffer else {
            return false;
        };
        let buffer = buffer.borrow();
        let mut circular = buffer.alias_links.iter().filter(|it| it.1.is_circular);
        circular.any(|(alias, _)| alias.file == file)
    }

    /// True if an alias is circular here that isn't circular in `other`.
    fn adds_a_cycle_to(&self, other: &AliasResolver<'_, '_>) -> bool {
        let (Some(these), Some(those)) = (&self.buffer, &other.buffer) else {
            return true;
        };
        let (these, those) = (these.borrow(), those.borrow());
        let is_circular_there = |alias: &Sym| {
            those
                .alias_links
                .get(alias)
                .is_some_and(|it| it.is_circular)
        };
        let mut circular = these.alias_links.iter().filter(|it| it.1.is_circular);
        circular.any(|(alias, _)| !is_circular_there(alias))
    }
}

impl<'s> Files<'s> {
    /// The links of `file` with its aliases entered in tsgo's order. `None` unless that is known and adds no cycle.
    #[cold]
    #[inline(never)]
    pub(super) fn resolve_in_walk_order<'a>(
        &'a self,
        file: FileId,
        in_symbol_order: &AliasResolver<'a, 's>,
        mut resolver: AliasResolver<'a, 's>,
    ) -> Option<AliasResolver<'a, 's>> {
        if !in_symbol_order.has_circular_alias_of(file) || !self.walk_order_can_differ(file) {
            return None;
        }
        resolver.is_in_walk_order = true;
        resolver.enter_aliases_in_walk_order(file);
        for (id, symbol) in (0u32..).zip(self.bound(file).symbols.iter()) {
            if symbol.flags.contains(SymFlags::ALIAS) {
                let id = SymbolId(id);
                resolver.enter_alias(Sym { file, id }, symbol.name, symbol.decls);
            }
        }
        let is_followed = !resolver.has_step_not_followed.get();
        (is_followed && !resolver.adds_a_cycle_to(in_symbol_order)).then_some(resolver)
    }

    /// True if tsgo's walk of `file` is the first to ask for its aliases, and can ask for them out of symbol order.
    fn walk_order_can_differ(&self, file: FileId) -> bool {
        let (module, bound) = (self.module(file), self.bound(file));
        // tsgo doesn't walk a file with `// @ts-nocheck`, and the walk of another file can read what isn't closed.
        let is_walked = module.facts.check_directive != Some(false) && !self.options.no_check;
        if !module.adds_no_globals || !module.is_closed || !is_walked {
            return false;
        }
        // An alias of something in another module reads nothing of this file, so where it is entered changes nothing.
        let reads_this_file =
            |decl: &Decl| matches!(decl, Decl::ImportEquals(_) | Decl::ExportSpec(_));
        let mut shared = bound.symbols.lists_of_several_declarations();
        if !shared.any(|declarations| declarations.iter().any(reads_this_file)) {
            return false;
        }
        // An import of the file itself reads it like an `import a = b.c` does.
        let imports_itself =
            module.imports.values().any(|&it| it == file) || module.edges.contains(&file);
        !imports_itself
    }

    /// The aliases of `file` that tsgo's walk asks for before `end_of_followed_walk`, in the order of the walk.
    fn aliases_asked_for_by_walk(&self, file: FileId) -> Vec<Ask> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut asked = Vec::new();
        let Some(end) = self.end_of_followed_walk(file) else {
            return asked;
        };
        let asks_for_export_symbol = self.module_options(file).isolated_modules;
        for (id, symbol) in (0u32..).zip(bound.symbols.iter()) {
            if !symbol.flags.contains(SymFlags::ALIAS) {
                continue;
            }
            let alias = Sym {
                file,
                id: SymbolId(id),
            };
            let (statement, start, exports_name) = match self.declaration_of_alias_symbol(alias) {
                Some((declared_in, Decl::ImportEquals(it)))
                    if declared_in == file
                        && matches!(hir[it].target, ImportEqualsTarget::Entity(_)) =>
                {
                    let import = &hir[it];
                    let exports_name = import.flags.contains(Flags::EXPORT);
                    (import.stmt, hir[import.stmt].start, exports_name)
                }
                Some((declared_in, Decl::ExportSpec(it)))
                    if declared_in == file && !hir[hir[it].export].has_module_specifier =>
                {
                    (hir[hir[it].export].stmt, hir[it].start, true)
                }
                _ => continue,
            };
            // `isolatedModules`: `getTypeOnlyAliasDeclaration` resolves the export symbol, unless the alias is ambient.
            let export_symbol = (symbol.export_symbol.some())
                .filter(|&it| bound.symbol_flags(it).contains(SymFlags::ALIAS))
                .filter(|_| asks_for_export_symbol && !hir.is_ambient(hir.node(statement)))
                .map(|id| Sym { file, id });
            // `checkGrammarModuleElementContext` stops the check of a statement that is out of place.
            if is_in_appropriate_context(bound, statement) {
                asked.push(Ask {
                    place: Place::at(start),
                    alias,
                    by: AskedBy::OwnStatement {
                        exports_name,
                        export_symbol,
                    },
                });
            }
            if symbol.export_symbol.is_none() {
                continue;
            }
            // `checkExportsOnMergedDeclarations` resolves the alias for the first declaration that runs it.
            let place_of_check = |&it: &Decl| match it {
                it if !it.runs_check_of_merged_declarations() => None,
                // A namespace is checked behind its body.
                Decl::Module(it) => Some(Place::behind(hir[hir[it].stmt].loc.end)),
                it => Some(Place::at(self.start_of_declaration(file, it))),
            };
            if let Some(place) = symbol.decls.iter().filter_map(place_of_check).min() {
                asked.push(Ask {
                    place,
                    alias,
                    by: AskedBy::MergedDeclarations,
                });
            }
        }
        asked.retain(|ask| ask.place < end);
        asked.shared_sort_by_key(|ask| (ask.place, ask.alias.id.0));
        asked
    }

    /// True if `getDeclaredTypeOfSymbol(ty)` can ask for an alias of `file`: a declaration of `ty` names something.
    fn declared_type_can_ask(&self, file: FileId, ty: Sym) -> bool {
        let names_something = |&decl: &Decl| {
            let loc = self.loc_of_declaration(file, decl);
            loc.is_none_or(|loc| self.first_ask_in(file, loc.pos..loc.end) != u32::MAX)
        };
        ty.file == file && (self.bound(file).symbol(ty.id).decls.iter()).any(names_something)
    }

    /// The first position in `within` of something whose check can ask for an alias. `u32::MAX` if there is none.
    fn first_ask_in(&self, file: FileId, within: std::ops::Range<u32>) -> u32 {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let text: &[u8] = &hir.text;
        let mut first = u32::MAX;
        let mut ask = |pos: u32| {
            if within.contains(&pos) {
                first = first.min(pos);
            }
        };
        for it in hir.exprs.iter() {
            if !expression_asks_for_nothing(it.kind) {
                ask(it.pos);
            }
        }
        for it in hir.types.iter() {
            if !type_asks_for_nothing(it.kind) {
                ask(it.pos);
            }
        }
        for (id, it) in (0u32..).zip(hir.stmts.iter()) {
            let asks_for_nothing = match it.kind {
                // What they hold is in the other lists.
                StmtKind::Empty
                | StmtKind::Expr(_)
                | StmtKind::Var(_)
                | StmtKind::Fn(_)
                | StmtKind::Class(_)
                | StmtKind::Interface(_)
                | StmtKind::TypeAlias(_)
                | StmtKind::Enum(_)
                | StmtKind::Return(_)
                | StmtKind::Block(_)
                | StmtKind::Directive { .. } => true,
                // `aliases_asked_for_by_walk` has what they ask for.
                StmtKind::Import(_)
                | StmtKind::ImportEquals(_)
                | StmtKind::ExportNamed(_)
                | StmtKind::ExportStar { .. } => true,
                // Out of place, it is checked with the statement around it. `declare module "m"` is no namespace.
                StmtKind::Module(module) => {
                    matches!(hir[module].name, ModuleName::Ident(_))
                        && is_in_appropriate_context(bound, StmtId(id))
                }
                // `checkExternalModuleExports` asks for every export of a module that has an `export =`.
                StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_) => false,
                StmtKind::Debugger
                | StmtKind::If { .. }
                | StmtKind::For { .. }
                | StmtKind::ForIn { .. }
                | StmtKind::ForOf { .. }
                | StmtKind::While { .. }
                | StmtKind::DoWhile { .. }
                | StmtKind::Switch { .. }
                | StmtKind::Try { .. }
                | StmtKind::Throw(_)
                | StmtKind::Break(_)
                | StmtKind::Continue(_)
                | StmtKind::Labeled { .. }
                | StmtKind::ExportAsNamespace(_)
                | StmtKind::With { .. } => false,
            };
            if !asks_for_nothing {
                ask(it.start);
            }
        }
        // `reportImplicitAny` looks the name of a parameter of a signature that has no type up as a type.
        for it in hir.params.iter() {
            if it.ty.is_none() {
                ask(it.pos);
            }
        }
        // A pattern, `using` and a decorator are not known to ask for nothing.
        for it in hir.pats.iter() {
            match it.kind {
                PatKind::Ident(_) => {}
                PatKind::Missing | PatKind::Object(_) | PatKind::Array(_) => {
                    ask(it.pos);
                }
            }
        }
        for it in hir.var_decls.iter() {
            match it.kind {
                VarKind::Var | VarKind::Let | VarKind::Const => {}
                VarKind::Using | VarKind::AwaitUsing => ask(it.loc.pos),
            }
        }
        for it in hir.modifiers.iter() {
            match it.kind {
                ModifierKind::Decorator(_) => ask(it.pos),
                ModifierKind::Keyword(_) => {}
            }
        }
        // `checkJSDocComment` resolves the name of each `{@link a.b}`.
        let to = (within.end as usize).min(text.len());
        let from = (within.start as usize).min(to);
        if let Some(link) = strings::index_of(&text[from..to], b"{@") {
            ask((from + link) as u32);
        }
        first
    }

    /// Where tsgo's walk of `file` first reaches a statement whose check can ask for an alias. `None` if unknown.
    fn end_of_followed_walk(&self, file: FileId) -> Option<Place> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let text: &[u8] = &hir.text;
        let is_whole = !hir.has_errors && !hir.ran_out_of_stack && !bound.ran_out_of_stack;
        if !is_whole || text.len() != hir.source_len as usize {
            return None;
        }
        let first = self.first_ask_in(file, 0..u32::MAX);
        let mut start = first;
        // `checkVarDeclaredNamesNotShadowed` looks up the name of a `var` that the binder rejected.
        for it in bound.redeclarations.iter() {
            if matches!(it.decl, Decl::Var(_)) {
                start = start.min(self.start_of_declaration(file, it.decl));
            }
        }
        for symbol in bound.symbols.iter() {
            if symbol.decls.len() < 2 {
                continue;
            }
            let starts = |are_wanted: fn(&Decl) -> bool| {
                let wanted = symbol.decls.iter().filter(|&it| are_wanted(it));
                wanted.map(|&it| self.start_of_declaration(file, it)).min()
            };
            // A class has the exports of its namespace on its static side. `symbolIsValue` resolves their aliases.
            if symbol.decls.iter().any(|it| matches!(it, Decl::Module(_)))
                && let Some(class) = starts(|it| matches!(it, Decl::Class(_)))
            {
                start = start.min(class);
            }
            // The check of a class, an interface or a function reads the other declarations of its symbol.
            let is_read_with_the_others =
                |it: &Decl| matches!(it, Decl::Class(_) | Decl::Interface(_) | Decl::Fn(_));
            let read_together = || {
                symbol
                    .decls
                    .iter()
                    .filter(|&it| is_read_with_the_others(it))
            };
            let ends_behind_first =
                |it: &Decl| (self.loc_of_declaration(file, *it)).is_none_or(|loc| loc.end > first);
            if read_together().count() > 1
                && read_together().any(ends_behind_first)
                && let Some(first_of_them) = starts(is_read_with_the_others)
            {
                start = start.min(first_of_them);
            }
        }
        // The statement around it is checked as a whole. The body of a namespace is checked statement by statement.
        let is_around = |id: u32, it: &Stmt| {
            it.start <= start
                && start < it.loc.end
                && !matches!(it.kind, StmtKind::Module(_))
                && is_in_appropriate_context(bound, StmtId(id))
        };
        let statements = (0u32..).zip(hir.stmts.iter());
        let around = statements.filter(|&(id, it)| is_around(id, it));
        let outermost = around.map(|(_, it)| it.start).min();
        Some(Place::at(outermost.unwrap_or(start)))
    }
}

/// `getTargetOfImportEqualsDeclaration` for the `name` of an `import a = b.c`, with its aliases asked for as tsgo does.
pub(super) fn target_of_entity_name<'s, R: Resolve<'s> + ?Sized>(
    resolver: &R,
    (file, scope, names): (FileId, ScopeId, &[Atom]),
    is_type_only: bool,
) -> Option<Sym> {
    let all = SymFlags::VALUE | SymFlags::TYPE | SymFlags::NAMESPACE;
    let namespace = SymFlags::NAMESPACE;
    // `getSymbolOfPartOfRightHandSideOfImportEquals`: `import a = b` is a namespace, `import a = b.c` anything.
    let meaning = if names.len() == 1 { namespace } else { all };
    let part =
        |n: usize, meaning: SymFlags| resolver.resolve_entity(file, scope, &names[..n], meaning);
    let is_alias = |found: Sym| resolver.flags(found).contains(SymFlags::ALIAS);
    let target = part(names.len(), meaning);
    let first = || resolver.resolve_name(file, scope, names[0], namespace);
    if target.is_none() && first().is_none() {
        // `checkAndReportErrorForUsingTypeAsNamespace` reads the declared type of a type that is asked for a member.
        let types = SymFlags::TYPE.difference(namespace);
        let as_type = |found: Sym| resolver.resolve_alias_as(found, types);
        let is_type = || {
            let found = resolver.resolve_name(file, scope, names[0], types);
            (found.and_then(as_type)).is_some_and(|it| resolver.declared_type_can_ask(file, it))
        };
        if names.len() > 1 && is_type() {
            resolver.note_step_not_followed();
        }
        resolver.on_failed_to_resolve_symbol(file, scope, names[0], namespace);
    }
    for n in 1..names.len() {
        let as_namespace = |found: Sym| resolver.resolve_alias_as(found, namespace);
        let Some(container) = part(n, namespace).and_then(as_namespace) else {
            break;
        };
        let member = match n + 1 == names.len() {
            true => target,
            false => part(n + 1, namespace),
        };
        // `tryGetQualifiedNameAsValue` reads a name that lacks a member as a value: the types on the way.
        if member.is_none() || binds_exports_late(resolver, container) {
            resolver.note_step_not_followed();
            break;
        }
    }
    // In progress, an `import type` alias has its type-only mark in tsgo, and empty links in `alias_links`.
    if is_type_only {
        resolver.note_step_not_followed();
    }
    // `checkAndReportErrorForResolvingImportAliasToTypeOnlySymbol`: the longest name first, until one is type-only.
    for n in (1..=names.len()).rev() {
        let Some(found) = part(n, all).filter(|&found| is_alias(found)) else {
            continue;
        };
        if resolver.alias_links(found).type_only_declaration.is_some() {
            break;
        }
    }
    target
}

/// True if `getExportsOfSymbol(container)` checks computed names: of a class, or of `f[key] = value` for a function.
fn binds_exports_late<'s, R: Resolve<'s> + ?Sized>(resolver: &R, container: Sym) -> bool {
    resolver.flags(container).contains(SymFlags::CLASS)
        || (resolver.export(container, known::assignment_declaration)).is_some()
}

/// True if tsgo's check of this kind of expression asks for no alias itself. Every kind is on one side.
fn expression_asks_for_nothing(kind: ExprKind) -> bool {
    match kind {
        ExprKind::Missing
        | ExprKind::Null
        | ExprKind::True
        | ExprKind::False
        | ExprKind::Number(_)
        | ExprKind::String(_)
        | ExprKind::BigInt(_)
        | ExprKind::Template { .. }
        | ExprKind::Array(_)
        | ExprKind::Object(_)
        | ExprKind::Fn(_)
        | ExprKind::Unary { .. }
        | ExprKind::Binary { .. }
        | ExprKind::Cond { .. }
        | ExprKind::As { .. }
        | ExprKind::Satisfies { .. }
        | ExprKind::AsConst(_)
        | ExprKind::NonNull(_) => true,
        ExprKind::Ident(_)
        | ExprKind::PrivateIdentifier(_)
        | ExprKind::This
        | ExprKind::Super
        | ExprKind::Regex { .. }
        | ExprKind::TaggedTemplate(_)
        | ExprKind::Class(_)
        | ExprKind::Dot { .. }
        | ExprKind::Index { .. }
        | ExprKind::Call(_)
        | ExprKind::New(_)
        | ExprKind::Assign { .. }
        | ExprKind::Spread(_)
        | ExprKind::Await(_)
        | ExprKind::Yield { .. }
        | ExprKind::Instantiation { .. }
        | ExprKind::Jsx(_)
        | ExprKind::ImportCall { .. }
        | ExprKind::ImportMeta
        | ExprKind::NewTarget(_)
        | ExprKind::JsxText(_) => false,
    }
}

/// `expression_asks_for_nothing` for a type node.
fn type_asks_for_nothing(kind: TypeNodeKind) -> bool {
    match kind {
        TypeNodeKind::Keyword(keyword) => match keyword {
            Keyword::Any
            | Keyword::Unknown
            | Keyword::Never
            | Keyword::Void
            | Keyword::Undefined
            | Keyword::Null
            | Keyword::String
            | Keyword::Number
            | Keyword::Boolean
            | Keyword::BigInt
            | Keyword::Symbol
            | Keyword::Object => true,
            Keyword::This | Keyword::Intrinsic => false,
        },
        TypeNodeKind::StringLit(_)
        | TypeNodeKind::NumberLit(_)
        | TypeNodeKind::BigIntLit { .. }
        | TypeNodeKind::BoolLit(_)
        | TypeNodeKind::Array(_)
        | TypeNodeKind::Tuple(_)
        | TypeNodeKind::Union(_)
        | TypeNodeKind::Intersection(_)
        | TypeNodeKind::Fn(_)
        | TypeNodeKind::Object(_)
        | TypeNodeKind::Readonly(_) => true,
        TypeNodeKind::Error
        | TypeNodeKind::Heritage { .. }
        | TypeNodeKind::Ref { .. }
        | TypeNodeKind::Template { .. }
        | TypeNodeKind::Cond { .. }
        | TypeNodeKind::Infer(_)
        | TypeNodeKind::Mapped(_)
        | TypeNodeKind::IndexedAccess { .. }
        | TypeNodeKind::Keyof(_)
        | TypeNodeKind::UniqueSymbol
        | TypeNodeKind::Unique(_)
        | TypeNodeKind::JSDoc { .. }
        | TypeNodeKind::Typeof { .. }
        | TypeNodeKind::Import { .. }
        | TypeNodeKind::Predicate { .. } => false,
    }
}
