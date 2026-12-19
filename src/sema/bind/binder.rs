use super::*;
use crate::atom::known;
use crate::util::number_repeated;
use bun_sort::SortByNumber;

mod runtime_hooks;

#[derive(Clone, Copy, PartialEq, Eq)]
enum LabelKind {
    /// `FlowFlagsBranchLabel`
    Branch,
    /// `FlowFlagsLoopLabel`
    Loop,
}

/// A link of an optional chain.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ChainLink {
    Continue,
    /// `?.` (`IsOptionalChainRoot`)
    Start,
}

/// A label while the file is being bound.
struct Label {
    /// Its antecedents.
    edges: smallvec::SmallVec<[FlowId; 4]>,
    /// No antecedent has a higher id.
    highest_edge: FlowId,
    /// How many of `edges`, from the first on, are in `Binder::edges_of_long_labels`.
    indexed_edges: u32,
    /// Its flow node, created once something follows it.
    node: FlowId,
    kind: LabelKind,
}

/// A scope's names, or a symbol's exports or members, while the file is being bound. Most tables
/// have only a few names, which are stored inline and searched linearly.
#[derive(Default)]
struct Table {
    few: SmallVec<[(Atom, SymbolId); Table::FEW]>,
    /// Replaces `few` once there are more than `Table::FEW` names.
    many: Option<Box<Names>>,
}

#[derive(Default)]
struct Names {
    entries: Vec<(Atom, SymbolId)>,
    slots: Vec<u32>,
}

impl Names {
    const FEWEST_SLOTS: usize = 32;
    const NO_ENTRY: u32 = u32::MAX;

    #[inline]
    fn first_slot(&self, name: Atom) -> usize {
        let hash = u64::from(name.0).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32;
        hash as usize & self.slots.len().wrapping_sub(1)
    }

    #[inline]
    fn get(&self, name: Atom) -> Option<&SymbolId> {
        let mut at = self.first_slot(name);
        loop {
            let entry = self.entries.get(*self.slots.get(at)? as usize)?;
            if entry.0 == name {
                return Some(&entry.1);
            }
            at = (at + 1) & (self.slots.len() - 1);
        }
    }

    fn insert(&mut self, name: Atom, symbol: SymbolId) -> Option<SymbolId> {
        if (self.entries.len() + 1) * 2 > self.slots.len() {
            self.grow();
        }
        let mut at = self.first_slot(name);
        loop {
            let Some(entry) = self.entries.get_mut(self.slots[at] as usize) else {
                self.slots[at] = self.entries.len() as u32;
                self.entries.push((name, symbol));
                return None;
            };
            if entry.0 == name {
                return Some(std::mem::replace(&mut entry.1, symbol));
            }
            at = (at + 1) & (self.slots.len() - 1);
        }
    }

    #[cold]
    #[inline(never)]
    fn grow(&mut self) {
        let slot_count = (self.slots.len() * 2).max(Names::FEWEST_SLOTS);
        self.slots.clear();
        self.slots.resize(slot_count, Names::NO_ENTRY);
        for index in 0..self.entries.len() {
            let mut at = self.first_slot(self.entries[index].0);
            while self.slots[at] != Names::NO_ENTRY {
                at = (at + 1) & (slot_count - 1);
            }
            self.slots[at] = index as u32;
        }
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.slots.clear();
    }
}

impl Table {
    const FEW: usize = 8;

    #[inline]
    fn get(&self, name: Atom) -> Option<&SymbolId> {
        match &self.many {
            None => (self.few.iter().find(|entry| entry.0 == name)).map(|entry| &entry.1),
            Some(many) => many.get(name),
        }
    }

    #[inline]
    fn contains_key(&self, name: Atom) -> bool {
        self.get(name).is_some()
    }

    /// Returns the symbol that the name mapped to before. `spare` has empty maps that kept their
    /// capacity.
    fn insert(&mut self, name: Atom, symbol: SymbolId, spare: &mut Vec<Names>) -> Option<SymbolId> {
        if let Some(many) = &mut self.many {
            return many.insert(name, symbol);
        }
        if let Some(entry) = self.few.iter_mut().find(|entry| entry.0 == name) {
            return Some(std::mem::replace(&mut entry.1, symbol));
        }
        if self.few.len() < Table::FEW {
            self.few.push((name, symbol));
            return None;
        }
        cold_path();
        let mut many = Box::new(spare.pop().unwrap_or_default());
        for entry in self.few.drain(..) {
            many.insert(entry.0, entry.1);
        }
        many.insert(name, symbol);
        self.many = Some(many);
        None
    }

    #[inline]
    fn insert_absent(&mut self, name: Atom, symbol: SymbolId, spare: &mut Vec<Names>) {
        if self.many.is_none() && self.few.len() < Table::FEW {
            self.few.push((name, symbol));
        } else {
            self.insert(name, symbol, spare);
        }
    }

    fn extend(
        &mut self,
        entries: impl IntoIterator<Item = (Atom, SymbolId)>,
        spare: &mut Vec<Names>,
    ) {
        for (name, symbol) in entries {
            self.insert(name, symbol, spare);
        }
    }

    #[inline]
    fn len(&self) -> usize {
        self.entries().len()
    }

    #[inline]
    fn entries(&self) -> &[(Atom, SymbolId)] {
        match &self.many {
            None => &self.few,
            Some(many) => &many.entries,
        }
    }

    /// In insertion order. A name that gets another symbol keeps its place.
    fn iter(&self) -> impl Iterator<Item = (&Atom, &SymbolId)> {
        self.entries().iter().map(|entry| (&entry.0, &entry.1))
    }
}

/// Set in the placeholder id of a label while the file is being bound. The remaining bits are its
/// index in `Binder::label_edges`.
const PENDING: u32 = 1 << 31;

/// `isReplaceableByMethod` of `declareSymbolEx`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum IsReplaceableByMethod {
    No,
    Yes,
}

/// `isComputedName` of `declareSymbolEx`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum IsComputedName {
    No,
    Yes,
}

/// Lists that one binder run leaves for the next run on the thread. They're empty but keep their
/// capacity.
#[derive(Default)]
pub(super) struct Buffers {
    pub(super) b: BoundBuilder,
    tables: Vec<Table>,
    spare_names: Vec<Names>,
    statement_lists: Vec<IdList<StmtId>>,
    idents: Vec<(ExprId, ScopeId)>,
    assigned: Vec<ExprId>,
    expando_assignments: Vec<(ExprId, ScopeId)>,
    containing_classes: Vec<ClassId>,
    returns: Vec<u32>,
    yields: Vec<u32>,
    label_edges: Vec<Label>,
}

thread_local! {
    /// A thread binds one file at a time and is done with it before it starts the next.
    static BUFFERS: std::cell::Cell<Option<Box<Buffers>>> = const { std::cell::Cell::new(None) };
}

pub(super) fn take_buffers() -> Box<Buffers> {
    BUFFERS.take().unwrap_or_default()
}

pub(super) fn return_buffers(buffers: Box<Buffers>) {
    BUFFERS.set(Some(buffers));
}

pub(super) fn replace_buffers(buffers: Option<Box<Buffers>>) -> Option<Box<Buffers>> {
    BUFFERS.replace(buffers)
}

#[inline]
fn fill<T: Clone + Send>(list: &mut Vec<T>, len: usize, value: T) {
    list.clear();
    if len != 0 {
        make_room(list, len, len);
        list.resize(len, value);
    }
}

/// For an empty list, which is about to get `likely` items and hardly more than `most`.
fn make_room<T: Send>(list: &mut Vec<T>, likely: usize, most: usize) {
    debug_assert!(list.is_empty());
    if list.capacity() < most {
        // To grow it would copy the whole block, which makes all of it resident.
        *list = Vec::new();
        list.reserve(most);
        crate::util::prefault(&mut list.spare_capacity_mut()[..likely]);
    }
}

fn has_decorated_statements(f: &File) -> bool {
    f.modifiers_of_stmts.iter().any(|of| {
        let mut modifiers = f.modifier_list(of.1).iter();
        modifiers.any(|modifier| matches!(modifier.kind, ModifierKind::Decorator(_)))
    })
}

fn has_repeated_name(names: &[Atom]) -> bool {
    for (index, name) in names.iter().enumerate() {
        for earlier in &names[..index] {
            if earlier == name {
                return true;
            }
        }
    }
    false
}

pub(super) struct Binder<'f, 's> {
    f: &'f File<'s>,
    options: BindOptions,
    atoms: &'f dyn crate::atom::Intern,
    /// `bind_below_defines`
    names_in_place: &'f [PathInPlace<'f>],
    b: BoundBuilder,
    tables: Vec<Table>,
    /// For `Table::insert`.
    spare_names: Vec<Names>,
    scope: ScopeId,
    /// The enclosing statement lists (file, namespaces, blocks), innermost last.
    statement_lists: Vec<IdList<StmtId>>,
    /// Identifiers to resolve once everything is declared.
    idents: Vec<(ExprId, ScopeId)>,
    /// Identifiers that are assigned to.
    assigned: Vec<ExprId>,

    /// `bindExpandoPropertyAssignment`: `a.b = c`, `a[b] = c` and, in JavaScript,
    /// `Object.defineProperty(a, "b", c)`, each with its enclosing scope.
    expando_assignments: Vec<(ExprId, ScopeId)>,

    flow: FlowId,
    /// `bindChildren`: the start of the statement, declaration or expression being bound is
    /// reachable. Its control flow effects are then recorded even if control becomes unreachable
    /// inside it, as in `x = (() => { throw e })()`.
    is_reached: bool,
    /// The nodes being bound are added to `unchecked_exprs` and `unchecked_types`.
    is_unchecked: bool,
    /// The nodes being bound are those of a JSDoc comment itself, not the reparser's clones of them. tsgo's binder
    /// never visits them, so they have no symbols and no locals.
    is_unbound: bool,
    /// Until the file is finished, `start` of a label's flow node identifies its entry here.
    label_edges: Vec<Label>,
    /// An index in `label_edges` and an antecedent of that label. See `Label::indexed_edges`.
    edges_of_long_labels: crate::util::FxHashSet<(usize, FlowId)>,
    private_names_of_classes: crate::util::FxHashSet<(ClassId, Atom)>,
    /// The symbol in `ambient_modules` for a container and a name.
    ambient_modules_by_name: FxHashMap<(ScopeId, Atom), SymbolId>,
    /// `FlowFlagsReferenced`, one bit per flow node.
    referenced: Vec<u64>,
    /// The start flow node for functions without a body, where no outer narrowing applies.
    start_of_signatures: FlowId,
    break_target: FlowId,
    continue_target: FlowId,
    return_target: FlowId,
    /// The scope that declares the `infer` type parameters of the `extends` type being visited.
    infer_scope: ScopeId,
    exception_target: FlowId,
    /// `hasFlowEffects`: an assignment or a transfer of control has occurred since this was last
    /// reset.
    has_flow_effects: bool,
    /// `inAssignmentPattern`: the node about to be bound is part of the left side of a
    /// destructuring assignment.
    in_assignment_pattern: bool,
    true_target: FlowId,
    false_target: FlowId,
    /// `currentNullishTarget`: where a nullish left operand goes, for the `??` or `??=` whose left
    /// operand is being bound.
    nullish_target: FlowId,
    /// `currentFalsyTarget`: where a left operand of that `??` or `??=` goes that is falsy but not
    /// nullish.
    falsy_target: FlowId,
    pre_switch: FlowId,
    /// The name, the targets of `break` and `continue` with that label, and whether either has been
    /// seen.
    labels: Vec<(Atom, FlowId, FlowId, bool)>,

    cur_fn: FnId,
    /// The class member whose type or initializer is being visited, with no function and no type
    /// literal in between.
    cur_member: MemberId,
    /// `thisContainer`, if it's a class member.
    this_member: MemberId,
    /// `thisContainer`, if it's an object literal's method or accessor.
    this_property: PropId,
    /// `GetContainingClass`, applied repeatedly to the node being bound. The innermost is the last.
    containing_classes: Vec<ClassId>,
    /// The node being bound is in a decorator of the last of `containing_classes` itself.
    is_in_class_decorator: bool,
    runtime_hooks: runtime_hooks::State,
    returns: Vec<u32>,
    yields: Vec<u32>,
    /// `seenThisKeyword`
    seen_this: bool,
    /// There is a `this` in the decorators or the computed name of the function about to be bound.
    this_in_name: bool,
    /// The flow node after the decorators and the computed name of the function about to be bound,
    /// or `NONE` if it has neither.
    flow_after_name: FlowId,
    /// `isResolvedByTypeAlias` for the type node about to be bound.
    by_alias: bool,
    /// Type literal nesting depth of the type being bound.
    type_literal_depth: u32,
    /// Same for conditional types.
    conditional_type_depth: u32,
    /// The nodes being bound are in the type arguments of an import type.
    is_in_import_type_arguments: bool,
    /// The function whose parameters are being visited, with no node in between that
    /// `requiresScopeChangeWorker` doesn't descend into.
    scope_change_of: FnId,
    /// `associatedDeclarationForContainingInitializerOrBindingName`, tracked during the descent, as
    /// its name. `NONE` if there's no such declaration, or under `withinDeferredContext`.
    associated_declaration: PatId,
    /// Indexed by `ModuleId`. See `Binder::module_instance_state`.
    instance_states: Vec<InstanceState>,
    /// See `Binder::answer_along_chain`.
    chain_answers: std::cell::RefCell<Vec<u8>>,
    has_chain_answers: std::cell::Cell<bool>,
    has_decorated_statements: bool,
    /// For `Bound::has_signature_that_names_a_local`. `resolve` sets it.
    has_signature_that_names_a_local: std::cell::Cell<bool>,
    stack_check: bun_core::StackCheck,
}

/// What's known so far about a module's `ModuleInstanceState`.
#[derive(Copy, Clone)]
enum InstanceState {
    Unknown,
    /// It's being computed further up the stack.
    InProgress,
    Known(ModuleInstanceState),
}

/// The state of one top-level `Binder::module_instance_state` query.
struct InstanceStates {
    /// Indexed by `ModuleId`.
    by_module: Vec<InstanceState>,
    /// The modules whose state this query computed.
    answered: Vec<ModuleId>,
    /// The query reached a module that was `InProgress`.
    reached_in_progress: bool,
    ran_out_of_stack: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Jump {
    Break,
    Continue,
}

impl<'f, 's> Binder<'f, 's> {
    pub(super) fn run(
        f: &'f File<'s>,
        options: BindOptions,
        atoms: &'f dyn crate::atom::Intern,
    ) -> BoundBuilder {
        Self::run_in(f, options, &[], atoms, &mut Buffers::default())
    }

    pub(super) fn run_in(
        f: &'f File<'s>,
        options: BindOptions,
        names_in_place: &'f [PathInPlace<'f>],
        atoms: &'f dyn crate::atom::Intern,
        buffers: &mut Buffers,
    ) -> BoundBuilder {
        buffers.b.clear();
        let mut this = Self {
            f,
            options,
            atoms,
            names_in_place,
            b: std::mem::take(&mut buffers.b),
            tables: std::mem::take(&mut buffers.tables),
            spare_names: std::mem::take(&mut buffers.spare_names),
            scope: ScopeId::NONE,
            statement_lists: std::mem::take(&mut buffers.statement_lists),
            idents: std::mem::take(&mut buffers.idents),
            assigned: std::mem::take(&mut buffers.assigned),
            expando_assignments: std::mem::take(&mut buffers.expando_assignments),
            flow: UNREACHABLE,
            is_reached: false,
            is_unchecked: false,
            is_unbound: false,
            label_edges: std::mem::take(&mut buffers.label_edges),
            edges_of_long_labels: Default::default(),
            private_names_of_classes: Default::default(),
            ambient_modules_by_name: Default::default(),
            referenced: Vec::new(),

            start_of_signatures: FlowId::NONE,
            break_target: FlowId::NONE,
            continue_target: FlowId::NONE,
            return_target: FlowId::NONE,
            infer_scope: ScopeId::NONE,
            exception_target: FlowId::NONE,
            has_flow_effects: false,
            in_assignment_pattern: false,
            true_target: FlowId::NONE,
            false_target: FlowId::NONE,
            nullish_target: FlowId::NONE,
            falsy_target: FlowId::NONE,
            pre_switch: UNREACHABLE,
            labels: Vec::new(),
            cur_fn: FnId::NONE,
            cur_member: MemberId::NONE,
            this_member: MemberId::NONE,
            this_property: PropId::NONE,
            containing_classes: std::mem::take(&mut buffers.containing_classes),
            is_in_class_decorator: false,
            runtime_hooks: Default::default(),
            returns: std::mem::take(&mut buffers.returns),
            yields: std::mem::take(&mut buffers.yields),
            seen_this: false,
            this_in_name: false,
            flow_after_name: FlowId::NONE,
            by_alias: false,
            type_literal_depth: 0,
            conditional_type_depth: 0,
            is_in_import_type_arguments: false,
            scope_change_of: FnId::NONE,
            associated_declaration: PatId::NONE,
            instance_states: Vec::new(),
            chain_answers: Default::default(),
            has_chain_answers: Default::default(),
            has_decorated_statements: has_decorated_statements(f),
            has_signature_that_names_a_local: Default::default(),
            // Same limit as the parser. The checker walks whatever gets bound, and its time can be
            // quadratic or cubic in the depth.
            stack_check: bun_core::StackCheck::init()
                .with_at_most(bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize),
        };
        let b = &mut this.b;
        fill(&mut b.expr_symbol, f.exprs.len(), SymbolId::NONE);
        fill(&mut b.expr_parent, f.exprs.len(), PackedParent::default());
        fill(&mut b.expr_flow, f.exprs.len(), UNREACHABLE);
        fill(&mut b.context_sensitive, f.exprs.len().div_ceil(64), 0);
        fill(&mut b.stmt_parent, f.stmts.len(), PackedParent::default());
        fill(&mut b.stmt_scope, f.stmts.len(), ScopeId::NONE);
        fill(&mut b.stmt_flow, f.stmts.len(), UNREACHABLE);
        fill(&mut b.case_fallthrough, f.cases.len(), FlowId::NONE);
        fill(&mut b.type_scope, f.types.len(), ScopeId::NONE);
        fill(&mut b.type_by_alias, f.types.len(), false);
        fill(&mut b.pat_parent, f.pats.len(), PatParent::None);
        fill(&mut b.pat_symbol, f.pats.len(), SymbolId::NONE);
        fill(&mut b.prop_owner, f.props.len(), ExprId::NONE);
        fill(&mut b.member_owner, f.members.len(), MemberOwner::None);
        fill(&mut b.member_symbol, f.members.len(), SymbolId::NONE);
        fill(&mut b.member_scope, f.members.len(), ScopeId::NONE);
        fill(&mut b.param_fn, f.params.len(), FnId::NONE);
        fill(
            &mut b.type_param_symbol,
            f.type_params.len(),
            SymbolId::NONE,
        );
        fill(&mut b.type_param_scope, f.type_params.len(), ScopeId::NONE);
        fill(&mut b.fns, f.fns.len(), parents::NO_FUNCTION);
        fill(&mut b.requires_scope_change, f.fns.len(), false);
        fill(&mut b.fn_symbol, f.fns.len(), SymbolId::NONE);
        fill(&mut b.class_symbol, f.classes.len(), SymbolId::NONE);
        fill(
            &mut b.class_owner,
            f.classes.len(),
            ClassOwner::Stmt(StmtId::NONE),
        );
        fill(&mut b.class_scope, f.classes.len(), ScopeId::NONE);
        fill(&mut b.interface_symbol, f.interfaces.len(), SymbolId::NONE);
        fill(&mut b.interface_scope, f.interfaces.len(), ScopeId::NONE);
        fill(&mut b.interface_contains_this, f.interfaces.len(), false);
        fill(&mut b.enum_scope, f.enums.len(), ScopeId::NONE);
        fill(&mut b.module_scope, f.modules.len(), ScopeId::NONE);
        fill(&mut b.alias_symbol, f.aliases.len(), SymbolId::NONE);
        fill(&mut b.alias_scope, f.aliases.len(), ScopeId::NONE);
        fill(&mut b.enum_symbol, f.enums.len(), SymbolId::NONE);
        fill(
            &mut b.enum_member_symbol,
            f.enum_members.len(),
            SymbolId::NONE,
        );
        fill(&mut b.enum_member_owner, f.enum_members.len(), EnumId::NONE);
        fill(&mut b.module_symbol, f.modules.len(), SymbolId::NONE);
        fill(
            &mut b.module_instance_state,
            f.modules.len(),
            ModuleInstanceState::NonInstantiated,
        );
        fill(&mut b.var_stmt, f.var_decls.len(), StmtId::NONE);
        fill(&mut b.case_stmt, f.cases.len(), StmtId::NONE);
        fill(&mut b.import_scope, f.imports.len(), ScopeId::NONE);
        fill(
            &mut b.import_equals_scope,
            f.import_equals.len(),
            ScopeId::NONE,
        );
        fill(&mut b.export_scope, f.exports.len(), ScopeId::NONE);
        let named = f.members.len() + f.pats.len() + f.type_params.len() + f.enum_members.len();
        let more = f.fns.len() + f.stmts.len() + f.props.len();
        make_room(&mut b.symbols, named, named + more);
        make_room(&mut b.scopes, f.fns.len(), more);
        make_room(&mut this.tables, f.fns.len(), more);
        // The rest are empty and keep their capacity.
        b.flow.push(Flow::Unreachable);
        this.file();
        if this.b.ran_out_of_stack {
            return BoundBuilder {
                ran_out_of_stack: true,
                ..Default::default()
            };
        }
        this.finish();
        for table in &mut this.tables {
            if let Some(mut names) = table.many.take() {
                names.clear();
                this.spare_names.push(*names);
            }
        }
        this.tables.clear();
        this.statement_lists.clear();
        this.idents.clear();
        this.assigned.clear();
        this.expando_assignments.clear();
        this.containing_classes.clear();
        this.returns.clear();
        this.yields.clear();
        this.label_edges.clear();
        buffers.tables = this.tables;
        buffers.spare_names = this.spare_names;
        buffers.statement_lists = this.statement_lists;
        buffers.idents = this.idents;
        buffers.assigned = this.assigned;
        buffers.expando_assignments = this.expando_assignments;
        buffers.containing_classes = this.containing_classes;
        buffers.returns = this.returns;
        buffers.yields = this.yields;
        buffers.label_edges = this.label_edges;
        this.b
    }

    /// True if the HIR is too deep to bind on this thread's stack. Every recursive path of the
    /// binder passes through `stmt`, `pat`, `ty` or `expr`.
    #[inline]
    fn is_out_of_stack(&mut self) -> bool {
        if self.stack_check.is_safe_to_recurse() {
            return false;
        }
        cold_path();
        self.b.ran_out_of_stack = true;
        true
    }

    // ───────────────────────────── symbols and scopes ─────────────────────────────

    fn new_table(&mut self) -> TableId {
        self.tables.push(Table::default());
        TableId(self.tables.len() as u32 - 1)
    }

    /// `GetExports`
    fn get_exports(&mut self, symbol: SymbolId) -> TableId {
        if self.b.symbols[symbol.idx()].exports.is_none() {
            self.b.symbols[symbol.idx()].exports = self.new_table();
        }
        self.b.symbols[symbol.idx()].exports
    }

    /// `GetMembers`
    fn get_members(&mut self, symbol: SymbolId) -> TableId {
        if self.b.symbols[symbol.idx()].members.is_none() {
            self.b.symbols[symbol.idx()].members = self.new_table();
        }
        self.b.symbols[symbol.idx()].members
    }

    /// `newSymbol`
    fn new_symbol(&mut self, flags: SymFlags, name: Atom) -> SymbolId {
        self.b.symbols.push(GrowingSymbol {
            name,
            flags,
            decls: GrowingDecls::None,
            value_declaration: u32::MAX,
            parent: SymbolId::NONE,
            exports: TableId::NONE,
            members: TableId::NONE,
            export_symbol: SymbolId::NONE,
        });
        SymbolId(self.b.symbols.len() as u32 - 1)
    }

    /// `addDeclarationToSymbol`
    fn add_declaration_to_symbol(&mut self, symbol: SymbolId, decl: Decl, includes: SymFlags) {
        let b = &mut self.b;
        let there = &mut b.symbols[symbol.idx()];
        there.flags |= includes;
        if matches!(there.decls, GrowingDecls::None) {
            there.decls = GrowingDecls::One(decl);
        } else {
            there.decls.push(decl);
        }
        if includes.intersects(SymFlags::VALUE) {
            Self::set_value_declaration(there);
        }
        match decl {
            Decl::Var(it) | Decl::Param(it) | Decl::Require(it) => b.pat_symbol[it.idx()] = symbol,
            Decl::Fn(it) => b.fn_symbol[it.idx()] = symbol,
            Decl::Class(it) => b.class_symbol[it.idx()] = symbol,
            Decl::Interface(it) => b.interface_symbol[it.idx()] = symbol,
            Decl::Alias(it) => b.alias_symbol[it.idx()] = symbol,
            Decl::Enum(it) => b.enum_symbol[it.idx()] = symbol,
            Decl::EnumMember(it) => b.enum_member_symbol[it.idx()] = symbol,
            Decl::Module(it) => b.module_symbol[it.idx()] = symbol,
            Decl::TypeParam(it) => b.type_param_symbol[it.idx()] = symbol,
            Decl::Expando(it) | Decl::ObjectLiteral(it) | Decl::ThisProperty(it) => {
                b.expr_symbol[it.idx()] = symbol;
            }
            Decl::Member(it) => b.member_symbol[it.idx()] = symbol,
            Decl::ParameterProperty(_) | Decl::Property(_) => {
                b.property_symbol.insert(decl, symbol);
            }
            _ => {}
        }
    }

    /// `SetValueDeclaration(symbol, node)` for the declaration that was just added.
    fn set_value_declaration(symbol: &mut GrowingSymbol) {
        let last = symbol.decls.len() - 1;
        let node = symbol.decls[last];
        let value_declaration = symbol.decls.get(symbol.value_declaration as usize);
        if value_declaration.is_none_or(|&it| replaces_value_declaration(Some(it), node)) {
            symbol.value_declaration = last as u32;
        }
    }

    /// `bindAnonymousDeclaration`
    fn bind_anonymous_declaration(&mut self, decl: Decl, flags: SymFlags, name: Atom) -> SymbolId {
        let symbol = self.new_symbol(flags, name);
        self.add_declaration_to_symbol(symbol, decl, flags);
        symbol
    }

    /// `getDeclarationName`. Returns `NONE` for `HasDynamicName`.
    fn get_declaration_name(&self, decl: Decl) -> Atom {
        let f = self.f;
        let name = match decl {
            Decl::Var(it) | Decl::Param(it) | Decl::Require(it) => match f[it].kind {
                PatKind::Ident(name) => name,
                _ => Atom::NONE,
            },
            Decl::ParameterProperty(it) => match f[f[it].pat].kind {
                PatKind::Ident(name) => name,
                _ => Atom::NONE,
            },
            Decl::Member(it) => match f[it].kind {
                MemberKind::Constructor => known::constructor_declaration,
                MemberKind::CallSignature => known::call_signature,
                MemberKind::ConstructSignature => known::construct_signature,
                MemberKind::IndexSignature => known::index_signature,
                _ => self.name_of_property_name(f[it].key),
            },
            Decl::Property(it) => self.name_of_property_name(f[it].key),
            // `parseFunctionDeclaration`: a missing name is an identifier with empty text, unless
            // the name may be omitted.
            Decl::Fn(it) if f[it].name.is_none() && !f[it].flags.contains(Flags::DEFAULT) => {
                known::empty
            }
            Decl::Fn(it) => f[it].name,
            Decl::Class(it) => f[it].name,
            Decl::Interface(it) => f[it].name,
            Decl::Alias(it) => f[it].name,
            Decl::Enum(it) => f[it].name,
            Decl::EnumMember(it)
                if is_private_name_at(f, f[it].pos) && self.containing_class().is_some() =>
            {
                self.name_of_property_name(PropKey::Private(f[it].name))
            }
            // Neither `#a` outside a class nor `1n` is a name.
            Decl::EnumMember(it)
                if is_private_name_at(f, f[it].pos) || is_bigint_literal_at(f, f[it].pos) =>
            {
                known::missing
            }
            Decl::EnumMember(it) => return f[it].name,
            Decl::Module(it) => match f[it].name {
                ModuleName::String(name) if name.is_some() => {
                    let quote = &b"\""[..];
                    self.atoms
                        .intern(&[quote, self.atoms.bytes(name), quote].concat())
                }
                ModuleName::Ident(name) | ModuleName::String(name) => name,
                ModuleName::Global => known::global_augmentation,
            },
            Decl::TypeParam(it) => f[it].name,
            Decl::ImportDefault(it) => f[it].default,
            Decl::ImportNamespace(it) => f[it].namespace,
            Decl::ImportSpec(it) => f[it].local,
            Decl::ImportEquals(it) => f[it].name,
            Decl::ExportSpec(it) => f[it].exported,
            Decl::ExportStarAs(it) | Decl::ExportExpr(it) | Decl::UmdGlobal(it) => match f[it].kind
            {
                StmtKind::ExportStar { alias, .. } => alias,
                StmtKind::ExportAsNamespace(name) => name,
                StmtKind::ExportDefault(_) => known::default,
                _ => known::export_equals,
            },
            Decl::ModuleExports(_) => known::export_equals,
            // `GetElementOrPropertyAccessName`
            Decl::ExportsProperty(e) | Decl::Expando(e) | Decl::ThisProperty(e) => {
                return match (f[e].kind, define_property_call(f, e)) {
                    (ExprKind::Assign { target, .. }, _) => match f.checked_kind(target) {
                        ExprKind::Dot { name, .. } => name,
                        ExprKind::Index { index, .. } => self.literal_name(index),
                        _ => Atom::NONE,
                    },
                    (_, Some((_, key))) => self.literal_name(key),
                    _ => Atom::NONE,
                };
            }
            Decl::File | Decl::ObjectLiteral(_) | Decl::CommonJsVariable | Decl::TypeLiteral(_) => {
                Atom::NONE
            }
        };
        if name.is_some() { name } else { known::missing }
    }

