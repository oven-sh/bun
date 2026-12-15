use super::answers::{ClassDeclaration, ClassParent, ClassRef, FunctionRef};
use super::class_stores::find_prototype_object_held_by;
use super::constructor_evidence::{
    FunctionAtPath, find_function_at_path, find_only_call, find_operands_of_copying_call,
};
use super::constructor_function_parents::LinkedFunctions;
use super::queries::Queries;
use crate::atom::{Atom, known};
use crate::bind::{
    Binding, BindingInitializer, BindingKind, Bound, Decl, Parent, PatParent, SymbolId,
};
use crate::check::Program;
use crate::hir::{
    self, BinOp, Branches, ExprId, ExprKind, ExprTag, Flags, FnId, FnKind, IdList, MemberKey,
    PatKind, PropId, Span, is_proto_setter,
};
use crate::program::FileId;
use crate::session::Arena;
use crate::util::{FxHashMap, FxHashSet, SharedSort};
use bun_sort::SortByNumber;
use bun_threading::Guarded;
use std::sync::OnceLock;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum PrototypeOperation {
    SetPrototype {
        object: u32,
        parent: u32,
    },
    CreateObject {
        parent: u32,
    },
    LinkClasses {
        child: u32,
        parent: u32,
    },
    CopyProperties {
        target: u32,
    },
    CallFunction {
        receiver: u32,
    },
    DefineProperty {
        object: u32,
        key: u32,
        descriptor: u32,
    },
    DefineProperties {
        object: u32,
        descriptors: u32,
    },
    /// `__publicField(this, "name", value)`: defines a field that the object has and stores one that it lacks.
    DefineField {
        object: u32,
        key: u32,
        value: u32,
    },
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum NamedValue {
    Class(ClassRef),
    Function(FunctionRef),
    PrototypeOperation(PrototypeOperation),
}

pub trait NamedValues: Sync {
    fn find_named_value(&self, file: FileId, expression: ExprId) -> Option<NamedValue>;

    fn find_library_declaration(&self, _: FileId, _: ExprId) -> Option<ClassDeclaration> {
        None
    }

    fn find_library_export(&self, _specifier: Atom, _name: Atom) -> Option<ClassDeclaration> {
        None
    }

    fn find_class_passed_to_mixin(
        &self,
        _mixin: FunctionRef,
        _index: u32,
    ) -> Option<ClassDeclaration> {
        None
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum LinkEnd {
    Declaration(ClassDeclaration),
    LibraryDeclaration(ClassDeclaration),
    Parameter {
        function: FnId,
        index: u32,
    },
    /// A parent that an expression names, which is no declaration in sight.
    Value,
}

impl LinkEnd {
    pub(super) fn as_parent(self) -> Option<ClassParent> {
        match self {
            LinkEnd::Declaration(declaration) => Some(ClassParent::Declared(declaration)),
            LinkEnd::LibraryDeclaration(declaration) => Some(ClassParent::Library(declaration)),
            LinkEnd::Parameter { .. } | LinkEnd::Value => None,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) struct PrototypeLink {
    pub(super) child: LinkEnd,
    pub(super) parent: LinkParent,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum LinkParent {
    Named(LinkEnd),
    Unknown,
    /// The prototype object is a literal that names no parent: another statement may name one.
    PlainLiteral,
}

impl LinkParent {
    pub(super) fn named(self) -> Option<LinkEnd> {
        match self {
            LinkParent::Named(end) => Some(end),
            LinkParent::Unknown | LinkParent::PlainLiteral => None,
        }
    }
}

impl From<Option<LinkEnd>> for LinkParent {
    fn from(end: Option<LinkEnd>) -> LinkParent {
        end.map_or(LinkParent::Unknown, LinkParent::Named)
    }
}

#[derive(Copy, Clone)]
pub(super) struct FunctionCall {
    pub(super) call: ExprId,
    pub(super) callee: FunctionRef,
}

pub(in crate::check) struct PrototypeLinks<'s> {
    links_of_declarations: &'s [PrototypeLink],
    links_of_parameters: &'s [(FnId, PrototypeLink)],
    calls: &'s [FunctionCall],
    calls_passing_parameters: &'s [(FnId, FunctionCall)],
    calls_passing_this: &'s [(FnId, FunctionCall)],
    /// Functions of the file, each with a function that passes it its own receiver.
    receivers_passed: &'s [(FnId, FnId)],
    /// The same for functions that are only known by the name that they are read under.
    receivers_passed_by_name: &'s [(Atom, FnId)],
    copied_literals: &'s [(FnId, ExprId)],
    functions_sharing_prototype_objects: &'s [FnId],
    pub(super) linked_functions: OnceLock<LinkedFunctions<'s>>,
    pub(super) declarations_used_like_constructors: OnceLock<&'s [SymbolId]>,
    pub(super) declarations_named_by_new: OnceLock<&'s [SymbolId]>,
    pub(super) methods_called_off_new_objects: OnceLock<&'s [Atom]>,
    pub(super) functions_named_through_variables: OnceLock<&'s [FnId]>,
    pub(super) functions_constructed_at_paths: OnceLock<&'s [FnId]>,
    pub(super) initializers_at_paths: OnceLock<&'s [(FnId, FnId)]>,
    pub(super) constructor_symbols: OnceLock<&'s [SymbolId]>,
    pub(super) constructor_member_names: OnceLock<&'s [Atom]>,
    pub(super) parameters_seen_to_be_constructors: OnceLock<&'s [(FnId, u32)]>,
    pub(super) parameters_used_like_constructors: OnceLock<&'s [(FnId, u32)]>,
    pub(super) functions_handing_this_on: OnceLock<&'s [FnId]>,
    links_of_parameters_followed: Guarded<FxHashMap<FnId, &'s [PrototypeLink]>>,
}

fn entries_of<T>(entries: &[(FnId, T)], function: FnId) -> &[(FnId, T)] {
    if entries.is_empty() {
        return entries;
    }
    let start = entries.partition_point(|entry| entry.0 < function);
    let rest = &entries[start..];
    let len = rest.iter().take_while(|entry| entry.0 == function).count();
    &rest[..len]
}

impl<'s> PrototypeLinks<'s> {
    pub(super) fn links_of_declarations(&self) -> &'s [PrototypeLink] {
        self.links_of_declarations
    }

    pub(super) fn links_of_parameters_of(&self, function: FnId) -> &'s [(FnId, PrototypeLink)] {
        entries_of(self.links_of_parameters, function)
    }

    pub(super) fn calls(&self) -> &'s [FunctionCall] {
        self.calls
    }

    pub(super) fn calls_passing_parameters_of(&self, function: FnId) -> &'s [(FnId, FunctionCall)] {
        entries_of(self.calls_passing_parameters, function)
    }

    pub(super) fn links_of_parameters_followed_of(
        &self,
        function: FnId,
    ) -> Option<&'s [PrototypeLink]> {
        self.links_of_parameters_followed
            .lock()
            .get(&function)
            .copied()
    }

    pub(super) fn keep_links_of_parameters_followed(
        &self,
        function: FnId,
        links: &'s [PrototypeLink],
    ) {
        self.links_of_parameters_followed
            .lock()
            .entry(function)
            .or_insert(links);
    }

    pub(super) fn all_calls_passing_parameters(&self) -> &'s [(FnId, FunctionCall)] {
        self.calls_passing_parameters
    }

    pub(super) fn calls_passing_this_of(&self, function: FnId) -> &'s [(FnId, FunctionCall)] {
        entries_of(self.calls_passing_this, function)
    }

    pub(super) fn receivers_passed_to(&self, function: FnId) -> &'s [(FnId, FnId)] {
        entries_of(self.receivers_passed, function)
    }

    pub(super) fn receivers_passed_by_name(&self, name: Atom) -> &'s [(Atom, FnId)] {
        let passed = self.receivers_passed_by_name;
        let start = passed.partition_point(|entry| entry.0.0 < name.0);
        let count = passed[start..].partition_point(|entry| entry.0 == name);
        &passed[start..start + count]
    }

    pub(super) fn shares_prototype_object(&self, function: FnId) -> bool {
        self.functions_sharing_prototype_objects
            .binary_search(&function)
            .is_ok()
    }

    pub(super) fn copied_literals_of(&self, function: FnId) -> &'s [(FnId, ExprId)] {
        entries_of(self.copied_literals, function)
    }
}

