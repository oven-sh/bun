//! `reference-tracker.mjs`

use super::find_variable::find_variable_of;
use super::get_property_name::{get_property_name, property_name_of_key};
use super::get_string_if_constant::get_string_if_constant;
use crate::ast::{BinOp, Call, Expr, ExprKind, File, Name, Node, StmtKind, TypeKind};
use crate::semantic::{Reference, Symbol};
use crate::span::Span;
use crate::utils::estree_compat::{Target, TargetKind, is_sequence_root};
use smallvec::SmallVec;

/// The input of a [`ReferenceTracker`]: which uses of an object to report, and the same for its properties.
/// [`TraceMap`] implements it. So can a table that's too large to write as `TraceMap`s, or that contains itself among
/// its members.
pub trait Trace<'m> {
    /// The value at `[READ]`, `[CALL]` or `[CONSTRUCT]`. It's returned as [`TrackedReference::info`].
    fn info(&self, kind: ReferenceKind) -> Option<u16>;

    /// `[ESM]: true`: the module is an ES module, whose `default` export isn't the module itself.
    fn is_esm(&self) -> bool {
        false
    }

    /// The property at `index`: its name, and what to report for it.
    fn member(&self, index: usize) -> Option<(&'m str, &'m dyn Trace<'m>)>;

    /// The property `name`, with the name as spelled in the map.
    fn get(&self, name: &[u8]) -> Option<(&'m str, &'m dyn Trace<'m>)>;
}

impl<'m> dyn Trace<'m> + 'm {
    fn members(&self) -> impl Iterator<Item = (&'m str, &'m dyn Trace<'m>)> {
        (0..).map_while(move |index| self.member(index))
    }
}

/// eslint-utils' `TraceMap`. If upstream has `true` at `[READ]`, `[CALL]` and `[CONSTRUCT]`, `T` is `()`.
///
/// It can be a constant:
/// ```ignore
/// // { Object: { assign: { [CALL]: true } }, RegExp: { [CALL]: true, [CONSTRUCT]: true } }
/// const MAP: TraceMap<'static, ()> = TraceMap::new(&[
///     ("Object", TraceMap::new(&[("assign", TraceMap::EMPTY.call(()))])),
///     ("RegExp", TraceMap::EMPTY.call(()).construct(())),
/// ]);
/// ```
/// or be built from options:
/// ```ignore
/// let members: Vec<_> = names.iter().map(|name| (name.as_str(), TraceMap::EMPTY.call(()))).collect();
/// let map = TraceMap::new(&members);
/// ```
#[derive(Copy, Clone, Debug)]
pub struct TraceMap<'m, T> {
    /// `[READ]`
    pub read: Option<T>,
    /// `[CALL]`
    pub call: Option<T>,
    /// `[CONSTRUCT]`
    pub construct: Option<T>,
    /// `[ESM]: true`: the module is an ES module, whose `default` export isn't the module itself.
    pub esm: bool,
    /// The properties, by name.
    pub members: &'m [(&'m str, TraceMap<'m, T>)],
}

impl<'m, T: Copy> TraceMap<'m, T> {
    pub const EMPTY: Self = TraceMap::new(&[]);

    pub const fn new(members: &'m [(&'m str, TraceMap<'m, T>)]) -> Self {
        TraceMap {
            read: None,
            call: None,
            construct: None,
            esm: false,
            members,
        }
    }

    /// `[READ]: info`
    pub const fn read(self, info: T) -> Self {
        TraceMap {
            read: Some(info),
            ..self
        }
    }

    /// `[CALL]: info`
    pub const fn call(self, info: T) -> Self {
        TraceMap {
            call: Some(info),
            ..self
        }
    }

    /// `[CONSTRUCT]: info`
    pub const fn construct(self, info: T) -> Self {
        TraceMap {
            construct: Some(info),
            ..self
        }
    }
}

