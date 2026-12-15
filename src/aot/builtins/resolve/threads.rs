//! Finds out whether a file uses threads. The globals of the Thread API exist only in a program that does, so they resolve
//! to no built-in here, and the engine looks them up.

use super::SourceDialect;
use super::mention_use::MentionUse;
use super::resolver::Resolver;
use super::written_members::holder_of;
use crate::builtins::table::{self, BuiltinId};
use bun_sema::atom::Atom;
use bun_sema::bind::{AssignmentTarget, Binding, Parent};
use bun_sema::fold::Decision;
use bun_sema::hir::{BinOp, CallId, ExprId, ExprKind, MemberKey, PatId, PropKey};
use bun_sema::node::NodeData;

/// The globals that are not the same with and without threads.
const GLOBALS: [BuiltinId; 6] = [
    BuiltinId::Thread,
    BuiltinId::Lock,
    BuiltinId::Condition,
    BuiltinId::ThreadLocal,
    BuiltinId::ConcurrentAccessError,
    BuiltinId::Atomics,
];

const MOST_STEPS_TO_GLOBAL_OBJECT: u32 = 6;

/// What is done with the global `Thread`. The others turn nothing on: programs without threads have those names too.
#[derive(Copy, Clone, Default, PartialEq, Eq, Debug)]
pub struct ThreadGlobals {
    used: bool,
    /// A bit for each of `GLOBALS`. The lowest is for `Thread`.
    stored: u8,
    /// `new root.Thread(f)`
    used_indirectly: bool,
    /// `x.Thread = ..`, where `x` can be the global object by a way that is not followed.
    stored_in_some_object: bool,
}

impl ThreadGlobals {
    /// A program that stores a global of that name means its own.
    pub fn need_threads(self) -> bool {
        (self.used || (self.used_indirectly && !self.stored_in_some_object)) && !self.is_stored()
    }

    pub fn is_stored(self) -> bool {
        self.stored & 1 != 0
    }

    #[inline(never)]
    #[optimize(size)]
    pub fn stored_names(self) -> Vec<&'static [u8]> {
        let mut names = Vec::new();
        for (position, &class) in GLOBALS.iter().enumerate() {
            if self.stored & (1 << position) != 0 {
                names.push(table::text_of_name(table::entry(class).name));
            }
        }
        names
    }

    pub fn add(&mut self, other: ThreadGlobals) {
        self.used |= other.used;
        self.stored |= other.stored;
        self.used_indirectly |= other.used_indirectly;
        self.stored_in_some_object |= other.stored_in_some_object;
    }
}

impl Resolver<'_, '_> {
    fn atoms_of_thread_globals(&self) -> [Option<Atom>; GLOBALS.len()] {
        GLOBALS.map(|id| self.input.names.atom_of(table::entry(id).name))
    }

    pub(super) fn collect_thread_globals(&mut self) {
        if self.input.dialect == SourceDialect::Runtime {
            return;
        }
        let (hir, bound) = (self.input.hir, self.input.bound);
        let atoms = self.atoms_of_thread_globals();
        for index in 0..self.computed.len() {
            let expr = self.computed[index];
            let (object, name) = match (hir[expr].kind, hir.member_key(expr)) {
                (ExprKind::Ident(name), _) => (None, name),
                (_, Some((object, MemberKey::Name(name)))) => (Some(object), name),
                _ => continue,
            };
            let Some(position) = atoms.iter().position(|&atom| atom == Some(name)) else {
                continue;
            };
            let is_global = match object {
                None => matches!(bound.binding(expr), Binding::Free),
                Some(object) => (self.value_of(object).or_else(|| self.held_value_of(object)))
                    .is_some_and(|value| value.path.id == BuiltinId::GlobalThis),
            };
            if !self.is_evaluated(expr) {
                continue;
            }
            if !is_global {
                if let (Some(object), BuiltinId::Thread) = (object, GLOBALS[position]) {
                    self.look_at_member_named_thread(expr, object);
                }
                continue;
            }
            self.output.mentions_that_observe_threads.push(Some(expr));
            if GLOBALS[position] != BuiltinId::Thread {
                self.note_use_of_other_class(expr, GLOBALS[position]);
                if GLOBALS[position] != BuiltinId::Atomics && self.may_be_created_by_store(expr) {
                    self.output.thread_globals.stored |= 1 << position;
                }
                continue;
            }
            if self.may_be_created_by_store(expr) {
                let is_plain = bound.is_write_only_access(hir, self.outermost_assertion_of(expr));
                self.output.thread_globals.stored |=
                    u8::from(is_plain || !self.is_assigned_global(expr, name));
            } else if !matches!(self.classify_use(expr), MentionUse::Inspected)
                && !self.reads_member_that_thread_lacks(expr)
            {
                self.note_use_of_thread(NodeData::Expr(expr));
            }
        }
        if let [Some(thread), ..] = atoms {
            self.output.thread_globals.stored |=
                u8::from(self.may_define_global_indirectly(thread));
        }
    }

    #[inline(never)]
    #[optimize(size)]
    fn look_at_member_named_thread(&mut self, member: ExprId, object: ExprId) {
        self.output.thread_globals.stored_in_some_object |= self.may_be_created_by_store(member);
        if self.may_be_constructed_with_function(member)
            && self.is_always_global_object(object, MOST_STEPS_TO_GLOBAL_OBJECT)
        {
            self.output.thread_globals.used_indirectly = true;
            self.output
                .uses_of_thread_classes
                .push((NodeData::Expr(member), BuiltinId::Thread));
            self.output.mentions_that_observe_threads.push(Some(member));
        }
    }

