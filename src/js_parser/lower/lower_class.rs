//! Lowers TypeScript's class features (parameter properties, `useDefineForClassFields: false`,
//! experimental decorators), standard decorators and `accessor`.
//!
//! This follows esbuild's `js_parser_lower_class.go`, with one difference. Every target of Bun
//! has class fields, static blocks and `#private` names, so a member never leaves the class body,
//! there is no `this` or `super` to rewrite, and only a decorated `#private` name is lowered:
//!
//! - What runs for the class goes in a `static {}` block at the place of its member. Only a
//!   static field with an experimental decorator is assigned behind the class.
//! - What runs for an instance goes in the constructor or, with standard decorators, in the
//!   initializer of the next field that stays a field.

use core::mem::{replace, take};

use bun_alloc::{Arena, ArenaVecExt as _};
use bun_ast::g::{DeclList, Property, PropertyKind};
use bun_ast::{
    self as js_ast, B, E, Expr, ExprData, ExprNodeList, Flags, G, Loc, LocRef, S, Stmt, StmtData,
    StoreRef, StoreSlice,
};
use bun_collections::VecExt;

use crate::lexer as js_lexer;
use crate::p::P;
use crate::parser::{ARGUMENTS_STR, Form, Ref, UsedAs};
use crate::visit::leading_directive_count;

