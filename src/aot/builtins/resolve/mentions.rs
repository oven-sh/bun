use super::SourceDialect;
use super::mention_use::MentionUse;
use super::module_cache::{is_function_that_loader_calls, is_module_cache, is_table_of_loaders};
use super::resolver::{ExprState, FunctionsReadingThis, ResolvedValue, Resolver, evaluates_text};
use super::unnamed_uses::MOST_VARIABLES_FOLLOWED;
use super::written_members::holder_of;
use crate::builtins::runtime_uses::{
    RoadsToNamespaces, holds_name_of_member_with_code, is_evaluator,
};
use crate::builtins::table::{
    self, BuiltinFlags, BuiltinId, BuiltinKind, BuiltinName, CallsForTexts, Intrinsic, Prototype,
    QuietCall, Scope, WrittenOperand,
};
use bun_sema::atom::{Atom, known};
use bun_sema::bind::decorator_metadata::{MetadataReference, entity_names};
use bun_sema::bind::{
    Binding, BindingStability, Decl, FnOwner, ImplicitReference, ImplicitReferenceKind, Parent,
    PatParent,
};
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{
    self, BinOp, CallId, ExportSpecId, ExprId, ExprKind, FnBody, FnId, FnKind, MemberKey, PatId,
    PatKind, PropKey, PropKind,
};
use bun_sema::import_sites::ImportSiteKind;
use smallvec::{SmallVec, smallvec};

#[derive(Copy, Clone)]
pub(super) enum WhoseThis {
    OfFunction(FnId),
    OfFileOrMember,
    Unknown,
}

/// A climb from an expression that is longer than this notes where it came.
pub(super) const STEPS_CLIMBED_WITHOUT_NOTES: u32 = 32;

pub(super) fn expose_in(called: &mut Vec<BuiltinId>, exposed: &mut Vec<BuiltinId>, id: BuiltinId) {
    called.push(id);
    if makes_require(id) {
        called.push(BuiltinId::ModuleRequire);
    }
    if table::has_flag(id, BuiltinFlags::IS_GLOBAL_OBJECT) {
        exposed.push(BuiltinId::GlobalThis);
    } else if exposes_members(id) {
        exposed.push(id);
    }
}

/// `require.resolve` is a function of one file, not of the realm, and may be replaced too.
fn may_be_replaced_by_a_method(id: BuiltinId) -> bool {
    keeps_what_is_laid_over_it(id) || table::is_callable(table::canonical_id(id))
}

pub(super) fn keeps_what_is_laid_over_it(id: BuiltinId) -> bool {
    let entry = table::entry(table::canonical_id(id));
    entry.kind != BuiltinKind::Accessor && entry.scope == Scope::Realm
}

fn exposes_members(id: BuiltinId) -> bool {
    let members = table::members(id);
    match table::entry(id).kind {
        BuiltinKind::Function | BuiltinKind::Method => members.iter().any(|&member| {
            table::entry(member).kind != BuiltinKind::DataProperty
                || !table::members(member).is_empty()
        }),
        _ => !members.is_empty(),
    }
}

const EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT: [&[u8]; 3] =
    [b"error", b"message", b"messageerror"];

fn hands_out_global_object(id: BuiltinId) -> bool {
    table::ENTRIES_THAT_HAND_OUT_THE_GLOBAL_OBJECT.contains(&table::canonical_id(id))
}

fn is_method_that_hands_out_global_object(id: BuiltinId) -> bool {
    let holder = table::entry(table::canonical_id(id)).holder;
    hands_out_global_object(id)
        && holder.is_some_and(|holder| table::entry(holder).kind == BuiltinKind::Prototype)
}

fn finds_method_that_hands_out_global_object(holder: BuiltinId, name: Option<BuiltinName>) -> bool {
    let mut object = table::canonical_id(holder);
    loop {
        let mut members = table::members(object).iter();
        if members.any(|&member| {
            name.is_none_or(|name| table::entry(member).name == name)
                && is_method_that_hands_out_global_object(member)
        }) {
            return true;
        }
        match table::entry(object).prototype {
            Prototype::Builtin(parent) => object = table::canonical_id(parent),
            Prototype::Unknown | Prototype::Null => return false,
        }
    }
}

/// Link hands the global object out if it reaches a store to one of these.
fn is_event_handler_of_global_object(id: BuiltinId) -> bool {
    matches!(
        table::canonical_id(id),
        BuiltinId::Onerror | BuiltinId::Onmessage
    )
}

fn adds_listener(id: BuiltinId) -> bool {
    matches!(
        table::canonical_id(id),
        BuiltinId::AddEventListener | BuiltinId::EventTargetPrototypeAddEventListener
    )
}

fn makes_require(id: BuiltinId) -> bool {
    table::canonical_id(id) == BuiltinId::NodeModuleCreateRequire
}

#[rustfmt::skip]
#[inline]
pub(super) fn mentioned_id(state: ExprState) -> Option<BuiltinId> {
    let intrinsic = match state {
        ExprState::Builtin(value) | ExprState::Held(value) => return Some(value.path.id),
        ExprState::Intrinsic(intrinsic) => intrinsic,
        ExprState::Unvisited | ExprState::InProgress | ExprState::NotEvaluated
        | ExprState::Unresolved | ExprState::DynamicGlobal(_) => return None,
    };
    match intrinsic {
        Intrinsic::Builtin(id)
        | Intrinsic::Construct(id)
        | Intrinsic::IsHolderWithoutAddedNames(id)
        | Intrinsic::NativeBinding(id) => Some(id),
        _ => None,
    }
}

fn implicit_reference_path(
    hir: &hir::File<'_>,
    reference: &ImplicitReference,
) -> SmallVec<[Atom; 4]> {
    match reference.kind {
        ImplicitReferenceKind::DecoratorMetadata(MetadataReference::TypeName(node)) => {
            hir.texts(entity_names(hir, node)).collect()
        }
        _ => smallvec![reference.name],
    }
}

impl Resolver<'_, '_> {
    pub(super) fn collect_exported_symbols(&mut self) {
        if self.facts().is_some() {
            return;
        }
        let input = self.input;
        let specs = (0..input.hir.export_specs.len() as u32).map(ExportSpecId);
        let exported = specs.filter(|&spec| {
            let export = &input.hir[input.hir[spec].export];
            !export.has_module_specifier && !export.type_only && !input.hir[spec].type_only
        });
        let exported = exported.map(|spec| input.bound.exported_binding(spec));
        let implicit = input.bound.runtime.implicit_references().iter();
        for binding in exported.chain(implicit.map(|reference| reference.binding)) {
            match binding {
                Binding::Symbol(symbol) => {
                    self.exported_symbols.insert(symbol);
                }
                Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => {}
            }
        }
    }