#[derive(Default)]
pub(in crate::check) struct LinksOfFile<'s> {
    links: OnceLock<PrototypeLinks<'s>>,
    functions_at_paths: OnceLock<&'s [FunctionAtPath<'s>]>,
}

impl<'s> Program<'s> {
    fn aot_links_of(&self, file: FileId) -> &'s LinksOfFile<'s> {
        let of_files: &'s [LinksOfFile<'s>] = *self.aot_prototype_links.get_or_init(|| {
            let arena = self.session.arena();
            &*arena.alloc_slice_fill_default(self.files.modules.len())
        });
        &of_files[file.idx()]
    }

    fn aot_prototype_links_of(&self, file: FileId) -> &'s OnceLock<PrototypeLinks<'s>> {
        &self.aot_links_of(file).links
    }

    pub(super) fn aot_functions_at_paths_of(
        &self,
        file: FileId,
    ) -> &'s OnceLock<&'s [FunctionAtPath<'s>]> {
        &self.aot_links_of(file).functions_at_paths
    }

    /// Frees the tables of links followed. They're on the regular heap, and what lies in an arena
    /// is never dropped.
    pub(in crate::check) fn release_prototype_links(&mut self) {
        let Some(of_files) = self.aot_prototype_links.get() else {
            return;
        };
        for links in of_files.iter().filter_map(|of_file| of_file.links.get()) {
            *links.links_of_parameters_followed.lock() = FxHashMap::default();
        }
    }
}

pub(super) fn list_in<'s, T: Copy>(arena: &'s Arena, items: &[T]) -> &'s [T] {
    match items.is_empty() {
        true => &[],
        false => arena.alloc_slice_copy(items),
    }
}

#[derive(Copy, Clone)]
pub(super) struct EndFinder<'c, 'p, 's> {
    file: FileId,
    hir: &'p hir::File<'s>,
    bound: &'p Bound<'s>,
    named_values: &'c dyn NamedValues,
    paths: &'s [FunctionAtPath<'s>],
}

