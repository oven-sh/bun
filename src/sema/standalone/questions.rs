//! What TypeScript's test harness asks the checker before the check, for `// @checkOrder: typesfirst` and `editorfirst`.
//!
//! No baseline has the answers. The check finds what was resolved and reported on the way to them, so they are computed
//! and printed in the same order, and dropped.

use super::symbol_at_location::{Found, SymbolFinder};
use super::*;
use crate::check::call::{CallState, ResolvedCall};
use crate::check::enclosing_declaration::Enclosing;

#[derive(Default, Copy, Clone, PartialEq, Eq)]
enum Stage {
    #[default]
    NotBegun,
    InProgress,
    /// For the check that follows.
    Answered,
}

/// What the questions leave in a checker.
#[derive(Default)]
pub(in crate::check) struct Questions {
    stage: Stage,
    /// `links.deferredNodes`
    pub(in crate::check) deferred_nodes: FxHashMap<FileId, Vec<ExprId>>,
    /// `links.resolvedType` of the symbols that members of object literals declare.
    literal_members: FxHashMap<(FileId, PropId), TypeId>,
    /// The functions whose signatures `create_signatures_around` is creating, and with `true`, those checked meanwhile.
    without_signature: Vec<((FileId, FnId), bool)>,
    /// Whether the type of the parameter was resolved when it was instantiated with the mapper.
    instantiated_parameters: FxHashMap<(FileId, ParamId, MapperId), bool>,
    /// `declarationLinks.isVisible`, as the declaration transformer finds it.
    pub(in crate::check) visibility: FxHashMap<(FileId, Decl), bool>,
    /// The functions around the call that signature help is resolving, and the number of that request.
    functions_around_call: (Vec<(FileId, FnId)>, u32),
    /// `c.apparentArgumentCount`
    pub(in crate::check) apparent_argument_count: Option<usize>,
    /// The height of the stack while `resolved_signature_without_return_type` resolves its call.
    pub(in crate::check) skips_return_type_at: Option<usize>,
    /// `candidatesOutArray`
    candidates: Vec<SigId>,
}

impl Questions {
    #[inline]
    pub(in crate::check) fn have_begun(&self) -> bool {
        self.stage != Stage::NotBegun
    }

    #[inline]
    pub(in crate::check) fn are_in_progress(&self) -> bool {
        self.stage == Stage::InProgress
    }

    pub(in crate::check) fn has_instantiated_unresolved(
        &self,
        file: FileId,
        p: ParamId,
        mapper: MapperId,
    ) -> bool {
        self.instantiated_parameters.get(&(file, p, mapper)) == Some(&false)
    }

    /// `signature == nil` in `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`, which then never assigns the types of
    /// the parameters.
    #[inline]
    pub(in crate::check) fn is_checked_without_signature(
        &mut self,
        file: FileId,
        func: FnId,
    ) -> bool {
        let mut functions = self.without_signature.iter_mut();
        let Some((_, is_checked)) = functions.find(|it| it.0 == (file, func)) else {
            return false;
        };
        *is_checked = true;
        true
    }
}

/// `typesfirst`
pub fn ask_for_types(checker: &mut Checker<'_, '_>) {
    checker.ask_and_emit(|services| services.query_nodes());
}

/// `editorfirst`
pub fn ask_like_an_editor(checker: &mut Checker<'_, '_>) {
    checker.ask_and_emit(|services| services.make_editor_requests());
}