    fn note_names_of_jsx_paths(&mut self) {
        let input = self.input;
        let [factory, fragment] = input.bound.runtime.jsx_paths();
        for (kind, written) in [
            (ImplicitReferenceKind::JsxFactory, factory),
            (ImplicitReferenceKind::JsxFragment, fragment),
        ] {
            let mut references = input.bound.runtime.implicit_references().iter();
            let Some(written) = written else {
                continue;
            };
            if !references.any(|reference| reference.kind == kind) {
                continue;
            }
            let names = bun_core::strings::split(input.atoms.bytes(written), b".");
            let path: SmallVec<[Atom; 4]> = names.map(|name| input.atoms.intern(name)).collect();
            self.note_names_of_path(&path);
        }
    }

    pub(super) fn visit_implicit_references(&mut self) {
        let input = self.input;
        self.note_names_of_jsx_paths();
        for reference in input.bound.runtime.implicit_references() {
            match reference.binding {
                Binding::Free => {
                    let path = implicit_reference_path(input.hir, reference);
                    if let ExprState::Builtin(value) = self.resolve_global_path(&path) {
                        self.expose(value.path.id);
                    }
                }
                Binding::CommonJs(variable) => self.expose_commonjs_variable(variable),
                Binding::Symbol(_) | Binding::Arguments(_) => {}
            }
        }
    }

    pub(super) fn mention(&mut self, id: BuiltinId) {
        self.output.gets_at_entries_of_module_cache |= is_module_cache(id);
        self.output.mentions_text_evaluator_indirectly |= evaluates_text(id);
        self.output.mentioned.push(id);
    }

    /// Nothing of the program stands above the object until node:events is loaded. Its text is told
    /// what the files of the program do, and exposes the object there.
    fn hand_to_code_laid_above(&mut self, id: BuiltinId, is_handed: bool) {
        match self.input.dialect {
            SourceDialect::Program => {
                self.output.process_reaches_code_on_its_prototypes |= is_handed;
            }
            SourceDialect::Runtime if is_handed => self.expose(id),
            SourceDialect::Runtime => {}
        }
    }

    pub(super) fn expose(&mut self, id: BuiltinId) {
        if self.input.dialect == SourceDialect::Program {
            self.output.roads_to_namespaces |= RoadsToNamespaces::HANDS_ON_BUILTIN;
        }
        self.note_escaped_object(id);
        expose_in(&mut self.output.called, &mut self.output.exposed, id);
    }

    fn note_escaped_object(&mut self, id: BuiltinId) {
        if holds_name_of_member_with_code(id) {
            self.output.escaped_objects.push(table::canonical_id(id));
        }
    }

    pub(super) fn may_be_global_object(&self, this: ExprId) -> bool {
        let hir = self.input.hir;
        let is_strict = hir.is_strict() && hir.known_evaluations.is_empty();
        if is_strict || self.input.dialect != SourceDialect::Program {
            return false;
        }
        match self.find_whose_this(this) {
            WhoseThis::OfFunction(function) => !hir[function].is_strict(),
            WhoseThis::OfFileOrMember => false,
            WhoseThis::Unknown => !hir.is_strict(),
        }
    }

    fn find_whose_this(&self, this: ExprId) -> WhoseThis {
        let mut climbed = Vec::new();
        let found = self.climb_to_whose_this(this, &mut climbed);
        if !climbed.is_empty() {
            let mut answers = self.whose_this_is_below.borrow_mut();
            answers.extend(climbed.into_iter().map(|expr| (expr, found)));
        }
        found
    }

    /// Adds to `climbed` what a later climb need not climb again.
    fn climb_to_whose_this(&self, this: ExprId, climbed: &mut Vec<ExprId>) -> WhoseThis {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let mut parent = bound.parent_of_expr(this);
        let mut steps = 0;
        loop {
            let function = match parent {
                Parent::Expr(user) => {
                    steps += 1;
                    if steps > STEPS_CLIMBED_WITHOUT_NOTES {
                        if let Some(&found) = self.whose_this_is_below.borrow().get(&user) {
                            return found;
                        }
                        climbed.push(user);
                    }
                    parent = bound.parent_of_expr(user);
                    continue;
                }
                Parent::Stmt(user) => {
                    parent = bound.parent_of_stmt(user);
                    continue;
                }
                Parent::VarInit(declaration) => {
                    parent = bound.parent_of_stmt(bound.var_stmt[declaration.idx()]);
                    continue;
                }
                Parent::Case(case) => {
                    parent = bound.parent_of_stmt(bound.case_stmt[case.idx()]);
                    continue;
                }
                Parent::Prop(property)
                | Parent::PropKey(property)
                | Parent::MethodKey(property) => {
                    parent = bound.parent_of_expr(bound.prop_owner[property.idx()]);
                    continue;
                }
                Parent::FnBody(function) => function,
                Parent::ParamDefault(parameter) => bound.param_fn[parameter.idx()],
                Parent::None | Parent::File | Parent::MemberInit(_) => {
                    return WhoseThis::OfFileOrMember;
                }
                _ => return WhoseThis::Unknown,
            };
            match (hir[function].kind, bound.fns[function.idx()].owner) {
                (FnKind::Arrow, FnOwner::Expr(written)) => parent = bound.parent_of_expr(written),
                (FnKind::Arrow, _) => return WhoseThis::Unknown,
                _ => return WhoseThis::OfFunction(function),
            }
        }
    }

    fn reads_this(&self, function: FnId) -> bool {
        let reading = self.functions_reading_this.get_or_init(|| {
            let hir = self.input.hir;
            let mut reading = FunctionsReadingThis::default();
            for expr in (0..hir.exprs.len() as u32).map(ExprId) {
                if !matches!(
                    hir[expr].kind,
                    ExprKind::This | ExprKind::Super | ExprKind::Jsx(_)
                ) {
                    continue;
                }
                match self.find_whose_this(expr) {
                    WhoseThis::OfFunction(owner) => {
                        reading.found.insert(owner);
                    }
                    WhoseThis::OfFileOrMember => {}
                    WhoseThis::Unknown => reading.is_any_this_of_nobody_known = true,
                }
            }
            reading
        });
        reading.is_any_this_of_nobody_known || reading.found.contains(&function)
    }