impl EndFinder<'_, '_, '_> {
    fn find_function_at_path(&self, expression: ExprId) -> Option<FunctionRef> {
        let function = find_function_at_path(self.paths, self.hir, self.bound, expression)?;
        Some(FunctionRef {
            file: self.file,
            function,
        })
    }

    pub(super) fn find_parameter(&self, reference: ExprId) -> Option<LinkEnd> {
        let Binding::Symbol(symbol) = self.bound.binding(reference) else {
            return None;
        };
        if self.bound.binding_kind(symbol) != BindingKind::Parameter
            || !self.bound.is_stable_beside_evals(symbol)
        {
            return None;
        }
        let &[Decl::Param(pattern)] = self.bound.symbol(symbol).decls else {
            return None;
        };
        let PatParent::Param(parameter) = self.bound.pat_parent[pattern.idx()] else {
            return None;
        };
        let is_plain_name = matches!(self.hir[pattern].kind, PatKind::Ident(_))
            && !self.hir[parameter].flags.contains(Flags::REST);
        let function = self.bound.param_fn[parameter.idx()];
        if !is_plain_name || function == FnId::NONE {
            return None;
        }
        let index = self.hir[function].params.position_of(parameter.idx())? as u32;
        Some(LinkEnd::Parameter { function, index })
    }

    pub(super) fn find_referenced_parameter(&self, expression: ExprId) -> Option<LinkEnd> {
        let expression = self.hir.skip_type_assertions(expression);
        match self.hir[expression].kind {
            ExprKind::Ident(_) => self.find_parameter(expression),
            _ => None,
        }
    }

    pub(super) fn find_end(&self, expression: ExprId) -> Option<LinkEnd> {
        match self.named_values.find_named_value(self.file, expression) {
            Some(NamedValue::Class(class)) => {
                Some(LinkEnd::Declaration(ClassDeclaration::Class(class)))
            }
            Some(NamedValue::Function(function)) => {
                Some(LinkEnd::Declaration(ClassDeclaration::Function(function)))
            }
            Some(NamedValue::PrototypeOperation(_)) => None,
            None => {
                let declaration = self
                    .named_values
                    .find_library_declaration(self.file, expression);
                let declaration = declaration.map(LinkEnd::LibraryDeclaration);
                let declaration = declaration.or_else(|| {
                    let function = self.find_function_at_path(expression)?;
                    Some(LinkEnd::Declaration(ClassDeclaration::Function(function)))
                });
                declaration.or_else(|| self.find_referenced_parameter(expression))
            }
        }
    }

    /// What every call of the file passes for a parameter, through parameters of the callers.
    pub(super) fn find_only_end_passed(
        &self,
        calls: &[FunctionCall],
        parameter: LinkEnd,
    ) -> Option<LinkEnd> {
        let mut end = parameter;
        let mut followed = FxHashSet::default();
        while let LinkEnd::Parameter { function, index } = end {
            if !followed.insert(end) {
                return None;
            }
            if let Some(call) = find_only_call(self.hir, self.bound, function) {
                let mut arguments = (self.hir.ids(self.hir[call].args)).take(index as usize + 1);
                if arguments.clone().any(|argument| self.is_spread(argument)) {
                    return None;
                }
                end = self.find_end(arguments.nth(index as usize)?)?;
                continue;
            }
            let callee = FunctionRef {
                file: self.file,
                function,
            };
            let mut passed = None;
            for call in calls.iter().filter(|call| call.callee == callee) {
                let argument = self.find_end_at(call.call, index)?;
                if passed.is_some_and(|known| known != argument) {
                    return None;
                }
                passed = Some(argument);
            }
            end = passed?;
        }
        Some(end)
    }

    /// A variable of the program, or a path of names that begins at one.
    fn is_path_of_names(&self, expression: ExprId) -> bool {
        let expression = self.hir.skip_type_assertions(expression);
        match self.hir[expression].kind {
            ExprKind::Ident(_) => matches!(self.bound.binding(expression), Binding::Symbol(_)),
            ExprKind::Dot { obj, .. } => self.is_path_of_names(obj),
            _ => false,
        }
    }

    /// A parameter, whether or not the function stores into it: `if (Base === undefined) Base = Object;`.
    pub(super) fn is_parameter(&self, expression: ExprId) -> bool {
        let expression = self.hir.skip_type_assertions(expression);
        match (self.hir[expression].kind, self.bound.binding(expression)) {
            (ExprKind::Ident(_), Binding::Symbol(symbol)) => {
                self.bound.binding_kind(symbol) == BindingKind::Parameter
            }
            _ => false,
        }
    }

    /// `expression` is a constructor that a name, or a path of names, holds.
    pub(super) fn find_value(&self, expression: ExprId) -> Option<LinkEnd> {
        self.is_path_of_names(expression).then_some(LinkEnd::Value)
    }

    /// `Base.prototype`, `lib.Base.prototype`
    fn find_owner_that_is_value(&self, expression: ExprId) -> Option<LinkEnd> {
        match self
            .hir
            .member_key(self.hir.skip_type_assertions(expression))?
        {
            (owner, MemberKey::Name(name)) if name == known::prototype => self.find_value(owner),
            _ => None,
        }
    }

    /// `Object.create(Base.prototype)`, `new Base()`
    fn find_value_above_created_object(&self, created: ExprId) -> Option<LinkEnd> {
        let created = self.hir.skip_type_assertions(created);
        if let ExprKind::New(site) = self.hir[created].kind {
            return self.find_value(self.hir[site].callee);
        }
        let NamedValue::PrototypeOperation(PrototypeOperation::CreateObject { parent }) =
            self.find_callee(created)?
        else {
            return None;
        };
        self.find_owner_that_is_value(self.find_argument(created, parent)?)
    }

    fn find_owner_of_prototype_object(&self, expression: ExprId) -> Option<LinkEnd> {
        let expression = self.hir.skip_type_assertions(expression);
        if let ExprKind::Binary {
            op: BinOp::And,
            left,
            right,
        } = self.hir[expression].kind
        {
            let owner = self.find_owner_of_prototype_object(right)?;
            return (self.find_end(left) == Some(owner)).then_some(owner);
        }
        match self.hir.member_key(expression)? {
            (owner, MemberKey::Name(name)) if name == known::prototype => self.find_end(owner),
            (_, MemberKey::Name(_) | MemberKey::PrivateName(_) | MemberKey::Computed(_)) => None,
        }
    }

    fn arguments(&self, call: ExprId) -> impl Iterator<Item = ExprId> + Clone + '_ {
        let arguments = match self.hir[call].kind {
            ExprKind::Call(site) => self.hir[site].args,
            _ => IdList::EMPTY,
        };
        self.hir.ids(arguments)
    }

    pub(super) fn arguments_in_front_of_spread(
        &self,
        call: ExprId,
    ) -> impl Iterator<Item = ExprId> + '_ {
        self.arguments(call)
            .take_while(|&argument| !self.is_spread(argument))
    }

    fn is_spread(&self, argument: ExprId) -> bool {
        matches!(self.hir[argument].kind, ExprKind::Spread(_))
    }

    /// True if an argument ahead of any spread one may be an end of a link, a parameter or `this`, by its form.
    fn has_linkable_argument(&self, call: ExprId) -> bool {
        self.arguments(call)
            .take_while(|&argument| !self.is_spread(argument))
            .any(|argument| self.is_linkable(argument))
    }

    fn is_linkable(&self, argument: ExprId) -> bool {
        !matches!(
            self.hir[self.hir.skip_type_assertions(argument)].kind,
            ExprKind::Number(_)
                | ExprKind::String(_)
                | ExprKind::BigInt(_)
                | ExprKind::Decimal(_)
                | ExprKind::Template { .. }
                | ExprKind::Regex { .. }
                | ExprKind::True
                | ExprKind::False
                | ExprKind::Null
                | ExprKind::Object(_)
                | ExprKind::Array(_)
        )
    }

    fn find_argument(&self, call: ExprId, index: u32) -> Option<ExprId> {
        let mut arguments = self.arguments(call).take(index as usize + 1);
        if arguments.clone().any(|argument| self.is_spread(argument)) {
            return None;
        }
        arguments.nth(index as usize)
    }

    fn find_end_at(&self, call: ExprId, index: u32) -> Option<LinkEnd> {
        self.find_end(self.find_argument(call, index)?)
    }

    fn find_owner_of_prototype_object_at(&self, call: ExprId, index: u32) -> Option<LinkEnd> {
        self.find_owner_of_prototype_object(self.find_argument(call, index)?)
    }

    pub(super) fn find_position_of_argument(&self, call: ExprId, argument: ExprId) -> Option<u32> {
        let before = self.arguments(call).take_while(|&other| other != argument);
        if before.clone().any(|other| self.is_spread(other)) || self.is_spread(argument) {
            return None;
        }
        let position = before.count();
        (position < self.arguments(call).count()).then_some(position as u32)
    }

    pub(super) fn find_callee(&self, call: ExprId) -> Option<NamedValue> {
        let ExprKind::Call(site) = self.hir[call].kind else {
            return None;
        };
        self.named_values
            .find_named_value(self.file, self.hir[site].callee)
    }

    fn find_called_member(&self, call: ExprId) -> Option<(ExprId, MemberKey)> {
        let ExprKind::Call(site) = self.hir[call].kind else {
            return None;
        };
        self.hir
            .member_key(self.hir.skip_type_assertions(self.hir[site].callee))
    }

    fn is_literal_without_parent(&self, value: ExprId) -> bool {
        let ExprKind::Object(properties) = self.hir[self.hir.skip_type_assertions(value)].kind
        else {
            return false;
        };
        (properties.iter()).all(|property| !is_proto_setter(&self.hir[property]))
    }

    fn find_parent_in_literal(&self, properties: Span<PropId>) -> Option<LinkEnd> {
        let mut properties = properties.iter();
        let parent = properties.find(|&property| is_proto_setter(&self.hir[property]))?;
        self.find_owner_of_prototype_object(self.hir[parent].value)
    }

    fn find_arm_for_declaration(&self, test: ExprId, arms: Branches) -> Option<ExprId> {
        let ExprKind::Binary { op, left, right } = self.hir[test].kind else {
            return None;
        };
        let arm = match op {
            BinOp::EqEq | BinOp::EqEqEq => arms.no,
            BinOp::NotEq | BinOp::NotEqEq => arms.yes,
            _ => return None,
        };
        let is_null = |side: ExprId| matches!(self.hir[side].kind, ExprKind::Null);
        let compared = match (is_null(left), is_null(right)) {
            (false, true) => left,
            (true, false) => right,
            _ => return None,
        };
        self.find_end(compared).map(|_| arm)
    }

    fn find_initializer_of_variable(&self, reference: ExprId) -> Option<ExprId> {
        let Binding::Symbol(symbol) = self.bound.binding(reference) else {
            return None;
        };
        if self.bound.binding_kind(symbol) == BindingKind::Parameter
            || !self.bound.is_stable_beside_evals(symbol)
        {
            return None;
        }
        match self.bound.binding_initializer(self.hir, symbol) {
            BindingInitializer::Expression(value) => Some(value),
            _ => None,
        }
    }

    fn find_parent_of_created_object(&self, created: ExprId) -> Option<LinkEnd> {
        let mut value = created;
        let mut followed = FxHashSet::default();
        loop {
            value = self.hir.skip_type_assertions(value);
            value = match self.hir[value].kind {
                ExprKind::Ident(_) => {
                    let initializer = self.find_initializer_of_variable(value)?;
                    let is_name = matches!(
                        self.hir[self.hir.skip_type_assertions(initializer)].kind,
                        ExprKind::Ident(_)
                    );
                    if is_name || !followed.insert(initializer) {
                        return None;
                    }
                    initializer
                }
                ExprKind::New(site) => return self.find_end(self.hir[site].callee),
                ExprKind::Object(properties) => return self.find_parent_in_literal(properties),
                ExprKind::Binary {
                    op: BinOp::Comma,
                    right,
                    ..
                } => right,
                ExprKind::Cond { test, branches } => {
                    self.find_arm_for_declaration(test, self.hir.branches(branches))?
                }
                _ => match self.find_callee(value) {
                    None => {
                        let (construction, _) = find_operands_of_copying_call(self.hir, value)?;
                        return self.find_end(self.hir[construction].callee);
                    }
                    Some(NamedValue::PrototypeOperation(
                        PrototypeOperation::CreateObject { parent }
                        | PrototypeOperation::SetPrototype { parent, .. },
                    )) => return self.find_owner_of_prototype_object_at(value, parent),
                    Some(NamedValue::PrototypeOperation(PrototypeOperation::CopyProperties {
                        target,
                    })) => self.find_argument(value, target)?,
                    Some(
                        NamedValue::PrototypeOperation(
                            PrototypeOperation::LinkClasses { .. }
                            | PrototypeOperation::CallFunction { .. }
                            | PrototypeOperation::DefineProperties { .. }
                            | PrototypeOperation::DefineProperty { .. }
                            | PrototypeOperation::DefineField { .. },
                        )
                        | NamedValue::Class(_)
                        | NamedValue::Function(_),
                    ) => return None,
                },
            };
        }
    }

    pub(super) fn find_ends_of_arguments(&self, call: FunctionCall) -> EndsOfArguments {
        let arguments = self.arguments_in_front_of_spread(call.call);
        EndsOfArguments {
            callee: call.callee.function,
            ends: arguments
                .map(|argument| {
                    self.find_end(argument)
                        .or_else(|| self.find_value(argument))
                })
                .collect(),
        }
    }
}