impl Checker<'_, '_> {
    /// `emitInOrder`, if the program emits first, and `getCheckerDiagnostics` up to `GetSemanticDiagnostics`. Both ask.
    fn ask_and_emit(&mut self, ask: fn(&mut Services<'_, '_, '_>)) {
        let files = self.files();
        // A checker that doesn't commit runs after the check. Under `noEmitOnError`, `Emit` checks before anything is asked.
        if self.questions.have_begun()
            || !self.task.commits()
            || files.options.emits_first && !self.emits_first()
        {
            return;
        }
        self.begin_asking();
        self.ask_about_checked_files(ask);
        self.questions.visibility = self.emit_resolver_links.visibility.clone();
        if self.emits_first() {
            for &file in files.order.iter().rev() {
                self.run_script_transformers(file);
                self.run_declaration_transformer(file);
            }
            self.ask_about_checked_files(ask);
        }
        self.questions.stage = Stage::Answered;
    }

    /// `GetDeclarationDiagnostics`, after which the types and symbols of `isolated` are questions to an unchecked program.
    pub(in crate::check) fn leave_unchecked(&mut self) {
        if !self.questions.have_begun() {
            self.begin_asking();
            for &file in self.files().order.iter().rev() {
                self.run_declaration_transformer(file);
            }
        }
    }

    fn begin_asking(&mut self) {
        self.questions.stage = Stage::InProgress;
        self.task.own.creation_order = Some(Default::default());
    }

    /// For what it asks. The visit of `file` runs it again for its output and its diagnostics.
    fn run_declaration_transformer(&mut self, file: FileId) {
        if self.files().options.emits_declarations
            && !(self.emits_first() && self.files().options.no_emit)
        {
            let reported = std::mem::take(&mut self.reported);
            self.emit_declaration_file(file);
            self.reported = reported;
        }
    }

    fn ask_about_checked_files(&mut self, ask: fn(&mut Services<'_, '_, '_>)) {
        let (reported, logged) = (self.reported.len(), self.task.diagnostics.len());
        for &file in self.files().order.iter().rev() {
            if self.hir(file).kind == FileKind::Json || !self.reports_semantic_errors(file) {
                continue;
            }
            self.with_services(file, None, |services| {
                // Unlike a lint rule, the harness shares `flowAnalysisDisabled` with the check.
                let swap = |it: &mut Services<'_, '_, '_>| {
                    std::mem::swap(
                        &mut it.c.flow_analysis_disabled,
                        &mut it.flow_analysis_was_disabled,
                    );
                };
                swap(services);
                ask(services);
                swap(services);
            });
        }
        // The questions also reach the nodes that the check doesn't.
        for (file, e, name) in std::mem::take(&mut self.unresolved_identifiers) {
            self.report_unresolved_identifier_if(file, e, name, true);
            self.report_unresolved_identifier_if(file, e, name, false);
        }
        let logged = self
            .task
            .diagnostics
            .iter_mut()
            .skip(logged)
            .map(|it| &mut it.1);
        for diagnostic in self.reported.iter_mut().skip(reported).chain(logged) {
            diagnostic.by_another_node = true;
        }
    }

    /// `getResolvedSymbol` for a name that isn't bound as an expression.
    fn report_if_no_value(&mut self, file: FileId, location: Node, scope: ScopeId, name: Atom) {
        if let Ok(None) = self.resolve(file, scope, name, SymFlags::VALUE, false) {
            let message = self.get_cannot_find_name_diagnostic_for_name(file, location, name);
            let meaning = SymFlags::VALUE | SymFlags::EXPORT_VALUE;
            self.on_failed_to_resolve_symbol(file, location, scope, name, meaning, message);
        }
    }

    /// Runs `check` as tsgo runs `checkExpression`: it neither reads nor stores the type of an expression, and reports.
    fn check_without_memo<R>(&mut self, check: impl FnOnce(&mut Self) -> R) -> R {
        let found_outside = self.set_rechecked_aside();
        let level = std::mem::replace(&mut self.context_free_level, self.inference_contexts.len());
        let outer = self.begin_recheck();
        let result = check(self);
        self.end_recheck(outer);
        self.context_free_level = level;
        self.restore_rechecked(found_outside);
        result
    }

    /// `getTypeOfExpression`, while the questions are asked, or if one has left the type in `flowTypeCache`.
    pub(super) fn asked_type_of_expression(&mut self, file: FileId, e: ExprId) -> Option<TypeId> {
        if !self.questions.have_begun() {
            return None;
        }
        let cached = self
            .flow_memo
            .flow_types_outside_resolutions
            .get(&(file, e))
            .copied();
        if cached.is_some() || !self.questions.are_in_progress() {
            return cached;
        }
        if let Some(quick) = self.check_without_memo(|c| c.quick_type_of_expr(file, e)) {
            return Some(quick);
        }
        let (hir, start) = (self.hir(file), self.flow_invocation_count);
        let outside = self.type_only_node.replace((file, e));
        let ty = self.check_without_memo(|c| c.check_expression_ex(file, e, CheckMode::TYPE_ONLY));
        self.type_only_node = outside;
        // `checkCallExpression`. `check_file` leaves this to a pass over the calls that the check reaches.
        if self.is_commonjs_require(file, e)
            && let Some((argument, specifier)) = crate::bind::require_call_argument(hir, e)
        {
            self.resolve_required_module(file, argument, specifier);
        }
        if self.flow_invocation_count != start || self.reads_a_variable(file, hir.node(e)) {
            self.flow_memo
                .flow_types_outside_resolutions
                .insert((file, e), ty);
        }
        Some(ty)
    }

    /// Then checking `node` counts in tsgo's `flowInvocationCount`. Here a reference that nothing narrows doesn't.
    fn reads_a_variable(&mut self, file: FileId, node: Node) -> bool {
        let hir = self.hir(file);
        if let NodeData::Expr(e) = hir.data(node)
            && let ExprKind::Ident(name) = hir[e].kind
        {
            let symbol = self.symbol_of_identifier(file, e, name);
            return symbol.is_some_and(|it| {
                self.files()
                    .flags(it)
                    .intersects(SymFlags::VARIABLE | SymFlags::ALIAS)
            }) && self.target_kind(file, e) != AssignmentKind::Definite;
        }
        let kind = hir.kind(node);
        !(kind.is_function_like()
            || kind.is_class_like()
            || kind.is_type_node()
            || self.is_stack_low())
            && hir.for_each_child(node, &mut |child| self.reads_a_variable(file, child))
    }

    /// `getTypeOfSymbol` for `p`, a member of an object literal, if a question is or was the first to request it.
    pub(super) fn asked_type_of_literal_member(
        &mut self,
        file: FileId,
        p: PropId,
        check: impl FnOnce(&mut Self) -> TypeId,
    ) -> Option<TypeId> {
        let cached = self.questions.literal_members.get(&(file, p)).copied();
        if cached.is_some() || !self.questions.are_in_progress() {
            return cached;
        }
        let hir = self.hir(file);
        if hir[p].kind == PropKind::Method
            && let ExprKind::Fn(func) = hir[hir[p].value].kind
        {
            return Some(self.type_of_function_expression_symbol(file, func));
        }
        let ty = self.check_without_memo(check);
        self.questions.literal_members.insert((file, p), ty);
        Some(ty)
    }

    /// A type has its outer type parameters from its creation here, and from its first instantiation in tsgo. By then a
    /// `typeof` in `node` has resolved the calls around it, which assign the type parameters of their callbacks.
    pub(in crate::check) fn resolve_contexts_of_type_queries(
        &mut self,
        file: FileId,
        node: TypeNodeId,
    ) {
        let hir = self.hir(file);
        let function = hir.find_ancestor(hir.node(node), |it| {
            hir.kind(it).is_function_like_declaration()
        });
        if function.is_some()
            && let func = hir.function_of(function)
            && self
                .takes_context(file, func)
                .is_some_and(|it| self.is_context_sensitive(file, it))
            && descendants(hir, hir.node(node))
                .iter()
                .any(|&it| hir.kind(it) == Kind::TypeQuery)
        {
            self.assigned_contextual_signature(file, func);
        }
    }

    /// `getOuterTypeParameters` for the declared type of `class` requests the signature of each context sensitive function
    /// around it. In JavaScript, `getSignatureFromDeclaration` requests the contextual type.
    pub(in crate::check) fn create_signatures_around(&mut self, class: Sym) {
        let Some((file, declaration)) = self.files().value_declaration(class) else {
            return;
        };
        let hir = self.hir(file);
        let functions: Vec<Node> = ancestors(hir, hir.node(declaration))
            .filter(|&it| is_function_expression_or_arrow_function(hir, it))
            .collect();
        for func in functions.iter().rev().map(|&it| hir.function_of(it)) {
            if self
                .takes_context(file, func)
                .is_some_and(|it| self.is_context_sensitive(file, it))
            {
                let entry = ((file, func), false);
                self.questions.without_signature.push(entry);
                self.is_untyped_signature_in_js_file(file, func);
                self.questions.without_signature.retain(|&it| it != entry);
            }
        }
    }

    /// `instantiateSymbol` makes a new symbol for a parameter whose type isn't resolved yet.
    pub(in crate::check) fn note_parameters_instantiated(
        &mut self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) {
        let hir = self.hir(file);
        for p in hir[func].params.iter() {
            let is_resolved = self
                .p
                .pat_types
                .get(&self.task, &(file, hir[p].pat))
                .is_some();
            self.questions
                .instantiated_parameters
                .entry((file, p, mapper))
                .or_insert(is_resolved);
        }
    }

    /// `mapper` is that of the type of `func`. A function around the call has a new type for one request, so that nothing
    /// cached under it outlives the request. A pair in the mapper tells it apart, as in `renamed_type_param`.
    #[inline]
    pub(in crate::check) fn mapper_for_signature_help(
        &mut self,
        file: FileId,
        func: FnId,
        mapper: MapperId,
    ) -> MapperId {
        let (functions, request) = &self.questions.functions_around_call;
        if !functions.contains(&(file, func)) {
            return mapper;
        }
        let serial = self.number_literal(f64::from(*request), true);
        self.types()
            .mapper([self.types().mapping(mapper), &[(serial, serial)]].concat())
    }

    /// `instantiateSignature` clones the type parameters of `sig`, the contextual signature of `function`. Here two clones
    /// under one mapper are one type. That shows once signature help has dropped the signature that adopts them.
    #[inline]
    pub(in crate::check) fn cloned_for_signature_help(
        &mut self,
        sig: SigId,
        function: ExprId,
    ) -> SigId {
        if self.questions.apparent_argument_count.is_none() {
            return sig;
        }
        let declared = self.sig_type_params(sig);
        let clone =
            |&it: &TypeId| self.renamed_type_param(it, self.type_param_name(it)?, function.idx());
        match declared.iter().map(clone).collect::<Option<Vec<TypeId>>>() {
            Some(clones) if !clones.is_empty() => {
                self.with_own_type_params(sig, &declared, &clones)
            }
            _ => sig,
        }
    }

    /// `getResolvedSignature`. `resolved_signature` also resolves the return type, which `checkCallExpression` requests next.
    pub(in crate::check) fn resolved_signature_without_return_type(
        &mut self,
        file: FileId,
        call: ExprId,
    ) -> ResolvedCall {
        let (key, ret) = ((file, call), TypeId::UNRESOLVED);
        if let Some(sig @ Some(_)) = self.p.calls.get(&self.task, &key) {
            return ResolvedCall { sig, ret };
        }
        let outer = self
            .questions
            .skips_return_type_at
            .replace(self.stack.len() + 1);
        let resolved = self.resolved_signature(file, call);
        self.questions.skips_return_type_at = outer;
        if self.p.call_return_types.get(&self.task, &key) == Some(ret) {
            self.p.call_return_types.replace(&self.task, key, None);
        }
        resolved
    }

    /// The order of tsgo's type ids. Elsewhere it's derived from the order of a check, which the questions don't follow. One
    /// task asks them and checks every file, so the order in which it creates types doesn't depend on timing.
    pub(in crate::check) fn compare_ids(&self, a: TypeId, b: TypeId) -> std::cmp::Ordering {
        let order = self.task.own.creation_order.as_ref();
        let id = |ty: TypeId| {
            (
                order.and_then(|it| it.borrow().get(&ty).copied()),
                ty.arrival_order(),
            )
        };
        id(a).cmp(&id(b))
    }

    /// True if `CompareTypes` falls back to the ids of `a` and `b`, which have the same symbol or none.
    pub(in crate::check) fn differ_only_by_id(&self, a: TypeId, b: TypeId) -> bool {
        let mapper = |ty: TypeId| match *self.data(ty) {
            TypeData::Anon {
                origin: Origin::ObjectLiteral(..) | Origin::WidenedLiteral(..),
                mapper,
            } => Some(mapper),
            TypeData::Synth(ref shape) if shape.instantiation_expression().is_none() => {
                Some(shape.mapper)
            }
            _ => None,
        };
        match (self.data(a), self.data(b)) {
            (TypeData::TypeParam(..), TypeData::TypeParam(..)) => true,
            (
                TypeData::IndexedAccess { obj, index, .. },
                TypeData::IndexedAccess {
                    obj: other,
                    index: key,
                    ..
                },
            ) => (obj, index) == (other, key),
            _ => mapper(a).is_some() && mapper(a) == mapper(b),
        }
    }

    /// The end of `resolveCall` with a `candidatesOutArray`. `chosen` is the result of `chooseOverload`.
    pub(in crate::check) fn signature_for_signature_help(
        &mut self,
        s: &CallState<'_>,
        chosen: Option<SigId>,
    ) -> SigId {
        let sig = chosen.unwrap_or_else(|| self.pick_longest_candidate_signature(s));
        let declaration = |c: &mut Self, sig: SigId| c.sig_decl(sig).map(|it| (it.0, it.1));
        let resolved = declaration(self, sig);
        let mut candidates = s.candidates.to_vec();
        if let Some(candidate) = candidates
            .iter_mut()
            .find(|it| declaration(self, **it) == resolved)
        {
            *candidate = sig;
        }
        self.questions.candidates = candidates;
        sig
    }

    /// `GetResolvedSignatureForSignatureHelp`. Returns the candidates.
    fn candidates_for_signature_help(
        &mut self,
        file: FileId,
        call: ExprId,
        argument_count: usize,
    ) -> Vec<SigId> {
        self.run_without_resolved_signature_caching(file, call, |c| {
            c.questions.apparent_argument_count = Some(argument_count);
            c.resolved_signature_without_return_type(file, call);
            c.questions.apparent_argument_count = None;
        });
        std::mem::take(&mut self.questions.candidates)
    }

    /// `runWithoutResolvedSignatureCaching`
    fn run_without_resolved_signature_caching(
        &mut self,
        file: FileId,
        call: ExprId,
        run: impl FnOnce(&mut Self),
    ) {
        let (hir, p) = (self.hir(file), self.p);
        let (mut calls, mut functions) = (Vec::new(), Vec::new());
        let mut outermost = Node::NONE;
        for node in ancestors(hir, hir.node(call)) {
            if let NodeData::Expr(e) = hir.data(node)
                && is_call_like_expression(hir, node)
            {
                let key = (file, e);
                calls.push((
                    key,
                    p.calls.replace(&self.task, key, None),
                    p.call_return_types.replace(&self.task, key, None),
                    p.call_diagnostics.replace(&self.task, key, None),
                ));
                outermost = node;
            } else if is_function_expression_or_arrow_function(hir, node) {
                let key = (file, hir.function_of(node));
                functions.push((
                    key,
                    p.context_checked.get(&self.task, &key),
                    p.fn_return_types.replace(&self.task, key, None),
                ));
                self.forget_assigned_signature(key);
                outermost = node;
            }
        }
        self.forget_types_of_expressions(file, outermost);
        self.questions.functions_around_call.0 = functions.iter().map(|it| it.0).collect();
        self.questions.functions_around_call.1 += 1;
        run(self);
        self.questions.functions_around_call.0.clear();
        self.forget_types_of_expressions(file, outermost);
        for (key, signature, returned, errors) in calls {
            self.report_call_resolution(file, key.1);
            p.call_diagnostics.replace(&self.task, key, errors);
            p.calls.replace(&self.task, key, signature);
            p.call_return_types.replace(&self.task, key, returned);
        }
        for (key, assigned, returned) in functions {
            self.forget_assigned_signature(key);
            if assigned.is_some() {
                p.context_checked.replace(&self.task, key, assigned);
            }
            p.fn_return_types.replace(&self.task, key, returned);
        }
    }

    /// A new signature of the function lacks the `this` parameter and the type parameters that
    /// `assignContextualParameterTypes` gave the old one. `NodeCheckFlagsContextChecked` and the parameters' types stay.
    fn forget_assigned_signature(&mut self, function: (FileId, FnId)) {
        if self.p.context_checked.get(&self.task, &function).is_some() {
            self.p
                .context_checked
                .replace(&self.task, function, Some((None, false)));
        }
    }

    /// Drops what follows from the signatures in `node` and is only memoized here.
    fn forget_types_of_expressions(&mut self, file: FileId, node: Node) {
        self.signature_links.clear();
        let hir = self.hir(file);
        for node in descendants(hir, node) {
            match hir.data(node) {
                NodeData::Expr(e) => {
                    self.p.expr_types.replace(&self.task, (file, e), None);
                }
                NodeData::Prop(p) => {
                    self.p
                        .literal_prop_types
                        .replace(&self.task, (file, p), None);
                }
                _ => {}
            }
        }
    }
}

/// `node` and the nodes around it, innermost first.
fn ancestors(hir: &hir::File, node: Node) -> impl Iterator<Item = Node> {
    std::iter::successors(Some(node), |&it| Some(hir.parent(it))).take_while(|it| it.is_some())
}

fn is_function_expression_or_arrow_function(hir: &hir::File, node: Node) -> bool {
    matches!(
        hir.kind(node),
        Kind::FunctionExpression | Kind::ArrowFunction
    )
}

/// `root` and the nodes in it, each before its children.
fn descendants(hir: &hir::File, root: Node) -> Vec<Node> {
    let (mut nodes, mut work) = (Vec::new(), vec![root]);
    while let Some(node) = work.pop() {
        nodes.push(node);
        let first_child = work.len();
        hir.for_each_child(node, &mut |child| {
            work.push(child);
            false
        });
        work[first_child..].reverse();
    }
    nodes
}

/// `fuzzNodes`, the last one first.
fn expressions_and_names(hir: &hir::File) -> Vec<Node> {
    let nodes = descendants(hir, Node::FILE).into_iter().rev();
    nodes
        .filter(|&it| match hir.is_declaration_name(it) {
            // `NodeFlagsReparsed`, which the nodes in a reparsed type or expression don't have.
            true => !hir.is_in_jsdoc(hir.start(it)),
            false => hir.is_expression_node(it) || hir.kind(it) == Kind::Identifier,
        })
        .collect()
}

/// `IsCallLikeExpression`, for an expression.
fn is_call_like_expression(hir: &hir::File, node: Node) -> bool {
    use Kind::*;
    matches!(
        hir.kind(node),
        CallExpression | NewExpression | TaggedTemplateExpression | JsxSelfClosingElement
    ) || matches!(hir.data(node), NodeData::Expr(e) if matches!(hir[e].kind, ExprKind::Binary { op: BinOp::Instanceof, .. }))
}

/// The call or `new` that `node` is, and its arguments.
fn as_call_or_new(hir: &hir::File, node: Node) -> Option<(ExprId, IdList<ExprId>)> {
    let NodeData::Expr(e) = hir.data(node) else {
        return None;
    };
    match hir[e].kind {
        ExprKind::Call(call) | ExprKind::New(call) => Some((e, hir[call].args)),
        _ => None,
    }
}

/// `getCallOrNewExpression`: the one that calls the name `node`.
fn get_call_or_new_expression(hir: &hir::File, mut node: Node) -> Option<Node> {
    if hir.kind(hir.parent(node)) == Kind::PropertyAccessExpression
        && hir.name(hir.parent(node)) == node
    {
        node = hir.parent(node);
    }
    let call = hir.parent(node);
    (as_call_or_new(hir, call).is_some() && hir.expression(call) == node).then_some(call)
}

/// `isHintableDeclaration`, for a parameter or a constant.
fn is_hintable_initializer(hir: &hir::File, initializer: ExprId) -> bool {
    use Kind::*;
    let is_literal = |e: ExprId| {
        matches!(
            hir.kind(hir.node(e)),
            NumericLiteral
                | BigIntLiteral
                | StringLiteral
                | RegularExpressionLiteral
                | NoSubstitutionTemplateLiteral
        ) || matches!(hir[e].kind, ExprKind::Ident(known::Infinity | known::NaN))
    };
    if initializer.is_none() {
        return true;
    }
    match (hir.kind(hir.node(initializer)), hir[initializer].kind) {
        (PrefixUnaryExpression, ExprKind::Unary { operand, .. }) => !is_literal(operand),
        (TrueKeyword | FalseKeyword | NullKeyword | TemplateExpression, _)
        | (NewExpression | ObjectLiteralExpression | AsExpression | TypeAssertionExpression, _)
        | (_, ExprKind::Ident(known::undefined)) => false,
        _ => !is_literal(initializer),
    }
}

impl Services<'_, '_, '_> {
    fn at(&self, node: Node) -> NodeRef {
        NodeRef {
            file: self.file,
            node,
        }
    }