impl<'m> Trace<'m> for TraceMap<'m, ()> {
    fn info(&self, kind: ReferenceKind) -> Option<u16> {
        let info = match kind {
            ReferenceKind::Read => self.read,
            ReferenceKind::Call => self.call,
            ReferenceKind::Construct => self.construct,
        };
        info.map(|()| 0)
    }

    fn is_esm(&self) -> bool {
        self.esm
    }

    fn member(&self, index: usize) -> Option<(&'m str, &'m dyn Trace<'m>)> {
        let (name, map) = self.members.get(index)?;
        Some((*name, map))
    }

    fn get(&self, name: &[u8]) -> Option<(&'m str, &'m dyn Trace<'m>)> {
        let mut members = self.members.iter();
        let (name, map) = members.find(|member| member.0.as_bytes() == name)?;
        Some((*name, map))
    }
}

/// eslint-utils' `READ`, `CALL` and `CONSTRUCT`, as the `type` of a tracked reference.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum ReferenceKind {
    Read,
    Call,
    Construct,
}

/// eslint-utils' `TrackedReferences`: one use of something that a [`TraceMap`] lists.
#[derive(Clone, Debug)]
pub struct TrackedReference<'a, 'm> {
    /// - `Call`, `Construct`: the call or the `new` expression.
    /// - `Read`: the identifier or the member access. In a destructuring pattern, the `PatProp` or the `Prop`. For a
    ///   module, the `require()` call, the import's or export's `Stmt`, the `ImportSpec` or the `ExportSpec`.
    ///
    /// Where upstream has an identifier that isn't a node here, this is the node that contains the identifier, and
    /// `span` is the identifier's span: the import's `Stmt` for the `ImportDefaultSpecifier`, [`Reference::node`] for a
    /// name in a type.
    pub node: Node<'a>,
    /// The span of the node that upstream reports.
    pub span: Span,
    /// The names in the trace map that lead here: `["Object", "assign"]`.
    pub path: SmallVec<[&'m str; 4]>,
    pub kind: ReferenceKind,
    /// [`Trace::info`]
    pub info: u16,
}

impl<'a> TrackedReference<'a, '_> {
    /// `node`, if it's an expression.
    #[inline]
    pub fn expr(&self) -> Option<Expr<'a>> {
        self.node.as_expr()
    }

    /// The callee and the arguments, if `kind` is `Call` or `Construct`.
    pub fn call(&self) -> Option<Call<'a>> {
        self.expr()?.as_call_or_new()
    }
}

/// eslint-utils' `ReferenceTrackerOptions["mode"]`: how to interpret an `import` of a CommonJS module, which is one
/// whose trace map has no `[ESM]`.
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub enum Mode {
    /// The module is the `default` export.
    #[default]
    Strict,
    /// Its properties are also named exports.
    Legacy,
}

/// eslint-utils' `ReferenceTracker`: finds the uses of global variables and modules, through aliases, destructuring and
/// the global object.
///
/// `new ReferenceTracker(sourceCode.getScope(program))` is `ReferenceTracker::new(file)`.
#[derive(Copy, Clone)]
pub struct ReferenceTracker<'a> {
    file: &'a File<'a>,
    mode: Mode,
}

/// The default of the `globalObjectNames` option.
const GLOBAL_OBJECT_NAMES: [&str; 4] = ["global", "globalThis", "self", "window"];

/// A trace map, or the shape `import` gives a CommonJS module's trace map.
#[derive(Copy, Clone)]
enum View<'m> {
    Map(&'m dyn Trace<'m>),
    /// `{ default: map }`
    Default(&'m dyn Trace<'m>),
    /// `{ default: map, ...map }`
    DefaultAndMembers(&'m dyn Trace<'m>),
}

impl<'m> View<'m> {
    /// The value at `[READ]`, `[CALL]` or `[CONSTRUCT]`.
    fn info(self, kind: ReferenceKind) -> Option<u16> {
        match self {
            View::Map(map) | View::DefaultAndMembers(map) => map.info(kind),
            View::Default(_) => None,
        }
    }

    fn get(self, name: &[u8]) -> Option<(&'m str, View<'m>)> {
        let default = |map| (name == b"default").then_some(("default", View::Map(map)));
        let member =
            |map: &'m dyn Trace<'m>| map.get(name).map(|(name, map)| (name, View::Map(map)));
        match self {
            View::Map(map) => member(map),
            View::Default(map) => default(map),
            View::DefaultAndMembers(map) => member(map).or_else(|| default(map)),
        }
    }
}