pub(super) struct EndsOfArguments {
    callee: FnId,
    ends: Vec<Option<LinkEnd>>,
}

impl EndsOfArguments {
    pub(super) fn apply_to(&self, link: PrototypeLink) -> Option<PrototypeLink> {
        let find_argument_for = |end: LinkEnd| match end {
            LinkEnd::Declaration(_) | LinkEnd::LibraryDeclaration(_) | LinkEnd::Value => Some(end),
            LinkEnd::Parameter { function, index } if function == self.callee => {
                self.ends.get(index as usize).copied().flatten()
            }
            LinkEnd::Parameter { .. } => None,
        };
        Some(PrototypeLink {
            child: find_argument_for(link.child)?,
            parent: match link.parent {
                LinkParent::Named(end) => find_argument_for(end).into(),
                LinkParent::Unknown | LinkParent::PlainLiteral => link.parent,
            },
        })
    }
}

struct CallPassingThis {
    this: ExprId,
    call: FunctionCall,
}

struct LinkCollector<'c, 'p, 's> {
    ends: EndFinder<'c, 'p, 's>,
    owners_of_shared_prototype_objects: FxHashMap<LinkEnd, Option<LinkEnd>>,
    links: Vec<PrototypeLink>,
    known_links: FxHashSet<PrototypeLink>,
    first_links: FxHashMap<LinkEnd, u32>,
    plain_literals: Vec<(LinkEnd, u32)>,
    calls: Vec<FunctionCall>,
    calls_passing_parameters: Vec<(FnId, FunctionCall)>,
    calls_passing_this: Vec<CallPassingThis>,
    variables_given_receivers: Vec<(SymbolId, ExprId)>,
    names_given_receivers: Vec<(Atom, ExprId)>,
    copied_literals: Vec<(FnId, ExprId)>,
    /// `find_callee` of the calls of each stable binding, or of a member of it.
    callees_by_name: FxHashMap<(SymbolId, Option<Atom>), Option<NamedValue>>,
}