    /// `Lock`, `Condition` and `ThreadLocal` take no arguments.
    #[inline(never)]
    #[optimize(size)]
    fn note_use_of_other_class(&mut self, class: ExprId, id: BuiltinId) {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let is_used = match self.find_construction_of(class) {
            Some(call) => hir[call].args.is_empty(),
            None => matches!(bound.parent_of_expr(class), Parent::ClassExtends(_)),
        };
        if is_used
            && matches!(self.input.decisions.decision(class), Decision::Unknown)
            && bound.dynamic_lookup_scope(NodeData::Expr(class)).is_none()
        {
            self.output
                .uses_of_thread_classes
                .push((NodeData::Expr(class), id));
        }
    }

    /// `Thread.sleep()` is meant for another runtime, or for the program's own class.
    #[inline(never)]
    #[optimize(size)]
    fn reads_member_that_thread_lacks(&self, thread: ExprId) -> bool {
        const CHAIN: [BuiltinId; 3] = [
            BuiltinId::Thread,
            BuiltinId::FunctionPrototype,
            BuiltinId::ObjectPrototype,
        ];
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(access) = bound.parent_of_expr(self.outermost_assertion_of(thread)) else {
            return false;
        };
        let Some((_, MemberKey::Name(name))) = hir.member_key(access) else {
            return false;
        };
        let is_member = |name| {
            CHAIN
                .iter()
                .any(|&it| table::own_member(it, name).is_some())
        };
        !self.input.names.get(name).is_some_and(is_member) && !self.may_be_created_by_store(access)
    }

    fn find_construction_of(&self, class: ExprId) -> Option<CallId> {
        let (hir, class) = (self.input.hir, self.outermost_assertion_of(class));
        let Parent::Expr(parent) = self.input.bound.parent_of_expr(class) else {
            return None;
        };
        match hir[parent].kind {
            ExprKind::New(call) if hir[call].callee == class => Some(call),
            _ => None,
        }
    }

    fn may_be_constructed_with_function(&self, class: ExprId) -> bool {
        let hir = self.input.hir;
        let first = (self.find_construction_of(class)).and_then(|it| hir.ids(hir[it].args).next());
        first.is_some_and(|it| {
            !matches!(
                hir[it].kind,
                ExprKind::String(_)
                    | ExprKind::Number(_)
                    | ExprKind::Array(_)
                    | ExprKind::Object(_)
            )
        })
    }

    fn may_be_created_by_store(&self, target: ExprId) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        match bound.get_assignment_target(hir, self.outermost_assertion_of(target)) {
            Some(AssignmentTarget::Assign(None) | AssignmentTarget::ForInOrOf) => true,
            Some(AssignmentTarget::Assign(Some(BinOp::Nullish | BinOp::Or))) => {
                hir.member_key(target).is_some()
            }
            _ => false,
        }
    }

    fn is_assigned_global(&self, target: ExprId, name: Atom) -> bool {
        let (hir, bound) = (self.input.hir, self.input.bound);
        let Parent::Expr(store) = bound.parent_of_expr(self.outermost_assertion_of(target)) else {
            return false;
        };
        // In a pattern, the value is only a default.
        matches!(hir[store].kind, ExprKind::Assign { value, .. } if self.is_value_of_global(value, name))
            && bound.get_assignment_target(hir, store).is_none()
    }

    /// By a call, or through a variable: `(root => { root.Thread = Own })(globalThis)`.
    fn may_define_global_indirectly(&self, name: Atom) -> bool {
        let mut holders = self.output.mentioned.iter().map(|&id| holder_of(id));
        if !holders.any(|it| it == BuiltinId::GlobalThis || table::stubs_global(it)) {
            return false;
        }
        let hir = self.input.hir;
        // Following the operand of every call would take quadratic time.
        let spells_key = hir.props.iter().any(|it| it.key == PropKey::Name(name))
            || (self.evaluated_exprs())
                .any(|it| matches!(hir[it].kind, ExprKind::String(text) if text == name));
        self.evaluated_exprs().any(|expr| {
            let defines = match hir.member_key(expr) {
                Some((object, key)) => {
                    key == MemberKey::Name(name)
                        && self.may_be_created_by_store(expr)
                        && self.global_object_flows_to(object)
                        && !self.is_assigned_global(expr, name)
                }
                None => spells_key && self.is_call_that_may_define_global(expr, name),
            };
            defines && self.is_evaluated(expr)
        })
    }

    pub(super) fn note_thread_global_in_pattern(
        &mut self,
        holder: BuiltinId,
        name: Atom,
        pattern: PatId,
    ) {
        if holder != BuiltinId::GlobalThis {
            return;
        }
        let atoms = self.atoms_of_thread_globals();
        let Some(position) = atoms.iter().position(|&atom| atom == Some(name)) else {
            return;
        };
        self.output.mentions_that_observe_threads.push(None);
        if GLOBALS[position] == BuiltinId::Thread {
            self.note_use_of_thread(NodeData::Pat(pattern));
        }
    }

    fn note_use_of_thread(&mut self, node: NodeData) {
        self.output.thread_globals.used = true;
        self.output
            .uses_of_thread_classes
            .push((node, BuiltinId::Thread));
    }
}