/// ESLint's `Variable`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Variable<'a> {
    Symbol(Symbol<'a>),
    /// A variable that the file doesn't declare.
    Global(Name<'a>),
}

type Path<'m> = SmallVec<[&'m str; 4]>;

fn with<'m>(path: &Path<'m>, name: &'m str) -> Path<'m> {
    let mut path = path.clone();
    path.push(name);
    path
}

/// What a walk calls with each reference it finds, in upstream's generator order, with the stack as it is when that
/// generator yields it.
type OnFound<'a, 'm, 'w> = &'w mut dyn FnMut(TrackedReference<'a, 'm>, &mut SharedStack<'a>);

struct Walk<'a, 'm, 'w> {
    file: &'a File<'a>,
    /// The variables whose references are being followed.
    variables: SharedStack<'a>,
    found: Vec<TrackedReference<'a, 'm>>,
    /// Receives the findings instead of `found`.
    on_found: Option<OnFound<'a, 'm, 'w>>,
}

/// The `variableStack` of one of upstream's trackers, which all its generators share. Each one pushes the variable
/// whose references it follows and, when done, pops the last one, whatever that is by then. A generator only asked for
/// its first reference, as in `!tracker.iteratePropertyReferences(node, map).next().done`, never finishes: what it
/// pushed stays, and later generators skip those variables until one that started before it pops them.
#[derive(Clone, Default)]
pub struct SharedStack<'a>(SmallVec<[Variable<'a>; 4]>);

impl<'a> ReferenceTracker<'a> {
    pub fn new(file: &'a File<'a>) -> Self {
        ReferenceTracker {
            file,
            mode: Mode::Strict,
        }
    }

    /// The `mode` option.
    pub fn with_mode(self, mode: Mode) -> Self {
        ReferenceTracker { mode, ..self }
    }