    /// `GetContainingClass` for the declaration being bound.
    fn containing_class(&self) -> ClassId {
        self.containing_classes
            .last()
            .copied()
            .unwrap_or(ClassId::NONE)
    }

    /// Records `decl`, which isn't declared by a class, if its name `key` is an `#x`.
    fn note_private_name(&mut self, decl: Decl, key: PropKey) {
        if let PropKey::Private(_) = key {
            let class = self.containing_class();
            self.note_symbol_id_of_class(class);
            if class.is_some() {
                self.b
                    .private_names_outside_class_bodies
                    .push((decl, class));
            }
        }
    }

    /// `getDeclarationName` calls `GetSymbolId(containingClass.Symbol())` if `decl`'s name is an
    /// `#x`, and a symbol gets its id on the first call. This records that call. An object literal
    /// member is recorded by `note_private_name` instead, in its turn among the literal's children.
    fn note_class_of_private_name(&mut self, decl: Decl) {
        let f = self.f;
        let is_private = match decl {
            Decl::Member(it) => matches!(f[it].key, PropKey::Private(_)),
            Decl::EnumMember(it) => {
                cold_path();
                is_private_name_at(f, f[it].pos)
            }
            _ => false,
        };
        if is_private {
            let class = self.containing_class();
            self.note_symbol_id_of_class(class);
        }
    }

    /// `GetSymbolId` for `class`'s symbol. Only the first call assigns an id.
    fn note_symbol_id_of_class(&mut self, class: ClassId) {
        if class.is_some() && !self.b.classes_of_private_names.contains(&class) {
            self.b.classes_of_private_names.push(class);
        }
    }

    /// `getDeclarationName` for a member's name. Returns `known::computed` for `HasDynamicName`.
    fn name_of_property_name(&self, key: PropKey) -> Atom {
        match key {
            PropKey::Name(name) => name,
            // `GetSymbolNameForPrivateIdentifier`: `#a` isn't `"#a"`.
            PropKey::Private(name) => {
                let text = [&b"\xFE"[..], self.atoms.bytes(name)].concat();
                self.atoms.intern(&text)
            }
            // `IsSignedNumericLiteral`: `TokenToString(operator) + operand.Text()`
            PropKey::Computed(e) => match self.f[e].kind {
                ExprKind::Unary { op, operand } if is_signed_numeric_literal(self.f, e) => {
                    let sign: &[u8] = if op == UnOp::Plus { b"+" } else { b"-" };
                    let text = [sign, self.atoms.bytes(self.literal_name(operand))].concat();
                    self.atoms.intern(&text)
                }
                _ => known::computed,
            },
            PropKey::None => Atom::NONE,
        }
    }

    /// `declareSymbol`
    fn declare_symbol(
        &mut self,
        table: TableId,
        parent: SymbolId,
        decl: Decl,
        includes: SymFlags,
        excludes: SymFlags,
    ) -> SymbolId {
        self.declare_symbol_ex(
            table,
            parent,
            decl,
            includes,
            excludes,
            IsReplaceableByMethod::No,
            IsComputedName::No,
        )
    }

    /// `declareSymbolEx`: the declarations of one name in one table merge into one symbol if
    /// they're compatible. A conflicting declaration gets its own symbol, which can't be reached by
    /// name. So does a declaration with a dynamic name (`bindPropertyOrMethodOrAccessor`,
    /// `HasDynamicName`). With `is_computed_name`, TypeScript has one `__computed` symbol in the
    /// table for all of them. Here each gets its own symbol outside any table, because
    /// `Checker::declarations_of_property` identifies a late-bound symbol by its first
    /// declaration's symbol. `Bound::computed_symbols` lists them by table.
    fn declare_symbol_ex(
        &mut self,
        table: TableId,
        parent: SymbolId,
        decl: Decl,
        includes: SymFlags,
        excludes: SymFlags,
        is_replaceable_by_method: IsReplaceableByMethod,
        is_computed_name: IsComputedName,
    ) -> SymbolId {
        let is_replaceable_by_method = is_replaceable_by_method == IsReplaceableByMethod::Yes;
        // "The exported symbol for an export default function/class node is always named "default""
        let name = if is_computed_name == IsComputedName::Yes {
            known::computed
        } else if parent.is_some() && self.b.modifier_flags(self.f, decl).contains(Flags::DEFAULT) {
            known::default
        } else if let Decl::Var(it) | Decl::Param(it) | Decl::Require(it) = decl
            && let PatKind::Ident(name) = self.f[it].kind
            && name.is_some()
        {
            name
        } else {
            self.note_class_of_private_name(decl);
            self.get_declaration_name(decl)
        };
        // `InternalSymbolNameMissing`, `HasDynamicName`
        let is_in_no_table = name.is_none() || name == known::missing || name == known::computed;
        let existing = self.tables[table.idx()].get(name).copied();
        let existing = existing.filter(|_| !is_in_no_table);
        let replaceable = SymFlags::REPLACEABLE_BY_METHOD;
        let symbol = match existing {
            None => {
                let symbol = self.new_symbol(SymFlags::empty(), name);
                if !is_in_no_table {
                    self.tables[table.idx()].insert_absent(name, symbol, &mut self.spare_names);
                }
                if is_replaceable_by_method {
                    cold_path();
                    self.b.symbols[symbol.idx()].flags |= replaceable;
                }
                symbol
            }
            Some(existing) => {
                let there = self.b.symbols[existing.idx()].flags;
                // "A symbol already exists, so don't add this as a declaration."
                if is_replaceable_by_method && !there.contains(replaceable) {
                    return existing;
                }
                let (variable, assignment) = (SymFlags::VARIABLE, SymFlags::ASSIGNMENT);
                if !there.intersects(excludes) {
                    existing
                } else if there.contains(replaceable) {
                    // "Javascript constructor-declared symbols can be discarded in favor of prototype symbols like methods."
                    let symbol = self.new_symbol(SymFlags::empty(), name);
                    self.tables[table.idx()].insert(name, symbol, &mut self.spare_names);
                    symbol
                } else if includes.intersects(variable) && there.contains(assignment)
                    || includes.contains(assignment) && there.intersects(variable)
                {
                    // "Assignment declarations are allowed to merge with variables, no matter what other flags they have."
                    existing
                } else {
                    self.report_redeclaration(existing, includes, decl);
                    // "we mark the symbol as a full accessor such that all subsequent declarations are considered conflicting"
                    let accessor = SymFlags::ACCESSOR;
                    if there.intersects(accessor) && there & accessor != includes & accessor {
                        self.b.symbols[existing.idx()].flags |= accessor;
                    }
                    self.new_symbol(SymFlags::empty(), name)
                }
            }
        };
        if is_computed_name == IsComputedName::Yes {
            cold_path();
            self.b.computed_symbols.push((table, symbol));
        }
        self.add_declaration_to_symbol(symbol, decl, includes);
        let there = &mut self.b.symbols[symbol.idx()];
        // A symbol with any declaration other than `export { a as b }` is in scope.
        if existing == Some(symbol) {
            cold_path();
            there.flags.remove(SymFlags::EXPORT_ONLY);
        }
        if there.parent.is_none() {
            there.parent = parent;
        }
        symbol
    }

    /// `declareSymbolEx`, where `symbol.Flags&excludes != 0`: "Report errors every position with duplicate declaration. Report errors
    /// on previous encountered declarations".
    fn report_redeclaration(&mut self, symbol: SymbolId, includes: SymFlags, decl: Decl) {
        let there = &self.b.symbols[symbol.idx()];
        let f = self.f;
        // `isDefaultExport`, or an `ExportAssignment` that isn't `export =`
        let is_default_export = self.b.modifier_flags(self.f, decl).contains(Flags::DEFAULT)
            || match decl {
                Decl::ExportSpec(it) => f[it].exported == known::default,
                Decl::ExportExpr(it) => matches!(f[it].kind, StmtKind::ExportDefault(_)),
                Decl::Member(it) => f.find_modifier(f[it].modifiers, Flags::DEFAULT).is_some(),
                _ => false,
            };
        let code = if is_default_export {
            2528
        } else if (there.flags | includes).intersects(SymFlags::ENUM) {
            2567
        } else if there.flags.contains(SymFlags::BLOCK_SCOPED_VARIABLE) {
            2451
        } else {
            2300
        };
        let count = there.decls.len() as u32;
        self.b.redeclarations.push(Redeclaration {
            symbol,
            count,
            decl,
            code,
        });
    }

    fn push_scope(&mut self, kind: ScopeKind, symbol: SymbolId) -> ScopeId {
        let locals = self.new_table();
        self.b.scopes.push(Scope {
            parent: self.scope,
            kind,
            locals,
            symbol,
            is_export_context: false,
        });
        self.scope = ScopeId(self.b.scopes.len() as u32 - 1);
        self.scope
    }

    fn pop_scope(&mut self) {
        self.scope = self.b.scopes[self.scope.idx()].parent;
    }

    /// `declareModuleMember`: "Exported module members are given 2 symbols: A local symbol that is
    /// classified with an ExportValue flag, and an associated export symbol with all the correct
    /// flags set on it." Returns `node.Symbol`, which is the export symbol.
    fn declare_module_member(
        &mut self,
        container: ScopeId,
        decl: Decl,
        includes: SymFlags,
        excludes: SymFlags,
    ) -> SymbolId {
        let s = &self.b.scopes[container.idx()];
        let (locals, symbol, flags) = (s.locals, s.symbol, self.b.modifier_flags(self.f, decl));
        // `IsImplicitlyExportedJSDocDeclaration`
        let has_export_modifier = flags.contains(Flags::EXPORT)
            || flags.contains(Flags::REPARSED)
                && matches!(s.kind, ScopeKind::File)
                && matches!(decl, Decl::Alias(_) | Decl::Module(_));
        let is_alias = includes.contains(SymFlags::ALIAS);
        let is_exported = match decl {
            Decl::ExportSpec(_) => true,
            Decl::ImportEquals(_) => has_export_modifier,
            // `IsAmbientModule`
            Decl::Module(m) if !matches!(self.f[m].name, ModuleName::Ident(_)) => false,
            _ => !is_alias && (has_export_modifier || s.is_export_context),
        };
        if !is_exported {
            return self.declare_symbol(locals, SymbolId::NONE, decl, includes, excludes);
        }
        let exports = self.b.symbols[symbol.idx()].exports;
        // "No local symbol for an unnamed default!"
        let is_unnamed_default =
            flags.contains(Flags::DEFAULT) && self.get_declaration_name(decl) == known::missing;
        if is_alias || is_unnamed_default {
            return self.declare_symbol(exports, symbol, decl, includes, excludes);
        }
        let export_kind = if includes.intersects(SymFlags::VALUE) {
            SymFlags::EXPORT_VALUE
        } else {
            SymFlags::empty()
        };
        let local = self.declare_symbol(locals, SymbolId::NONE, decl, export_kind, excludes);
        let exported = self.declare_symbol(exports, symbol, decl, includes, excludes);
        self.b.symbols[local.idx()].export_symbol = exported;
        exported
    }

    /// `declareSymbolAndAddToSymbolTable`
    fn declare_symbol_and_add_to_symbol_table(
        &mut self,
        decl: Decl,
        includes: SymFlags,
        excludes: SymFlags,
    ) -> SymbolId {
        let container = self.b.container_scope(self.scope);
        let s = &self.b.scopes[container.idx()];
        // `declareSourceFileMember` tests `IsExternalModule`, which is false for a CommonJS module.
        let is_module = match s.kind {
            ScopeKind::Module(_) => true,
            ScopeKind::File => self.f.has_module_syntax,
            _ => false,
        };
        if is_module {
            return self.declare_module_member(container, decl, includes, excludes);
        }
        let locals = s.locals;
        self.declare_symbol(locals, SymbolId::NONE, decl, includes, excludes)
    }

    /// `bindBlockScopedDeclaration`
    fn bind_block_scoped_declaration(
        &mut self,
        decl: Decl,
        includes: SymFlags,
        excludes: SymFlags,
    ) -> SymbolId {
        let scope = self.declaration_scope();
        let s = &self.b.scopes[scope.idx()];
        if s.symbol.is_some() && matches!(s.kind, ScopeKind::File | ScopeKind::Module(_)) {
            return self.declare_module_member(scope, decl, includes, excludes);
        }
        let locals = s.locals;
        self.declare_symbol(locals, SymbolId::NONE, decl, includes, excludes)
    }

    fn specifier(&mut self, spec: Atom) {
        if spec.is_some() {
            self.b.specifiers.push(spec);
        }
    }

    /// Returns the `module "m" { }` or `global { }` at the top level of a script, if `scope` is its
    /// body.
    fn enclosing_ambient_module(&self, scope: ScopeId) -> Option<ModuleId> {
        let s = &self.b.scopes[scope.idx()];
        match s.kind {
            ScopeKind::Module(m)
                if !self.f.is_module_for(self.f[m].name)
                    && !matches!(self.f[m].name, ModuleName::Ident(_))
                    && matches!(
                        self.b.scopes[self.declaration_scope_at(s.parent).idx()].kind,
                        ScopeKind::File
                    ) =>
            {
                Some(m)
            }
            _ => None,
        }
    }

    /// True if `m` is a `module "m" { }` or a `global { }` that is a statement of a script. The
    /// body of a label or of an `if` isn't a statement of the file, though it has the file's scope.
    fn is_ambient_module_of_script(&self, m: ModuleId) -> bool {
        let name = self.f[m].name;
        !matches!(name, ModuleName::Ident(_))
            && !self.f.is_module_for(name)
            && matches!(self.b.parent_of_stmt(self.f[m].stmt), Parent::File)
    }

    /// `collectModuleReferences`: records the module specifier of an import or export statement if
    /// it gets resolved. That's the case for a statement of the file itself and for a statement of
    /// an ambient module that a script declares. `parent` is the parent of the statement. The body
    /// of another statement, module augmentations and namespaces aren't visited.
    fn statement_specifier(&mut self, spec: Atom, parent: Parent) {
        match parent {
            Parent::File => self.specifier(spec),
            Parent::Module(m)
                if spec.is_some()
                    && self.is_ambient_module_of_script(m)
                    && (self.f[m].flags.contains(Flags::AMBIENT)
                        || self.f.kind == FileKind::Declaration) =>
            {
                self.b.ambient_specifiers.push(spec);
            }
            _ => {}
        }
    }

    // ───────────────────────────── flow ─────────────────────────────

    fn new_flow(&mut self, node: Flow) -> FlowId {
        self.b.flow.push(node);
        FlowId(self.b.flow.len() as u32 - 1)
    }

    fn new_label(&mut self, kind: LabelKind) -> FlowId {
        self.label_edges.push(Label {
            edges: Default::default(),
            highest_edge: FlowId(0),
            indexed_edges: 0,
            node: FlowId::NONE,
            kind,
        });
        FlowId(PENDING | (self.label_edges.len() as u32 - 1))
    }

    fn branch_label(&mut self) -> FlowId {
        self.new_label(LabelKind::Branch)
    }

    fn loop_label(&mut self) -> FlowId {
        self.new_label(LabelKind::Loop)
    }

    /// Index of `label` in `label_edges`.
    fn edges_of(&self, label: FlowId) -> usize {
        (label.0 & !PENDING) as usize
    }

    /// `label`'s flow node, created on first use.
    fn node_of(&mut self, label: FlowId) -> FlowId {
        let at = self.edges_of(label);
        if self.label_edges[at].node.is_none() {
            let (start, len) = (at as u32, 0);
            self.label_edges[at].node = self.new_flow(match self.label_edges[at].kind {
                LabelKind::Loop => Flow::Loop { start, len },
                LabelKind::Branch => Flow::Label { start, len },
            });
        }
        self.label_edges[at].node
    }

    /// The start flow node of a function without a body where no outer narrowing applies. All such
    /// functions share one node.
    fn start_of_signature(&mut self) -> FlowId {
        if self.start_of_signatures.is_none() {
            self.start_of_signatures = self.new_flow(Flow::Start {
                outer: FlowId::NONE,
                arrow: false,
            });
        }
        self.start_of_signatures
    }

    /// Unreachable code stays unreachable. A loop label there would have no antecedent other than
    /// its own back edge.
    fn enter_loop(&mut self, pre: FlowId) {
        if self.flow != UNREACHABLE {
            self.add_edge(pre, self.flow);
            self.flow = self.node_of(pre);
        }
    }

    /// `setFlowNodeReferenced`
    #[inline(always)]
    fn set_flow_node_referenced(&mut self, flow: FlowId) {
        let (word, bit) = (flow.idx() / 64, 1 << (flow.idx() % 64));
        if word >= self.referenced.len() {
            cold_path();
            self.referenced.resize(word + 1, 0);
            self.b.flow_shared.resize(word + 1, 0);
        }
        self.b.flow_shared[word] |= self.referenced[word] & bit;
        self.referenced[word] |= bit;
    }

    fn add_edge(&mut self, label: FlowId, from: FlowId) {
        if from == UNREACHABLE || label.is_none() {
            return;
        }
        let at = self.edges_of(label);
        let Label {
            edges,
            highest_edge,
            indexed_edges,
            ..
        } = &mut self.label_edges[at];
        // Most antecedents are newer than all the others. In `a && 1 && b && 2 && ..` every second one isn't.
        const MAX_EDGES_SEARCHED: usize = 16;
        let is_highest = from.0 > highest_edge.0;
        let is_known = !is_highest
            && if edges.len() <= MAX_EDGES_SEARCHED {
                edges.contains(&from)
            } else {
                let known = &mut self.edges_of_long_labels;
                known.extend(edges[*indexed_edges as usize..].iter().map(|&it| (at, it)));
                *indexed_edges = edges.len() as u32;
                known.contains(&(at, from))
            };
        if !is_known {
            if is_highest {
                *highest_edge = from;
            }
            edges.push(from);
            self.set_flow_node_referenced(from);
        }
    }

    fn finish_label(&mut self, label: FlowId) -> FlowId {
        let edges: &[FlowId] = &self.label_edges[self.edges_of(label)].edges;
        match *edges {
            [] => UNREACHABLE,
            [only] => only,
            _ => self.node_of(label),
        }
    }

    fn has_edges(&self, label: FlowId) -> bool {
        !self.label_edges[self.edges_of(label)].edges.is_empty()
    }

    const LINKS_NOT_CACHED: usize = 32;

    /// Answers a yes/no question that `step` either answers for an expression or forwards to the
    /// next expression down a chain such as `a.b.c`. The binder asks at every link. To keep a chain
    /// of n links from taking n * n steps, an answer found many links down is cached at each link
    /// on the way, in a table indexed by `ExprId` that's only allocated for a file with such a
    /// chain.
    /// `question` is 0 or 1 and selects two bits of an entry: "the answer is known" and "the answer
    /// is yes".
    /// `is_lasting` is called after the walk and returns true if `step`'s answers can't change
    /// anymore.
    #[cold]
    #[inline(never)]
    fn answer_along_chain(
        &self,
        question: u8,
        e: ExprId,
        step: impl Fn(&Self, ExprId) -> Result<bool, ExprId>,
        is_lasting: impl FnOnce() -> bool,
    ) -> bool {
        let (is_known, is_yes) = (1 << (2 * question), 2 << (2 * question));
        let mut at = e;
        let mut links = 0;
        let answer = loop {
            let cached_entry = self.chain_answers.borrow().get(at.idx()).copied();
            if let Some(entry) = cached_entry
                && entry & is_known != 0
            {
                break entry & is_yes != 0;
            }
            match step(self, at) {
                Ok(answer) => break answer,
                Err(next) => at = next,
            }
            links += 1;
        };
        if links > Self::LINKS_NOT_CACHED && is_lasting() {
            let entry = is_known | if answer { is_yes } else { 0 };
            self.has_chain_answers.set(true);
            self.chain_answers
                .borrow_mut()
                .resize(self.f.exprs.len(), 0);
            let last = at;
            at = e;
            while at != last {
                self.chain_answers.borrow_mut()[at.idx()] |= entry;
                let Err(next) = step(self, at) else { break };
                at = next;
            }
        }
        answer
    }

    /// `isNarrowableReference`
    fn is_narrowable_reference(&self, e: ExprId) -> bool {
        if !self.has_chain_answers.get() {
            let mut at = e;
            for _ in 0..=Self::LINKS_NOT_CACHED {
                match narrowable_reference_step(self.f, at) {
                    Ok(answer) => return answer,
                    Err(next) => at = next,
                }
            }
        }
        let step = |binder: &Self, e| narrowable_reference_step(binder.f, e);
        self.answer_along_chain(0, e, step, || true)
    }

    /// `containsNarrowableReference`
    fn contains_narrowable_reference(&self, e: ExprId) -> bool {
        if !self.has_chain_answers.get() {
            let mut at = e;
            for _ in 0..=Self::LINKS_NOT_CACHED {
                if self.is_narrowable_reference(at) {
                    return true;
                }
                match self.chain_of(at) {
                    Some((inner, _)) => at = inner,
                    None => return false,
                }
            }
        }
        // `chain_of` looks at the parent of `x!`, which is only known after the binder has visited
        // it.
        let has_non_null = std::cell::Cell::new(false);
        let step = |binder: &Self, e: ExprId| {
            if binder.is_narrowable_reference(e) {
                return Ok(true);
            }
            if matches!(binder.f[e].kind, ExprKind::NonNull(_)) {
                has_non_null.set(true);
            }
            binder
                .chain_of(e)
                .map_or(Ok(false), |(inner, _)| Err(inner))
        };
        self.answer_along_chain(1, e, step, || !has_non_null.get())
    }

    /// `isNarrowingExpression`: `x as T` and `x satisfies T` aren't narrowing expressions.
    fn is_narrowing_expression(&self, mut e: ExprId) -> bool {
        // In `x == true == true == ..` only the innermost comparison can narrow. The loop keeps a long chain from recursing.
        let is_equality = |kind: ExprKind| {
            matches!(
                kind,
                ExprKind::Binary {
                    op: BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq,
                    ..
                }
            )
        };
        while let ExprKind::Binary { left, right, .. } = self.f[e].kind
            && is_equality(self.f[e].kind)
            && is_equality(self.f[left].kind)
            && matches!(self.f[right].kind, ExprKind::True | ExprKind::False)
        {
            e = left;
        }
        match self.f.checked_kind(e) {
            ExprKind::Ident(_) | ExprKind::This | ExprKind::Dot { .. } | ExprKind::Index { .. } => {
                self.contains_narrowable_reference(e)
            }
            ExprKind::Call(c) => {
                let call = &self.f[c];
                if self
                    .f
                    .ids(call.args)
                    .any(|a| self.contains_narrowable_reference(a))
                {
                    return true;
                }
                matches!(self.f.checked_kind(call.callee), ExprKind::Dot { obj, .. } if self.contains_narrowable_reference(obj))
            }
            ExprKind::NonNull(x) => self.is_narrowing_expression(x),
            ExprKind::Unary {
                op: UnOp::Typeof | UnOp::Not,
                operand,
            } => self.is_narrowing_expression(operand),
            // `isNarrowingBinaryExpression`: among the assignment operators, only `=`, `&&=`, `||=`
            // and `??=`.
            ExprKind::Assign {
                op: None | Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                target,
                ..
            } => self.contains_narrowable_reference(target),
            ExprKind::Binary { op, left, right } => match op {
                BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => {
                    self.is_narrowable_operand(left)
                        || self.is_narrowable_operand(right)
                        || self.is_narrowing_typeof(right, left)
                        || self.is_narrowing_typeof(left, right)
                        || (matches!(self.f[right].kind, ExprKind::True | ExprKind::False)
                            && self.is_narrowing_expression(left))
                        || (matches!(self.f[left].kind, ExprKind::True | ExprKind::False)
                            && self.is_narrowing_expression(right))
                }
                BinOp::Instanceof => self.is_narrowable_operand(left),
                BinOp::In => self.is_narrowing_expression(right),
                BinOp::Comma => self.is_narrowing_expression(right),
                // Also `&&`, `||` and `??`, whose operands are separate conditions.
                _ => false,
            },
            _ => false,
        }
    }

    /// `isNarrowingTypeOfOperands`: `typeof x` on one side and a string on the other.
    fn is_narrowing_typeof(&self, e: ExprId, other: ExprId) -> bool {
        matches!(self.f[e].kind, ExprKind::Unary { op: UnOp::Typeof, operand } if self.is_narrowable_operand(operand))
            && match self.f[other].kind {
                ExprKind::String(_) => true,
                ExprKind::Template { exprs, .. } => exprs.is_empty(),
                _ => false,
            }
    }

    /// `isNarrowableOperand`
    fn is_narrowable_operand(&self, e: ExprId) -> bool {
        match self.f[e].kind {
            ExprKind::Assign {
                op: None, target, ..
            } => self.is_narrowable_operand(target),
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => self.is_narrowable_operand(right),
            _ => self.contains_narrowable_reference(e),
        }
    }

    fn flow_conditions(&mut self, expr: ExprId, on_true: FlowId, on_false: FlowId) {
        let mut is_narrowing = None;
        let t = self.flow_condition(ConditionKind::True, self.flow, expr, &mut is_narrowing);
        self.add_edge(on_true, t);
        let f = self.flow_condition(ConditionKind::False, self.flow, expr, &mut is_narrowing);
        self.add_edge(on_false, f);
    }

    fn flow_condition(
        &mut self,
        kind: ConditionKind,
        before: FlowId,
        expr: ExprId,
        is_narrowing: &mut Option<bool>,
    ) -> FlowId {
        let sense = kind == ConditionKind::True;
        let non_nullish = kind == ConditionKind::FalsyNonNullish;
        if before == UNREACHABLE {
            return before;
        }
        if expr.is_none() {
            return if sense { before } else { UNREACHABLE };
        }
        // `true` is never falsy and `null` is always nullish, in parentheses too.
        if non_nullish && matches!(self.f[expr].kind, ExprKind::True | ExprKind::Null) {
            return UNREACHABLE;
        }
        // `createFlowCondition`: the keyword determines the branch taken, unless it is
        // parenthesized, an operand of `??`, or the expression before a `?.`.
        if matches!(
            (self.f[expr].kind, sense),
            (ExprKind::True, false) | (ExprKind::False, true)
        ) && !is_parenthesized(self.f, expr)
            && !matches!(self.b.parent_of_expr(expr), Parent::Expr(p)
                if matches!(self.f[p].kind, ExprKind::Binary { op: BinOp::Nullish, .. })
                    || self.chain_of(p) == Some((expr, ChainLink::Start)))
        {
            return UNREACHABLE;
        }
        if !*is_narrowing.get_or_insert_with(|| self.is_narrowing_expression(expr)) {
            return before;
        }
        self.set_flow_node_referenced(before);
        self.new_flow(Flow::Cond { before, expr, kind })
    }

    fn flow_mutation(&mut self, node: Flow) {
        // `bindChildren`: unreachable code is ignored.
        if !self.is_reached {
            return;
        }
        self.set_flow_node_referenced(self.flow);
        self.has_flow_effects = true;
        self.flow = self.new_flow(node);
        if self.exception_target.is_some() {
            self.add_edge(self.exception_target, self.flow);
        }
    }

    /// `createFlowCall`: unlike an assignment, it isn't an antecedent of a `catch` or `finally`.
    fn flow_call(&mut self, call: ExprId) {
        if !self.is_reached {
            return;
        }
        self.set_flow_node_referenced(self.flow);
        self.has_flow_effects = true;
        self.flow = self.new_flow(Flow::Call {
            before: self.flow,
            call,
        });
    }