    /// `queryNodes`
    fn query_nodes(&mut self) {
        let hir = self.c.hir(self.file);
        for node in expressions_and_names(hir) {
            let at = self.at(node);
            if hir.kind(node) != Kind::OmittedExpression {
                let ty = self.ask_for_type(node);
                self.c.type_to_string(ty);
                if let Some(ty) = self.contextual_type(at) {
                    self.c.type_to_string(ty);
                }
            }
            // The symbol of a declaration was needed for its type.
            if !hir.is_declaration_name(node) {
                self.ask_for_symbol(node);
            }
            if is_call_like_expression(hir, node)
                && let Some(signature) = self.resolved_signature(at)
            {
                self.signature_to_string(signature);
            }
            self.c.rechecked_exprs.clear();
            self.c.rechecked_members.clear();
        }
    }

    /// `GetTypeAtLocation`
    fn ask_for_type(&mut self, node: Node) -> TypeId {
        let at = self.at(node);
        // `IsExpressionNode` is true for the name of an intrinsic element, so it's checked as an identifier.
        if let Some(VisitedKind::JsxIntrinsicTagName(element, _)) = self.visited_kind(at) {
            let scope = self.c.enclosing_scope_of_expr(at.file, element);
            self.c
                .report_if_no_value(at.file, node, scope, self.c.hir(at.file).text(node));
        }
        self.type_at_location_uncached(at)
    }

