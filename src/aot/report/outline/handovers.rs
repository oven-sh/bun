use core::iter::once;
use core::mem::take;
use core::ops::Range;

use bun_sema::atom::Atom;
use bun_sema::bind::{BindingInitializer, BindingKind, Decl, FnOwner, Parent, PatParent, SymbolId};
use bun_sema::hir::{
    CallId, ExprId, ExprKind, File, Flags, FnId, ImportId, ParamId, PatKind, PropKey, StmtKind,
    TypeNodeId, TypeNodeKind,
};
use bun_sema::program::FileId;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

use super::tree::Tree;
use super::values::{EntryKind, MAX_DEFINITIONS, Source, Tracer, entries_of, sort_entries};
use super::{Links, Outline, last_token};
use crate::builtins::{BuiltinId, table};
use crate::ir::ids::ModuleId;
use crate::lower::class_position;
use crate::report::blocks::sort_by_offset;

const MAX_RELAYS_FOLLOWED: usize = 3;
const MAX_RECIPIENTS_OF_PARAMETER: usize = 2;
const GLOBALS_THAT_ONLY_LOOK: [&[u8]; 11] = [
    b"Array", b"BigInt", b"Boolean", b"JSON", b"Map", b"Math", b"Number", b"Set", b"String",
    b"WeakMap", b"WeakSet",
];
const STATIC_METHODS_THAT_ONLY_LOOK: [&[u8]; 8] = [
    b"all", b"entries", b"freeze", b"json", b"keys", b"ownKeys", b"resolve", b"values",
];

const STATIC_METHODS_THAT_CHANGE_SHAPE: [&[u8]; 6] = [
    b"assign",
    b"defineProperties",
    b"defineProperty",
    b"deleteProperty",
    b"set",
    b"setPrototypeOf",
];

/// The kinds that are more likely to be to blame come first.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(in crate::report) enum HandoverKind {
    Decorator,
    Cast,
    Bind,
    /// An argument, or the result of a function that is one.
    Call,
    /// The function in a field gets the object as its `this`.
    Receiver,
    Store,
    /// Into an object that the compiler knows.
    StoreByKey,
    Import,
    Throw,
    Builtin,
    Console,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Subject {
    TypeNamedAt(u32),
    Field(Atom),
    ObjectLiteralAt(u32),
    ArrayLiteralAt(u32),
}

/// A place where objects may get into the hands of code that the compiler can't see.
#[derive(Copy, Clone)]
pub(in crate::report) struct Handover {
    pub at: u32,
    pub subject: Subject,
    pub to: Recipient,
}

#[derive(Copy, Clone)]
pub(in crate::report) struct Recipient {
    pub kind: HandoverKind,
    /// Where the engine reports the call or the store.
    pub operation_at: u32,
    /// If it may be another one.
    pub module_of_operation: Option<ModuleId>,
    pub is_behind_relay: bool,
    file_of_import: Option<FileId>,
    /// The name that is called, and the index of the argument.
    argument: Option<(Atom, u32)>,
    /// The method whose result is cast, if it can be one of the program's.
    method: Option<Atom>,
}

impl Recipient {
    fn at(operation_at: u32, kind: HandoverKind) -> Recipient {
        Recipient {
            kind,
            operation_at,
            module_of_operation: None,
            is_behind_relay: false,
            file_of_import: None,
            argument: None,
            method: None,
        }
    }
}

pub(super) struct ForeignCall {
    at: u32,
    has_arguments: bool,
    is_builtin: bool,
    file_of_import: Option<FileId>,
    /// If the object can be one of the program's.
    method: Option<Atom>,
}

/// A function of the program that hands over what it gets.
pub(super) struct Relay {
    name: Atom,
    arguments: Range<u32>,
    to: Recipient,
}

pub(super) type RelaysByName = FxHashMap<Atom, Vec<Relay>>;

pub(in crate::report) fn is_method_of_collection(name: &[u8]) -> bool {
    use BuiltinId::{ArrayPrototype, MapPrototype, SetPrototype};
    table::find_name(name).is_some_and(|name| {
        let has_it = |prototype| table::own_member(prototype, name).is_some();
        [ArrayPrototype, MapPrototype, SetPrototype]
            .into_iter()
            .any(has_it)
    })
}