    fn walk<'m, 'w>(&self) -> Walk<'a, 'm, 'w> {
        Walk {
            file: self.file,
            variables: SharedStack::default(),
            found: Vec::new(),
            on_found: None,
        }
    }

    /// eslint-utils' `iterateGlobalReferences`: the uses of the global variables listed as `map`'s members, directly or
    /// as properties of the global object. It skips a variable that the file declares or assigns to, and one that isn't
    /// configured to exist.
    pub fn iterate_global_references<'m>(
        &self,
        map: &'m dyn Trace<'m>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        self.global_references(map, self.walk())
    }

    /// [`iterate_global_references`](Self::iterate_global_references) the way an upstream `for .. of` loop iterates it:
    /// the body, `on_found`, runs where the generator yields, with the tracker's [`SharedStack`] as it is there.
    /// Whatever the body leaves on it, the generator skips, and pops in its place.
    pub fn for_each_global_reference<'m>(
        &self,
        map: &'m dyn Trace<'m>,
        on_found: &mut dyn FnMut(TrackedReference<'a, 'm>, &mut SharedStack<'a>),
    ) {
        let walk = Walk {
            on_found: Some(on_found),
            ..self.walk()
        };
        self.global_references(map, walk);
    }

    fn global_references<'m>(
        &self,
        map: &'m dyn Trace<'m>,
        mut walk: Walk<'a, 'm, '_>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        for (name, member) in map.members() {
            if let Some(variable) = walk.unmodified_global(name) {
                walk.variable_references(
                    variable,
                    &SmallVec::from_slice(&[name]),
                    View::Map(member),
                    true,
                );
            }
        }
        for name in GLOBAL_OBJECT_NAMES {
            if let Some(variable) = walk.unmodified_global(name) {
                walk.variable_references(variable, &SmallVec::new(), View::Map(map), false);
            }
        }
        walk.found
    }

    /// eslint-utils' `iterateCjsReferences`: the uses of the modules listed as `map`'s members, where they're loaded
    /// with `require()`.
    pub fn iterate_cjs_references<'m>(
        &self,
        map: &'m dyn Trace<'m>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        const REQUIRE: TraceMap<'static, ()> =
            TraceMap::new(&[("require", TraceMap::EMPTY.call(()))]);
        let mut walk = self.walk();
        for required in self.iterate_global_references(&REQUIRE) {
            let (Some(node), Some(call)) = (required.expr(), required.call()) else {
                continue;
            };
            let Some(key) = call
                .args()
                .first()
                .and_then(|specifier| get_string_if_constant(specifier, None))
            else {
                continue;
            };
            let Some((key, module)) = map.get(&key) else {
                continue;
            };
            let path: Path<'m> = SmallVec::from_slice(&[key]);
            walk.report(node.into(), &path, ReferenceKind::Read, View::Map(module));
            walk.property_references(node, &path, View::Map(module));
        }
        walk.found
    }

    /// eslint-utils' `iterateEsmReferences`: the uses of the modules listed as `map`'s members, where they're loaded
    /// with `import` or `export .. from`.
    pub fn iterate_esm_references<'m>(
        &self,
        map: &'m dyn Trace<'m>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        let mut walk = self.walk();
        for statement in self.file.body() {
            let specifier = match statement.kind() {
                StmtKind::Import(import) => Some(import.spec()),
                StmtKind::ExportNamed(export) => export.spec(),
                StmtKind::ExportStar { spec, .. } => spec,
                _ => None,
            };
            let Some((key, module)) = specifier.and_then(|specifier| map.get(specifier.bytes()))
            else {
                continue;
            };
            let path: Path<'m> = SmallVec::from_slice(&[key]);
            walk.report(
                statement.into(),
                &path,
                ReferenceKind::Read,
                View::Map(module),
            );

            let view = match (module.is_esm(), self.mode) {
                (true, _) => View::Map(module),
                (false, Mode::Legacy) => View::DefaultAndMembers(module),
                (false, Mode::Strict) => View::Default(module),
            };
            let first = walk.found.len();
            match statement.kind() {
                StmtKind::ExportStar { .. } => {
                    for (name, member) in module.members() {
                        walk.report(
                            statement.into(),
                            &with(&path, name),
                            ReferenceKind::Read,
                            View::Map(member),
                        );
                    }
                    continue;
                }
                StmtKind::Import(import) => {
                    let scope = self.file.top_level_scope();
                    let variable = |name: Name<'a>| scope.get_name(name).map(Variable::Symbol);
                    if let Some(local) = import.default()
                        && let Some((name, next)) = view.get(b"default")
                    {
                        let path = with(&path, name);
                        walk.report_at(statement.into(), local.span(), &path, next);
                        if let Some(variable) = variable(local.name()) {
                            walk.variable_references(variable, &path, next, false);
                        }
                    }
                    if let Some(local) = import.namespace()
                        && let Some(variable) = variable(local.name())
                    {
                        walk.variable_references(variable, &path, view, false);
                    }
                    for named in import.named() {
                        let Some((name, next)) = view.get(named.imported().bytes()) else {
                            continue;
                        };
                        let path = with(&path, name);
                        walk.report(named.into(), &path, ReferenceKind::Read, next);
                        if let Some(variable) = variable(named.local().name()) {
                            walk.variable_references(variable, &path, next, false);
                        }
                    }
                }
                StmtKind::ExportNamed(export) => {
                    for item in export.items() {
                        if let Some((name, next)) = view.get(item.local().bytes()) {
                            walk.report(item.into(), &with(&path, name), ReferenceKind::Read, next);
                        }
                    }
                }
                _ => {}
            }
            if !module.is_esm() {
                // The `default` that represents the module itself isn't part of the path.
                let mut at = 0;
                walk.found.retain_mut(|found| {
                    at += 1;
                    if at <= first {
                        return true;
                    }
                    if found.path.get(1) == Some(&"default") {
                        found.path.remove(1);
                    }
                    found.path.len() >= 2 || found.kind != ReferenceKind::Read
                });
            }
        }
        walk.found
    }

    /// eslint-utils' `iteratePropertyReferences`: the uses of `expr`'s value that `map` lists.
    pub fn iterate_property_references<'m>(
        &self,
        expr: Expr<'a>,
        map: &'m dyn Trace<'m>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        let mut walk = self.walk();
        walk.property_references(expr, &SmallVec::new(), View::Map(map));
        walk.found
    }

    /// [`iterate_property_references`](Self::iterate_property_references) for the tracker whose generators left
    /// `stack`. Iterated to the end, or exited with `return`, it pops everything it pushes.
    pub fn iterate_property_references_on<'m>(
        &self,
        expr: Expr<'a>,
        map: &'m dyn Trace<'m>,
        stack: &SharedStack<'a>,
    ) -> Vec<TrackedReference<'a, 'm>> {
        let mut walk = self.walk();
        walk.variables.clone_from(stack);
        walk.property_references(expr, &SmallVec::new(), View::Map(map));
        walk.found
    }

    /// `tracker.iteratePropertyReferences(expr, map).next().value` for the tracker whose generators left `stack`. A
    /// generator that finds one is abandoned there, with what it pushed.
    pub fn first_property_reference<'m>(
        &self,
        expr: Expr<'a>,
        map: &'m dyn Trace<'m>,
        stack: &mut SharedStack<'a>,
    ) -> Option<TrackedReference<'a, 'm>> {
        let mut first = None;
        let mut keep_first = |found: TrackedReference<'a, 'm>, followed: &mut SharedStack<'a>| {
            first.get_or_insert_with(|| (found, followed.clone()));
        };
        let mut walk = Walk {
            variables: stack.clone(),
            on_found: Some(&mut keep_first),
            ..self.walk()
        };
        walk.property_references(expr, &SmallVec::new(), View::Map(map));
        let (found, followed) = first?;
        *stack = followed;
        Some(found)
    }
}