    /// `GetSymbolAtLocation`, with the side effects of `getSymbolOfNameOrPropertyAccessExpression`.
    fn ask_for_symbol(&mut self, node: Node) -> Option<SymbolRef> {
        let (file, hir) = (self.file, self.c.hir(self.file));
        let kind = self
            .visited_kind(self.at(node))
            .filter(|_| !hir.is_in_with(hir.start(node)))?;
        let found = self
            .c
            .check_without_memo(|c| SymbolFinder { c, file }.get_symbol_at_visited_node(kind))?;
        if let VisitedKind::Expression(e) | VisitedKind::AccessName(e) = kind {
            match (hir[e].kind, &found) {
                // `resolveEntityName` counts a name that's only written as a use too.
                (ExprKind::Ident(name), _) => {
                    let scope = self.c.enclosing_scope_of_expr(file, e);
                    self.c
                        .note_use_of_tracked_name(file, scope, name, SymFlags::VALUE);
                }
                // It becomes `links.resolvedSymbol`, which `checkDeleteExpression` takes for a property.
                (ExprKind::Dot { name, .. }, &Found::IndexSignature { of, .. }) => {
                    if let Parent::Expr(parent) = self.c.bound(file).parent_of_expr(e)
                        && hir.kind(hir.node(parent)) == Kind::DeleteExpression
                        && let Some(members) = self.c.members(of)
                        && let Some(info) = self.c.applicable_index_info_for_name(&members, name)
                    {
                        let (start, end) = self.c.get_error_range_for_node(file, hir.node(e));
                        if info.readonly {
                            self.c.error_at((file, start, end), 2704, &[]);
                        } else {
                            self.c.check_delete_expression_must_be_optional(
                                (file, start, end),
                                info.value,
                                PropFlags::empty(),
                            );
                        }
                    }
                }
                _ => {}
            }
        }
        Some(self.symbol_of_found(found))
    }