type Subjects = SmallVec<[Subject; 2]>;

/// With the start of each object literal among the subjects, and where the name of one of its fields is.
type Handovers = (Vec<Handover>, Vec<Relay>, Vec<(u32, u32)>);

/// Where they are written.
pub(in crate::report) type NamesInType = SmallVec<[u32; 2]>;

pub(super) fn names_in_type(hir: &File<'_>, written: TypeNodeId) -> NamesInType {
    let mut names = SmallVec::new();
    let mut pending: SmallVec<[TypeNodeId; 4]> = written.some().into_iter().collect();
    while let Some(next) = pending.pop() {
        match hir[next].kind {
            TypeNodeKind::Ref { name, args } => {
                names.extend(name.iter().next_back().map(|it| hir[it].pos()));
                pending.extend(hir.ids(args));
            }
            TypeNodeKind::Union(parts) => pending.extend(hir.ids(parts)),
            TypeNodeKind::Array(element) | TypeNodeKind::Readonly(element) => pending.push(element),
            _ => {}
        }
    }
    names
}

impl Tree<'_, '_> {
    /// With their types.
    pub(super) fn declared_fields(&self) -> impl Iterator<Item = (Atom, TypeNodeId)> {
        let hir = self.hir;
        let members = hir.members.iter().filter_map(|it| match it.key {
            PropKey::Name(name) | PropKey::Private(name) if it.func.is_none() => {
                Some((name, it.ty))
            }
            _ => None,
        });
        let properties = (hir.params.iter()).filter_map(move |it| match hir[it.pat].kind {
            PatKind::Ident(name) if it.flags.contains(Flags::PARAMETER_PROPERTY) => {
                Some((name, it.ty))
            }
            _ => None,
        });
        members.chain(properties)
    }

    fn is_own_class(&self, name: ExprId) -> bool {
        (self.symbol_of(name)).is_some_and(|it| self.bound.binding_kind(it) == BindingKind::Class)
    }

    /// A class expression may have a name of its own.
    fn name_of_class(&self, callee: ExprId) -> u32 {
        let hir = self.hir;
        if let Some(symbol) = self.symbol_of(callee)
            && let BindingInitializer::Expression(it) = self.bound.binding_initializer(hir, symbol)
            && let ExprKind::Class(class) = self.kind(hir.skip_type_assertions(it))
            && hir[class].name.is_some()
        {
            return hir[class].name_pos;
        }
        last_token(hir, callee)
    }

    fn recipient_of_arguments(&self, site: CallId, links: &Links<'_>) -> Option<Recipient> {
        let callee = self.callee(site);
        let (object, method) = self.named_member(callee).unwrap_or((callee, b""));
        let is_import = |&it: &SymbolId| self.bound.binding_kind(it) == BindingKind::Import;
        let at = last_token(self.hir, callee);
        if let Some(import) = self.symbol_of(object).filter(is_import) {
            let export = (links.export_behind_member)(callee);
            let export = export.or_else(|| (links.export_behind_import)(import));
            return Some(Recipient {
                file_of_import: export.map(|it| it.file),
                ..Recipient::at(at, HandoverKind::Import)
            });
        }
        let kind = match self.global(object) {
            b"" if self.function_at(callee).is_some() || self.is_own_class(callee) => return None,
            b"" => HandoverKind::Call,
            b"console" => HandoverKind::Console,
            global if GLOBALS_THAT_ONLY_LOOK.contains(&global) => return None,
            _ if STATIC_METHODS_THAT_ONLY_LOOK.contains(&method) => return None,
            _ => HandoverKind::Builtin,
        };
        Some(Recipient::at(at, kind))
    }

    /// The first argument of `Object.assign()` or the like.
    pub(super) fn object_reshaped_by(&self, site: CallId) -> Option<ExprId> {
        let (object, method) = self.named_member(self.callee(site))?;
        let changes_it = matches!(self.global(object), b"Object" | b"Reflect")
            && STATIC_METHODS_THAT_CHANGE_SHAPE.contains(&method);
        self.argument(site, 0).filter(|_| changes_it)
    }