/// Upstream's `isPassThrough`: returns the parent if it evaluates to `e`'s value, like `a || e` and `c ? a : e`.
fn pass_through_parent(e: Expr<'_>) -> Option<Expr<'_>> {
    let parent = e.parent().as_expr()?;
    let passes = match parent.kind() {
        ExprKind::Cond { yes, no, .. } => yes == e || no == e,
        ExprKind::Binary {
            op: BinOp::And | BinOp::Or | BinOp::Nullish,
            ..
        } => true,
        ExprKind::Binary {
            op: BinOp::Comma,
            right,
            ..
        } => right == e && is_sequence_root(parent),
        ExprKind::As { .. }
        | ExprKind::AsConst(_)
        | ExprKind::Satisfies { .. }
        | ExprKind::NonNull(_)
        | ExprKind::Instantiation { .. } => true,
        _ => false,
    };
    passes.then_some(parent)
}

/// True if `member`, a `Dot` or an `Index`, is an ESTree `MemberExpression`, not the `JSXMemberExpression` in `<a.b />`
/// or the `TSQualifiedName` in the type `typeof a.b`.
fn is_member_expression(member: Expr<'_>) -> bool {
    let mut whole = member;
    loop {
        match whole.parent() {
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Dot { .. } => whole = parent,
                ExprKind::Jsx(jsx) => {
                    return jsx.tag() != Some(whole) && jsx.close_tag() != Some(whole);
                }
                _ => return true,
            },
            Node::Type(ty) => return !matches!(ty.kind(), TypeKind::Typeof { .. }),
            _ => return true,
        }
    }
}

