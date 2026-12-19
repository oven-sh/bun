use bun_sema::bind::{Binding, CodeUnit, Decl, EvalScope, FnOwner, ScopeId, ScopeKind};
use bun_sema::check::aot::FunctionRef;
use bun_sema::hir::{ExprId, Flags, FnBody, FnId, FnKind, StmtId};
use smallvec::SmallVec;

use super::{
    Access, Context, EvalUse, Initialization, PatternRole, Runs, Task, WalkedFunctionId, Walker,
};
use crate::ir::{ClassSlot, FunctionKey};
use crate::lower::parameters::parameter_symbols;
use crate::lower::scope::lexical_owners::ScopeObjectSearch;
use crate::lower::scope::{BindingRef, ScopeSlot};
use crate::lower::{class, commonjs};

impl Walker<'_, '_> {
    pub(super) fn is_live_function(&self, function: FnId) -> bool {
        function.is_some()
            && !matches!(self.hir[function].body, FnBody::None)
            && !self.decisions.is_dead_function(function)
    }

    pub(super) fn visit_function(&mut self, function: FnId, creator: WalkedFunctionId) {
        if let Some(id) = self.declare_function(function, creator) {
            self.push_function(function, id);
        }
    }

    pub(super) fn declare_function(
        &mut self,
        function: FnId,
        creator: WalkedFunctionId,
    ) -> Option<WalkedFunctionId> {
        if !self.is_live_function(function) || self.walk.function_of_fn[function.idx()].is_some() {
            return None;
        }
        let file = self.input.file;
        let key = FunctionKey::Source(FunctionRef { file, function });
        let id = self.add_function(key, Some(creator));
        self.walk.function_of_fn[function.idx()] = Some(id);
        Some(id)
    }

    /// The table of closures keeps a function that captures nothing, with its prototype. A constructor of a test file that
    /// may run again captures the instance, so it goes when the run goes.
    pub(super) fn hold_run_of_test_file(&mut self, constructor: WalkedFunctionId) {
        let (modules, file) = (self.input.modules, self.input.file);
        if modules.is_test_file(file) && modules.has_instances(file) {
            self.record_slot_use(constructor, self.file_scope, ScopeSlot::ModuleInstance);
        }
    }

    fn push_function(&mut self, function: FnId, id: WalkedFunctionId) {
        let context = self.enter_unit(id, self.bound.fns[function.idx()].scope);
        self.push_task(Task::MarkCreated(id), context);
        let flags = self.hir[function].flags;
        let can_be_suspended = flags.intersects(Flags::ASYNC | Flags::GENERATOR);
        if !can_be_suspended && matches!(self.hir[function].kind, FnKind::Decl | FnKind::Expr) {
            self.hold_run_of_test_file(id);
        }
        let is_strict = self.bound.is_strict_scope(context.lexical_scope);
        let is_arrow = self.hir.runtime_function_kind(function) == FnKind::Arrow;
        if can_be_suspended && is_strict && !is_arrow {
            self.use_this(context);
        }
        if can_be_suspended {
            for symbol in parameter_symbols(self.hir, self.bound, function) {
                self.record_symbol_use(context, symbol);
            }
        }
        self.push_function_code(function, context);
    }

    #[optimize(speed)]
    pub(super) fn push_function_code(&mut self, function: FnId, context: Context) {
        let hir = self.hir;
        for parameter in hir[function].params.iter() {
            self.push_expressions([hir[parameter].default], context);
            self.visit_pattern(hir[parameter].pat, PatternRole::Parameter, context);
        }
        self.record_copy_of_arguments(function, context);
        match hir[function].body {
            FnBody::Block(statements) => self.push_statements(hir.ids(statements), context),
            FnBody::Expr(expression) => self.push_expressions([expression], context),
            FnBody::None => {}
        }
    }