    fn may_answer_what_reads_this(&self, getter: ExprId) -> bool {
        let hir = self.input.hir;
        match hir[hir.skip_type_assertions(getter)].kind {
            ExprKind::Fn(function) => match hir[function].body {
                FnBody::Expr(answer) => self.may_read_this(answer),
                FnBody::Block(_) | FnBody::None => true,
            },
            _ => true,
        }
    }

    pub(super) fn may_read_this(&self, operand: ExprId) -> bool {
        self.may_read_this_behind_constants(operand, 0)
    }

    fn may_read_this_behind_constants(&self, operand: ExprId, followed: u32) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let operand = hir.skip_type_assertions(operand);
        match hir[operand].kind {
            ExprKind::Fn(function) => {
                hir[function].kind != FnKind::Arrow && self.reads_this(function)
            }
            ExprKind::Ident(_) => {
                let Binding::Symbol(name) = bound.binding(operand) else {
                    return !self.folds_to_primitive(operand);
                };
                let is_bound_for_good = bound.binding_stability(name) == BindingStability::Stable;
                match *bound.symbol(name).decls {
                    [Decl::Fn(function)] if is_bound_for_good => self.reads_this(function),
                    [Decl::Var(pattern)]
                        if is_bound_for_good && followed < MOST_VARIABLES_FOLLOWED =>
                    {
                        match bound.pat_parent[pattern.idx()] {
                            PatParent::Var(declaration) if hir[declaration].init.is_some() => {
                                let initializer = hir[declaration].init;
                                self.may_read_this_behind_constants(initializer, followed + 1)
                            }
                            _ => true,
                        }
                    }
                    _ => true,
                }
            }
            ExprKind::Object(_)
            | ExprKind::Array(_)
            | ExprKind::Class(_)
            | ExprKind::Regex { .. }
            | ExprKind::Template { .. } => false,
            ExprKind::New(made) => {
                match mentioned_id(self.state(hir.skip_type_assertions(hir[made].callee))) {
                    Some(class) => {
                        let class = table::canonical_id(class);
                        class == BuiltinId::Proxy || is_evaluator(class)
                    }
                    None => true,
                }
            }
            _ => !self.folds_to_primitive(operand),
        }
    }

    /// Unlike may_read_this(), false for a value whose function is not written in this file.
    pub(super) fn is_function_reading_this(&self, value: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let mut value = hir.skip_type_assertions(value);
        for _ in 0..=MOST_VARIABLES_FOLLOWED {
            match hir[value].kind {
                ExprKind::Fn(function) => {
                    return hir[function].kind != FnKind::Arrow && self.reads_this(function);
                }
                ExprKind::Ident(_) => {}
                _ => return false,
            }
            let Binding::Symbol(name) = bound.binding(value) else {
                return false;
            };
            match *bound.symbol(name).decls {
                [Decl::Fn(function)] => return self.reads_this(function),
                [Decl::Var(pattern)] => match bound.pat_parent[pattern.idx()] {
                    PatParent::Var(declaration) if hir[declaration].init.is_some() => {
                        value = hir.skip_type_assertions(hir[declaration].init);
                    }
                    _ => return false,
                },
                _ => return false,
            }
        }
        false
    }

    fn is_stored_over_by_what_may_read_this(&self, member: ExprId, id: BuiltinId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        if self.input.dialect != SourceDialect::Program || !may_be_replaced_by_a_method(id) {
            return false;
        }
        let stored_to = self.outermost_assertion_of(member);
        match bound.parent_of_expr(stored_to) {
            Parent::Expr(store) => match hir[store].kind {
                ExprKind::Assign { op, target, value } if target == stored_to => {
                    // `process += x` stores what the operator makes, which is no function.
                    matches!(op, None | Some(BinOp::And | BinOp::Or | BinOp::Nullish))
                        && self.may_read_this(value)
                }
                _ => bound.is_write_only_access(hir, stored_to),
            },
            _ => bound.is_write_only_access(hir, stored_to),
        }
    }

    fn lays_what_may_read_this_over_member(
        &self,
        object: ExprId,
        name: Atom,
        descriptor: ExprId,
    ) -> bool {
        let hir = self.input.hir;
        let holder = self.value_of(object).or_else(|| self.held_value_of(object));
        let member = holder.and_then(|holder| self.find_named_member(holder, name));
        let ExprKind::Object(properties) = hir[hir.skip_type_assertions(descriptor)].kind else {
            return true;
        };
        self.input.dialect == SourceDialect::Program
            && member.is_some_and(|member| {
                let id = table::canonical_id(member.id);
                table::entry(id).scope == Scope::Realm || table::is_callable(id)
            })
            && properties.iter().any(|property| {
                let property = &hir[property];
                match property.key {
                    PropKey::Name(name) if name == known::value => {
                        self.may_read_this(property.value)
                    }
                    PropKey::Name(name) if name == known::get => {
                        self.may_answer_what_reads_this(property.value)
                    }
                    _ => false,
                }
            })
    }

    fn note_name_that_tests_may_lay_above(&mut self, id: BuiltinId, name: Atom) {
        if self.input.runs_tests
            && self.input.dialect == SourceDialect::Program
            && table::entry(table::canonical_id(id)).kind == BuiltinKind::Namespace
        {
            let noted = &mut self.output.names_asked_for_that_are_not_listed;
            noted.push((id, name));
        }
    }

    fn lists_member(&self, object: BuiltinId, name: Atom) -> bool {
        let name = self.input.names.get(name);
        name.is_some_and(|name| table::own_member(holder_of(object), name).is_some())
    }

    fn note_names_that_tests_may_lay_above(&mut self, id: BuiltinId, holders: &[ExprId]) {
        for &holder in holders {
            let Some(member) = self.find_member_of(holder) else {
                continue;
            };
            let hir = self.input.hir;
            let name = match hir.member_key(member) {
                Some((_, MemberKey::Name(name))) => name,
                Some((_, MemberKey::Computed(key))) => match self.find_constant_that_key_is(key) {
                    FoldedValue::Constant(Constant::String(name))
                    | FoldedValue::ConstantOutsideDeadZone(Constant::String(name))
                        if !self.lists_member(id, name) =>
                    {
                        name
                    }
                    _ => continue,
                },
                _ => continue,
            };
            if mentioned_id(self.state(member)).is_none() {
                self.note_name_that_tests_may_lay_above(id, name);
            }
        }
    }

    fn find_where_variable_holds_what_is_stored(&self, stored: ExprId) -> Vec<ExprId> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(assignment) = bound.parent_of_expr(self.outermost_assertion_of(stored))
        else {
            return Vec::new();
        };
        let ExprKind::Assign {
            op: None,
            target,
            value,
        } = hir[assignment].kind
        else {
            return Vec::new();
        };
        let Binding::Symbol(variable) = bound.binding(target) else {
            return Vec::new();
        };
        if !self.input.runs_tests || hir.skip_type_assertions(value) != stored {
            return Vec::new();
        }
        self.names_of(variable).chain([assignment]).collect()
    }

    pub(super) fn find_receiver_handed_to_operands(
        &self,
        function: ExprId,
        id: BuiltinId,
    ) -> Option<BuiltinId> {
        let hir = self.input.hir;
        if self.input.dialect != SourceDialect::Program {
            return None;
        }
        let entry = table::canonical_id(id);
        let listed = table::OPERANDS_CALLED_WITH_RECEIVER.iter();
        let last_called = listed.filter(|it| it.0 == entry).map(|it| it.1).max()? as usize;
        let MentionUse::Called(call) = self.classify_use(function) else {
            return None;
        };
        let (ExprKind::Call(operands), Some((receiver, _))) =
            (hir[call].kind, hir.member_key(function))
        else {
            return None;
        };
        let receiver = mentioned_id(self.state(hir.skip_type_assertions(receiver)))?;
        let is_called =
            |index: usize| table::OPERANDS_CALLED_WITH_RECEIVER.contains(&(entry, index as u32));
        let mut operands = hir
            .ids(hir[operands].args)
            .take(last_called + 1)
            .enumerate();
        let may_read_receiver = operands.any(|(index, operand)| {
            matches!(hir[operand].kind, ExprKind::Spread(_))
                || (is_called(index) && self.may_read_this(operand))
        });
        may_read_receiver.then_some(receiver)
    }

    pub(super) fn find_receiver_held_as_answer(
        &self,
        function: ExprId,
        id: BuiltinId,
    ) -> Option<BuiltinId> {
        let hir = self.input.hir;
        let (receiver, _) = hir.member_key(function)?;
        let receiver = mentioned_id(self.state(hir.skip_type_assertions(receiver)))?;
        if !table::ENTRIES_THAT_MAY_ANSWER_RECEIVER.contains(&table::canonical_id(id)) {
            return None;
        }
        let MentionUse::Called(call) = self.classify_use(function) else {
            return None;
        };
        let is_held =
            !self.is_answer_dropped(call) || self.is_handed_to_code_laid_above(call, receiver);
        is_held.then_some(receiver)
    }

    fn find_global_read_off(&self, this: ExprId) -> Option<BuiltinId> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let member = self.find_member_of(this)?;
        let (_, MemberKey::Name(name)) = hir.member_key(member)? else {
            return None;
        };
        if bound.is_write_only_access(hir, self.outermost_assertion_of(member)) {
            return None;
        }
        self.find_global(name).map(|global| global.id)
    }

    pub(super) fn find_global_out_of_sight_through(&self, this: ExprId) -> Option<BuiltinId> {
        if !self.may_be_global_object(this) {
            return None;
        }
        if matches!(self.input.hir[this].kind, ExprKind::Super) {
            return Some(BuiltinId::GlobalThis);
        }
        match self.classify_use(this) {
            MentionUse::Inspected | MentionUse::Called(_) => None,
            MentionUse::Holder => self.find_global_read_off(this),
            MentionUse::ReadByComputedKey
            | MentionUse::Aliased
            | MentionUse::Destructured(_)
            | MentionUse::Exposed => Some(BuiltinId::GlobalThis),
        }
    }

    pub(super) fn classify_mentions(&mut self) {
        if self.may_hold_made_require {
            for expr in self.evaluated_exprs() {
                self.classify_mention(expr);
            }
            return;
        }
        for index in 0..self.found_or_this.len() {
            let expr = self.found_or_this[index];
            self.classify_mention(expr);
        }
    }

    fn classify_mention(&mut self, expr: ExprId) {
        let state = match self.state(expr) {
            ExprState::Unresolved
                if matches!(self.input.hir[expr].kind, ExprKind::This | ExprKind::Super) =>
            {
                if let Some(global) = self.find_global_out_of_sight_through(expr) {
                    self.mention(global);
                    self.expose(global);
                }
                return;
            }
            ExprState::Unresolved => match self.find_made_require(expr) {
                Some(made) => ExprState::Held(made),
                None => return,
            },
            state => state,
        };
        if let ExprState::DynamicGlobal(path) = state {
            self.mention(path.id);
            self.expose(path.id);
            return;
        }
        if let ExprState::Intrinsic(Intrinsic::LinkedFunction(function)) = state {
            self.output.linked_functions.push(function);
            return;
        }
        let Some(id) = mentioned_id(state) else {
            return;
        };
        let makes_value =
            !matches!(state, ExprState::Held(_)) || self.input.hir.member_key(expr).is_some();
        if makes_value && self.is_called_with_other_texts(expr, id) {
            self.output.called_with_other_texts.push(id);
        } else if makes_value && self.is_only_called_without_other_code(expr) {
            self.output.called_without_other_code.push(id);
        } else if makes_value {
            self.output.mentioned.push(id);
        }
        if let Some(global) = self.find_global_handed_out(expr, id) {
            self.output.method_that_hands_out_global_object_may_come_out |=
                !is_event_handler_of_global_object(id);
            self.mention(global);
            self.expose(global);
        }
        if is_module_cache(id) {
            self.note_use_of_module_cache(expr);
        }
        if is_table_of_loaders(id) {
            self.note_use_of_table_of_loaders(expr);
        }
        if is_function_that_loader_calls(id) {
            self.note_use_of_function_that_loader_calls(expr);
        }
        let is_handed = self.is_handed_to_code_laid_above(expr, id);
        self.hand_to_code_laid_above(id, is_handed);
        self.output.inspects_prototype_chain_of_process |=
            self.is_asked_for_member_of_node_events(expr, id);
        if let Some(receiver) = self.find_receiver_handed_to_operands(expr, id) {
            self.expose(receiver);
        }
        if let Some(receiver) = self.find_receiver_held_as_answer(expr, id) {
            self.expose(receiver);
        }
        if self.is_stored_over_by_what_may_read_this(expr, id) {
            let holder = match self.input.hir.member_key(expr) {
                Some((holder, _)) => {
                    mentioned_id(self.state(self.input.hir.skip_type_assertions(holder)))
                }
                // `escape = reader` lays it on the global object, which may call it as a method. `saved = reader` stores into a variable alone, whatever it held.
                None if matches!(self.state(expr), ExprState::Builtin(_)) => table::entry(id)
                    .holder
                    .filter(|&holder| table::canonical_id(holder) == BuiltinId::GlobalThis),
                None => None,
            };
            if let Some(holder) = holder {
                self.expose(holder);
            }
        }
        self.mention_members_read_under_written_keys(expr);
        let mention_use = self.classify_use(expr);
        let changes_member = self.is_stored_to_member(expr)
            && !table::has_flag(table::canonical_id(id), BuiltinFlags::IS_GLOBAL_OBJECT);
        if matches!(mention_use, MentionUse::Exposed) || self.is_stored_to(expr) || changes_member {
            self.note_escaped_object(id);
        }
        match mention_use {
            MentionUse::Called(call) if self.is_import_site(call) => {}
            MentionUse::Called(call) if self.asks_for_symbol_that_host_ignores(call, id) => {}
            MentionUse::Called(call) => {
                self.output.called.push(id);
                if makes_require(id) && self.find_made_require(call).is_none() {
                    self.output.called.push(BuiltinId::ModuleRequire);
                }
            }
            as_written @ (MentionUse::Inspected | MentionUse::Exposed)
                if self.is_handed_to_hook_of_instanceof_alone(expr) =>
            {
                if matches!(as_written, MentionUse::Exposed) {
                    self.note_holder_of_loader_functions_out_of_sight(expr, id);
                }
                self.output.handed_to_hooks_of_instanceof.push(id);
            }
            MentionUse::Holder => self.note_names_that_tests_may_lay_above(id, &[expr]),
            MentionUse::Inspected => {
                if self.is_receiver(expr) {
                    self.output.receivers.push(table::canonical_id(id));
                }
                self.note_imported_replacements(expr, id);
                let holders = self.find_where_variable_holds_what_is_stored(expr);
                self.note_names_that_tests_may_lay_above(id, &holders);
            }
            MentionUse::Aliased => {
                self.output.aliases_global_object |=
                    table::has_flag(id, BuiltinFlags::IS_GLOBAL_OBJECT);
            }
            MentionUse::ReadByComputedKey => {
                self.note_names_that_tests_may_lay_above(id, &[expr]);
                self.note_holder_of_loader_functions_out_of_sight(expr, id);
                self.expose(id);
            }
            MentionUse::Exposed => {
                self.note_holder_of_loader_functions_out_of_sight(expr, id);
                self.expose_to_user(expr, id);
            }
            MentionUse::Destructured(pattern) => {
                match self.value_of(expr).or_else(|| self.held_value_of(expr)) {
                    Some(value) => self.destructure(value, pattern),
                    None => {
                        self.note_holder_of_loader_functions_out_of_sight(expr, id);
                        self.expose(id);
                    }
                }
            }
        }
    }

    fn is_stored_to_member(&self, object: ExprId) -> bool {
        let object = self.outermost_assertion_of(object);
        let Parent::Expr(member) = self.input.bound.parent_of_expr(object) else {
            return false;
        };
        let holder = self.input.hir.member_key(member).map(|read| read.0);
        holder == Some(object) && (self.is_stored_to(member) || self.is_deleted(member))
    }

    /// `Reflect.get(Bun, "ModuleGraph")`, `Object.getOwnPropertyDescriptor(Bun, "ModuleGraph")` and `Bun["Module" + "Graph"]` read
    /// the member that the key spells, as `Bun.ModuleGraph` does. A test run asks what its files mention to tell whether it stays
    /// in its compiled files, and what only goes out of sight there opens nothing.
    fn mention_members_read_under_written_keys(&mut self, holder: ExprId) {
        let hir = self.input.hir;
        let written = self.outermost_assertion_of(holder);
        let Parent::Expr(user) = self.input.bound.parent_of_expr(written) else {
            return;
        };
        let key = match (hir.member_key(user), self.find_call_taking_first(written)) {
            (Some((object, MemberKey::Computed(key))), _) if object == written => Some(key),
            (_, Some((_, call, function))) => {
                let readers = [
                    BuiltinId::ReflectGet,
                    BuiltinId::ReflectGetOwnPropertyDescriptor,
                    BuiltinId::ObjectGetOwnPropertyDescriptor,
                ];
                let reads_member = readers.map(table::canonical_id).contains(&function);
                (hir.ids(hir[call].args).nth(1)).filter(|_| reads_member)
            }
            _ => None,
        };
        let object = self.value_of(holder).or_else(|| self.held_value_of(holder));
        if let (Some(key), Some(object)) = (key, object) {
            self.mention_members_under_written_key(object, key);
        }
    }

    fn mention_members_under_written_key(&mut self, object: ResolvedValue, key: ExprId) {
        for name in self.find_names_written_as_key(key) {
            if let Some(member) = self.find_member(object, name) {
                self.mention(member.id);
            }
        }
    }

    fn find_call_taking_first(&self, operand: ExprId) -> Option<(ExprId, CallId, BuiltinId)> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(user) = bound.parent_of_expr(operand) else {
            return None;
        };
        let ExprKind::Call(call) = hir[user].kind else {
            return None;
        };
        if hir.ids(hir[call].args).next() != Some(operand) {
            return None;
        }
        let callee = hir.skip_type_assertions(hir[call].callee);
        let function = mentioned_id(self.state(callee))?;
        Some((user, call, table::canonical_id(function)))
    }

    fn is_answer_dropped(&self, call: ExprId) -> bool {
        matches!(self.classify_use(call), MentionUse::Inspected)
    }

    fn count_steps_up_where_only_looked_at(&self, value: ExprId) -> Option<u32> {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let is_of_bun = self.input.dialect == SourceDialect::Runtime;
        let mut most = 0;
        let mut pending: SmallVec<[(ExprId, u32); 4]> = smallvec![(value, 0)];
        while let Some((value, steps)) = pending.pop() {
            match self.classify_use(value) {
                MentionUse::Inspected => most = most.max(steps),
                MentionUse::Aliased => {
                    let Parent::VarInit(declaration) =
                        bound.parent_of_expr(self.outermost_assertion_of(value))
                    else {
                        return None;
                    };
                    let Binding::Symbol(holder) = bound.initialized_binding(hir[declaration].pat)
                    else {
                        return None;
                    };
                    most = most.max(steps);
                    pending.extend(self.names_of(holder).map(|read| (read, steps)));
                }
                MentionUse::Exposed => {
                    let operand = self.outermost_assertion_of(value);
                    match self.find_call_taking_first(operand)? {
                        (
                            answer,
                            _,
                            BuiltinId::ObjectGetPrototypeOf | BuiltinId::ReflectGetPrototypeOf,
                        ) => pending.push((answer, steps + 1)),
                        (_, _, BuiltinId::ReflectSetPrototypeOf) if is_of_bun => {
                            most = most.max(steps);
                        }
                        (answer, _, BuiltinId::ObjectSetPrototypeOf)
                            if is_of_bun && self.is_answer_dropped(answer) =>
                        {
                            most = most.max(steps);
                        }
                        _ => return None,
                    }
                }
                MentionUse::Holder
                | MentionUse::ReadByComputedKey
                | MentionUse::Called(_)
                | MentionUse::Destructured(_) => return None,
            }
        }
        Some(most)
    }

    fn hands_holder_to_nobody(&self, descriptor: ExprId) -> bool {
        let hir = self.input.hir;
        let ExprKind::Object(properties) = hir[hir.skip_type_assertions(descriptor)].kind else {
            return false;
        };
        properties.iter().all(|property| {
            let property = &hir[property];
            let PropKey::Name(name) = property.key else {
                return false;
            };
            let is_accessor = name == known::get || name == known::set;
            match property.kind {
                PropKind::Init if is_accessor => {
                    let function = hir.skip_type_assertions(property.value);
                    matches!(hir[function].kind, ExprKind::Fn(function) if hir[function].kind == FnKind::Arrow)
                }
                PropKind::Init | PropKind::Shorthand | PropKind::Method => !is_accessor,
                PropKind::Spread | PropKind::Getter | PropKind::Setter => false,
            }
        })
    }

    fn expose_to_user(&mut self, object: ExprId, id: BuiltinId) {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let operand = self.outermost_assertion_of(object);
        match bound.parent_of_expr(operand) {
            Parent::Expr(user) => {
                if let ExprKind::Binary {
                    op: BinOp::In,
                    left,
                    right,
                } = hir[user].kind
                    && right == operand
                {
                    return self.search_for(object, id, left);
                }
            }
            _ => {}
        }
        let Some((answer, call, function)) = self.find_call_taking_first(operand) else {
            return self.expose(id);
        };
        let climbs = matches!(
            function,
            BuiltinId::ObjectGetPrototypeOf | BuiltinId::ReflectGetPrototypeOf
        );
        if climbs && let Some(further) = self.count_steps_up_where_only_looked_at(answer) {
            self.output.inspects_prototype_chain_of_process |=
                further > 0 && self.stands_below_prototype_linked_anew(id);
            return;
        }
        let mut further = hir.ids(hir[call].args).skip(1);
        let (second, third) = (further.next(), further.next());
        match (function, second, third) {
            (BuiltinId::ReflectDefineProperty, Some(key), Some(descriptor))
                if self.hands_holder_to_nobody(descriptor)
                    && !self.defines_what_may_read_this_over_member(object, key, descriptor) =>
            {
                self.search_for(object, id, key);
            }
            (BuiltinId::ObjectDefineProperty, Some(key), Some(descriptor))
                if self.is_answer_dropped(answer)
                    && self.hands_holder_to_nobody(descriptor)
                    && !self.defines_what_may_read_this_over_member(object, key, descriptor) =>
            {
                self.output.global_object_may_be_looked_through |=
                    table::has_flag(id, BuiltinFlags::IS_GLOBAL_OBJECT);
                self.search_for(object, id, key);
            }
            (BuiltinId::ObjectDefineProperties, Some(descriptors), _)
                if self.is_answer_dropped(answer) =>
            {
                self.output.global_object_may_be_looked_through |=
                    table::has_flag(id, BuiltinFlags::IS_GLOBAL_OBJECT);
                self.search_for_keys_of(object, id, descriptors);
            }
            _ => self.expose(id),
        }
    }

    fn defines_what_may_read_this_over_member(
        &self,
        object: ExprId,
        key: ExprId,
        descriptor: ExprId,
    ) -> bool {
        let hir = self.input.hir;
        match hir[hir.skip_type_assertions(key)].kind {
            ExprKind::String(name) => {
                self.lays_what_may_read_this_over_member(object, name, descriptor)
            }
            _ => false,
        }
    }

    fn search_for(&mut self, object: ExprId, id: BuiltinId, key: ExprId) {
        let hir = self.input.hir;
        match hir[hir.skip_type_assertions(key)].kind {
            ExprKind::String(name)
                if !self.is_inherited_object_prototype_member(Some(id), name) =>
            {
                self.output.inspects_prototype_chain_of_process |=
                    self.is_inherited_from_node_events(id, name);
                self.mention_member(object, name);
            }
            _ => self.expose(id),
        }
    }

    fn search_for_keys_of(&mut self, object: ExprId, id: BuiltinId, descriptors: ExprId) {
        let hir = self.input.hir;
        let ExprKind::Object(properties) = hir[hir.skip_type_assertions(descriptors)].kind else {
            return self.expose(id);
        };
        let is_written_out = properties.iter().all(|property| {
            let property = &hir[property];
            matches!(property.key, PropKey::Name(name) if !self.is_inherited_object_prototype_member(Some(id), name)
                && !self.lays_what_may_read_this_over_member(object, name, property.value))
                && property.kind == PropKind::Init
                && self.hands_holder_to_nobody(property.value)
        });
        if !is_written_out {
            return self.expose(id);
        }
        for property in properties.iter() {
            if let PropKey::Name(name) = hir[property].key {
                self.mention_member(object, name);
            }
        }
    }

    fn mention_member(&mut self, object: ExprId, name: Atom) {
        let holder = self.value_of(object).or_else(|| self.held_value_of(object));
        if let Some(member) = holder.and_then(|holder| self.find_named_member(holder, name)) {
            self.mention(member.id);
        }
    }

    fn walks_lists_as_the_language_says(&self) -> bool {
        let input = self.input;
        let stays = |id: BuiltinId| {
            table::is_locked(id) && input.replaced.binary_search(&(id as u32)).is_err()
        };
        !input.runs_tests
            && stays(BuiltinId::ArrayPrototypeSymbolIterator)
            && stays(BuiltinId::ArrayIteratorPrototypeNext)
    }

    fn writes_other_text(&self, call: CallId, listed: &CallsForTexts) -> bool {
        let input = self.input;
        let hir = input.hir;
        let position = listed.argument as usize;
        let mut operands_up_to_it = hir.ids(hir[call].args).take(position + 1);
        if operands_up_to_it.any(|operand| matches!(hir[operand].kind, ExprKind::Spread(_))) {
            return false;
        }
        let Some(operand) = hir.ids(hir[call].args).nth(position) else {
            return false;
        };
        let operand = hir.skip_type_assertions(operand);
        let folded = input.decisions.constant(hir, operand);
        let known;
        let values = match &folded {
            FoldedValue::Constant(value) | FoldedValue::ConstantOutsideDeadZone(value) => {
                std::slice::from_ref(value)
            }
            FoldedValue::Unknown if self.walks_lists_as_the_language_says() => {
                known = self.known_set(operand);
                &known[..]
            }
            FoldedValue::Unknown => &[],
        };
        let is_other_text = |value: &Constant| match *value {
            Constant::String(text) => {
                let name = input.names.get(text);
                name.is_none_or(|name| !listed.texts.contains(&name))
            }
            Constant::Undefined
            | Constant::Null
            | Constant::Boolean(_)
            | Constant::Number(_)
            | Constant::BigInt(_) => false,
        };
        !values.is_empty() && values.iter().all(is_other_text)
    }

    pub(super) fn folds_to_primitive(&self, expr: ExprId) -> bool {
        matches!(
            self.input.decisions.constant(self.input.hir, expr),
            FoldedValue::Constant(_) | FoldedValue::ConstantOutsideDeadZone(_)
        )
    }

    fn writes_operand(&self, operand: Option<ExprId>, expected: WrittenOperand) -> bool {
        let hir = self.input.hir;
        let operand = operand.map(|operand| hir.skip_type_assertions(operand));
        let kind = operand.map(|operand| hir[operand].kind);
        if matches!(kind, Some(ExprKind::Spread(_))) {
            return false;
        }
        let folded = operand.map(|operand| self.input.decisions.constant(hir, operand));
        let written = match &folded {
            Some(FoldedValue::Constant(value) | FoldedValue::ConstantOutsideDeadZone(value)) => {
                Some(value)
            }
            _ => None,
        };
        match expected {
            WrittenOperand::Any | WrittenOperand::AnyFurther => true,
            WrittenOperand::Function => {
                matches!(kind, Some(ExprKind::Fn(function)) if hir[function].kind == FnKind::Arrow)
            }
            WrittenOperand::Integer {
                least,
                most,
                may_be_left_out,
            } => match (operand, written) {
                (None, _) => may_be_left_out,
                (_, Some(&Constant::Number(number))) => {
                    number.fract() == 0.0
                        && !(number == 0.0 && number.is_sign_negative())
                        && number >= least as f64
                        && number <= most as f64
                }
                _ => false,
            },
            WrittenOperand::PrimitivesFurther {
                null,
                boolean,
                number,
                string,
            } => match written {
                Some(Constant::Null) => null,
                Some(Constant::Boolean(_)) => boolean,
                Some(Constant::Number(_)) => number,
                Some(Constant::String(_)) => string,
                _ => false,
            },
        }
    }

    fn writes_operands(&self, call: CallId, expected: &[WrittenOperand]) -> bool {
        let hir = self.input.hir;
        let mut operands = hir.ids(hir[call].args);
        for &expected in expected {
            match expected {
                WrittenOperand::AnyFurther | WrittenOperand::PrimitivesFurther { .. } => {
                    return operands.all(|operand| self.writes_operand(Some(operand), expected));
                }
                _ if !self.writes_operand(operands.next(), expected) => return false,
                _ => {}
            }
        }
        operands.next().is_none()
    }

    pub(super) fn find_quiet_call(&self, call: ExprId) -> Option<&'static QuietCall> {
        let ExprKind::Call(operands) = self.input.hir[call].kind else {
            return None;
        };
        let id = mentioned_id(self.state(self.input.hir[operands].callee))?;
        let entry = table::entry(table::canonical_id(id));
        if self.input.dialect != SourceDialect::Program || !entry.calls_for_texts().is_empty() {
            return None;
        }
        let mut quiet = entry.calls_that_run_no_other_code().iter();
        quiet.find(|quiet| self.writes_operands(operands, quiet.operands))
    }

    pub(super) fn is_function_that_quiet_call_wants(&self, function: ExprId) -> bool {
        let hir = self.input.hir;
        let Parent::Expr(call) = self.input.bound.parent_of_expr(function) else {
            return false;
        };
        let (Some(quiet), ExprKind::Call(operands)) = (self.find_quiet_call(call), hir[call].kind)
        else {
            return false;
        };
        let position = hir.ids(hir[operands].args).position(|it| it == function);
        self.hands_on_no_object(call, quiet)
            && position.is_some_and(|at| quiet.operands.get(at) == Some(&WrittenOperand::Function))
    }

    pub(super) fn hands_on_no_object(&self, call: ExprId, quiet: &QuietCall) -> bool {
        if quiet.answers_primitive {
            return true;
        }
        match self.input.bound.parent_of_expr(call) {
            Parent::Stmt(_) => matches!(self.classify_use(call), MentionUse::Inspected),
            Parent::FnBody(function) => match self.input.bound.fns[function.idx()].owner {
                FnOwner::Expr(written) => self.is_function_that_quiet_call_wants(written),
                _ => false,
            },
            _ => false,
        }
    }

    fn is_only_called_without_other_code(&self, function: ExprId) -> bool {
        let MentionUse::Called(call) = self.classify_use(function) else {
            return false;
        };
        let quiet = self.find_quiet_call(call);
        quiet.is_some_and(|quiet| self.hands_on_no_object(call, quiet))
    }

    fn is_called_with_other_texts(&self, function: ExprId, id: BuiltinId) -> bool {
        let lists = table::entry(table::canonical_id(id)).calls_for_texts();
        if lists.is_empty() {
            return false;
        }
        let MentionUse::Called(call) = self.classify_use(function) else {
            return false;
        };
        let ExprKind::Call(operands) = self.input.hir[call].kind else {
            return false;
        };
        let is_answer_dropped = matches!(self.classify_use(call), MentionUse::Inspected);
        is_answer_dropped
            && lists
                .iter()
                .all(|listed| self.writes_other_text(operands, listed))
    }

    pub(super) fn is_taken_as_value(&self, read: ExprId) -> bool {
        let hir = self.input.hir;
        let object = hir.member_key(read).map(|(object, _)| hir[object].kind);
        match self.classify_use(read) {
            MentionUse::Called(_) if matches!(object, Some(ExprKind::Super)) => true,
            MentionUse::Inspected => false,
            MentionUse::Called(user) => match hir[user].kind {
                ExprKind::Call(call) | ExprKind::TaggedTemplate(call) => {
                    hir.skip_type_assertions(hir[call].callee) != read
                }
                _ => true,
            },
            _ => true,
        }
    }

    fn is_handed_to_what_hands_out_what_lies_under_keys(&self, holder: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(user) = bound.parent_of_expr(self.outermost_assertion_of(holder)) else {
            return false;
        };
        let ExprKind::Call(call) = hir[user].kind else {
            return false;
        };
        let callee = hir.skip_type_assertions(hir[call].callee);
        mentioned_id(self.state(callee)).is_some_and(|function| {
            table::ENTRIES_HANDING_OUT_WHAT_LIES_UNDER_KEYS.contains(&table::canonical_id(function))
        })
    }

    fn is_handed_to_nobody(&self, prototype: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(user) = bound.parent_of_expr(self.outermost_assertion_of(prototype))
        else {
            return false;
        };
        match hir[user].kind {
            ExprKind::Binary {
                op: BinOp::In,
                right,
                ..
            } => hir.skip_type_assertions(right) == prototype,
            ExprKind::Call(call) => {
                let first = hir.ids(hir[call].args).next();
                first.map(|first| hir.skip_type_assertions(first)) == Some(prototype)
                    && self.is_run_by_plain_call(user, BuiltinId::ObjectCreate)
            }
            _ => false,
        }
    }

    fn is_prototype_that_is_handed_on(&self, holder: ExprId, id: BuiltinId) -> bool {
        table::entry(table::canonical_id(id)).kind == BuiltinKind::Prototype
            && !self.is_handed_to_nobody(holder)
    }

    fn takes_method_that_hands_out_global_object_off(&self, holder: ExprId, id: BuiltinId) -> bool {
        match self.classify_use(holder) {
            MentionUse::Inspected | MentionUse::Called(_) | MentionUse::Aliased => false,
            MentionUse::Exposed
                if !self.is_prototype_that_is_handed_on(holder, id)
                    && !self.is_handed_to_what_hands_out_what_lies_under_keys(holder) =>
            {
                false
            }
            MentionUse::Holder => {
                let Parent::Expr(read) = self.input.bound.parent_of_expr(holder) else {
                    return false;
                };
                let Some((_, MemberKey::Name(name))) = self.input.hir.member_key(read) else {
                    return false;
                };
                let name = self.input.names.get(name);
                name.is_some_and(|name| finds_method_that_hands_out_global_object(id, Some(name)))
                    && self.is_taken_as_value(read)
            }
            MentionUse::ReadByComputedKey | MentionUse::Destructured(_) | MentionUse::Exposed => {
                finds_method_that_hands_out_global_object(id, None)
            }
        }
    }

    pub(super) fn find_global_handed_out(&self, expr: ExprId, id: BuiltinId) -> Option<BuiltinId> {
        let hands_it_out = self.input.dialect == SourceDialect::Program
            && (self.takes_method_that_hands_out_global_object_off(expr, id)
                || (hands_out_global_object(id)
                    && !self.listens_for_event_that_program_alone_dispatches(expr, id)));
        hands_it_out.then_some(BuiltinId::GlobalThis)
    }

    fn listens_for_event_that_program_alone_dispatches(
        &self,
        function: ExprId,
        id: BuiltinId,
    ) -> bool {
        let MentionUse::Called(call) = self.classify_use(function) else {
            return false;
        };
        let ExprKind::Call(operands) = self.input.hir[call].kind else {
            return false;
        };
        let hir = self.input.hir;
        let kind_of_event = hir.ids(hir[operands].args).next();
        let text = kind_of_event.and_then(|operand| self.constant_text(operand));
        adds_listener(id)
            && text.is_some_and(|text| {
                let text = self.input.atoms.bytes(text);
                !EVENTS_THAT_NATIVE_CODE_DISPATCHES_ON_GLOBAL_OBJECT.contains(&text)
            })
    }

    fn is_import_site(&self, call: ExprId) -> bool {
        let sites = [
            ImportSiteKind::Require(call),
            ImportSiteKind::ImportMetaRequire(call),
            ImportSiteKind::GetBuiltinModule(call),
        ];
        sites
            .into_iter()
            .any(|site| self.input.targets.has_site(site))
    }

    fn destructure(&mut self, holder: ResolvedValue, pattern: PatId) {
        let input = self.input;
        let mut work_stack: SmallVec<[(ResolvedValue, PatId); 4]> = SmallVec::new();
        work_stack.push((holder, pattern));
        while let Some((holder, pattern)) = work_stack.pop() {
            let PatKind::Object(props) = input.hir[pattern].kind else {
                continue;
            };
            for prop in props.iter() {
                let prop = &input.hir[prop];
                let PropKey::Name(name) = prop.key else {
                    if let PropKey::Computed(key) = prop.key {
                        self.mention_members_under_written_key(holder, key);
                    }
                    self.expose(holder.path.id);
                    continue;
                };
                if prop.is_rest {
                    self.expose(holder.path.id);
                    continue;
                }
                let is_handed = self.may_be_answered_by_accessor_above(holder.path.id, name);
                self.hand_to_code_laid_above(holder.path.id, is_handed);
                self.output.inspects_prototype_chain_of_process |=
                    self.is_inherited_from_node_events(holder.path.id, name);
                if self.is_inherited_object_prototype_member(Some(holder.path.id), name) {
                    self.expose(holder.path.id);
                }
                self.note_thread_global_in_pattern(holder.path.id, name, pattern);
                let Some(member) = self.find_named_member(holder, name) else {
                    self.note_name_that_tests_may_lay_above(holder.path.id, name);
                    continue;
                };
                self.mention(member.id);
                match input.hir[prop.value].kind {
                    PatKind::Ident(_) if self.is_local_alias(prop.value) => {}
                    PatKind::Ident(_) => self.expose(member.id),
                    PatKind::Array(_) => self.expose(member.id),
                    PatKind::Object(_) => {
                        work_stack.push((ResolvedValue::object(member), prop.value));
                    }
                    PatKind::Missing => {}
                }
            }
        }
    }
}