    /// `makeEditorRequests`
    fn make_editor_requests(&mut self) {
        let hir = self.c.hir(self.file);
        let nodes = expressions_and_names(hir);
        for &node in &nodes {
            if hir.expression(hir.parent(node)) != node {
                self.provide_signature_help(hir.parent(node));
            }
        }
        for node in descendants(hir, Node::FILE) {
            if hir
                .find_ancestor(node, |it| hir.kind(it).is_type_node())
                .is_none()
            {
                self.provide_inlay_hints(node);
            }
        }
        for node in nodes {
            if hir.kind(node) == Kind::Identifier {
                self.provide_hover(node);
            }
        }
    }

    fn print_type(&mut self, ty: TypeId, enclosing: Option<NodeRef>) {
        self.type_to_string(
            ty,
            enclosing,
            TypeFormatFlags::USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE,
        );
    }

    fn print_signature(&mut self, signature: SigId, enclosing: NodeRef) {
        let enclosing = self.enclosing_declaration(enclosing);
        self.c.signature_to_string_with(
            signature,
            enclosing,
            print::USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE,
        );
    }

    fn enclosing_declaration(&self, at: NodeRef) -> Option<Enclosing> {
        Some(Enclosing::at_node(at.file, self.scope_at(at)?, at.node))
    }