    fn record_copy_of_arguments(&mut self, function: FnId, context: Context) {
        let copies = self.bound.runtime.parameter_var_copies();
        let start = copies.partition_point(|copy| copy.function < function);
        let own = copies[start..].iter();
        for copy in own.take_while(|copy| copy.function == function) {
            if copy.parameter.is_none() {
                let arguments = Binding::Arguments(CodeUnit::Function(function));
                self.record_binding_use(context, arguments, Access::Read);
                self.record_store(context, BindingRef::Symbol(copy.variable));
            }
        }
    }

    pub(super) fn visit_function_statement(
        &mut self,
        statement: StmtId,
        function: FnId,
        context: Context,
    ) {
        let bound = self.bound;
        let Some(id) = self.declare_function(function, context.function) else {
            return;
        };
        let symbol = bound.declared_symbol(Decl::Fn(function));
        if symbol.is_some() {
            let outer_scope = bound.scope_of_stmt(statement);
            let scope = bound.symbol_scope(symbol).some().unwrap_or(outer_scope);
            self.walk.hoisted_functions.push((scope, symbol, function));
            self.walk.functions[id.index()].hoisted_to = Some(scope);
            let initialization = &mut self.walk.symbol_initializations[symbol.idx()];
            initialization.get_or_insert(Initialization::WITH_HOISTED_FUNCTIONS);
        }
        let annex_b_functions = bound.runtime.annex_b_functions();
        let found = annex_b_functions.binary_search_by_key(&function, |entry| entry.function);
        if let Ok(index) = found {
            let entry = annex_b_functions[index];
            self.record_symbol_use(context, entry.block_symbol);
            if let Some(owner) = entry.arguments_of {
                self.use_arguments_binding(owner, Access::Store, context);
            } else {
                self.record_store(context, BindingRef::Symbol(entry.var_symbol));
                self.record_symbol_use(context, entry.var_symbol);
                self.push_initialization(entry.var_symbol, context);
            }
        }
        self.push_function(function, id);
    }

    fn use_lexical_slot(&mut self, context: Context, slot: ScopeSlot) {
        self.record_slot_use(context.function, context.lexical_scope, slot);
    }

    pub(super) fn use_this(&mut self, context: Context) {
        let has_this = match self.bound.code_unit(context.lexical_scope) {
            CodeUnit::File => self.is_commonjs,
            CodeUnit::Function(_) | CodeUnit::FieldInitializer(_) => true,
        };
        if has_this {
            self.use_lexical_slot(context, ScopeSlot::This);
        }
    }

    pub(super) fn use_new_target(&mut self, context: Context) {
        let function = match self.bound.code_unit(context.lexical_scope) {
            CodeUnit::Function(function) => function,
            CodeUnit::FieldInitializer(member) => {
                if self.fields_evaluated_in_constructors.contains(&member) {
                    self.use_lexical_slot(context, ScopeSlot::NewTarget);
                }
                return;
            }
            CodeUnit::File => return,
        };
        match self.hir.runtime_function_kind(function) {
            FnKind::Decl | FnKind::Expr | FnKind::Constructor => {
                self.use_lexical_slot(context, ScopeSlot::NewTarget);
            }
            FnKind::Arrow
            | FnKind::Method
            | FnKind::Getter
            | FnKind::Setter
            | FnKind::StaticBlock
            | FnKind::CallSignature
            | FnKind::ConstructSignature
            | FnKind::FunctionType
            | FnKind::ConstructorType
            | FnKind::IndexSignature => {}
        }
    }