impl<'c, 'p, 's> LinkCollector<'c, 'p, 's> {
    fn new(ends: EndFinder<'c, 'p, 's>) -> Self {
        LinkCollector {
            ends,
            owners_of_shared_prototype_objects: FxHashMap::default(),
            links: Vec::new(),
            known_links: FxHashSet::default(),
            first_links: FxHashMap::default(),
            plain_literals: Vec::new(),
            calls: Vec::new(),
            calls_passing_parameters: Vec::new(),
            calls_passing_this: Vec::new(),
            variables_given_receivers: Vec::new(),
            names_given_receivers: Vec::new(),
            copied_literals: Vec::new(),
            callees_by_name: FxHashMap::default(),
        }
    }

    fn find_callee(&mut self, call: ExprId) -> Option<NamedValue> {
        let ends = self.ends;
        let ExprKind::Call(site) = ends.hir[call].kind else {
            return None;
        };
        let callee = ends.hir[site].callee;
        let (root, member) = match ends.hir[callee].kind {
            ExprKind::Dot { obj, name, .. } => (obj, Some(name)),
            _ => (callee, None),
        };
        if let ExprKind::Ident(_) = ends.hir[root].kind
            && let Binding::Symbol(symbol) = ends.bound.binding(root)
            && ends.bound.is_stable_binding(symbol)
        {
            let known = self.callees_by_name.entry((symbol, member));
            return *known.or_insert_with(|| ends.find_callee(call));
        }
        ends.find_callee(call)
    }

