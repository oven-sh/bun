//! Lowers TypeScript's class features (parameter properties, `useDefineForClassFields: false`,
//! experimental decorators), standard decorators and `accessor`.
//!
//! This follows esbuild's `js_parser_lower_class.go`, with one difference. Every target of Bun
//! has class fields, static blocks and `#private` names, so a member never leaves the class body
//! and there is no `this`, `super` or `#private` name to rewrite:
//!
//! - What runs for the class goes in a `static {}` block at the place of its member.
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
use crate::parser::{ARGUMENTS_STR, Form, Ref};
use crate::visit::leading_directive_count;

type BumpVec<'a, T> = bun_alloc::ArenaVec<'a, T>;
type SymbolKind = js_ast::symbol::Kind;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Decorators {
    None,
    Standard,
    Experimental,
}

#[derive(Clone, Copy)]
struct ClassLoweringInfo {
    decorators: Decorators,
    use_define_for_class_fields: bool,
    use_define_for_static_fields: bool,
    /// `this.x = () => {}` gives no name by itself.
    names_assigned_functions: bool,
    /// Without a setter to call, a static field does what an assignment does. It is kept then,
    /// so that the class can still be tree-shaken.
    may_have_static_setters: bool,
    /// Static fields with experimental decorators are assigned last, like such instance fields.
    defers_static_fields: bool,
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
    /// In a statement that runs once for all the classes that the expression makes.
    Shared,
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

pub(crate) struct LowerClassContext<'a, const TYPESCRIPT: bool> {
    info: ClassLoweringInfo,
    class_loc: Loc,
    form: Form,
    /// Empty if a computed key names the class.
    name_to_keep: Option<&'a [u8]>,
    default_name: Ref,
    /// Stands for the name of a class with class decorators, and holds what they return.
    inner_class_name_ref: Option<Ref>,
    super_ctor: Option<SuperCtor>,
    ctor: Option<StoreRef<E::Function>>,
    /// The names that the initializers which may move into the constructor read.
    initializer_names: BumpVec<'a, &'a [u8]>,
    extends_ref: Option<Ref>,
    auto_accessor_count: u32,
    temps_place: TempsPlace,