    pub(super) fn use_home_object(&mut self, context: Context) {
        let function = match self.bound.code_unit(context.lexical_scope) {
            CodeUnit::Function(function) => function,
            CodeUnit::File | CodeUnit::FieldInitializer(_) => {
                return self.use_class_object(context);
            }
        };
        match self.bound.fns[function.idx()].owner {
            FnOwner::Expr(_) => {}
            FnOwner::None | FnOwner::Stmt(_) | FnOwner::Member(_) | FnOwner::Type(_) => {
                return self.use_class_object(context);
            }
        }
        match self.hir[function].kind {
            FnKind::Method | FnKind::Getter | FnKind::Setter => {
                self.use_lexical_slot(context, ScopeSlot::HomeObject);
            }
            FnKind::Decl
            | FnKind::Expr
            | FnKind::Arrow
            | FnKind::Constructor
            | FnKind::StaticBlock
            | FnKind::CallSignature
            | FnKind::ConstructSignature
            | FnKind::FunctionType
            | FnKind::ConstructorType
            | FnKind::IndexSignature => {}
        }
    }

    pub(super) fn use_class_object(&mut self, context: Context) {
        let class = match self.bound.code_unit(context.lexical_scope) {
            CodeUnit::File => None,
            CodeUnit::Function(function) => self.bound.function_class(function),
            CodeUnit::FieldInitializer(member) => self.bound.member_class(member),
        };
        if let Some(class) = class {
            let slot = ScopeSlot::Class(ClassSlot::ClassObject);
            self.record_slot_use(context.function, self.bound.class_scope[class.idx()], slot);
        }
    }

    pub(super) fn use_arguments_binding(
        &mut self,
        owner: CodeUnit,
        access: Access,
        context: Context,
    ) {
        let creator = match owner {
            CodeUnit::File if self.walk.wrapper.has_parameters() => {
                Some(WalkedFunctionId::MODULE_BODY)
            }
            CodeUnit::File | CodeUnit::FieldInitializer(_) => return,
            CodeUnit::Function(function) => {
                self.walk.functions_that_name_arguments.push(function);
                self.walk.function_of_fn[function.idx()]
            }
        };
        let scope = self.bound.top_scope(self.hir, owner);
        self.record_slot_use(context.function, scope, ScopeSlot::ArgumentsBinding);
        if let Some(creator) = creator {
            self.record_slot_use(creator, scope, ScopeSlot::Arguments);
        }
        if access == Access::Store {
            self.record_slot_store(context, scope, ScopeSlot::ArgumentsBinding);
        }
    }

    fn record_eval_use(&mut self, context: Context, binding: BindingRef, time: u32) {
        self.walk.uses.push((context.function, binding));
        self.walk.eval_uses.push(EvalUse {
            function: context.function,
            binding,
            time,
        });
    }

    pub(super) fn visit_direct_eval(&mut self, call: ExprId, eval: EvalScope, context: Context) {
        let (hir, bound) = (self.hir, self.bound);
        let time = self.tick();
        for symbol in bound.ids(eval.symbols) {
            self.record_eval_use(context, BindingRef::Symbol(symbol), time);
            self.record_store(context, BindingRef::Symbol(symbol));
        }
        let under_names_of_file = (context.function, time);
        self.walk
            .evals_under_names_of_file
            .push(under_names_of_file);
        let is_repeated_or_guarded =
            context.enclosing_try.is_some() || matches!(context.runs, Runs::InLoop(_));
        if is_repeated_or_guarded && context.function == WalkedFunctionId::MODULE_BODY {
            for symbol in bound.ids(eval.names_of_file()) {
                self.record_store(context, BindingRef::Symbol(symbol));
            }
        }
        self.visit_constructor_symbols(eval, context);
        let first_use = self.walk.uses.len();
        self.use_this(context);
        self.use_new_target(context);
        self.use_home_object(context);
        for index in first_use..self.walk.uses.len() {
            let (function, binding) = self.walk.uses[index];
            self.walk.eval_uses.push(EvalUse {
                function,
                binding,
                time,
            });
        }
        self.record_eval_function_slots(eval, context, time);
        if self.walk.wrapper.has_parameters() {
            for variable in commonjs::undeclared_wrapper_parameters(bound) {
                let slot = ScopeSlot::CommonJs(variable);
                self.record_eval_use(context, BindingRef::Slot(self.file_scope, slot), time);
                self.record_slot_store(context, self.file_scope, slot);
            }
        }
        let search = ScopeObjectSearch {
            start: eval.scope,
            until: ScopeId::NONE,
            declaring_scope: ScopeId::NONE,
            pos: hir[call].pos,
            asks_with_objects_alone: false,
        };
        self.record_scope_objects(context.function, search);
        let parent_of = |&scope: &ScopeId| bound.runtime_parent_scope(hir, scope).some();
        let mut from = ScopeKind::Block;
        for scope in std::iter::successors(eval.scope.some(), parent_of) {
            let inside = std::mem::replace(&mut from, bound.scopes[scope.idx()].kind);
            let ScopeKind::Class(class) = from else {
                continue;
            };
            if inside == ScopeKind::BaseExpression {
                continue;
            }
            let compiled = self.input.compiled;
            let signed = self.input.fields_under_signed_members;
            for slot in class::class_slots(hir, bound, compiled, signed, class) {
                match slot {
                    ClassSlot::ComputedKey(_) | ClassSlot::DecoratorState => {}
                    _ => {
                        let binding = BindingRef::Slot(scope, ScopeSlot::Class(slot));
                        self.record_eval_use(context, binding, time);
                    }
                }
            }
        }
    }