    fn add_link(&mut self, at: ExprId, child: Option<LinkEnd>, parent: Option<LinkEnd>) {
        let Some(child) = child else {
            return;
        };
        let position = self.ends.hir[at].pos;
        let first = self.first_links.entry(child).or_insert(position);
        *first = position.min(*first);
        self.add(child, parent.into());
    }

    fn add_plain_literal(&mut self, at: ExprId, child: Option<LinkEnd>) {
        let Some(child) = child else {
            return;
        };
        self.plain_literals.push((child, self.ends.hir[at].pos));
        self.add(child, LinkParent::PlainLiteral);
    }

    fn add(&mut self, child: LinkEnd, parent: LinkParent) {
        let link = PrototypeLink { child, parent };
        if self.known_links.insert(link) {
            self.links.push(link);
        }
    }

    fn add_links_that_literals_replace(&mut self) {
        for (child, position) in std::mem::take(&mut self.plain_literals) {
            if self
                .first_links
                .get(&child)
                .is_some_and(|&first| first < position)
            {
                self.add(child, LinkParent::Unknown);
            }
        }
    }

    fn add_copied_literals(&mut self, owner: Option<LinkEnd>, call: ExprId, target: u32) {
        let ends = self.ends;
        let Some(LinkEnd::Declaration(ClassDeclaration::Function(owner))) = owner else {
            return;
        };
        if owner.file != ends.file {
            return;
        }
        for source in ends.arguments(call).skip(target as usize + 1) {
            let source = ends.hir.skip_type_assertions(source);
            if matches!(ends.hir[source].kind, ExprKind::Object(_)) {
                self.copied_literals.push((owner.function, source));
            }
        }
    }

    fn visit_call_passing_receiver(&mut self, call: ExprId, receiver: u32) {
        let ends = self.ends;
        let Some(receiver) = ends.find_argument(call, receiver) else {
            return;
        };
        let this = ends.hir.skip_type_assertions(receiver);
        if !matches!(ends.hir[this].kind, ExprKind::This) {
            return;
        }
        let Some((function, _)) = ends.find_called_member(call) else {
            return;
        };
        if let Some(NamedValue::Function(callee)) =
            ends.named_values.find_named_value(ends.file, function)
        {
            let call = FunctionCall { call, callee };
            self.calls_passing_this.push(CallPassingThis { this, call });
        } else if let Some((_, MemberKey::Name(name))) = ends.hir.member_key(function) {
            self.names_given_receivers.push((name, this));
        } else if let ExprKind::Ident(_) = ends.hir[function].kind
            && let Binding::Symbol(variable) = ends.bound.binding(function)
        {
            if let BindingInitializer::Expression(initializer) =
                ends.bound.binding_initializer(ends.hir, variable)
            {
                self.add_name_given_receiver(initializer, this);
            }
            self.variables_given_receivers.push((variable, this));
        }
    }

    fn add_name_given_receiver(&mut self, read: ExprId, this: ExprId) {
        if let Some((_, MemberKey::Name(name))) = self.ends.hir.member_key(read) {
            self.names_given_receivers.push((name, this));
        }
    }

    fn visit_store_to_variable(&mut self, target: ExprId, value: ExprId) {
        let ends = self.ends;
        if !matches!(ends.hir[target].kind, ExprKind::Ident(_)) {
            return;
        }
        let Binding::Symbol(variable) = ends.bound.binding(target) else {
            return;
        };
        for index in 0..self.variables_given_receivers.len() {
            let (given, this) = self.variables_given_receivers[index];
            if given == variable {
                self.add_name_given_receiver(value, this);
            }
        }
    }

    /// Calls by a name on an object other than `this` say nothing of the receiver.
    fn drop_names_called_on_objects(&mut self, calls: &[ExprId]) {
        for &call in calls {
            if self.names_given_receivers.is_empty() {
                return;
            }
            let Some((object, MemberKey::Name(called))) = self.ends.find_called_member(call) else {
                continue;
            };
            if !matches!(self.ends.hir[object].kind, ExprKind::This) {
                self.names_given_receivers
                    .retain(|&(name, _)| name != called);
            }
        }
    }

    fn visit_function_call(&mut self, call: FunctionCall) {
        let ends = self.ends;
        self.calls.push(call);
        let first_of_call = self.calls_passing_parameters.len();
        let arguments = ends.arguments(call.call);
        for argument in arguments.take_while(|&argument| !ends.is_spread(argument)) {
            let Some(LinkEnd::Parameter { function, .. }) =
                ends.find_referenced_parameter(argument)
            else {
                continue;
            };
            let of_call = &self.calls_passing_parameters[first_of_call..];
            if of_call.iter().all(|entry| entry.0 != function) {
                self.calls_passing_parameters.push((function, call));
            }
        }
    }