    /// `ProvideSignatureHelp` at an argument, if `node` is a call or a `new`.
    fn provide_signature_help(&mut self, node: Node) {
        let (file, hir) = (self.file, self.c.hir(self.file));
        let Some((call, arguments)) = as_call_or_new(hir, node) else {
            return;
        };
        // `getArgumentCount`
        let count = hir
            .ids(arguments)
            .map(|it| self.spread_element_count(it).unwrap_or(1))
            .sum();
        let candidates = self.c.candidates_for_signature_help(file, call, count);
        // `createSignatureHelpItems`
        if !candidates.is_empty() {
            self.ask_for_symbol(hir.expression(node));
        }
        for candidate in candidates {
            self.print_signature(candidate, self.at(node));
        }
    }

    /// `getSpreadElementCount`, if `argument` is a spread element.
    fn spread_element_count(&mut self, argument: ExprId) -> Option<usize> {
        let hir = self.c.hir(self.file);
        let ExprKind::Spread(operand) = hir[argument].kind else {
            return None;
        };
        let ty = self.ask_for_type(hir.node(operand));
        Some(
            self.tuple_info(ty)
                .map_or(0, |it| it.min_length.min(it.fixed_length) as usize),
        )
    }

    /// `inlayHintState.visit`, without the children.
    fn provide_inlay_hints(&mut self, node: Node) {
        let (file, hir) = (self.file, self.c.hir(self.file));
        let has_type_hint = match hir.data(node) {
            NodeData::VarDecl(d) => {
                hir[d].init.is_some()
                    && hir[d].ty.is_none()
                    && hir.kind(hir.name(node)) == Kind::Identifier
                    && (hir[d].kind != VarKind::Const || is_hintable_initializer(hir, hir[d].init))
            }
            NodeData::Member(m) if hir.kind(node) == Kind::PropertyDeclaration => {
                (hir[m].init.is_some() || !self.ask_for_type(node).is_any()) && hir[m].ty.is_none()
            }
            NodeData::EnumMember(m) if hir[m].init.is_none() => {
                self.c.enum_member_value(file, m);
                false
            }
            _ => false,
        };
        if has_type_hint {
            let ty = self.ask_for_type(node);
            self.print_type(ty, None);
        } else if let Some((call, arguments)) = as_call_or_new(hir, node)
            && !arguments.is_empty()
        {
            self.c.resolved_signature_without_return_type(file, call);
            for argument in hir.ids(arguments) {
                self.spread_element_count(argument);
            }
        } else if hir.kind(node).is_function_like_declaration() {
            self.provide_inlay_hints_of_function(node);
        }
    }