    out: GeneratedCode<'a>,
    /// Holds what the standard class decorators returned.
    decorated_class_ref: Option<Ref>,
    /// See `initialize_outer_name_early`.
    early_name: Option<LocRef>,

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
    /// A static block behind them.
    static_epilogue: BumpVec<'a, Expr>,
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
            static_epilogue: BumpVec::new_in(arena),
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

/// The body of the `((_a) => class {})()` that `finish_expr` makes. A written call has its parenthesis.
fn wrapped_class(value: Expr) -> Option<StoreRef<S::Return>> {
    let call = value
        .data
        .e_call()
        .filter(|it| it.close_paren_loc.is_empty())?;
    match call.target.data.e_arrow()?.body.stmts.first()?.data {
        StmtData::SReturn(s) if s.value?.is_anonymous_named() => Some(s),
        _ => None,
    }
}

fn takes_name(value: Expr) -> bool {
    value.is_anonymous_named() || wrapped_class(value).is_some()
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

/// No standard decorator, no `accessor` and no instance field whose key has to be evaluated.
fn has_only_plain_fields(class: &G::Class) -> bool {
    let is_literal = |key: Expr| matches!(key.data, ExprData::EString(_) | ExprData::ENumber(_));
    !class.should_lower_standard_decorators
        && class.properties.iter().all(|prop| match prop.kind {
            PropertyKind::AutoAccessor => false,
            PropertyKind::Normal if prop.flags.contains(Flags::Property::IsComputed) => {
                prop.flags.contains(Flags::Property::IsMethod)
                    || prop.flags.contains(Flags::Property::IsStatic)
                    || prop.key.is_some_and(is_literal)
            }
            _ => true,
        })
}

/// Whether an undecorated static field or block follows a decorated field whose value could depend on it.
#[optimize(size)]
fn may_read_later_static_member(class: &G::Class) -> bool {
    let is_static_field =
        |prop: &Property| prop.flags.contains(Flags::Property::IsStatic) && prop.value.is_none();
    let may_read = |value: Expr| {
        !value.is_primitive_literal()
            && !matches!(value.data, ExprData::EArrow(_) | ExprData::EFunction(_))
    };
    let mut rest = class.properties.iter();
    rest.any(|it| {
        is_static_field(it) && !it.ts_decorators.is_empty() && it.initializer.is_some_and(may_read)
    }) && rest.any(|it| {
        it.kind == PropertyKind::ClassStaticBlock
            || (is_static_field(it) && it.ts_decorators.is_empty())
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
        let use_define = match side {
            // Assigning `static OPEN = 1` over an inherited read-only one throws.
            ClassSide::Static => {
                self.use_define_for_static_fields || !should_omit_field_initializer
            }
            ClassSide::Instance => self.use_define_for_class_fields,
        };
        let is_assigned = !use_define || decorators == Decorators::Experimental;
        let must_lower_field = match kind {
            ElementKind::Field if is_declare_or_abstract => true,
            ElementKind::Field if side == ClassSide::Static => {
                // A class owns these two as read-only properties, so assigning them throws.
                let is_read_only = |key| is_string(key, b"name") || is_string(key, b"length");
                let is_deferred = self.defers_static_fields && is_decorated;
                is_assigned
                    && private.is_none()
                    && (should_omit_field_initializer
                        || ((self.may_have_static_setters || is_deferred)
                            && !prop.key.is_some_and(is_read_only)))
            }
            ElementKind::Field => is_assigned,
            ElementKind::AutoAccessor => {
                side == ClassSide::Instance && !self.use_define_for_class_fields
            }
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
}

impl PropertyAnalysis {
    fn is_field_or_accessor(self) -> bool {
        matches!(self.kind, ElementKind::Field | ElementKind::AutoAccessor)
    }

    fn may_move_initializer_into_ctor(self) -> bool {
        self.side == ClassSide::Instance
            && !self.should_omit_field_initializer
            && (self.must_lower_field
                || (self.kind == ElementKind::AutoAccessor
                    && self.decorators == Decorators::Standard))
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
        if class.has_decorators && p.warns_about_weird_code() {
            Self::report_invalid_decorators(p, class, form);
        }

        let name_to_keep = match class.class_name {
            Some(name) => Some(p.load_name_from_ref(name.ref_)),
            None if form == Form::Expression => name_from_context,
            None => Some(js_ast::ClauseItem::DEFAULT_ALIAS),
        };

        let has_inner_name = class.class_name.is_some()
            && info.decorators != Decorators::None
            && !class.ts_decorators.is_empty();
        let inner_class_name_ref = name_to_keep.filter(|_| has_inner_name).map(|name| {
            let name = p.temp_var_name(concat(arena, &[b"_", name]));
            p.new_symbol(SymbolKind::Other, name)
        });

        let ctor = (class.properties.iter())
            .find(|prop| is_constructor(prop))
            .and_then(function_of);
        let shim_super_ctor_calls = class.extends.is_some()
            && class.properties.iter().any(|prop| {
                let analysis = info.analyze_property(prop);
                has_parameter_fields(prop)
                    || analysis.may_move_initializer_into_ctor()
                    || (analysis.decorators == Decorators::Standard
                        && analysis.side == ClassSide::Instance)
            });
        let super_ctor = ctor.filter(|_| shim_super_ctor_calls).map(|ctor| {
            let name = p.temp_var_name(b"__super");
            SuperCtor {
                ref_: p.new_symbol(SymbolKind::Other, name),
                body_loc: ctor.func.body.loc,
                call_count: 0,
            }
        });

        Some(Box::new(Self {
            info,
            class_loc,
            form,
            name_to_keep,
            default_name,
            inner_class_name_ref,
            super_ctor,
            ctor,
            initializer_names: BumpVec::new_in(arena),
            extends_ref: None,
            auto_accessor_count: 0,
            temps_place: TempsPlace::Statement,
            out: GeneratedCode::new(arena),
            decorated_class_ref: None,
            early_name: None,
            decorator_context_ref: Ref::NONE,
            next_initializer_index: [0; 4],
        }))
    }

    fn compute_class_lowering_info(
        p: &P<'a, '_, TYPESCRIPT>,
        class: &G::Class,
        form: Form,
    ) -> Option<ClassLoweringInfo> {
        // A package gets the tsconfig.json of the project whichever it was written for.
        let use_define = !TYPESCRIPT || p.options.use_define_for_class_fields;
        let use_define_for_static_fields = use_define || p.source.path.is_node_module();
        let use_define_for_class_fields =
            use_define || Self::may_override_well_known_symbol(p, class);
        let needs_lowering = class.has_decorators
            || !use_define
            || class.properties.iter().any(|prop| {
                prop.kind == PropertyKind::AutoAccessor
                    || (TYPESCRIPT && has_parameter_fields(prop))
            });
        if !needs_lowering {
            return None;
        }

        let decorators = if class.should_lower_standard_decorators {
            Decorators::Standard
        } else if class.has_decorators
            && !p.options.features.standard_decorators
            && form == Form::Declaration
        {
            Decorators::Experimental
        } else {
            Decorators::None
        };

        let may_have_static_setters = class.extends.is_some()
            || class.properties.iter().any(|prop| match prop.kind {
                PropertyKind::ClassStaticBlock => true,
                PropertyKind::Set | PropertyKind::AutoAccessor => {
                    prop.flags.contains(Flags::Property::IsStatic)
                }
                _ => false,
            });

        Some(ClassLoweringInfo {
            decorators,
            use_define_for_class_fields,
            use_define_for_static_fields,
            names_assigned_functions: !use_define && !has_only_plain_fields(class),
            may_have_static_setters,
            defers_static_fields: decorators == Decorators::Experimental
                && may_read_later_static_member(class),
        })
    }

    /// Assigning `[Symbol.toStringTag]` in a subclass of `Map` throws, and the other fields have to keep their order with it.
    #[optimize(size)]
    fn may_override_well_known_symbol(p: &P<'a, '_, TYPESCRIPT>, class: &G::Class) -> bool {
        let is_well_known = |key: Expr| match key.data.e_dot().map(|dot| dot.target.data) {
            Some(ExprData::EIdentifier(id)) => p.load_name_from_ref(id.ref_) == b"Symbol",
            _ => false,
        };
        class.extends.is_some()
            && class.properties.iter().any(|prop| {
                prop.key.is_some_and(is_well_known)
                    && prop.initializer.is_some()
                    && !prop.flags.contains(Flags::Property::IsStatic)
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

    /// With experimental decorators, unlike in tsc, the name is the class as written: programs rely on `Foo.#x` and `Foo.name`.
    pub(crate) fn name_in_class_body(&self) -> Option<Ref> {
        (self.inner_class_name_ref).filter(|_| self.info.decorators == Decorators::Standard)
    }

    /// Returns what the name of the class meant until now.
    fn rebind_class_name(&self, p: &mut P<'a, '_, TYPESCRIPT>, ref_: Ref) -> Option<Ref> {
        let name = self.name_to_keep?;
        let scope = (p.open_scopes_mut()).find(|it| it.kind == js_ast::scope::Kind::ClassName)?;
        let old = *scope.members.get(name)?;
        (scope.members).put(name, js_ast::scope::Member { ref_, ..old });
        Some(old.ref_)
    }

    pub(crate) fn visit_constructor(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, ctor: &mut Expr) {
        p.super_ctor = self.super_ctor;
        p.visit_expr(ctor);
        self.super_ctor = p.super_ctor;
    }

    /// An initializer that moves into the constructor must not see the names declared there.
    /// The renamer takes care of that, but `bun run` has none.
    pub(crate) fn visit_initializer(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        value: &mut Expr,
    ) {
        // `lower_field` gives the name, if any. Class decorators are told one all the same.
        let analysis = self.info.analyze_property(prop);
        if analysis.kind == ElementKind::Field
            && analysis.may_move_initializer_into_ctor()
            && analysis.decorators != Decorators::Standard
            && (!self.info.names_assigned_functions || matches!(p.name_to_keep, Some([])))
            && matches!(value.data, ExprData::EClass(class) if class.ts_decorators.is_empty())
        {
            p.name_to_keep = None;
        }
        // `@dec static f = () => Foo` means what the class decorators return.
        if analysis.decorators == Decorators::Experimental
            && analysis.side == ClassSide::Static
            && let Some(decorated) = self.inner_class_name_ref
            && let Some(written) = self.rebind_class_name(p, decorated)
        {
            p.visit_expr(value);
            self.rebind_class_name(p, written);
            return;
        }
        if self.ctor.is_none() || p.will_use_renamer() || !analysis.may_move_initializer_into_ctor()
        {
            return p.visit_expr(value);
        }
        (self.initializer_names).extend(Self::visit_and_find_free_names(p, value));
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

    #[optimize(size)]
    fn rename_shadowing_ctor_names(&self, p: &mut P<'a, '_, TYPESCRIPT>, ctor: &G::Fn) {
        let mut shadowing = Vec::new();
        if !self.initializer_names.is_empty()
            && let Some(args_scope) =
                (p.current_scope.children()).find(|scope| scope.loc == ctor.open_parens_loc)
        {
            let body_scope = args_scope.children().next_back();
            for scope in [args_scope].into_iter().chain(body_scope) {
                let names = self.initializer_names.iter();
                shadowing
                    .extend(names.filter_map(|&name| Some((name, scope.members.get(name)?.ref_))));
            }
        }

        let mut suffix = None;
        for (name, ref_) in shadowing {
            let suffix = *suffix.get_or_insert_with(|| p.temp_var_name(b""));
            if let Some(symbol) = p.symbols.get_mut(ref_.inner_index() as usize)
                && !symbol.must_not_be_renamed()
            {
                symbol.original_name = concat(p.arena, &[name, suffix]);
            }
        }
    }

    /// Rewrites the visited `class` in place. Its body must be the current scope, which tells
    /// the renamer that what is generated here can be printed anywhere in it.
    #[inline(never)]
    #[optimize(size)]
    pub(crate) fn lower_class(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, class: &mut G::Class) {
        let loc = self.class_loc;
        if self.form == Form::Expression {
            self.temps_place = self.find_temps_place(p, class);
        }
        if !self.info.use_define_for_class_fields && !has_only_plain_fields(class) {
            // A field that stays a field needs neither a temporary nor `Reflect` for its key.
            self.info.use_define_for_class_fields = p.source.path.is_node_module()
                || self.temps_place == TempsPlace::Shared
                || (p.symbol_in_scope(b"Reflect")).is_some_and(|it| it.kind != SymbolKind::Unbound);
        }
        let mut elements = BumpVec::with_capacity_in(class.properties.len(), p.arena);
        let parameter_fields = self.lower_parameter_fields(p, &mut elements);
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
            self.capture_extends(p, class);
            if !class.ts_decorators.is_empty() {
                let list = array(&take(&mut class.ts_decorators), loc);
                let (ref_, assign) = self.capture(p, b"_dec", list);
                self.out.prefix.push(expr_stmt(assign));
                class_decorators_ref = Some(ref_);
            }
        }

        self.hoist_computed_properties(p, class, &mut elements);
        let static_prologue_index = self.out.properties.len();

        if call_instance_method_extra_initializers {
            let run = self.run_extra_initializers(p, INSTANCE_METHOD_EXTRA_INITIALIZERS, this(loc));
            self.out.instance_members.push(run);
        }
        // Fields are defined before the constructor assigns anything.
        if self.info.use_define_for_class_fields {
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

        if elements.iter().any(|Element { analysis, prop, .. }| {
            analysis.decorators == Decorators::Experimental
                && analysis.side == ClassSide::Static
                && !analysis.should_omit_field_initializer
                && (self.info.may_have_static_setters
                    || prop.initializer.is_some_and(|it| !it.can_be_moved()))
        }) {
            self.initialize_outer_name_early(p, class);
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
        if !self.out.static_epilogue.is_empty() {
            let block = static_block(p.arena, &self.out.static_epilogue, loc);
            self.out.properties.push(block);
        }
        self.insert_initializers_into_constructor(p, class);

        let properties = replace(&mut self.out.properties, BumpVec::new_in(p.arena));
        class.properties = StoreSlice::from_bump(properties);
        class.should_lower_standard_decorators = false;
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
        if has_own_stmts && !p.fn_or_arrow_data_visit.is_in_loop_head {
            TempsPlace::Statement
        } else if (has_own_stmts && p.fn_or_arrow_data_visit.has_await_or_yield)
            || (matches!(self.name_to_keep, Some([])) && !has_class_decorators)
        {
            TempsPlace::Shared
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

            if self.info.use_define_for_class_fields {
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

    /// Computed keys and the lists of standard decorators are evaluated once and in source
    /// order, so those of a member that is moved or removed go into the key of another one:
    ///
    ///   class Foo { [a()] = 1; [b()]() {} }
    ///   class Foo { constructor() { this[_a] = 1 } [(_a = a(), b())]() {} }
    ///
    /// They cannot go into a static block, which has another `this` and does not allow `await`.
    #[optimize(size)]
    fn hoist_computed_properties(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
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
            let is_moved = analysis.kind == ElementKind::Field && analysis.must_lower_field;
            let needs_value_of_key = analysis.decorators != Decorators::None
                || analysis.kind == ElementKind::AutoAccessor
                || (is_moved && !analysis.should_omit_field_initializer)
                // `keep_field` may have to name the function.
                || (self.info.decorators == Decorators::Standard
                    && analysis.side == ClassSide::Instance
                    && prop.initializer.is_some_and(|init| init.is_anonymous_named()));

            let is_captured = is_computed && needs_value_of_key;
            if is_captured {
                // Naming the value uses the key two more times.
                let key = match prop.initializer {
                    Some(value)
                        if is_moved
                            && analysis.decorators == Decorators::None
                            && takes_name(value) =>
                    {
                        Self::to_property_key(p, key)
                    }
                    _ => key,
                };
                let (ref_, assign) = self.capture(p, b"_computedKey", key);
                self.append_to_computed_property_chain(assign);
                element.key_no_side_effects = Self::use_ref(p, ref_, key.loc);
            }

            if is_moved {
                if is_computed && !is_captured {
                    self.append_to_computed_property_chain(key);
                }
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
                let (ref_, assign) = self.capture(p, b"_computedKey", key);
                before = before.join_with_comma(assign);
                key = Self::use_ref(p, ref_, key.loc);
            }
            element.prop.key = Some(before.join_with_comma(chain).join_with_comma(key));
            element.prop.flags.insert(Flags::Property::IsComputed);
            return;
        }

        // Outside the class body there are no `#private` names.
        if (elements.iter()).all(|element| element.analysis.private.is_none()) {
            // `class Foo extends (_a = a(), chain, _a) {}`
            if let (Some(ref_), Some(extends)) = (self.capture_extends(p, class), class.extends) {
                let base = Self::use_ref(p, ref_, extends.loc);
                class.extends = Some(extends.join_with_comma(chain).join_with_comma(base));
                return;
            }

            // Behind a comma, a class expression would not get the name of what it is assigned to.
            if self.form == Form::Declaration {
                let value = S::SExpr {
                    value: chain,
                    does_not_affect_tree_shaking: self.info.decorators == Decorators::None
                        && p.class_can_be_removed_if_unused(class),
                };
                self.out.prefix.push(Stmt::alloc(value, chain.loc));
                return;
            }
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

    /// `Reflect.ownKeys({ [key]: 0 })[0]`
    #[optimize(size)]
    fn to_property_key(p: &mut P<'a, '_, TYPESCRIPT>, key: Expr) -> Expr {
        #[inline(never)]
        fn first_own_key(reflect: Expr, key: Expr) -> Expr {
            let loc = key.loc;
            let holder = object(&[(key, number(0, loc))], loc);
            member(
                call(dot(reflect, b"ownKeys", loc), &[holder], loc),
                number(0, loc),
            )
        }

        let loc = key.loc;
        let reflect = Expr::init_identifier(p.find_symbol(loc, b"Reflect").r#ref, loc);
        if p.unbound_name(&reflect).is_none() {
            return key;
        }
        first_own_key(reflect, key)
    }

    fn append_to_computed_property_chain(&mut self, expr: Expr) {
        self.out.computed_property_chain = self.out.computed_property_chain.join_with_comma(expr);
    }

    fn capture_extends(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        class: &mut G::Class,
    ) -> Option<Ref> {
        if self.extends_ref.is_none() {
            let (ref_, assign) = self.capture(p, b"_base", class.extends?);
            class.extends = Some(assign);
            self.extends_ref = Some(ref_);
        }
        self.extends_ref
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

            match (element.decorators_ref, analysis.kind) {
                (Some(ref_), _) => self.lower_decorated_element(p, prop, analysis, key, ref_),
                (None, ElementKind::AutoAccessor) => {
                    self.rewrite_auto_accessor_to_get_set(p, &prop, analysis, key)
                }
                (None, ElementKind::Field) => self.lower_field(p, prop, analysis, key),
                (None, _) => self.out.properties.push(prop),
            }
        }
    }

    fn lower_field(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        mut prop: Property,
        analysis: PropertyAnalysis,
        key: Expr,
    ) {
        prop.kind = PropertyKind::Normal;
        if !analysis.must_lower_field {
            return self.keep_field(p, prop, analysis, key);
        }

        let initializer = prop.initializer.take();
        if matches!(key.data, ExprData::EPrivateIdentifier(_)) {
            self.out.properties.push(prop);
        }
        if let Some(mut value) = initializer.filter(|_| !analysis.should_omit_field_initializer) {
            // Otherwise the name would depend on `may_have_static_setters`.
            if (analysis.side == ClassSide::Static || self.info.names_assigned_functions)
                // A decorator gets its key unconverted.
                && (analysis.decorators == Decorators::None || !matches!(key.data, ExprData::EIdentifier(_)))
            {
                value = Self::keep_name_in_output(p, value, key);
            }
            let assign = Expr::assign(member(this(key.loc), key), value);
            self.append_member(p.arena, analysis, assign);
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
        // A field with an experimental decorator waits: its setter may use any other field.
        if self.info.decorators == Decorators::Standard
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
        } else if self.info.defers_static_fields && analysis.decorators != Decorators::None {
            self.out.static_epilogue.push(expr);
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

    /// `bun run` folds `{ key: value }.key` in a function, unless the object has a second property.
    fn keep_name_in_output(p: &P<'a, '_, TYPESCRIPT>, value: Expr, key: Expr) -> Expr {
        if let Some(mut body) = wrapped_class(value) {
            body.value = body
                .value
                .map(|class| Self::keep_name_in_output(p, class, key));
            return value;
        }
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

    /// `accessor x = 1` => `#x = 1; get x() { return this.#x } set x(_) { this.#x = _ }`
    #[optimize(size)]
    fn rewrite_auto_accessor_to_get_set(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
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
        self.lower_field(p, storage, analysis, storage_key);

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

    /// `set key(_) { set(_) }`, with the key and the modifiers of `like`.
    fn push_setter(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        like: &Property,
        loc: Loc,
        set: impl FnOnce(&mut P<'a, '_, TYPESCRIPT>, Expr) -> Expr,
    ) {
        let arg = Self::generate_arg(p, b"_");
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

    /// `@dec static x = f()` can call code that names the class, as in tsc for targets below ES2022:
    ///
    ///   _a = _ => Foo = _; let Foo; Foo = class Foo { static { _a(this) } static x = f() }
    #[optimize(size)]
    fn initialize_outer_name_early(&mut self, p: &mut P<'a, '_, TYPESCRIPT>, class: &mut G::Class) {
        let loc = self.class_loc;
        let name = Expr {
            loc: UNMAPPED,
            ..self.outer_class_name(p, class)
        };
        let arg_name = p.temp_var_name(b"_");
        let arg = Self::generate_arg(p, arg_name);
        let assign = Expr::assign(name, Self::use_ref(p, arg, UNMAPPED));
        let setter = Self::arrow(p, &[arg], assign, UNMAPPED);
        let (ref_, assign) = self.capture(p, b"_setClass", setter);
        self.out.prefix.push(expr_stmt(assign));
        (self.out.static_prologue).push(call(Self::use_ref(p, ref_, loc), &[this(loc)], loc));
        self.early_name = class.class_name;
    }

    /// `export class Foo {}` => `export let Foo; Foo = class Foo {}`
    #[optimize(size)]
    fn declare_as_variable(
        p: &mut P<'a, '_, TYPESCRIPT>,
        name: LocRef,
        stmt: Stmt,
        stmts: &mut BumpVec<'a, Stmt>,
    ) {
        match stmt.data {
            StmtData::SClass(s) => {
                let local = S::Local {
                    kind: p.select_local_kind(S::Kind::KLet),
                    decls: DeclList::init_one(G::Decl {
                        binding: Self::binding(p, name.ref_, name.loc),
                        value: None,
                    }),
                    is_export: s.is_export,
                    ..Default::default()
                };
                let target = Self::use_ref(p, name.ref_, stmt.loc);
                let class = Expr::init(s.class, stmt.loc);
                stmts.extend([Stmt::alloc(local, stmt.loc), Stmt::assign(target, class)]);
            }
            StmtData::SExportDefault(s) if let js_ast::StmtOrExpr::Stmt(class) = s.value => {
                Self::declare_as_variable(p, name, class, stmts);
                let item = js_ast::ClauseItem {
                    alias: js_ast::ClauseItem::DEFAULT_ALIAS.into(),
                    alias_loc: stmt.loc,
                    name,
                    ..Default::default()
                };
                let export = S::ExportClause {
                    items: core::slice::from_mut(p.arena.alloc(item)).into(),
                    is_single_line: true,
                };
                stmts.push(Stmt::alloc(export, stmt.loc));
            }
            _ => stmts.push(stmt),
        }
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
        let mut value = Self::call_runtime(p, loc, b"__legacyDecorateClassTS", &args);

        // It holds the class as written until the decorators replace it.
        if let Some(ref_) = self.inner_class_name_ref
            && p.ts_use_counts.get(ref_.inner_index() as usize) != Some(&0)
        {
            self.declare_temp_ref(p, ref_);
            let assign = Expr::assign(Self::use_ref(p, ref_, loc), this(loc));
            self.out.static_prologue.push(assign);
            value = Expr::assign(Self::use_ref(p, ref_, loc), value);
        }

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
    ) {
        let (arena, loc) = (p.arena, self.class_loc);
        let order = analysis.decorator_order();
        let hint = Self::property_name_hint(p, key);
        let name = Self::name_of_key(p, key);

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
            let element = match analysis.private {
                None => {
                    self.out.properties.push(prop);
                    decorate_element(p, &[this(loc)])
                }
                Some(private) => {
                    let fn_ref = self.generate_temp_ref(p, concat(arena, &[b"_", hint, b"_fn"]));
                    let function = self.lower_private_method(p, &prop, analysis, hint, fn_ref);
                    let access = Self::private_access(p, private, analysis);
                    let element = decorate_element(p, &[access, function]);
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
        args.extend((prop.initializer).map(|value| Self::keep_function_name(p, value, key)));
        let value = Self::call_runtime(p, loc, b"__runInitializers", &args);

        let element = if analysis.kind == ElementKind::Field {
            prop.initializer = Some(value);
            self.lower_field(p, prop, analysis, key);
            let target = match analysis.private {
                None => this(loc),
                Some(private) => Self::private_access(p, private, analysis),
            };
            decorate_element(p, &[target])
        } else {
            // `__decorateElement` makes the getter and the setter, from a `WeakMap`.
            let weak_map = Self::new_weak_map(p, loc);
            let (storage_ref, assign) = self.capture(p, concat(arena, &[b"_", hint]), weak_map);
            self.out.static_prologue.push(assign);
            let storage = Self::use_ref(p, storage_ref, loc);

            let element = if analysis.private.is_none() {
                // This one evaluates the key and keeps the place of the property.
                let get = Self::call_runtime(p, loc, b"__privateGet", &[this(loc), storage]);
                self.push_getter(p, &prop, get);
                decorate_element(p, &[this(loc), storage])
            } else {
                let element = decorate_element(p, &[storage, storage]);
                let (ref_, assign) =
                    self.capture(p, concat(arena, &[b"_", hint, b"_acc"]), element);
                let (prop, loc) = (unmapped(prop), UNMAPPED);
                let descriptor = Self::use_ref(p, ref_, loc);
                self.push_getter(p, &prop, call_on_this(dot(descriptor, b"get", loc), None));
                self.push_setter(p, &prop, loc, |_, value| {
                    call_on_this(dot(descriptor, b"set", loc), Some(value))
                });
                assign
            };

            let add = Self::call_runtime(p, loc, b"__privateAdd", &[this(loc), storage, value]);
            self.append_member(arena, analysis, add);
            element
        };
        self.out.decorator_elements[order].push(element);

        let run = self.run_extra_initializers(p, index + 1, this(loc));
        self.append_member(arena, analysis, run);
    }

    /// A `#private` method cannot be replaced, so the name becomes an accessor for `fn_ref`.
    /// Returns the function as written, which is defined as a public method to keep its `super`:
    ///
    ///   static { _m = this.prototype["@#m"]; delete this.prototype["@#m"] }
    ///   "@#m"() {}
    ///   get #m() { return _m_fn }
    #[optimize(size)]
    fn lower_private_method(
        &mut self,
        p: &mut P<'a, '_, TYPESCRIPT>,
        prop: &Property,
        analysis: PropertyAnalysis,
        hint: &[u8],
        fn_ref: Ref,
    ) -> Expr {
        let (arena, loc) = (p.arena, self.class_loc);
        let prefix: &[u8] = match analysis.kind {
            ElementKind::Getter => b"@get #",
            ElementKind::Setter => b"@set #",
            _ => b"@#",
        };

        let name = concat(arena, &[prefix, hint]);
        self.out.properties.push(Property {
            kind: PropertyKind::Normal,
            key: prop.key.map(|key| string(arena, name, key.loc)),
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

        let (prop, function) = (&unmapped(*prop), Self::use_ref(p, fn_ref, UNMAPPED));
        match analysis.kind {
            ElementKind::Getter => self.push_getter(p, prop, call_on_this(function, None)),
            ElementKind::Setter => self.push_setter(p, prop, UNMAPPED, |_, value| {
                call_on_this(function, Some(value))
            }),
            _ => self.push_getter(p, prop, function),
        }
        Self::use_ref(p, method_ref, loc)
    }

    /// `__decorateElement` reaches a `#private` member through the methods of a `WeakMap`:
    /// `{ has: o => #x in o, get: o => o.#x, set: (o, v) => o.#x = v }`
    #[optimize(size)]
    fn private_access(
        p: &mut P<'a, '_, TYPESCRIPT>,
        private: Ref,
        analysis: PropertyAnalysis,
    ) -> Expr {
        let (arena, loc) = (p.arena, UNMAPPED);
        let object_ref = Self::generate_arg(p, b"o");
        let (name, target) = (
            Self::use_private(p, private, loc),
            Self::use_ref(p, object_ref, loc),
        );

        let has = E::Binary {
            op: js_ast::OpCode::BinIn,
            left: name,
            right: target,
        };
        let has = Self::arrow(p, &[object_ref], Expr::init(has, loc), loc);
        if analysis.kind != ElementKind::Field {
            return access_object(arena, &[has], loc);
        }

        let get = Self::arrow(p, &[object_ref], member(target, name), loc);
        let value_ref = Self::generate_arg(p, b"_");
        let set = Expr::assign(member(target, name), Self::use_ref(p, value_ref, loc));
        let set = Self::arrow(p, &[object_ref, value_ref], set, loc);
        access_object(arena, &[has, get, set], loc)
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
            self.rename_shadowing_ctor_names(p, &ctor.func);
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
        match self.early_name {
            Some(name) => Self::declare_as_variable(p, name, stmt, stmts),
            None => stmts.push(stmt),
        }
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

        if self.temps_place != TempsPlace::Arrow {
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

    fn new_weak_map(p: &mut P<'a, '_, TYPESCRIPT>, loc: Loc) -> Expr {
        let target = Expr::init_identifier(p.find_symbol(loc, b"WeakMap").r#ref, loc);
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

fn access_object(arena: &Arena, methods: &[Expr], loc: Loc) -> Expr {
    let entries: Vec<_> = ([b"has", b"get", b"set"].into_iter().zip(methods))
        .map(|(name, &method)| (string(arena, name, loc), method))
        .collect();
    object(&entries, loc)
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

/// `function.call(this, value)`
fn call_on_this(function: Expr, value: Option<Expr>) -> Expr {
    let loc = function.loc;
    let target = dot(function, b"call", loc);
    match value {
        Some(value) => call(target, &[this(loc), value], loc),
        None => call(target, &[this(loc)], loc),
    }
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