    fn changes_shape_of_argument(&self, site: CallId) -> bool {
        let is_new = |it| matches!(self.kind(it), ExprKind::Object(_) | ExprKind::New(_));
        (self.object_reshaped_by(site)).is_some_and(|it| !is_new(it))
    }

    /// The call that gets the function, or the object literal that it's a method of.
    fn call_that_gets(&self, function: FnId) -> Option<CallId> {
        let FnOwner::Expr(mut argument) = self.bound.fns[function.idx()].owner else {
            return None;
        };
        while let Parent::Prop(property) = self.bound.parent_of_expr(argument) {
            argument = self.bound.prop_owner[property.idx()].some()?;
        }
        Some(self.call_with(argument)?.1)
    }

    /// What a value gives away: itself, or what it wraps.
    fn parts_of(&self, value: ExprId) -> SmallVec<[ExprId; 2]> {
        let hir = self.hir;
        let operand = |it: ExprId| match hir[it].kind {
            ExprKind::Spread(operand) => operand,
            _ => it,
        };
        match hir[hir.skip_type_assertions(value)].kind {
            ExprKind::Array(elements) => hir.ids(elements).map(operand).collect(),
            ExprKind::Object(properties) => {
                let values = properties.iter().map(|it| hir[it].value);
                values.filter(|it| it.is_some()).collect()
            }
            _ => [operand(value)].into_iter().collect(),
        }
    }

    fn declared_subjects(&self, value: ExprId) -> Subjects {
        let hir = self.hir;
        let mut value = hir.skip_type_assertions(value);
        while let ExprKind::Index { obj, .. } = self.kind(value) {
            value = hir.skip_type_assertions(obj);
        }
        if let ExprKind::Dot { name, .. } = hir.written_kind(value) {
            return once(Subject::Field(name)).collect();
        }
        let symbol = self.symbol_of(value);
        let declaration = symbol.and_then(|it| self.bound.symbol(it).decls.first().copied());
        let written = match declaration {
            Some(Decl::Var(name) | Decl::Param(name)) => match self.bound.pat_parent[name.idx()] {
                PatParent::Var(it) => hir[it].ty,
                PatParent::Param(it) => hir[it].ty,
                _ => TypeNodeId::NONE,
            },
            _ => TypeNodeId::NONE,
        };
        let names = names_in_type(hir, written).into_iter();
        names.map(Subject::TypeNamedAt).collect()
    }

    /// The name by which a function in another file, or a method, may be found.
    fn name_called(&self, site: CallId) -> Option<Atom> {
        let callee = self.callee(site);
        match self.kind(callee) {
            ExprKind::Ident(name) => Some(name),
            ExprKind::Dot { name, .. } => {
                (!is_method_of_collection(self.named_member(callee)?.1)).then_some(name)
            }
            _ => None,
        }
    }

    /// The parameter that `value` is, or is an element of.
    fn parameter_at(&self, value: ExprId) -> Option<ParamId> {
        let mut value = self.hir.skip_type_assertions(value);
        while let ExprKind::Index { obj, .. } = self.kind(value) {
            value = self.hir.skip_type_assertions(obj);
        }
        let symbol = self.symbol_of(value)?;
        let &[Decl::Param(name)] = self.bound.symbol(symbol).decls else {
            return None;
        };
        match self.bound.pat_parent[name.idx()] {
            PatParent::Param(parameter) => self.is_constant(symbol).then_some(parameter),
            _ => None,
        }
    }

    fn arguments_for(&self, parameter: ParamId) -> Option<Range<u32>> {
        let parameters = self.hir[self.bound.param_fn[parameter.idx()]].params;
        let index = parameters.position_of(parameter.idx())? as u32;
        match self.hir[parameter].flags.contains(Flags::REST) {
            true => Some(index..u32::MAX),
            false => Some(index..index + 1),
        }
    }

