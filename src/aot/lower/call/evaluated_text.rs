use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, BindingKind, Decl, ScopeId, ScopeKind};
use bun_sema::check::services::SignatureKind;
use bun_sema::fold::Constant;
use bun_sema::hir::{
    CallId, EvaluatingKind, ExprId, ExprKind, FnKind, GlobalCode, KnownEvaluation, NodeData,
    ReplacedEvaluation, Strictness,
};
use bun_sort::SortByNumber;
use rustc_hash::FxHashMap;

use super::{Arguments, Callee, emit_call_by_eval, emit_call_of};
use crate::builtins::id::BuiltinId;
use crate::builtins::{EvaluatedText, table};
use crate::ir::{BlockId, Edge, StringId, ValueId};
use crate::load::known_evaluations::may_need_scope_around;
use crate::lower::expression::Tail;
use crate::lower::{FileLowering, FunctionLowering};

const MESSAGE_OF_REPLACED_CALLEE: &[u8] = b"The compiler compiled the import() in this string, but the program has replaced eval or Function. Put the string in a variable to call the replacement.";

impl FileLowering<'_, '_, '_, '_> {
    fn list_known_functions(&self, call: CallId) -> Vec<KnownEvaluation> {
        let hir = self.hir;
        let all = hir.known_evaluations_of(call).iter();
        all.filter(|it| hir.is_valid_evaluation(it) && self.sees_only_global_scope(it))
            .copied()
            .collect()
    }

    /// The function that the file holds in place of the string is nested in the functions around the call.
    fn sees_only_global_scope(&self, evaluation: &KnownEvaluation) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let root = hir.skip_type_assertions(evaluation.function);
        let ExprKind::Fn(function) = hir[root].kind else {
            return false;
        };
        let own_scope = bound.fns[function.idx()].scope;
        // `Function` doesn't take over that the code around the call is strict.
        hir[function].strictness != Strictness::ByModuleFormat
            && hir[function].is_strict() == bound.is_strict_scope(own_scope)
            && !self.declares_builtin(evaluation, own_scope)
            && self.names_only_globals(evaluation, root, own_scope)
    }

    pub(in crate::lower) fn needs_no_scope(&self, evaluation: &KnownEvaluation) -> bool {
        let hir = self.hir;
        let root = hir.skip_type_assertions(evaluation.function);
        let ExprKind::Fn(function) = hir[root].kind else {
            return false;
        };
        let may_need_scope = |text: Atom| may_need_scope_around(self.queries.atom_bytes(text));
        hir[function].kind != FnKind::Arrow
            && !(hir.ids(evaluation.arguments)).any(may_need_scope)
            && self.names_only_globals(evaluation, root, self.bound.fns[function.idx()].scope)
    }

    fn names_only_globals(
        &self,
        evaluation: &KnownEvaluation,
        root: ExprId,
        own_scope: ScopeId,
    ) -> bool {
        let (hir, bound) = (self.hir, self.bound);
        let is_own = |scope: ScopeId| {
            let parent_of = |scope: &ScopeId| bound.scopes[scope.idx()].parent.some();
            std::iter::successors(scope.some(), parent_of).any(|it| it == own_scope)
        };
        let mut expressions = (evaluation.first_expression.0..root.0).map(ExprId);
        expressions.all(|e| match hir[e].kind {
            ExprKind::Ident(_) => {
                let lookup = bound.dynamic_lookup_scope(NodeData::Expr(e));
                (evaluation.kind == EvaluatingKind::IndirectEval || lookup.is_none())
                    && match bound.binding(e) {
                        Binding::Free | Binding::Arguments(_) => true,
                        Binding::CommonJs(_) => false,
                        Binding::Symbol(symbol) => is_own(bound.symbol_scope(symbol)),
                    }
            }
            _ => true,
        })
    }
}

impl FileLowering<'_, '_, '_, '_> {
    /// The built-ins are not declared anew.
    fn declares_builtin(&self, evaluation: &KnownEvaluation, scope: ScopeId) -> bool {
        evaluation.kind == EvaluatingKind::IndirectEval
            && self.list_globals_of_script(scope).iter().any(|&(name, _)| {
                let name = table::find_name(self.queries.atom_bytes(name));
                name.and_then(table::global).is_some()
            })
    }