    /// `isLogicalAssignmentExpression`, or `IsLogicalExpression`; only the latter looks through
    /// `!`.
    fn is_logical(&self, mut e: ExprId) -> bool {
        if matches!(
            self.f[e].kind,
            ExprKind::Assign {
                op: Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                ..
            }
        ) {
            return true;
        }
        loop {
            match self.f[e].kind {
                ExprKind::Unary {
                    op: UnOp::Not,
                    operand,
                } => e = operand,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                } => return true,
                _ => return false,
            }
        }
    }

    fn condition(&mut self, e: ExprId, parent: Parent, on_true: FlowId, on_false: FlowId) {
        let saved = (self.true_target, self.false_target);
        self.true_target = on_true;
        self.false_target = on_false;
        if e.is_some() {
            self.expr(e, parent);
        }
        (self.true_target, self.false_target) = saved;
        // An optional chain handles its own conditions.
        if e.is_none() || !self.is_logical(e) && self.chain_of(e).is_none() {
            self.flow_conditions(e, on_true, on_false);
        }
    }

    /// `bindAssignmentTargetFlow`
    fn assignment_target(&mut self, e: ExprId) {
        self.assignment_target_in(e, true);
    }

    /// `is_bound` means that `bindAssignmentTargetFlow` reaches `e`. It doesn't enter a
    /// parenthesized pattern, `x!` or an assignment. `GetAssignmentTarget` climbs out of all three,
    /// so `markNodeAssignmentsWorker` still treats the names inside them as assigned.
    fn assignment_target_in(&mut self, e: ExprId, is_bound: bool) {
        let enters = is_bound && !is_parenthesized(self.f, e);
        match self.f[e].kind {
            ExprKind::Array(items) => {
                self.b.assignment_patterns.push(e);
                for item in self.f.ids(items) {
                    let target = match self.f[item].kind {
                        ExprKind::Spread(x) => x,
                        _ => self.destructuring_target(item),
                    };
                    self.assignment_target_in(target, enters);
                }
                return;
            }
            ExprKind::Object(props) => {
                self.b.assignment_patterns.push(e);
                for p in props.iter() {
                    let (kind, value) = (self.f[p].kind, self.f[p].value);
                    if value.is_none() {
                        continue;
                    }
                    let target = match kind {
                        PropKind::Spread => value,
                        _ => self.destructuring_target(value),
                    };
                    self.assignment_target_in(target, enters);
                }
                return;
            }
            ExprKind::NonNull(x) | ExprKind::Assign { target: x, .. } => {
                self.assignment_target_in(x, false);
            }
            ExprKind::Ident(_) => self.assigned.push(e),
            // `(x as T) = v` isn't an assignment to `x` as far as `GetAssignmentTarget` and
            // `isNarrowableReference` are concerned.
            _ => {}
        }
        if is_bound && self.is_narrowable_reference(e) {
            self.flow_mutation(Flow::Assign {
                before: self.flow,
                target: FlowTarget::Expr(e),
            });
        }
    }

    /// `bindDestructuringTargetFlow`: the target in `target = default`.
    fn destructuring_target(&self, e: ExprId) -> ExprId {
        match self.f[e].kind {
            ExprKind::Assign {
                op: None, target, ..
            } if !is_parenthesized(self.f, e) => target,
            _ => e,
        }
    }

    /// Records that `requiresScopeChangeWorker` returns `yes` for a node in the parameters being
    /// visited.
    fn note_scope_change(&mut self, yes: bool) {
        if yes && self.scope_change_of.is_some() {
            self.b.requires_scope_change[self.scope_change_of.idx()] = true;
        }
    }

    // ───────────────────────────── the file ─────────────────────────────

    fn file(&mut self) {
        // `setCommonJSModuleIndicator`: not in a file that imports or exports.
        if self.f.is_js() && (!self.f.has_module_syntax || self.f.is_forced_module) {
            self.b.commonjs_indicator = find_commonjs_indicator(self.f);
        }
        let is_module = self.f.has_module_syntax || self.b.commonjs_indicator.is_some();
        // `bindSourceFileAsExternalModule`
        let symbol =
            self.bind_anonymous_declaration(Decl::File, SymFlags::VALUE_MODULE, Atom::NONE);
        self.b.file_symbol = symbol;
        self.get_exports(symbol);
        self.push_scope(
            ScopeKind::File,
            if is_module { symbol } else { SymbolId::NONE },
        );
        self.flow = self.new_flow(Flow::Start {
            outer: FlowId::NONE,
            arrow: false,
        });
        // `setExportContextFlag`: in a declaration file that exports nothing explicitly, everything is exported.
        self.b.scopes[self.scope.idx()].is_export_context =
            self.f.kind == FileKind::Declaration && !has_export_declarations(self.f, self.f.body);
        self.stmts(self.f.body, Parent::File);
        // `bindContainer`: the aliases that JSDoc tags declare at the top level of the file are
        // declared after all its statements are bound.
        if self.f.is_js() {
            for s in self.f.ids(self.f.body) {
                if let StmtKind::TypeAlias(alias) = self.f[s].kind
                    && self.f[alias].flags.contains(Flags::REPARSED)
                {
                    self.bind_block_scoped_declaration(
                        Decl::Alias(alias),
                        SymFlags::TYPE_ALIAS,
                        SymFlags::TYPE_ALIAS_EXCLUDES,
                    );
                }
            }
        }
        // The attributes of `import .. with { .. }` and `export .. with { .. }` are stored
        // separately from the statements. Those of an import type are bound with the type.
        if !self.f.import_attributes.is_empty() {
            self.flow = self.new_flow(Flow::Start {
                outer: FlowId::NONE,
                arrow: false,
            });
            for i in 0..self.f.import_attributes.len() {
                let (_, attributes) = self.f.import_attributes[i];
                if matches!(self.b.parent_of_expr(attributes), Parent::None) {
                    self.expr(attributes, Parent::File);
                }
            }
        }
        // So are the module specifiers that aren't string literals.
        if !self.f.specifier_expressions.is_empty() {
            self.flow = self.new_flow(Flow::Start {
                outer: FlowId::NONE,
                arrow: false,
            });
            for i in 0..self.f.specifier_expressions.len() {
                let specifier = self.f.specifier_expressions[i];
                self.expr(specifier, Parent::File);
            }
        }
        // `declareCommonJSVariable`
        if self.b.commonjs_indicator.is_some() {
            let locals = self.b.scopes[self.scope.idx()].locals;
            for name in [known::module, known::exports] {
                if !self.tables[locals.idx()].contains_key(name) {
                    let (flags, decl) = (SymFlags::MODULE_EXPORTS, Decl::CommonJsVariable);
                    let variable = flags | SymFlags::FUNCTION_SCOPED_VARIABLE;
                    let symbol = self.bind_anonymous_declaration(decl, variable, name);
                    self.tables[locals.idx()].insert(name, symbol, &mut self.spare_names);
                    // Its parent is `module`, which `getSymbolChain` never prints, because its
                    // declaration is the file.
                    if name == known::module {
                        let property = flags | SymFlags::PROPERTY;
                        self.b.module_exports_property =
                            self.bind_anonymous_declaration(decl, property, known::exports);
                    }
                }
            }
        }
        if is_module {
            self.bind_commonjs_type_exports(symbol);
        }
        self.pop_scope();
    }

    /// `bindCommonJSTypeExports`: the types and namespaces that `module` exports alongside
    /// `export =` are also exports of the `export =` symbol, which then becomes a namespace.
    fn bind_commonjs_type_exports(&mut self, module: SymbolId) {
        let exports = &self.tables[self.b.symbols[module.idx()].exports.idx()];
        let Some(&equals) = exports.get(known::export_equals) else {
            return;
        };
        let promoted: Vec<(Atom, SymbolId)> = exports
            .iter()
            .filter(|&(&name, &symbol)| {
                name != known::export_equals
                    && self.b.symbols[symbol.idx()]
                        .flags
                        .intersects(SymFlags::TYPE | SymFlags::NAMESPACE)
            })
            .map(|(&name, &symbol)| (name, symbol))
            .collect();
        if promoted.is_empty() {
            return;
        }
        let table = self.get_exports(equals);
        self.tables[table.idx()].extend(promoted, &mut self.spare_names);
        self.b.symbols[equals.idx()].flags |= SymFlags::NAMESPACE_MODULE;
    }

    /// `lookupName`: the value or alias named `name` in `scope` or in a scope around it, up to the container, or an
    /// export of the declaration whose body one of them is. The nearest one hides the others. A type hides nothing.
    fn lookup_name(&self, name: Atom, mut scope: ScopeId) -> Option<SymbolId> {
        let container = self.b.container_scope(scope);
        let hides = SymFlags::VALUE | SymFlags::EXPORT_VALUE | SymFlags::ALIAS;
        loop {
            let s = &self.b.scopes[scope.idx()];
            if let Some(&local) = self.tables[s.locals.idx()].get(name)
                && self.b.symbols[local.idx()].flags.intersects(hides)
            {
                let export_symbol = self.b.symbols[local.idx()].export_symbol;
                return Some(if export_symbol.is_some() {
                    export_symbol
                } else {
                    local
                });
            }
            let declared = self.symbol_of_container(scope);
            if declared.is_some()
                && let Some(symbol) = self.export_of(declared, name)
            {
                return Some(symbol);
            }
            if scope == container {
                return None;
            }
            scope = s.parent;
        }
    }

    /// `container.Symbol()` of the container whose scope is `scope`. Also `NONE` where `fn_symbol`
    /// is `NONE` or the object literal has no symbols, since such a symbol has no exports yet.
    fn symbol_of_container(&self, scope: ScopeId) -> SymbolId {
        let s = &self.b.scopes[scope.idx()];
        match s.kind {
            ScopeKind::Fn(f) => match self.f.data(self.f.node(f)) {
                NodeData::Member(m) => self.b.member_symbol[m.idx()],
                NodeData::Prop(p) => {
                    let symbol = self.b.property_symbol.get(&Decl::Property(p));
                    symbol.map_or(SymbolId::NONE, |&symbol| symbol)
                }
                _ => self.b.fn_symbol[f.idx()],
            },
            ScopeKind::Class(c) => self.b.class_symbol[c.idx()],
            ScopeKind::Interface(i) => self.b.interface_symbol[i.idx()],
            _ => s.symbol,
        }
    }

    /// `b.container.Symbol()`
    fn container_symbol(&mut self) -> SymbolId {
        let container = self.b.container_scope(self.scope);
        if let ScopeKind::Fn(f) = self.b.scopes[container.idx()].kind {
            if let NodeData::Prop(method) = self.f.data(self.f.node(f)) {
                self.symbol_of_enclosing_literal(method);
            } else if matches!(self.f[f].kind, FnKind::Expr | FnKind::Arrow)
                && self.b.fn_symbol[f.idx()].is_none()
            {
                let name = known::anonymous_function;
                self.bind_anonymous_declaration(Decl::Fn(f), SymFlags::FUNCTION, name);
            }
        }
        self.symbol_of_container(container)
    }

    /// `lookupEntity`. `IsEntityNameExpressionEx`: `a["b"]` and `a[0]` are entity names only in
    /// JavaScript, and a parenthesized expression isn't one.
    fn lookup_entity(&mut self, mut e: ExprId, scope: ScopeId) -> Option<SymbolId> {
        // The names after the first, from the last to the second. This is a loop because `a.b.c`
        // nests as deep as it is long.
        let mut names: smallvec::SmallVec<[Atom; 8]> = smallvec::SmallVec::new();
        let mut symbol = loop {
            if is_parenthesized(self.f, e) {
                return None;
            }
            let (obj, name) = match self.f.checked_kind(e) {
                ExprKind::Ident(name) => break self.lookup_name(name, scope)?,
                ExprKind::Dot { obj, name, .. }
                    if !is_private_name_at(self.f, self.f.name_pos(e)) =>
                {
                    (obj, name)
                }
                ExprKind::Index { obj, index, .. }
                    if self.f.is_js() && is_string_or_numeric_literal_like(self.f, index) =>
                {
                    (obj, self.literal_name(index))
                }
                _ => return None,
            };
            names.push(name);
            e = obj;
        };
        for &name in names.iter().rev() {
            let owner = self.initializer_symbol(symbol)?;
            symbol = self.export_of(owner, name)?;
        }
        Some(symbol)
    }

    /// `getInitializerSymbol`
    fn initializer_symbol(&mut self, symbol: SymbolId) -> Option<SymbolId> {
        let symbol_data = &self.b.symbols[symbol.idx()];
        let declaration = *symbol_data
            .decls
            .get(symbol_data.value_declaration as usize)?;
        match declaration {
            // `IsFunctionDeclaration`, `IsClassDeclaration`
            Decl::Fn(f) if matches!(self.b.fns[f.idx()].owner, FnOwner::Stmt(_)) => Some(symbol),
            Decl::Class(c)
                if self.f.is_js() && matches!(self.b.class_owner[c.idx()], ClassOwner::Stmt(_)) =>
            {
                Some(symbol)
            }
            // `IsVariableDeclaration`: not a binding element.
            Decl::Var(pat) => {
                let PatParent::Var(d) = self.b.pat_parent[pat.idx()] else {
                    return None;
                };
                let decl = &self.f[d];
                // `NodeFlagsConst`, a bit that `NodeFlagsAwaitUsing` has too.
                if !matches!(decl.kind, VarKind::Const | VarKind::AwaitUsing) && !self.f.is_js() {
                    return None;
                }
                self.symbol_of_expando_initializer(decl.init, decl.ty.is_some())
            }
            // `IsBinaryExpression`: there's no case for the call `Object.defineProperty(..)`.
            Decl::ModuleExports(e)
            | Decl::ExportsProperty(e)
            | Decl::Expando(e)
            | Decl::ThisProperty(e)
                if self.f.is_js() =>
            {
                let ExprKind::Assign { value, .. } = self.f[e].kind else {
                    return None;
                };
                let annotation = self.f.jsdoc_type(JsDocTypeOwner::Assign(e));
                self.symbol_of_expando_initializer(value, annotation.is_some())
            }
            _ => None,
        }
    }

    /// `IsExpandoInitializer`, `initializer.Symbol()`. `bindAnonymousDeclaration` gives every
    /// function expression, arrow function and object literal a symbol. Here an unnamed one gets
    /// its symbol lazily, on first request.
    fn symbol_of_expando_initializer(
        &mut self,
        init: ExprId,
        is_annotated: bool,
    ) -> Option<SymbolId> {
        // Parentheses aren't skipped, so `({})` isn't an expando initializer.
        if init.is_none() || is_parenthesized(self.f, init) {
            return None;
        }
        match self.f[init].kind {
            ExprKind::Fn(func) => {
                if self.b.fn_symbol[func.idx()].is_none() {
                    let name = known::anonymous_function;
                    self.bind_anonymous_declaration(Decl::Fn(func), SymFlags::FUNCTION, name);
                }
                Some(self.b.fn_symbol[func.idx()])
            }
            ExprKind::Class(c) if self.f.is_js() => Some(self.b.class_symbol[c.idx()]),
            ExprKind::Object(props) if self.f.is_js() && props.is_empty() && !is_annotated => {
                if self.b.expr_symbol[init.idx()].is_none() {
                    let (decl, flags) = (Decl::ObjectLiteral(init), SymFlags::OBJECT_LITERAL);
                    self.bind_anonymous_declaration(decl, flags, known::object_literal);
                }
                Some(self.b.expr_symbol[init.idx()])
            }
            _ => None,
        }
    }

    /// `symbol.Exports[name]`
    fn export_of(&self, symbol: SymbolId, name: Atom) -> Option<SymbolId> {
        let exports = self.b.symbols[symbol.idx()].exports;
        if exports.is_none() {
            return None;
        }
        self.tables[exports.idx()].get(name).copied()
    }

    /// True if a declaration other than an assignment declares `name` among `symbol`'s exports.
    fn has_export(&self, symbol: SymbolId, name: Atom) -> bool {
        let flags = |existing: SymbolId| self.b.symbols[existing.idx()].flags;
        self.export_of(symbol, name)
            .is_some_and(|existing| !flags(existing).contains(SymFlags::ASSIGNMENT))
    }

    /// `bindExpandoPropertyAssignment`: returns `b.blockScopeContainer` at `e`, which is bound in
    /// `scope`. A decorator or a computed name is a child of the node it decorates or names, but it
    /// isn't bound in that node's scope. Returns `None` for an object literal, a JSX element's
    /// attributes or a type literal. Those are containers (`GetContainerFlags`) with neither locals
    /// nor exports.
    fn container_of_expando(
        &self,
        e: ExprId,
        scope: ScopeId,
        long_climbs: &mut FxHashMap<ExprId, Parent>,
    ) -> Option<ScopeId> {
        let (f, b) = (self.f, &self.b);
        let scope_of_function = |func: FnId| func.is_some().then(|| b.fns[func.idx()].scope);
        match self.parent_of_enclosing_expressions(e, long_climbs) {
            Parent::Prop(_) | Parent::PropKey(..) => None,
            Parent::MethodKey(p) => scope_of_function(f.function_of(f.node(p))),
            Parent::ParamDecorator(p) => scope_of_function(b.param_fn[p.idx()]),
            Parent::MemberKey(m) | Parent::MemberDecorator(m) => match b.member_owner[m.idx()] {
                _ if f[m].func.is_some() => scope_of_function(f[m].func),
                MemberOwner::Class(c) => Some(b.class_scope[c.idx()]),
                MemberOwner::Interface(i) => Some(b.interface_scope[i.idx()]),
                MemberOwner::TypeLiteral(_) | MemberOwner::None => None,
            },
            Parent::ClassDecorator(c) => Some(b.class_scope[c.idx()]),
            _ => Some(self.declaration_scope_at(scope)),
        }
    }

    /// The first ancestor of `e` that isn't an expression. An operand of a comma chain of minified code has as many operators
    /// above it as operands follow it. So a climb that gets long notes its end at each expression it passes from there on, and
    /// the next one stops there.
    fn parent_of_enclosing_expressions(
        &self,
        e: ExprId,
        long_climbs: &mut FxHashMap<ExprId, Parent>,
    ) -> Parent {
        const SHORT_CLIMB: usize = 8;
        let mut passed = Vec::new();
        let mut parent = self.b.parent_of_expr(e);
        let mut steps = 0;
        while let Parent::Expr(outer) = parent
            && outer.is_some()
        {
            steps += 1;
            if steps > SHORT_CLIMB {
                if let Some(&end) = long_climbs.get(&outer) {
                    parent = end;
                    break;
                }
                passed.push(outer);
            }
            parent = self.b.parent_of_expr(outer);
        }
        if !passed.is_empty() {
            long_climbs.extend(passed.into_iter().map(|outer| (outer, parent)));
        }
        parent
    }

    /// `bindDeferredExpandoAssignments`: `f.name = value`, `f[key] = value` and, in JavaScript,
    /// `Object.defineProperty(f, key, descriptor)` declare a property of `f`.
    fn bind_deferred_expando_assignments(&mut self) {
        let assignments = std::mem::take(&mut self.expando_assignments);
        let mut long_climbs = FxHashMap::default();
        for &(e, scope) in &assignments {
            let Some(scope) = self.container_of_expando(e, scope, &mut long_climbs) else {
                continue;
            };
            // `getParentOfPropertyAssignment`, `getDeclarationName`: the text of a literal key. `key` is `NONE` for `obj.name`.
            let (obj, name, key) = match self.f[e].kind {
                ExprKind::Assign { target, .. } => {
                    // `GetAssignmentDeclarationKind` tests the JavaScript kinds before `JSDeclarationKindProperty`.
                    if is_parenthesized(self.f, target)
                        || assignment_declaration_kind(self.f, e) != JsDeclarationKind::None
                    {
                        continue;
                    }
                    match self.f.checked_kind(target) {
                        ExprKind::Dot { obj, name, .. }
                            if !is_private_name_at(self.f, self.f.name_pos(target)) =>
                        {
                            (obj, name, ExprId::NONE)
                        }
                        ExprKind::Index { obj, index, .. } => {
                            (obj, self.literal_name(index), index)
                        }
                        _ => continue,
                    }
                }
                ExprKind::Call(_) => {
                    let Some((obj, key)) = define_property_call(self.f, e) else {
                        continue;
                    };
                    (obj, self.literal_name(key), key)
                }
                _ => continue,
            };
            if name.is_none() && key.is_none() {
                continue;
            }
            let Some(symbol) = self.lookup_entity(obj, scope) else {
                continue;
            };
            let Some(owner) = self.initializer_symbol(symbol) else {
                continue;
            };
            // "We declare expandos only when there are no non-expando declarations for that name."
            if name.is_some() && self.has_export(owner, name) {
                continue;
            }
            let exports = self.get_exports(owner);
            let (flags, decl) = (SymFlags::PROPERTY | SymFlags::ASSIGNMENT, Decl::Expando(e));
            if name.is_some() {
                self.declare_symbol(exports, owner, decl, flags, SymFlags::PROPERTY_EXCLUDES);
            } else {
                // `isLateBindableAST`: a key such as `a + b` or `-1` isn't a property name.
                if is_entity_name_expression(self.f, key) {
                    self.add_late_bound_assignment_declaration_to_symbol(decl, owner);
                }
                // The parent is the one `lateBindMember` assigns to the symbol it creates.
                let symbol = self.bind_anonymous_declaration(decl, flags, known::computed);
                self.b.symbols[symbol.idx()].parent = owner;
            }
            self.b.expando_declarations.push(e);
        }
        self.expando_assignments = assignments;
        self.b.expando_declarations.sort_numbers();
    }

    fn list_nested_names(&mut self) {
        let is_nested = |s: &&Scope| s.symbol.is_none() && s.parent.is_some() && s.locals.is_some();
        let mut count = 0usize;
        for s in self.b.scopes.iter().filter(is_nested) {
            count += self.tables[s.locals.idx()].len();
        }
        if count == 0 {
            return;
        }
        let words = (count / 8 + 1).next_power_of_two();
        fill(&mut self.b.nested_names, words, 0);
        for s in self.b.scopes.iter().filter(is_nested) {
            for entry in self.tables[s.locals.idx()].entries() {
                let (word, bit) = bit_of_nested_name(words, entry.0);
                self.b.nested_names[word] |= bit;
            }
        }
    }

    #[inline]
    fn may_be_nested_name(&self, name: Atom) -> bool {
        let nested_names = &self.b.nested_names;
        if nested_names.is_empty() {
            return false;
        }
        let (word, bit) = bit_of_nested_name(nested_names.len(), name);
        nested_names[word] & bit != 0
    }

    /// `Resolve` for the value `name`, limited to what the file declares. Runs once everything is
    /// declared. Returns `None` for `argumentsSymbol`. If the search continues outside of a namespace or an enum,
    /// `innermost_namespace` is set to the scope of the first one.
    fn resolve(
        &self,
        mut scope: ScopeId,
        name: Atom,
        innermost_namespace: &mut ScopeId,
    ) -> Option<SymbolId> {
        let (b, tables) = (&self.b, &self.tables);
        // `lastLocation`: the kind of the scope the search has just left.
        let mut from = ScopeKind::Block;
        if name != known::arguments && !self.may_be_nested_name(name) {
            while scope.is_some() {
                let s = &b.scopes[scope.idx()];
                if s.symbol.is_some() || s.parent.is_none() {
                    break;
                }
                from = s.kind;
                scope = s.parent;
            }
        }
        while scope.is_some() {
            let s = &b.scopes[scope.idx()];
            // Same as `Bound::property_with_invalid_initializer`, but the tables aren't flattened
            // yet. `Resolve` eventually returns nil, so the name is left to `Files::resolve`, which
            // reports the reason.
            if let ScopeKind::PropertyDeclaration(_, constructor)
            | ScopeKind::PropertyType(_, constructor) = s.kind
                && let Some(&local) =
                    tables[b.scopes[b.fns[constructor.idx()].scope.idx()].locals.idx()].get(name)
                && b.symbols[local.idx()].flags.intersects(SymFlags::VALUE)
            {
                cold_path();
                self.has_signature_that_names_a_local.set(true);
                return Some(SymbolId::NONE);
            }
            // `meaning&ast.SymbolFlagsType`: a class's or interface's type parameter shares one
            // symbol with the member of the same name, and the member isn't in scope.
            if let Some(&symbol) = tables[s.locals.idx()].get(name)
                && !(matches!(s.kind, ScopeKind::Class(_) | ScopeKind::Interface(_))
                    && b.symbols[symbol.idx()]
                        .flags
                        .contains(SymFlags::TYPE_PARAMETER))
                && b.symbols[symbol.idx()]
                    .flags
                    .intersects(SymFlags::VALUE | SymFlags::EXPORT_VALUE | SymFlags::ALIAS)
                && (!matches!(
                    from,
                    ScopeKind::TypeParamList(_)
                        | ScopeKind::Param(_)
                        | ScopeKind::ReturnType(_)
                        | ScopeKind::Extends
                ) || b.is_visible_from(from, b.symbols[symbol.idx()].flags, SymFlags::VALUE))
            {
                let local = &b.symbols[symbol.idx()];
                if let ScopeKind::TypeParamList(_) | ScopeKind::Param(_) | ScopeKind::ReturnType(_) =
                    from
                    && !local.flags.contains(SymFlags::PARAMETER)
                {
                    self.has_signature_that_names_a_local.set(true);
                }
                let is_exported =
                    local.flags.contains(SymFlags::EXPORT_VALUE) && local.export_symbol.is_some();
                return Some(if is_exported {
                    local.export_symbol
                } else {
                    symbol
                });
            }
            // The name `default` doesn't resolve in the scope that exports it. For an enum and a
            // namespace merged into one symbol, the enum scope sees only the members and the
            // namespace scope everything but the members.
            if s.symbol.is_some()
                && name != known::default
                && let Some(&symbol) = tables[b.symbols[s.symbol.idx()].exports.idx()].get(name)
                // "purely an export specifier, it is not actually considered in scope"
                && !(b.symbols[symbol.idx()].flags.contains(SymFlags::EXPORT_ONLY)
                    && b.is_external_module(self.f, scope))
                // An export of a CommonJS module is only in scope inside the module if it is a
                // type.
                && !(s.kind == ScopeKind::File
                    && b.commonjs_indicator.is_some()
                    && !b.symbols[symbol.idx()].flags.intersects(SymFlags::TYPE))
                && b.symbols[symbol.idx()].flags.intersects(match s.kind {
                    ScopeKind::Enum(_) => SymFlags::ENUM_MEMBER,
                    _ => (SymFlags::VALUE | SymFlags::ALIAS) & SymFlags::MODULE_MEMBER,
                })
            {
                cold_path();
                return Some(symbol);
            }
            // A method's or accessor's name is its child, so its locals are searched. From there
            // `useResult` is false for a type and for a function scoped variable.
            if let ScopeKind::FunctionName(f) = s.kind
                && let Some(&symbol) =
                    tables[b.scopes[b.fns[f.idx()].scope.idx()].locals.idx()].get(name)
                && b.symbols[symbol.idx()]
                    .flags
                    .intersects(SymFlags::VALUE | SymFlags::ALIAS)
                && !(b.symbols[symbol.idx()].flags & SymFlags::VALUE)
                    .intersects(SymFlags::TYPE | SymFlags::FUNCTION_SCOPED_VARIABLE)
            {
                cold_path();
                self.has_signature_that_names_a_local.set(true);
                return Some(symbol);
            }
            if name == known::arguments
                && let ScopeKind::Fn(f) | ScopeKind::FunctionName(f) = s.kind
                && b.has_arguments(self.f, f)
            {
                return None;
            }
            if innermost_namespace.is_none()
                && matches!(s.kind, ScopeKind::Module(_) | ScopeKind::Enum(_))
            {
                *innermost_namespace = scope;
            }
            from = s.kind;
            scope = s.parent;
        }
        Some(SymbolId::NONE)
    }

    /// `containsArgumentsReference`. Its `visit` recurses. Here `to_visit` is an explicit stack of
    /// the nodes left to visit, so a deep expression can't overflow the call stack.
    fn contains_arguments_reference(&mut self, func: FnId) -> bool {
        let f = self.f;
        let mut to_visit: SmallVec<[Node; 32]> = SmallVec::new();
        to_visit.push(f.body(f.node(func)));
        while let Some(node) = to_visit.pop() {
            if node.is_none() {
                continue;
            }
            let kind = f.kind(node);
            match kind {
                Kind::Identifier => {
                    if self.is_named_arguments(node) && self.is_arguments_symbol_at(node) {
                        return true;
                    }
                }
                Kind::PropertyDeclaration
                | Kind::MethodDeclaration
                | Kind::GetAccessor
                | Kind::SetAccessor
                    if f.kind(f.name(node)) == Kind::ComputedPropertyName =>
                {
                    to_visit.push(f.name(node));
                }
                Kind::PropertyAccessExpression | Kind::ElementAccessExpression => {
                    to_visit.push(f.expression(node));
                }
                Kind::PropertyAssignment => to_visit.push(f.initializer(node)),
                _ if Self::node_starts_new_lexical_environment(kind)
                    || f.is_part_of_type_node(node) => {}
                _ => {
                    let first_child = to_visit.len();
                    f.for_each_child(node, &mut |child| {
                        to_visit.push(child);
                        false
                    });
                    to_visit[first_child..].reverse();
                }
            }
        }
        false
    }

    /// `nodeStartsNewLexicalEnvironment`
    fn node_starts_new_lexical_environment(kind: Kind) -> bool {
        matches!(
            kind,
            Kind::Constructor
                | Kind::FunctionExpression
                | Kind::FunctionDeclaration
                | Kind::ArrowFunction
                | Kind::MethodDeclaration
                | Kind::GetAccessor
                | Kind::SetAccessor
                | Kind::ModuleDeclaration
                | Kind::SourceFile
        )
    }

    /// `node.Text() == c.argumentsSymbol.Name` for an identifier. The HIR stores a
    /// `JsxNamespacedName`'s text in one piece, `namespace:name`.
    fn is_named_arguments(&self, node: Node) -> bool {
        let f = self.f;
        let half = match node.part() {
            Some(Part::Namespace) => 0,
            Some(Part::LocalName) => 1,
            _ => return f.text(node) == known::arguments,
        };
        let whole = f.text(f.parent(node));
        whole.is_some()
            && (bun_core::strings::split(self.atoms.bytes(whole), b":").nth(half))
                .is_some_and(|text| text == b"arguments")
    }

    /// `c.IsArgumentsSymbol(c.getResolvedSymbol(node))` for an identifier named `arguments`.
    fn is_arguments_symbol_at(&mut self, node: Node) -> bool {
        if let NodeData::Expr(e) = self.f.data(node) {
            return self.b.arguments_objects.binary_search(&e).is_ok();
        }
        let scope = self.scope_of_name(node);
        let mut innermost_namespace = ScopeId::NONE;
        let Some(symbol) = self.resolve(scope, known::arguments, &mut innermost_namespace) else {
            return true;
        };
        self.b
            .names_resolved_for_arguments
            .push((node, scope, symbol));
        false
    }

    /// The scope where `Resolve` starts looking up `name`, an identifier that isn't an expression.
    fn scope_of_name(&mut self, name: Node) -> ScopeId {
        let f = self.f;
        let (mut below, mut node) = (name, f.parent(name));
        loop {
            let b = &self.b;
            let scope = match f.data(node) {
                NodeData::None | NodeData::File => return ScopeId(0),
                // `Resolve` finds `arguments` at a method or an accessor wherever it comes from.
                NodeData::Member(_) | NodeData::Prop(_)
                    if below == f.name(node) && f.function_of(node).is_some() =>
                {
                    b.fns[f.function_of(node).idx()].scope
                }
                // "Decorators are resolved at the class declaration."
                NodeData::Member(m) if f.kind(below) == Kind::Decorator => b.member_scope[m.idx()],
                NodeData::Member(m) => self.scope_of_property_declaration(m),
                NodeData::EnumMember(m) => b.enum_scope[b.enum_member_owner[m.idx()].idx()],
                NodeData::TypeParam(p) => b.type_param_scope[p.idx()],
                NodeData::Expr(e) => match f[e].kind {
                    ExprKind::Class(c) => b.class_scope[c.idx()],
                    ExprKind::Fn(func) => b.fns[func.idx()].scope,
                    _ => ScopeId::NONE,
                },
                NodeData::Part(part, row) => match f.data(row) {
                    NodeData::Stmt(s) => match (part, f[s].kind) {
                        (Part::CatchClause, StmtKind::Try { handler, .. }) => {
                            b.stmt_scope[handler.idx()]
                        }
                        // The `CaseBlock`. One without a statement declares nothing.
                        (Part::Body, StmtKind::Switch { cases, .. }) => cases
                            .iter()
                            .find_map(|case| f.ids(f[case].body).next())
                            .map_or(ScopeId::NONE, |first| b.stmt_scope[first.idx()]),
                        _ => ScopeId::NONE,
                    },
                    _ => ScopeId::NONE,
                },
                NodeData::Stmt(s) => match f[s].kind {
                    StmtKind::Class(c) => b.class_scope[c.idx()],
                    StmtKind::Interface(i) => b.interface_scope[i.idx()],
                    StmtKind::TypeAlias(a) => b.alias_scope[a.idx()],
                    // "If lastLocation is the name of a namespace or enum, skip the parent"
                    StmtKind::Enum(e) if below != f.name(node) => b.enum_scope[e.idx()],
                    StmtKind::For { body, .. }
                    | StmtKind::ForIn { body, .. }
                    | StmtKind::ForOf { body, .. } => b.stmt_scope[body.idx()],
                    _ => b.stmt_scope[s.idx()],
                },
                _ => ScopeId::NONE,
            };
            if scope.is_some() {
                return scope;
            }
            (below, node) = (node, f.parent(node));
        }
    }

    /// The scope of member `m`'s name and initializer. `members` only creates a
    /// `ScopeKind::PropertyDeclaration` around expressions and doesn't store it.
    fn scope_of_property_declaration(&mut self, m: MemberId) -> ScopeId {
        let (enclosing_scope, owner) = (self.b.member_scope[m.idx()], self.b.member_owner[m.idx()]);
        let constructor = match owner {
            MemberOwner::Class(class)
                if self.f[m].kind == MemberKind::Property && !self.is_static(m, owner) =>
            {
                self.find_constructor_declaration(self.f[class].members)
            }
            _ => FnId::NONE,
        };
        if constructor.is_none() || enclosing_scope.is_none() {
            return enclosing_scope;
        }
        let current = std::mem::replace(&mut self.scope, enclosing_scope);
        let scope = self.push_scope(
            ScopeKind::PropertyDeclaration(m, constructor),
            SymbolId::NONE,
        );
        self.scope = current;
        scope
    }

    fn finish(&mut self) {
        self.list_nested_names();
        // Resolves names, now that everything is declared.
        let idents = std::mem::take(&mut self.idents);
        let has_jsx = !self.f.jsx.is_empty();
        let mut recently_resolved = [(ScopeId::NONE, Atom::NONE, None, ScopeId::NONE); 256];
        for &(expr, scope) in &idents {
            let ExprKind::Ident(name) = self.f[expr].kind else {
                continue;
            };
            // `getResolvedSymbol`: a missing identifier isn't resolved, although a declaration
            // whose name is missing is named "".
            if name == known::empty {
                continue;
            }
            let key = u64::from(scope.0) << 32 | u64::from(name.0);
            let slot = (key.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 56) as usize;
            let recent = &mut recently_resolved[slot];
            if (recent.0, recent.1) != (scope, name) {
                let mut innermost_namespace = ScopeId::NONE;
                let symbol = self.resolve(scope, name, &mut innermost_namespace);
                *recent = (scope, name, symbol, innermost_namespace);
            }
            let innermost_namespace = recent.3;
            let Some(symbol) = recent.2 else {
                self.b.arguments_objects.push(expr);
                continue;
            };
            self.b.expr_symbol[expr.idx()] = symbol;
            // There are two for every `<div></div>`, and only the baseline writers resolve them.
            if has_jsx
                && matches!(self.b.parent_of_expr(expr), Parent::Expr(x)
                if matches!(self.f[x].kind, ExprKind::Jsx(j) if self.f[j].tag == expr || self.f[j].close_tag == expr))
                && self.is_intrinsic_jsx_identifier(expr)
            {
                continue;
            }
            if symbol.is_some() && innermost_namespace.is_some() {
                cold_path();
                (self.b.idents_out_of_namespaces).push((expr, innermost_namespace));
            }
            if symbol.is_none() {
                self.b.free_idents.push((expr, scope));
            } else if self.b.symbols[symbol.idx()].flags & (SymFlags::VALUE | SymFlags::ALIAS)
                == SymFlags::ALIAS
            {
                // This tests for `ALIAS` without `VALUE`, not just for a missing `VALUE`. A conflicting
                // declaration overwrites a local's `ExportSymbol` with its own symbol, which may be
                // neither a value nor an alias.
                self.b.alias_idents.push((expr, scope));
            }
        }
        self.idents = idents;
        self.b.has_signature_that_names_a_local = self.has_signature_that_names_a_local.get();
        let assigned = std::mem::take(&mut self.assigned);
        for &expr in &assigned {
            let symbol = self.b.expr_symbol[expr.idx()];
            if symbol.is_some() {
                self.b.symbols[symbol.idx()].flags |= SymFlags::ASSIGNED;
                self.b.assignments.push((symbol, expr));
            }
        }
        self.assigned = assigned;
        self.b.assignments.sort_numbers();
        self.b.type_query_operands.sort_numbers();
        // A pattern with a default is gone through for its own assignment and for the pattern around it.
        self.b.assignment_patterns.sort_numbers();
        self.b.assignment_patterns.dedup();
        self.b.lists_assignment_patterns = true;
        self.b.unchecked_exprs.sort_numbers();
        self.b.unchecked_types.sort_numbers();
        self.b.resolved_on_demand.sort_numbers();
        self.b.free_idents.sort_by_number(|f| f.0);
        self.b.yields.sort_by_number(|it| it.0);
        self.b.exits.sort_by_number(|it| it.0);
        self.b.alias_idents.sort_by_number(|a| a.0);
        (self.b.idents_out_of_namespaces).sort_by_number(|it| it.0);
        self.b.arguments_objects.sort_numbers();
        // `checkUnmatchedJSDocParameters`: a function that refers to `arguments` is checked less
        // strictly.
        let f = self.f;
        // FOR SPEED: no identifier is named `arguments` unless the text has the word or an escape.
        let has_the_name = !f.functions_with_param_tags.is_empty()
            && (bun_core::strings::contains(&f.text, b"arguments")
                || bun_core::strings::contains(&f.text, b"\\u"));
        let mut errors = f.jsdoc_param_errors.iter().enumerate().peekable();
        for &func in f.functions_with_param_tags.iter() {
            let contains_arguments = has_the_name && self.contains_arguments_reference(func);
            while let Some((index, (_, diagnostic))) = errors.next_if(|error| error.1.0 == func) {
                if (diagnostic.code == 8029) == contains_arguments {
                    self.b.jsdoc_param_errors.push(index as u32);
                }
            }
        }
        self.b
            .infer_positions
            .as_mut_slice()
            .shared_sort_unstable_by_key(|p| p.0);
        self.bind_deferred_expando_assignments();
        // Flatten the tables.
        self.b.tables.reserve_exact(self.tables.len());
        self.b
            .entries
            .reserve_exact(self.tables.iter().map(|table| table.len()).sum());
        for table in &self.tables {
            self.b.entries.extend_from_slice(table.entries());
            self.b.tables.push(self.b.entries.len() as u32);
        }
        fill_name_slots(&self.b.tables, &self.b.entries, &mut self.b.name_slots);
        debug_assert_eq!(
            self.b.nested_names,
            nested_names_of(&self.b.scopes, &self.b.tables, &self.b.entries)
        );
        // Write out the labels' edges.
        let used_labels = self.label_edges.iter().filter(|it| it.node.is_some());
        let edge_count = used_labels.map(|it| it.edges.len()).sum();
        self.b.flow_edges.reserve_exact(edge_count);
        for node in &mut self.b.flow {
            let (Flow::Label { start, len } | Flow::Loop { start, len }) = node else {
                continue;
            };
            let edges = &self.label_edges[*start as usize].edges;
            (*start, *len) = (self.b.flow_edges.len() as u32, edges.len() as u32);
            for &edge in edges.iter() {
                self.b.flow_edges.push(edge);
            }
        }
        (
            self.b.flow_depth,
            self.b.has_loop_types_that_depend_on_order,
        ) = measure_flow(&self.b.flow, &self.b.flow_edges, &self.b.flow_shared);
        // `collectExternalModuleReferences`
        let uses = self.f.specifier_uses.iter();
        let dynamic =
            uses.filter(|u| u.kind.is_dynamic() && !u.kind.is_source_phase() && u.spec.is_some());
        let mut dynamic: Vec<(u32, Atom)> = dynamic.map(|u| (u.pos, u.spec)).collect();
        dynamic.sort_by_number(|dynamic| dynamic.0);
        let dynamic = dynamic.iter().map(|dynamic| dynamic.1);
        self.b.specifiers.extend(dynamic);
        let mut seen = crate::util::FxHashSet::with_capacity_and_hasher(
            self.b.specifiers.len(),
            crate::util::FxBuild,
        );
        self.b.specifiers.retain(|s| seen.insert(*s));
        if !self.b.ambient_specifiers.is_empty() {
            self.b.ambient_specifiers.retain(|s| seen.insert(*s));
        }
        if !self.b.module_augmentations.is_empty() {
            self.b.module_augmentations.retain(|s| seen.insert(*s));
        }
        self.finish_runtime_bindings();
    }

    /// Moves `items[first..]` to the end of `ids`. Returns their start and length.
    fn list(ids: &mut Vec<u32>, items: &mut Vec<u32>, first: usize) -> (u32, u32) {
        let (start, len) = (ids.len() as u32, (items.len() - first) as u32);
        if len != 0 {
            ids.extend_from_slice(&items[first..]);
            items.truncate(first);
        }
        (start, len)
    }

    // ───────────────────────────── statements ─────────────────────────────

    /// `bindChildren` for a block, the body of a namespace or the file.
    fn stmts(&mut self, list: IdList<StmtId>, parent: Parent) {
        self.statement_lists.push(list);
        if self.flow == UNREACHABLE {
            // `bindEachChild`
            for s in self.f.ids(list) {
                self.stmt(s, parent);
            }
        } else {
            // `bindEachStatementFunctionsFirst`: function declarations are hoisted to the top of
            // the block.
            for s in self.f.ids(list) {
                if matches!(self.f[s].kind, StmtKind::Fn(_)) {
                    self.stmt(s, parent);
                }
            }
            for s in self.f.ids(list) {
                if !matches!(self.f[s].kind, StmtKind::Fn(_)) {
                    self.stmt(s, parent);
                }
            }
        }
        self.statement_lists.pop();
    }

    /// `IsImplicitlyExportedJSDocDeclaration`: a declaration from a `@typedef` or a `@callback` at
    /// the top level of a module. `bind_block_scoped_declaration` checks whether the file is a
    /// module.
    fn is_implicitly_exported(&self, flags: Flags) -> bool {
        flags.contains(Flags::REPARSED)
            && matches!(
                self.b.scopes[self.declaration_scope().idx()].kind,
                ScopeKind::File
            )
    }

    /// Binds the type that a `@type` tag assigns to `owner`, if any.
    #[inline]
    fn jsdoc_type(&mut self, owner: JsDocTypeOwner) {
        if self.f.jsdoc_types.is_empty() {
            return;
        }
        let ty = self.f.jsdoc_type(owner);
        if ty.is_some() {
            self.ty(ty);
        }
    }

    fn optional_stmt(&mut self, s: StmtId, parent: Parent) {
        if s.is_some() {
            self.stmt(s, parent);
        }
    }

    fn stmt(&mut self, id: StmtId, parent: Parent) {
        if self.is_out_of_stack() {
            return;
        }
        self.b.stmt_parent[id.idx()] = parent.into();
        self.b.stmt_scope[id.idx()] = self.scope;
        self.b.stmt_flow[id.idx()] = self.flow;
        let outer_is_reached = std::mem::replace(&mut self.is_reached, self.flow != UNREACHABLE);
        let me = Parent::Stmt(id);
        let counted = self.yields.len();
        let kind = self.f[id].kind;
        // `checkDecorators` never reaches the decorators of a statement that isn't a class. A
        // class's decorators are bound with it.
        if self.has_decorated_statements {
            cold_path();
            for modifier in self.f.stmt_modifiers(id).iter() {
                if let ModifierKind::Decorator(decorator) = self.f[modifier].kind
                    && !matches!(kind, StmtKind::Class(_))
                {
                    self.unchecked_expr(decorator, me);
                }
            }
        }
        match kind {
            StmtKind::Empty | StmtKind::Debugger => {}
            StmtKind::Expr(e) => {
                self.expr(e, me);
                // `bindForStatement` binds its initializer, which is not an `ExpressionStatement`.
                let is_part_of_parent = matches!(parent, Parent::Stmt(owner)
                    if matches!(self.f[owner].kind, StmtKind::For { init, .. } if init == id));
                if !is_part_of_parent {
                    self.maybe_call_flow(e);
                }
            }
            StmtKind::Directive { expr, .. } => self.expr(expr, me),
            StmtKind::Var(decls) => {
                for d in decls.iter() {
                    self.b.var_stmt[d.idx()] = id;
                    self.var_decl(d, false);
                }
            }
            StmtKind::Fn(func) => {
                self.bind_block_scoped_declaration(
                    Decl::Fn(func),
                    SymFlags::FUNCTION,
                    SymFlags::FUNCTION_EXCLUDES,
                );
                let has_scope = self.push_implicit_block_scope(id, func);
                self.func(func, FnOwner::Stmt(id));
                self.pop_runtime_scope(has_scope);
            }
            StmtKind::Class(class) => {
                self.bind_block_scoped_declaration(
                    Decl::Class(class),
                    SymFlags::CLASS,
                    SymFlags::CLASS_EXCLUDES,
                );
                self.class(class, ClassOwner::Stmt(id));
            }
            StmtKind::Interface(interface) => {
                let i = &self.f[interface];
                self.bind_block_scoped_declaration(
                    Decl::Interface(interface),
                    SymFlags::INTERFACE,
                    SymFlags::INTERFACE_EXCLUDES,
                );
                // `ContainerFlagsIsInterface`: a `this` inside it doesn't affect the enclosing
                // container.
                let seen_this = std::mem::replace(&mut self.seen_this, false);
                self.b.interface_scope[interface.idx()] =
                    self.push_scope(ScopeKind::Interface(interface), SymbolId::NONE);
                self.type_params(i.type_params, FnId::NONE);
                self.heritage_types(i.extends);
                let was_unchecked = std::mem::replace(&mut self.is_unchecked, true);
                self.heritage_types(i.other_heritage);
                self.is_unchecked = was_unchecked;
                self.members(i.members, MemberOwner::Interface(interface));
                self.pop_scope();
                self.b.interface_contains_this[interface.idx()] = self.seen_this;
                self.seen_this = seen_this;
            }
            StmtKind::TypeAlias(alias) => {
                let a = &self.f[alias];
                // `file` declares a top-level declaration that comes from a JSDoc tag, after
                // everything else.
                if !self.is_implicitly_exported(a.flags) {
                    self.bind_block_scoped_declaration(
                        Decl::Alias(alias),
                        SymFlags::TYPE_ALIAS,
                        SymFlags::TYPE_ALIAS_EXCLUDES,
                    );
                }
                self.b.alias_scope[alias.idx()] =
                    self.push_scope(ScopeKind::TypeAlias(alias), SymbolId::NONE);
                self.type_params(a.type_params, FnId::NONE);
                self.by_alias = true;
                self.ty(a.ty);
                self.by_alias = false;
                self.pop_scope();
            }
            StmtKind::Enum(e) => {
                let decl = &self.f[e];
                // `bindEnumDeclaration`
                let (flags, excludes) = if decl.flags.contains(Flags::CONST) {
                    (SymFlags::CONST_ENUM, SymFlags::CONST_ENUM_EXCLUDES)
                } else {
                    (SymFlags::REGULAR_ENUM, SymFlags::REGULAR_ENUM_EXCLUDES)
                };
                let symbol = self.bind_block_scoped_declaration(Decl::Enum(e), flags, excludes);
                let exports = self.get_exports(symbol);
                self.b.enum_scope[e.idx()] = self.push_scope(ScopeKind::Enum(e), symbol);
                for m in decl.members.iter() {
                    // `bindPropertyOrMethodOrAccessor`
                    self.declare_symbol(
                        exports,
                        symbol,
                        Decl::EnumMember(m),
                        SymFlags::ENUM_MEMBER,
                        SymFlags::ENUM_MEMBER_EXCLUDES,
                    );
                    self.b.enum_member_owner[m.idx()] = e;
                    if self.f[m].computed_name.is_some() {
                        self.expr(self.f[m].computed_name, Parent::EnumInit(m));
                    }
                    if self.f[m].init.is_some() {
                        self.expr(self.f[m].init, Parent::EnumInit(m));
                    }
                }
                self.pop_scope();
            }
            StmtKind::Module(m) => {
                let outside = self.returns.len();
                self.module(m, parent);
                // `forEachReturnStatement` doesn't visit a namespace.
                self.returns.truncate(outside);
            }
            StmtKind::Return(e) => {
                self.returns.push(id.0);
                let is_reached = self.flow != UNREACHABLE;
                if e.is_some() {
                    self.expr(e, me);
                }
                if self.return_target.is_some() {
                    self.add_edge(self.return_target, self.flow);
                }
                self.flow = UNREACHABLE;
                self.has_flow_effects |= is_reached;
            }
            StmtKind::Throw(e) => {
                let is_reached = self.flow != UNREACHABLE;
                self.expr(e, me);
                self.flow = UNREACHABLE;
                self.has_flow_effects |= is_reached;
            }
            StmtKind::If { test, yes, no } => {
                let (then_label, else_label, post) = (
                    self.branch_label(),
                    self.branch_label(),
                    self.branch_label(),
                );
                self.condition(test, me, then_label, else_label);
                self.flow = self.finish_label(then_label);
                self.stmt(yes, me);
                self.add_edge(post, self.flow);
                self.flow = self.finish_label(else_label);
                self.optional_stmt(no, me);
                self.add_edge(post, self.flow);
                self.flow = self.finish_label(post);
            }
            StmtKind::While { test, body } => {
                let (pre, pre_body, post) =
                    (self.loop_label(), self.branch_label(), self.branch_label());
                self.enter_loop(pre);
                self.condition(test, me, pre_body, post);
                self.flow = self.finish_label(pre_body);
                self.iteration(body, me, post, pre, pre);
                self.add_edge(pre, self.flow);
                self.flow = self.finish_label(post);
            }
            StmtKind::DoWhile { body, test } => {
                let (pre, pre_condition, post) =
                    (self.loop_label(), self.branch_label(), self.branch_label());
                self.enter_loop(pre);
                self.iteration(body, me, post, pre_condition, pre_condition);
                self.add_edge(pre_condition, self.flow);
                self.flow = self.finish_label(pre_condition);
                self.condition(test, me, pre, post);
                self.flow = self.finish_label(post);
            }
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => {
                self.push_scope(ScopeKind::Block, SymbolId::NONE);
                let (pre, pre_body, pre_increment, post) = (
                    self.loop_label(),
                    self.branch_label(),
                    self.branch_label(),
                    self.branch_label(),
                );
                self.optional_stmt(init, me);
                self.enter_loop(pre);
                self.condition(test, me, pre_body, post);
                self.flow = self.finish_label(pre_body);
                // `bindForStatement`: `continue` with a label of the loop re-enters the loop
                // without the incrementor.
                self.iteration(body, me, post, pre_increment, pre);
                self.add_edge(pre_increment, self.flow);
                self.flow = self.finish_label(pre_increment);
                if update.is_some() {
                    self.expr(update, me);
                }
                self.add_edge(pre, self.flow);
                self.flow = self.finish_label(post);
                self.pop_scope();
            }
            StmtKind::ForIn { left, expr, body }
            | StmtKind::ForOf {
                left, expr, body, ..
            } => {
                self.push_scope(ScopeKind::Block, SymbolId::NONE);
                let (pre, post) = (self.loop_label(), self.branch_label());
                // `checkForOfStatement` checks the right side only through the declared variable. `for (var of X)` declares none.
                if matches!(self.f[id].kind, StmtKind::ForOf { .. })
                    && matches!(self.f[left].kind, StmtKind::Var(decls) if decls.is_empty())
                {
                    self.unchecked_expr(expr, me);
                } else {
                    self.expr(expr, me);
                }
                self.enter_loop(pre);
                self.add_edge(post, self.flow);
                self.b.stmt_parent[left.idx()] = me.into();
                self.b.stmt_scope[left.idx()] = self.scope;
                match self.f[left].kind {
                    StmtKind::Var(decls) => {
                        for d in decls.iter() {
                            self.b.var_stmt[d.idx()] = left;
                            self.var_decl(d, true);
                        }
                    }
                    StmtKind::Expr(target) => {
                        self.expr(target, Parent::Stmt(left));
                        self.assignment_target(target);
                    }
                    _ => {}
                }
                self.iteration(body, me, post, pre, pre);
                self.add_edge(pre, self.flow);
                self.flow = self.finish_label(post);
                self.pop_scope();
            }
            // `GetContainerFlags` has no case for a `WithStatement`, so it has no locals, and
            // `bindEachChild` binds its object and then its statement.
            StmtKind::With { object, body } => {
                self.expr(object, me);
                let has_scope = self.push_runtime_scope(ScopeKind::With(id));
                self.stmt(body, me);
                self.pop_runtime_scope(has_scope);
            }
            StmtKind::Block(list) => {
                self.push_scope(ScopeKind::Block, SymbolId::NONE);
                self.stmts(list, me);
                self.pop_scope();
            }
            StmtKind::Switch { expr, cases } => self.switch(id, expr, cases),
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => self.try_stmt(id, block, param, handler, finalizer),
            StmtKind::Break(label) => self.jump(label, Jump::Break),
            StmtKind::Continue(label) => self.jump(label, Jump::Continue),
            StmtKind::Labeled { label, body } => {
                // `bindChildren`: nothing is reported for an unreachable labeled statement.
                let is_reached = self.flow != UNREACHABLE;
                let post = self.branch_label();
                self.labels.push((label, post, FlowId::NONE, false));
                self.stmt(body, me);
                if self.labels.pop().is_some_and(|l| !l.3) && is_reached {
                    self.b.unused_labels.push(id);
                }
                self.add_edge(post, self.flow);
                self.flow = self.finish_label(post);
            }
            StmtKind::Import(import) => {
                let i = &self.f[import];
                self.b.import_scope[import.idx()] = self.scope;
                // `resolveImportsAndModuleAugmentations` skips the specifier of a source phase import.
                if i.phase != ImportPhase::Source {
                    self.statement_specifier(i.spec, parent);
                } else if i.default.is_some() {
                    let flags = SymFlags::FUNCTION_SCOPED_VARIABLE | SymFlags::TRANSIENT;
                    let target = self.new_symbol(flags, i.default);
                    let declarations = &mut self.b.symbols[target.idx()].decls;
                    declarations.push(Decl::ImportDefault(import));
                    self.b.source_phase_targets.push((import, target));
                }
                let (alias, excludes) = (SymFlags::ALIAS, SymFlags::ALIAS_EXCLUDES);
                let default = i.default.is_some().then_some(Decl::ImportDefault(import));
                let namespace = i
                    .namespace
                    .is_some()
                    .then_some(Decl::ImportNamespace(import));
                let named = i.named.iter().map(Decl::ImportSpec);
                for decl in default.into_iter().chain(namespace).chain(named) {
                    self.declare_symbol_and_add_to_symbol_table(decl, alias, excludes);
                }
            }
            StmtKind::ImportEquals(import) => {
                let i = &self.f[import];
                if let ImportEqualsTarget::Require(spec) = i.target {
                    self.statement_specifier(spec, parent);
                }
                // `checkExternalImportOrExportDeclaration` reports it (1141) and doesn't check it.
                if i.expression.is_some() {
                    self.unchecked_expr(i.expression, me);
                }
                self.declare_symbol_and_add_to_symbol_table(
                    Decl::ImportEquals(import),
                    SymFlags::ALIAS,
                    SymFlags::ALIAS_EXCLUDES,
                );
                self.b.import_equals_scope[import.idx()] = self.scope;
            }
            StmtKind::ExportNamed(export) => {
                let e = &self.f[export];
                self.statement_specifier(e.spec, parent);
                self.b.export_scope[export.idx()] = self.scope;
                for spec in e.items.iter() {
                    self.declare_symbol_and_add_to_symbol_table(
                        Decl::ExportSpec(spec),
                        SymFlags::ALIAS | SymFlags::EXPORT_ONLY,
                        SymFlags::ALIAS_EXCLUDES,
                    );
                }
            }
            // `bindExportDeclaration`
            StmtKind::ExportStar { spec, alias, .. } => {
                self.statement_specifier(spec, parent);
                let (decl, flags) = (
                    Decl::ExportStarAs(id),
                    SymFlags::ALIAS | SymFlags::EXPORT_ONLY,
                );
                let container = self.container_symbol();
                if container.is_none() {
                    // "Export * in some sort of block construct"
                    if alias.is_some() {
                        self.bind_anonymous_declaration(decl, flags, alias);
                    }
                } else if alias.is_none() {
                    self.b.export_stars.push((container, id));
                } else {
                    let exports = self.get_exports(container);
                    self.declare_symbol(exports, container, decl, flags, SymFlags::ALIAS_EXCLUDES);
                }
            }
            StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                self.jsdoc_type(JsDocTypeOwner::Export(id));
                self.expr(e, me);
                // `ExpressionIsAlias`: `export default name` aliases all meanings of `name`, and a
                // class expression aliases the class.
                let flags = if expression_is_alias(self.f, e) {
                    SymFlags::ALIAS
                } else {
                    SymFlags::PROPERTY
                } | SymFlags::EXPORT_ONLY;
                // `bindExportAssignment`
                let container = self.container_symbol();
                let decl = Decl::ExportExpr(id);
                if container.is_some() {
                    let exports = self.get_exports(container);
                    let symbol =
                        self.declare_symbol(exports, container, decl, flags, SymFlags::all());
                    // "Ensure export assignments have a ValueDeclaration set."
                    if matches!(self.f[id].kind, StmtKind::ExportAssign(_)) {
                        Self::set_value_declaration(&mut self.b.symbols[symbol.idx()]);
                    }
                } else {
                    self.bind_anonymous_declaration(decl, flags, self.get_declaration_name(decl));
                }
                self.b.expr_scope.insert(e, self.scope);
            }
            StmtKind::ExportAsNamespace(name) => {
                // `bindNamespaceExportDeclaration`: only a statement of a declaration file that is
                // a module.
                if self.f.kind == FileKind::Declaration
                    && self.f.has_module_syntax
                    && matches!(parent, Parent::File)
                {
                    let flags = SymFlags::ALIAS | SymFlags::EXPORT_ONLY;
                    let symbol = self.bind_anonymous_declaration(Decl::UmdGlobal(id), flags, name);
                    self.b.umd_globals.push((name, symbol));
                }
            }
        }
        // `forEachYieldExpression` doesn't descend into any of these.
        if matches!(
            kind,
            StmtKind::Enum(_)
                | StmtKind::Interface(_)
                | StmtKind::Module(_)
                | StmtKind::TypeAlias(_)
                | StmtKind::Fn(_)
        ) {
            cold_path();
            self.yields.truncate(counted);
        }
        self.is_reached = outer_is_reached;
    }

    /// `bindBreakOrContinueStatement`
    fn jump(&mut self, label: Atom, kind: Jump) {
        // `bindChildren`: an unreachable statement is ignored and doesn't count as a use of the
        // label.
        if self.flow == UNREACHABLE {
            return;
        }
        let target = if label.is_some() {
            self.labels
                .iter_mut()
                .rev()
                .find(|l| l.0 == label)
                .map_or(FlowId::NONE, |l| {
                    l.3 = true;
                    match kind {
                        Jump::Continue => l.2,
                        Jump::Break => l.1,
                    }
                })
        } else if kind == Jump::Continue {
            self.continue_target
        } else {
            self.break_target
        };
        // `bindBreakOrContinueFlow`: without a target, control falls through.
        if target.is_some() {
            self.add_edge(target, self.flow);
            self.flow = UNREACHABLE;
            self.has_flow_effects = true;
        }
    }

    /// `bindIterativeStatement`. `labeled_continue` is the target of `continue label` if `label`
    /// labels this loop.
    fn iteration(
        &mut self,
        body: StmtId,
        parent: Parent,
        break_target: FlowId,
        continue_target: FlowId,
        labeled_continue: FlowId,
    ) {
        let saved = (self.break_target, self.continue_target);
        self.break_target = break_target;
        self.continue_target = continue_target;
        // `setContinueTarget`
        if let Parent::Stmt(loop_stmt) = parent {
            let mut at = loop_stmt;
            let mut depth = self.labels.len();
            while let Parent::Stmt(p) = self.b.parent_of_stmt(at)
                && matches!(self.f[p].kind, StmtKind::Labeled { .. })
                && depth > 0
            {
                depth -= 1;
                self.labels[depth].2 = labeled_continue;
                at = p;
            }
        }
        self.stmt(body, parent);
        (self.break_target, self.continue_target) = saved;
    }

    /// `maybeBindExpressionFlowIfCall`: only for an unparenthesized call, so not for `(f())`.
    fn maybe_call_flow(&mut self, e: ExprId) {
        if let ExprKind::Call(c) = self.f[e].kind
            && !is_parenthesized(self.f, e)
        {
            let callee = self.f[c].callee;
            // `super(..)` got its own flow node when it was bound.
            if !matches!(self.f[callee].kind, ExprKind::Super) && is_dotted_name(self.f, callee) {
                self.flow_call(e);
            }
        }
    }

    fn call_flow_of_comma_operand(&mut self, e: ExprId) {
        let before = self.flow;
        self.maybe_call_flow(e);
        self.b.has_calls_in_comma_expressions |= self.flow != before;
    }

    fn switch(&mut self, id: StmtId, expr: ExprId, cases: Span<CaseId>) {
        let me = Parent::Stmt(id);
        let post = self.branch_label();
        self.expr(expr, me);
        let saved = (self.break_target, self.pre_switch);
        self.break_target = post;
        self.pre_switch = self.flow;
        self.push_scope(ScopeKind::Block, SymbolId::NONE);
        // `bindCaseBlock`: only the bare keyword, so not `(true)`.
        let is_narrowing = matches!(self.f[expr].kind, ExprKind::True)
            && !is_parenthesized(self.f, expr)
            || self.is_narrowing_expression(expr);
        let mut fallthrough = UNREACHABLE;
        let n = cases.len();
        let mut i = 0;
        while i < n {
            let start = i;
            while self.f[cases.at(i)].body.is_empty() && i + 1 < n {
                if fallthrough == UNREACHABLE {
                    self.flow = self.pre_switch;
                }
                self.case(cases.at(i), id);
                i += 1;
            }
            let pre_case = self.branch_label();
            let entered = if is_narrowing && self.pre_switch != UNREACHABLE {
                self.set_flow_node_referenced(self.pre_switch);
                self.new_flow(Flow::Switch {
                    before: self.pre_switch,
                    stmt: id,
                    from: start as u32,
                })
            } else {
                self.pre_switch
            };
            self.add_edge(pre_case, entered);
            self.add_edge(pre_case, fallthrough);
            self.flow = self.finish_label(pre_case);
            self.case(cases.at(i), id);
            fallthrough = self.flow;
            if i + 1 < n && self.flow != UNREACHABLE {
                self.b.case_fallthrough[cases.at(i).idx()] = self.flow;
            }
            i += 1;
        }
        self.pop_scope();
        self.add_edge(post, self.flow);
        let has_default = cases.iter().any(|c| self.f[c].test.is_none());
        if !has_default {
            // `createFlowSwitchClause` creates a node even if the expression never completes.
            // `bindChildren`: an unreachable statement is ignored.
            let none = if self.is_reached {
                self.set_flow_node_referenced(self.pre_switch);
                self.new_flow(Flow::Switch {
                    before: self.pre_switch,
                    stmt: id,
                    from: Flow::NO_CLAUSE,
                })
            } else {
                UNREACHABLE
            };
            self.add_edge(post, none);
        }
        (self.break_target, self.pre_switch) = saved;
        self.flow = self.finish_label(post);
    }

    fn case(&mut self, case: CaseId, stmt: StmtId) {
        self.b.case_stmt[case.idx()] = stmt;
        let c = &self.f[case];
        if c.test.is_some() {
            let saved = self.flow;
            self.flow = self.pre_switch;
            self.expr(c.test, Parent::Case(case));
            self.flow = saved;
        }
        // `bindCaseOrDefaultClause`: in source order, including function declarations.
        for s in self.f.ids(c.body) {
            self.stmt(s, Parent::Stmt(stmt));
        }
    }

    fn try_stmt(
        &mut self,
        id: StmtId,
        block: StmtId,
        param: VarDeclId,
        handler: StmtId,
        finalizer: StmtId,
    ) {
        let me = Parent::Stmt(id);
        let saved = (self.return_target, self.exception_target);
        let normal_exit = self.branch_label();
        let return_label = self.branch_label();
        let mut exception_label = self.branch_label();
        if finalizer.is_some() {
            self.return_target = return_label;
        }
        self.add_edge(exception_label, self.flow);
        self.exception_target = exception_label;
        self.stmt(block, me);
        self.add_edge(normal_exit, self.flow);
        if handler.is_some() {
            self.flow = self.finish_label(exception_label);
            exception_label = self.branch_label();
            self.add_edge(exception_label, self.flow);
            self.exception_target = exception_label;
            self.push_scope(ScopeKind::Block, SymbolId::NONE);
            if param.is_some() {
                self.b.var_stmt[param.idx()] = id;
                self.var_decl(param, false);
            }
            self.stmt(handler, me);
            self.pop_scope();
            self.add_edge(normal_exit, self.flow);
        }
        (self.return_target, self.exception_target) = saved;
        if finalizer.is_some() {
            let finally_label = self.branch_label();
            // `combineFlowLists`: doesn't mark any flow node as referenced again, and a node that's
            // in two of the lists becomes an antecedent twice.
            let combined = self.edges_of(finally_label);
            for from in [normal_exit, exception_label, return_label] {
                let Label {
                    edges,
                    highest_edge,
                    ..
                } = &self.label_edges[self.edges_of(from)];
                let (edges, highest_edge) = (edges.clone(), *highest_edge);
                self.label_edges[combined].edges.extend(edges);
                let highest_of_combined = &mut self.label_edges[combined].highest_edge;
                highest_of_combined.0 = highest_of_combined.0.max(highest_edge.0);
            }
            self.flow = if self.has_edges(finally_label) {
                self.node_of(finally_label)
            } else {
                UNREACHABLE
            };
            self.stmt(finalizer, me);
            if self.flow != UNREACHABLE {
                // Control leaves the block the same way it entered: by returning, by throwing, or
                // normally.
                let (before, label) = (self.flow, self.node_of(finally_label));
                if self.return_target.is_some() && self.has_edges(return_label) {
                    let instead = self.node_of(return_label);
                    let reduced = self.new_flow(Flow::Reduce {
                        before,
                        label,
                        instead,
                    });
                    self.add_edge(self.return_target, reduced);
                }
                if self.exception_target.is_some() && self.has_edges(exception_label) {
                    let instead = self.node_of(exception_label);
                    let reduced = self.new_flow(Flow::Reduce {
                        before,
                        label,
                        instead,
                    });
                    self.add_edge(self.exception_target, reduced);
                }
                self.flow = if self.has_edges(normal_exit) {
                    let instead = self.node_of(normal_exit);
                    self.new_flow(Flow::Reduce {
                        before,
                        label,
                        instead,
                    })
                } else {
                    UNREACHABLE
                };
            }
        } else {
            self.flow = self.finish_label(normal_exit);
        }
    }

    fn module(&mut self, m: ModuleId, parent: Parent) {
        let decl = &self.f[m];
        let ambient = decl.flags.contains(Flags::AMBIENT) || self.f.kind == FileKind::Declaration;
        let state = self.module_instance_state(m);
        self.b.module_instance_state[m.idx()] = state;
        let instantiated = state != ModuleInstanceState::NonInstantiated;
        // `IsModuleAugmentationExternal`: it augments a module that is declared elsewhere.
        let is_augmentation = match parent {
            Parent::File => self.f.is_module_for(decl.name),
            Parent::Module(enclosing) => self.is_ambient_module_of_script(enclosing),
            _ => false,
        };
        // `bindModuleDeclaration`: a module that is declared here is a value regardless of its
        // contents.
        let (flags, excludes) =
            if instantiated || !matches!(decl.name, ModuleName::Ident(_)) && !is_augmentation {
                (SymFlags::VALUE_MODULE, SymFlags::VALUE_MODULE_EXCLUDES)
            } else {
                (SymFlags::NAMESPACE_MODULE, SymFlags::empty())
            };
        // `declareSymbolAndAddToSymbolTable`: the table is `b.container`'s, and a block is never
        // `b.container`. A declaration in a script, even inside a block, is global.
        let container = self.b.container_scope(self.scope);
        let is_in_file = matches!(self.b.scopes[container.idx()].kind, ScopeKind::File);
        let is_global = is_in_file && !self.f.is_module_for(decl.name);
        // `TryParsePattern`
        let is_pattern = matches!(decl.name, ModuleName::String(name) if name.is_some()
            && bun_core::strings::count_char(self.atoms.bytes(name), b'*') == 1);
        let symbol = match decl.name {
            // `getDeclarationName`: every pattern with import attributes has a name that nothing else has.
            // `mergePatternAmbientModules` merges those whose attributes are the same.
            ModuleName::String(name)
                if is_pattern && decl.attributes.is_some() && !is_augmentation =>
            {
                self.bind_anonymous_declaration(Decl::Module(m), flags, name)
            }
            ModuleName::String(name)
                if is_in_file || self.enclosing_ambient_module(container).is_some() =>
            {
                // `collectModuleReferences`: a module augmentation must resolve its module, like an
                // import. A statement of a script declares the module itself.
                if !matches!(parent, Parent::File) {
                    self.statement_specifier(name, parent);
                } else if self.f.is_module_for(decl.name) && ambient && name.is_some() {
                    self.b.module_augmentations.push(name);
                }
                // `declareSymbol(GetLocals(container), ..)`: one symbol in each container.
                match self
                    .ambient_modules_by_name
                    .get(&(container, name))
                    .copied()
                {
                    Some(symbol) => {
                        self.add_declaration_to_symbol(symbol, Decl::Module(m), flags);
                        symbol
                    }
                    None => {
                        let symbol = self.bind_anonymous_declaration(Decl::Module(m), flags, name);
                        self.b.ambient_modules.push((name, symbol, is_global));
                        (self.ambient_modules_by_name).insert((container, name), symbol);
                        symbol
                    }
                }
            }
            // `declareClassMember`: no name resolves to it there.
            ModuleName::Ident(name) if decl.flags.contains(Flags::CLASS_ELEMENT) => {
                self.bind_anonymous_declaration(Decl::Module(m), flags, name)
            }
            // `declareModuleMember`: with a quoted name it is a local of its container, under a
            // name that nothing can refer to. 2435
            ModuleName::Ident(_) | ModuleName::String(_) | ModuleName::Global => {
                self.declare_symbol_and_add_to_symbol_table(Decl::Module(m), flags, excludes)
            }
        };
        // `bindModuleDeclaration`
        if let ModuleName::String(name) = decl.name
            && !is_augmentation
            && is_pattern
        {
            self.b.pattern_ambient_modules.push((name, symbol));
        }
        // Names in the attributes don't resolve to what the module declares.
        if decl.attributes.is_some() {
            self.ty(decl.attributes);
        }
        // `collectModuleReferences`: anywhere else it augments nothing. 2669
        if decl.name == ModuleName::Global
            && is_augmentation
            && !self.b.global_augmentations.contains(&symbol)
        {
            self.b.global_augmentations.push(symbol);
        }
        self.get_exports(symbol);
        self.b.module_scope[m.idx()] = self.push_scope(ScopeKind::Module(m), symbol);
        // `setExportContextFlag`: in an ambient module that exports nothing explicitly, everything is exported.
        self.b.scopes[self.scope.idx()].is_export_context =
            ambient && !has_export_declarations(self.f, decl.body);
        // `GetContainerFlags`: the body starts a new control flow, and no outer narrowing applies.
        let saved = (
            self.flow,
            self.break_target,
            self.continue_target,
            self.return_target,
            self.exception_target,
            std::mem::take(&mut self.labels),
        );
        self.flow = self.new_flow(Flow::Start {
            outer: FlowId::NONE,
            arrow: false,
        });
        self.break_target = FlowId::NONE;
        self.continue_target = FlowId::NONE;
        self.return_target = FlowId::NONE;
        self.exception_target = FlowId::NONE;
        let seen_this = self.seen_this;
        self.stmts(decl.body, Parent::Module(m));
        self.seen_this = seen_this;
        (
            self.flow,
            self.break_target,
            self.continue_target,
            self.return_target,
            self.exception_target,
            self.labels,
        ) = saved;
        self.pop_scope();
        // `IsAmbientModule`
        if !matches!(decl.name, ModuleName::Ident(_)) {
            self.bind_commonjs_type_exports(symbol);
        }
    }

    /// `GetModuleInstanceState` for a module in the innermost of `statement_lists`.
    ///
    /// TypeScript discards the states of the nested modules once it has the answer, and recomputes
    /// them when it binds those modules. That's quadratic for namespaces nested in namespaces. Here
    /// they're cached, unless the query reached a module that was in progress, because then the
    /// results depend on where the query started.
    fn module_instance_state(&mut self, m: ModuleId) -> ModuleInstanceState {
        let mut states = InstanceStates {
            by_module: std::mem::take(&mut self.instance_states),
            answered: Vec::new(),
            reached_in_progress: false,
            ran_out_of_stack: false,
        };
        states
            .by_module
            .resize(self.f.modules.len(), InstanceState::Unknown);
        let mut outer = std::mem::take(&mut self.statement_lists);
        let state = self.instance_state_of_module(m, &mut outer, &mut states);
        self.statement_lists = outer;
        if states.reached_in_progress {
            for &answered in &states.answered {
                states.by_module[answered.idx()] = InstanceState::Unknown;
            }
        }
        self.b.ran_out_of_stack |= states.ran_out_of_stack;
        self.instance_states = states.by_module;
        state
    }

    /// `getModuleInstanceState`, and `getModuleInstanceStateCached` for the body. `outer` has the
    /// statement lists that enclose `m`, innermost last. A body that's queried while it's in
    /// progress contributes nothing. (A cycle through a statement always passes through a body.)
    fn instance_state_of_module(
        &self,
        m: ModuleId,
        outer: &mut Vec<IdList<StmtId>>,
        visited: &mut InstanceStates,
    ) -> ModuleInstanceState {
        let module = &self.f[m];
        if !module.has_body {
            return ModuleInstanceState::Instantiated;
        }
        match visited.by_module[m.idx()] {
            InstanceState::Known(state) => return state,
            InstanceState::InProgress => {
                visited.reached_in_progress = true;
                return ModuleInstanceState::NonInstantiated;
            }
            InstanceState::Unknown => {}
        }
        if !self.stack_check.is_safe_to_recurse() {
            visited.ran_out_of_stack = true;
            return ModuleInstanceState::Instantiated;
        }
        visited.by_module[m.idx()] = InstanceState::InProgress;
        outer.push(module.body);
        let mut state = ModuleInstanceState::NonInstantiated;
        for s in self.f.ids(module.body) {
            match self.instance_state_of_statement(s, outer, visited) {
                ModuleInstanceState::NonInstantiated => {}
                ModuleInstanceState::ConstEnumOnly => state = ModuleInstanceState::ConstEnumOnly,
                ModuleInstanceState::Instantiated => {
                    state = ModuleInstanceState::Instantiated;
                    break;
                }
            }
        }
        outer.pop();
        visited.by_module[m.idx()] = InstanceState::Known(state);
        visited.answered.push(m);
        state
    }

    /// `getModuleInstanceStateWorker`
    fn instance_state_of_statement(
        &self,
        s: StmtId,
        outer: &mut Vec<IdList<StmtId>>,
        visited: &mut InstanceStates,
    ) -> ModuleInstanceState {
        match self.f[s].kind {
            StmtKind::Interface(_) | StmtKind::TypeAlias(_) => ModuleInstanceState::NonInstantiated,
            StmtKind::Enum(e) if self.f[e].flags.contains(Flags::CONST) => {
                ModuleInstanceState::ConstEnumOnly
            }
            // `HasSyntacticModifier(node, ModifierFlagsExport)`
            StmtKind::Import(_)
                if (self
                    .f
                    .find_modifier(self.f.stmt_modifiers(s), Flags::EXPORT))
                .is_none() =>
            {
                ModuleInstanceState::NonInstantiated
            }
            StmtKind::ImportEquals(i) if !self.f[i].flags.contains(Flags::EXPORT) => {
                ModuleInstanceState::NonInstantiated
            }
            StmtKind::Module(m) => self.instance_state_of_module(m, outer, visited),
            // `type` on it or on a name has no effect.
            StmtKind::ExportNamed(e) if !self.f[e].has_module_specifier => {
                let mut state = ModuleInstanceState::NonInstantiated;
                for spec in self.f[e].items.iter() {
                    state =
                        state.max(self.instance_state_of_alias_target(spec, &outer[..], visited));
                    if state == ModuleInstanceState::Instantiated {
                        break;
                    }
                }
                state
            }
            _ => ModuleInstanceState::Instantiated,
        }
    }

    /// `getModuleInstanceStateForAliasTarget`
    fn instance_state_of_alias_target(
        &self,
        spec: ExportSpecId,
        outer: &[IdList<StmtId>],
        visited: &mut InstanceStates,
    ) -> ModuleInstanceState {
        let ExportSpec {
            local: name,
            local_pos,
            ..
        } = self.f[spec];
        // `export { "a" }`
        if matches!(self.f.text.get(local_pos as usize), Some(b'"' | b'\'')) {
            return ModuleInstanceState::Instantiated;
        }
        for depth in (0..outer.len()).rev() {
            let list = outer[depth];
            // In `namespace A.B`, `B` is the sole content of `A` and isn't in a block.
            if list.len() == 1 && is_nested_namespace(self.f, self.f.id_at(list, 0)) {
                continue;
            }
            let mut found: Option<ModuleInstanceState> = None;
            let mut enclosing_lists = outer[..=depth].to_vec();
            for s in self.f.ids(list) {
                if !self.stmt_has_name(s, name) {
                    continue;
                }
                let state = self.instance_state_of_statement(s, &mut enclosing_lists, visited);
                if found.is_none_or(|known| state > known) {
                    found = Some(state);
                }
                if found == Some(ModuleInstanceState::Instantiated) {
                    return ModuleInstanceState::Instantiated;
                }
                // The target of an import alias can't be determined here.
                if matches!(self.f[s].kind, StmtKind::ImportEquals(_)) {
                    found = Some(ModuleInstanceState::Instantiated);
                }
            }
            if let Some(found) = found {
                return found;
            }
        }
        // Not found, so it could be a value.
        ModuleInstanceState::Instantiated
    }

    /// `NodeHasName`
    fn stmt_has_name(&self, s: StmtId, name: Atom) -> bool {
        match self.f[s].kind {
            StmtKind::Fn(x) => self.f[x].name == name,
            StmtKind::Class(x) => self.f[x].name == name,
            StmtKind::Interface(x) => self.f[x].name == name,
            StmtKind::TypeAlias(x) => self.f[x].name == name,
            StmtKind::Enum(x) => self.f[x].name == name,
            StmtKind::Module(x) => match self.f[x].name {
                ModuleName::Ident(n) => n == name,
                ModuleName::Global => name == known::global,
                ModuleName::String(_) => false,
            },
            StmtKind::ImportEquals(x) => self.f[x].name == name,
            StmtKind::ExportAsNamespace(n) => n == name,
            StmtKind::Var(decls) => decls
                .iter()
                .any(|d| matches!(self.f[self.f[d].pat].kind, PatKind::Ident(n) if n == name)),
            _ => false,
        }
    }

    fn var_decl(&mut self, d: VarDeclId, always_assigned: bool) {
        let decl = &self.f[d];
        let mut flags = match decl.kind {
            VarKind::Var => SymFlags::FUNCTION_SCOPED_VARIABLE,
            _ => SymFlags::BLOCK_SCOPED_VARIABLE,
        };
        if matches!(
            decl.kind,
            VarKind::Const | VarKind::Using | VarKind::AwaitUsing
        ) {
            flags |= SymFlags::CONST;
        }
        let outer_is_reached = std::mem::replace(&mut self.is_reached, self.flow != UNREACHABLE);
        // `bindVariableDeclarationFlow`: in source order.
        self.pat(decl.pat, PatParent::Var(d), flags);
        if decl.ty.is_some() {
            self.ty(decl.ty);
        }
        if decl.init.is_some() {
            self.expr(decl.init, Parent::VarInit(d));
        }
        if decl.init.is_some() || always_assigned {
            self.initialized(decl.pat, Some(d));
        }
        self.is_reached = outer_is_reached;
    }

    /// `bindInitializedVariableFlow`
    fn initialized(&mut self, pat: PatId, decl: Option<VarDeclId>) {
        if matches!(self.f[pat].kind, PatKind::Ident(_) | PatKind::Missing) {
            return self.initialized_name(pat, decl);
        }
        // An explicit stack of the patterns left to visit. Recursion would need a stack check.
        let mut open: SmallVec<[PatId; 8]> = SmallVec::new();
        open.push(pat);
        while let Some(at) = open.pop() {
            match self.f[at].kind {
                // Anything that isn't a pattern, like the unnamed element in `[,]`.
                PatKind::Ident(_) | PatKind::Missing => {
                    self.initialized_name(at, decl.filter(|_| at == pat));
                }
                PatKind::Object(props) => open.extend(props.iter().rev().map(|p| self.f[p].value)),
                PatKind::Array(elems) => open.extend(elems.iter().rev().map(|e| self.f[e].pat)),
            }
        }
    }

    fn initialized_name(&mut self, at: PatId, decl: Option<VarDeclId>) {
        let target = match decl {
            Some(d) => FlowTarget::Var(d),
            None => FlowTarget::Pat(at),
        };
        self.flow_mutation(Flow::Assign {
            before: self.flow,
            target,
        });
    }

    fn pat(&mut self, pat: PatId, parent: PatParent, flags: SymFlags) {
        if self.is_out_of_stack() {
            return;
        }
        self.b.pat_parent[pat.idx()] = parent;
        match self.f[pat].kind {
            PatKind::Missing => {}
            // `bindVariableDeclarationOrBindingElement`, `bindParameter`
            PatKind::Ident(_) => {
                let is_required = self.f.is_js() && self.b.required_by(self.f, pat).is_some();
                let (decl, flags, excludes) = if is_required {
                    (
                        Decl::Require(pat),
                        SymFlags::ALIAS,
                        SymFlags::ALIAS_EXCLUDES,
                    )
                } else if flags.contains(SymFlags::BLOCK_SCOPED_VARIABLE) {
                    let excludes = SymFlags::BLOCK_SCOPED_VARIABLE_EXCLUDES;
                    self.bind_block_scoped_declaration(Decl::Var(pat), flags, excludes);
                    return;
                } else if flags.contains(SymFlags::PARAMETER) {
                    (Decl::Param(pat), flags, SymFlags::PARAMETER_EXCLUDES)
                } else {
                    let scope = self.declaration_scope();
                    if self.b.container_scope(scope) != scope
                        || matches!(self.b.scopes[scope.idx()].kind, ScopeKind::Fn(f)
                            if self.f[f].kind == FnKind::StaticBlock)
                    {
                        self.b.hoisted_vars.push((pat, scope));
                    }
                    (
                        Decl::Var(pat),
                        flags,
                        SymFlags::FUNCTION_SCOPED_VARIABLE_EXCLUDES,
                    )
                };
                self.declare_symbol_and_add_to_symbol_table(decl, flags, excludes);
            }
            PatKind::Object(props) => {
                for p in props.iter() {
                    let prop = &self.f[p];
                    // `requiresScopeChangeWorker`: the result for `...rest` depends only on that
                    // node.
                    let scope_change_of = self.scope_change_of;
                    if prop.is_rest {
                        self.note_scope_change(self.options.before_es2017);
                        self.scope_change_of = FnId::NONE;
                    }
                    if let PropKey::Computed(key) = prop.key {
                        self.expr(key, Parent::PatKey(p));
                    }
                    // `bindBindingElementFlow`: the default is evaluated before its element.
                    let associated = self.associated_declaration;
                    if flags.contains(SymFlags::PARAMETER) {
                        self.associated_declaration = prop.value;
                    }
                    let element = PatParent::Prop(pat, p);
                    self.element_default(prop.value, element);
                    self.pat(prop.value, element, flags);
                    self.associated_declaration = associated;
                    self.scope_change_of = scope_change_of;
                }
            }
            PatKind::Array(elems) => {
                for e in elems.iter() {
                    let elem = &self.f[e];
                    let associated = self.associated_declaration;
                    if flags.contains(SymFlags::PARAMETER) {
                        self.associated_declaration = elem.pat;
                    }
                    let element = PatParent::Elem(pat, e);
                    self.element_default(elem.pat, element);
                    self.pat(elem.pat, element, flags);
                    self.associated_declaration = associated;
                }
            }
        }
    }

    /// Binds the default of the binding element `element`, whose name is `name`.
    /// `checkVariableLikeDeclaration` returns before it reaches the default of an alias.
    fn element_default(&mut self, name: PatId, element: PatParent) {
        let default = element.initializer(self.f);
        if default.is_none() {
            return;
        }
        self.b.pat_parent[name.idx()] = element;
        let was_unchecked = self.is_unchecked;
        self.is_unchecked |= matches!(self.f[name].kind, PatKind::Ident(_))
            && self.b.required_by(self.f, name).is_some();
        self.conditional_default(default, element.parent_of_initializer());
        self.is_unchecked = was_unchecked;
    }

    /// `bindInitializer`: a default may or may not be evaluated.
    fn conditional_default(&mut self, e: ExprId, parent: Parent) {
        let entry = self.flow;
        self.expr(e, parent);
        if entry == UNREACHABLE || entry == self.flow {
            return;
        }
        let post = self.branch_label();
        self.add_edge(post, entry);
        self.add_edge(post, self.flow);
        self.flow = self.finish_label(post);
    }

    // ───────────────────────────── functions and classes ─────────────────────────────

    /// `bindTypeParameter`: declares it among the members of a class or an interface, which contain
    /// the type parameters of all its declarations, or else among `scope`'s locals. `Resolve`
    /// searches the locals.
    fn bind_type_parameter(&mut self, p: TypeParamId, scope: ScopeId) -> SymbolId {
        self.b.type_param_scope[p.idx()] = scope;
        let s = &self.b.scopes[scope.idx()];
        let locals = s.locals;
        let container = match s.kind {
            ScopeKind::Class(c) => self.b.class_symbol[c.idx()],
            ScopeKind::Interface(i) => self.b.interface_symbol[i.idx()],
            _ => SymbolId::NONE,
        };
        let table = if container.is_some() {
            self.get_members(container)
        } else {
            locals
        };
        let symbol = self.declare_symbol(
            table,
            SymbolId::NONE,
            Decl::TypeParam(p),
            SymFlags::TYPE_PARAMETER,
            SymFlags::TYPE_PARAMETER_EXCLUDES,
        );
        if !self.tables[locals.idx()].contains_key(self.f[p].name) {
            self.tables[locals.idx()].insert(self.f[p].name, symbol, &mut self.spare_names);
        }
        symbol
    }

    /// `list_of` is the function that owns the type parameters, if a function owns them.
    fn type_params(&mut self, params: Span<TypeParamId>, list_of: FnId) {
        for p in params.iter() {
            self.bind_type_parameter(p, self.scope);
        }
        let has_list = list_of.is_some()
            && params
                .iter()
                .any(|p| self.f[p].constraint.is_some() || self.f[p].default.is_some());
        if has_list {
            self.push_scope(ScopeKind::TypeParamList(list_of), SymbolId::NONE);
        }
        for p in params.iter() {
            let tp = &self.f[p];
            if tp.constraint.is_some() {
                self.ty(tp.constraint);
            }
            if tp.default.is_some() {
                self.ty(tp.default);
            }
        }
        if has_list {
            self.pop_scope();
        }
    }

    fn func(&mut self, id: FnId, owner: FnOwner) {
        let f = &self.f[id];
        self.b.fns[id.idx()].owner = owner;
        let is_class_member = matches!(owner, FnOwner::Member(m) if matches!(self.b.member_owner[m.idx()], MemberOwner::Class(_)));
        // `Resolve`: the name of a function expression is searched after everything declared in the
        // function, including `arguments`.
        let has_own_name = f.kind == FnKind::Expr && f.name.is_some();
        if has_own_name {
            self.push_scope(ScopeKind::Block, SymbolId::NONE);
            let (flags, excludes) = (SymFlags::FUNCTION, SymFlags::FUNCTION_EXCLUDES);
            self.bind_block_scoped_declaration(Decl::Fn(id), flags, excludes);
        }
        let scope = self.push_scope(ScopeKind::Fn(id), SymbolId::NONE);
        let saved_this =
            std::mem::replace(&mut self.seen_this, std::mem::take(&mut self.this_in_name));
        let outer_member = std::mem::replace(&mut self.cur_member, MemberId::NONE);
        let outer_this = (self.this_member, self.this_property);
        if f.kind != FnKind::Arrow {
            self.this_member = match owner {
                FnOwner::Member(m) if is_class_member => m,
                _ => MemberId::NONE,
            };
            self.this_property = match (owner, f.kind) {
                (FnOwner::Expr(e), FnKind::Method | FnKind::Getter | FnKind::Setter) => {
                    match self.b.parent_of_expr(e) {
                        Parent::Prop(p) => p,
                        _ => PropId::NONE,
                    }
                }
                _ => PropId::NONE,
            };
        }
        // `requiresScopeChangeWorker` doesn't descend into functions, but visits a static block
        // like any statement.
        let outer_scope_change = self.scope_change_of;
        if f.kind != FnKind::StaticBlock {
            self.scope_change_of = FnId::NONE;
        }
        // `IsObjectLiteralOrClassExpressionMethodOrAccessor`
        let is_in_expression = match owner {
            FnOwner::Expr(_) => true,
            FnOwner::Member(m) => {
                matches!(self.b.member_owner[m.idx()], MemberOwner::Class(c) if matches!(self.b.class_owner[c.idx()], ClassOwner::Expr(_)))
            }
            _ => false,
        };
        let continues_outer = matches!(f.kind, FnKind::Expr | FnKind::Arrow)
            || (matches!(f.kind, FnKind::Method | FnKind::Getter | FnKind::Setter)
                && is_in_expression);
        let saved = (
            self.flow,
            self.break_target,
            self.continue_target,
            self.return_target,
            self.exception_target,
            self.true_target,
            self.false_target,
            self.cur_fn,
            std::mem::take(&mut self.labels),
        );
        // Everything added after these indexes belongs to this function.
        let (first_return, first_yield) = (self.returns.len(), self.yields.len());
        // `getImmediatelyInvokedFunctionExpression`
        let is_invoked = matches!(f.kind, FnKind::Expr | FnKind::Arrow)
            && matches!(owner, FnOwner::Expr(e) if matches!(self.b.parent_of_expr(e), Parent::Expr(call)
                if matches!(self.f[call].kind, ExprKind::Call(c) if self.f[c].callee == e)));
        // `isImmediatelyInvoked` of `bindContainer`: no new flow starts here. The enclosing control
        // flow continues through it.
        let is_immediately_invoked = f.kind == FnKind::StaticBlock
            || is_invoked && !f.flags.intersects(Flags::ASYNC | Flags::GENERATOR);
        // `getIsDeferredContext`
        let outer_associated = self.associated_declaration;
        if !is_immediately_invoked {
            self.associated_declaration = PatId::NONE;
        }
        let associated = self.associated_declaration;
        let arrow = f.kind == FnKind::Arrow;
        let after_name = std::mem::replace(&mut self.flow_after_name, FlowId::NONE);
        if after_name.is_some() {
            // `bindContainer`: the flow started before the computed name.
            self.flow = after_name;
        } else if matches!(f.body, FnBody::None)
            && !is_immediately_invoked
            && !continues_outer
            && f.kind != FnKind::IndexSignature
        {
            self.flow = self.start_of_signature();
        } else if !is_immediately_invoked && f.kind != FnKind::IndexSignature {
            // `GetContainerFlags`: an index signature has locals, but the control flow also
            // continues through it.
            self.flow = self.new_flow(if is_invoked {
                Flow::StartInvoked {
                    outer: saved.0,
                    arrow,
                }
            } else {
                Flow::Start {
                    outer: if continues_outer {
                        saved.0
                    } else {
                        FlowId::NONE
                    },
                    arrow,
                }
            });
        }
        self.break_target = FlowId::NONE;
        self.continue_target = FlowId::NONE;
        // All exits of a constructor join at the point where its class's properties must be
        // initialized. The exit of a function that runs in place is where the enclosing control
        // flow continues, so a `return` jumps to it.
        self.return_target = if f.kind == FnKind::Constructor || is_immediately_invoked {
            self.branch_label()
        } else {
            FlowId::NONE
        };
        self.exception_target = FlowId::NONE;
        self.true_target = FlowId::NONE;
        self.false_target = FlowId::NONE;
        self.cur_fn = id;

        if !f.type_params.is_empty() {
            self.type_params(f.type_params, id);
        }
        // Only a block body's declarations are hidden from the parameters and the return type.
        let has_body_locals = matches!(f.body, FnBody::Block(_));
        let this_ty = f.this_ty(self.f);
        let has_param_scope = has_body_locals && (this_ty.is_some() || !f.params.is_empty());
        if has_param_scope {
            self.push_scope(ScopeKind::Param(id), SymbolId::NONE);
        }
        if f.this_param.is_some() {
            self.b.param_fn[f.this_param.idx()] = id;
            // `bindParameter` declares it like any other parameter, so a second `this` is a
            // duplicate identifier. A `@this` tag's parameter has no name.
            let name = self.f[f.this_param].pat;
            if matches!(self.f[name].kind, PatKind::Ident(_)) {
                let flags = SymFlags::FUNCTION_SCOPED_VARIABLE | SymFlags::PARAMETER;
                let excludes = SymFlags::PARAMETER_EXCLUDES;
                self.declare_symbol_and_add_to_symbol_table(Decl::Param(name), flags, excludes);
            }
        }
        if this_ty.is_some() {
            self.ty(this_ty);
        }
        let mut may_infer_parameter_types = false;
        for p in f.params.iter() {
            self.b.param_fn[p.idx()] = id;
            let param = &self.f[p];
            may_infer_parameter_types |= param.flags.contains(Flags::REST)
                && !matches!(f.body, FnBody::None)
                || param.ty.is_none()
                    && (param.default.is_some()
                        || !matches!(self.f[param.pat].kind, PatKind::Ident(_) | PatKind::Missing));
            // `bindParameterFlow`: the modifiers come first.
            let modifiers = self.f.param_modifiers(p);
            if self.has_decorators(modifiers) {
                if let FnOwner::Member(m) = owner
                    && let MemberOwner::Class(class) = self.b.member_owner[m.idx()]
                {
                    self.decorators_in_member(modifiers, class, m, DecoratorOwner::Param(p));
                } else {
                    self.decorators_outside_class(modifiers, id, scope);
                }
            }
            if param.ty.is_some() {
                self.ty(param.ty);
            }
            // `requiresScopeChange` inspects the name and the initializer. `bindParameterFlow`: the
            // initializer comes first.
            self.scope_change_of = id;
            self.associated_declaration = param.pat;
            if param.default.is_some() {
                self.conditional_default(param.default, Parent::ParamDefault(p));
            }
            let flags = SymFlags::FUNCTION_SCOPED_VARIABLE | SymFlags::PARAMETER;
            // A parameter of a Flow function type needs no name: `(A) => B`.
            if param.pat.is_some() {
                self.pat(param.pat, PatParent::Param(p), flags);
            }
            // `bindParameter`: "If this is a property-parameter, then also declare the property symbol into the containing class."
            if param.flags.contains(Flags::PARAMETER_PROPERTY)
                && f.kind == FnKind::Constructor
                && self.this_member.is_some()
                && let MemberOwner::Class(c) = self.b.member_owner[self.this_member.idx()]
            {
                let class = self.b.class_symbol[c.idx()];
                let (members, property) = (self.get_members(class), Decl::ParameterProperty(p));
                let (flags, excludes) = (SymFlags::PROPERTY, SymFlags::PROPERTY_EXCLUDES);
                self.declare_symbol(members, class, property, flags, excludes);
            }
            self.scope_change_of = FnId::NONE;
            self.associated_declaration = associated;
        }
        if has_param_scope {
            self.pop_scope();
        }
        if f.ret.is_some() {
            if has_body_locals {
                self.push_scope(ScopeKind::ReturnType(id), SymbolId::NONE);
            }
            self.ty(f.ret);
            if has_body_locals {
                self.pop_scope();
            }
        }
        if !self.f.jsdoc_types.is_empty() {
            // `FullSignature`, `checkUnmatchedJSDocParameters`
            for owner in [JsDocTypeOwner::Fn(id), JsDocTypeOwner::Arguments(id)] {
                if self.f.jsdoc_type(owner).is_none() {
                    continue;
                }
                if has_body_locals {
                    self.push_scope(ScopeKind::ReturnType(id), SymbolId::NONE);
                }
                self.jsdoc_type(owner);
                if has_body_locals {
                    self.pop_scope();
                }
            }
        }
        match f.body {
            FnBody::None => {}
            FnBody::Block(stmts) => self.stmts(stmts, Parent::FnBody(id)),
            FnBody::Expr(e) => self.expr(e, Parent::FnBody(id)),
        }
        let end = if matches!(f.body, FnBody::Block(_)) {
            self.flow
        } else {
            UNREACHABLE
        };
        let exit = if self.return_target.is_some() {
            // A function that runs in place also exits at the end of an expression body.
            self.add_edge(
                self.return_target,
                if is_immediately_invoked {
                    self.flow
                } else {
                    end
                },
            );
            self.finish_label(self.return_target)
        } else {
            FlowId::NONE
        };
        // `forEachYieldExpression` visits a static block like any statement, so its yield
        // expressions belong to the enclosing function.
        let passes_yields_on = f.kind == FnKind::StaticBlock;
        let (rs, rl) = Self::list(&mut self.b.ids, &mut self.returns, first_return);
        let first_yield = if passes_yields_on {
            self.yields.len()
        } else {
            first_yield
        };
        let (ys, yl) = Self::list(&mut self.b.ids, &mut self.yields, first_yield);
        self.b.fns[id.idx()] = FnInfo {
            owner,
            scope,
            enclosing: saved.7,
            returns: IdList::new(rs, rl),
            end,
            contains_this: self.seen_this,
            is_in_conditional_type: self.conditional_type_depth > 0,
            is_context_sensitive: false,
            may_infer_parameter_types,
        };
        if yl != 0 {
            self.b.yields.push((id, IdList::new(ys, yl)));
        }
        self.b.fns[id.idx()].is_context_sensitive = (self.b)
            .is_context_sensitive_function_like_declaration(self.f, id, IdList::new(ys, yl));
        if exit.is_some() {
            self.b.exits.push((id, exit));
        }
        // `ContainerFlagsPropagatesThisKeyword`. An index signature isn't a control flow container
        // at all.
        let propagates = match f.kind {
            FnKind::Arrow
            | FnKind::CallSignature
            | FnKind::ConstructSignature
            | FnKind::FunctionType
            | FnKind::ConstructorType
            | FnKind::IndexSignature => true,
            // A method signature.
            FnKind::Method => matches!(owner, FnOwner::Member(m)
                if matches!(self.b.member_owner[m.idx()], MemberOwner::Interface(_) | MemberOwner::TypeLiteral(_))),
            _ => false,
        };
        self.seen_this = saved_this || propagates && self.seen_this;
        self.cur_member = outer_member;
        (self.this_member, self.this_property) = outer_this;
        self.scope_change_of = outer_scope_change;
        self.associated_declaration = outer_associated;
        (
            self.flow,
            self.break_target,
            self.continue_target,
            self.return_target,
            self.exception_target,
            self.true_target,
            self.false_target,
            self.cur_fn,
            self.labels,
        ) = saved;
        if is_immediately_invoked {
            self.flow = exit;
        }
        self.pop_scope();
        if has_own_name {
            self.pop_scope();
        }
    }

    fn class(&mut self, id: ClassId, owner: ClassOwner) {
        let c = &self.f[id];
        self.b.class_owner[id.idx()] = owner;
        self.containing_classes.push(id);
        for member in c.members.iter() {
            if let PropKey::Private(name) = self.f[member].key {
                self.private_names_of_classes.insert((id, name));
            }
        }
        let in_class_decorator = std::mem::replace(&mut self.is_in_class_decorator, false);
        // `Resolve`, `KindDecorator`: the search only skips the class if it starts in a class
        // declaration's decorator. A class expression's decorator sees its name and type
        // parameters.
        if let ClassOwner::Stmt(_) = owner {
            self.decorators(c.modifiers, id, DecoratorOwner::Class(id));
        }
        // `Resolve`: the name of a class expression is compared after the type parameters of the
        // class are searched.
        let has_own_name = matches!(owner, ClassOwner::Expr(_)) && c.name.is_some();
        if has_own_name {
            self.push_scope(ScopeKind::Block, SymbolId::NONE);
            let (flags, excludes) = (SymFlags::CLASS, SymFlags::CLASS_EXCLUDES);
            self.bind_block_scoped_declaration(Decl::Class(id), flags, excludes);
        }
        let scope = self.push_scope(ScopeKind::Class(id), SymbolId::NONE);
        self.b.class_scope[id.idx()] = scope;
        if let ClassOwner::Expr(_) = owner {
            if !has_own_name {
                self.bind_anonymous_declaration(Decl::Class(id), SymFlags::CLASS, Atom::NONE);
            }
            let has_scope = self.has_decorators(c.modifiers)
                && self.push_runtime_scope(ScopeKind::ClassDecorators(id));
            self.decorators(c.modifiers, id, DecoratorOwner::Class(id));
            self.pop_runtime_scope(has_scope);
        }
        // `bindClassLikeDeclaration`: "Every class automatically contains a static property member named 'prototype'".
        let symbol = self.b.class_symbol[id.idx()];
        let exports = self.get_exports(symbol);
        let prototype = self.new_symbol(SymFlags::PROPERTY, known::prototype);
        self.b.symbols[prototype.idx()].parent = symbol;
        if let Some(exported) =
            self.tables[exports.idx()].insert(known::prototype, prototype, &mut self.spare_names)
            && let Some(&decl) = self.b.symbols[exported.idx()].decls.first()
        {
            self.b.redeclarations.push(Redeclaration {
                symbol: exported,
                count: 0,
                decl,
                code: 2300,
            });
        }
        self.type_params(c.type_params, FnId::NONE);
        if c.extends.is_some() {
            let base_expression = self.push_scope(ScopeKind::BaseExpression, SymbolId::NONE);
            self.b.expr_scope.insert(c.extends, base_expression);
            self.expr(c.extends, Parent::ClassExtends(id));
            for other in self.f.ids(c.other_extends) {
                self.b.expr_scope.insert(other, base_expression);
                self.unchecked_expr(other, Parent::ClassExtends(id));
            }
            self.pop_scope();
        }
        for t in self.f.ids(c.extends_args) {
            self.ty(t);
        }
        self.heritage_types(c.implements);
        // `checkJSDocAugmentsTagMatchesExtends`: `getTypeFromTypeNode(tag.ClassName())`, for a node of the comment.
        let was_unbound = std::mem::replace(&mut self.is_unbound, true);
        for tag in self.f.augments_tags_of(id) {
            self.ty(tag.class_name);
        }
        self.is_unbound = was_unbound;
        let was_unchecked = std::mem::replace(&mut self.is_unchecked, true);
        self.heritage_types(c.other_implements);
        self.is_unchecked = was_unchecked;
        self.enter_private_environment(id);
        self.members(c.members, MemberOwner::Class(id));
        self.leave_private_environment();
        self.pop_scope();
        if has_own_name {
            self.pop_scope();
        }
        self.is_in_class_decorator = in_class_decorator;
        self.containing_classes.pop();
    }

    /// Binds the decorators among `modifiers`, which are the modifiers of `decorated`. That's
    /// `class`, one of its members or a parameter of a member.
    fn decorators(
        &mut self,
        modifiers: Span<ModifierId>,
        class: ClassId,
        decorated: DecoratorOwner,
    ) {
        let owner = self.b.class_owner[class.idx()];
        self.is_in_class_decorator = matches!(decorated, DecoratorOwner::Class(_));
        for modifier in modifiers.iter() {
            if let ModifierKind::Decorator(e) = self.f[modifier].kind {
                self.expr(e, decorated.into());
                if !self.can_be_decorated(decorated, class, owner) {
                    self.b.rejected_decorators.push(e);
                }
            }
        }
        self.is_in_class_decorator = false;
    }

    /// Binds the decorators of `decorated`, which is `class`'s member `m` or one of its parameters.
    /// `Resolve`, `KindDecorator`: the search continues at the class, which it reaches from the member.
    /// `requiresScopeChangeWorker` only inspects a member's name.
    fn decorators_in_member(
        &mut self,
        modifiers: Span<ModifierId>,
        class: ClassId,
        m: MemberId,
        decorated: DecoratorOwner,
    ) {
        let outer_scope = std::mem::replace(&mut self.scope, self.b.class_scope[class.idx()]);
        let scope_change_of = std::mem::replace(&mut self.scope_change_of, FnId::NONE);
        if self.is_static(m, MemberOwner::Class(class)) {
            self.push_scope(ScopeKind::StaticMember, SymbolId::NONE);
        }
        self.push_scope_of_code_behind_class(class);
        // `forEachYieldExpression` visits only the computed name of a method, an accessor or a
        // constructor.
        let counted = self.yields.len();
        self.decorators(modifiers, class, decorated);
        if self.f[m].func.is_some() {
            self.yields.truncate(counted);
        }
        self.scope_change_of = scope_change_of;
        self.scope = outer_scope;
    }

    /// Binds the decorators among `modifiers`, which belong to a parameter of `func`. `func` isn't
    /// a class member, so `NodeCanBeDecorated` is false. `function_scope` is `func`'s scope.
    /// `Resolve`, `KindDecorator`: the search continues at the parameter. If the function's kind is
    /// a class element's (`IsClassElement`), it continues outside the function instead. Those are
    /// an object literal's method, an accessor and an index signature.
    fn decorators_outside_class(
        &mut self,
        modifiers: Span<ModifierId>,
        func: FnId,
        function_scope: ScopeId,
    ) {
        let is_class_element = match self.f[func].kind {
            FnKind::Getter | FnKind::Setter | FnKind::IndexSignature => true,
            FnKind::Method => matches!(self.b.fns[func.idx()].owner, FnOwner::Expr(_)),
            _ => false,
        };
        let outer_scope = self.scope;
        if is_class_element {
            self.scope = self.b.scopes[function_scope.idx()].parent;
        }
        // `forEachYieldExpression` only visits a function's body.
        let counted = self.yields.len();
        for modifier in modifiers.iter() {
            if let ModifierKind::Decorator(e) = self.f[modifier].kind {
                self.expr(e, Parent::FnBody(func));
                self.b.rejected_decorators.push(e);
            }
        }
        self.yields.truncate(counted);
        self.scope = outer_scope;
    }

    /// `NodeCanBeDecorated`
    fn can_be_decorated(
        &self,
        decorated: DecoratorOwner,
        class: ClassId,
        owner: ClassOwner,
    ) -> bool {
        let legacy = self.f.legacy_decorators;
        let is_declaration = matches!(owner, ClassOwner::Stmt(_));
        let class_allows_decorators = !legacy || is_declaration;
        let has_body = |func: FnId| func.is_some() && !matches!(self.f[func].body, FnBody::None);
        match decorated {
            DecoratorOwner::Class(_) => class_allows_decorators,
            DecoratorOwner::Member(m) => {
                let member = &self.f[m];
                if legacy && matches!(member.key, PropKey::Private(_)) {
                    return false;
                }
                match member.kind {
                    // `HasAmbientModifier`: the property itself has `declare`. Every member of an
                    // ambient class has `Flags::AMBIENT`.
                    MemberKind::Property => {
                        class_allows_decorators
                            && (legacy
                                || !member.flags.contains(Flags::ABSTRACT)
                                    && self
                                        .f
                                        .find_modifier(member.modifiers, Flags::AMBIENT)
                                        .is_none())
                    }
                    MemberKind::Method | MemberKind::Getter | MemberKind::Setter => {
                        class_allows_decorators && has_body(member.func)
                    }
                    _ => false,
                }
            }
            DecoratorOwner::Param(p) => {
                let Some(m) = self.f[class].members.iter().find(|&m| {
                    let func = self.f[m].func;
                    func.is_some() && self.f[func].params.range().contains(&p.idx())
                }) else {
                    return false;
                };
                legacy
                    && is_declaration
                    && has_body(self.f[m].func)
                    && matches!(
                        self.f[m].kind,
                        MemberKind::Constructor | MemberKind::Method | MemberKind::Setter
                    )
                    && self.f.split_this_parameter(self.f[self.f[m].func].params).0 != p
            }
        }
    }

    /// `IsStatic`
    fn is_static(&self, m: MemberId, owner: MemberOwner) -> bool {
        let member = &self.f[m];
        member.flags.contains(Flags::STATIC)
            && match owner {
                MemberOwner::Class(_) => true,
                // `IsClassElement` tests the node kind, and these have the same kind in an
                // interface and in a class.
                MemberOwner::Interface(_) => matches!(
                    member.kind,
                    MemberKind::IndexSignature | MemberKind::Getter | MemberKind::Setter
                ),
                MemberOwner::TypeLiteral(_) | MemberOwner::None => false,
            }
    }

    /// `FindConstructorDeclaration`, for `ScopeKind::PropertyDeclaration`. Also returns `NONE` if
    /// class fields are emitted unchanged.
    fn find_constructor_declaration(&self, members: Span<MemberId>) -> FnId {
        if self.options.emit_standard_class_fields {
            return FnId::NONE;
        }
        members
            .iter()
            .find(|&m| {
                self.f[m].kind == MemberKind::Constructor
                    && !matches!(self.f[self.f[m].func].body, FnBody::None)
            })
            .map_or(FnId::NONE, |m| self.f[m].func)
    }

    fn members(&mut self, members: Span<MemberId>, owner: MemberOwner) {
        let is_in_class_expression = matches!(owner, MemberOwner::Class(c) if matches!(self.b.class_owner[c.idx()], ClassOwner::Expr(_)));
        let constructor = if matches!(owner, MemberOwner::Class(_)) {
            self.find_constructor_declaration(members)
        } else {
            FnId::NONE
        };
        // `b.container.Symbol()`
        let container = match owner {
            MemberOwner::Class(c) => self.b.class_symbol[c.idx()],
            MemberOwner::Interface(i) => self.b.interface_symbol[i.idx()],
            MemberOwner::TypeLiteral(node) if !members.is_empty() => {
                let (decl, flags) = (Decl::TypeLiteral(node), SymFlags::TYPE_LITERAL);
                self.bind_anonymous_declaration(decl, flags, known::type_literal)
            }
            _ => SymbolId::NONE,
        };
        for m in members.iter() {
            self.b.member_owner[m.idx()] = owner;
            let member = &self.f[m];
            // `bindPropertyOrMethodOrAccessor`, `declareClassMember`
            if let Some((includes, excludes)) = flags_of_member(member) {
                let is_static =
                    matches!(owner, MemberOwner::Class(_)) && member.flags.contains(Flags::STATIC);
                let decl = Decl::Member(m);
                // `HasDynamicName`: no table is requested, so `symbol.Members` can stay nil.
                if self.get_declaration_name(decl) == known::computed {
                    let symbol = self.bind_anonymous_declaration(decl, includes, known::computed);
                    self.b.symbols[symbol.idx()].parent = container;
                } else {
                    let table = if is_static {
                        self.get_exports(container)
                    } else {
                        self.get_members(container)
                    };
                    self.declare_symbol(table, container, decl, includes, excludes);
                }
            }
            let seen_this = self.seen_this;
            let constructor = if member.kind == MemberKind::Property && !self.is_static(m, owner) {
                constructor
            } else {
                FnId::NONE
            };
            // `requiresScopeChangeWorker`: a static property, unless class fields are emitted
            // unchanged.
            if member.kind == MemberKind::Property
                && member.flags.contains(Flags::STATIC)
                && matches!(owner, MemberOwner::Class(_))
            {
                self.note_scope_change(!self.options.emit_standard_class_fields);
            }
            let class = match owner {
                MemberOwner::Class(c) => c,
                _ => ClassId::NONE,
            };
            if class.is_none() {
                self.note_private_name(Decl::Member(m), member.key);
            }
            // `GetContainerFlags`: a property declaration with an initializer starts a new control
            // flow, which has no exception target. Without one it isn't a container at all.
            let is_initialized_property =
                class.is_some() && member.kind == MemberKind::Property && member.init.is_some();
            let saved = (self.flow, self.exception_target);
            if is_initialized_property {
                self.flow = self.new_flow(Flow::Start {
                    outer: FlowId::NONE,
                    arrow: false,
                });
                self.exception_target = FlowId::NONE;
            }
            // `ContainerFlagsIsThisContainer`
            let outer_this = (self.this_member, self.this_property);
            if is_initialized_property
                || class.is_some()
                    && matches!(
                        member.kind,
                        MemberKind::Method
                            | MemberKind::Getter
                            | MemberKind::Setter
                            | MemberKind::Constructor
                            | MemberKind::StaticBlock
                    )
            {
                (self.this_member, self.this_property) = (m, PropId::NONE);
            }
            // `bindEachChild`: the decorators and the name are the first children of the member.
            let has_decorators = class.is_some() && self.has_decorators(member.modifiers);
            let head = (member.func.is_some()
                && !matches!(
                    member.kind,
                    MemberKind::StaticBlock | MemberKind::IndexSignature
                )
                && (has_decorators || matches!(member.key, PropKey::Computed(_))))
            .then(|| {
                self.enter_function_head(
                    is_in_class_expression && member.kind != MemberKind::Constructor,
                )
            });
            if has_decorators {
                self.decorators_in_member(member.modifiers, class, m, DecoratorOwner::Member(m));
            }
            if let PropKey::Computed(key) = member.key {
                // `checkComputedPropertyName`: `[P in K]` outside a mapped type is its own error
                // and isn't checked. `checkIndexConstraints` still checks it for a class member.
                let was_unchecked = self.is_unchecked;
                self.is_unchecked |=
                    matches!(self.f[key].kind, ExprKind::Binary { op: BinOp::In, .. })
                        && !is_parenthesized(self.f, key)
                        && !matches!(member.kind, MemberKind::Getter | MemberKind::Setter)
                        && !matches!(owner, MemberOwner::Class(_));
                let is_of_class_or_interface =
                    matches!(owner, MemberOwner::Class(_) | MemberOwner::Interface(_));
                if is_of_class_or_interface {
                    let computed_name = self.push_scope(ScopeKind::ComputedName, SymbolId::NONE);
                    self.b.expr_scope.insert(key, computed_name);
                }
                if member.func.is_some() {
                    self.push_scope(ScopeKind::FunctionName(member.func), SymbolId::NONE);
                    self.expr(key, Parent::MemberKey(m));
                    self.pop_scope();
                } else if constructor.is_some() {
                    self.push_scope(
                        ScopeKind::PropertyDeclaration(m, constructor),
                        SymbolId::NONE,
                    );
                    self.expr(key, Parent::MemberKey(m));
                    self.pop_scope();
                } else {
                    self.expr(key, Parent::MemberKey(m));
                }
                if is_of_class_or_interface {
                    self.pop_scope();
                }
                self.is_unchecked = was_unchecked;
            }
            // `getControlFlowContainer`: a member of a type literal is in the class property whose
            // type the literal is part of.
            let container = if class.is_some() { m } else { self.cur_member };
            let outer_member = std::mem::replace(&mut self.cur_member, container);
            let is_static = self.is_static(m, owner);
            if is_static {
                self.push_scope(ScopeKind::StaticMember, SymbolId::NONE);
            }
            self.b.member_scope[m.idx()] = self.scope;
            // The type of an index signature is the return type of its function, which is bound below.
            if member.ty.is_some() && member.kind != MemberKind::IndexSignature {
                if constructor.is_some() {
                    self.push_scope(ScopeKind::PropertyType(m, constructor), SymbolId::NONE);
                }
                self.ty(member.ty);
                if constructor.is_some() {
                    self.pop_scope();
                }
            }
            if member.func.is_some() {
                if let Some(head) = head {
                    self.leave_function_head(head);
                }
                self.func(member.func, FnOwner::Member(m));
            }
            if member.init.is_some() {
                let scope_change_of = std::mem::replace(&mut self.scope_change_of, FnId::NONE);
                // `getIsDeferredContext`
                let associated = self.associated_declaration;
                if !is_static {
                    self.associated_declaration = PatId::NONE;
                }
                let is_behind_class = is_static
                    && decorator_metadata::is_field_moved_by_legacy_decorators(self.f, m)
                    && self.push_scope_of_code_behind_class(class);
                let has_unit = matches!(owner, MemberOwner::Class(_))
                    && self.push_runtime_scope(ScopeKind::FieldInitializer(m));
                if constructor.is_some() {
                    self.push_scope(
                        ScopeKind::PropertyDeclaration(m, constructor),
                        SymbolId::NONE,
                    );
                }
                self.expr(member.init, Parent::MemberInit(m));
                if constructor.is_some() {
                    self.pop_scope();
                }
                self.pop_runtime_scope(has_unit);
                self.pop_runtime_scope(is_behind_class);
                self.scope_change_of = scope_change_of;
                self.associated_declaration = associated;
            }
            if is_initialized_property {
                (self.flow, self.exception_target) = saved;
                self.seen_this = seen_this;
            }
            if is_static {
                self.pop_scope();
            }
            self.cur_member = outer_member;
            (self.this_member, self.this_property) = outer_this;
        }
    }

    fn has_decorators(&self, modifiers: Span<ModifierId>) -> bool {
        modifiers
            .iter()
            .any(|modifier| matches!(self.f[modifier].kind, ModifierKind::Decorator(_)))
    }

    /// `bindContainer`: the decorators and the computed name of a method, an accessor or a
    /// constructor are part of it. A new control flow starts before them and continues into the
    /// function, and a `this` in them counts as a `this` in the function. `is_in_expression` is
    /// `IsObjectLiteralOrClassExpressionMethodOrAccessor`, where outer narrowings apply. Returns
    /// the state that `leave_function_head` restores.
    fn enter_function_head(&mut self, is_in_expression: bool) -> (bool, FlowId, FlowId) {
        let outer_state = (
            std::mem::replace(&mut self.seen_this, false),
            self.flow,
            self.exception_target,
        );
        self.flow = self.new_flow(Flow::Start {
            outer: if is_in_expression {
                outer_state.1
            } else {
                FlowId::NONE
            },
            arrow: false,
        });
        self.exception_target = FlowId::NONE;
        outer_state
    }

    /// Ends the head. The function is bound next.
    fn leave_function_head(&mut self, outer_state: (bool, FlowId, FlowId)) {
        self.flow_after_name = self.flow;
        self.this_in_name = std::mem::replace(&mut self.seen_this, outer_state.0);
        (self.flow, self.exception_target) = (outer_state.1, outer_state.2);
    }

    // ───────────────────────────── types ─────────────────────────────

    #[inline]
    fn tys(&mut self, list: IdList<TypeNodeId>) {
        for t in self.f.ids(list) {
            self.ty(t);
        }
    }

    /// Binds the types that a class implements or an interface extends. `A?.B` there is an
    /// `ExpressionWithTypeArguments`, not a type node: `requiresScopeChangeWorker` finds its `?.`.
    fn heritage_types(&mut self, list: IdList<TypeNodeId>) {
        for t in self.f.ids(list) {
            if self.scope_change_of.is_some()
                && let TypeNodeKind::Ref { name, .. } = self.f[t].kind
                && self.f.is_optional_chain(name)
            {
                self.note_scope_change(self.options.before_es2020);
            }
            self.ty(t);
        }
    }

    fn note_infer(&mut self, node: TypeNodeId, position: InferPosition) {
        if node.is_some()
            && let TypeNodeKind::Infer(param) = self.f[node].kind
        {
            self.b.infer_positions.push((param, position));
        }
    }

    /// True if `node` is in a `ParenthesizedType` that starts at `floor` or later.
    fn is_parenthesized_type(&self, node: TypeNodeId, floor: u32) -> bool {
        crate::check::spans::Spans::of(self.f)
            .parens_before(floor as usize, self.f[node].pos as usize)
            .next()
            .is_some()
    }

    /// A type can't be an expression's `Parent`. An expression inside a type gets the enclosing
    /// function, namespace or file as its parent, or the class property, which determines `this` in
    /// its type and its initializer (`GetThisContainer`).
    fn parent_of_expression_in_type(&self) -> Parent {
        let mut scope = self.scope;
        loop {
            let s = &self.b.scopes[scope.idx()];
            match s.kind {
                ScopeKind::Fn(f) => return Parent::FnBody(f),
                ScopeKind::Module(m) => return Parent::Module(m),
                ScopeKind::File => return Parent::File,
                ScopeKind::Class(_) if self.cur_member.is_some() => {
                    return Parent::MemberInit(self.cur_member);
                }
                _ => scope = s.parent,
            }
        }
    }

    #[inline(never)]
    fn ty(&mut self, id: TypeNodeId) {
        let has_no_parts = match self.f[id].kind {
            TypeNodeKind::Keyword(Keyword::This) => false,
            TypeNodeKind::Error
            | TypeNodeKind::Keyword(_)
            | TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_)
            | TypeNodeKind::UniqueSymbol => true,
            TypeNodeKind::Ref { args, .. } => args.is_empty(),
            _ => false,
        };
        if has_no_parts && !self.is_unchecked {
            self.b.type_scope[id.idx()] = self.scope;
            self.b.type_by_alias[id.idx()] = self.by_alias;
            return;
        }
        self.ty_with_parts(id)
    }

    #[inline(never)]
    fn ty_with_parts(&mut self, mut id: TypeNodeId) {
        if self.is_out_of_stack() {
            return;
        }
        let outer_state = (self.by_alias, self.scope_change_of);
        let counted = self.yields.len();
        // A chain of type operators (`T[][][]..`) doesn't recurse.
        while let Some(operand) = self.ty_or_operand(id) {
            id = operand;
        }
        (self.by_alias, self.scope_change_of) = outer_state;
        // `forEachYieldExpression`: `IsPartOfTypeNode`
        if self.yields.len() > counted {
            self.yields.truncate(counted);
        }
    }

    /// Binds `id`. If `id` is a type operator, returns its operand unbound, with `by_alias` and `scope_change_of` set for it.
    fn ty_or_operand(&mut self, id: TypeNodeId) -> Option<TypeNodeId> {
        // `getTypeFromTypeLiteralOrFunctionOrConstructorTypeNode`: without a symbol its type is `emptyTypeLiteralType`,
        // and nothing inside it is resolved.
        if self.is_unbound
            && matches!(
                self.f[id].kind,
                TypeNodeKind::Fn(_) | TypeNodeKind::Object(_)
            )
        {
            return None;
        }
        self.b.type_scope[id.idx()] = self.scope;
        if self.is_unchecked {
            self.b.unchecked_types.push(id);
        }
        let node = &self.f[id];
        if self.is_in_import_type_arguments
            && matches!(
                node.kind,
                TypeNodeKind::Object(_) | TypeNodeKind::Fn(_) | TypeNodeKind::Mapped(_)
            )
            && !(self.b.resolved_on_demand.last())
                .is_some_and(|it| (it.0..it.1).contains(&node.pos))
        {
            self.b.resolved_on_demand.push((node.pos, node.end));
        }
        // `requiresScopeChangeWorker` doesn't descend into types.
        let scope_change_of = std::mem::replace(&mut self.scope_change_of, FnId::NONE);
        let by_alias = self.by_alias;
        self.b.type_by_alias[id.idx()] = by_alias;
        self.by_alias = by_alias
            && matches!(
                self.f[id].kind,
                TypeNodeKind::Ref { .. }
                    | TypeNodeKind::Union(_)
                    | TypeNodeKind::Intersection(_)
                    | TypeNodeKind::IndexedAccess { .. }
                    | TypeNodeKind::Cond { .. }
                    | TypeNodeKind::Keyof(_)
                    | TypeNodeKind::Readonly(_)
                    | TypeNodeKind::Unique(_)
                    | TypeNodeKind::Array(_)
                    | TypeNodeKind::Tuple(_)
            );
        match self.f[id].kind {
            TypeNodeKind::Keyword(Keyword::This) => {
                self.seen_this = true;
                if self.type_literal_depth > 0 {
                    self.b.this_in_type_literal.insert(id);
                }
            }
            TypeNodeKind::Error
            | TypeNodeKind::Keyword(_)
            | TypeNodeKind::StringLit(_)
            | TypeNodeKind::NumberLit(_)
            | TypeNodeKind::BigIntLit { .. }
            | TypeNodeKind::BoolLit(_)
            | TypeNodeKind::UniqueSymbol => {}
            TypeNodeKind::Ref { args, .. } => {
                for (i, arg) in self.f.ids(args).enumerate() {
                    self.note_infer(arg, InferPosition::TypeArgument(id, i as u32));
                }
                self.tys(args)
            }
            // The checker reports it (2499, 2500) and doesn't check the expression. It's an
            // `ExpressionWithTypeArguments`, which `requiresScopeChangeWorker` descends into.
            TypeNodeKind::Heritage { expr, args } => {
                let parent = self.parent_of_expression_in_type();
                let saved = (self.true_target, self.false_target);
                (self.true_target, self.false_target) = (FlowId::NONE, FlowId::NONE);
                self.b.expr_scope.insert(expr, self.scope);
                self.scope_change_of = scope_change_of;
                self.unchecked_expr(expr, parent);
                self.scope_change_of = FnId::NONE;
                (self.true_target, self.false_target) = saved;
                self.tys(args)
            }
            TypeNodeKind::Typeof { args, expr, .. } => {
                let parent = self.parent_of_expression_in_type();
                let saved = (self.true_target, self.false_target);
                (self.true_target, self.false_target) = (FlowId::NONE, FlowId::NONE);
                // The `this` of `typeof this.x` is a name, not the keyword.
                let seen_this = self.seen_this;
                self.b.expr_scope.insert(expr, self.scope);
                self.expr(expr, parent);
                self.seen_this = seen_this;
                (self.true_target, self.false_target) = saved;
                let mut at = expr;
                loop {
                    self.b.type_query_operands.push(at);
                    let ExprKind::Dot { obj, .. } = self.f.checked_kind(at) else {
                        break;
                    };
                    at = obj;
                }
                self.tys(args)
            }
            TypeNodeKind::Import { spec, args, .. } => {
                // In JavaScript, two copies of a JSDoc type share one.
                if let Some(attributes) = self.f.attributes_of_import_type(id)
                    && matches!(self.b.parent_of_expr(attributes), Parent::None)
                {
                    let saved = (self.true_target, self.false_target);
                    (self.true_target, self.false_target) = (FlowId::NONE, FlowId::NONE);
                    self.expr(attributes, Parent::File);
                    (self.true_target, self.false_target) = saved;
                }
                let is_outermost = spec.is_some() && !self.is_in_import_type_arguments;
                self.is_in_import_type_arguments |= is_outermost;
                self.tys(args);
                self.is_in_import_type_arguments &= !is_outermost;
            }
            TypeNodeKind::Template { types, .. } => {
                for t in self.f.ids(types) {
                    self.note_infer(t, InferPosition::Template);
                }
                self.tys(types)
            }
            TypeNodeKind::Union(types) | TypeNodeKind::Intersection(types) => self.tys(types),
            TypeNodeKind::Array(t)
            | TypeNodeKind::Keyof(t)
            | TypeNodeKind::Readonly(t)
            | TypeNodeKind::Unique(t)
            | TypeNodeKind::JSDoc { ty: t, .. } => {
                return Some(t);
            }
            TypeNodeKind::Tuple(elems) => {
                for e in elems.iter() {
                    let elem = &self.f[e];
                    // A `RestType`, or a `NamedTupleMember` with a `DotDotDotToken`.
                    if elem.has_dots() || elem.member_type == TupleMemberType::Rest {
                        self.note_infer(elem.written, InferPosition::Rest);
                    }
                    // `T?` and `...T` without a name are separate nodes, which
                    // `isResolvedByTypeAlias` doesn't look through.
                    self.by_alias =
                        by_alias && (elem.name.is_some() || elem.form == TupleElemForm::Required);
                    // Whichever of `ty` and `written` contains the other.
                    self.ty(match elem.member_type {
                        TupleMemberType::Optional => elem.ty,
                        _ => elem.written,
                    });
                }
            }
            TypeNodeKind::Fn(func) => {
                for p in self.f[func].params.iter() {
                    if self.f[p].flags.contains(Flags::REST) {
                        self.note_infer(self.f[p].ty, InferPosition::Rest);
                    }
                }
                self.func(func, FnOwner::Type(id))
            }
            TypeNodeKind::Object(members) => {
                for m in members.iter() {
                    let func = self.f[m].func;
                    if func.is_some() {
                        for p in self.f[func].params.iter() {
                            if self.f[p].flags.contains(Flags::REST) {
                                self.note_infer(self.f[p].ty, InferPosition::Rest);
                            }
                        }
                    }
                }
                self.type_literal_depth += 1;
                self.members(members, MemberOwner::TypeLiteral(id));
                self.type_literal_depth -= 1;
            }
            TypeNodeKind::Cond {
                check,
                extends,
                yes,
                no,
            } => {
                if let (TypeNodeKind::Mapped(checked), TypeNodeKind::Mapped(expected)) =
                    (self.f[check].kind, self.f[extends].kind)
                    && self.f[checked].ty.is_some()
                    && self.f[expected].ty.is_some()
                    // A `ParenthesizedType` is neither a `MappedType` nor an `InferType`, and
                    // `SkipParentheses` doesn't skip it.
                    && !self.is_parenthesized_type(check, self.f[id].pos)
                    && !self.is_parenthesized_type(extends, self.f[check].end)
                    && !self.is_parenthesized_type(self.f[expected].ty, self.f[extends].pos)
                {
                    self.note_infer(self.f[expected].ty, InferPosition::MappedTemplate(checked));
                }
                self.conditional_type_depth += 1;
                self.ty(check);
                // `Resolve`: the `infer` type parameters can only be referenced in the true branch.
                // Types in the `extends` type are still generic in them (`getOuterTypeParameters`),
                // so their scope encloses it too.
                let scope = self.push_scope(ScopeKind::TypeParams, SymbolId::NONE);
                let outer = std::mem::replace(&mut self.infer_scope, scope);
                self.push_scope(ScopeKind::Extends, SymbolId::NONE);
                self.ty(extends);
                self.pop_scope();
                self.infer_scope = outer;
                self.ty(yes);
                self.pop_scope();
                self.ty(no);
                self.conditional_type_depth -= 1;
            }
            // `getTypeFromInferTypeNode`, `getInferTypeParameters`: the type parameter has no symbol, and the
            // conditional type has no locals.
            TypeNodeKind::Infer(param) if self.is_unbound => {
                let constraint = self.f[param].constraint;
                if constraint.is_some() {
                    self.ty(constraint);
                }
            }
            TypeNodeKind::Infer(param) => {
                // It belongs to the conditional type whose `extends` type contains it, regardless
                // of other enclosing nodes. Outside of any conditional type, only its constraint
                // can see it (`bindTypeParameter`, `Resolve`).
                let is_stray = self.infer_scope.is_none();
                let scope = if is_stray {
                    self.push_scope(ScopeKind::TypeParams, SymbolId::NONE)
                } else {
                    self.infer_scope
                };
                let TypeParam {
                    name, constraint, ..
                } = self.f[param];
                let symbol = self.bind_type_parameter(param, scope);
                if constraint.is_some() {
                    // `Resolve`, at an `infer`: its constraint can reference it, but not the other
                    // `infer` type parameters of the conditional type.
                    if !is_stray {
                        let own = self.push_scope(ScopeKind::InferConstraint, SymbolId::NONE);
                        let locals = self.b.scopes[own.idx()].locals;
                        self.tables[locals.idx()].insert(name, symbol, &mut self.spare_names);
                    }
                    self.ty(constraint);
                    if !is_stray {
                        self.pop_scope();
                    }
                }
                if is_stray {
                    self.pop_scope();
                }
            }
            TypeNodeKind::Mapped(m) => {
                let mapped = &self.f[m];
                self.note_infer(self.f[mapped.param].constraint, InferPosition::MappedKey);
                self.push_scope(ScopeKind::TypeParams, SymbolId::NONE);
                // `getTypeParameterFromMappedType`: the type parameter has no symbol.
                if self.is_unbound {
                    let constraint = self.f[mapped.param].constraint;
                    if constraint.is_some() {
                        self.ty(constraint);
                    }
                } else {
                    self.type_params(Span::new(mapped.param.0, 1), FnId::NONE);
                }
                if mapped.name_ty.is_some() {
                    self.ty(mapped.name_ty);
                }
                if mapped.ty.is_some() {
                    self.ty(mapped.ty);
                }
                if !mapped.members.is_empty() && !self.is_unbound {
                    let was_unchecked = std::mem::replace(&mut self.is_unchecked, true);
                    self.members(mapped.members, MemberOwner::TypeLiteral(id));
                    self.is_unchecked = was_unchecked;
                }
                self.pop_scope();
            }
            TypeNodeKind::IndexedAccess { obj, index } => {
                self.ty(obj);
                self.ty(index);
            }
            TypeNodeKind::Predicate { param, ty, .. } => {
                // `this is T`
                if param == known::this {
                    self.seen_this = true;
                }
                if ty.is_some() {
                    self.ty(ty);
                }
            }
        }
        self.by_alias = by_alias;
        self.scope_change_of = scope_change_of;
        None
    }

    // ───────────────────────────── expressions ─────────────────────────────

    fn exprs(&mut self, list: IdList<ExprId>, parent: Parent) {
        let parent = PackedParent::from(parent);
        for e in self.f.ids(list) {
            self.expr_under(e, parent);
        }
    }

    /// `lookupSymbolForPrivateIdentifierDeclaration`: the innermost enclosing class that declares
    /// `#name`, static or not. `getContainingClassExcludingClassDecorators`: only a search that
    /// starts in a class's decorator skips that class.
    fn private_name(&mut self, id: ExprId, name: Atom) {
        let searched = self.containing_classes.len() - usize::from(self.is_in_class_decorator);
        let declares = |class: &&ClassId| self.private_names_of_classes.contains(&(**class, name));
        if let Some(&class) = self.containing_classes[..searched]
            .iter()
            .rev()
            .find(declares)
        {
            self.b.private_class.insert(id, class);
        }
    }

    /// `bind` for `a.b` and `a[b]`: only a narrowable reference gets a flow node. Any other has its
    /// declared type.
    #[inline]
    fn access_flow(&mut self, id: ExprId) {
        if self.is_narrowable_reference(id) {
            self.b.expr_flow[id.idx()] = self.flow;
        }
    }

    /// `isJsxIntrinsicTagName` for a tag name that is an identifier.
    fn is_intrinsic_jsx_identifier(&self, tag: ExprId) -> bool {
        matches!(self.f[tag].kind, ExprKind::Ident(name)
            if crate::hir::is_intrinsic_jsx_name(self.atoms.bytes(name)))
    }

    /// `checkJsxOpeningLikeElementOrOpeningFragment`, `checkJsxElementDeferred`: an intrinsic name is looked up in
    /// `JSX.IntrinsicElements`.
    fn jsx_tag_name(&mut self, tag: ExprId, parent: Parent) {
        if self.is_intrinsic_jsx_identifier(tag) {
            self.unchecked_expr(tag, parent);
        } else {
            self.expr(tag, parent);
        }
    }

    /// `expr` for an expression that `checkSourceFile` never reaches.
    fn unchecked_expr(&mut self, id: ExprId, parent: Parent) {
        let was_unchecked = std::mem::replace(&mut self.is_unchecked, true);
        self.expr(id, parent);
        self.is_unchecked = was_unchecked;
    }

    /// Binds `id` if it's an `Object.defineProperty` call that declares something, which only a JavaScript file has.
    #[cold]
    fn bind_define_property_call(&mut self, id: ExprId) {
        if !matches!(self.f[id].kind, ExprKind::Call(_)) {
            return;
        }
        match assignment_declaration_kind(self.f, id) {
            JsDeclarationKind::ObjectDefinePropertyValue => {
                self.expando_assignments.push((id, self.scope));
            }
            JsDeclarationKind::ObjectDefinePropertyExports => self.define_property_export(id),
            _ => {}
        }
    }

    /// The first part of `expr`, which doesn't depend on flow or on the enclosing expression.
    #[inline(always)]
    fn enter_expr(&mut self, id: ExprId, parent: Parent) {
        self.enter_expr_of_kind(id, parent.into(), self.f.checked_kind(id));
    }

    #[inline(always)]
    fn enter_expr_of_kind(&mut self, id: ExprId, parent: PackedParent, kind: ExprKind) {
        self.b.expr_parent[id.idx()] = parent;
        if self.is_unchecked {
            cold_path();
            self.b.unchecked_exprs.push(id);
        }
        match kind {
            ExprKind::Dot { name, .. } => {
                self.note_private_reference(id);
                // A declaration file's source text isn't available, so the names declared by the
                // enclosing classes decide instead.
                let first = self.f.text.get(self.f.name_pos(id) as usize);
                if first.is_none_or(|&c| c == b'#') {
                    self.private_name(id, name)
                }
            }
            // `getSymbolForPrivateIdentifierExpression`
            ExprKind::PrivateIdentifier(name) => {
                self.note_private_reference(id);
                self.private_name(id, name)
            }
            _ => {}
        }
    }

    /// The last part of `expr`, after everything in `id` is bound. It isn't inlined so that it doesn't add to the stack
    /// frame of `expr_of_kind`, which recurses.
    #[inline(never)]
    fn leave_expr(&mut self, id: ExprId) {
        if self.b.is_context_sensitive_given_operands(self.f, id) {
            self.b.context_sensitive[id.idx() / 64] |= 1 << (id.idx() % 64);
        }
    }

    #[inline]
    fn expr(&mut self, id: ExprId, parent: Parent) {
        self.expr_under(id, parent.into());
    }

    #[inline(never)]
    fn expr_under(&mut self, id: ExprId, parent: PackedParent) {
        let kind = self.f.checked_kind(id);
        if self.is_unchecked {
            return self.expr_of_kind(id, parent, kind);
        }
        match kind {
            ExprKind::Missing
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex { .. }
            | ExprKind::JsxText(_)
            | ExprKind::NewTarget(_) => self.b.expr_parent[id.idx()] = parent,
            ExprKind::Ident(_) => {
                self.b.expr_parent[id.idx()] = parent;
                self.ident(id)
            }
            ExprKind::This | ExprKind::Super => {
                self.b.expr_parent[id.idx()] = parent;
                self.this_or_super(id, kind)
            }
            _ => self.expr_of_kind(id, parent, kind),
        }
    }

    #[inline(never)]
    fn ident(&mut self, id: ExprId) {
        self.b.expr_flow[id.idx()] = self.flow;
        let name = self.associated_declaration;
        if name.is_some() {
            cold_path();
            self.b.identifiers_in_parameters.push((id, name));
        }
        self.idents.push((id, self.scope));
    }

    #[inline]
    fn this_or_super(&mut self, id: ExprId, kind: ExprKind) {
        self.seen_this |= matches!(kind, ExprKind::This);
        self.b.expr_flow[id.idx()] = self.flow;
    }

    #[inline(never)]
    fn expr_of_kind(&mut self, id: ExprId, parent: PackedParent, kind: ExprKind) {
        if self.is_out_of_stack() {
            return;
        }
        self.enter_expr_of_kind(id, parent, kind);
        let outer_is_reached = std::mem::replace(&mut self.is_reached, self.flow != UNREACHABLE);
        let me = Parent::Expr(id);
        // Only `!`, `&&`, `||`, `??` and expressions that leave the value unchanged pass the
        // condition targets on to their operands.
        let targets = (self.true_target, self.false_target);
        let passes_targets = matches!(
            kind,
            ExprKind::Unary { op: UnOp::Not, .. }
                | ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                }
                | ExprKind::Assign {
                    op: Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                    ..
                }
        );
        if !passes_targets {
            self.true_target = FlowId::NONE;
            self.false_target = FlowId::NONE;
        }
        // `bindChildren`: only the parts of a pattern propagate it. Parentheses, which the HIR
        // doesn't preserve, don't.
        let outer_in_pattern = std::mem::replace(&mut self.in_assignment_pattern, false);
        let in_pattern = outer_in_pattern && !is_parenthesized(self.f, id);
        // `requiresScopeChangeWorker`: `??` and an optional chain determine the result for
        // everything inside them.
        let scope_change_of = self.scope_change_of;
        if scope_change_of.is_some() {
            cold_path();
            let answer = match kind {
                ExprKind::Binary {
                    op: BinOp::Nullish, ..
                } => Some(self.options.before_es2020),
                ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. }
                    if chain != Chain::No =>
                {
                    Some(self.options.before_es2020)
                }
                ExprKind::Call(c) if self.f[c].chain != Chain::No => {
                    Some(self.options.before_es2020)
                }
                _ => None,
            };
            if let Some(yes) = answer {
                self.note_scope_change(yes);
                self.scope_change_of = FnId::NONE;
            }
        }
        // `bind`, `KindCallExpression`: a call in an optional chain is a call expression too.
        if self.f.is_js() && matches!(kind, ExprKind::Call(_)) {
            self.bind_define_property_call(id);
        }
        match kind {
            ExprKind::Missing
            | ExprKind::PrivateIdentifier(_)
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Regex { .. }
            | ExprKind::JsxText(_)
            | ExprKind::NewTarget(_) => {}
            ExprKind::ImportMeta => {
                let is_root = |it: &PathInPlace<'_>| it.path.root == DefineRoot::ImportMeta;
                if self.names_in_place.iter().any(is_root) {
                    self.b.expr_scope.insert(id, self.scope);
                }
            }
            ExprKind::Ident(_) => self.ident(id),
            ExprKind::This | ExprKind::Super => self.this_or_super(id, kind),
            ExprKind::Template { exprs, .. } => self.exprs(exprs, me),
            ExprKind::TaggedTemplate(c) => {
                let call = self.f[c];
                self.expr(call.callee, me);
                self.tys(self.f.list_at(call.type_args));
                self.exprs(call.args, me);
                self.b.expr_parent[self.f.template_of(c).idx()] = me.into();
            }
            ExprKind::Array(items) => {
                self.in_assignment_pattern = in_pattern;
                self.exprs(items, me)
            }
            ExprKind::Object(props) => {
                self.in_assignment_pattern = in_pattern;
                self.props(props, id)
            }
            ExprKind::Fn(func) => self.func(func, FnOwner::Expr(id)),
            ExprKind::Class(class) => self.class(class, ClassOwner::Expr(id)),
            ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } if chain != Chain::No => {
                self.access_flow(id);
                self.optional_chain_flow(id, targets);
            }
            ExprKind::Call(c) if self.f[c].chain != Chain::No => {
                self.optional_chain_flow(id, targets);
                if let ExprKind::Dot { obj, name, .. } = self.f.checked_kind(self.f[c].callee)
                    && (name == known::push || name == known::unshift)
                    && self.is_narrowable_operand(obj)
                {
                    self.flow_mutation(Flow::ArrayMutation {
                        before: self.flow,
                        expr: id,
                    });
                }
            }
            ExprKind::Dot { obj, .. } => {
                self.access_flow(id);
                self.expr(obj, me);
            }
            ExprKind::Index { obj, index, .. } => {
                self.access_flow(id);
                self.expr(obj, me);
                self.expr(index, me);
            }
            // `bindCallExpressionFlow`
            ExprKind::Call(c) => {
                let call = &self.f[c];
                let callee_kind = self.f.checked_kind(call.callee);

                // The control flow seen by an immediately invoked function includes the evaluation
                // of the arguments.
                if matches!(callee_kind, ExprKind::Fn(_)) {
                    self.tys(self.f.list_at(call.type_args));
                    self.exprs(call.args, me);
                    self.expr(call.callee, me);
                } else {
                    self.expr(call.callee, me);
                    if !call.type_args.is_empty() {
                        // `resolveCall` neither uses nor checks the type arguments of a `super` call.
                        let was_unchecked = self.is_unchecked;
                        self.is_unchecked |= matches!(callee_kind, ExprKind::Super);
                        self.tys(self.f.list_at(call.type_args));
                        self.is_unchecked = was_unchecked;
                    }
                    self.exprs(call.args, me);
                }
                if let ExprKind::Dot { obj, name, .. } = callee_kind
                    && (name == known::push || name == known::unshift)
                    && self.is_narrowable_operand(obj)
                {
                    self.flow_mutation(Flow::ArrayMutation {
                        before: self.flow,
                        expr: id,
                    });
                }
                // `this` exists from here on.
                if matches!(callee_kind, ExprKind::Super) {
                    self.flow_call(id);
                }
            }
            ExprKind::New(c) => {
                let call = &self.f[c];
                self.expr(call.callee, me);
                self.tys(self.f.list_at(call.type_args));
                self.exprs(call.args, me);
            }
            ExprKind::Unary { op, operand } => match op {
                UnOp::Not => {
                    (self.true_target, self.false_target) = (targets.1, targets.0);
                    self.expr(operand, me);
                }
                UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => {
                    self.expr(operand, me);
                    self.assignment_target(operand);
                }
                // `bindDeleteExpressionFlow`: only `delete a.b`; not `delete a[b]`, `delete a`, `delete (a.b)`.
                UnOp::Delete => {
                    self.expr(operand, me);
                    if matches!(self.f.checked_kind(operand), ExprKind::Dot { .. })
                        && !is_parenthesized(self.f, operand)
                    {
                        self.assignment_target(operand);
                    }
                }
                _ => self.expr(operand, me),
            },
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                left,
                right,
            } => self.logical(id, left, right, targets, false),
            ExprKind::Assign {
                op: Some(BinOp::And | BinOp::Or | BinOp::Nullish),
                target,
                value,
            } => self.logical(id, target, value, targets, true),
            ExprKind::Binary { .. } => self.binary(id),
            // `bindDestructuringAssignmentFlow`: a default inside a pattern is evaluated before the
            // pattern it belongs to.
            ExprKind::Assign {
                op: None,
                target,
                value,
            } if matches!(
                self.f[target].kind,
                ExprKind::Object(_) | ExprKind::Array(_)
            ) && !is_parenthesized(self.f, target) =>
            {
                if in_pattern {
                    self.expr(value, me);
                    self.in_assignment_pattern = true;
                    self.expr(target, me);
                } else {
                    self.in_assignment_pattern = true;
                    self.expr(target, me);
                    self.in_assignment_pattern = false;
                    self.expr(value, me);
                }
                self.assignment_target(target);
            }
            ExprKind::Assign { target, value, op } => {
                if op.is_none()
                    && matches!(
                        self.f[target].kind,
                        ExprKind::Dot { .. } | ExprKind::Index { .. }
                    )
                {
                    self.expando_assignments.push((id, self.scope));
                }
                self.jsdoc_type(JsDocTypeOwner::Assign(id));
                self.bind_this_property_assignment(id);
                self.expr(target, me);
                self.expr(value, me);
                // `bindModuleExportsAssignment`, `bindExportsOrObjectDefineProperty`: regardless of
                // where it appears, the export belongs to the file.
                if self.b.commonjs_indicator.is_some() {
                    let is_alias = expression_is_alias(self.f, value);
                    let variable = SymFlags::FUNCTION_SCOPED_VARIABLE;
                    let declared = match assignment_declaration_kind(self.f, id) {
                        JsDeclarationKind::ModuleExports => Some((
                            Decl::ModuleExports(id),
                            SymFlags::PROPERTY,
                            SymFlags::empty(),
                        )),
                        JsDeclarationKind::ExportsProperty(_) => Some((
                            Decl::ExportsProperty(id),
                            variable,
                            SymFlags::FUNCTION_SCOPED_VARIABLE_EXCLUDES,
                        )),
                        _ => None,
                    };
                    if let Some((decl, flags, excludes)) = declared {
                        let flags = if is_alias { SymFlags::ALIAS } else { flags };
                        let file = self.b.file_symbol;
                        let exports = self.b.symbols[file.idx()].exports;
                        let symbol = self.declare_symbol(exports, file, decl, flags, excludes);
                        if let Decl::ModuleExports(_) = decl {
                            Self::set_value_declaration(&mut self.b.symbols[symbol.idx()]);
                        }
                        self.b.expr_scope.insert(value, self.scope);
                    }
                }
                // As a pattern element's default it isn't an assignment itself. The assignment
                // whose left side is the pattern performs it.
                if !self.b.is_shorthand_property_assignment(self.f, id)
                    && self.b.get_assignment_target(self.f, id).is_none()
                {
                    self.assignment_target(target);
                    if op.is_none()
                        && let ExprKind::Index { obj, .. } = self.f.checked_kind(target)
                        && self.is_narrowable_operand(obj)
                    {
                        self.flow_mutation(Flow::ArrayMutation {
                            before: self.flow,
                            expr: id,
                        });
                    }
                }
            }
            // `bindConditionalExpressionFlow`
            ExprKind::Cond { test, branches } => {
                let Branches { yes, no } = self.f.branches(branches);
                let (on_true, on_false, post) = (
                    self.branch_label(),
                    self.branch_label(),
                    self.branch_label(),
                );
                let saved_flow = self.flow;
                let saved_effects = std::mem::replace(&mut self.has_flow_effects, false);
                self.condition(test, me, on_true, on_false);
                self.flow = self.finish_label(on_true);
                self.expr(yes, me);
                self.add_edge(post, self.flow);
                self.flow = self.finish_label(on_false);
                self.expr(no, me);
                self.add_edge(post, self.flow);
                // The branch taken makes no difference afterwards, unless an assignment occurred
                // along the way.
                self.flow = if self.has_flow_effects {
                    self.finish_label(post)
                } else {
                    saved_flow
                };
                self.has_flow_effects |= saved_effects;
            }
            // `bindNonNullExpressionFlow`
            ExprKind::NonNull(_) if self.chain_of(id).is_some() => {
                self.optional_chain_flow(id, targets);
            }
            ExprKind::Spread(e)
            | ExprKind::Await(e)
            | ExprKind::AsConst(e)
            | ExprKind::NonNull(e) => {
                if matches!(kind, ExprKind::Spread(_)) {
                    self.in_assignment_pattern = in_pattern;
                }
                self.expr(e, me);
            }
            ExprKind::ImportCall { args, .. } => {
                // `checkImportCallExpression` never checks them.
                let was_unchecked = std::mem::replace(&mut self.is_unchecked, true);
                self.tys(self.f.type_args_of_import_call(args));
                self.is_unchecked = was_unchecked;
                self.exprs(args, me);
            }
            ExprKind::Yield { value, .. } => {
                self.yields.push(id.0);
                if value.is_some() {
                    self.expr(value, me);
                }
            }
            // `TypeAssertion.ForEachChild`: `<T>e` has its type first.
            ExprKind::As { expr, ty } if self.f.is_type_assertion(id, expr) => {
                self.ty(ty);
                self.expr(expr, me);
            }
            ExprKind::As { expr, ty } | ExprKind::Satisfies { expr, ty } => {
                self.expr(expr, me);
                self.ty(ty);
            }
            // It's neither a reference nor an assignment target, so nothing looks through it.
            ExprKind::Instantiation { expr, type_args } => {
                let type_args = self.f.list_at(type_args);
                self.expr(expr, me);
                self.tys(type_args);
            }
            ExprKind::Jsx(j) => {
                // The JSX factory, and the namespace that contains `JSX`, are resolved from this
                // scope. `markJsxAliasReferenced`
                self.b.expr_scope.insert(id, self.scope);
                let jsx = &self.f[j];
                if jsx.tag.is_some() {
                    self.jsx_tag_name(jsx.tag, me);
                }
                self.tys(jsx.type_args);
                self.props(jsx.attrs, id);
                self.exprs(jsx.children, me);
                if jsx.close_tag.is_some() {
                    self.jsx_tag_name(jsx.close_tag, me);
                }
            }
        }
        self.leave_expr(id);
        (self.true_target, self.false_target) = targets;
        self.in_assignment_pattern = outer_in_pattern;
        self.scope_change_of = scope_change_of;
        self.is_reached = outer_is_reached;
    }

    /// `addLateBoundAssignmentDeclarationToSymbol`
    fn add_late_bound_assignment_declaration_to_symbol(&mut self, decl: Decl, symbol: SymbolId) {
        let (exports, name) = (self.get_exports(symbol), known::assignment_declaration);
        match self.tables[exports.idx()].get(name) {
            Some(&all) => self.add_declaration_to_symbol(all, decl, SymFlags::empty()),
            None => {
                let all = self.bind_anonymous_declaration(decl, SymFlags::empty(), name);
                self.tables[exports.idx()].insert(name, all, &mut self.spare_names);
            }
        }
    }

    /// `getThisClassAndSymbolTable`
    fn get_this_class_and_symbol_table(&mut self) -> Option<(SymbolId, TableId)> {
        let (class, is_static) = if self.this_property.is_some() {
            let is_static = self.f.is_static(self.f.node(self.this_property));
            (
                self.symbol_of_enclosing_literal(self.this_property),
                is_static,
            )
        } else if self.this_member.is_some()
            && let MemberOwner::Class(c) = self.b.member_owner[self.this_member.idx()]
        {
            let member = &self.f[self.this_member];
            let is_static =
                member.flags.contains(Flags::STATIC) || member.kind == MemberKind::StaticBlock;
            (self.b.class_symbol[c.idx()], is_static)
        } else {
            return None;
        };
        let table = if is_static {
            self.get_exports(class)
        } else {
            self.get_members(class)
        };
        Some((class, table))
    }

    /// `node.Symbol()` of the object literal whose member `p` is being bound. A literal without a
    /// symbol gets one here, with the members declared so far, which are those up to `p`.
    fn symbol_of_enclosing_literal(&mut self, p: PropId) -> SymbolId {
        let literal = self.b.prop_owner[p.idx()];
        if self.b.expr_symbol[literal.idx()].is_none() {
            let container = self.bind_object_literal(literal);
            if let ExprKind::Object(props) = self.f[literal].kind {
                for declared in props.iter().take_while(|&declared| declared <= p) {
                    self.bind_literal_member(container, declared);
                }
            }
        }
        self.b.expr_symbol[literal.idx()]
    }

    /// `bindThisPropertyAssignment`
    fn bind_this_property_assignment(&mut self, e: ExprId) {
        let decl = Decl::ThisProperty(e);
        if self.this_member.is_none() && self.this_property.is_none()
            || assignment_declaration_kind(self.f, e) != JsDeclarationKind::ThisProperty
            || matches!(self.f[e].kind, ExprKind::Assign { target, .. }
                if matches!(self.f.checked_kind(target), ExprKind::Dot { .. } if is_private_name_at(self.f, self.f.name_pos(target))))
        {
            return;
        }
        let Some((class, table)) = self.get_this_class_and_symbol_table() else {
            return;
        };
        let mut flags = SymFlags::PROPERTY | SymFlags::ASSIGNMENT;
        let mut is_computed_name = IsComputedName::No;
        // `HasDynamicName`. `node.Symbol` ends up as the symbol declared last.
        if self.get_declaration_name(decl).is_none() {
            self.add_late_bound_assignment_declaration_to_symbol(decl, class);
            flags = SymFlags::PROPERTY;
            is_computed_name = IsComputedName::Yes;
        }
        self.declare_symbol_ex(
            table,
            class,
            decl,
            flags,
            SymFlags::empty(),
            IsReplaceableByMethod::Yes,
            is_computed_name,
        );
    }

    /// `bindExportsOrObjectDefineProperty` for the call
    /// `Object.defineProperty(exports, key, descriptor)`: the file exports a variable named by the
    /// text of `key`.
    fn define_property_export(&mut self, call: ExprId) {
        if self.b.commonjs_indicator.is_none() {
            return;
        }
        let file = self.b.file_symbol;
        self.declare_symbol(
            self.b.symbols[file.idx()].exports,
            file,
            Decl::ExportsProperty(call),
            SymFlags::FUNCTION_SCOPED_VARIABLE,
            SymFlags::FUNCTION_SCOPED_VARIABLE_EXCLUDES,
        );
    }

    /// `getDeclarationName`: the text of the string or numeric literal `key`.
    fn literal_name(&self, key: ExprId) -> Atom {
        match self.f[key].kind {
            ExprKind::Number(number) => self.atoms.intern(&crate::atom::number_to_string(
                self.f.numbers[number as usize],
            )),
            _ => string_literal_text(self.f, key),
        }
    }

    /// `IsOptionalChain`: returns the expression before the last link of the optional chain `e`,
    /// and that link.
    /// `tryReparseOptionalChain`: `x!` is a link if a link without `?.` follows it, which is
    /// visible from its parent. `enter_expr` records the parent.
    fn chain_of(&self, e: ExprId) -> Option<(ExprId, ChainLink)> {
        let (inner, chain) = match self.f.checked_kind(e) {
            ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. } => (obj, chain),
            ExprKind::Call(c) => (self.f[c].callee, self.f[c].chain),
            ExprKind::NonNull(x) => {
                let Parent::Expr(parent) = self.b.parent_of_expr(e) else {
                    return None;
                };
                return (self.chain_of(parent) == Some((e, ChainLink::Continue)))
                    .then_some((x, ChainLink::Continue));
            }
            _ => return None,
        };
        match chain {
            Chain::No => None,
            Chain::Start => Some((inner, ChainLink::Start)),
            Chain::Continue => Some((inner, ChainLink::Continue)),
        }
    }

    /// `isTopLevelLogicalExpression`. `enter_expr` records the parents.
    fn is_top_level_logical_expression(&self, mut node: ExprId) -> bool {
        while let Parent::Expr(parent) = self.b.parent_of_expr(node)
            && matches!(self.f[parent].kind, ExprKind::Unary { op: UnOp::Not, .. })
        {
            node = parent;
        }
        match self.b.parent_of_expr(node) {
            // `isStatementCondition`
            Parent::Stmt(statement) => !matches!(
                self.f[statement].kind,
                StmtKind::If { test, .. }
                    | StmtKind::While { test, .. }
                    | StmtKind::DoWhile { test, .. }
                    | StmtKind::For { test, .. } if test == node
            ),
            Parent::Expr(parent) => match self.f[parent].kind {
                ExprKind::Cond { test, .. } => test != node,
                // `IsLogicalExpression`, so not `a ??= b`.
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                } => false,
                _ => self
                    .chain_of(parent)
                    .is_none_or(|(expression, _)| expression != node),
            },
            _ => true,
        }
    }

    /// `bindOptionalChainFlow`
    fn optional_chain_flow(&mut self, id: ExprId, targets: (FlowId, FlowId)) {
        if !self.is_top_level_logical_expression(id) {
            return self.optional_chain(id, targets.0, targets.1);
        }
        let post = self.branch_label();
        let saved_flow = self.flow;
        self.optional_chain(id, post, post);
        // Whether it short-circuited makes no difference afterwards, unless an assignment occurred
        // inside it or earlier, as far back as the start of the enclosing conditional or logical
        // expression. The flag isn't reset here.
        self.flow = if self.has_flow_effects {
            self.finish_label(post)
        } else {
            saved_flow
        };
    }

    /// `bindOptionalChain`: `a?.b.c` is bound like `a && a.b.c`, `a?.b?.c` like `a && a.b && a.b.c`.
    fn optional_chain(&mut self, id: ExprId, on_true: FlowId, on_false: FlowId) {
        let me = Parent::Expr(id);
        let Some((inner, link)) = self.chain_of(id) else {
            return;
        };
        let pre_chain = (link == ChainLink::Start).then(|| self.branch_label());
        // `bindOptionalExpression`
        let inner_true = pre_chain.unwrap_or(on_true);
        let saved = (self.true_target, self.false_target);
        (self.true_target, self.false_target) = (inner_true, on_false);
        self.expr(inner, me);
        (self.true_target, self.false_target) = saved;
        if self.chain_of(inner).is_none() || pre_chain.is_some() {
            self.flow_conditions(inner, inner_true, on_false);
        }
        if let Some(pre_chain) = pre_chain {
            self.flow = self.finish_label(pre_chain);
        }
        // `bindOptionalChainRest`: only reached if the chain hasn't short-circuited.
        (self.true_target, self.false_target) = (FlowId::NONE, FlowId::NONE);
        match self.f.checked_kind(id) {
            ExprKind::Index { index, .. } => self.expr(index, me),
            ExprKind::Call(c) => {
                let call = self.f[c];
                self.tys(self.f.list_at(call.type_args));
                self.exprs(call.args, me);
            }
            _ => {}
        }
        (self.true_target, self.false_target) = saved;
        // `IsOutermostOptionalChain`
        let is_outermost = match self.b.parent_of_expr(id) {
            Parent::Expr(p) => self
                .chain_of(p)
                .is_none_or(|(before, link)| link == ChainLink::Start || before != id),
            _ => true,
        };
        if is_outermost {
            self.flow_conditions(id, on_true, on_false);
        }
    }

    /// `bindBinaryExpressionFlow` for an operator that isn't logical, after the start of
    /// `expr(root)`. It iterates over the left spine, like TypeScript's trampoline, so that a long
    /// chain (`a + b + c + ..`, the comma chains of minified code) doesn't recurse. Nothing is
    /// evaluated on the way down, so the state `expr` saves and restores is the same for every
    /// operator on the spine.
    fn binary(&mut self, root: ExprId) {
        let is_on_spine = |kind: ExprKind| matches!(kind, ExprKind::Binary { op, .. } if !matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish));
        let mut node = root;
        while let ExprKind::Binary { left, .. } = self.f[node].kind
            && is_on_spine(self.f[left].kind)
        {
            self.enter_expr(left, Parent::Expr(node));
            node = left;
        }
        let mut is_innermost = true;
        loop {
            let ExprKind::Binary { op, left, right } = self.f[node].kind else {
                unreachable!()
            };
            let me = Parent::Expr(node);
            if std::mem::take(&mut is_innermost) {
                self.expr(left, me);
            }
            // Each side of a comma may be a call that asserts something or never returns.
            if op == BinOp::Comma {
                self.call_flow_of_comma_operand(left);
            }
            self.expr(right, me);
            if op == BinOp::Comma {
                self.call_flow_of_comma_operand(right);
            }
            match self.b.parent_of_expr(node) {
                Parent::Expr(parent) if node != root => node = parent,
                _ => break,
            }
        }
    }

    /// `bindLogicalLikeExpression`, after the start of `expr(id)`. It iterates over the left spine,
    /// so that a long chain (`a || b || c || ..`) doesn't recurse.
    fn logical(
        &mut self,
        id: ExprId,
        left: ExprId,
        right: ExprId,
        targets: (FlowId, FlowId),
        is_assignment: bool,
    ) {
        let top_level = self.is_top_level_logical_expression(id);
        let post = if top_level {
            self.branch_label()
        } else {
            FlowId::NONE
        };
        let (on_true, on_false) = if top_level { (post, post) } else { targets };
        let saved_flow = self.flow;
        let saved_effects = self.has_flow_effects;
        if top_level {
            self.has_flow_effects = false;
        }
        // On the way down, do what `expr` and this function do before the left operand, for each
        // logical operator on the spine. Each entry has the operator, its right operand, its
        // targets, the label before its right operand, and the value `scope_change_of` had outside
        // it. The entry of a `??` or `??=` also has its left operand, the target of a left operand
        // that is falsy but not nullish, and the values `nullish_target` and `falsy_target` had
        // outside it.
        type Falsy = Option<(ExprId, FlowId, (FlowId, FlowId))>;
        let mut spine: SmallVec<[(ExprId, ExprId, (FlowId, FlowId), FlowId, FnId, Falsy); 4]> =
            SmallVec::new();
        let (mut node, mut operands, mut on) = (id, (left, right), (on_true, on_false));
        let mut scope_change_of = self.scope_change_of;
        loop {
            let pre_right = self.branch_label();
            // `bindNullishCoalescingLeft`, up to the left operand.
            let is_nullish = matches!(
                self.f[node].kind,
                ExprKind::Binary {
                    op: BinOp::Nullish,
                    ..
                } | ExprKind::Assign {
                    op: Some(BinOp::Nullish),
                    ..
                }
            );
            let falsy = if is_nullish {
                let is_before_chain = matches!(self.b.parent_of_expr(node), Parent::Expr(parent)
                    if self.chain_of(parent) == Some((node, ChainLink::Start)));
                let target = if is_before_chain {
                    // "In (a ?? b)?.c, a falsy, non-nullish a continues the chain"
                    on.0
                } else if on.1 == self.nullish_target {
                    // "In (a ?? b) ?? c, a falsy, non-nullish a makes the left operand of the
                    // outer ?? falsy and non-nullish"
                    self.falsy_target
                } else {
                    on.1
                };
                let outer = (self.nullish_target, self.falsy_target);
                (self.nullish_target, self.falsy_target) = (pre_right, target);
                Some((operands.0, target, outer))
            } else {
                None
            };
            spine.push((node, operands.1, on, pre_right, scope_change_of, falsy));
            let is_and = matches!(
                self.f[node].kind,
                ExprKind::Binary { op: BinOp::And, .. }
                    | ExprKind::Assign {
                        op: Some(BinOp::And),
                        ..
                    }
            );
            on = if is_and {
                (pre_right, on.1)
            } else {
                (on.0, pre_right)
            };
            // The left operand of `a ??= b` is top level and binds to its own label.
            let (
                ExprKind::Binary { .. },
                ExprKind::Binary {
                    op: op @ (BinOp::And | BinOp::Or | BinOp::Nullish),
                    left,
                    right,
                },
            ) = (self.f[node].kind, self.f[operands.0].kind)
            else {
                self.condition(operands.0, Parent::Expr(node), on.0, on.1);
                break;
            };
            self.enter_expr(operands.0, Parent::Expr(node));
            // `requiresScopeChangeWorker`, as in `expr`.
            scope_change_of = self.scope_change_of;
            if op == BinOp::Nullish && scope_change_of.is_some() {
                self.note_scope_change(self.options.before_es2020);
                self.scope_change_of = FnId::NONE;
            }
            (node, operands) = (operands.0, (left, right));
        }
        // On the way up, bind the right operands, innermost first.
        while let Some((node, right, on, pre_right, scope_change_of, falsy)) = spine.pop() {
            let me = Parent::Expr(node);
            // `bindNullishCoalescingLeft`, after the left operand.
            if let Some((operand, target, outer)) = falsy {
                (self.nullish_target, self.falsy_target) = outer;
                if self.is_logical(operand) {
                    // "Conservatively assume that any falsy outcome of a logical left operand may
                    // be non-nullish"
                    let nullish = self.finish_label(pre_right);
                    self.add_edge(target, nullish);
                } else if target != on.0 {
                    // "When the targets are the same, the true condition of a non-nullish left
                    // operand already applies"
                    let kind = ConditionKind::FalsyNonNullish;
                    let non_nullish = self.flow_condition(kind, self.flow, operand, &mut None);
                    self.add_edge(target, non_nullish);
                }
            }
            self.flow = self.finish_label(pre_right);
            if is_assignment && node == id {
                self.true_target = FlowId::NONE;
                self.false_target = FlowId::NONE;
                self.expr(right, me);
                self.assignment_target(left);
                self.flow_conditions(id, on.0, on.1);
            } else {
                self.condition(right, me, on.0, on.1);
            }
            self.scope_change_of = scope_change_of;
            if node != id {
                self.leave_expr(node);
            }
        }
        // `bindBinaryExpressionFlow`: the outcome makes no difference afterwards, unless an
        // assignment occurred along the way.
        if top_level {
            self.flow = if self.has_flow_effects {
                self.finish_label(post)
            } else {
                saved_flow
            };
            self.has_flow_effects |= saved_effects;
        }
    }

    /// `bindAnonymousDeclaration(node, SymbolFlagsObjectLiteral, InternalSymbolNameObject)`
    fn bind_object_literal(&mut self, literal: ExprId) -> SymbolId {
        let (decl, flags) = (Decl::ObjectLiteral(literal), SymFlags::OBJECT_LITERAL);
        let container = self.bind_anonymous_declaration(decl, flags, known::object_literal);
        self.get_members(container);
        container
    }

    /// `bindPropertyOrMethodOrAccessor` for the member `p` of the literal whose symbol is `container`.
    fn bind_literal_member(&mut self, container: SymbolId, p: PropId) {
        if let Some((includes, excludes)) = flags_of_property(self.f[p].kind) {
            let members = self.get_members(container);
            self.declare_symbol(members, container, Decl::Property(p), includes, excludes);
        }
    }

    fn props(&mut self, props: Span<PropId>, owner: ExprId) {
        // The literal only gets symbols if a name occurs twice or is computed, or if
        // `symbol_of_enclosing_literal` requests them. Otherwise `PropSource::Literal` serves as each
        // member's symbol.
        let mut has_computed_name = false;
        let mut plain_names: SmallVec<[Atom; 16]> = SmallVec::new();
        for prop in &self.f.props[props.range()] {
            match prop.key {
                PropKey::Name(name) | PropKey::Private(name) => plain_names.push(name),
                PropKey::Computed(_) => has_computed_name = true,
                PropKey::None => {}
            }
        }
        let is_name_repeated = if plain_names.spilled() {
            !number_repeated(&plain_names).is_empty()
        } else {
            has_repeated_name(&plain_names)
        };
        if has_computed_name || is_name_repeated {
            self.bind_object_literal(owner);
        }
        let in_pattern = self.in_assignment_pattern;
        let is_literal = matches!(self.f[owner].kind, ExprKind::Object(_));
        for p in props.iter() {
            self.b.prop_owner[p.idx()] = owner;
            let container = self.b.expr_symbol[owner.idx()];
            if container.is_some() {
                self.bind_literal_member(container, p);
            }
            self.jsdoc_type(JsDocTypeOwner::Prop(p));
            let prop = &self.f[p];
            self.note_private_name(Decl::Property(p), prop.key);
            if let PropKey::Computed(key) = prop.key {
                self.in_assignment_pattern = false;
                let names_a_function = !matches!(
                    prop.kind,
                    PropKind::Init | PropKind::Spread | PropKind::Shorthand
                );
                let method = self.f.function_of(self.f.node(p));
                if method.is_some() {
                    let head = self.enter_function_head(true);
                    // `thisContainer` is the method.
                    let outer_this = (self.this_member, self.this_property);
                    (self.this_member, self.this_property) = (MemberId::NONE, p);
                    self.push_scope(ScopeKind::FunctionName(method), SymbolId::NONE);
                    self.expr(key, Parent::MethodKey(p));
                    self.pop_scope();
                    (self.this_member, self.this_property) = outer_this;
                    self.leave_function_head(head);
                } else {
                    self.expr(
                        key,
                        if names_a_function {
                            Parent::MethodKey(p)
                        } else {
                            Parent::PropKey(p)
                        },
                    );
                }
            }
            if prop.value.is_some() {
                // `name: value` in an object literal: `bindChildren` propagates the flag only
                // through it, and `requiresScopeChangeWorker` inspects only its name.
                let is_assignment = is_literal && prop.kind == PropKind::Init;
                self.in_assignment_pattern = in_pattern && is_assignment;
                let scope_change_of = self.scope_change_of;
                if is_assignment {
                    self.scope_change_of = FnId::NONE;
                }
                self.expr(prop.value, Parent::Prop(p));
                self.scope_change_of = scope_change_of;
            }
        }
        self.in_assignment_pattern = in_pattern;
    }
}
