//! `lib/util/Components.js` of eslint-plugin-react, from `getWrapperFunctions` on. This is the code
//! that detects a file's components. It fills a [`ComponentList`].
//!
//! Upstream merges its visitors with the rule's and fills the list while ESLint walks the tree.
//! Here [`Components`] collects its own nodes up front and processes them up to a point that the
//! rule specifies. A rule calls [`Components::advance`] first in every listener that reads or
//! updates the components, and [`Components::finish`] first in `finish`.
//!
//! | upstream | here |
//! |---|---|
//! | `Components.detect(rule)` | [`Components::new`] |
//! | `mergeRules([detectionInstructions, ..])` | [`Components::with`], [`Instructions`] |
//! | `utils.findReturnStatement` | `util_ast::find_return_statement` |
//! | `utils.isReactHookCall`, `reactImportInstructions` | in `hook-use-state`, their only user |
//! | `components.add(node, 0)` for a `ThisExpression` | nothing: that `this` is never looked up |
//!
//! A `Call`, `Dot` or `Index` that is a whole optional chain is treated as the `CallExpression` or
//! `MemberExpression`, not as the `ChainExpression` around it.

use crate::util_ast::get_property_name;
use crate::util_component_util::{
    Pragmas, get_parent_es5_component, get_parent_es6_component, is_es5_component,
    is_es6_component, is_explicit_component_function, may_have_explicit_components,
};
use crate::util_components_list::{At, Component, ComponentId, ComponentList, Confidence, Queue};
use crate::util_components_related::Related;
use crate::util_is_create_element::is_member_called;
use crate::util_is_destructured_from_pragma_import::is_destructured_from_pragma_import;
use crate::util_is_first_letter_capitalized::is_first_letter_capitalized;
use crate::util_jsx::{self, Branches, Nulls};
use crate::util_pragma::{get_create_class_from_context, mentions_create_class};
use crate::util_props::{is_default_props_declaration, is_prop_types_declaration};
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::types::IdMap;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::{estree_parent, last_sequence_expression, normalize};
use rustc_hash::FxHashMap;
use smallvec::SmallVec;
use std::cell::{OnceCell, RefCell};

// ───────────────────────────── the stages ─────────────────────────────

/// Which listeners an [`Instructions`] has for a node type `X`: only `X`, or `X:exit` as well.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Visit {
    Enter,
    EnterAndExit,
}

