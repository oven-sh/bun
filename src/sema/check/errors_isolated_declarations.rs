//! `isolatedDeclarations`: 9007 to 9039, for declarations whose declaration file output can't be derived from the
//! file's syntax alone.
//!
//! These are declaration diagnostics. tsgo finds them by emitting the declaration file: `DeclarationTransformer`
//! (`transformers/declarations/transform.go`) visits the file's externally visible declarations and requests the
//! unannotated types from the node builder. The node builder derives a type from the syntax (`pseudochecker`), compares
//! it with the checker's type (`pseudoTypeEquivalentToType`) and serializes it (`pseudoTypeToNode`), or else serializes
//! the checker's type (`typeToTypeNode`). It reports whatever needs the checker (`ReportInferenceFallback`), and
//! `createGetIsolatedDeclarationErrors` (`diagnostics.go`) creates the error. The node builder is the printer
//! (print.rs), whose reports this file receives.

use super::decl::Predicate;
use super::enclosing_declaration::Enclosing;
use super::sink::held;
use super::*;
use crate::bind::{Decl, MemberOwner, Parent, PatParent};
use crate::util::SharedSort;
use bun_core::strings;
use smallvec::SmallVec;
use std::ops::ControlFlow;

/// `PseudoType`
pub(super) enum Pseudo {
    Direct(TypeNodeId),
    Inferred {
        of: Node,
        errors: Vec<Node>,
        is_signature_return: bool,
    },
    NoResult(Node),
    MaybeConst {
        at: ExprId,
        constant: Box<Pseudo>,
        regular: Box<Pseudo>,
    },
    Union(Vec<Pseudo>),
    Undefined,
    Null,
    String,
    Number,
    BigInt,
    Boolean,
    False,
    True,
    Signature {
        func: FnId,
        params: Vec<PseudoParam>,
        returns: Box<Pseudo>,
    },
    Tuple(Vec<Pseudo>),
    Object(Vec<PseudoElement>),
    Literal(ExprId),
}

/// `PseudoParameter`
pub(super) struct PseudoParam {
    pub(super) param: ParamId,
    pub(super) is_optional: bool,
    pub(super) ty: Pseudo,
}

/// `PseudoObjectElement`
pub(super) struct PseudoElement {
    pub(super) prop: PropId,
    pub(super) kind: PseudoElementKind,
}

pub(super) enum PseudoElementKind {
    Method {
        func: FnId,
        params: Vec<PseudoParam>,
        returns: Pseudo,
    },
    Property(Pseudo),
    Setter {
        param: PseudoParam,
    },
    Getter {
        ty: Pseudo,
    },
}

/// An error with its related information.
struct IsoDiagnostic {
    start: u32,
    end: u32,
    code: u32,
    args: Vec<Vec<u8>>,
    related: Vec<Reported>,
    /// True if it was reported more than once.
    is_merged: bool,
}

/// The inputs and the results of the pseudochecker and `createGetIsolatedDeclarationErrors`, for one file.
pub(super) struct Emit {
    file: FileId,
    reported: Vec<IsoDiagnostic>,
    /// The nodes `pseudoTypeEquivalentToType` collects for `ReportInferenceFallback`, in order. Its caller forwards
    /// them.
    pub(super) inference_fallbacks: Vec<Node>,
}

impl Emit {
    pub(super) fn new(file: FileId) -> Emit {
        Emit {
            file,
            reported: Vec::new(),
            inference_fallbacks: Vec::new(),
        }
    }

    pub(super) fn has_diagnostics(&self) -> bool {
        !self.reported.is_empty()
    }
}

/// `AllAccessorDeclarations`
struct Accessors {
    getter: Option<FnId>,
    setter: Option<FnId>,
}

/// `node.Parameters()[0]`: the `this` parameter, if there is one. `NONE` if there are no parameters.
fn first_parameter(func: &Func) -> ParamId {
    if func.this_param.is_some() {
        func.this_param
    } else {
        func.params.iter().next().unwrap_or(ParamId::NONE)
    }
}

/// `isOptionalAnnotated` and `reportErrors` of `pseudoTypeEquivalentToType`
#[derive(Copy, Clone)]
pub(super) struct EquivalenceOptions {
    pub(super) is_optional_annotated: bool,
    pub(super) reports: bool,
}

impl<'p, 's> Checker<'p, 's> {
    /// `state.isolatedDeclarations`, for the transformer of `file`.
    pub(super) fn new_isolated_declarations(&self, file: FileId) -> Option<Emit> {
        let is_on = self.files().options.isolated_declarations && !self.hir(file).has_errors;
        is_on.then(|| Emit::new(file))
    }

    /// Reports the diagnostics the transformer collected. `SortAndDeduplicateDiagnostics`,
    /// `compactAndMergeRelatedInfos`: a diagnostic reported twice becomes one error, with the related information of
    /// both in file order.
    pub(super) fn finish_isolated_declarations(&mut self, tx: Emit) {
        let (file, mut reported) = (tx.file, tx.reported);
        reported.shared_sort_by_as_go(|a, b| {
            (a.start, a.end, a.code)
                .cmp(&(b.start, b.end, b.code))
                .then_with(|| a.args.cmp(&b.args))
        });
        let mut all: Vec<IsoDiagnostic> = Vec::new();
        for next in reported {
            match all.last_mut() {
                Some(last)
                    if (last.start, last.end, last.code) == (next.start, next.end, next.code)
                        && last.args == next.args =>
                {
                    last.related.extend(next.related);
                    last.is_merged = true;
                }
                _ => all.push(next),
            }
        }
        for mut one in all {
            if one.is_merged {
                one.related.shared_sort_by_as_go(|a, b| {
                    (a.file, a.start, a.end)
                        .cmp(&(b.file, b.start, b.end))
                        .then(a.code.cmp(&b.code))
                        .then_with(|| a.args.cmp(&b.args))
                });
                one.related.dedup();
            }
            let at = (file, one.start, one.end);
            self.add_diagnostic(Reported::new(at, one.code, held(one.args)))
                .related_information = one.related;
        }
    }

    // ───────────────────────────── the tree ─────────────────────────────

    /// `IsPrimitiveLiteralValue` for `e` itself, ignoring enclosing parentheses.
    pub(super) fn iso_is_primitive_literal(
        &self,
        file: FileId,
        e: ExprId,
        with_bigint: bool,
    ) -> bool {
        let hir = self.hir(file);
        match hir[e].kind {
            ExprKind::True | ExprKind::False | ExprKind::Number(_) | ExprKind::String(_) => true,
            ExprKind::Template { exprs, .. } => exprs.is_empty(),
            ExprKind::BigInt(_) => with_bigint,
            ExprKind::Unary {
                op: op @ (UnOp::Minus | UnOp::Plus),
                operand,
            } => {
                !is_parenthesized(self.hir(file), operand)
                    && match hir[operand].kind {
                        ExprKind::Number(_) => true,
                        ExprKind::BigInt(_) => with_bigint && op == UnOp::Minus,
                        _ => false,
                    }
            }
            _ => false,
        }
    }

    /// `HasDynamicName`: the expression in the `[..]` of a name that the binder can't bind.
    fn iso_dynamic_name(&self, file: FileId, key: PropKey) -> Option<ExprId> {
        match key {
            PropKey::Computed(e) if is_dynamic_name(self.hir(file), e) => Some(e),
            _ => None,
        }
    }

    /// `IsDefinitelyReferenceToGlobalSymbolObject`
    fn iso_is_global_symbol_reference(&mut self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        if !is_entity_name_expression(self.hir(file), e) {
            return false;
        }
        let ExprKind::Dot { obj, .. } = hir.checked_kind(e) else {
            return false;
        };
        match hir.checked_kind(obj) {
            ExprKind::Ident(known::Symbol) => {
                let global = self.files().global(known::Symbol, SymFlags::VALUE);
                global.is_some() && self.symbol_of_identifier(file, obj, known::Symbol) == global
            }
            ExprKind::Dot {
                obj: root,
                name: known::Symbol,
                ..
            } => {
                matches!(hir[root].kind, ExprKind::Ident(known::globalThis))
                    && self.symbol_of_identifier(file, root, known::globalThis)
                        == Some(self.files().global_this_symbol)
            }
            _ => false,
        }
    }