    fn visit_operation(&mut self, call: ExprId, operation: PrototypeOperation) {
        let ends = self.ends;
        match operation {
            PrototypeOperation::SetPrototype { object, parent } => {
                let child = ends.find_owner_of_prototype_object_at(call, object);
                let above = ends.find_owner_of_prototype_object_at(call, parent);
                let above = above
                    .or_else(|| ends.find_owner_that_is_value(ends.find_argument(call, parent)?));
                self.add_link(call, child, above);
            }
            PrototypeOperation::LinkClasses { child, parent } => {
                let child = ends.find_end_at(call, child);
                let above = ends.find_end_at(call, parent);
                let above = above.or_else(|| ends.find_value(ends.find_argument(call, parent)?));
                self.add_link(call, child, above);
            }
            PrototypeOperation::CopyProperties { target } => {
                let owner = ends.find_owner_of_prototype_object_at(call, target);
                self.add_copied_literals(owner, call, target);
            }
            PrototypeOperation::CallFunction { receiver } => {
                self.visit_call_passing_receiver(call, receiver);
            }
            PrototypeOperation::CreateObject { .. }
            | PrototypeOperation::DefineProperties { .. }
            | PrototypeOperation::DefineProperty { .. }
            | PrototypeOperation::DefineField { .. } => {}
        }
    }

    fn find_callee_at_path(&self, call: ExprId, _object: ExprId) -> Option<FunctionRef> {
        let ExprKind::Call(site) = self.ends.hir[call].kind else {
            return None;
        };
        self.ends.find_function_at_path(self.ends.hir[site].callee)
    }

    fn visit_call(&mut self, call: ExprId) {
        if !self.ends.has_linkable_argument(call) {
            return;
        }
        match self.find_callee(call) {
            Some(NamedValue::PrototypeOperation(operation)) => {
                self.visit_operation(call, operation);
            }
            Some(NamedValue::Function(callee)) => {
                self.visit_function_call(FunctionCall { call, callee });
            }
            Some(NamedValue::Class(_)) => {}
            None => match self.ends.find_called_member(call) {
                Some((_, MemberKey::Name(name))) if name == known::call || name == known::apply => {
                    self.visit_call_passing_receiver(call, 0);
                }
                Some((member, MemberKey::Name(_)))
                    if let Some(callee) = self.find_callee_at_path(call, member) =>
                {
                    self.visit_function_call(FunctionCall { call, callee });
                }
                Some((
                    _,
                    MemberKey::Name(_) | MemberKey::PrivateName(_) | MemberKey::Computed(_),
                ))
                | None => {}
            },
        }
    }

    fn visit_store_of_shared_prototype_object(&mut self, target: ExprId, value: ExprId) {
        let ends = self.ends;
        let value = ends.hir.skip_type_assertions(value);
        // `var proto = Constructor.prototype; factory.prototype = proto;`
        let value = find_prototype_object_held_by(ends.hir, ends.bound, value).unwrap_or(value);
        let is_prototype_object = matches!(
            ends.hir.member_key(value),
            Some((_, MemberKey::Name(name))) if name == known::prototype
        );
        if !is_prototype_object {
            return;
        }
        if let Some(sharer) = ends.find_owner_of_prototype_object(target) {
            let owner = ends.find_owner_of_prototype_object(value);
            let known = self.owners_of_shared_prototype_objects.entry(sharer);
            known.and_modify(|known| *known = None).or_insert(owner);
        }
    }

    fn find_parent_of_created_object(&self, value: ExprId) -> Option<LinkEnd> {
        let parent = self.ends.find_parent_of_created_object(value)?;
        match self.owners_of_shared_prototype_objects.get(&parent) {
            Some(&owner) => owner,
            None => Some(parent),
        }
    }

    fn visit_store(&mut self, target: ExprId, value: ExprId) {
        let ends = self.ends;
        let Some((object, MemberKey::Name(name))) = ends.hir.member_key(target) else {
            return;
        };
        if name == known::prototype {
            let child = ends.find_end(object);
            if ends.is_literal_without_parent(value) {
                self.add_plain_literal(target, child);
            } else {
                let parent = self.find_parent_of_created_object(value);
                let parent = parent.or_else(|| ends.find_value_above_created_object(value));
                self.add_link(target, child, parent);
            }
            let copy = ends.hir.skip_type_assertions(value);
            if let Some(NamedValue::PrototypeOperation(operation)) = ends.find_callee(copy)
                && let PrototypeOperation::CopyProperties { target } = operation
            {
                self.add_copied_literals(child, copy, target);
            }
        } else if name == known::__proto__ {
            let child = ends.find_owner_of_prototype_object(object);
            self.add_link(target, child, ends.find_owner_of_prototype_object(value));
        }
    }
}

impl<'c, 'p, 's> Queries<'c, 'p, 's> {
    pub(super) fn prototype_links(&mut self, file: FileId) -> &'s PrototypeLinks<'s> {
        let of_file = self.c.p.aot_prototype_links_of(file);
        of_file.get_or_init(|| self.compute_prototype_links(file))
    }