    /// `visitFunctionLikeForParameterType`, `visitFunctionDeclarationLikeForReturnType`
    fn provide_inlay_hints_of_function(&mut self, node: Node) {
        let (file, hir) = (self.file, self.c.hir(self.file));
        let func = hir.function_of(node);
        let function = &hir[func];
        for p in function.params.iter() {
            if function.type_params.is_empty()
                && hir[p].ty.is_none()
                && is_hintable_initializer(hir, hir[p].default)
            {
                let ty = self.c.type_of_param(file, p);
                self.print_type(ty, None);
            }
        }
        let lacks_parentheses = function.params.iter().next().is_some_and(|first| {
            let before = self.c.end_of_token_before(file, hir.start(hir.node(first)));
            hir.kind(node) == Kind::ArrowFunction
                && (before <= hir.start(node) || hir.text[before as usize - 1] != b'(')
        });
        if matches!(hir.kind(node), Kind::Constructor | Kind::SetAccessor)
            || lacks_parentheses
            || function.ret.is_some()
            || matches!(function.body, FnBody::None)
        {
            return;
        }
        let signature = self.c.sig_of_fn(file, func);
        let predicate = self.c.sig_predicate(signature).and_then(|it| it.ty);
        let ty = predicate.unwrap_or_else(|| self.c.sig_return(signature));
        self.print_type(ty, None);
    }

    /// `ProvideHover` at an identifier.
    fn provide_hover(&mut self, node: Node) {
        use Kind::*;
        let (hir, at) = (self.c.hir(self.file), self.at(node));
        self.types_at.clear();
        // `getContainerNode`
        let container = self.at(hir.find_ancestor(hir.parent(node), |it| {
            matches!(
                hir.kind(it),
                SourceFile
                    | MethodDeclaration
                    | MethodSignature
                    | FunctionDeclaration
                    | FunctionExpression
                    | GetAccessor
                    | SetAccessor
                    | ClassDeclaration
                    | InterfaceDeclaration
                    | EnumDeclaration
                    | ModuleDeclaration
            )
        }));
        // Here the symbol of a member is looked up in its container, whose members tsgo doesn't resolve for it.
        if let Some(VisitedKind::MemberName(m)) = self.visited_kind(at) {
            let member = self.at(hir.parent(node));
            if hir[m].kind != MemberKind::Method {
                let ty = self.ask_for_type(node);
                self.print_type(ty, Some(container));
            } else if let Some(signature) = self.signature_from_declaration(member) {
                self.print_signature(signature, container);
            }
            return self.resolve_links_in_documentation(member);
        }
        let Some(symbol) = self.symbol_for_quick_info(node) else {
            let ty = self.ask_for_type(node);
            return self.print_type(ty, Some(container));
        };
        let symbol = self.symbol_op(SymbolOp::Aliased, symbol).unwrap_or(symbol);
        self.print_quick_info(symbol, node, container);
        // `getDocumentationForSymbol`
        let call = get_call_or_new_expression(hir, node);
        let signature = call.and_then(|call| self.resolved_signature(self.at(call)));
        let declaration = signature.and_then(|it| self.signature_info(it).declaration);
        for &declaration in declaration.iter().chain(self.declarations(symbol)) {
            self.resolve_links_in_documentation(declaration);
        }
    }

    /// `getSymbolAtLocationForQuickInfo`
    fn symbol_for_quick_info(&mut self, node: Node) -> Option<SymbolRef> {
        let hir = self.c.hir(self.file);
        let (element, literal) = (hir.parent(node), hir.parent(hir.parent(node)));
        if hir.kind(literal) == Kind::ObjectLiteralExpression
            && hir.name(element) == node
            && let Some(contextual) = self.contextual_type(self.at(literal))
            && let contextual = self.c.non_nullable(contextual)
            && let Some((prop, mapper)) = self.c.get_property_of_type(contextual, hir.text(node))
        {
            return Some(self.symbol_of_prop(prop, mapper));
        }
        self.ask_for_symbol(node)
    }