    /// `IsDeclaration` for the node kinds that can be the direct parent of an expression.
    pub(super) fn iso_is_declaration(hir: &hir::File, node: Node) -> bool {
        match hir.data(node) {
            NodeData::VarDecl(_)
            | NodeData::Param(_)
            | NodeData::Member(_)
            | NodeData::Prop(_)
            | NodeData::PatProp(_)
            | NodeData::PatElem(_) => true,
            NodeData::Stmt(s) => matches!(
                hir[s].kind,
                StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_)
            ),
            NodeData::Expr(e) => matches!(
                hir[e].kind,
                ExprKind::Fn(_)
                    | ExprKind::Class(_)
                    | ExprKind::Binary { .. }
                    | ExprKind::Assign { .. }
                    | ExprKind::Call(_)
            ),
            _ => false,
        }
    }

    // ───────────────────────────── the errors ─────────────────────────────

    fn iso_diagnostic(&self, file: FileId, node: Node, code: u32) -> IsoDiagnostic {
        let (start, end) = self.get_error_range_for_node(file, node);
        IsoDiagnostic {
            start,
            end,
            code,
            args: Vec::new(),
            related: Vec::new(),
            is_merged: false,
        }
    }

    fn iso_related(&self, file: FileId, node: Node, code: u32, args: Vec<Vec<u8>>) -> Reported {
        let (start, end) = self.get_error_range_for_node(file, node);
        Reported::new((file, start, end), code, held(args))
    }

    /// `GetTextOfNode(node.Name())`
    fn iso_name_text(&self, file: FileId, node: Node) -> Vec<u8> {
        let hir = self.hir(file);
        let name = hir.name(node);
        self.source_text(file, hir.start(name), self.end_of_node(file, name))
    }

    /// `getErrorByDeclarationKind`, `getRelatedSuggestionByDeclarationKind`. 0 if there's none.
    fn iso_codes_of_declaration(kind: Kind) -> (u32, u32) {
        match kind {
            Kind::FunctionExpression | Kind::ArrowFunction => (9007, 9030),
            Kind::FunctionDeclaration => (9007, 9031),
            Kind::MethodDeclaration => (9008, 9034),
            Kind::ConstructSignature => (9008, 9031),
            Kind::GetAccessor => (9009, 9032),
            Kind::SetAccessor => (9009, 9033),
            Kind::VariableDeclaration => (9010, 9027),
            Kind::Parameter => (9011, 9028),
            Kind::PropertyDeclaration | Kind::PropertySignature => (9012, 9029),
            Kind::SpreadAssignment => (9015, 0),
            Kind::ShorthandPropertyAssignment => (9016, 0),
            Kind::ArrayLiteralExpression => (9017, 0),
            Kind::SpreadElement => (9018, 0),
            Kind::ExportAssignment => (9037, 9036),
            Kind::ComputedPropertyName => (9038, 0),
            _ => (0, 0),
        }
    }

    /// The suggestion at `declaration`: `Add a type annotation to the variable {0}.` and the like.
    fn iso_suggestion(&self, file: FileId, declaration: Node) -> Option<Reported> {
        let code = Self::iso_codes_of_declaration(self.hir(file).kind(declaration)).1;
        let args = match code {
            0 => return None,
            9027..=9029 => vec![self.iso_name_text(file, declaration)],
            _ => Vec::new(),
        };
        Some(self.iso_related(file, declaration, code, args))
    }

    /// `findNearestDeclaration`
    fn iso_nearest_declaration(&self, file: FileId, node: Node) -> Node {
        let hir = self.hir(file);
        // `isDeclarationEnoughForErrors`
        let result = hir.find_ancestor(node, |n| {
            let kind = hir.kind(n);
            is_statement(hir, n)
                || matches!(
                    kind,
                    Kind::VariableDeclaration | Kind::PropertyDeclaration | Kind::Parameter
                )
        });
        match hir.kind(result) {
            Kind::ExportAssignment => result,
            // `isFunctionLikeAndNotConstructor`
            Kind::ReturnStatement => hir.find_ancestor(result, |n| {
                let kind = hir.kind(n);
                kind.is_function_like_declaration() && kind != Kind::Constructor
            }),
            _ if is_statement(hir, result) => Node::NONE,
            _ => result,
        }
    }

    /// `addParentDeclarationRelatedInfo`
    fn iso_add_parent_declaration(&self, file: FileId, node: Node, reported: &mut IsoDiagnostic) {
        let declaration = self.iso_nearest_declaration(file, node);
        reported
            .related
            .extend(self.iso_suggestion(file, declaration));
    }

    /// `createExpressionErrorEx`. `message` overrides TS9013.
    fn iso_expression_error(
        &self,
        file: FileId,
        node: Node,
        message: Option<u32>,
    ) -> IsoDiagnostic {
        let hir = self.hir(file);
        let declaration = self.iso_nearest_declaration(file, node);
        if declaration.is_none() {
            return self.iso_diagnostic(file, node, message.unwrap_or(9013));
        }
        // `isParentForIDDIagnostic`
        let parent = hir.find_ancestor_or_quit(hir.parent(node), |n| match hir.kind(n) {
            Kind::ExportAssignment => ControlFlow::Break(true),
            _ if is_statement(hir, n) => ControlFlow::Break(false),
            Kind::ParenthesizedExpression | Kind::AsExpression | Kind::TypeAssertionExpression => {
                ControlFlow::Continue(())
            }
            _ => ControlFlow::Break(true),
        });
        let is_direct = parent == declaration;
        let code = match is_direct {
            true => Self::iso_codes_of_declaration(hir.kind(declaration)).0,
            false => 9013,
        };
        let mut reported = self.iso_diagnostic(file, node, message.unwrap_or(code));
        reported
            .related
            .extend(self.iso_suggestion(file, declaration));
        if !is_direct {
            reported
                .related
                .push(self.iso_related(file, node, 9035, Vec::new()));
        }
        reported
    }

    /// `createAccessorTypeError`
    fn iso_accessor_error(&mut self, file: FileId, node: Node) -> IsoDiagnostic {
        let hir = self.hir(file);
        let func = hir.function_of(node);
        let Accessors { getter, setter } = self.iso_accessors(file, func);
        let target = match first_parameter(&hir[func]) {
            param if param.is_some() && hir[func].kind == FnKind::Setter => hir.node(param),
            _ => node,
        };
        let mut reported = self.iso_diagnostic(file, target, 9009);
        for (accessor, code) in [(setter, 9033), (getter, 9032)] {
            let related = accessor.map(|f| self.iso_related(file, hir.node(f), code, Vec::new()));
            reported.related.extend(related);
        }
        reported
    }

    /// `createReturnTypeError`
    fn iso_return_type_error(&self, file: FileId, node: Node) -> IsoDiagnostic {
        let (code, suggestion) = Self::iso_codes_of_declaration(self.hir(file).kind(node));
        let mut reported = self.iso_diagnostic(file, node, code);
        self.iso_add_parent_declaration(file, node, &mut reported);
        reported
            .related
            .push(self.iso_related(file, node, suggestion, Vec::new()));
        reported
    }

    /// `createObjectLiteralError`, `createArrayLiteralError`
    fn iso_literal_error(&self, file: FileId, node: Node) -> IsoDiagnostic {
        let code = Self::iso_codes_of_declaration(self.hir(file).kind(node)).0;
        let mut reported = self.iso_diagnostic(file, node, code);
        self.iso_add_parent_declaration(file, node, &mut reported);
        reported
    }

    /// `createVariableOrPropertyError`
    fn iso_variable_or_property_error(&self, file: FileId, node: Node) -> IsoDiagnostic {
        let code = Self::iso_codes_of_declaration(self.hir(file).kind(node)).0;
        let mut reported = self.iso_diagnostic(file, node, code);
        reported.related.extend(self.iso_suggestion(file, node));
        reported
    }

    /// `createParameterError`
    fn iso_parameter_error(&mut self, file: FileId, node: Node, p: ParamId) -> IsoDiagnostic {
        let hir = self.hir(file);
        if hir.kind(hir.parent(node)) == Kind::SetAccessor {
            return self.iso_accessor_error(file, hir.parent(node));
        }
        let adds_undefined = self.requires_adding_implicit_undefined(file, p, None);
        if !adds_undefined && hir.initializer(node).is_some() {
            return self.iso_expression_error(file, hir.initializer(node), None);
        }
        let mut reported =
            self.iso_diagnostic(file, node, if adds_undefined { 9025 } else { 9011 });
        reported.related.extend(self.iso_suggestion(file, node));
        reported
    }

    /// `createGetIsolatedDeclarationErrors`
    fn iso_error_for(&mut self, file: FileId, node: Node) -> IsoDiagnostic {
        let hir = self.hir(file);
        if hir.find_ancestor_kind(node, Kind::HeritageClause).is_some() {
            return self.iso_diagnostic(file, node, 9021);
        }
        let (kind, data) = (hir.kind(node), hir.data(node));
        // `IsPartOfTypeNode`, `IsTypeQueryNode`, `IsEntityName`, `IsEntityNameExpression`:
        // `createEntityInTypeNodeError`
        if matches!(kind, Kind::Identifier | Kind::QualifiedName)
            || matches!(data, NodeData::Type(_))
            || matches!(data, NodeData::Expr(e) if is_property_access_entity_name_expression(hir, e))
        {
            let mut reported = self.iso_diagnostic(file, node, 9039);
            reported.args = vec![self.source_text(file, reported.start, reported.end)];
            self.iso_add_parent_declaration(file, node, &mut reported);
            return reported;
        }
        match (kind, data) {
            (Kind::GetAccessor | Kind::SetAccessor, _) => self.iso_accessor_error(file, node),
            (
                Kind::ComputedPropertyName
                | Kind::ShorthandPropertyAssignment
                | Kind::SpreadAssignment
                | Kind::ArrayLiteralExpression
                | Kind::SpreadElement,
                _,
            ) => self.iso_literal_error(file, node),
            (
                Kind::MethodDeclaration
                | Kind::ConstructSignature
                | Kind::FunctionExpression
                | Kind::ArrowFunction
                | Kind::FunctionDeclaration,
                _,
            ) => self.iso_return_type_error(file, node),
            (Kind::BindingElement, _) => self.iso_diagnostic(file, node, 9019),
            (Kind::PropertyDeclaration | Kind::VariableDeclaration, _) => {
                self.iso_variable_or_property_error(file, node)
            }
            (_, NodeData::Param(p)) => self.iso_parameter_error(file, node, p),
            (Kind::PropertyAssignment, _) if hir.initializer(node).is_some() => {
                self.iso_expression_error(file, hir.initializer(node), None)
            }
            (Kind::ClassExpression, _) => self.iso_expression_error(file, node, Some(9022)),
            _ => self.iso_expression_error(file, node, None),
        }
    }

    /// `getTypeOfSymbol(getSymbolOfDeclaration(node))`, or `None` if `node` doesn't declare anything.
    pub(super) fn iso_type_of_declared(&mut self, file: FileId, node: Node) -> Option<TypeId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let identifier_pattern =
            |pat: PatId| matches!(hir[pat].kind, PatKind::Ident(_)).then_some(pat);
        let pat = match hir.data(node) {
            NodeData::Expr(e) => {
                return match hir[e].kind {
                    ExprKind::Fn(_) | ExprKind::Class(_) => Some(self.type_of_expr(file, e)),
                    ExprKind::Assign { value, .. } if bound.is_expando_declaration(e) => {
                        let ty = self.type_of_expr(file, value);
                        let ty = self.widen_literal(ty);
                        Some(self.get_widened_type(ty))
                    }
                    _ => None,
                };
            }
            NodeData::Prop(p) => {
                return (hir[p].kind != PropKind::Spread)
                    .then(|| self.type_of_literal_prop(file, p));
            }
            NodeData::Member(m) => return Some(self.iso_type_of_member(file, m)),
            NodeData::Stmt(s) => {
                let symbol = match hir[s].kind {
                    StmtKind::Fn(f) => bound.fn_symbol[f.idx()],
                    StmtKind::Class(c) => bound.class_symbol[c.idx()],
                    StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                        let ty = self.type_of_expr(file, e);
                        return Some(self.get_widened_type(ty));
                    }
                    _ => return None,
                };
                if symbol.is_none() {
                    return None;
                }
                return Some(self.type_of_symbol(self.files().sym(file, symbol)));
            }
            NodeData::VarDecl(d) => identifier_pattern(hir[d].pat)?,
            NodeData::Param(p) if self.is_this_parameter(file, p) => {
                return Some(self.type_of_this_parameter(file, bound.param_fn[p.idx()]));
            }
            NodeData::Param(p) => return Some(self.type_of_param(file, p)),
            NodeData::PatProp(p) => identifier_pattern(hir[p].value)?,
            NodeData::PatElem(p) => identifier_pattern(hir[p].pat)?,
            _ => return None,
        };
        // Every declaration of a `var` has the type of `symbol.ValueDeclaration`.
        let symbol = bound.pat_symbol[pat.idx()];
        if symbol.is_some() {
            let symbol = self.files().sym(file, symbol);
            if self.files().flags(symbol).intersects(SymFlags::VARIABLE) {
                return Some(self.type_of_symbol(symbol));
            }
        }
        Some(self.type_of_pat(file, pat))
    }

    /// `getTypeOfSymbol` for the symbol that the member `m` of a class, an interface or a type literal declares: the
    /// symbol itself, uninstantiated. An instantiated generic signature has its own type parameters.
    pub(super) fn iso_type_of_member(&mut self, file: FileId, m: MemberId) -> TypeId {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let holder = match bound.member_owner[m.idx()] {
            MemberOwner::Class(c) => {
                let class = self.class_sym(file, c);
                if hir[m].flags.contains(Flags::STATIC) {
                    self.type_of_symbol(class)
                } else {
                    self.declared_type(class)
                }
            }
            MemberOwner::Interface(i) => {
                let interface = self.files().sym(file, bound.interface_symbol[i.idx()]);
                self.declared_type(interface)
            }
            MemberOwner::TypeLiteral(t) => self.type_from_node(file, t),
            MemberOwner::None => return TypeId::UNRESOLVED,
        };
        if let Some(members) = self.members(holder) {
            let source = PropSource::Symbol(self.symbol_of_member(file, m));
            let name = match hir[m].key {
                PropKey::Computed(_) => None,
                key => self.declared_member_name(file, key),
            };
            let prop = name
                .and_then(|name| members.resolved.prop(name))
                .filter(|it| it.source == source)
                .or_else(|| members.shape().props.iter().find(|it| it.source == source));
            if let Some(prop) = prop {
                return self.type_of_prop(prop, MapperId::IDENTITY);
            }
        }
        self.type_of_member_declaration(file, m)
    }

    /// `reportExpandoFunctionErrors`: 9023 at the first assignment of each property to the function `node` declares.
    pub(super) fn iso_report_expandos(&mut self, tx: &mut Emit, node: Node) {
        let Some(ty) = self.iso_type_of_declared(tx.file, node) else {
            return;
        };
        for target in self.iso_expando_targets(tx.file, ty) {
            let reported = self.iso_diagnostic(tx.file, self.hir(tx.file).node(target), 9023);
            tx.reported.push(reported);
        }
    }

    /// `GetPropertiesOfContainerFunction`, `IsExpandoPropertyDeclaration`: the left sides of the assignments in `file`
    /// that are the `ValueDeclaration` of a property of `ty`.
    fn iso_expando_targets(&mut self, file: FileId, ty: TypeId) -> Vec<ExprId> {
        let Some(members) = self.members(ty) else {
            return Vec::new();
        };
        let mut targets = Vec::new();
        for prop in &members.shape().props {
            if let PropSource::Symbol(sym) = prop.source
                && let Some((of, Decl::Expando(first) | Decl::ThisProperty(first))) =
                    self.files().value_declaration(sym)
                && of == file
                && let ExprKind::Assign { target, .. } = self.hir(file)[first].kind
            {
                targets.push(target);
            }
        }
        targets
    }

    /// `isBoundExpando`
    fn iso_is_bound_expando(&mut self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        let left = match hir[e].kind {
            ExprKind::Assign { target, .. } => target,
            ExprKind::Binary { left, .. } => left,
            _ => return false,
        };
        if !matches!(hir.checked_kind(left), ExprKind::Dot { .. })
            || is_parenthesized(self.hir(file), left)
        {
            return false;
        }
        // `GetLeftmostExpression(left, stopAtCallExpressions)`
        let mut at = left;
        loop {
            let next = match hir.checked_kind(at) {
                ExprKind::Unary {
                    op: UnOp::PostInc | UnOp::PostDec,
                    operand,
                } => operand,
                ExprKind::Binary { left, .. } => left,
                ExprKind::Assign { target, .. } => target,
                ExprKind::Cond { test, .. } => test,
                ExprKind::TaggedTemplate(call) => hir[call].callee,
                ExprKind::As { expr, .. } | ExprKind::Satisfies { expr, .. } => expr,
                ExprKind::AsConst(x) | ExprKind::NonNull(x) => x,
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => obj,
                _ => break,
            };
            if is_parenthesized(self.hir(file), next) {
                return false;
            }
            at = next;
        }
        let ExprKind::Ident(name) = hir[at].kind else {
            return false;
        };
        let Some(sym) = self.symbol_of_identifier(file, at, name) else {
            return false;
        };
        let flags = self.files().flags(sym);
        // `getSymbolOfDeclaration(ref)`: `module` and `exports` are declared by the source file, whose symbol is the
        // module.
        let host = if flags.contains(SymFlags::MODULE_EXPORTS) {
            self.files().file_symbol(sym.file)
        } else if flags.intersects(SymFlags::VALUE) {
            sym
        } else {
            return false;
        };
        let ty = self.type_of_symbol(host);
        // `IsExpandoPropertyDeclaration(p.ValueDeclaration)`
        self.members(ty).is_some_and(|members| {
            members.shape().props.iter().any(|prop| {
                let PropSource::Symbol(sym) = prop.source else {
                    return false;
                };
                match self.files().value_declaration(sym) {
                    Some((_, Decl::Expando(_) | Decl::ThisProperty(_))) => true,
                    Some((file, Decl::ExportsProperty(e))) => {
                        matches!(self.hir(file)[e].kind, ExprKind::Assign { .. })
                    }
                    _ => false,
                }
            })
        })
    }

    /// `isChildOfBoundExpando`
    fn iso_is_child_of_bound_expando(&mut self, file: FileId, node: Node) -> bool {
        let hir = self.hir(file);
        let expando = hir.find_ancestor_or_quit(node, |n| match (hir.kind(n), hir.data(n)) {
            (Kind::SourceFile | Kind::Block, _) => ControlFlow::Break(false),
            (_, NodeData::Expr(e)) if self.iso_is_bound_expando(file, e) => {
                ControlFlow::Break(true)
            }
            _ => ControlFlow::Continue(()),
        });
        expando.is_some()
    }

    /// `SymbolTrackerImpl.ReportInferenceFallback` for a node of the file.
    pub(super) fn iso_report(&mut self, tx: &mut Emit, node: Node) {
        if node.is_none() {
            return;
        }
        self.iso_report_expandos(tx, node);
        if !self.iso_is_child_of_bound_expando(tx.file, node) {
            let reported = self.iso_error_for(tx.file, node);
            tx.reported.push(reported);
        }
    }

    /// `iso_report` for the parameter name in `predicate`, which is its first word or the one after `asserts`.
    pub(super) fn iso_report_predicate_parameter(&mut self, tx: &mut Emit, predicate: TypeNodeId) {
        let hir = self.hir(tx.file);
        let TypeNodeKind::Predicate { param, asserts, .. } = hir[predicate].kind else {
            return;
        };
        let before = tx.reported.len();
        self.iso_report(tx, hir.node(predicate));
        // `iso_report` reports nothing for a child of a bound expando.
        if tx.reported.len() > before
            && let Some(reported) = tx.reported.last_mut().filter(|it| it.code == 9039)
        {
            if asserts {
                let after = reported.start as usize + b"asserts".len();
                reported.start = skip_trivia(&hir.text, after) as u32;
            }
            let name = self.atoms().bytes(param);
            reported.end = reported.start + name.len() as u32;
            reported.args = vec![name.to_vec()];
        }
    }

    // ───────────────────────────── types derived from the syntax (`pseudochecker/lookup.go`)
    // ─────────────────────────────

    /// `GetAllAccessorDeclarationsForDeclaration`: the getter and the setter that share a symbol with the accessor
    /// `func`.
    fn iso_accessors(&mut self, file: FileId, func: FnId) -> Accessors {
        let is_getter = self.hir(file)[func].kind == FnKind::Getter;
        let expected = if is_getter {
            FnKind::Setter
        } else {
            FnKind::Getter
        };
        // `Accessors` only has functions of `file`.
        let sibling = self.sibling_accessor(file, func, expected);
        let sibling = sibling.filter(|it| it.0 == file).map(|it| it.1);
        if is_getter {
            Accessors {
                getter: Some(func),
                setter: sibling,
            }
        } else {
            Accessors {
                getter: sibling,
                setter: Some(func),
            }
        }
    }

    /// `isContextuallyTyped`
    fn iso_is_contextually_typed(&self, file: FileId, node: Node) -> bool {
        let hir = self.hir(file);
        // Matches on the node data, not on `kind`, which looks up a member's parent. This walks up to the file for
        // every declaration without a type.
        let typed = hir.find_ancestor(hir.parent(node), |n| match hir.data(n) {
            // `as const` is handled separately. An expression in JSX is in a `JsxExpression`, which isn't a node here.
            NodeData::Expr(e) => matches!(
                hir[e].kind,
                ExprKind::Call(_)
                    | ExprKind::ImportCall { .. }
                    | ExprKind::Satisfies { .. }
                    | ExprKind::As { .. }
                    | ExprKind::Jsx(_)
            ),
            // `IsVariableParameterOrProperty`
            NodeData::VarDecl(d) => hir[d].ty.is_some(),
            NodeData::Param(p) => hir[p].ty.is_some(),
            NodeData::Member(m) => hir[m].kind == MemberKind::Property && hir[m].ty.is_some(),
            _ => false,
        });
        typed.is_some()
    }

    /// `pseudochecker.IsInConstContext`
    fn iso_is_in_const_context(&self, file: FileId, e: ExprId) -> bool {
        let hir = self.hir(file);
        // `isConstContextPropagatingKind`
        let assertion = hir.find_ancestor(hir.parent(hir.node(e)), |n| {
            !matches!(
                hir.kind(n),
                Kind::ArrayLiteralExpression
                    | Kind::ObjectLiteralExpression
                    | Kind::ParenthesizedExpression
                    | Kind::SpreadElement
                    | Kind::PropertyAssignment
                    | Kind::ShorthandPropertyAssignment
                    | Kind::TemplateSpan
                    | Kind::PrefixUnaryExpression
            )
        });
        matches!(hir.data(assertion), NodeData::Expr(a) if matches!(hir[a].kind, ExprKind::AsConst(_)))
    }

    /// `typeNodeCouldReferToUndefined`
    fn iso_type_node_could_be_undefined(hir: &hir::File, t: TypeNodeId) -> bool {
        match hir[t].kind {
            TypeNodeKind::Ref { .. }
            | TypeNodeKind::IndexedAccess { .. }
            | TypeNodeKind::Typeof { .. }
            | TypeNodeKind::Import { .. }
            | TypeNodeKind::Cond { .. }
            | TypeNodeKind::Keyof(_)
            | TypeNodeKind::Readonly(_)
            | TypeNodeKind::UniqueSymbol
            | TypeNodeKind::Unique(_)
            | TypeNodeKind::Predicate { .. }
            | TypeNodeKind::Keyword(Keyword::Undefined) => true,
            TypeNodeKind::Union(types) | TypeNodeKind::Intersection(types) => hir
                .ids(types)
                .any(|t| Self::iso_type_node_could_be_undefined(hir, t)),
            _ => false,
        }
    }

    /// `CouldAlreadyReferToUndefinedType`
    pub(super) fn iso_could_be_undefined(hir: &hir::File, pt: &Pseudo) -> bool {
        match pt {
            Pseudo::NoResult(_) | Pseudo::Inferred { .. } | Pseudo::Undefined => true,
            Pseudo::MaybeConst {
                constant, regular, ..
            } => {
                // `isUndefinedPseudoType`
                let mut innermost = &**constant;
                while let Pseudo::MaybeConst { constant, .. } = innermost {
                    innermost = &**constant;
                }
                matches!(innermost, Pseudo::Undefined) || Self::iso_could_be_undefined(hir, regular)
            }
            Pseudo::Direct(t) => Self::iso_type_node_could_be_undefined(hir, *t),
            Pseudo::Union(members) => members.iter().any(|m| Self::iso_could_be_undefined(hir, m)),
            _ => false,
        }
    }

    /// `addUndefinedIfDefinitelyRequired`
    fn iso_add_undefined(hir: &hir::File, pt: Pseudo) -> Pseudo {
        if Self::iso_could_be_undefined(hir, &pt) {
            pt
        } else {
            Pseudo::Union(vec![pt, Pseudo::Undefined])
        }
    }

    fn iso_inferred(of: Node) -> Pseudo {
        Pseudo::Inferred {
            of,
            errors: Vec::new(),
            is_signature_return: false,
        }
    }

    fn iso_maybe_const(at: ExprId, constant: Pseudo, regular: Pseudo) -> Pseudo {
        Pseudo::MaybeConst {
            at,
            constant: Box::new(constant),
            regular: Box::new(regular),
        }
    }

    /// True if `pt` is `PseudoTypeInferred` without error nodes.
    fn iso_is_plainly_inferred(pt: &Pseudo) -> bool {
        matches!(pt, Pseudo::Inferred { errors, .. } if errors.is_empty())
    }

    /// `typeFromExpression`
    fn iso_pseudo_of_expr(&mut self, file: FileId, e: ExprId) -> Pseudo {
        let hir = self.hir(file);
        if self.is_stack_low() {
            return Self::iso_inferred(hir.node(e));
        }
        match hir[e].kind {
            // `OmittedExpression`. The placeholder the parser creates for a missing expression is an identifier with
            // empty text.
            ExprKind::Missing => match self.bound(file).parent_of_expr(e) {
                Parent::Expr(parent) if matches!(hir[parent].kind, ExprKind::Array(_)) => {
                    Pseudo::Undefined
                }
                _ => Self::iso_inferred(hir.node(e)),
            },
            ExprKind::Ident(known::undefined) => Pseudo::Undefined,
            ExprKind::Null => Pseudo::Null,
            ExprKind::Fn(f) if matches!(hir[f].kind, FnKind::Expr | FnKind::Arrow) => {
                // `typeFromFunctionLikeExpression`
                let full = hir.jsdoc_type(JsDocTypeOwner::Fn(f));
                if full.is_some() {
                    return Pseudo::Direct(full);
                }
                let returns = self.iso_pseudo_of_return(file, f);
                let params = self.iso_pseudo_params(file, f);
                Pseudo::Signature {
                    func: f,
                    params,
                    returns: Box::new(returns),
                }
            }
            ExprKind::As { ty, .. } => Pseudo::Direct(ty),
            ExprKind::AsConst(x) => self.iso_pseudo_of_expr(file, x),
            // `typeFromPrimitiveLiteralPrefix`
            ExprKind::Unary { op, operand } if self.iso_is_primitive_literal(file, e, true) => {
                let literal = Pseudo::Literal(if op == UnOp::Plus { operand } else { e });
                let regular = if matches!(hir[operand].kind, ExprKind::BigInt(_)) {
                    Pseudo::BigInt
                } else {
                    Pseudo::Number
                };
                Self::iso_maybe_const(e, literal, regular)
            }
            // `typeFromArrayLiteral`, `canGetTypeFromArrayLiteral`
            ExprKind::Array(items) => {
                let error = if !self.iso_is_in_const_context(file, e) {
                    Some(e)
                } else {
                    hir.ids(items)
                        .find(|&item| matches!(hir[item].kind, ExprKind::Spread(_)))
                };
                if let Some(error) = error {
                    return Pseudo::Inferred {
                        of: hir.node(e),
                        errors: vec![hir.node(error)],
                        is_signature_return: false,
                    };
                }
                if self.iso_is_contextually_typed(file, hir.node(e)) {
                    return Self::iso_inferred(hir.node(e));
                }
                let mut elements = Vec::with_capacity(items.len());
                for item in hir.ids(items) {
                    elements.push(self.iso_pseudo_of_expr(file, item));
                }
                Pseudo::Tuple(elements)
            }
            ExprKind::Object(props) => self.iso_pseudo_of_object(file, e, props),
            ExprKind::Class(_) => Pseudo::Inferred {
                of: hir.node(e),
                errors: vec![hir.node(e)],
                is_signature_return: false,
            },
            ExprKind::Template { exprs, .. } if !exprs.is_empty() => {
                if self.iso_is_in_const_context(file, e) {
                    Self::iso_inferred(hir.node(e))
                } else {
                    Self::iso_maybe_const(e, Self::iso_inferred(hir.node(e)), Pseudo::String)
                }
            }
            ExprKind::Number(_) => Self::iso_maybe_const(e, Pseudo::Literal(e), Pseudo::Number),
            ExprKind::Template { .. } | ExprKind::String(_) => {
                Self::iso_maybe_const(e, Pseudo::Literal(e), Pseudo::String)
            }
            ExprKind::BigInt(_) => Self::iso_maybe_const(e, Pseudo::Literal(e), Pseudo::BigInt),
            ExprKind::True => Self::iso_maybe_const(e, Pseudo::True, Pseudo::Boolean),
            ExprKind::False => Self::iso_maybe_const(e, Pseudo::False, Pseudo::Boolean),
            _ => Self::iso_inferred(hir.node(e)),
        }
    }

    /// Where the first syntax error that starts between `from` and `to` starts.
    fn iso_first_syntax_error(&mut self, file: FileId, from: u32, to: u32) -> Option<u32> {
        if self.syntax_errors.as_ref().is_none_or(|it| it.0 != file) {
            let mut starts: Vec<u32> = (self.hir(file).diagnostics.iter())
                .filter(|it| it.kind == hir::DiagnosticKind::Parse)
                .map(|it| it.start)
                .collect();
            starts.shared_sort_unstable();
            self.syntax_errors = Some((file, starts));
        }
        let (_, starts) = self.syntax_errors.as_ref()?;
        let first = starts.get(starts.partition_point(|&start| start < from));
        first.copied().filter(|&start| start <= to)
    }

    /// `prop.Flags&NodeFlagsThisNodeHasError != 0`: an accessor or a method that ends in its parameter list.
    #[cold]
    fn iso_has_error_at_end(&mut self, file: FileId, p: PropId) -> bool {
        let hir = self.hir(file);
        let end = hir[p].end;
        if !matches!(
            hir[p].kind,
            PropKind::Getter | PropKind::Setter | PropKind::Method
        ) {
            return false;
        }
        let Some(func) = hir.function_of(hir.node(p)).some() else {
            return false;
        };
        if !matches!(hir[func].body, FnBody::None)
            || hir[func].ret.is_some()
            || hir.text[..end as usize].ends_with(b")")
        {
            return false;
        }
        // `canParseSemicolon`. At another token there is a missing body, which is the node that is marked.
        let next = self.skip_trivia_from(file, end);
        let can_parse_semicolon = matches!(hir.text.get(next as usize), None | Some(b';' | b'}'))
            || strings::contains_char(&hir.text[end as usize..next as usize], b'\n');
        can_parse_semicolon && self.iso_first_syntax_error(file, next, next).is_some()
    }

    /// `prop.Name().Flags&NodeFlagsThisNodeHasError != 0`. The parser marks the node that it finishes next after a syntax
    /// error. `previous` is the property in front of `p` in `literal`.
    #[cold]
    fn iso_has_error_in_name(
        &mut self,
        file: FileId,
        literal: ExprId,
        previous: Option<PropId>,
        p: PropId,
    ) -> bool {
        let hir = self.hir(file);
        let (text, prop) = (&hir.text[..], &hir[p]);
        let name = self.skip_trivia_from(file, prop.pos);
        // The expression in a computed name is a node. The name is marked if the `]` is missing.
        if text.get(name as usize) == Some(&b'[') {
            let value = hir
                .exprs
                .get(prop.value.idx())
                .map_or(prop.end, |it| it.pos);
            return self
                .iso_first_syntax_error(file, name + 1, value)
                .is_some_and(|at| {
                    let before = self.end_of_token_before(file, at) as usize;
                    let last = text[..before].last();
                    last.is_some_and(|it| {
                        it.is_ascii_alphanumeric() || matches!(it, b'\'' | b'"' | b'`' | b'.')
                    })
                });
        }
        // A modifier and a `*` are nodes.
        let is_accessor = matches!(prop.kind, PropKind::Getter | PropKind::Setter);
        if !is_accessor && prop.start < prop.pos {
            return false;
        }
        let from = match previous {
            Some(previous) => {
                let delimiter = self.skip_trivia_from(file, hir[previous].end);
                delimiter + u32::from(text.get(delimiter as usize) == Some(&b','))
            }
            None => {
                let mut from = hir[literal].pos;
                loop {
                    let before = self.end_of_token_before(file, from) as usize;
                    match before.checked_sub(1).map(|it| (it, text[it])) {
                        Some((open, b'(' | b'[' | b'{')) => from = open as u32,
                        _ => break from,
                    }
                }
            }
        };
        self.iso_first_syntax_error(file, from, name).is_some()
    }

    /// `typeFromObjectLiteral`, `canGetTypeFromObjectLiteral`
    fn iso_pseudo_of_object(&mut self, file: FileId, e: ExprId, props: Span<PropId>) -> Pseudo {
        let hir = self.hir(file);
        let mut errors = Vec::new();
        let mut previous = None;
        for p in props.iter() {
            let prop = &hir[p];
            let before = previous.replace(p);
            match (prop.kind, prop.key) {
                (PropKind::Shorthand | PropKind::Spread, _) => errors.push(hir.node(p)),
                _ if hir.has_parse_diagnostics && self.iso_has_error_at_end(file, p) => {
                    errors.push(hir.node(p))
                }
                _ if hir.has_parse_diagnostics
                    && self.iso_has_error_in_name(file, e, before, p) =>
                {
                    errors.push(hir.node(p).with(Part::Name))
                }
                (_, PropKey::Private(_)) => errors.push(hir.node(p)),
                // A private name outside a class doesn't declare anything.
                (_, PropKey::None) if hir.text.get(prop.pos as usize) == Some(&b'#') => {
                    errors.push(hir.node(p))
                }
                (_, PropKey::Computed(name))
                    if is_parenthesized(self.hir(file), name)
                        || !self.iso_is_primitive_literal(file, name, false) =>
                {
                    errors.push(hir.node(p).with(Part::Name))
                }
                _ => {}
            }
        }
        if !errors.is_empty() {
            return Pseudo::Inferred {
                of: hir.node(e),
                errors,
                is_signature_return: false,
            };
        }
        let mut elements = Vec::with_capacity(props.len());
        for p in props.iter() {
            let prop = &hir[p];
            let func = hir.function_of(hir.node(p)).some();
            let kind = match (prop.kind, func) {
                (PropKind::Method, Some(func)) => {
                    let full = hir.jsdoc_type(JsDocTypeOwner::Fn(func));
                    if full.is_some() {
                        PseudoElementKind::Property(Pseudo::Direct(full))
                    } else {
                        let params = self.iso_pseudo_params(file, func);
                        let returns = self.iso_pseudo_of_signature(file, func);
                        PseudoElementKind::Method {
                            func,
                            params,
                            returns,
                        }
                    }
                }
                (PropKind::Init, _) if prop.value.is_some() => {
                    PseudoElementKind::Property(self.iso_pseudo_of_expr(file, prop.value))
                }
                (PropKind::Getter | PropKind::Setter, Some(func)) => {
                    match self.iso_pseudo_accessor_member(file, func) {
                        Some(kind) => kind,
                        None => continue,
                    }
                }
                _ => continue,
            };
            elements.push(PseudoElement { prop: p, kind });
        }
        Pseudo::Object(elements)
    }

    /// `getAccessorMember`
    fn iso_pseudo_accessor_member(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> Option<PseudoElementKind> {
        let hir = self.hir(file);
        let Accessors { getter, setter } = self.iso_accessors(file, func);
        let is_getter = hir[func].kind == FnKind::Getter;
        if let (Some(getter), Some(setter)) = (getter, setter)
            && hir[getter].ret.is_some()
            && (hir.params.get(first_parameter(&hir[setter]).idx()))
                .is_some_and(|parameter| parameter.ty.is_some())
        {
            // Both are annotated, possibly with different types, so both are preserved.
            if is_getter {
                let ty = self.iso_pseudo_of_accessor(file, func);
                return Some(PseudoElementKind::Getter { ty });
            }
            let param = self.iso_pseudo_params(file, func).into_iter().next()?;
            return Some(PseudoElementKind::Setter { param });
        }
        let other = if is_getter { setter } else { getter };
        // `allAccessors.FirstAccessor`
        if other.is_some_and(|other| hir[other].start < hir[func].start) {
            return None;
        }
        Some(PseudoElementKind::Property(
            self.iso_pseudo_of_accessor(file, func),
        ))
    }

    /// `typeFromAccessor`
    pub(super) fn iso_pseudo_of_accessor(&mut self, file: FileId, func: FnId) -> Pseudo {
        let hir = self.hir(file);
        let Accessors { getter, setter } = self.iso_accessors(file, func);
        // `getTypeAnnotationFromAccessor`
        let annotation = |accessor: Option<FnId>| -> TypeNodeId {
            match accessor {
                Some(f) if hir[f].kind == FnKind::Getter => hir[f].ret,
                Some(f) => (hir.params.get(first_parameter(&hir[f]).idx()))
                    .map_or(TypeNodeId::NONE, |parameter| parameter.ty),
                None => TypeNodeId::NONE,
            }
        };
        let other = if hir[func].kind == FnKind::Getter {
            setter
        } else {
            getter
        };
        let mut annotation_node = annotation(Some(func));
        if annotation_node.is_none() {
            annotation_node = annotation(other);
        }
        if annotation_node.is_some()
            && !matches!(hir[annotation_node].kind, TypeNodeKind::Predicate { .. })
        {
            return Pseudo::Direct(annotation_node);
        }
        let Some(getter) = getter else {
            return Pseudo::NoResult(hir.node(func));
        };
        match self.iso_pseudo_of_signature(file, getter) {
            Pseudo::Inferred {
                of,
                errors,
                is_signature_return,
            } if errors.is_empty() => {
                let mut errors = vec![hir.node(getter)];
                if let Some(setter) = setter {
                    errors.push(hir.node(setter));
                }
                Pseudo::Inferred {
                    of,
                    errors,
                    is_signature_return,
                }
            }
            other => other,
        }
    }

    /// `GetReturnTypeOfSignature`
    pub(super) fn iso_pseudo_of_return(&mut self, file: FileId, func: FnId) -> Pseudo {
        if self.hir(file)[func].kind == FnKind::Getter {
            self.iso_pseudo_of_accessor(file, func)
        } else {
            self.iso_pseudo_of_signature(file, func)
        }
    }

    /// `createReturnFromSignature`, `typeFromSingleReturnExpression`
    fn iso_pseudo_of_signature(&mut self, file: FileId, func: FnId) -> Pseudo {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let f = &hir[func];
        if f.ret.is_some() {
            return Pseudo::Direct(f.ret);
        }
        let node = hir.node(func);
        // `isValueSignatureDeclaration`
        let is_value = match f.kind {
            FnKind::Expr
            | FnKind::Arrow
            | FnKind::Decl
            | FnKind::Constructor
            | FnKind::Getter
            | FnKind::Setter => true,
            FnKind::Method => hir.kind(node) == Kind::MethodDeclaration,
            _ => false,
        };
        if !is_value {
            return Pseudo::NoResult(node);
        }
        let inferred_return = Pseudo::Inferred {
            of: node,
            errors: Vec::new(),
            is_signature_return: true,
        };
        let mut candidate = ExprId::NONE;
        match f.body {
            FnBody::None => {}
            _ if f.flags.intersects(Flags::ASYNC | Flags::GENERATOR) => return inferred_return,
            FnBody::Expr(body) => candidate = body,
            FnBody::Block(_) => {
                for s in bound.ids(bound.fns[func.idx()].returns) {
                    let StmtKind::Return(returned) = hir[s].kind else {
                        continue;
                    };
                    if bound.parent_of_stmt(s) != Parent::FnBody(func) || candidate.is_some() {
                        candidate = ExprId::NONE;
                        break;
                    }
                    candidate = returned;
                }
            }
        }
        if candidate.is_none() {
            return inferred_return;
        }
        if !self.iso_is_contextually_typed(file, hir.node(candidate)) {
            return self.iso_pseudo_of_expr(file, candidate);
        }
        match hir[candidate].kind {
            ExprKind::As { ty, .. } if !is_parenthesized(self.hir(file), candidate) => {
                Pseudo::Direct(ty)
            }
            _ => inferred_return,
        }
    }

    /// `lastRequiredParamIndex`
    fn iso_last_required(hir: &hir::File, params: Span<ParamId>) -> usize {
        params
            .iter()
            .rposition(|p| {
                !hir[p].flags.intersects(Flags::REST | Flags::OPTIONAL) && hir[p].default.is_none()
            })
            .map_or(0, |i| i + 1)
    }

    /// `cloneParameters`
    fn iso_pseudo_params(&mut self, file: FileId, func: FnId) -> Vec<PseudoParam> {
        let hir = self.hir(file);
        let params = hir[func].params;
        let last_required = Self::iso_last_required(hir, params);
        let mut all = Vec::with_capacity(params.len() + 1);
        if let Some(this) = hir[func].this_param.some() {
            all.push(PseudoParam {
                param: this,
                is_optional: false,
                ty: self.iso_pseudo_of_param(file, this),
            });
        }
        for (i, p) in params.iter().enumerate() {
            let is_optional = hir[p].flags.contains(Flags::OPTIONAL)
                || hir[p].default.is_some() && i + 1 >= last_required;
            let ty = self.iso_pseudo_of_param(file, p);
            all.push(PseudoParam {
                param: p,
                is_optional,
                ty,
            });
        }
        all
    }

    /// `typeFromParameter`, `typeFromParameterWorker`
    fn iso_pseudo_of_param(&mut self, file: FileId, p: ParamId) -> Pseudo {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let param = &hir[p];
        let func = bound.param_fn[p.idx()];
        if func.is_none() {
            return Pseudo::NoResult(hir.node(p));
        }
        if hir[func].kind == FnKind::Setter {
            return self.iso_pseudo_of_accessor(file, func);
        }
        // "Fast path: no initializer means we never need parameter position info."
        if param.default.is_none() {
            return match param.ty.some() {
                Some(annotated) => Pseudo::Direct(annotated),
                None => Pseudo::NoResult(hir.node(p)),
            };
        }
        let is_strict = self.files().options.strict_null_checks;
        let params = hir[func].params;
        let has_required_after =
            (p.0 - params.start) as usize + 1 < Self::iso_last_required(hir, params);
        if param.ty.is_some() {
            let annotated = Pseudo::Direct(param.ty);
            return if is_strict && has_required_after {
                Self::iso_add_undefined(hir, annotated)
            } else {
                annotated
            };
        }
        if !matches!(hir[param.pat].kind, PatKind::Ident(_))
            || self.iso_is_contextually_typed(file, hir.node(p))
        {
            return Pseudo::NoResult(hir.node(p));
        }
        let from_default = match self.iso_pseudo_of_expr(file, param.default) {
            // The error moves up to the parameter.
            Pseudo::Inferred { of, errors, .. } if errors.is_empty() => Pseudo::Inferred {
                of,
                errors: vec![hir.node(p)],
                is_signature_return: false,
            },
            other => other,
        };
        if is_strict && has_required_after {
            Self::iso_add_undefined(hir, from_default)
        } else {
            from_default
        }
    }

    /// `GetTypeOfDeclaration`
    pub(super) fn iso_pseudo_of_declaration(&mut self, file: FileId, node: Node) -> Pseudo {
        let (hir, bound) = (self.hir(file), self.bound(file));
        match hir.data(node) {
            NodeData::Param(p) => self.iso_pseudo_of_param(file, p),
            // `typeFromVariable`
            NodeData::VarDecl(d) => {
                let decl = &hir[d];
                if decl.ty.is_some() {
                    return Pseudo::Direct(decl.ty);
                }
                let symbol = bound.pat_symbol[decl.pat.idx()];
                let is_declared_once = symbol.is_none()
                    || {
                        let decls = bound.symbol(symbol).decls;
                        decls.len() == 1
                        || decls
                            .iter()
                            .filter(|decl| {
                                matches!(decl, Decl::Var(pat) if matches!(bound.pat_parent[pat.idx()], PatParent::Var(_)))
                            })
                            .count()
                            == 1
                    };
                if decl.init.is_none()
                    || !is_declared_once
                    || self.iso_is_contextually_typed(file, node)
                    || decl.kind == VarKind::Const
                        && self.iso_is_template_expression(file, decl.init)
                {
                    return Pseudo::NoResult(node);
                }
                let from_initializer = self.iso_pseudo_of_expr(file, decl.init);
                if Self::iso_is_plainly_inferred(&from_initializer) {
                    return Pseudo::NoResult(node);
                }
                from_initializer
            }
            // `typeFromProperty`
            NodeData::Member(m) => {
                let member = &hir[m];
                if member.ty.is_some() {
                    return Pseudo::Direct(member.ty);
                }
                if member.init.is_none()
                    || hir.kind(node) != Kind::PropertyDeclaration
                    || self.iso_is_contextually_typed(file, node)
                    || member.flags.contains(Flags::READONLY)
                        && self.iso_is_template_expression(file, member.init)
                {
                    return Pseudo::NoResult(node);
                }
                let from_initializer = self.iso_pseudo_of_expr(file, member.init);
                if Self::iso_is_plainly_inferred(&from_initializer) {
                    return Pseudo::NoResult(node);
                }
                if member.flags.contains(Flags::OPTIONAL)
                    && !matches!(from_initializer, Pseudo::Direct(_))
                {
                    return Self::iso_add_undefined(hir, from_initializer);
                }
                from_initializer
            }
            NodeData::Stmt(s) => match hir[s].kind {
                StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                    self.iso_pseudo_of_expr(file, e)
                }
                _ => Pseudo::NoResult(node),
            },
            // `typeFromExpandoProperty`
            NodeData::Expr(e) => {
                let jsdoc_type_node = hir.jsdoc_type(JsDocTypeOwner::Assign(e));
                if jsdoc_type_node.is_some() {
                    Pseudo::Direct(jsdoc_type_node)
                } else {
                    Pseudo::NoResult(node)
                }
            }
            // `typeFromPropertyAssignment`
            NodeData::Prop(p) => {
                let jsdoc_type_node = hir.jsdoc_type(JsDocTypeOwner::Prop(p));
                if jsdoc_type_node.is_some() {
                    return Pseudo::Direct(jsdoc_type_node);
                }
                if hir[p].kind != PropKind::Init || hir[p].value.is_none() {
                    return Pseudo::NoResult(node);
                }
                let from_initializer = self.iso_pseudo_of_expr(file, hir[p].value);
                if Self::iso_is_plainly_inferred(&from_initializer) {
                    return Pseudo::NoResult(node);
                }
                from_initializer
            }
            _ => Pseudo::NoResult(node),
        }
    }

    /// `IsTemplateExpression` for `e` in its source form.
    fn iso_is_template_expression(&self, file: FileId, e: ExprId) -> bool {
        matches!(self.hir(file)[e].kind, ExprKind::Template { exprs, .. } if !exprs.is_empty())
            && !is_parenthesized(self.hir(file), e)
    }

    // ───────────────────────────── optional parameters ─────────────────────────────

    /// True if `p` is `GetThisParameter` of its function.
    pub(super) fn is_this_parameter(&self, file: FileId, p: ParamId) -> bool {
        let func = self.bound(file).param_fn[p.idx()];
        func.is_some() && self.hir(file)[func].this_param == p
    }

    /// `isOptionalParameter`
    pub(super) fn is_optional_parameter(&mut self, file: FileId, p: ParamId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let param = &hir[p];
        if param.flags.contains(Flags::OPTIONAL) {
            return true;
        }
        let func = bound.param_fn[p.idx()];
        if func.is_none() {
            return false;
        }
        let (params, this) = (hir[func].params, hir[func].this_param);
        // `slices.Index(node.Parent.Parameters(), node)`, where `this` comes first.
        let index = match p == this {
            true => 0,
            false => (p.0 - params.start) as usize + usize::from(this.is_some()),
        };
        let iife = bound.get_immediately_invoked_function_expression(hir, func);
        if param.default.is_none() {
            let Some(iife) = iife else {
                return false;
            };
            if param.ty.is_some() || param.flags.contains(Flags::REST) {
                return false;
            }
            // `len(getEffectiveCallArguments(iife))`
            let mut effective = 0;
            for argument in hir.ids(hir[iife].args) {
                self.each_effective_arg(file, argument, |_| effective += 1);
            }
            return index >= effective;
        }
        // `len(iife.Arguments())`, for `getSignatureFromDeclaration`
        let actual = iife.map(|call| hir[call].args.len());
        // `getMinArgumentCountEx`, with `StrongArityForUntypedJS` and `VoidIsNonOptional`
        if let Some(last) = params.iter().next_back()
            && hir[last].flags.contains(Flags::REST)
        {
            let rest = self.type_of_param(file, last);
            if let TypeData::Tuple { flags, .. } = self.data(rest) {
                let required = flags
                    .iter()
                    .position(|f| !f.contains(ElemFlags::REQUIRED))
                    .unwrap_or(flags.len());
                if required > 0 {
                    return index >= params.len() - 1 + required;
                }
            }
        }
        let minimum = params
            .iter()
            .enumerate()
            .rev()
            .find(|&(i, q)| {
                !hir[q].flags.intersects(Flags::OPTIONAL | Flags::REST)
                    && hir[q].default.is_none()
                    && !actual.is_some_and(|actual| i >= actual && hir[q].ty.is_none())
            })
            .map_or(0, |(i, _)| i + 1);
        index >= minimum
    }

    /// `requiresAddingImplicitUndefined` for a parameter
    pub(super) fn requires_adding_implicit_undefined(
        &mut self,
        file: FileId,
        p: ParamId,
        enclosing_declaration: Option<Enclosing>,
    ) -> bool {
        if !self.files().options.strict_null_checks {
            return false;
        }
        let param = &self.hir(file)[p];
        let is_property = param.flags.intersects(
            Flags::PUBLIC | Flags::PRIVATE | Flags::PROTECTED | Flags::READONLY | Flags::OVERRIDE,
        );
        let is_optional = self.is_optional_parameter(file, p);
        // `isRequiredInitializedParameter`, `isOptionalUninitializedParameterProperty`
        let requires = if is_optional {
            param.default.is_none() && is_property
        } else {
            param.default.is_some()
                && (!is_property
                    || enclosing_declaration
                        .is_some_and(|at| self.is_function_like_declaration(at)))
        };
        if !requires {
            return false;
        }
        // `declaredParameterTypeContainsUndefined`
        if param.ty.is_none() {
            return true;
        }
        let declared = self.type_from_node(file, param.ty);
        !self.is_error_type(declared) && !self.contains_undefined(declared)
    }

    // ───────────────────────────── comparison with the checker's types
    // (`pseudotypenodebuilder.go`) ─────────────────────────────

    /// `pseudoTypeToType`. Returns `None` if it consists of parts that are compared with the type one by one.
    pub(super) fn iso_type_of_pseudo(&mut self, file: FileId, pt: &Pseudo) -> Option<TypeId> {
        Some(match pt {
            Pseudo::Direct(t) => self.type_from_node(file, *t),
            Pseudo::Inferred {
                of,
                is_signature_return: true,
                ..
            } => {
                let func = self.hir(file).function_of(*of).some()?;
                let sig = self.sig_of_fn(file, func);
                self.sig_return(sig)
            }
            Pseudo::Inferred { of, .. } => {
                let NodeData::Expr(e) = self.hir(file).data(*of) else {
                    return None;
                };
                self.report_discarded_errors_of(file, e);
                // A message of the check that's in progress prints this type.
                let ty = match self.is_in_flight(Query::Expr(file, e)) {
                    true => self.check_expression_uncached(file, e, CheckMode::TYPE_ONLY),
                    false => self.type_of_expr(file, e),
                };
                let ty = self.regular(ty);
                self.get_widened_type(ty)
            }
            Pseudo::MaybeConst {
                at,
                constant,
                regular,
            } => {
                return if self.is_const_context(file, *at) {
                    self.iso_type_of_pseudo(file, constant)
                } else {
                    self.iso_type_of_pseudo(file, regular)
                };
            }
            Pseudo::Union(members) => {
                let is_strict = self.files().options.strict_null_checks;
                let mut types = Vec::with_capacity(members.len());
                let mut has_elided = false;
                for member in members {
                    if !is_strict && matches!(member, Pseudo::Undefined | Pseudo::Null) {
                        has_elided = true;
                        continue;
                    }
                    types.push(self.iso_type_of_pseudo(file, member)?);
                }
                match types[..] {
                    [] if has_elided => TypeId::ANY,
                    [] => TypeId::NEVER,
                    [only] => only,
                    _ => self.union(&types),
                }
            }
            Pseudo::Undefined => self.undefined_widening(),
            Pseudo::Null => self.null_widening(),
            Pseudo::String => TypeId::STRING,
            Pseudo::Number => TypeId::NUMBER,
            Pseudo::BigInt => TypeId::BIGINT,
            Pseudo::Boolean => TypeId::BOOLEAN,
            Pseudo::False => TypeId::FALSE,
            Pseudo::True => TypeId::TRUE,
            Pseudo::Literal(e) => {
                let ty = self.type_of_expr(file, *e);
                self.regular(ty)
            }
            Pseudo::NoResult(_)
            | Pseudo::Signature { .. }
            | Pseudo::Tuple(_)
            | Pseudo::Object(_) => return None,
        })
    }

    /// `isStructuralPseudoType`
    fn iso_is_structural(pt: &Pseudo) -> bool {
        match pt {
            Pseudo::Object(_) | Pseudo::Tuple(_) | Pseudo::Signature { .. } => true,
            Pseudo::MaybeConst {
                constant, regular, ..
            } => Self::iso_is_structural(constant) || Self::iso_is_structural(regular),
            _ => false,
        }
    }

    /// `len(prop.Declarations)`
    fn iso_declaration_count(&mut self, prop: &Prop) -> usize {
        match &prop.source {
            PropSource::Literal(file, p) => {
                match self.hir(*file).function_of(self.hir(*file).node(*p)).some() {
                    Some(func) if self.hir(*file)[*p].kind != PropKind::Method => {
                        let Accessors { getter, setter } = self.iso_accessors(*file, func);
                        usize::from(getter.is_some()) + usize::from(setter.is_some())
                    }
                    _ => 1,
                }
            }
            PropSource::Symbol(sym) => self.declarations_of_property(*sym).len(),
            PropSource::Copy(_, of, _)
            | PropSource::ReverseMapped(_, of)
            | PropSource::Intersected(_, of) => {
                of.iter().map(|p| self.iso_declaration_count(p)).sum()
            }
            PropSource::Mapped(..) => (prop.declared_by_modifiers_property().iter())
                .map(|p| self.iso_declaration_count(p))
                .sum(),
            PropSource::Type(_) => 0,
        }
    }

    /// `iso_declaration_count`, where an object literal of `file` may assign the name more than once. `counts` has what each
    /// literal assigns.
    fn iso_declaration_count_with_repeated(
        &mut self,
        prop: &Prop,
        file: FileId,
        counts: &mut FxHashMap<ExprId, FxHashMap<Atom, usize>>,
    ) -> usize {
        match &prop.source {
            &PropSource::Literal(of, p)
                if of == file && self.hir(file)[p].kind == PropKind::Init =>
            {
                let literal = self.bound(file).prop_owner[p.idx()];
                let hir = self.hir(file);
                let assigned = counts.entry(literal).or_insert_with(|| {
                    let mut assigned = FxHashMap::default();
                    if let ExprKind::Object(written) = hir[literal].kind {
                        for p in written.iter().filter(|&p| hir[p].kind == PropKind::Init) {
                            if let Some(name) = self.member_name(file, hir[p].key) {
                                *assigned.entry(name).or_default() += 1;
                            }
                        }
                    }
                    assigned
                });
                assigned.get(&prop.name).copied().unwrap_or(1)
            }
            PropSource::Copy(_, of, _)
            | PropSource::ReverseMapped(_, of)
            | PropSource::Intersected(_, of) => (of.iter())
                .map(|p| self.iso_declaration_count_with_repeated(p, file, counts))
                .sum(),
            _ => self.iso_declaration_count(prop),
        }
    }

    /// True if `getTypeOfExpression(of)` returns a type other than `ty` on every call. It checks the expression again,
    /// and `checkObjectLiteral` creates a new type on every call. So does `getWidenedType` for a member of a union.
    /// Here that type is identified by the literal. An array, a tuple or a reference is identified by its type
    /// arguments.
    fn iso_is_created_by_checking(&mut self, file: FileId, of: Node, ty: TypeId) -> bool {
        let hir = self.hir(file);
        let mut innermost = hir.data(of);
        while let NodeData::Expr(e) = innermost {
            innermost = match hir[e].kind {
                ExprKind::Satisfies { expr, .. } => hir.data(hir.node(expr)),
                ExprKind::NonNull(x) | ExprKind::AsConst(x) => hir.data(hir.node(x)),
                ExprKind::Object(_) => return true,
                _ => break,
            };
        }
        self.iso_has_type_of_literal_in(file, of, ty, &mut SmallVec::new())
    }

    /// True if `ty` is identified by the type of an object literal in `of`. `seen` has the references on the way to
    /// `ty`, whose type arguments can refer back to them.
    fn iso_has_type_of_literal_in(
        &mut self,
        file: FileId,
        of: Node,
        ty: TypeId,
        seen: &mut SmallVec<[TypeId; 8]>,
    ) -> bool {
        let (literal_file, literal) = match *self.data(ty) {
            TypeData::Anon {
                origin:
                    Origin::ObjectLiteral(literal_file, literal, ..)
                    | Origin::WidenedLiteral(literal_file, literal, ..),
                ..
            } => (literal_file, literal),
            TypeData::Synth(ref shape) => match shape.symbol_declared_at {
                Some((literal_file, _, literal)) if literal.is_some() => (literal_file, literal),
                _ => return false,
            },
            TypeData::Ref { .. } | TypeData::Tuple { .. } => {
                if seen.contains(&ty) {
                    return false;
                }
                seen.push(ty);
                let arguments = self.type_arguments(ty);
                // Two unions are compared by `compareTypesIdentical`, but not inside another type.
                let found = arguments.iter().any(|&argument| {
                    let members = self.parts(argument).to_vec();
                    (members.iter())
                        .any(|&member| self.iso_has_type_of_literal_in(file, of, member, seen))
                });
                seen.pop();
                return found;
            }
            _ => return false,
        };
        if literal_file != file {
            return false;
        }
        // A call's resolved signature and a function's return type are cached, so what's inside them isn't checked
        // again.
        let hir = self.hir(file);
        let mut node = hir.node(literal);
        while node.is_some() && node != of {
            node = hir.parent(node);
            if matches!(
                hir.kind(node),
                Kind::CallExpression
                    | Kind::NewExpression
                    | Kind::TaggedTemplateExpression
                    | Kind::FunctionExpression
                    | Kind::ArrowFunction
                    | Kind::MethodDeclaration
                    | Kind::GetAccessor
                    | Kind::SetAccessor
                    | Kind::ClassExpression
            ) {
                return false;
            }
        }
        node.is_some()
    }

    /// `pseudoTypeEquivalentToType`
    pub(super) fn iso_is_equivalent(
        &mut self,
        tx: &mut Emit,
        pt: &Pseudo,
        ty: TypeId,
        options: EquivalenceOptions,
    ) -> bool {
        let EquivalenceOptions {
            is_optional_annotated,
            reports,
        } = options;
        let for_parts = EquivalenceOptions {
            is_optional_annotated: false,
            reports,
        };
        let file = tx.file;
        if self.is_error_type(ty) {
            return true;
        }
        let from = match (self.iso_type_of_pseudo(file, pt), pt) {
            (
                Some(from),
                Pseudo::Inferred {
                    of,
                    is_signature_return: false,
                    ..
                },
            ) if self.iso_is_created_by_checking(file, *of, from) => None,
            (from, _) => from,
        };
        if from == Some(ty) {
            return true;
        }
        // `getTypeWithFacts(ty, TypeFactsNEUndefined)`
        let stripped = if is_optional_annotated {
            self.filter(ty, |_, m| !m.is_undefined() && m != TypeId::VOID)
        } else {
            ty
        };
        if let Some(from) = from {
            if is_optional_annotated
                && (stripped == from
                    || self.is_union(from)
                        && self.is_union(stripped)
                        && self.is_identical(from, stripped))
            {
                return true;
            }
            let (regular_from, regular_ty) = (self.regular(from), self.regular(ty));
            if regular_from == regular_ty
                || self.is_union(from) && self.is_union(ty) && self.is_identical(from, ty)
            {
                return true;
            }
        }
        match pt {
            Pseudo::Inferred { of, errors, .. } => {
                if reports {
                    if errors.is_empty() {
                        tx.inference_fallbacks.push(*of);
                    }
                    tx.inference_fallbacks.extend_from_slice(errors);
                }
                false
            }
            Pseudo::Object(elements) => {
                self.iso_is_object_equivalent(tx, elements, stripped, reports)
            }
            Pseudo::Tuple(elements) => {
                let TypeData::Tuple { flags, .. } = self.data(stripped) else {
                    return false;
                };
                let elems = self.type_arguments(stripped);
                if flags.iter().any(|f| !f.contains(ElemFlags::REQUIRED))
                    || elements.len() != elems.len()
                {
                    return false;
                }
                for (element, &ty) in elements.iter().zip(elems.iter()) {
                    if !self.iso_is_equivalent(tx, element, ty, for_parts) {
                        return false;
                    }
                }
                true
            }
            Pseudo::Signature {
                func,
                params,
                returns,
            } => {
                let Some(sig) = self.single_call_signature(stripped) else {
                    return false;
                };
                let node = self.hir(file).node(*func);
                if self.sig_type_params(sig).len() != self.hir(file)[*func].type_params.len() {
                    if reports {
                        tx.inference_fallbacks.push(node);
                    }
                    return false;
                }
                if !self.iso_are_params_equivalent(tx, params, sig, reports, node) {
                    return false;
                }
                match self.sig_predicate(sig) {
                    Some(predicate) => {
                        let matches = self.iso_matches_predicate(file, returns, predicate);
                        if !matches && reports {
                            tx.inference_fallbacks.push(node);
                        }
                        matches
                    }
                    None => {
                        let returned = self.sig_return(sig);
                        self.iso_is_equivalent(tx, returns, returned, for_parts)
                    }
                }
            }
            Pseudo::NoResult(node) => {
                if reports {
                    tx.inference_fallbacks.push(*node);
                }
                false
            }
            _ => false,
        }
    }

    /// `pseudoTypeEquivalentToType` for `PseudoTypeKindObjectLiteral`
    fn iso_is_object_equivalent(
        &mut self,
        tx: &mut Emit,
        elements: &[PseudoElement],
        ty: TypeId,
        reports: bool,
    ) -> bool {
        let file = tx.file;
        let hir = self.hir(file);
        // `getPropertiesOfType`. A literal has a primitive type if the one around it assigns its name again.
        let ty = match self.flags(ty) & tf::PRIMITIVE != 0 {
            true => self.apparent_type(ty),
            false => ty,
        };
        let (props, mapper): (&[Prop], MapperId) = match self.members(ty) {
            Some(members) => (&members.shape().props[..], members.mapper),
            None => (&[], MapperId::IDENTITY),
        };
        // A getter and a setter are two elements and one property.
        let mut declared = 0;
        for prop in props {
            declared += self.iso_declaration_count(prop);
        }
        let owners = &self.bound(file).prop_owner;
        let literal = elements.first().map(|it| owners[it.prop.idx()]);
        let is_of_another = |prop: &Prop| match prop.source {
            PropSource::Literal(f, p) => f == file && Some(owners[p.idx()]) != literal,
            _ => false,
        };
        if elements.len() != declared || props.iter().any(is_of_another) {
            let mut counts = FxHashMap::default();
            declared = 0;
            for prop in props {
                declared += self.iso_declaration_count_with_repeated(prop, file, &mut counts);
            }
            if elements.len() != declared {
                return false;
            }
        }
        let silent = EquivalenceOptions {
            is_optional_annotated: false,
            reports: false,
        };
        for element in elements {
            let node = hir.node(element.prop);
            let name = self.member_name(file, hir[element.prop].key);
            let target = props
                .iter()
                .find(|prop| Some(prop.name) == name)
                .or_else(|| {
                    props.iter().find(|prop| {
                        matches!(prop.source, PropSource::Literal(f, p) if f == file && p == element.prop)
                    })
                });
            // `e.Optional`: the `?` of a method or a property assignment.
            let question = hir[element.prop].postfix_token;
            let is_optional = matches!(hir[element.prop].kind, PropKind::Method | PropKind::Init)
                && question != 0
                && hir.text.get(question as usize) == Some(&b'?');
            let Some(target) =
                target.filter(|prop| prop.flags.contains(PropFlags::OPTIONAL) == is_optional)
            else {
                if reports {
                    tx.inference_fallbacks.push(node);
                }
                return false;
            };
            let prop_type = self.type_of_prop(target, mapper);
            let prop_type = self.remove_missing_type(prop_type, is_optional);
            let is_same = match &element.kind {
                PseudoElementKind::Property(pt) => {
                    let options = EquivalenceOptions {
                        is_optional_annotated: is_optional,
                        ..silent
                    };
                    if self.iso_is_equivalent(tx, pt, prop_type, options) {
                        continue;
                    }
                    if reports {
                        match pt {
                            Pseudo::Inferred { errors, .. } if !errors.is_empty() => {
                                tx.inference_fallbacks.extend_from_slice(errors);
                            }
                            _ if Self::iso_is_structural(pt) => {}
                            _ => tx.inference_fallbacks.push(node),
                        }
                    }
                    return false;
                }
                PseudoElementKind::Method {
                    params, returns, ..
                } => {
                    let Some(sig) = self.single_call_signature(prop_type) else {
                        continue;
                    };
                    if !self.iso_are_params_equivalent(tx, params, sig, reports, node) {
                        return false;
                    }
                    match self.sig_predicate(sig) {
                        Some(predicate) => self.iso_matches_predicate(file, returns, predicate),
                        None => {
                            let returned = self.sig_return(sig);
                            self.iso_is_equivalent(tx, returns, returned, silent)
                        }
                    }
                }
                PseudoElementKind::Getter { ty, .. } => {
                    self.iso_is_equivalent(tx, ty, prop_type, silent)
                }
                PseudoElementKind::Setter { param, .. } => {
                    let write_type = self.write_type_of_prop(target, mapper);
                    self.iso_is_equivalent(tx, &param.ty, write_type, silent)
                }
            };
            if !is_same {
                if reports {
                    tx.inference_fallbacks.push(node);
                }
                return false;
            }
        }
        true
    }

    /// `pseudoParametersEquivalentToParameters`. `mismatch_node` is the node where a count mismatch is reported.
    fn iso_are_params_equivalent(
        &mut self,
        tx: &mut Emit,
        mut params: &[PseudoParam],
        sig: SigId,
        reports: bool,
        mismatch_node: Node,
    ) -> bool {
        if let Some((this, _)) = self.sig_this_parameter(sig) {
            let Some((first, rest)) = params
                .split_first()
                .filter(|(first, _)| self.is_this_parameter(tx.file, first.param))
            else {
                if reports {
                    tx.inference_fallbacks.push(mismatch_node);
                }
                return false;
            };
            let options = EquivalenceOptions {
                is_optional_annotated: first.is_optional,
                reports: false,
            };
            if !self.iso_is_equivalent(tx, &first.ty, this, options) {
                if reports {
                    tx.inference_fallbacks
                        .push(self.hir(tx.file).node(first.param));
                }
                return false;
            }
            params = rest;
        }
        let targets = self.sig_params(sig);
        if targets.len() != params.len() {
            if reports {
                tx.inference_fallbacks.push(mismatch_node);
            }
            return false;
        }
        let declared = self.sig_decl(sig);
        for (i, param) in params.iter().enumerate() {
            let target = targets[i];
            let is_optional = match declared {
                Some((file, func, _)) if i < self.hir(file)[func].params.len() => {
                    let declared = self.hir(file)[func].params.at(i);
                    self.is_optional_parameter(file, declared)
                }
                _ => target.optional,
            };
            let options = EquivalenceOptions {
                is_optional_annotated: param.is_optional,
                reports: false,
            };
            if param.is_optional != is_optional
                || !self.iso_is_equivalent(tx, &param.ty, target.ty, options)
            {
                if reports {
                    tx.inference_fallbacks
                        .push(self.hir(tx.file).node(param.param));
                }
                return false;
            }
        }
        true
    }

    /// `pseudoReturnTypeMatchesPredicate`
    pub(super) fn iso_matches_predicate(
        &mut self,
        file: FileId,
        returns: &Pseudo,
        predicate: Predicate,
    ) -> bool {
        let hir = self.hir(file);
        let Pseudo::Direct(node) = returns else {
            return false;
        };
        let TypeNodeKind::Predicate { param, ty, asserts } = hir[*node].kind else {
            return false;
        };
        if asserts != predicate.asserts || (param == known::this) != predicate.param.is_none() {
            return false;
        }
        if predicate.param.is_some() && param != predicate.name {
            return false;
        }
        match predicate.ty {
            Some(narrowed) => {
                if ty.is_none() {
                    return false;
                }
                let predicate_type = self.type_from_node(file, ty);
                predicate_type == narrowed || self.is_identical(predicate_type, narrowed)
            }
            None => ty.is_none(),
        }
    }

    // ───────────────────────────── queries of `pseudoTypeToNode` ─────────────────────────────

    /// The nodes `pseudoTypeToNode` reports for a `PseudoTypeInferred`.
    pub(super) fn iso_error_nodes_of_inferred(
        &self,
        file: FileId,
        of: Node,
        errors: &[Node],
    ) -> Vec<Node> {
        let hir = self.hir(file);
        match hir.data(of) {
            _ if !errors.is_empty() => errors.to_vec(),
            NodeData::Expr(e)
                if is_entity_name_expression(hir, e)
                    && Self::iso_is_declaration(hir, hir.parent(of)) =>
            {
                vec![hir.parent(of)]
            }
            _ => vec![of],
        }
    }

    /// `HasInferredType`
    pub(super) fn iso_has_inferred_type(&self, file: FileId, node: Node) -> bool {
        let hir = self.hir(file);
        match hir.data(node) {
            NodeData::Param(_)
            | NodeData::VarDecl(_)
            | NodeData::PatProp(_)
            | NodeData::PatElem(_) => true,
            NodeData::Member(m) => hir[m].kind == MemberKind::Property,
            NodeData::Prop(p) => matches!(hir[p].kind, PropKind::Init | PropKind::Shorthand),
            NodeData::Stmt(s) => matches!(
                hir[s].kind,
                StmtKind::ExportDefault(_) | StmtKind::ExportAssign(_)
            ),
            NodeData::Expr(e) => matches!(
                hir[e].kind,
                ExprKind::Assign { .. }
                    | ExprKind::Binary { .. }
                    | ExprKind::Dot { .. }
                    | ExprKind::Index { .. }
                    | ExprKind::Call(_)
            ),
            _ => false,
        }
    }

    // ───────────────────────────── errors reported by `transform.go` itself
    // ─────────────────────────────

    /// `transformImportDeclaration`: 9026
    pub(super) fn iso_transform_import(&self, tx: &mut Emit, s: StmtId) {
        let reported = self.iso_diagnostic(tx.file, self.hir(tx.file).node(s), 9026);
        tx.reported.push(reported);
    }

    /// `transformEnumDeclaration`: 9020
    pub(super) fn iso_transform_enum(&mut self, tx: &mut Emit, e: EnumId) {
        let file = tx.file;
        let hir = self.hir(file);
        for m in hir[e].members.iter() {
            let member = &hir[m];
            if member.init.is_some()
                && !self.should_strip_internal(file, member.loc.pos)
                && hir.text.get(member.pos as usize) != Some(&b'[')
                && self.get_enum_member_value(file, m).has_external_references
            {
                let (start, end) = self.error_range_of_enum_member(file, m);
                tx.reported.push(IsoDiagnostic {
                    start,
                    end,
                    code: 9020,
                    args: Vec::new(),
                    related: Vec::new(),
                    is_merged: false,
                });
            }
        }
    }

    /// `visitDeclarationSubtree` for a member with a dynamic name under `isolatedDeclarations`: 9038, 9014. Returns
    /// true if the member is omitted.
    pub(super) fn iso_report_dynamic_name(&mut self, tx: &mut Emit, m: MemberId) -> bool {
        let file = tx.file;
        let hir = self.hir(file);
        if let Some(name) = self.iso_dynamic_name(file, hir[m].key)
            && !self.iso_is_global_symbol_reference(file, name)
        {
            let code = match hir.kind(hir.parent(hir.node(m))) {
                Kind::ClassDeclaration => 9038,
                Kind::InterfaceDeclaration | Kind::TypeLiteral
                    if !is_entity_name_expression(hir, name) =>
                {
                    9014
                }
                _ => return false,
            };
            let reported = self.iso_diagnostic(file, hir.node(m), code);
            tx.reported.push(reported);
            return true;
        }
        false
    }
}

/// `IsStatement`
fn is_statement(hir: &hir::File, node: Node) -> bool {
    matches!(hir.data(node), NodeData::Stmt(_))
}