    pub(super) fn end_finder(&self, file: FileId) -> EndFinder<'c, 'p, 's> {
        let paths = self.functions_at_paths(file);
        EndFinder {
            file,
            hir: self.c.hir(file),
            bound: self.c.bound(file),
            named_values: self.inputs.named_values,
            paths,
        }
    }

    fn find_function_of_this(&self, file: FileId, this: ExprId) -> Option<FnId> {
        let function = self.c.this_container(file, this)?.ok()?;
        match self.c.hir(file)[function].kind {
            FnKind::Decl | FnKind::Expr => Some(function),
            _ => None,
        }
    }

    fn compute_prototype_links(&mut self, file: FileId) -> PrototypeLinks<'s> {
        let (hir, bound) = (self.c.hir(file), self.c.bound(file));
        // The search for ends goes through the same index.
        let expressions = self.c.exprs_by_kind(file);
        let mut collector = LinkCollector::new(self.end_finder(file));
        if bound.runtime.is_computed() {
            let is_live = |expression: ExprId| {
                bound.parent_of_expr(expression) != Parent::None
                    && !self.c.is_dead_expression(file, expression)
            };
            for &call in expressions.of(ExprTag::Call) {
                if is_live(call) {
                    collector.visit_call(call);
                }
            }
            let stores = expressions.of(ExprTag::Assign).iter();
            let stores = stores.filter_map(|&assign| match hir[assign].kind {
                ExprKind::Assign {
                    op: None,
                    target,
                    value,
                } if is_live(assign) => Some((target, value)),
                _ => None,
            });
            for (target, value) in stores.clone() {
                collector.visit_store_of_shared_prototype_object(target, value);
            }
            for (target, value) in stores {
                collector.visit_store(target, value);
                collector.visit_store_to_variable(target, value);
            }
            collector.add_links_that_literals_replace();
            collector.drop_names_called_on_objects(expressions.of(ExprTag::Call));
        }
        let LinkCollector {
            owners_of_shared_prototype_objects,
            links,
            calls,
            mut calls_passing_parameters,
            calls_passing_this,
            names_given_receivers,
            mut copied_literals,
            ..
        } = collector;
        let find_receiver = |this: ExprId| self.c.this_container(file, this)?.ok();
        let mut receivers_passed: Vec<(FnId, FnId)> = calls_passing_this
            .iter()
            .filter(|passing| passing.call.callee.file == file)
            .filter_map(|passing| {
                Some((passing.call.callee.function, find_receiver(passing.this)?))
            })
            .collect();
        receivers_passed.sort_numbers();
        receivers_passed.dedup();
        let mut receivers_passed_by_name: Vec<(Atom, FnId)> = names_given_receivers
            .iter()
            .filter_map(|&(name, this)| Some((name, find_receiver(this)?)))
            .collect();
        receivers_passed_by_name.shared_sort_unstable_by_key(|entry| (entry.0.0, entry.1));
        receivers_passed_by_name.dedup();
        let mut links_of_declarations = Vec::new();
        let mut links_of_parameters = Vec::new();
        for link in links {
            match link.child {
                LinkEnd::Declaration(_) => links_of_declarations.push(link),
                LinkEnd::LibraryDeclaration(_) | LinkEnd::Value => {}
                LinkEnd::Parameter { function, .. } => links_of_parameters.push((function, link)),
            }
        }
        let find_caller = |passing: CallPassingThis| {
            let caller = self.find_function_of_this(file, passing.this)?;
            Some((caller, passing.call))
        };
        let mut calls_passing_this: Vec<(FnId, FunctionCall)> = calls_passing_this
            .into_iter()
            .filter_map(find_caller)
            .collect();
        let sharers = owners_of_shared_prototype_objects.into_keys();
        let mut functions_sharing_prototype_objects: Vec<FnId> = sharers
            .filter_map(|sharer| match sharer {
                LinkEnd::Declaration(ClassDeclaration::Function(function))
                    if function.file == file =>
                {
                    Some(function.function)
                }
                _ => None,
            })
            .collect();
        functions_sharing_prototype_objects.sort_numbers();
        links_of_parameters.shared_sort_by_key(|entry| entry.0);
        calls_passing_parameters.shared_sort_by_key(|entry| entry.0);
        calls_passing_this
            .shared_sort_by_key(|&(caller, call)| (caller, hir[call.call].pos, call.call));
        copied_literals
            .shared_sort_by_key(|&(function, literal)| (function, hir[literal].pos, literal));
        let arena = self.c.arena;
        PrototypeLinks {
            links_of_declarations: list_in(arena, &links_of_declarations),
            links_of_parameters: list_in(arena, &links_of_parameters),
            calls: list_in(arena, &calls),
            calls_passing_parameters: list_in(arena, &calls_passing_parameters),
            calls_passing_this: list_in(arena, &calls_passing_this),
            receivers_passed: list_in(arena, &receivers_passed),
            receivers_passed_by_name: list_in(arena, &receivers_passed_by_name),
            copied_literals: list_in(arena, &copied_literals),
            functions_sharing_prototype_objects: list_in(
                arena,
                &functions_sharing_prototype_objects,
            ),
            linked_functions: OnceLock::new(),
            declarations_used_like_constructors: OnceLock::new(),
            declarations_named_by_new: OnceLock::new(),
            methods_called_off_new_objects: OnceLock::new(),
            functions_named_through_variables: OnceLock::new(),
            functions_constructed_at_paths: OnceLock::new(),
            initializers_at_paths: OnceLock::new(),
            constructor_symbols: OnceLock::new(),
            constructor_member_names: OnceLock::new(),
            parameters_seen_to_be_constructors: OnceLock::new(),
            parameters_used_like_constructors: OnceLock::new(),
            functions_handing_this_on: OnceLock::new(),
            links_of_parameters_followed: Guarded::default(),
        }
    }
}