    /// Adds the arguments of the calls in this file.
    fn find_relays(&self, departures: &mut Vec<(ExprId, Recipient)>) -> Vec<Relay> {
        let (mut relays, mut counts) = (Vec::new(), FxHashMap::default());
        let mut pending = 0..departures.len();
        for _ in 0..MAX_RELAYS_FOLLOWED {
            let known = departures.len();
            for index in pending {
                let (value, to) = departures[index];
                if to.kind == HandoverKind::Call && to.argument.is_none() {
                    continue;
                }
                let to = Recipient {
                    is_behind_relay: true,
                    ..to
                };
                let parts = self.parts_of(value).into_iter();
                for parameter in parts.filter_map(|it| self.parameter_at(it)) {
                    let count: &mut usize = counts.entry(parameter).or_default();
                    *count += 1;
                    let arguments = self.arguments_for(parameter);
                    let Some(arguments) =
                        arguments.filter(|_| *count <= MAX_RECIPIENTS_OF_PARAMETER)
                    else {
                        continue;
                    };
                    let function = self.bound.param_fn[parameter.idx()];
                    for site in self.calls_of_function(function) {
                        let written = (0..).zip(self.hir.ids(self.hir[site].args));
                        let relayed = written.filter(|it| arguments.contains(&it.0));
                        departures.extend(relayed.map(|it| (it.1, to)));
                    }
                    let name = self.name_of_function(function);
                    relays.extend(name.map(|name| Relay {
                        name,
                        arguments,
                        to,
                    }));
                }
            }
            pending = known..departures.len();
        }
        relays
    }

    /// Each value that leaves, and who gets it.
    fn departures(&self, links: &Links<'_>) -> Vec<(ExprId, Recipient)> {
        let hir = self.hir;
        let mut departures = Vec::new();
        for expression in self.expressions() {
            match self.kind(expression) {
                ExprKind::Call(site) | ExprKind::New(site) | ExprKind::TaggedTemplate(site) => {
                    let Some(to) = self.recipient_of_arguments(site, links) else {
                        continue;
                    };
                    let name = match to.kind {
                        HandoverKind::Call | HandoverKind::Import => self.name_called(site),
                        _ => None,
                    };
                    for (index, value) in (0..).zip(hir.ids(hir[site].args)) {
                        let argument = name.map(|it| (it, index));
                        departures.push((value, Recipient { argument, ..to }));
                        if let ExprKind::Ident(_) = self.kind(value)
                            && let Some(function) = self.function_at(value)
                            && self.list_looped_over(site, 0).is_none()
                        {
                            departures.extend(self.results_of(function).map(|it| (it, to)));
                        }
                    }
                }
                ExprKind::Assign { target, value, .. } => {
                    if let Some((object, _)) = self.member(hir.skip_type_assertions(target)) {
                        let at = last_token(hir, object);
                        departures.push((value, Recipient::at(at, HandoverKind::Store)));
                    }
                }
                ExprKind::Fn(function) => {
                    let site = self.call_that_gets(function);
                    let site = site.filter(|&it| self.list_looped_over(it, 0).is_none());
                    if let Some(to) = site.and_then(|it| self.recipient_of_arguments(it, links)) {
                        departures.extend(self.results_of(function).map(|it| (it, to)));
                    }
                }
                _ => {}
            }
        }
        for statement in hir.stmts.iter() {
            if let StmtKind::Throw(value) = statement.kind
                && value.is_some()
            {
                departures.push((value, Recipient::at(statement.start, HandoverKind::Throw)));
            }
        }
        departures
    }

    /// Each value that gets a type by an assertion or by a declaration, and that type.
    fn typed_values(&self) -> impl Iterator<Item = (ExprId, TypeNodeId)> {
        let hir = self.hir;
        let asserted = hir.exprs.iter().filter_map(|it| match it.kind {
            ExprKind::As { expr, ty } => Some((expr, ty)),
            _ => None,
        });
        let declared = hir.var_decls.iter().map(|it| (it.init, it.ty));
        let functions = (0..hir.fns.len() as u32).map(FnId);
        let returned = (functions.filter(move |&it| hir[it].ret.is_some()))
            .flat_map(move |it| self.results_of(it).map(move |result| (result, hir[it].ret)));
        (asserted.chain(declared).chain(returned)).filter(|it| it.0.is_some() && it.1.is_some())
    }
}