/// One of the visitors that upstream merges in between its detection and the rule.
pub(crate) trait Instructions<'a> {
    /// Adds every node this visitor needs to be called with, in any order. It should filter out as
    /// many as a cheap test allows.
    fn nodes(&self, file: &'a File<'a>, add: &mut dyn FnMut(Node<'a>, Visit));
    fn enter(&mut self, node: Node<'a>, components: &mut Components<'a>);
    fn exit(&mut self, _node: Node<'a>, _components: &mut Components<'a>) {}
    fn program_exit(&mut self, _components: &mut Components<'a>) {}
}

/// Which [`Instructions`] method to call.
#[derive(Copy, Clone)]
enum Moment<'a> {
    Enter(Node<'a>),
    Exit(Node<'a>),
    ProgramExit,
}

// ───────────────────────────── node.parent ─────────────────────────────

/// An expression's `node.parent`, limited to the `type`s that upstream checks for.
#[derive(Copy, Clone)]
enum Parent<'a> {
    VariableDeclarator(VarDecl<'a>),
    AssignmentExpression(Expr<'a>),
    /// A `Prop` or a `PatProp`. `node` is its value or its computed key.
    Property(Node<'a>),
    ReturnStatement(Stmt<'a>),
    ExportDefaultDeclaration,
    /// `node` is its body.
    ArrowFunctionExpression(Func<'a>),
    SequenceExpression(Expr<'a>),
    CallExpression(Expr<'a>),
    Other,
}

impl<'a> Parent<'a> {
    /// The expression that `node` appears as in the source.
    fn as_expression(node: Node<'a>) -> Option<Expr<'a>> {
        node.owner_or_self().as_expr()
    }

    fn of(node: Node<'a>) -> Parent<'a> {
        let Some(e) = Parent::as_expression(node) else {
            return Parent::Other;
        };
        // The parent is a `ChainExpression` or a `JSXExpressionContainer`.
        if e.is_chain_root() || e.jsx_container_span().is_some() {
            return Parent::Other;
        }
        match estree_parent(Node::Expr(e)) {
            Node::VarDecl(declarator) => Parent::VariableDeclarator(declarator),
            Node::Expr(parent) => match parent.kind() {
                // A default is in an `AssignmentPattern`.
                ExprKind::Assign { .. } if !parent.is_assignment_target() => {
                    Parent::AssignmentExpression(parent)
                }
                ExprKind::Binary {
                    op: BinOp::Comma, ..
                } => Parent::SequenceExpression(parent),
                ExprKind::Call(_) => Parent::CallExpression(parent),
                _ => Parent::Other,
            },
            Node::Stmt(statement) => match statement.kind() {
                StmtKind::Return(_) => Parent::ReturnStatement(statement),
                StmtKind::ExportDefault(_) => Parent::ExportDefaultDeclaration,
                _ => Parent::Other,
            },
            Node::Func(arrow) => Parent::ArrowFunctionExpression(arrow),
            parent @ Node::Prop(prop)
                if prop.kind() != PropKind::Spread && !prop.is_jsx_attribute() =>
            {
                Parent::Property(parent)
            }
            parent @ Node::PatProp(prop) if prop.default() != Some(e) => Parent::Property(parent),
            _ => Parent::Other,
        }
    }

    /// An `AssignmentExpression`'s `parent.left.name` or a `Property`'s `parent.key.name`. The
    /// outer `None` means it's neither.
    fn name(self) -> Option<Option<&'a [u8]>> {
        match self {
            Parent::AssignmentExpression(assignment) => {
                Some(assignment.left().and_then(Expr::as_ident).map(Name::bytes))
            }
            Parent::Property(property) => Some(get_property_name(property)),
            _ => None,
        }
    }
}

/// `property.key`
fn key_of(property: Node<'_>) -> Option<Key<'_>> {
    match property {
        Node::Prop(prop) => prop.key(),
        Node::PatProp(prop) => prop.key(),
        _ => None,
    }
}

// ───────────────────────────── wrapper functions ─────────────────────────────

/// An element of `getWrapperFunctions`'s result. `None` is `undefined`, or a falsy `object`.
#[derive(Copy, Clone)]
struct WrapperFunction<'a> {
    object: Option<&'a [u8]>,
    property: Option<&'a [u8]>,
}

/// `getWrapperFunctions`. Entries that can't equal any name are skipped.
fn get_wrapper_functions<'a>(file: &'a File<'a>, pragma: &'a [u8]) -> Vec<WrapperFunction<'a>> {
    let component_wrapper_functions = file.settings().get(b"componentWrapperFunctions");
    let component_wrapper_functions =
        (component_wrapper_functions.and_then(Json::as_array)).unwrap_or_default();
    let configured = component_wrapper_functions
        .iter()
        .filter_map(|wrapper_function| {
            if let Some(property) = wrapper_function.as_str() {
                return Some(WrapperFunction {
                    object: None,
                    property: Some(property),
                });
            }
            let property = match wrapper_function.get(b"property") {
                Some(property) => Some(property.as_str()?),
                None => None,
            };
            let object = match wrapper_function.get(b"object").filter(|it| it.is_truthy()) {
                Some(object) => Some(object.as_str()?),
                None => None,
            };
            let object = object.map(|it| if it == b"<pragma>" { pragma } else { it });
            Some(WrapperFunction { object, property })
        });
    let pragma_wrappers = ["forwardRef", "memo"].map(|property| WrapperFunction {
        object: Some(pragma),
        property: Some(property.as_bytes()),
    });
    configured.chain(pragma_wrappers).collect()
}

/// `getComponentNameFromJSXElement`
fn get_component_name_from_jsx_element(node: Expr<'_>) -> Option<Name<'_>> {
    match node.kind() {
        ExprKind::Jsx(jsx) => jsx.tag()?.as_ident(),
        _ => None,
    }
}

/// `getNameOfWrappedComponent`: the name of the first JSX element.
fn get_name_of_wrapped_component<'a>(node: List<'a, Expr<'a>>) -> Option<Name<'a>> {
    match node.first()?.as_fn()?.body() {
        FnBody::Expr(body) => get_component_name_from_jsx_element(body),
        FnBody::Block(body) => body
            .iter()
            .find_map(|item| match item.kind() {
                StmtKind::Return(argument) => Some(argument),
                _ => None,
            })?
            .and_then(get_component_name_from_jsx_element),
        FnBody::None => None,
    }
}

/// The name `getDetectedComponents` lists `node` under. `node` is already [`normalize`]d.
fn name_of_detected_component(node: Node<'_>) -> Option<Name<'_>> {
    match node {
        Node::Class(class) if matches!(class.owner(), Node::Stmt(_)) => {
            class.name().map(Ident::name)
        }
        Node::Func(func) if func.is_arrow() => match Parent::of(node) {
            Parent::VariableDeclarator(declarator) => declarator.pat().as_ident(),
            _ => None,
        },
        _ => None,
    }
}

/// `Children.map(children, callback, thisArg)`, `React.Children.forEach(..)`: true for the callee.
fn is_children_method(callee: Expr<'_>) -> bool {
    callee.object().is_some_and(|object| {
        object.is_ident("Children")
            || (!object.is_chain_root()
                && ast_utils::is_member_access_of_any(object, &["Children"]))
    }) && ast_utils::is_member_access_of_any(callee, &["map", "forEach"])
}

/// For the function `e` that is an argument of `call`: the argument that the call takes as the `this` of the function,
/// if the call is one that says what the `this` is. That's an array method, `Array.from`, `Array.fromAsync`,
/// `Reflect.apply` or `Children.map`. `None` for any other call, and `Some(None)` if the argument is left out.
fn this_arg_of_callback<'a>(call: Call<'a>, e: Expr<'a>) -> Option<Option<Expr<'a>>> {
    let (callee, args) = (call.callee(), call.args());
    let (callback, this_arg) = if ast_utils::is_reflect_apply(callee) {
        (0, 1)
    } else if ast_utils::is_array_from_method(callee)
        || ast_utils::is_array_from_async_method(callee)
        || is_children_method(callee)
    {
        (1, 2)
    } else if ast_utils::is_method_which_has_this_arg(callee) {
        (0, 1)
    } else {
        return None;
    };
    (args.get(callback) == Some(e)).then(|| args.get(this_arg))
}

/// True if `func` is called with the `this` around it: `function () {}.bind(this)`, `.call(this)`, `.apply(this)`, or
/// the `this` is the last argument of an array method, as in `items.map(function () {}, this)`.
fn is_given_this_around(func: Func<'_>) -> bool {
    let Node::Expr(e) = func.owner() else {
        return false;
    };
    let Node::Expr(parent) = e.parent() else {
        return false;
    };
    let is_this = |it: Option<Expr<'_>>| it.is_some_and(|it| it.tag() == ExprTag::This);
    match parent.kind() {
        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
            obj == e
                && ast_utils::is_member_access_of_any(parent, &["bind", "call", "apply"])
                && matches!(
                    parent.parent().as_expr().map(Expr::kind),
                    Some(ExprKind::Call(call)) if call.callee() == parent && is_this(call.args().first())
                )
        }
        ExprKind::Call(call) => this_arg_of_callback(call, e).is_some_and(is_this),
        _ => false,
    }
}

/// True if `func` is an argument of a call that can give it any `this`: `it("renders", function () {})`. A call that
/// says what the `this` is, like `items.map(function () {})`, only counts if it gives the function an object.
fn is_callback_with_a_this(func: Func<'_>) -> bool {
    let Node::Expr(e) = func.owner() else {
        return false;
    };
    match e.parent().as_expr().map(Expr::kind) {
        Some(ExprKind::Call(call)) if call.callee() != e => match this_arg_of_callback(call, e) {
            Some(this_arg) => this_arg.is_some_and(|it| !ast_utils::is_null_or_undefined(it)),
            None => true,
        },
        Some(ExprKind::New(_)) => true,
        _ => false,
    }
}

/// True if `this` in `func` isn't the `this` of the code around it.
pub(crate) fn has_own_this(func: Func<'_>) -> bool {
    !func.is_arrow() && !is_given_this_around(func)
}

/// True if `this` in `scope` isn't the `this` of the scope around it: `scope` is a function with a `this` of its own, a
/// class field's initializer or a static block.
fn binds_this(scope: Scope<'_>) -> bool {
    match scope.kind() {
        ScopeKind::Function => matches!(scope.node(), Node::Func(func) if has_own_this(func)),
        ScopeKind::ClassFieldInitializer | ScopeKind::ClassStaticBlock => true,
        _ => false,
    }
}

/// The function of a function component: the component itself, or what its `memo` or `forwardRef` call wraps. Of
/// `memo(forwardRef(function () {}))` the inner call is a component too, and the closer one.
fn function_of_component(component: Node<'_>) -> Option<Func<'_>> {
    match component {
        Node::Func(func) => Some(func),
        Node::Expr(e) => e.as_call()?.args().first()?.as_fn(),
        _ => None,
    }
}

// ───────────────────────────── the engine ─────────────────────────────

/// Cached results of `isReturningJSX`, `isReturningJSXOrNull` and `isReturningOnlyNull` for a
/// function, one bit per question.
#[derive(Copy, Clone, Default)]
struct Returning {
    computed: u8,
    answers: u8,
}

#[derive(PartialEq, Eq)]
enum Walk {
    NotStarted,
    Started,
    Finished,
}

/// The two things `Components.detect` passes to a rule: `components` and `utils`.
pub(crate) struct Components<'a> {
    file: &'a File<'a>,
    pragmas: OnceCell<Pragmas<'a>>,
    wrapper_functions: OnceCell<Vec<WrapperFunction<'a>>>,
    list: ComponentList<'a>,
    /// The result of `getDetectedComponents`, by name. An entry may have been banned since it was added.
    detected: FxHashMap<Name<'a>, SmallVec<[ComponentId; 1]>>,
    related: Related<'a>,
    returning: RefCell<IdMap<Func<'a>, Returning>>,
    queue: Queue<'a>,
    /// `None` while it's being called.
    stages: Vec<Option<Box<dyn Instructions<'a> + 'a>>>,
    walk: Walk,
    /// See [`Components::closest_candidate`].
    candidates: IdMap<Scope<'a>, Option<Scope<'a>>>,
    /// The same for a climb that ends at the scope that binds `this`. Only a file without a config has one.
    candidates_of_this: Option<Box<IdMap<Scope<'a>, Option<Scope<'a>>>>>,
    /// Cache of [`Components::get_pragma_component_wrapper`] for a function, where the result
    /// doesn't depend on how far the walk is. Many nodes inside a function wrapped in many calls
    /// look it up.
    wrappers: IdMap<Func<'a>, Option<Expr<'a>>>,
    /// Cache of [`get_name_of_wrapped_component`], by first argument. It scans a whole function body.
    wrapped: IdMap<Expr<'a>, Option<Name<'a>>>,
    /// Cached [`may_have_explicit_components`].
    may_have_explicit: OnceCell<bool>,
    /// Cache for [`is_explicit_component_function`].
    documented_at: AncestorMemo<'a, Option<u32>>,
}

impl<'a> Components<'a> {
    /// Returns false only if nothing but banned entries can get into this file's list.
    pub(crate) fn may_have_any(file: &'a File<'a>) -> bool {
        const NAMES: [&str; 8] = [
            "Component",
            "PureComponent",
            "createElement",
            "memo",
            "forwardRef",
            "propTypes",
            "defaultProps",
            "getDefaultProps",
        ];
        // `@extends React.Component`
        let has_tag = || {
            let mut comments = file.comments().map(|it| it.comment_value());
            file.has_classes() && comments.any(|it| strings::contains(it, b"React."))
        };
        file.mentions_any(&NAMES)
            || file.has_exprs([ExprTag::Jsx, ExprTag::Null])
            || mentions_create_class(file, get_create_class_from_context(file))
            || file.settings().get(b"componentWrapperFunctions").is_some()
            || has_tag()
    }

    /// Does no work until the first query.
    pub(crate) fn new(file: &'a File<'a>) -> Components<'a> {
        Components {
            file,
            pragmas: OnceCell::new(),
            wrapper_functions: OnceCell::new(),
            list: ComponentList::default(),
            detected: FxHashMap::default(),
            related: Related::default(),
            returning: RefCell::new(IdMap::new()),
            queue: Queue::default(),
            stages: Vec::new(),
            walk: Walk::NotStarted,
            candidates: IdMap::new(),
            candidates_of_this: None,
            wrappers: IdMap::new(),
            wrapped: IdMap::new(),
            may_have_explicit: OnceCell::new(),
            documented_at: AncestorMemo::default(),
        }
    }

    /// `componentUtil.isES6Component(node, context)`, for a node in the list.
    pub(crate) fn is_es6_component(&mut self, node: Node<'a>) -> bool {
        match node {
            Node::Class(class) => is_es6_component(class, self.pragmas()),
            Node::Func(func) => {
                let file = self.file;
                *(self.may_have_explicit).get_or_init(|| may_have_explicit_components(file))
                    && is_explicit_component_function(func, &mut self.documented_at)
            }
            _ => false,
        }
    }

    /// Adds one more visitor between the detection and the rule. Add them in upstream's order.
    pub(crate) fn with(mut self, stage: Box<dyn Instructions<'a> + 'a>) -> Components<'a> {
        self.stages.push(Some(stage));
        self
    }

    pub(crate) fn pragmas(&self) -> &Pragmas<'a> {
        self.pragmas.get_or_init(|| Pragmas::new(self.file))
    }

    fn wrapper_functions(&self) -> &[WrapperFunction<'a>] {
        self.wrapper_functions
            .get_or_init(|| get_wrapper_functions(self.file, self.pragmas().pragma))
    }

    // ───────────────────────────── the walk ─────────────────────────────

    /// Queues `node` for `detectionInstructions`.
    fn push(&mut self, node: Node<'a>) {
        self.queue.push(At::enter(node), 0, node);
    }

    /// `callee.property.name` or `callee.name`
    fn name_of_callee(callee: Expr<'a>) -> Option<&'a [u8]> {
        match callee.tag() {
            ExprTag::Dot | ExprTag::Index if !callee.is_chain_root() => {
                get_property_name(Node::Expr(callee))
            }
            _ => callee.as_ident().map(Name::bytes),
        }
    }

    /// Collects the nodes where upstream's visitors do something.
    fn start(&mut self) {
        if self.walk != Walk::NotStarted {
            return;
        }
        self.walk = Walk::Started;
        let file = self.file;
        let pragmas = *self.pragmas();
        let mentions = |name: &[u8]| std::str::from_utf8(name).is_ok_and(|it| file.mentions(it));
        // With a stage, the timing of `components.list()` calls is observable, so no node can be skipped.
        let has_stages = !self.stages.is_empty();

        // CallExpression
        let properties = self.wrapper_functions().iter().map(|it| it.property);
        if properties.clone().any(|it| it.is_none_or(mentions)) {
            let properties: SmallVec<[Option<&[u8]>; 4]> = properties.collect();
            for call in file.exprs_of_kind(ExprTag::Call) {
                let callee = call.callee().and_then(Components::name_of_callee);
                if properties.contains(&callee) {
                    self.push(Node::Expr(call));
                }
            }
        }
        // ClassExpression, ClassDeclaration
        for class in file.classes() {
            if is_es6_component(class, &pragmas) {
                self.push(Node::Class(class));
            }
        }
        // ObjectExpression
        if mentions_create_class(file, pragmas.create_class) {
            let calls = [ExprTag::Call, ExprTag::New].map(|tag| file.exprs_of_kind(tag));
            for call in calls.into_iter().flatten().filter_map(Expr::as_call_like) {
                for argument in call.args() {
                    let node = Node::Expr(argument);
                    if argument.tag() == ExprTag::Object && is_es5_component(node, &pragmas) {
                        self.push(node);
                    }
                }
            }
        }
        // FunctionExpression, FunctionDeclaration, ArrowFunctionExpression
        let can_return_jsx_or_null =
            file.has_exprs([ExprTag::Jsx, ExprTag::Null]) || file.mentions("createElement");
        for func in file
            .funcs()
            .filter(|it| ast_utils::is_function_with_body(*it))
        {
            let node = Node::Func(func);
            // A function that doesn't return JSX or `null` is never a component.
            if has_stages
                || (func.is_async() && func.is_generator())
                || (can_return_jsx_or_null && self.is_returning_jsx_or_null(node, Branches::Any))
            {
                self.push(node);
            }
        }
        // ThisExpression
        if has_stages {
            let this_expressions = file.exprs_of_kind(ExprTag::This);
            for e in this_expressions.filter(|it| !it.is_jsx_tag_name()) {
                self.push(Node::Expr(e));
            }
        }
        // MemberExpression of propTypes.js and defaultProps.js
        if file.mentions_any(&["propTypes", "defaultProps", "getDefaultProps"]) {
            let members = [ExprTag::Dot, ExprTag::Index].map(|tag| file.exprs_of_kind(tag));
            for node in members.into_iter().flatten().map(Node::Expr) {
                if is_prop_types_declaration(node) || is_default_props_declaration(node) {
                    self.push(node);
                }
            }
        }

        let queue = &mut self.queue;
        for (stage, rank) in self.stages.iter().flatten().zip(1u8..) {
            stage.nodes(file, &mut |node, visit| {
                queue.push(At::enter(node), rank, node);
                if visit == Visit::EnterAndExit {
                    queue.push(At::exit(node), rank, node);
                }
            });
        }
    }

    /// `detectionInstructions`, plus the one thing propTypes.js and defaultProps.js do to the list.
    fn detect(&mut self, node: Node<'a>) {
        match node {
            Node::Expr(e) => match e.kind() {
                ExprKind::Call(call) => {
                    if self.is_pragma_component_wrapper(node)
                        && call.args().first().is_some_and(|it| it.as_fn().is_some())
                    {
                        self.add(node, Confidence::Certain);
                    }
                }
                ExprKind::Object(_) => {
                    self.add(node, Confidence::Certain);
                }
                // The `this` that upstream bans here is never looked up, so only the search runs.
                // It can call `list()`, which has side effects.
                ExprKind::This => {
                    self.get_parent_stateless_component(node);
                }
                _ => {
                    self.get_related_component(e);
                }
            },
            Node::Func(func) if func.is_async() && func.is_generator() => {
                self.add(node, Confidence::Banned);
            }
            Node::Func(_) => {
                if let Some(component) = self.get_stateless_component(node) {
                    self.add(component, Confidence::Certain);
                }
            }
            _ => {
                self.add(node, Confidence::Certain);
            }
        }
    }

    fn instruct(&mut self, stage: usize, moment: Moment<'a>) {
        let Some(mut instructions) = self.stages.get_mut(stage).and_then(Option::take) else {
            return;
        };
        match moment {
            Moment::Enter(node) => instructions.enter(node, self),
            Moment::Exit(node) => instructions.exit(node, self),
            Moment::ProgramExit => instructions.program_exit(self),
        }
        if let Some(stage_slot) = self.stages.get_mut(stage) {
            *stage_slot = Some(instructions);
        }
    }

    /// Runs everything upstream's visitors have done by the time the rule's listener is called at
    /// `to`. It never moves backwards.
    pub(crate) fn advance(&mut self, to: At) {
        self.start();
        while let Some(event) = self.queue.pop_until(to) {
            match event.rank.checked_sub(1).map(usize::from) {
                None => self.detect(event.node),
                Some(stage) if event.at.is_exit() => {
                    self.instruct(stage, Moment::Exit(event.node));
                }
                Some(stage) => self.instruct(stage, Moment::Enter(event.node)),
            }
        }
    }

    /// Runs the rest of the walk, then the stages' `Program:exit`.
    pub(crate) fn finish(&mut self) {
        self.advance(At::END);
        if std::mem::replace(&mut self.walk, Walk::Finished) == Walk::Finished {
            return;
        }
        for stage in 0..self.stages.len() {
            self.instruct(stage, Moment::ProgramExit);
        }
    }

    // ───────────────────────────── components ─────────────────────────────

    pub(crate) fn add(&mut self, node: Node<'a>, confidence: Confidence) -> ComponentId {
        let id = self.list.add(node, confidence);
        if confidence == Confidence::Certain
            && let Some(name) = name_of_detected_component(normalize(node))
        {
            let detected = self.detected.entry(name).or_default();
            if detected.last() != Some(&id) {
                detected.push(id);
            }
        }
        id
    }

    pub(crate) fn get(&self, node: Node<'a>) -> Option<ComponentId> {
        self.list.get(node)
    }

    pub(crate) fn set(&mut self, node: Node<'a>) -> Option<ComponentId> {
        self.list.set(node)
    }

    /// `set`, for a node that is about its `this` and that [`get_parent_component_of_this`] found no component for.
    /// upstream assigns it to the closest component around it. Without an ESLint or oxlint config a function component
    /// only gets it if the `this` is its own. A class or a `createReactClass` object gets it as upstream does.
    ///
    /// [`get_parent_component_of_this`]: Self::get_parent_component_of_this
    pub(crate) fn set_of_this(&mut self, node: Node<'a>) -> Option<ComponentId> {
        if self.file.language().has_no_foreign_config()
            && let Some(id) = self.list.enclosing(node)
            && let Some(function) = function_of_component(self.list.component(id).node)
            && !self.has_this_of(node, function)
        {
            return None;
        }
        self.set(node)
    }

    /// True if the `this` at `node` is the one that the component with the function `component` has.
    fn has_this_of(&mut self, node: Node<'a>, component: Func<'a>) -> bool {
        for scope in node.scope().chain() {
            if scope.kind() == ScopeKind::Function && scope.node() == Node::Func(component) {
                return binds_this(scope) || self.is_this_of_component(scope.parent());
            }
            if binds_this(scope) {
                return false;
            }
        }
        false
    }

    /// For an arrow function inside `scope` that is a component: false if its `this` is an object that isn't a
    /// component, which is the `this` of a method, a class field, a static block or a constructor. So is the `this`
    /// of a callback, like the function of a Mocha test: what calls it decides. At the top of the file, in a function
    /// that is only called, like `function withLabel(Wrapped) { return props => .. }`, and in the callback of an
    /// array method without a `thisArg`, the `this` is `undefined`, as it is in a component.
    fn is_this_of_component(&mut self, scope: Option<Scope<'a>>) -> bool {
        let Some(binder) = scope.and_then(|it| it.chain().find(|it| binds_this(*it))) else {
            return true;
        };
        let node = binder.node();
        match node {
            Node::Func(func) => {
                self.is_passed_to_wrapper(node)
                    || self.get_stateless_component(node).is_some()
                    || (!is_callback_with_a_this(func)
                        && ast_utils::is_default_this_binding_with(
                            func,
                            true,
                            &mut ast_utils::ThisBindingMemo::default(),
                        ))
            }
            _ => false,
        }
    }

    pub(crate) fn list(&mut self) -> Vec<ComponentId> {
        self.list.list()
    }

    pub(crate) fn length(&self) -> usize {
        self.list.length()
    }

    pub(crate) fn component(&self, id: ComponentId) -> &Component<'a> {
        self.list.component(id)
    }

    pub(crate) fn component_mut(&mut self, id: ComponentId) -> &mut Component<'a> {
        self.list.component_mut(id)
    }

    // ───────────────────────────── utils ─────────────────────────────

    pub(crate) fn is_destructured_from_pragma_import(
        &self,
        node: Node<'a>,
        variable: Name<'a>,
    ) -> bool {
        is_destructured_from_pragma_import(node, variable, self.pragmas().pragma)
    }

    /// `ask(node)`. For a function, the result is cached as the answer to `question`.
    fn is_returning(&self, node: Node<'a>, question: u8, ask: &dyn Fn(Node<'a>) -> bool) -> bool {
        let Node::Func(func) = normalize(node) else {
            return ask(node);
        };
        let bit = 1 << question;
        let known = self.returning.borrow().get(func).copied();
        if let Some(known) = known.filter(|it| it.computed & bit != 0) {
            return known.answers & bit != 0;
        }
        let answer = ask(node);
        let mut returning = self.returning.borrow_mut();
        let known = returning.get_or_insert_with(func, Returning::default);
        known.computed |= bit;
        known.answers |= u8::from(answer) << question;
        answer
    }

    /// `isReturningJSX`
    pub(crate) fn is_returning_jsx(&self, node: Node<'a>, branches: Branches) -> bool {
        let pragma = self.pragmas().pragma;
        self.is_returning(node, u8::from(branches == Branches::All), &|node| {
            util_jsx::is_returning_jsx(node, pragma, branches, Nulls::Ignore)
        })
    }

    /// `isReturningJSXOrNull`
    pub(crate) fn is_returning_jsx_or_null(&self, node: Node<'a>, branches: Branches) -> bool {
        let pragma = self.pragmas().pragma;
        self.is_returning(node, 2 + u8::from(branches == Branches::All), &|node| {
            util_jsx::is_returning_jsx(node, pragma, branches, Nulls::Count)
        })
    }

    pub(crate) fn is_returning_only_null(&self, node: Node<'a>) -> bool {
        self.is_returning(node, 4, &util_jsx::is_returning_only_null)
    }

    /// `getPragmaComponentWrapper`. Returns the outermost wrapper function call around `node`.
    pub(crate) fn get_pragma_component_wrapper(&mut self, node: Node<'a>) -> Option<Expr<'a>> {
        let func = node.as_func();
        if let Some(&known) = func.and_then(|it| self.wrappers.get(it)) {
            return known;
        }
        let mut current_node = node;
        let mut prev_node = None;
        // The answer for `a.memo(..)` depends on how far the walk is, so it isn't cached.
        let mut is_certain = true;
        while let Parent::CallExpression(call) = Parent::of(current_node) {
            let callee = call.callee().map(Expr::tag);
            is_certain &= !matches!(callee, Some(ExprTag::Dot | ExprTag::Index));
            if !self.is_pragma_component_wrapper(Node::Expr(call)) {
                break;
            }
            current_node = Node::Expr(call);
            prev_node = Some(call);
        }
        if let (true, Some(func)) = (is_certain, func) {
            self.wrappers.insert(func, prev_node);
        }
        prev_node
    }

    /// `nodeWrapsComponent`. True if `memo` or `forwardRef` wraps a component that's already
    /// detected, false if it creates a new one.
    fn node_wraps_component(&mut self, node: Call<'a>) -> bool {
        let child_component = node.args().first().and_then(|first| {
            let name = || get_name_of_wrapped_component(node.args());
            *self.wrapped.get_or_insert_with(first, name)
        });
        // `getDetectedComponents` calls `list()`, which copies used props to the enclosing components.
        if !self.stages.is_empty() {
            self.list.list();
        }
        child_component
            .and_then(|it| self.detected.get(&it))
            .is_some_and(|detected| {
                let mut detected = detected.iter().map(|&id| self.list.component(id));
                detected.any(|it| it.confidence == Confidence::Certain)
            })
    }

    /// `isPragmaComponentWrapper`. The result depends on how far the walk is.
    pub(crate) fn is_pragma_component_wrapper(&mut self, node: Node<'a>) -> bool {
        let Some(call) = node.as_expr().and_then(Expr::as_call) else {
            return false;
        };
        let callee = call.callee();
        let name = Components::name_of_callee(callee);
        if matches!(callee.tag(), ExprTag::Dot | ExprTag::Index) && !callee.is_chain_root() {
            let object = callee.object().and_then(Expr::as_ident).map(Name::bytes);
            let is_wrapper = self
                .wrapper_functions()
                .iter()
                .any(|it| it.object.is_some() && it.object == object && it.property == name);
            return is_wrapper && !self.node_wraps_component(call);
        }
        let pragma = self.pragmas().pragma;
        self.wrapper_functions().iter().any(|it| {
            it.property == name
                && it.object.is_none_or(|object| {
                    // Functions coming from the current pragma need special handling
                    let name = callee.as_ident().filter(|_| object == pragma);
                    name.is_some_and(|name| self.is_destructured_from_pragma_import(node, name))
                })
        })
    }

    fn get_parent_class_component(&self, node: Node<'a>) -> Option<Node<'a>> {
        let pragmas = *self.pragmas();
        get_parent_es6_component(node, &pragmas)
            .map(Node::Class)
            .or_else(|| get_parent_es5_component(node, &pragmas).map(Node::Expr))
    }

    pub(crate) fn get_parent_component(&mut self, node: Node<'a>) -> Option<Node<'a>> {
        self.get_parent_class_component(node)
            .or_else(|| self.get_parent_stateless_component(node))
    }

    /// `getParentComponent`, for a node that is about its `this`. See
    /// [`get_parent_stateless_component_of_this`](Self::get_parent_stateless_component_of_this).
    pub(crate) fn get_parent_component_of_this(&mut self, node: Node<'a>) -> Option<Node<'a>> {
        self.get_parent_class_component(node)
            .or_else(|| self.get_parent_stateless_component_of_this(node))
    }

    fn is_in_allowed_position_for_component(mut node: Node<'a>) -> bool {
        loop {
            match Parent::of(node) {
                Parent::VariableDeclarator(_)
                | Parent::AssignmentExpression(_)
                | Parent::Property(_)
                | Parent::ReturnStatement(_)
                | Parent::ExportDefaultDeclaration
                | Parent::ArrowFunctionExpression(_) => return true,
                Parent::SequenceExpression(sequence)
                    if Some(last_sequence_expression(sequence)) == Parent::as_expression(node) =>
                {
                    node = Node::Expr(sequence);
                }
                _ => return false,
            }
        }
    }

    /// `getStatelessComponent`. Returns `node` if it's a stateless component, or the `memo` or
    /// `forwardRef` call around it.
    pub(crate) fn get_stateless_component(&mut self, node: Node<'a>) -> Option<Node<'a>> {
        let node = normalize(node);
        let func = node
            .as_func()
            .filter(|it| ast_utils::is_function_with_body(*it))?;
        let id = func.name().map(Ident::bytes);
        let any = Branches::Any;
        if func.kind() == FnKind::Decl {
            return ((id.is_none() || is_first_letter_capitalized(id))
                && self.is_returning_jsx_or_null(node, any))
            .then_some(node);
        }

        let parent = Parent::of(node);
        let left = match parent {
            Parent::AssignmentExpression(assignment) => assignment.left(),
            _ => None,
        };
        let member_on_the_left = left.filter(|it| ast_utils::is_member_expression(*it));
        let is_property_assignment = member_on_the_left.is_some();
        let is_module_exports_assignment = member_on_the_left.is_some_and(|it| {
            it.object().is_some_and(|object| object.is_ident("module"))
                && is_member_called(it, "exports")
        });

        match parent {
            Parent::ExportDefaultDeclaration => {
                return self.is_returning_jsx(node, any).then_some(node);
            }
            Parent::VariableDeclarator(declarator) if self.is_returning_jsx_or_null(node, any) => {
                let name = declarator.pat().as_ident().map(Name::bytes);
                return is_first_letter_capitalized(name).then_some(node);
            }
            // case: const any = () => { return (props) => null }
            // case: const any = () => (props) => null
            Parent::ReturnStatement(_) | Parent::ArrowFunctionExpression(_)
                if !self.is_returning_jsx(node, any) =>
            {
                return None;
            }
            _ => {}
        }

        // case: any = () => { return => null }
        // case: any = () => null
        if let Some(left) = left
            && !is_property_assignment
            && self.is_returning_jsx_or_null(node, any)
        {
            let name = left.as_ident().map(Name::bytes);
            return is_first_letter_capitalized(name).then_some(node);
        }

        let enclosing_function = match parent {
            // case: any = () => () => null
            // case: { any: () => () => null }
            Parent::ArrowFunctionExpression(arrow) => Some(arrow),
            // case: any = function() {return function() {return null;};}
            // case: { any: function() {return function() {return null;};} }
            Parent::ReturnStatement(statement) => {
                if is_first_letter_capitalized(id) {
                    return Some(node);
                }
                // `node.parent.parent.parent`, if the `return` is directly in a function's block.
                statement.parent().as_func()
            }
            _ => None,
        };
        if let Some(name) = enclosing_function.and_then(|it| Parent::of(Node::Func(it)).name())
            && self.is_returning_jsx_or_null(node, any)
        {
            return is_first_letter_capitalized(name).then_some(node);
        }

        if let Parent::Property(property) = parent {
            let key = key_of(property);
            // for case abc = { [someobject.somekey]: props => { ... return not-jsx } }
            if matches!(key.map(Key::kind), Some(KeyKind::Computed(key))
                if ast_utils::is_member_expression(key) && !key.is_chain_root())
                && !self.is_returning_jsx(node, any)
                && !self.is_returning_only_null(node)
            {
                return None;
            }
            // case: { f() { return ... } }
            // case: { f: () => ... }
            if id.is_none() && !key.is_some_and(Key::is_computed) {
                return (is_first_letter_capitalized(get_property_name(property))
                    && self.is_returning_jsx(node, any))
                .then_some(node);
            }
        }

        // Case like `React.memo(() => <></>)` or `React.forwardRef(...)`
        let pragma_component_wrapper = self.get_pragma_component_wrapper(node);
        if let Some(pragma_component_wrapper) = pragma_component_wrapper
            && self.is_returning_jsx_or_null(node, any)
        {
            return Some(Node::Expr(pragma_component_wrapper));
        }

        if !(Components::is_in_allowed_position_for_component(node)
            && self.is_returning_jsx_or_null(node, any))
        {
            return None;
        }

        if Components::is_parent_component_not_stateless_component(func, parent) {
            return None;
        }

        if id.is_some() {
            return is_first_letter_capitalized(id).then_some(node);
        }

        if let Some(left) = member_on_the_left
            && !is_module_exports_assignment
            && !is_first_letter_capitalized(get_property_name(Node::Expr(left)))
        {
            return None;
        }

        if matches!(parent, Parent::Property(_)) && self.is_returning_only_null(node) {
            return None;
        }

        Some(node)
    }

    /// True if `node` is passed to a call whose callee has a wrapper function's name. Only then
    /// does `get_stateless_component`'s result depend on how far the walk is, and only then does it
    /// call `list()`.
    fn is_passed_to_wrapper(&self, node: Node<'a>) -> bool {
        let Parent::CallExpression(call) = Parent::of(normalize(node)) else {
            return false;
        };
        let name = call.callee().and_then(Components::name_of_callee);
        self.wrapper_functions()
            .iter()
            .any(|it| it.property == name)
    }

    /// The closest scope at or above `scope` whose function is a stateless component or is passed
    /// to a wrapper. It's cached, so many nodes under many nested functions climb each scope only
    /// once. With `OF_THIS`, the climb ends at the scope that binds `this`.
    fn closest_candidate<const OF_THIS: bool>(&mut self, scope: Scope<'a>) -> Option<Scope<'a>> {
        let mut passed: SmallVec<[Scope<'a>; 8]> = SmallVec::new();
        let mut current = Some(scope);
        let found = loop {
            let Some(it) = current else {
                break None;
            };
            let known = if OF_THIS {
                self.candidates_of_this.as_deref()
            } else {
                Some(&self.candidates)
            };
            if let Some(&known) = known.and_then(|known| known.get(it)) {
                break known;
            }
            passed.push(it);
            let node = it.node();
            if self.is_passed_to_wrapper(node) || self.get_stateless_component(node).is_some() {
                break Some(it);
            }
            if OF_THIS && binds_this(it) {
                break None;
            }
            current = it.parent();
        };
        let known = if OF_THIS {
            &mut **self.candidates_of_this.get_or_insert_default()
        } else {
            &mut self.candidates
        };
        known.extend(passed.into_iter().map(|it| (it, found)));
        found
    }

    fn parent_stateless_component<const OF_THIS: bool>(
        &mut self,
        node: Node<'a>,
    ) -> Option<Node<'a>> {
        let mut scope = Some(node.scope());
        while let Some(candidate) = scope.and_then(|it| self.closest_candidate::<OF_THIS>(it)) {
            let found = self.get_stateless_component(candidate.node());
            if found.is_some() {
                let is_own = !OF_THIS
                    || binds_this(candidate)
                    || self.is_this_of_component(candidate.parent());
                return found.filter(|_| is_own);
            }
            if OF_THIS && binds_this(candidate) {
                return None;
            }
            scope = candidate.parent();
        }
        None
    }

    pub(crate) fn get_parent_stateless_component(&mut self, node: Node<'a>) -> Option<Node<'a>> {
        self.parent_stateless_component::<false>(node)
    }

    /// `getParentStatelessComponent`, for a node that is about its `this`: `this.a`, `this.setState()`. Upstream climbs
    /// every enclosing function, so it finds the component around a `function` or a method that has a `this` of its
    /// own. Without an ESLint or oxlint config the climb ends at the scope that binds the `this`, and an arrow function
    /// that is a component only counts if its `this` isn't the one of a method, a field or a constructor.
    pub(crate) fn get_parent_stateless_component_of_this(
        &mut self,
        node: Node<'a>,
    ) -> Option<Node<'a>> {
        match self.file.language().has_no_foreign_config() {
            true => self.parent_stateless_component::<true>(node),
            false => self.parent_stateless_component::<false>(node),
        }
    }

    /// `getRelatedComponent`, for a `MemberExpression`. Adds what it finds to the list.
    pub(crate) fn get_related_component(&mut self, member: Expr<'a>) -> Option<ComponentId> {
        let component_node = self.related.component_node(member)?;
        Some(self.add(component_node, Confidence::Maybe))
    }

    /// `isParentComponentNotStatelessComponent`. `parent` is `node`'s parent.
    fn is_parent_component_not_stateless_component(node: Func<'a>, parent: Parent<'a>) -> bool {
        let Parent::Property(property) = parent else {
            return false;
        };
        // custom component functions must start with a capital letter
        let starts_with_no_capital = get_property_name(property).is_some_and(|name| {
            let (first, size) = strings::wtf8_codepoint_at(name, 0);
            // For a character outside the BMP, `charAt(0)` is a lone surrogate, which has no case.
            first > 0xFFFF || name.get(..size).is_some_and(text::is_lower_case)
        });
        // react render function cannot have params
        starts_with_no_capital && node.params_with_this().next().is_some()
    }
}