impl<'a, 'm> Walk<'a, 'm, '_> {
    fn push(&mut self, found: TrackedReference<'a, 'm>) {
        if let Some(on_found) = self.on_found.as_mut() {
            on_found(found, &mut self.variables);
            return;
        }
        self.found.push(found);
    }

    /// Reports at `span` that `node` reads the value `map` describes, if `map` has a `[READ]`.
    fn report_at(&mut self, node: Node<'a>, span: Span, path: &Path<'m>, map: View<'m>) {
        if let Some(info) = map.info(ReferenceKind::Read) {
            self.push(TrackedReference {
                node,
                span,
                path: path.clone(),
                kind: ReferenceKind::Read,
                info,
            });
        }
    }

    /// Reports `node`, if `map` lists this kind of use.
    fn report(&mut self, node: Node<'a>, path: &Path<'m>, kind: ReferenceKind, map: View<'m>) {
        if let Some(info) = map.info(kind) {
            self.push(TrackedReference {
                node,
                span: node.span(),
                path: path.clone(),
                kind,
                info,
            });
        }
    }

    /// The global variable `name`, unless upstream's `isModifiedGlobal` is true for it. Also `None` if nothing refers
    /// to it.
    fn unmodified_global(&self, name: &str) -> Option<Variable<'a>> {
        self.file.find_name(name)?;
        let name = name.as_bytes();
        let mut references = self.file.unresolved_references_to(name);
        let first = references.next()?;
        let is_modified = first.is_write() || references.any(Reference::is_write);
        (!is_modified && self.file.global(name).is_some()).then(|| Variable::Global(first.name()))
    }

    /// Upstream's `_iterateVariableReferences`.
    fn variable_references(
        &mut self,
        variable: Variable<'a>,
        path: &Path<'m>,
        map: View<'m>,
        should_report: bool,
    ) {
        if self.variables.0.contains(&variable) {
            return;
        }
        self.variables.0.push(variable);
        let references: Vec<Reference<'a>> = match variable {
            Variable::Symbol(symbol) => symbol.references().collect(),
            Variable::Global(name) => self.file.unresolved_references_to(name.bytes()).collect(),
        };
        for reference in references
            .into_iter()
            .filter(|reference| reference.is_read())
        {
            if should_report {
                self.report_at(reference.node(), reference.span(), path, map);
            }
            if let Some(identifier) = reference.expr() {
                self.property_references(identifier, path, map);
            }
        }
        // The last one, which is this variable unless a body abandoned a generator.
        self.variables.0.pop();
    }

    /// Upstream's `_iteratePropertyReferences`.
    fn property_references(&mut self, root: Expr<'a>, path: &Path<'m>, map: View<'m>) {
        let mut node = root;
        while let Some(parent) = pass_through_parent(node) {
            node = parent;
        }
        match node.parent() {
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                    if obj == node && is_member_expression(parent) =>
                {
                    let Some((name, next)) =
                        get_property_name(parent, None).and_then(|key| map.get(&key))
                    else {
                        return;
                    };
                    let path = with(path, name);
                    self.report(parent.into(), &path, ReferenceKind::Read, next);
                    self.property_references(parent, &path, next);
                }
                ExprKind::Call(call) if call.callee() == node => {
                    self.report(parent.into(), path, ReferenceKind::Call, map);
                }
                ExprKind::New(call) if call.callee() == node => {
                    self.report(parent.into(), path, ReferenceKind::Construct, map);
                }
                // Also the default value in a destructuring assignment, which isn't followed any further.
                ExprKind::Assign { target, value, .. } if value == node => {
                    self.lhs_references(Target::Expr(target), path, map);
                    self.property_references(parent, path, map);
                }
                _ => {}
            },
            Node::VarDecl(declaration) => {
                self.lhs_references(Target::Pat(declaration.pat()), path, map)
            }
            Node::Param(param) if param.default() == Some(node) => {
                self.lhs_references(Target::Pat(param.pat()), path, map)
            }
            Node::PatProp(prop) if prop.default() == Some(node) => {
                self.lhs_references(Target::Pat(prop.value()), path, map)
            }
            Node::PatElem(element) => {
                if let Some(pat) = element.pat() {
                    self.lhs_references(Target::Pat(pat), path, map);
                }
            }
            _ => {}
        }
    }

    /// Upstream's `_iterateLhsReferences`.
    fn lhs_references(&mut self, pattern: Target<'a>, path: &Path<'m>, map: View<'m>) {
        match pattern.kind() {
            TargetKind::Ident(name) => {
                let symbol = match pattern {
                    Target::Pat(pat) => pat.symbol(),
                    Target::Expr(e) => find_variable_of(e),
                };
                // In a component, what only the lowering declares isn't a variable: a store's `$x`.
                let symbol = symbol.filter(|&it| {
                    self.file.view().is_none() || self.file.svelte_variable_of(it).is_some()
                });
                let variable = match symbol {
                    Some(symbol) => Variable::Symbol(symbol),
                    None if self.file.global(name.bytes()).is_some() => Variable::Global(name),
                    None => return,
                };
                self.variable_references(variable, path, map, false);
            }
            TargetKind::Object => {
                for property in pattern.elements() {
                    let Some((name, next)) = (property.key)
                        .and_then(|key| property_name_of_key(key, None))
                        .and_then(|key| map.get(&key))
                    else {
                        continue;
                    };
                    let path = with(path, name);
                    self.report(property.node, &path, ReferenceKind::Read, next);
                    if let Some(target) = property.target {
                        self.lhs_references(target, &path, next);
                    }
                }
            }
            TargetKind::Array | TargetKind::Other(_) => {}
        }
    }
}