    /// `writeSymbol` in `getQuickInfoAndDeclarationAtLocation`
    fn print_quick_info(&mut self, symbol: SymbolRef, node: Node, container: NodeRef) {
        let (hir, at) = (self.c.hir(self.file), self.at(node));
        let parent = hir.parent(node);
        // `getMeaningFromLocation`
        let meaning = match hir.kind(parent) {
            Kind::ExportAssignment
            | Kind::ExportSpecifier
            | Kind::ImportSpecifier
            | Kind::ImportClause
            | Kind::ImportEqualsDeclaration
            | Kind::ClassDeclaration
            | Kind::EnumDeclaration
            | Kind::EnumMember => SymbolFlags::all(),
            Kind::InterfaceDeclaration | Kind::TypeAliasDeclaration | Kind::TypeParameter => {
                SymbolFlags::TYPE
            }
            _ if hir.is_part_of_type_node(node) => SymbolFlags::TYPE,
            Kind::ModuleDeclaration | Kind::QualifiedName if !hir.is_expression_node(parent) => {
                SymbolFlags::NAMESPACE
            }
            _ => SymbolFlags::VALUE,
        };
        let mut flags = self.symbol_info(symbol).flags;
        if flags.intersects(meaning) {
            flags &= meaning;
        }
        let call = get_call_or_new_expression(hir, node).map(|it| self.at(it));
        let is_variable_like = flags.intersects(
            SymbolFlags::VARIABLE
                | SymbolFlags::PROPERTY
                | SymbolFlags::ACCESSOR
                | SymbolFlags::ENUM_MEMBER,
        );
        let is_function = flags.intersects(SymbolFlags::FUNCTION | SymbolFlags::METHOD);
        let signatures: Vec<SigId> = if is_variable_like && let Some(call) = call {
            self.resolved_signature(call).into_iter().collect()
        } else if is_function && hir.kind(parent).is_function_like() && hir.name(parent) == node {
            self.signature_from_declaration(self.at(parent))
                .into_iter()
                .collect()
        } else if is_function {
            self.signatures_at_location(symbol, SignatureKind::Call, call)
        } else if flags.contains(SymbolFlags::CLASS) && call.is_some() {
            self.signatures_at_location(symbol, SignatureKind::Construct, call)
        } else {
            Vec::new()
        };
        let shown = if signatures.len() >= 5 {
            3
        } else {
            signatures.len()
        };
        for &signature in &signatures[..shown] {
            self.print_signature(signature, container);
        }
        if is_variable_like && call.is_none() {
            let ty = self.type_of_symbol_at_location(symbol, at);
            self.print_type(ty, Some(container));
        }
        if flags.intersects(SymbolFlags::TYPE)
            && signatures.is_empty()
            && let Some(sym) = self.sym_of(symbol)
        {
            let declared = self.declared_type_of_symbol(symbol);
            if flags.contains(SymbolFlags::TYPE_PARAMETER) {
                if let Some(constraint) = self.c.constraint_of_type_param(declared) {
                    self.print_type(constraint, Some(container));
                }
                if let Some(&declaration) = self.declarations(symbol).first()
                    && let owner = self.c.hir(declaration.file).parent(declaration.node)
                    && let Some(signature) = self.signature_from_declaration(NodeRef {
                        node: owner,
                        ..declaration
                    })
                {
                    self.print_signature(signature, container);
                }
            }
            // `writeTypeParams`
            for parameter in self.c.local_type_params_of_symbol(sym) {
                for part in [
                    Checker::constraint_of_type_param,
                    Checker::default_of_type_param,
                ] {
                    if let Some(ty) = part(self.c, parameter) {
                        self.print_type(ty, None);
                    }
                }
            }
            if flags.contains(SymbolFlags::TYPE_ALIAS) {
                let flags = print::USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE | print::IN_TYPE_ALIAS;
                let enclosing = self
                    .enclosing_declaration(container)
                    .map(|it| (it, ExprId::NONE));
                print::type_to_string_with(self.c, declared, enclosing, flags);
            }
        }
    }

    /// `getSignaturesAtLocation`
    fn signatures_at_location(
        &mut self,
        symbol: SymbolRef,
        kind: SignatureKind,
        call: Option<NodeRef>,
    ) -> Vec<SigId> {
        let ty = self.type_of_symbol(symbol);
        let ty = self.c.non_nullable(ty);
        let signatures = self.signatures_of_type(ty, kind);
        match call {
            Some(call)
                if signatures.len() > 1
                    || signatures
                        .iter()
                        .any(|&it| !self.c.sig_type_params(it).is_empty()) =>
            {
                self.resolved_signature(call).into_iter().collect()
            }
            _ => signatures.to_vec(),
        }
    }

    /// `writeNameLink` for each `{@link a.b}` in the comment of `declaration`.
    fn resolve_links_in_documentation(&mut self, declaration: NodeRef) {
        let (file, hir) = (declaration.file, self.c.hir(declaration.file));
        let host = match hir.kind(declaration.node) {
            Kind::VariableDeclaration => hir.parent(hir.parent(declaration.node)),
            _ => declaration.node,
        };
        if !hir.text.is_empty()
            && let Some(comment) = self.comment_attached_to(file, host, &hir.text)
            && let Some(scope) = self.scope_at(declaration)
        {
            let is_stack_low = || self.c.is_stack_low();
            let links =
                crate::check::jsdoc::links(&hir.text, comment.start, comment.end, &is_stack_low)
                    .into_iter();
            let names: Vec<(Atom, usize, usize)> = (links.filter(|it| it.name.len() > 1))
                .map(|it| {
                    (
                        self.c.atoms().intern(&it.name[0]),
                        it.start_of_name,
                        it.name[0].len(),
                    )
                })
                .collect();
            // `getSymbolOfNameOrPropertyAccessExpression` checks `a` as an expression. The HIR has no node for it.
            for (name, start, len) in names {
                let from = self.c.reported.len();
                self.c.report_if_no_value(file, host, scope, name);
                for error in &mut self.c.reported[from..] {
                    (error.start, error.end) = (start as u32, (start + len) as u32);
                }
            }
        }
    }
}