impl Tracer<'_, '_, '_> {
    /// Nothing if the value isn't from outside.
    fn cast_of(&mut self, value: ExprId, at: u32, links: &Links<'_>) -> Option<Recipient> {
        let (tree, cast) = (self.tree, Recipient::at(at, HandoverKind::Cast));
        let site = match self.trace(value, 0).source {
            Source::Made(it) if let ExprKind::Call(site) = tree.kind(it) => site,
            Source::Global(_) => return Some(cast),
            _ => return None,
        };
        let (callee, maker) = (tree.callee(site), tree.recipient_of_arguments(site, links));
        let method = match (maker.map(|it| it.kind), tree.kind(callee)) {
            (Some(HandoverKind::Call), ExprKind::Dot { name, .. }) => Some(name),
            _ => None,
        };
        tree.function_at(callee).is_none().then_some(Recipient {
            file_of_import: maker.and_then(|it| it.file_of_import),
            method: method.filter(|_| !tree.returns_data(site)),
            ..cast
        })
    }

    pub(super) fn find_handovers(&mut self, links: &Links<'_>) -> Handovers {
        let (tree, hir) = (self.tree, self.tree.hir);
        let mut handovers = Vec::new();
        let mut add = |at, to, subjects: Subjects| {
            handovers.extend(
                subjects
                    .into_iter()
                    .map(|subject| Handover { at, subject, to }),
            );
        };
        for &(_, decorator) in hir.decorators.iter() {
            let at = hir[decorator].pos;
            let class = self.outline.name_of_class_at(at).map(Subject::TypeNamedAt);
            let to = Recipient::at(at, HandoverKind::Decorator);
            add(at, to, class.into_iter().collect());
        }
        for (value, written) in tree.typed_values() {
            let (names, at) = (names_in_type(hir, written), hir[written].pos);
            if !names.is_empty()
                && let Some(cast) = self.cast_of(value, at, links)
            {
                let subjects = names.into_iter().map(Subject::TypeNamedAt).collect();
                add(at, cast, subjects);
            }
        }
        let (mut sources, mut departures) = (Vec::new(), tree.departures(links));
        let relays = tree.find_relays(&mut departures);
        for (value, to) in departures {
            for part in tree.parts_of(value) {
                let at = hir[part].pos;
                let mut subjects = tree.declared_subjects(part);
                if let ExprKind::This = tree.kind(part) {
                    subjects.extend(self.outline.name_of_class_at(at).map(Subject::TypeNamedAt));
                }
                let value = self.trace(part, 0);
                if let (Source::Made(made), false) = (value.source, value.is_in_field) {
                    sources.push((at, to, tree.range(made), value.is_outermost));
                }
                add(at, to, subjects);
            }
        }

        let mut objects = FxHashMap::default();
        for expression in tree.expressions() {
            if let ExprKind::New(_) | ExprKind::Object(_) | ExprKind::Array(_) =
                tree.kind(expression)
            {
                objects.insert(tree.range(expression), expression);
            }
        }
        sort_entries(&mut self.entries);
        let entries_of = |holder| {
            let entries = entries_of(&self.entries, holder).iter();
            let values = entries.filter(|it| !matches!(it.kind, EntryKind::MappedList { .. }));
            values.take(MAX_DEFINITIONS).map(|it| it.value.clone())
        };
        let (mut literals, mut fields) = (FxHashSet::default(), Vec::new());
        for (at, to, source, is_whole) in sources {
            let held = entries_of(source.clone());
            let held = held.flat_map(|it| once(it.clone()).chain(entries_of(it)));
            let mut subjects = Subjects::new();
            let objects_given = is_whole.then_some(source).into_iter().chain(held);
            for &object in objects_given.filter_map(|it| objects.get(&it)) {
                let start = hir[object].pos;
                match tree.kind(object) {
                    ExprKind::New(site) => {
                        subjects.push(Subject::TypeNamedAt(tree.name_of_class(tree.callee(site))));
                    }
                    ExprKind::Object(properties) => {
                        subjects.push(Subject::ObjectLiteralAt(start));
                        if literals.insert(object) {
                            let named = properties.iter().map(|it| hir[it]);
                            let named = named.filter(|it| matches!(it.key, PropKey::Name(_)));
                            fields.extend(named.map(|it| (start, it.pos)));
                        }
                    }
                    _ => subjects.push(Subject::ArrayLiteralAt(start)),
                }
            }
            add(at, to, subjects);
        }
        sort_by_offset(&mut fields, |it: &(u32, u32)| it.0);
        (handovers, relays, fields)
    }
}