    /// The names that a script declares, if `scope` is a script's, and whether they are functions.
    pub(in crate::lower) fn list_globals_of_script(&self, scope: ScopeId) -> Vec<(Atom, bool)> {
        let (hir, bound) = (self.hir, self.bound);
        if hir.known_evaluations.is_empty() {
            return Vec::new();
        }
        let ScopeKind::Fn(function) = bound.scopes[scope.idx()].kind else {
            return Vec::new();
        };
        if !hir.global_code().contains(&(function, GlobalCode::Script)) {
            return Vec::new();
        }
        let locals = bound.table(bound.scopes[scope.idx()].locals).iter();
        let mut globals: Vec<(u32, Atom, bool)> = locals
            .filter_map(|&(name, symbol)| {
                let decls = || bound.symbol(symbol).decls.iter();
                let of_function = decls().find_map(|decl| match decl {
                    Decl::Fn(function) => Some(hir[*function].start),
                    _ => None,
                });
                // An initializer may store into a catch parameter of that name. The variable is there all the same.
                let is_variable = bound.binding_kind(symbol) == BindingKind::Var;
                let of_variable = decls().find_map(|decl| match decl {
                    Decl::Var(pattern) if is_variable => Some(hir[*pattern].pos),
                    _ => None,
                });
                let position = of_function.or(of_variable)?;
                Some((position, name, of_function.is_some()))
            })
            .collect();
        globals.sort_by_number(|it| it.0);
        globals.into_iter().map(|it| (it.1, it.2)).collect()
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(super) fn lower_evaluated_text_call(
        &mut self,
        call: ExprId,
        text: &EvaluatedText,
        exit: Option<BlockId>,
        tail: Tail<'_>,
    ) -> ValueId {
        debug_assert_eq!(text.call, call, "the text belongs to another call");
        let hir = self.file.hir;
        let (ExprKind::Call(site) | ExprKind::New(site)) = hir[call].kind else {
            unreachable!("evaluated text is an argument of a Call or a New expression");
        };
        let site = hir[site];
        let invocation = if matches!(hir[call].kind, ExprKind::New(_)) {
            SignatureKind::Construct
        } else {
            SignatureKind::Call
        };
        let callee = match invocation {
            SignatureKind::Construct => {
                let function = self.lower_expression(site.callee);
                Callee::without_key(function, None, self.file.find_callee_name(site.callee))
            }
            SignatureKind::Call => {
                let mut callee = self.lower_callee(site.callee, exit, None);
                callee.function = self.leave_chain_if_nullish(site, callee.function, exit);
                callee
            }
        };
        let arguments = self.lower_arguments(site.args);
        self.emit_ordinary(call, invocation, callee, arguments, tail)
    }

    pub(in crate::lower) fn lower_in_place_of_evaluation(
        &mut self,
        replaced: &ReplacedEvaluation,
        lower_written: &mut dyn FnMut(&mut Self) -> ValueId,
    ) -> ValueId {
        let hir = self.file.hir;
        let written = hir[replaced.expression];
        let (name, id) = match written.kind {
            ExprKind::Fn(_) => (known::Function, BuiltinId::Function),
            _ => (known::eval, BuiltinId::Eval),
        };
        let position = hir.replaced_callee_position(written.pos);
        self.set_position(position);
        let callee = self.get_binding(Binding::Free, name);
        let function = self.emit_builtin_itself(id);
        let is_function = self.builder.strict_eq(callee, function);
        let in_place = self.create_block();
        let ordinary = self.create_block();
        let join = self.create_block();
        let result = self.builder.add_parameter(join, None);
        self.builder
            .branch(is_function, Edge::to(in_place), Edge::to(ordinary));

        self.continue_in(in_place);
        let value = lower_written(self);
        self.jump_with(join, &[value]);

        self.continue_in(ordinary);
        self.set_position(position);
        let texts = hir.ids(replaced.arguments);
        let texts = texts.map(|text| self.emit_constant(Constant::String(text)));
        let arguments = Arguments::Values(texts.collect());
        let name = Some(self.file.intern_atom(name));
        let returned = match replaced.invocation {
            SignatureKind::Construct => self.emit_construct(callee, arguments, name),
            SignatureKind::Call => {
                emit_call_of(self, Callee::without_key(callee, None, name), arguments)
            }
        };
        self.jump_with(join, &[returned]);

        self.continue_in(join);
        result
    }

    pub(in crate::lower) fn emit_test_of_replaced_callee(&mut self, name: Atom, id: BuiltinId) {
        if self.file.inputs.may_replace_evaluators {
            return;
        }
        let callee = self.get_binding(Binding::Free, name);
        let function = self.emit_builtin_itself(id);
        let is_function = self.builder.strict_eq(callee, function);
        let same = self.create_block();
        let other = self.create_block();
        self.builder
            .branch(is_function, Edge::to(same), Edge::to(other));
        self.continue_in(other);
        let message = self.file.intern_bytes(MESSAGE_OF_REPLACED_CALLEE);
        let message = self.builder.string(message);
        let constructor = self.emit_builtin_itself(BuiltinId::EvalError);
        let error = self.builder.construct(constructor, None, &[message], None);
        self.emit_throw(error);
        self.continue_in(same);
    }

    /// `Function`, with strings that the build may have compiled.
    pub(super) fn lower_known_function_call(
        &mut self,
        call: ExprId,
        id: CallId,
        tail: Tail<'_>,
    ) -> ValueId {
        let hir = self.file.hir;
        let invocation = if matches!(hir[call].kind, ExprKind::New(_)) {
            SignatureKind::Construct
        } else {
            SignatureKind::Call
        };
        let written = hir[id].callee;
        let callee = match invocation {
            SignatureKind::Construct => {
                let function = self.lower_expression(written);
                Callee::without_key(function, None, self.file.find_callee_name(written))
            }
            SignatureKind::Call => self.lower_callee(written, None, None),
        };
        let arguments = self.lower_arguments(hir.written_args(id));
        let known = self.file.list_known_functions(id);
        let (values, first) = match (&arguments, known.first()) {
            (Arguments::Values(values), Some(first)) => (values.clone(), first),
            _ => return self.emit_ordinary(call, invocation, callee, arguments, tail),
        };
        // An eval takes its first argument, and `Function` the body behind the parameters.
        let is_script = first.kind == EvaluatingKind::IndirectEval;
        let split = match is_script {
            true => values.first().map(|text| (text, &[][..])),
            false => values.split_last(),
        };
        let Some((&body, parameters)) = split else {
            return self.emit_ordinary(call, invocation, callee, arguments, tail);
        };
        let function = self.emit_builtin_itself(match is_script {
            true => BuiltinId::Eval,
            false => BuiltinId::Function,
        });
        let is_function = self.builder.strict_eq(callee.function, function);
        let by_text = self.create_block();
        let ordinary = self.create_block();
        let join = self.create_block();
        let result = self.builder.add_parameter(join, None);
        self.builder
            .branch(is_function, Edge::to(by_text), Edge::to(ordinary));

        self.continue_in(by_text);
        let mut by_body: Vec<(Atom, Vec<KnownEvaluation>)> = Vec::new();
        let mut places: FxHashMap<Atom, usize> = FxHashMap::default();
        for evaluation in known {
            let Some(text) = hir.ids(evaluation.arguments).next_back() else {
                continue;
            };
            let place = *places.entry(text).or_insert_with(|| {
                by_body.push((text, Vec::new()));
                by_body.len() - 1
            });
            by_body[place].1.push(evaluation);
        }
        let strings = by_body.iter().map(|it| self.file.intern_atom(it.0));
        let strings: Vec<StringId> = strings.collect();
        let blocks: Vec<BlockId> = by_body.iter().map(|_| self.create_block()).collect();
        let edges: Vec<Edge<'static>> = blocks.iter().map(|&block| Edge::to(block)).collect();
        self.builder
            .switch_string(body, &strings, &edges, Edge::to(ordinary));
        for ((_, evaluations), block) in by_body.into_iter().zip(blocks) {
            self.continue_in(block);
            for evaluation in evaluations {
                let other = self.create_block();
                for (&value, text) in parameters.iter().zip(hir.ids(evaluation.arguments)) {
                    let known_text = self.emit_constant(Constant::String(text));
                    let is_known = self.builder.strict_eq(value, known_text);
                    let same = self.create_block();
                    self.builder
                        .branch(is_known, Edge::to(same), Edge::to(other));
                    self.continue_in(same);
                }
                self.set_position(match invocation {
                    SignatureKind::Construct => self.file.construct_position(call),
                    SignatureKind::Call => self.file.call_position(hir[id]),
                });
                self.builder.check_evaluation(!is_script);
                let mut value = self.lower_expression(evaluation.function);
                if is_script {
                    let global = self.builder.builtin(BuiltinId::GlobalThis, false);
                    self.set_position(self.file.call_position(hir[id]));
                    value = emit_call_by_eval(self, value, Some(global));
                }
                self.jump_with(join, &[value]);
                self.continue_in(other);
            }
            self.jump(ordinary);
        }

        self.continue_in(ordinary);
        let made = self.emit_ordinary(call, invocation, callee, arguments, Tail::No);
        self.jump_with(join, &[made]);
        self.continue_in(join);
        result
    }

    fn emit_ordinary(
        &mut self,
        call: ExprId,
        invocation: SignatureKind,
        callee: Callee,
        arguments: Arguments,
        tail: Tail<'_>,
    ) -> ValueId {
        match invocation {
            SignatureKind::Construct => self.emit_new_expression(call, callee, arguments),
            SignatureKind::Call => self.emit_call_expression(call, callee, arguments, tail),
        }
    }
}