    fn visit_constructor_symbols(&mut self, eval: EvalScope, context: Context) {
        let (hir, bound) = (self.hir, self.bound);
        if eval.constructor_symbols.is_empty() {
            return;
        }
        let in_constructors = &self.fields_evaluated_in_constructors;
        let parent_of = |&scope: &ScopeId| bound.runtime_parent_scope(hir, scope).some();
        let scopes: SmallVec<[ScopeId; 1]> = std::iter::successors(eval.scope.some(), parent_of)
            .filter_map(|scope| {
                let ScopeKind::FieldInitializer(field) = bound.scopes[scope.idx()].kind else {
                    return None;
                };
                let constructor = bound.constructor_of_field_value(hir, scope)?;
                in_constructors
                    .contains(&field)
                    .then(|| bound.fns[constructor.idx()].scope)
            })
            .collect();
        for symbol in bound.ids(eval.constructor_symbols) {
            if scopes.contains(&bound.symbol_scope(symbol)) {
                self.record_eval_use(context, BindingRef::Symbol(symbol), 0);
                self.record_store(context, BindingRef::Symbol(symbol));
                self.walk.symbol_initializations[symbol.idx()] = None;
            }
        }
    }

    fn record_eval_arguments_slots(&mut self, eval: EvalScope, context: Context, time: u32) {
        let scope = context.lexical_scope;
        for slot in [ScopeSlot::Arguments, ScopeSlot::ArgumentsBinding] {
            self.record_eval_use(context, BindingRef::Slot(scope, slot), time);
        }
        if eval.is_sloppy {
            self.record_slot_store(context, scope, ScopeSlot::ArgumentsBinding);
        }
    }

    fn record_eval_function_slots(&mut self, eval: EvalScope, context: Context, time: u32) {
        let scope = context.lexical_scope;
        let function = match self.bound.code_unit(scope) {
            CodeUnit::Function(function) => function,
            CodeUnit::File if self.walk.wrapper.has_parameters() => {
                return self.record_eval_arguments_slots(eval, context, time);
            }
            CodeUnit::FieldInitializer(member) => {
                if self.fields_evaluated_in_constructors.contains(&member) {
                    self.record_eval_arguments_slots(eval, context, time);
                }
                return;
            }
            CodeUnit::File => return,
        };
        let kind = self.hir.runtime_function_kind(function);
        self.record_eval_arguments_slots(eval, context, time);
        if kind == FnKind::Constructor {
            self.record_slot_store(context, scope, ScopeSlot::This);
            self.walk.this_bindings.push((scope, false));
            self.use_lexical_slot(context, ScopeSlot::Callee);
            let reference = (context.function, function);
            self.walk.function_references.push(reference);
        }
    }
}