type BumpVec<'a, T> = bun_alloc::ArenaVec<'a, T>;
type SymbolKind = js_ast::symbol::Kind;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Decorators {
    None,
    Standard,
    Experimental,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Fields {
    /// `useDefineForClassFields: false`
    Assigned,
    Defined,
    /// Defined too. The class has standard decorators, or an `accessor` without `experimentalDecorators`.
    Standard,
}

#[derive(Clone, Copy)]
struct ClassLoweringInfo {
    decorators: Decorators,
    fields: Fields,
    /// Before the keys are visited, which can turn one into a literal.
    has_computed_instance_field: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ElementKind {
    StaticBlock,
    Constructor,
    Method,
    Getter,
    Setter,
    AutoAccessor,
    Field,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ClassSide {
    Instance,
    Static,
}

#[derive(Clone, Copy)]
struct PropertyAnalysis {
    kind: ElementKind,
    private: Option<Ref>,
    side: ClassSide,
    decorators: Decorators,
    /// The field, or the storage of the accessor, is initialized by an assignment.
    must_lower_field: bool,
    should_omit_field_initializer: bool,
}

/// Where the temporaries of a class are declared.
#[derive(Clone, Copy, PartialEq, Eq)]
enum TempsPlace {
    Statement,
    /// `((_a) => value)()`
    Arrow,
}

struct Element {
    prop: Property,
    analysis: PropertyAnalysis,
    key_no_side_effects: Expr,
    /// Holds the list of standard decorators.
    decorators_ref: Option<Ref>,
}

/// `super()` in the body of the constructor being visited becomes a call of `ref_`.
#[derive(Clone, Copy)]
pub(crate) struct SuperCtor {
    ref_: Ref,
    body_loc: Loc,
    call_count: u32,
}

/// A `#private` name with a standard decorator.
#[derive(Clone, Copy)]
pub(crate) struct LoweredPrivate {
    /// A `WeakMap` of the values, or a `WeakSet` of the objects that have the function.
    member_ref: Ref,
    access: PrivateAccess,
    /// A use such as `a.#x++` or `a?.#x` stays as written, and goes through `get #x` and `set #x`.
    has_native_use: bool,
}

#[derive(Clone, Copy)]
enum PrivateAccess {
    Field,
    AutoAccessor {
        descriptor: Ref,
    },
    Method(Ref),
    GetSet {
        getter: Option<Ref>,
        setter: Option<Ref>,
    },
}

pub(crate) struct LowerClassContext<'a, const TYPESCRIPT: bool> {
    info: ClassLoweringInfo,
    class_loc: Loc,
    form: Form,
    /// Empty if a computed key names the class.
    name_to_keep: Option<&'a [u8]>,
    default_name: Ref,
    /// What the name of a class with standard class decorators means inside the class.
    pub(crate) inner_class_name_ref: Option<Ref>,
    super_ctor: Option<SuperCtor>,
    ctor: Option<StoreRef<E::Function>>,
    extends_ref: Option<Ref>,
    auto_accessor_count: u32,
    /// The `LoweredPrivate::member_ref` of each.
    lowered_privates: Vec<(Ref, PropertyAnalysis)>,
    temps_place: TempsPlace,

    out: GeneratedCode<'a>,
    /// Holds what the standard class decorators returned.
    decorated_class_ref: Option<Ref>,

    decorator_context_ref: Ref,
    next_initializer_index: [usize; 4],
}

struct GeneratedCode<'a> {
    temps: BumpVec<'a, Ref>,
    properties: BumpVec<'a, Property>,
    computed_property_chain: Expr,
    instance_members: BumpVec<'a, Expr>,
    /// A static block in front of the members that were written.
    static_prologue: BumpVec<'a, Expr>,
    prefix: BumpVec<'a, Stmt>,
    suffix: BumpVec<'a, Expr>,
    instance_experimental_decorators: BumpVec<'a, Expr>,
    static_experimental_decorators: BumpVec<'a, Expr>,
    /// Indexed by `PropertyAnalysis::decorator_order`.
    decorator_elements: [BumpVec<'a, Expr>; 4],
}

impl<'a> GeneratedCode<'a> {
    fn new(arena: &'a Arena) -> Self {
        Self {
            temps: BumpVec::new_in(arena),
            properties: BumpVec::new_in(arena),
            computed_property_chain: Expr::EMPTY,
            instance_members: BumpVec::new_in(arena),
            static_prologue: BumpVec::new_in(arena),
            prefix: BumpVec::new_in(arena),
            suffix: BumpVec::new_in(arena),
            instance_experimental_decorators: BumpVec::new_in(arena),
            static_experimental_decorators: BumpVec::new_in(arena),
            decorator_elements: core::array::from_fn(|_| BumpVec::new_in(arena)),
        }
    }
}

// Indexes into the array that `__decoratorStart` returns.
const CLASS_EXTRA_INITIALIZERS: usize = 0;
const STATIC_METHOD_EXTRA_INITIALIZERS: usize = 1;
const INSTANCE_METHOD_EXTRA_INITIALIZERS: usize = 2;
const FIRST_FIELD_INITIALIZERS: usize = 4;

/// Coverage leaves out a function that has no source mapping in it.
const UNMAPPED: Loc = Loc::EMPTY;

fn unmapped(mut prop: Property) -> Property {
    if let Some(key) = &mut prop.key {
        key.loc = UNMAPPED;
    }
    prop
}

pub(crate) fn is_constructor(prop: &Property) -> bool {
    prop.flags.contains(Flags::Property::IsMethod)
        && !prop.flags.contains(Flags::Property::IsStatic)
        && !prop.flags.contains(Flags::Property::IsComputed)
        && prop.key.is_some_and(|key| is_string(key, b"constructor"))
}

fn is_declare_or_abstract(prop: &Property) -> bool {
    matches!(prop.kind, PropertyKind::Declare | PropertyKind::Abstract)
}

fn is_string(expr: Expr, text: &'static [u8]) -> bool {
    matches!(expr.unwrap_inlined().data, ExprData::EString(string) if string.eql_comptime(text))
}

fn function_of(prop: &Property) -> Option<StoreRef<E::Function>> {
    prop.value?.data.e_function()
}

pub(crate) fn args_of(prop: &Property) -> StoreSlice<G::Arg> {
    function_of(prop).map_or(StoreSlice::EMPTY, |function| function.func.args)
}

fn has_parameter_fields(prop: &Property) -> bool {
    args_of(prop).iter().any(|arg| arg.is_typescript_ctor_field)
}

fn is_instance_field(prop: &Property) -> bool {
    prop.kind == PropertyKind::Normal
        && (prop.flags).is_disjoint(Flags::Property::IsMethod | Flags::Property::IsStatic)
}

fn has_computed_instance_field(class: &G::Class) -> bool {
    let is_literal = |key: Expr| matches!(key.data, ExprData::EString(_) | ExprData::ENumber(_));
    class.properties.iter().any(|prop| {
        prop.flags.contains(Flags::Property::IsComputed)
            && is_instance_field(prop)
            && !prop.key.is_some_and(is_literal)
    })
}

impl ClassLoweringInfo {
    fn analyze_property(self, prop: &Property) -> PropertyAnalysis {
        let side = match prop.flags.contains(Flags::Property::IsStatic) {
            true => ClassSide::Static,
            false => ClassSide::Instance,
        };
        let private = match prop.key.map(|key| key.data) {
            Some(ExprData::EPrivateIdentifier(private)) => Some(private.ref_),
            _ => None,
        };

        let is_decorated = !prop.ts_decorators.is_empty()
            || (self.decorators == Decorators::Experimental
                && private.is_none()
                && !is_constructor(prop)
                && (args_of(prop).iter()).any(|arg| !arg.ts_decorators.is_empty()));
        let decorators = if is_decorated {
            self.decorators
        } else {
            Decorators::None
        };

        let kind = match prop.kind {
            PropertyKind::ClassStaticBlock => ElementKind::StaticBlock,
            PropertyKind::Get => ElementKind::Getter,
            PropertyKind::Set => ElementKind::Setter,
            // Only a decorator can tell `accessor #x` from the field `#x`.
            PropertyKind::AutoAccessor if private.is_none() || is_decorated => {
                ElementKind::AutoAccessor
            }
            _ if is_constructor(prop) => ElementKind::Constructor,
            _ if prop.flags.contains(Flags::Property::IsMethod) => ElementKind::Method,
            _ => ElementKind::Field,
        };

        let is_declare_or_abstract =
            decorators != Decorators::Standard && is_declare_or_abstract(prop);
        let should_omit_field_initializer = is_declare_or_abstract
            || (prop.initializer.is_none() && decorators != Decorators::Standard);

        // Unlike tsc, Bun never defines a field that has an experimental decorator: that would
        // hide the accessor that many decorators put on the prototype.
        let is_assigned = side == ClassSide::Instance && self.fields == Fields::Assigned;
        let must_lower_field = match kind {
            ElementKind::Field => {
                is_assigned || is_declare_or_abstract || decorators == Decorators::Experimental
            }
            ElementKind::AutoAccessor => is_assigned,
            _ => false,
        };

        PropertyAnalysis {
            kind,
            private,
            side,
            decorators,
            must_lower_field,
            should_omit_field_initializer,
        }
    }

    fn may_add_to_ctor(self, prop: &Property) -> bool {
        let analysis = self.analyze_property(prop);
        analysis.side == ClassSide::Instance
            && ((analysis.must_lower_field && !analysis.should_omit_field_initializer)
                || (analysis.kind == ElementKind::AutoAccessor && self.fields == Fields::Standard)
                || analysis.decorators == Decorators::Standard
                || has_parameter_fields(prop))
    }
}

impl PrivateAccess {
    /// Holds the function of the member that is a `kind`.
    fn function_of(self, kind: ElementKind) -> Option<Ref> {
        match (self, kind) {
            (Self::Method(method), ElementKind::Method) => Some(method),
            (Self::GetSet { getter, .. }, ElementKind::Getter) => getter,
            (Self::GetSet { setter, .. }, ElementKind::Setter) => setter,
            _ => None,
        }
    }
}

impl PropertyAnalysis {
    fn is_field_or_accessor(self) -> bool {
        matches!(self.kind, ElementKind::Field | ElementKind::AutoAccessor)
    }

    fn is_moved_field(self) -> bool {
        self.kind == ElementKind::Field && self.must_lower_field
    }

    /// The specification applies decorators in this order: static non-fields, instance
    /// non-fields, static fields, instance fields.
    fn decorator_order(self) -> usize {
        usize::from(self.side == ClassSide::Instance)
            + 2 * usize::from(self.kind == ElementKind::Field)
    }

    /// The `flags` argument of `__decorateElement`.
    fn decorator_flags(self) -> usize {
        let kind = match self.kind {
            ElementKind::StaticBlock | ElementKind::Constructor | ElementKind::Method => 1,
            ElementKind::Getter => 2,
            ElementKind::Setter => 3,
            ElementKind::AutoAccessor => 4,
            ElementKind::Field => 5,
        };
        kind | (usize::from(self.side == ClassSide::Static) << 3)
            | (usize::from(self.private.is_some()) << 4)
    }
}

impl<'a, const TYPESCRIPT: bool> LowerClassContext<'a, TYPESCRIPT> {
    /// `None` for a class that is printed as it is written.
    #[inline(never)]
    pub(crate) fn new(
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &G::Class,
        class_loc: Loc,
        default_name: Ref,
        form: Form,
        name_from_context: Option<&'a [u8]>,
    ) -> Option<Box<Self>> {
        let info = Self::compute_class_lowering_info(p, class, form)?;
        let arena = p.arena;
        if class.decorators != G::ClassDecorators::None && p.warns_about_weird_code() {
            Self::report_invalid_decorators(p, class, form);
        }

        let name_to_keep = match class.class_name {
            Some(name) => Some(p.load_name_from_ref(name.ref_)),
            None if form == Form::Expression => name_from_context,
            None => Some(js_ast::ClauseItem::DEFAULT_ALIAS),
        };

        // With experimental decorators, unlike in tsc, the name is the class as written: programs rely on `Foo.#x` and `Foo.name`.
        let has_inner_name = class.class_name.is_some()
            && info.decorators == Decorators::Standard
            && !class.ts_decorators.is_empty();
        let inner_class_name_ref = name_to_keep.filter(|_| has_inner_name).map(|name| {
            let name = p.temp_var_name(concat(arena, &[b"_", name]));
            p.new_symbol(SymbolKind::Other, name)
        });

        let ctor = (class.properties.iter())
            .find(|prop| is_constructor(prop))
            .and_then(function_of);
        let shim_super_ctor_calls = class.extends.is_some()
            && ctor.is_some()
            && class
                .properties
                .iter()
                .any(|prop| info.may_add_to_ctor(prop));
        let super_ctor = ctor.filter(|_| shim_super_ctor_calls).map(|ctor| {
            let name = p.temp_var_name(b"__super");
            SuperCtor {
                ref_: p.new_symbol(SymbolKind::Other, name),
                body_loc: ctor.func.body.loc,
                call_count: 0,
            }
        });

        let mut context = Box::new(Self {
            info,
            class_loc,
            form,
            name_to_keep,
            default_name,
            inner_class_name_ref,
            super_ctor,
            ctor,
            extends_ref: None,
            auto_accessor_count: 0,
            lowered_privates: Vec::new(),
            temps_place: TempsPlace::Statement,
            out: GeneratedCode::new(arena),
            decorated_class_ref: None,
            decorator_context_ref: Ref::NONE,
            next_initializer_index: [0; 4],
        });
        if info.decorators == Decorators::Standard {
            context.declare_lowered_privates(p, class);
        }
        Some(context)
    }

    /// Before the class is visited, since a use can come before its member.
    #[optimize(size)]
    fn declare_lowered_privates(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, class: &G::Class) {
        let arena = p.arena;
        for prop in class
            .properties
            .iter()
            .filter(|prop| !prop.ts_decorators.is_empty())
        {
            let analysis = self.info.analyze_property(prop);
            let (Some(private), Some(key)) = (analysis.private, prop.key) else {
                continue;
            };
            if p.lowered_privates.contains_key(&private) {
                continue;
            }

            let is_pair = matches!(
                p.symbols[private.inner_index() as usize].kind,
                SymbolKind::PrivateGetSetPair | SymbolKind::PrivateStaticGetSetPair
            );
            let hint = Self::property_name_hint(p, key);
            let mut temp =
                |suffix: &[u8]| self.generate_temp_ref(p, concat(arena, &[b"_", hint, suffix]));
            let member_ref = temp(b"");
            let access = match analysis.kind {
                ElementKind::Field => PrivateAccess::Field,
                ElementKind::AutoAccessor => PrivateAccess::AutoAccessor {
                    descriptor: temp(b"_acc"),
                },
                kind @ (ElementKind::Getter | ElementKind::Setter) => PrivateAccess::GetSet {
                    getter: (is_pair || kind == ElementKind::Getter).then(|| temp(b"_get")),
                    setter: (is_pair || kind == ElementKind::Setter).then(|| temp(b"_set")),
                },
                _ => PrivateAccess::Method(temp(b"_fn")),
            };
            let lowered = LoweredPrivate {
                member_ref,
                access,
                has_native_use: false,
            };
            p.lowered_privates.insert(private, lowered);
            self.lowered_privates.push((member_ref, analysis));
        }
    }

    /// `_x = new WeakMap`, or `_m = new WeakSet` and `__privateAdd(this, _m)`
    #[optimize(size)]
    fn initialize_lowered_privates(&mut self, p: &mut P<'a, '_, TYPESCRIPT>) {
        let loc = self.class_loc;
        for &(member_ref, analysis) in &self.lowered_privates {
            let member = Self::use_ref(p, member_ref, loc);
            let has_value = analysis.is_field_or_accessor();
            let value = Self::new_global(p, if has_value { b"WeakMap" } else { b"WeakSet" }, loc);
            self.out.static_prologue.push(Expr::assign(member, value));
            if !has_value {
                let add = Self::call_runtime(p, loc, b"__privateAdd", &[this(loc), member]);
                match analysis.side {
                    ClassSide::Instance => self.out.instance_members.push(add),
                    ClassSide::Static => self.out.static_prologue.push(add),
                }
            }
        }
    }

    fn compute_class_lowering_info(
        p: &P<'a, '_, TYPESCRIPT>,
        class: &G::Class,
        form: Form,
    ) -> Option<ClassLoweringInfo> {
        let has_standard_syntax = class.decorators == G::ClassDecorators::StandardToLower
            || (class.has_auto_accessor && p.options.features.standard_decorators);
        // Unlike in tsc, standard decorators and their `accessor` define fields: assigning throws over an inherited read-only property.
        let fields = if has_standard_syntax {
            Fields::Standard
        } else if !TYPESCRIPT || p.options.use_define_for_class_fields {
            Fields::Defined
        } else {
            Fields::Assigned
        };
        let needs_lowering = class.decorators != G::ClassDecorators::None
            || class.has_auto_accessor
            || (fields == Fields::Assigned && class.properties.iter().any(is_instance_field))
            || (TYPESCRIPT && class.properties.iter().any(has_parameter_fields));
        if !needs_lowering {
            return None;
        }

        let decorators = if class.decorators == G::ClassDecorators::StandardToLower {
            Decorators::Standard
        } else if class.decorators != G::ClassDecorators::None
            && !p.options.features.standard_decorators
            && form == Form::Declaration
        {
            Decorators::Experimental
        } else {
            Decorators::None
        };

        Some(ClassLoweringInfo {
            decorators,
            fields,
            has_computed_instance_field: has_computed_instance_field(class),
        })
    }

    fn report_invalid_decorators(p: &P<'a, '_, TYPESCRIPT>, class: &G::Class, form: Form) {
        const ONLY_DECLARATIONS: &[u8] =
            b"TypeScript experimental decorators can only be used with class declarations";
        let is_experimental = !p.options.features.standard_decorators;
        if is_experimental && form == Form::Declaration {
            return;
        }
        let report = |decorators: StoreSlice<Expr>, text: &'static [u8]| {
            if let Some(decorator) = decorators.first() {
                p.log().add_warning(Some(p.source), decorator.loc, text);
            }
        };

        let for_parameter: &[u8] = if is_experimental {
            report(class.ts_decorators, ONLY_DECLARATIONS);
            ONLY_DECLARATIONS
        } else if TYPESCRIPT {
            b"Parameter decorators only work when experimental decorators are enabled"
        } else {
            b"Parameter decorators are not allowed in JavaScript"
        };
        for prop in class.properties.iter() {
            if is_experimental {
                report(prop.ts_decorators, ONLY_DECLARATIONS);
            } else if is_declare_or_abstract(prop) {
                report(prop.ts_decorators, b"Decorators are not valid here");
            }
            for arg in args_of(prop).iter() {
                report(arg.ts_decorators, for_parameter);
            }
        }
    }

    /// Experimental decorators are evaluated after the class, where its `#private` names are out
    /// of scope. One that uses them becomes a call of a closure made inside the class.
    pub(crate) fn visit_decorators(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        decorators: StoreSlice<Expr>,
    ) {
        if self.info.decorators != Decorators::Experimental
            || p.current_scope.members.values().next().is_none()
        {
            return p.visit_ts_decorators(decorators);
        }
        for decorator in decorators.slice_mut() {
            let names = Self::visit_and_find_free_names(p, decorator);
            if (names.iter()).any(|name| p.current_scope.members.get(name).is_some()) {
                let loc = decorator.loc;
                let closure = Self::arrow(p, &[], *decorator, loc);
                let (ref_, assign) = self.capture(p, b"_dec", closure);
                self.append_to_computed_property_chain(assign);
                *decorator = call(Self::use_ref(p, ref_, loc), &[], loc);
            }
        }
    }

    pub(crate) fn evaluates_key_behind_class(&self, prop: &Property) -> bool {
        prop.flags.contains(Flags::Property::IsComputed)
            && !prop.ts_decorators.is_empty()
            && self.info.analyze_property(prop).is_moved_field()
    }

    pub(crate) fn visit_constructor(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, ctor: &mut Expr) {
        p.super_ctor = self.super_ctor;
        p.visit_expr(ctor);
        self.super_ctor = p.super_ctor;
    }

    pub(crate) fn visit_initializer(
        &self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        value: &mut Expr,
    ) {
        // An assignment gives no name. Class decorators are told one all the same.
        let analysis = self.info.analyze_property(prop);
        if analysis.is_moved_field()
            && (analysis.decorators == Decorators::Experimental
                || !self.info.has_computed_instance_field)
            && matches!(value.data, ExprData::EClass(class) if class.ts_decorators.is_empty())
        {
            p.name_to_keep = None;
        }
        p.visit_expr(value);
    }

    /// Returns the names that `expr` uses and does not declare.
    #[optimize(size)]
    fn visit_and_find_free_names(p: &mut P<'a, '_, TYPESCRIPT>, expr: &mut Expr) -> Vec<&'a [u8]> {
        let outer = p.found_symbols.replace(Vec::new());
        p.visit_expr(expr);
        let mut found = replace(&mut p.found_symbols, outer).unwrap_or_default();
        found.retain(|&ref_| {
            let name = p.load_name_from_ref(ref_);
            (p.open_scopes().find_map(|scope| scope.members.get(name)))
                .is_some_and(|member| member.ref_ == ref_)
        });
        if let Some(outer) = &mut p.found_symbols {
            outer.extend_from_slice(&found);
        }
        found
            .iter()
            .map(|&ref_| p.load_name_from_ref(ref_))
            .collect()
    }

    /// Rewrites the visited `class` in place. Its body must be the current scope.
    #[inline(never)]
    #[optimize(size)]
    pub(crate) fn lower_class(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, class: &mut G::Class) {
        let loc = self.class_loc;
        if self.form == Form::Expression {
            self.temps_place = self.find_temps_place(p, class);
        }
        let mut elements = BumpVec::with_capacity_in(class.properties.len(), p.arena);
        let parameter_fields = self.lower_parameter_fields(p, &mut elements);
        if self.info.fields == Fields::Assigned && has_computed_instance_field(class) {
            self.info.fields = Fields::Defined;
        }
        for prop in class.properties.iter() {
            // The parser only keeps these for their decorators.
            if !is_declare_or_abstract(prop) || self.info.decorators != Decorators::None {
                elements.push(self.element(prop));
            }
        }
        self.out.properties.reserve(elements.len() + 2);

        let has_decorated_method = |side| {
            elements.iter().any(|Element { analysis, .. }| {
                analysis.decorators == Decorators::Standard
                    && analysis.side == side
                    && !analysis.is_field_or_accessor()
            })
        };
        let call_static_method_extra_initializers = has_decorated_method(ClassSide::Static);
        let call_instance_method_extra_initializers = has_decorated_method(ClassSide::Instance);

        let mut class_decorators_ref = None;
        if self.info.decorators == Decorators::Standard {
            self.decorator_context_ref = self.generate_temp_ref(p, b"_init");
            if let Some(extends) = class.extends {
                let (ref_, assign) = self.capture(p, b"_base", extends);
                class.extends = Some(assign);
                self.extends_ref = Some(ref_);
            }
            if !class.ts_decorators.is_empty() {
                let list = array(&take(&mut class.ts_decorators), loc);
                let (ref_, assign) = self.capture(p, b"_dec", list);
                self.out.prefix.push(expr_stmt(assign));
                class_decorators_ref = Some(ref_);
            }
        }

        if self.info.decorators == Decorators::Standard
            || class.has_auto_accessor
            || !self.out.computed_property_chain.is_missing()
        {
            self.hoist_computed_properties(p, &mut elements);
        }
        let static_prologue_index = self.out.properties.len();
        self.initialize_lowered_privates(p);

        if call_instance_method_extra_initializers {
            let run = self.run_extra_initializers(p, INSTANCE_METHOD_EXTRA_INITIALIZERS, this(loc));
            self.out.instance_members.push(run);
        }
        // Fields are defined before the constructor assigns anything.
        if self.info.fields != Fields::Assigned {
            self.process_properties(p, class, &elements);
            self.out
                .instance_members
                .extend_from_slice(&parameter_fields);
        } else {
            self.out
                .instance_members
                .extend_from_slice(&parameter_fields);
            self.process_properties(p, class, &elements);
        }

        match self.info.decorators {
            Decorators::None => {}
            Decorators::Standard => self.finish_decorators(p, class, class_decorators_ref),
            Decorators::Experimental => self.finish_experimental_decorators(p, class),
        }
        if call_static_method_extra_initializers {
            let run = self.run_extra_initializers(p, STATIC_METHOD_EXTRA_INITIALIZERS, this(loc));
            self.out.static_prologue.push(run);
        }
        if !self.out.static_prologue.is_empty() {
            let block = static_block(p.arena, &self.out.static_prologue, loc);
            self.out.properties.insert(static_prologue_index, block);
        }
        self.insert_initializers_into_constructor(p, class);

        let properties = replace(&mut self.out.properties, BumpVec::new_in(p.arena));
        class.properties = StoreSlice::from_bump(properties);
        if class.decorators == G::ClassDecorators::StandardToLower {
            class.decorators = G::ClassDecorators::Present;
        }
    }

    /// A parameter default, a field initializer or a loop head has no statements of its own. An arrow
    /// cannot hold `await` or `yield`, and in one the class would lose a name that is only known at run time.
    #[optimize(size)]
    fn find_temps_place(&self, p: &P<'a, '_, TYPESCRIPT>, class: &G::Class) -> TempsPlace {
        let has_own_stmts = p.open_scopes().find_map(|scope| match scope.kind {
            js_ast::scope::Kind::FunctionArgs => Some(false),
            // Set for the initializer of a field, not for its key or its decorators.
            js_ast::scope::Kind::ClassBody => scope.forbid_arguments.then_some(false),
            _ => scope.kind_stops_hoisting().then_some(true),
        }) == Some(true);
        let has_class_decorators =
            self.info.decorators == Decorators::Standard && !class.ts_decorators.is_empty();
        let around = &p.fn_or_arrow_data_visit;
        if (has_own_stmts && (!around.is_in_loop_head || around.has_await_or_yield))
            || (matches!(self.name_to_keep, Some([])) && !has_class_decorators)
        {
            TempsPlace::Statement
        } else {
            TempsPlace::Arrow
        }
    }

    fn element(&self, prop: &Property) -> Element {
        Element {
            prop: *prop,
            analysis: self.info.analyze_property(prop),
            key_no_side_effects: prop.key.unwrap_or(Expr::EMPTY),
            decorators_ref: None,
        }
    }

    /// Returns `this.x = x` for each `constructor(public x)`, and adds the field it declares.
    fn lower_parameter_fields(
        &self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        elements: &mut BumpVec<'a, Element>,
    ) -> BumpVec<'a, Expr> {
        let mut assignments = BumpVec::new_in(p.arena);
        let args = self.ctor.map_or(StoreSlice::EMPTY, |ctor| ctor.func.args);
        for arg in args.iter().filter(|arg| arg.is_typescript_ctor_field) {
            let js_ast::b::B::BIdentifier(id) = arg.binding.data else {
                continue;
            };
            let (name, loc) = (p.load_name_from_ref(id.r#ref), arg.binding.loc);
            p.record_usage_impl(id.r#ref, false);
            let value = Expr::init_identifier(id.r#ref, loc);
            assignments.push(Expr::assign(dot(this(loc), name, loc), value));

            if self.info.fields != Fields::Assigned {
                let mut field = Property {
                    key: Some(string(p.arena, name, loc)),
                    ..Default::default()
                };
                if name == b"constructor" {
                    field.flags.insert(Flags::Property::IsComputed);
                }
                elements.push(self.element(&field));
            }
        }
        assignments
    }

    /// The lists of standard decorators are evaluated in source order with the computed keys,
    /// so a list goes into the next key:
    ///
    ///   class Foo { @a #x = 1; [b()]() {} }
    ///   class Foo { #x = 1; [(_dec = [a], b())]() {} }
    ///
    /// They cannot go into a static block, which has another `this` and does not allow `await`.
    #[optimize(size)]
    fn hoist_computed_properties(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        elements: &mut [Element],
    ) {
        let loc = self.class_loc;
        let mut last_key = None;

        for element in elements.iter_mut() {
            let (prop, analysis) = (element.prop, element.analysis);
            let Some(key) = prop.key else { continue };

            if analysis.decorators == Decorators::Standard {
                let (ref_, assign) = self.capture(p, b"_dec", array(&prop.ts_decorators, loc));
                self.append_to_computed_property_chain(assign);
                element.decorators_ref = Some(ref_);
            }

            let is_computed = prop.flags.contains(Flags::Property::IsComputed)
                && !key.unwrap_inlined().is_primitive_literal();
            // Unlike in tsc, an experimental decorator evaluates the key again behind the class, so `[Foo.KEY]` works.
            let needs_value_of_key = analysis.decorators == Decorators::Standard
                || analysis.kind == ElementKind::AutoAccessor
                // `keep_field` may have to name the function.
                || (self.info.fields == Fields::Standard
                    && analysis.side == ClassSide::Instance
                    && prop.initializer.is_some_and(|init| init.is_anonymous_named()));

            let is_captured = is_computed && needs_value_of_key;
            if is_captured {
                let (ref_, assign) = self.capture_key(p, key);
                self.append_to_computed_property_chain(assign);
                element.key_no_side_effects = Self::use_ref(p, ref_, key.loc);
            }

            if analysis.is_moved_field() {
                continue;
            }

            // Standard decorators are evaluated inside the class, so any key will do for them.
            let can_hold_chain = is_computed
                || (self.info.decorators == Decorators::Standard
                    && analysis.private.is_none()
                    && analysis.kind != ElementKind::Constructor);
            if can_hold_chain {
                let chain = replace(&mut self.out.computed_property_chain, Expr::EMPTY);
                if is_captured {
                    element.prop.key = Some(chain);
                } else if !chain.is_missing() {
                    element.prop.key = Some(chain.join_with_comma(key));
                    element.prop.flags.insert(Flags::Property::IsComputed);
                }
                last_key = Some((element, chain, is_computed && !is_captured));
            }
        }

        let chain = replace(&mut self.out.computed_property_chain, Expr::EMPTY);
        if chain.is_missing() {
            return;
        }

        // `[(_a = a(), chain, _a)]() {}`
        if let Some((element, mut before, must_capture)) = last_key {
            let mut key = element.key_no_side_effects;
            if must_capture {
                let (ref_, assign) = self.capture_key(p, key);
                before = before.join_with_comma(assign);
                key = Self::use_ref(p, ref_, key.loc);
            }
            element.prop.key = Some(before.join_with_comma(chain).join_with_comma(key));
            element.prop.flags.insert(Flags::Property::IsComputed);
            return;
        }

        // `static [(chain, "__keys")]`, deleted before anything can see it.
        let key = string(p.arena, b"__keys", loc);
        self.out.properties.push(Property {
            key: Some(chain.join_with_comma(key)),
            flags: Flags::Property::IsStatic | Flags::Property::IsComputed,
            ..Default::default()
        });
        (self.out.static_prologue).push(delete(member(this(loc), key)));
    }

    /// `_computedKey = Reflect.ownKeys({ [key]: 0 })[0]`, so that each later use has the same
    /// property key. Not a runtime helper: an undecorated `accessor` is printed without imports.
    /// Where the file has a `Reflect` of its own, such as the class, the key stays as it is.
    fn capture_key(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, key: Expr) -> (Ref, Expr) {
        let is_bound = |symbol: &js_ast::Symbol| symbol.kind != SymbolKind::Unbound;
        if p.symbol_in_scope(b"Reflect").is_some_and(is_bound) {
            return self.capture(p, b"_computedKey", key);
        }
        let loc = key.loc;
        let reflect = Expr::init_identifier(p.find_symbol(loc, b"Reflect").r#ref, loc);
        let holder = object(&[(key, number(0, loc))], loc);
        let keys = call(dot(reflect, b"ownKeys", loc), &[holder], loc);
        self.capture(p, b"_computedKey", member(keys, number(0, loc)))
    }

    fn append_to_computed_property_chain(&mut self, expr: Expr) {
        self.out.computed_property_chain = self.out.computed_property_chain.join_with_comma(expr);
    }

    #[optimize(size)]
    fn process_properties(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
        elements: &[Element],
    ) {
        // `__decorateElement` numbers fields and accessors in the order it is called.
        for Element { analysis, .. } in elements {
            if analysis.decorators == Decorators::Standard && analysis.is_field_or_accessor() {
                let later = self.next_initializer_index.iter_mut();
                for index in later.skip(analysis.decorator_order() + 1) {
                    *index += 1;
                }
            }
        }

        for element in elements {
            let (analysis, key) = (element.analysis, element.key_no_side_effects);
            let prop = Property {
                ts_decorators: StoreSlice::EMPTY,
                ..element.prop
            };

            if analysis.decorators == Decorators::Experimental {
                self.lower_experimental_decorators(p, class, element);
            }

            let lowered = analysis
                .private
                .and_then(|it| p.lowered_privates.get(&it).copied());
            if let Some(lowered) = lowered
                && (lowered.has_native_use || p.current_scope.contains_direct_eval)
            {
                self.forward_native_uses(p, &unmapped(prop), analysis.kind, lowered);
            }

            match (element.decorators_ref, analysis.kind) {
                (Some(ref_), _) => {
                    self.lower_decorated_element(p, prop, analysis, key, ref_, lowered)
                }
                (None, ElementKind::AutoAccessor) if self.info.fields == Fields::Standard => {
                    self.lower_auto_accessor(p, &prop, analysis, key)
                }
                (None, ElementKind::AutoAccessor) => {
                    self.rewrite_auto_accessor_to_get_set(p, class, &prop, analysis, key)
                }
                (None, ElementKind::Field) => self.lower_field(p, class, prop, analysis, key),
                // The other half of a getter and a setter may be decorated.
                (None, kind) => match lowered.and_then(|it| it.access.function_of(kind)) {
                    Some(fn_ref) => {
                        let function = self.lower_private_method(p, &prop, analysis, key);
                        let target = Self::use_ref(p, fn_ref, self.class_loc);
                        self.out
                            .static_prologue
                            .push(Expr::assign(target, function));
                    }
                    None => self.out.properties.push(prop),
                },
            }
        }
    }

    fn lower_field(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
        mut prop: Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) {
        if !analysis.must_lower_field {
            return self.keep_field(p, prop, analysis, key);
        }
        let initializer = prop.initializer.take();
        if matches!(key.data, ExprData::EPrivateIdentifier(_)) {
            prop.kind = PropertyKind::Normal;
            self.out.properties.push(prop);
        }
        if let Some(value) = initializer.filter(|_| !analysis.should_omit_field_initializer) {
            let (target, list) = match analysis.side {
                ClassSide::Instance => (this(key.loc), &mut self.out.instance_members),
                ClassSide::Static => (self.outer_class_name(p, class), &mut self.out.suffix),
            };
            list.push(Expr::assign(member(target, key), value));
        }
    }

    /// `x = 1` => `x = (instance members so far, 1)`
    fn keep_field(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        mut prop: Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) {
        prop.kind = PropertyKind::Normal;
        // A field with an experimental decorator waits: its setter may use any other field.
        if self.info.fields == Fields::Standard
            && analysis.side == ClassSide::Instance
            && !self.out.instance_members.is_empty()
        {
            self.out.instance_members.push(match prop.initializer {
                Some(value) => Self::keep_function_name(p, value, key),
                None => undefined(self.class_loc),
            });
            prop.initializer = Some(join_all_with_comma(&self.out.instance_members));
            self.out.instance_members.clear();
        }
        self.out.properties.push(prop);
    }

    fn append_member(&mut self, arena: &'a Arena, analysis: PropertyAnalysis, expr: Expr) {
        if analysis.side == ClassSide::Instance {
            self.out.instance_members.push(expr);
        } else {
            self.out
                .properties
                .push(static_block(arena, &[expr], expr.loc));
        }
    }

    /// `{ key: value }[key]` names an anonymous function or class as the field would have.
    fn keep_function_name(p: &P<'a, '_, TYPESCRIPT>, value: Expr, key: Expr) -> Expr {
        if !value.is_anonymous_named() {
            return value;
        }
        let key = Self::name_of_key(p, key);
        member(object(&[(key, value)], value.loc), key)
    }

    /// As before Bun 1.5, a computed key names no function of an instance: that costs more than the rest of `new`.
    fn lowered_initializer(p: &P<'a, '_, TYPESCRIPT>, prop: &Property, key: Expr) -> Option<Expr> {
        let value = prop.initializer?;
        if let ExprData::EIdentifier(_) | ExprData::EInlinedEnum(_) = key.data
            && !prop.flags.contains(Flags::Property::IsStatic)
        {
            return Some(value);
        }
        Some(Self::keep_function_name(p, value, key))
    }

    /// Before Bun 1.5, `bun run` folds `{ key: value }.key`, unless the object has a second property.
    fn keep_name_in_output(p: &P<'a, '_, TYPESCRIPT>, value: Expr, key: Expr) -> Expr {
        if p.options.features.commonjs_at_runtime || !value.is_anonymous_named() {
            return Self::keep_function_name(p, value, key);
        }
        let (key, loc) = (Self::name_of_key(p, key), value.loc);
        let other = (string(p.arena, b"_", loc), number(0, loc));
        member(object(&[other, (key, value)], loc), key)
    }

    fn name_of_key(p: &P<'a, '_, TYPESCRIPT>, key: Expr) -> Expr {
        match key.data {
            ExprData::EPrivateIdentifier(private) => {
                string(p.arena, p.load_name_from_ref(private.ref_), key.loc)
            }
            _ => key,
        }
    }

    /// Always a valid identifier.
    #[optimize(size)]
    fn property_name_hint(p: &P<'a, '_, TYPESCRIPT>, key: Expr) -> &'a [u8] {
        match key.data {
            ExprData::EString(name) if name.is_utf8() && js_lexer::is_identifier(&name.data) => {
                name.data.slice()
            }
            ExprData::EPrivateIdentifier(private) => {
                (p.load_name_from_ref(private.ref_).get(1..)).unwrap_or(b"_")
            }
            _ => b"_",
        }
    }

    /// Unlike in esbuild, the value is in a `WeakMap`. A `#private` field takes an object off the fast
    /// path of `JSON.stringify`, `toMatchObject` compares it, and its initializer has no stack frame.
    #[optimize(size)]
    fn lower_auto_accessor(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) {
        let loc = self.class_loc;
        let storage = self.push_getter_of_weak_map(p, prop, key);
        let like = Property {
            key: Some(key),
            ..*prop
        };
        self.push_setter(p, &like, loc, |p, value| {
            Self::call_runtime(p, loc, b"__privateSet", &[this(loc), storage, value])
        });
        let value = Self::lowered_initializer(p, prop, key).unwrap_or_else(|| undefined(loc));
        let add = Self::call_runtime(p, loc, b"__privateAdd", &[this(loc), storage, value]);
        self.append_member(p.arena, analysis, add);
    }

    /// `get x() { return __privateGet(this, _x) }`. Returns `_x`.
    fn push_getter_of_weak_map(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        key: Expr,
    ) -> Expr {
        let loc = self.class_loc;
        let name = concat(p.arena, &[b"_", Self::property_name_hint(p, key)]);
        let weak_map = Self::new_global(p, b"WeakMap", loc);
        let (storage_ref, assign) = self.capture(p, name, weak_map);
        self.out.static_prologue.push(assign);
        let storage = Self::use_ref(p, storage_ref, loc);
        let get = Self::call_runtime(p, loc, b"__privateGet", &[this(loc), storage]);
        self.push_getter(p, prop, get);
        storage
    }

    /// `accessor x = 1` => `#x = 1; get x() { return this.#x } set x(_val) { this.#x = _val }`
    #[optimize(size)]
    fn rewrite_auto_accessor_to_get_set(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
        prop: &Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) {
        let loc = self.class_loc;

        // Only the minifier renames `#private` names.
        let hint = Self::property_name_hint(p, key);
        let mut name = concat(p.arena, &[b"#", hint]);
        while name == b"#constructor" || p.symbol_in_scope(name).is_some() {
            self.auto_accessor_count += 1;
            let number = self.auto_accessor_count.to_string();
            name = concat(p.arena, &[b"#", hint, number.as_bytes()]);
        }
        let kind = match analysis.side {
            ClassSide::Static => SymbolKind::PrivateStaticField,
            ClassSide::Instance => SymbolKind::PrivateField,
        };
        let ref_ = p.new_symbol(kind, name);
        (p.current_scope.members).put(name, js_ast::scope::Member { ref_, loc });
        p.record_declared_symbol(ref_);

        let storage_key = Self::use_private(p, ref_, loc);
        let storage = Property {
            key: Some(storage_key),
            initializer: (prop.initializer).map(|value| Self::keep_function_name(p, value, key)),
            flags: prop.flags & Flags::Property::IsStatic,
            ..Default::default()
        };
        self.lower_field(p, class, storage, analysis, storage_key);

        let value = member(this(loc), Self::use_private(p, ref_, loc));
        self.push_getter(p, prop, value);
        let target = member(this(loc), Self::use_private(p, ref_, loc));
        let key = Some(key);
        self.push_setter(p, &Property { key, ..*prop }, loc, |_, value| {
            Expr::assign(target, value)
        });
    }

    /// `get key() { return value }`, with the key and the modifiers of `like`.
    fn push_getter(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, like: &Property, value: Expr) {
        let loc = value.loc;
        let body = [return_stmt(value)];
        self.out.properties.push(Property {
            kind: PropertyKind::Get,
            key: like.key,
            flags: like.flags | Flags::Property::IsMethod,
            value: Some(Self::function(p, &[], &body, loc)),
            ..Default::default()
        });
    }

    /// `set key(_val) { set(_val) }`, with the key and the modifiers of `like`.
    fn push_setter(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        like: &Property,
        loc: Loc,
        set: impl FnOnce(&mut P<'a, '_, TYPESCRIPT>, Expr) -> Expr,
    ) {
        let arg = Self::generate_arg(p, b"_val");
        let value = Self::use_ref(p, arg, loc);
        let body = [expr_stmt(set(p, value))];
        self.out.properties.push(Property {
            kind: PropertyKind::Set,
            key: like.key,
            flags: like.flags | Flags::Property::IsMethod,
            value: Some(Self::function(p, &[arg], &body, loc)),
            ..Default::default()
        });
    }

    /// `__legacyDecorateClassTS([decorators], Foo.prototype, key, descriptor)`
    #[optimize(size)]
    fn lower_experimental_decorators(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
        element: &Element,
    ) {
        let (prop, key) = (&element.prop, element.key_no_side_effects);
        let loc = key.loc;

        let mut values = Self::merge_parameter_decorators(p, prop.ts_decorators, args_of(prop));
        if p.options.features.emit_decorator_metadata {
            p.emit_decorator_metadata_for_prop(prop, &mut values, loc);
        }

        // `null` tells the helper to look the descriptor up.
        let descriptor = match element.analysis.kind {
            ElementKind::Field => undefined(loc),
            _ => Expr::init(E::Null {}, loc),
        };

        let name = self.outer_class_name(p, class);
        let (target, list) = match element.analysis.side {
            ClassSide::Static => (name, &mut self.out.static_experimental_decorators),
            ClassSide::Instance => (
                dot(name, b"prototype", loc),
                &mut self.out.instance_experimental_decorators,
            ),
        };
        let args = [array(&values, loc), target, key, descriptor];
        list.push(Self::call_runtime(
            p,
            loc,
            b"__legacyDecorateClassTS",
            &args,
        ));
    }

    #[optimize(size)]
    fn merge_parameter_decorators(
        p: &mut P<'a, '_, TYPESCRIPT>,
        decorators: StoreSlice<Expr>,
        args: StoreSlice<G::Arg>,
    ) -> BumpVec<'a, Expr> {
        let mut values = BumpVec::new_in(p.arena);
        values.extend_from_slice(&decorators);
        for (i, arg) in args.slice_mut().iter_mut().enumerate() {
            for &decorator in take(&mut arg.ts_decorators).iter() {
                let (args, loc) = ([number(i, decorator.loc), decorator], decorator.loc);
                values.push(Self::call_runtime(
                    p,
                    loc,
                    b"__legacyDecorateParamTS",
                    &args,
                ));
            }
        }
        values
    }

    #[optimize(size)]
    fn finish_experimental_decorators(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
    ) {
        let loc = self.class_loc;

        // tsc applies them in this order.
        (self.out.suffix).extend_from_slice(&self.out.instance_experimental_decorators);
        (self.out.suffix).extend_from_slice(&self.out.static_experimental_decorators);

        let args = self.ctor.map_or(StoreSlice::EMPTY, |ctor| ctor.func.args);
        let mut values = Self::merge_parameter_decorators(p, take(&mut class.ts_decorators), args);
        if values.is_empty() {
            return;
        }
        if p.options.features.emit_decorator_metadata && self.ctor.is_some() {
            values.push(p.param_types_metadata(&args, loc));
        }

        let args = [array(&values, loc), self.outer_class_name(p, class)];
        let value = Self::call_runtime(p, loc, b"__legacyDecorateClassTS", &args);
        let name = self.outer_class_name(p, class);
        self.out.suffix.push(Expr::assign(name, value));
    }

    #[optimize(size)]
    fn lower_decorated_element(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        mut prop: Property,
        analysis: PropertyAnalysis,
        key: Expr,
        decorators_ref: Ref,
        lowered: Option<LoweredPrivate>,
    ) {
        let (arena, loc) = (p.arena, self.class_loc);
        let order = analysis.decorator_order();
        let name = Self::name_of_key(p, key);
        let target = lowered.map_or_else(|| this(loc), |it| Self::use_ref(p, it.member_ref, loc));
        let access = lowered.map(|it| it.access);

        let context_ref = self.decorator_context_ref;
        let decorate_element = |p: &mut P<'a, '_, TYPESCRIPT>, rest: &[Expr]| {
            let mut args = BumpVec::with_capacity_in(4 + rest.len(), arena);
            args.push(Self::use_ref(p, context_ref, loc));
            args.push(number(analysis.decorator_flags(), loc));
            args.push(name);
            args.push(Self::use_ref(p, decorators_ref, loc));
            args.extend_from_slice(rest);
            Self::call_runtime(p, loc, b"__decorateElement", &args)
        };

        if !analysis.is_field_or_accessor() {
            let element = match access.and_then(|it| it.function_of(analysis.kind)) {
                None => {
                    self.out.properties.push(prop);
                    decorate_element(p, &[target])
                }
                Some(fn_ref) => {
                    let function = self.lower_private_method(p, &prop, analysis, key);
                    let element = decorate_element(p, &[target, function]);
                    Expr::assign(Self::use_ref(p, fn_ref, loc), element)
                }
            };
            return self.out.decorator_elements[order].push(element);
        }

        let index = FIRST_FIELD_INITIALIZERS + 2 * self.next_initializer_index[order];
        self.next_initializer_index[order] += 1;
        let mut args = BumpVec::with_capacity_in(4, arena);
        args.push(Self::use_ref(p, context_ref, loc));
        args.push(number(index << 1, loc));
        args.push(this(loc));
        args.extend(Self::lowered_initializer(p, &prop, key));
        let value = Self::call_runtime(p, loc, b"__runInitializers", &args);

        let (element, storage) = match (access, analysis.kind) {
            (None, ElementKind::Field) => (decorate_element(p, &[target]), None),
            // `__decorateElement` makes the getter and the setter. This one evaluates the key and keeps its place.
            (None, _) => {
                let storage = self.push_getter_of_weak_map(p, &prop, key);
                (decorate_element(p, &[target, storage]), Some(storage))
            }
            (Some(PrivateAccess::AutoAccessor { descriptor }), _) => {
                let element = decorate_element(p, &[target, target]);
                (
                    Expr::assign(Self::use_ref(p, descriptor, loc), element),
                    Some(target),
                )
            }
            (Some(_), _) => (decorate_element(p, &[target]), Some(target)),
        };
        if let Some(storage) = storage {
            let add = Self::call_runtime(p, loc, b"__privateAdd", &[this(loc), storage, value]);
            self.append_member(arena, analysis, add);
        } else {
            prop.initializer = Some(value);
            self.keep_field(p, prop, analysis, key);
        }
        self.out.decorator_elements[order].push(element);

        let run = self.run_extra_initializers(p, index + 1, this(loc));
        self.append_member(arena, analysis, run);
    }

    /// Returns the function as written. To keep its `super`, it is defined as a public method first:
    ///
    ///   static { _m = this.prototype["@#m"]; delete this.prototype["@#m"] }
    ///   "@#m"() {}
    #[optimize(size)]
    fn lower_private_method(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) -> Expr {
        if let Some(value) = prop.value
            && let ExprData::EFunction(function) = value.data
            && !function.func.flags.contains(Flags::Function::ContainsSuper)
            && !p.current_scope.contains_direct_eval
        {
            return value;
        }

        let (arena, loc) = (p.arena, self.class_loc);
        let hint = Self::property_name_hint(p, key);
        let prefix: &[u8] = match analysis.kind {
            ElementKind::Getter => b"@get #",
            ElementKind::Setter => b"@set #",
            _ => b"@#",
        };

        let name = concat(arena, &[prefix, hint]);
        self.out.properties.push(Property {
            kind: PropertyKind::Normal,
            key: Some(string(arena, name, key.loc)),
            ..*prop
        });
        let method = || match analysis.side {
            ClassSide::Static => member(this(loc), string(arena, name, loc)),
            ClassSide::Instance => {
                member(dot(this(loc), b"prototype", loc), string(arena, name, loc))
            }
        };
        let (method_ref, assign) = self.capture(p, concat(arena, &[b"_", hint]), method());
        self.out.static_prologue.push(assign);
        self.out.static_prologue.push(delete(method()));
        Self::use_ref(p, method_ref, loc)
    }

    /// `get #x() { return __privateGet(this, _x) } set #x(_val) { __privateSet(this, _x, _val) }`
    /// esbuild rewrites each kind of use instead (`lowerPrivateSetUnOp`, ...), since its targets may lack `#private` names.
    #[optimize(size)]
    fn forward_native_uses(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        kind: ElementKind,
        private: LoweredPrivate,
    ) {
        if kind != ElementKind::Setter {
            let value = p.lower_private_get(this(UNMAPPED), UNMAPPED, private);
            self.push_getter(p, prop, value);
        }
        if !matches!(kind, ElementKind::Getter | ElementKind::Method) {
            self.push_setter(p, prop, UNMAPPED, |p, value| {
                p.lower_private_set(this(UNMAPPED), UNMAPPED, private, value)
            });
        }
    }

    fn run_extra_initializers(
        &self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        index: usize,
        target: Expr,
    ) -> Expr {
        let loc = self.class_loc;
        let context = Self::use_ref(p, self.decorator_context_ref, loc);
        let args = [context, number((index << 1) | 1, loc), target];
        Self::call_runtime(p, loc, b"__runInitializers", &args)
    }

    /// Standard decorators are applied before the first static field is defined.
    #[optimize(size)]
    fn finish_decorators(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
        class_decorators_ref: Option<Ref>,
    ) {
        let loc = self.class_loc;
        let context = Self::use_ref(p, self.decorator_context_ref, loc);

        let base = match self.extends_ref {
            Some(ref_) => Self::use_ref(p, ref_, loc),
            None => undefined(loc),
        };
        let start = Self::call_runtime(p, loc, b"__decoratorStart", &[base]);
        self.out.static_prologue.push(Expr::assign(context, start));
        for elements in &self.out.decorator_elements {
            self.out.static_prologue.extend_from_slice(elements);
        }

        let Some(decorators_ref) = class_decorators_ref else {
            let args = [context, this(loc)];
            let metadata = Self::call_runtime(p, loc, b"__decoratorMetadata", &args);
            return self.out.static_prologue.push(metadata);
        };

        let ref_ = match self.inner_class_name_ref {
            Some(ref_) => self.declare_temp_ref(p, ref_),
            None => self.generate_temp_ref(p, b"_class"),
        };
        self.decorated_class_ref = Some(ref_);
        let decorated = Self::use_ref(p, ref_, loc);
        let name = string(p.arena, self.name_to_keep.unwrap_or_default(), loc);
        let decorators = Self::use_ref(p, decorators_ref, loc);
        let args = [context, number(0, loc), name, decorators, this(loc)];
        let element = Self::call_runtime(p, loc, b"__decorateElement", &args);
        self.out
            .static_prologue
            .push(Expr::assign(decorated, element));

        if self.form == Form::Declaration {
            let name = self.outer_class_name(p, class);
            let decorated = Self::use_ref(p, ref_, name.loc);
            self.out.suffix.push(Expr::assign(name, decorated));
        }
        let run = self.run_extra_initializers(p, CLASS_EXTRA_INITIALIZERS, decorated);
        self.out.suffix.push(run);
    }

    /// Only for a statement. `export default class {}` gets a name.
    fn outer_class_name(&self, p: &mut P<'a, '_, TYPESCRIPT>, class: &mut G::Class) -> Expr {
        let name = class.class_name.get_or_insert(LocRef {
            loc: self.class_loc,
            ref_: self.default_name,
        });
        Self::use_ref(p, name.ref_, name.loc)
    }

    #[optimize(size)]
    fn insert_initializers_into_constructor(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &G::Class,
    ) {
        if self.out.instance_members.is_empty() && self.super_ctor.is_none() {
            return;
        }
        let mut stmts = BumpVec::with_capacity_in(self.out.instance_members.len() + 2, p.arena);
        stmts.extend(self.out.instance_members.iter().copied().map(expr_stmt));

        if let Some(mut ctor) = self.ctor {
            return self.insert_stmts_after_super_call(p, &mut ctor.func.body, stmts);
        }

        let loc = self.class_loc;
        if class.extends.is_some() {
            let arguments = p.new_symbol(SymbolKind::Unbound, ARGUMENTS_STR);
            VecExt::append(&mut p.current_scope.generated, arguments);
            stmts.insert(0, call_super_with(Expr::init_identifier(arguments, loc)));
        }
        let ctor = Property {
            key: Some(string(p.arena, b"constructor", loc)),
            value: Some(Self::function(p, &[], &stmts, loc)),
            flags: Flags::Property::IsMethod.into(),
            ..Default::default()
        };
        self.out.properties.insert(0, ctor);
    }

    /// There is no `this` until `super()` returns.
    #[optimize(size)]
    fn insert_stmts_after_super_call(
        &self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        body: &mut G::FnBody,
        mut stmts: BumpVec<'a, Stmt>,
    ) {
        let (arena, loc) = (p.arena, body.loc);
        let Some(super_ctor) = self.super_ctor.filter(|it| it.call_count > 0) else {
            return insert_after_directives(arena, body, &stmts);
        };

        // It's likely that there's only one call, at the top level of the body.
        if super_ctor.call_count == 1
            && insert_after_top_level_super_call(arena, body, super_ctor.ref_, &stmts)
        {
            return p.ignore_usage(super_ctor.ref_);
        }

        // With nothing to insert after all, the calls are printed as they were written.
        if stmts.is_empty() {
            let symbol = &mut p.symbols[super_ctor.ref_.inner_index() as usize];
            symbol.kind = SymbolKind::Unbound;
            symbol.original_name = b"super";
            return;
        }

        // `var __super = (...args) => { super(...args); stmts; return this }`
        let args_name = p.temp_var_name(b"args");
        let args_ref = p.new_symbol(SymbolKind::Other, args_name);
        VecExt::append(&mut p.current_scope.generated, args_ref);
        VecExt::append(&mut p.current_scope.generated, super_ctor.ref_);
        p.record_usage(super_ctor.ref_);
        stmts.insert(0, call_super_with(Self::use_ref(p, args_ref, loc)));
        stmts.push(return_stmt(this(loc)));
        let shim = E::Arrow {
            args: Self::args(p, &[args_ref], loc),
            has_rest_arg: true,
            body: G::FnBody {
                loc,
                stmts: StoreSlice::from_bump(stmts),
            },
            ..Default::default()
        };
        let local = S::Local {
            decls: DeclList::init_one(G::Decl {
                binding: Self::binding(p, super_ctor.ref_, loc),
                value: Some(Expr::init(shim, loc)),
            }),
            ..Default::default()
        };
        insert_after_directives(arena, body, &[Stmt::alloc(local, loc)]);
    }

    /// Appends `stmt`, which declares the class, and the code around it.
    pub(crate) fn finish_stmt(
        &self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        stmt: Stmt,
        stmts: &mut BumpVec<'a, Stmt>,
    ) {
        stmts.extend(self.temps_declaration(p));
        stmts.extend_from_slice(&self.out.prefix);
        stmts.push(stmt);
        stmts.extend(self.out.suffix.iter().copied().map(expr_stmt));
    }

    #[optimize(size)]
    pub(crate) fn finish_expr(&self, p: &mut P<'a, '_, TYPESCRIPT>, class: Expr) -> Expr {
        let loc = self.class_loc;
        let decorated = (self.decorated_class_ref).map(|ref_| Self::use_ref(p, ref_, loc));
        let value = (self.out.prefix.iter())
            .filter_map(|stmt| Some(stmt.data.s_expr()?.value))
            .chain([class])
            .chain(self.out.suffix.iter().copied())
            .chain(decorated)
            .fold(Expr::EMPTY, Expr::join_with_comma);
        if self.out.temps.is_empty() {
            return value;
        }

        if self.temps_place == TempsPlace::Statement {
            let declaration = self.temps_declaration(p);
            if let Some(stmts) = &mut p.nearest_stmt_list {
                stmts.extend(declaration);
                return value;
            }
        }
        let value = match self.name_to_keep {
            None => value,
            Some(name) => Self::keep_name_in_output(p, value, string(p.arena, name, loc)),
        };
        call(Self::arrow(p, &self.out.temps, value, loc), &[], loc)
    }

    fn temps_declaration(&self, p: &mut P<'a, '_, TYPESCRIPT>) -> Option<Stmt> {
        if self.out.temps.is_empty() {
            return None;
        }
        let mut decls = BumpVec::with_capacity_in(self.out.temps.len(), p.arena);
        decls.extend(self.out.temps.iter().map(|&ref_| G::Decl {
            binding: Self::binding(p, ref_, self.class_loc),
            value: None,
        }));
        let local = S::Local {
            // The class of each iteration keeps using its own.
            kind: match p.fn_or_arrow_data_visit.is_inside_loop {
                true => S::Kind::KLet,
                false => S::Kind::KVar,
            },
            decls: DeclList::from_bump_vec(decls),
            ..Default::default()
        };
        Some(Stmt::alloc(local, self.class_loc))
    }

    fn generate_temp_ref(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, name: &'a [u8]) -> Ref {
        let ref_ = p.generate_temp_var(name);
        self.out.temps.push(ref_);
        ref_
    }

    fn declare_temp_ref(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, ref_: Ref) -> Ref {
        p.declare_temp_var(ref_);
        self.out.temps.push(ref_);
        ref_
    }

    /// Returns a new temporary and the assignment of `value` to it.
    fn capture(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        name: &'a [u8],
        value: Expr,
    ) -> (Ref, Expr) {
        let ref_ = self.generate_temp_ref(p, name);
        (ref_, Expr::assign(Self::use_ref(p, ref_, value.loc), value))
    }

    /// A parameter of a generated function that has no code of the user in it.
    fn generate_arg(p: &mut P<'a, '_, TYPESCRIPT>, name: &'a [u8]) -> Ref {
        let ref_ = p.new_symbol(SymbolKind::Other, name);
        VecExt::append(&mut p.current_scope.generated, ref_);
        ref_
    }

    #[inline(never)]
    fn use_ref(p: &mut P<'a, '_, TYPESCRIPT>, ref_: Ref, loc: Loc) -> Expr {
        p.record_usage(ref_);
        Expr::init_identifier(ref_, loc)
    }

    fn use_private(p: &mut P<'a, '_, TYPESCRIPT>, ref_: Ref, loc: Loc) -> Expr {
        p.record_usage(ref_);
        Expr::init(E::PrivateIdentifier { ref_ }, loc)
    }

    #[inline(never)]
    fn call_runtime(
        p: &mut P<'a, '_, TYPESCRIPT>,
        loc: Loc,
        name: &'static [u8],
        args: &[Expr],
    ) -> Expr {
        p.call_runtime(loc, name, ExprNodeList::from_arena_slice(args))
    }

    fn new_global(p: &mut P<'a, '_, TYPESCRIPT>, name: &'static [u8], loc: Loc) -> Expr {
        let target = Expr::init_identifier(p.find_symbol(loc, name).r#ref, loc);
        let new = E::New {
            target,
            close_parens_loc: loc,
            ..Default::default()
        };
        Expr::init(new, loc)
    }

    fn binding(p: &mut P<'a, '_, TYPESCRIPT>, r#ref: Ref, loc: Loc) -> js_ast::Binding {
        p.b(B::Identifier { r#ref }, loc)
    }

    fn args(p: &mut P<'a, '_, TYPESCRIPT>, refs: &[Ref], loc: Loc) -> StoreSlice<G::Arg> {
        let mut args = BumpVec::with_capacity_in(refs.len(), p.arena);
        args.extend(refs.iter().map(|&ref_| G::Arg {
            binding: Self::binding(p, ref_, loc),
            ..Default::default()
        }));
        StoreSlice::from_bump(args)
    }

    fn function(p: &mut P<'a, '_, TYPESCRIPT>, args: &[Ref], stmts: &[Stmt], loc: Loc) -> Expr {
        let func = G::Fn {
            args: Self::args(p, args, loc),
            body: G::FnBody {
                loc,
                stmts: p.arena.alloc_slice_copy(stmts).into(),
            },
            ..Default::default()
        };
        Expr::init(E::Function { func }, loc)
    }

    fn arrow(p: &mut P<'a, '_, TYPESCRIPT>, args: &[Ref], value: Expr, loc: Loc) -> Expr {
        let arrow = E::Arrow {
            args: Self::args(p, args, loc),
            body: G::FnBody {
                loc,
                stmts: p.arena.alloc_slice_copy(&[return_stmt(value)]).into(),
            },
            prefer_expr: true,
            ..Default::default()
        };
        Expr::init(arrow, loc)
    }
}

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    /// `super()` => `__super()`. A parameter default cannot see the shim, which the body declares.
    pub(crate) fn maybe_shim_super_ctor_call(&mut self, target: &mut Expr) {
        if let Some(super_ctor) = &mut self.super_ctor
            && target.loc.start > super_ctor.body_loc.start
        {
            super_ctor.call_count += 1;
            let ref_ = super_ctor.ref_;
            self.record_usage(ref_);
            *target = Expr::init_identifier(ref_, target.loc);
        }
    }

    fn use_temp(&mut self, ref_: Ref, loc: Loc) -> Expr {
        LowerClassContext::use_ref(self, ref_, loc)
    }

    /// `#x in a` => `__privateIn(_x, a)`
    #[cold]
    pub(crate) fn lower_private_brand_check(
        &mut self,
        target: Expr,
        loc: Loc,
        private: LoweredPrivate,
    ) -> Expr {
        let args = [self.use_temp(private.member_ref, loc), target];
        LowerClassContext::call_runtime(self, loc, b"__privateIn", &args)
    }

    /// `a.#x` => `__privateGet(a, _x)`
    fn lower_private_get(&mut self, target: Expr, loc: Loc, private: LoweredPrivate) -> Expr {
        let mut helper: &[u8] = b"__privateGet";
        let mut args = vec![target, self.use_temp(private.member_ref, loc)];
        args.extend(match private.access {
            PrivateAccess::Field => None,
            PrivateAccess::AutoAccessor { descriptor } => {
                Some(dot(self.use_temp(descriptor, loc), b"get", loc))
            }
            PrivateAccess::GetSet { getter, .. } => getter.map(|it| self.use_temp(it, loc)),
            PrivateAccess::Method(method) => {
                helper = b"__privateMethod";
                Some(self.use_temp(method, loc))
            }
        });
        LowerClassContext::call_runtime(self, loc, helper, &args)
    }

    /// `a.#x = 1` => `__privateSet(a, _x, 1)`
    fn lower_private_set(
        &mut self,
        target: Expr,
        loc: Loc,
        private: LoweredPrivate,
        value: Expr,
    ) -> Expr {
        let mut args = vec![target, self.use_temp(private.member_ref, loc), value];
        args.extend(match private.access {
            PrivateAccess::Field | PrivateAccess::Method(_) => None,
            PrivateAccess::AutoAccessor { descriptor } => {
                Some(dot(self.use_temp(descriptor, loc), b"set", loc))
            }
            PrivateAccess::GetSet { setter, .. } => setter.map(|it| self.use_temp(it, loc)),
        });
        LowerClassContext::call_runtime(self, loc, b"__privateSet", &args)
    }

    /// The `a` and the `#x` of `a.#x`, which is not visited yet, if the name is lowered.
    fn extract_private_index(&self, expr: Expr) -> Option<(Expr, LoweredPrivate)> {
        let index = expr
            .data
            .e_index()
            .filter(|it| it.optional_chain.is_none())?;
        let ExprData::EPrivateIdentifier(private) = index.index.data else {
            return None;
        };
        let name = self.load_name_from_ref(private.ref_);
        let member = self
            .open_scopes()
            .find_map(|scope| scope.members.get(name))?;
        Some((index.target, *self.lowered_privates.get(&member.ref_)?))
    }

    /// For the visited `a.#x`.
    #[cold]
    pub(crate) fn maybe_lower_private_index(
        &mut self,
        index: &E::Index,
        loc: Loc,
        ref_: Ref,
        used_as: UsedAs,
    ) -> Option<Expr> {
        let private = self.lowered_privates.get_mut(&ref_)?;
        if index.optional_chain.is_some() || used_as.is_assigned() || used_as.is_callee() {
            private.has_native_use = true;
            return None;
        }
        let private = *private;
        Some(self.lower_private_get(index.target, loc, private))
    }

    /// Visits `a.#x = 1` if it lowers it.
    #[cold]
    pub(crate) fn maybe_lower_private_assign(
        &mut self,
        assign: &mut E::Binary,
        loc: Loc,
    ) -> Option<Expr> {
        let (mut target, private) = self.extract_private_index(assign.left)?;
        // Visiting `a.#x` warns that this throws.
        if let PrivateAccess::Method(_) | PrivateAccess::GetSet { setter: None, .. } =
            private.access
        {
            return None;
        }
        self.visit_expr(&mut target);
        self.visit_expr(&mut assign.right);
        Some(self.lower_private_set(target, loc, private, assign.right))
    }

    /// `a.#x(b)` => `a.#x.call(a, b)`, before it is visited.
    #[cold]
    pub(crate) fn maybe_lower_private_call(&mut self, call: &mut E::Call) {
        if let Some((target, _)) = self.extract_private_index(call.target)
            && matches!(target.data, ExprData::EThis(_) | ExprData::EIdentifier(_))
            && call.optional_chain.is_none()
        {
            call.target = dot(call.target, b"call", call.target.loc);
            call.args.insert(0, target);
        }
    }
}

fn insert_after_directives(arena: &Arena, body: &mut G::FnBody, stmts: &[Stmt]) {
    let old_stmts: &[Stmt] = body.stmts.slice();
    let (directives, rest) = old_stmts.split_at(leading_directive_count(old_stmts));
    body.stmts = concat(arena, &[directives, stmts, rest]).into();
}

/// False if there is no such call.
#[optimize(size)]
fn insert_after_top_level_super_call(
    arena: &Arena,
    body: &mut G::FnBody,
    super_ctor_ref: Ref,
    stmts: &[Stmt],
) -> bool {
    let old_stmts: &[Stmt] = body.stmts.slice();
    for (i, &stmt) in old_stmts.iter().enumerate() {
        if let Some(split) = split_at_super_call(arena, stmt, super_ctor_ref) {
            let parts = [
                &old_stmts[..i],
                split.before.as_slice(),
                &[split.call],
                stmts,
                split.after.as_slice(),
                &old_stmts[i + 1..],
            ];
            body.stmts = concat(arena, &parts).into();
            return true;
        }
    }
    false
}

struct SplitAtSuperCall {
    before: Option<Stmt>,
    call: Stmt,
    after: Option<Stmt>,
}

/// `return a(), __super(), b()` => `a(); super(); return b()`
fn split_at_super_call(
    arena: &Arena,
    mut stmt: Stmt,
    super_ctor_ref: Ref,
) -> Option<SplitAtSuperCall> {
    let (expr, is_value_used) = match &mut stmt.data {
        StmtData::SExpr(s) => (&mut s.value, false),
        StmtData::SReturn(s) => (s.value.as_mut()?, true),
        StmtData::SThrow(s) => (&mut s.value, true),
        StmtData::SIf(s) => (&mut s.test, true),
        StmtData::SSwitch(s) => (&mut s.test, true),
        StmtData::SFor(s) => match &mut s.init.as_mut()?.data {
            StmtData::SExpr(init) => (&mut init.value, false),
            _ => return None,
        },
        _ => return None,
    };

    let (mut before, mut rest) = (Expr::EMPTY, BumpVec::new_in(arena));
    let mut next = *expr;
    let mut call = loop {
        match next.data {
            ExprData::EBinary(comma) if comma.op == js_ast::OpCode::BinComma => {
                rest.push(comma.right);
                next = comma.left;
            }
            ExprData::ECall(call) if matches!(call.target.data, ExprData::EIdentifier(id) if id.ref_ == super_ctor_ref) =>
            {
                break call;
            }
            _ => before = before.join_with_comma(replace(&mut next, rest.pop()?)),
        }
    };
    if rest.is_empty() && is_value_used {
        return None;
    }

    call.target = Expr::init(E::Super {}, call.target.loc);
    rest.reverse();
    *expr = join_all_with_comma(&rest);
    let after = match (rest.first(), stmt.data) {
        (Some(first), StmtData::SExpr(_)) => Some(Stmt {
            loc: first.loc,
            ..stmt
        }),
        (None, StmtData::SExpr(_)) => None,
        (None, StmtData::SFor(mut s)) => {
            s.init = None;
            Some(stmt)
        }
        _ => Some(stmt),
    };
    Some(SplitAtSuperCall {
        before: (!before.is_missing()).then(|| expr_stmt(before)),
        call: expr_stmt(next),
        after,
    })
}

fn concat<'a, T: Copy>(arena: &'a Arena, parts: &[&[T]]) -> &'a mut [T] {
    let mut all = BumpVec::with_capacity_in(parts.iter().map(|part| part.len()).sum(), arena);
    for part in parts {
        all.extend_from_slice(part);
    }
    all.into_bump_slice_mut()
}

fn join_all_with_comma(exprs: &[Expr]) -> Expr {
    (exprs.iter().copied()).fold(Expr::EMPTY, Expr::join_with_comma)
}

fn this(loc: Loc) -> Expr {
    Expr::init(E::This {}, loc)
}

fn undefined(loc: Loc) -> Expr {
    Expr::init(E::Undefined {}, loc)
}

fn number(value: usize, loc: Loc) -> Expr {
    Expr::init(E::Number::new(value as f64), loc)
}

/// `{ name: value }.name`
pub(crate) fn with_name(arena: &Arena, name: &[u8], value: Expr) -> Expr {
    let key = string(arena, name, value.loc);
    member(object(&[(key, value)], value.loc), key)
}

fn string(arena: &Arena, text: &[u8], loc: Loc) -> Expr {
    Expr::init(E::EString::init_re_encode_utf8(text, arena), loc)
}

fn array(items: &[Expr], loc: Loc) -> Expr {
    let array = E::Array {
        items: ExprNodeList::from_arena_slice(items),
        ..Default::default()
    };
    Expr::init(array, loc)
}

fn object(entries: &[(Expr, Expr)], loc: Loc) -> Expr {
    let mut object = E::Object {
        is_single_line: true,
        ..Default::default()
    };
    for &(key, value) in entries {
        let mut property = Property {
            key: Some(key),
            value: Some(value),
            ..Default::default()
        };
        if !matches!(key.data, ExprData::EString(_)) || is_string(key, b"__proto__") {
            property.flags.insert(Flags::Property::IsComputed);
        }
        object.properties.push(property);
    }
    Expr::init(object, loc)
}

fn dot(target: Expr, name: &[u8], loc: Loc) -> Expr {
    let dot = E::Dot {
        target,
        name: name.into(),
        name_loc: loc,
        ..Default::default()
    };
    Expr::init(dot, loc)
}

/// `target.key`, `target[key]` or `target.#key`
fn member(target: Expr, key: Expr) -> Expr {
    if let ExprData::EString(name) = key.data
        && name.is_utf8()
        && name.next.is_none()
        && js_lexer::is_identifier(&name.data)
    {
        return dot(target, name.data.slice(), key.loc);
    }
    let index = E::Index {
        target,
        index: key,
        optional_chain: None,
        is_import_property_use: false,
    };
    Expr::init(index, key.loc)
}

fn delete(value: Expr) -> Expr {
    let delete = E::Unary {
        op: js_ast::OpCode::UnDelete,
        value,
        flags: E::UnaryFlags::WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
    };
    Expr::init(delete, value.loc)
}

fn call(target: Expr, args: &[Expr], loc: Loc) -> Expr {
    let call = E::Call {
        target,
        args: ExprNodeList::from_arena_slice(args),
        ..Default::default()
    };
    Expr::init(call, loc)
}

/// `super(...args);`
fn call_super_with(args: Expr) -> Stmt {
    let loc = args.loc;
    let spread = Expr::init(E::Spread { value: args }, loc);
    expr_stmt(call(Expr::init(E::Super {}, loc), &[spread], loc))
}

fn expr_stmt(value: Expr) -> Stmt {
    let stmt = S::SExpr {
        value,
        ..Default::default()
    };
    Stmt::alloc(stmt, value.loc)
}

fn return_stmt(value: Expr) -> Stmt {
    Stmt::alloc(S::Return { value: Some(value) }, value.loc)
}

fn static_block(arena: &Arena, exprs: &[Expr], loc: Loc) -> Property {
    let mut stmts = bun_alloc::AstAlloc::vec();
    stmts.extend(exprs.iter().copied().map(expr_stmt));
    Property {
        kind: PropertyKind::ClassStaticBlock,
        class_static_block: Some(StoreRef::from_bump(
            arena.alloc(G::ClassStaticBlock { loc, stmts }),
        )),
        ..Default::default()
    }
}