/// A name that two functions have doesn't tell which one is called.
pub(super) fn collect_relays(outlines: &mut [Option<Outline>]) -> RelaysByName {
    let mut counts: FxHashMap<Atom, u32> = FxHashMap::default();
    for &name in outlines
        .iter()
        .flatten()
        .flat_map(|it| &it.names_of_functions)
    {
        *counts.entry(name).or_default() += 1;
    }
    let mut by_name = RelaysByName::default();
    for (module, outline) in outlines.iter_mut().enumerate() {
        let relays = outline.iter_mut().flat_map(|it| take(&mut it.relays));
        for mut relay in relays.filter(|it| counts.get(&it.name) == Some(&1)) {
            relay.to.module_of_operation = Some(ModuleId::from_word(module as u32));
            by_name.entry(relay.name).or_default().push(relay);
        }
    }
    by_name
}

impl Outline {
    pub(super) fn add_types(&mut self, tree: &Tree<'_, '_>) {
        let hir = tree.hir;
        let interfaces = hir.interfaces.iter().map(|it| (it.name_pos, it.members));
        let aliases = hir.aliases.iter().filter_map(|it| match hir[it.ty].kind {
            TypeNodeKind::Object(members) => Some((it.name_pos, members)),
            _ => None,
        });
        for (name, members) in interfaces.chain(aliases) {
            let fields = members.iter().map(|it| (name, hir[it].name_pos));
            self.fields_of_types.extend(fields);
        }
        let fields = tree.declared_fields();
        self.types_of_fields = (fields.map(|it| (it.0, names_in_type(hir, it.1)))).collect();
    }

    pub(super) fn add_names_of_types(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let (hir, bound) = (tree.hir, tree.bound);
        for symbol in (0..bound.symbols.len() as u32).map(SymbolId) {
            let name = match bound.symbol(symbol).decls.first() {
                Some(&Decl::Alias(it)) => hir[it].name_pos,
                Some(&Decl::Class(it)) => class_position(&hir[it]),
                Some(&Decl::Interface(it)) => hir[it].name_pos,
                Some(Decl::Var(_)) => match bound.binding_initializer(hir, symbol) {
                    BindingInitializer::Expression(it)
                        if let value = hir.skip_type_assertions(it)
                            && let ExprKind::Class(class) = tree.kind(value) =>
                    {
                        tree.name_of_class_expression(value, class)
                    }
                    _ => continue,
                },
                _ => continue,
            };
            self.names_of_types.push((symbol, name));
        }
        for (id, import) in (0..).map(ImportId).zip(hir.imports.iter()) {
            let default = (import.default.is_some()).then_some(Decl::ImportDefault(id));
            let named = import.named.iter();
            let names = (default.map(|it| (it, import.default_pos)).into_iter())
                .chain(named.map(|it| (Decl::ImportSpec(it), hir[it].pos)));
            for (declaration, at) in names {
                let symbol = bound.declared_symbol(declaration).some();
                let target = symbol.and_then(|it| {
                    (links.export_behind_import)(it)
                        .or_else(|| (links.declaration_behind_import)(it))
                });
                self.imported_names.extend(target.map(|it| (at, it)));
            }
        }
    }

    pub(super) fn add_foreign_calls(&mut self, tree: &Tree<'_, '_>, links: &Links<'_>) {
        let hir = tree.hir;
        for expression in tree.expressions() {
            if let ExprKind::Call(site) | ExprKind::New(site) | ExprKind::TaggedTemplate(site) =
                tree.kind(expression)
                && (hir[site].args.len() > 0 || links.is_in_program)
                && tree.function_at(tree.callee(site)).is_none()
                && !tree.is_own_class(tree.callee(site))
            {
                let to = tree.recipient_of_arguments(site, links);
                let at = last_token(hir, tree.callee(site));
                self.foreign_calls.push(ForeignCall {
                    at,
                    has_arguments: hir[site].args.len() > 0,
                    is_builtin: to.is_none_or(|it| it.kind >= HandoverKind::Builtin),
                    file_of_import: to.and_then(|it| it.file_of_import),
                    method: match (to.map(|it| it.kind), tree.kind(tree.callee(site))) {
                        (Some(HandoverKind::Call), ExprKind::Dot { name, .. }) => Some(name),
                        _ => None,
                    },
                });
                if tree.changes_shape_of_argument(site) {
                    self.calls_that_change_shapes.push(at);
                }
            }
        }
        sort_by_offset(&mut self.foreign_calls, |it| it.at);
    }

    pub(super) fn follow_relays(&mut self, relays: &RelaysByName) {
        let mut pending = 0..self.handovers.len();
        for _ in 0..MAX_RELAYS_FOLLOWED {
            let known = self.handovers.len();
            for index in pending {
                let handover = self.handovers[index];
                let Some((name, argument)) = handover.to.argument else {
                    continue;
                };
                let relays = relays.get(&name).into_iter().flatten();
                let relays = relays.filter(|it| it.arguments.contains(&argument));
                (self.handovers)
                    .extend(relays.map(|&Relay { to, .. }| Handover { to, ..handover }));
            }
            pending = known..self.handovers.len();
        }
    }

    pub(super) fn forget_own_calls(
        &mut self,
        own_files: &FxHashSet<FileId>,
        own_names: &FxHashSet<Atom>,
    ) {
        let is_foreign = |file: Option<FileId>| !file.is_some_and(|it| own_files.contains(&it));
        let is_own = |method: Option<Atom>| method.is_some_and(|it| own_names.contains(&it));
        (self.handovers).retain(|it| is_foreign(it.to.file_of_import) && !is_own(it.to.method));
        self.handovers.shrink_to_fit();
        (self.foreign_calls).retain(|it| is_foreign(it.file_of_import) && !is_own(it.method));
        self.foreign_calls.shrink_to_fit();
    }

    pub(super) fn forget_fields_but(&mut self, typed: &FxHashSet<Atom>) {
        (self.handovers)
            .retain(|it| !matches!(it.subject, Subject::Field(it) if !typed.contains(&it)));
    }

    fn foreign_call_at(&self, offset: u32) -> Option<&ForeignCall> {
        let found = self.foreign_calls.binary_search_by_key(&offset, |it| it.at);
        Some(&self.foreign_calls[found.ok()?])
    }

    /// At a call with arguments, unless the function may be the program's.
    pub(in crate::report) fn is_foreign_call(&self, offset: u32) -> bool {
        (self.foreign_call_at(offset)).is_some_and(|it| it.has_arguments)
    }

    /// The object may be the program's.
    pub(in crate::report) fn is_call_of_foreign_method(&self, offset: u32) -> bool {
        (self.foreign_call_at(offset)).is_some_and(|it| it.method.is_some())
    }

    pub(in crate::report) fn is_call_of_builtin(&self, offset: u32) -> bool {
        (self.foreign_call_at(offset)).is_some_and(|it| it.is_builtin)
    }

    /// `Object.assign()` and the like.
    pub(in crate::report) fn calls_that_change_shapes(&self) -> &[u32] {
        &self.calls_that_change_shapes
    }

    pub(in crate::report) fn handovers(&self) -> &[Handover] {
        &self.handovers
    }

    /// Where the names of an interface or of a type alias, and of one of its fields, are.
    pub(in crate::report) fn fields_of_types(&self) -> &[(u32, u32)] {
        &self.fields_of_types
    }

    /// One for each declaration.
    pub(in crate::report) fn types_of_fields(&self) -> &[(Atom, NamesInType)] {
        &self.types_of_fields
    }

    /// Where their names are.
    pub(in crate::report) fn fields_of_literal(&self, start: u32) -> impl Iterator<Item = u32> {
        let first = self.fields_of_literals.partition_point(|it| it.0 < start);
        let fields = self.fields_of_literals[first..].iter();
        fields.take_while(move |it| it.0 == start).map(|it| it.1)
    }
}
