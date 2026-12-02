use core::mem::take;
use core::ops::Range;

use bun_sema::atom::Atom;
use bun_sema::bind::Parent;
use bun_sema::hir::{CallId, ExprId, ExprKind, Flags};
use rustc_hash::FxHashSet;

use super::tree::Tree;
use super::values::{Source, Tracer};
use super::{Outline, last_token};
use crate::builtins::{BuiltinId, table};
use crate::report::blocks::sort_by_offset;

const GLOBALS_WITH_SHORT_FUNCTIONS: [&[u8]; 7] = [
    b"Array", b"JSON", b"Math", b"Number", b"Object", b"Reflect", b"String",
];

/// What a function does, next to the time that a slow call takes.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Work {
    Little,
    Unknown,
    Loop,
}

/// What has the field that gets a function.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum Holder {
    ClassNamedAt(u32),
    ObjectLiteral,
    Unknown,
}

/// How the code gets to call what `bind()` has returned.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::report) enum BoundCall {
    OfVariable,
    OfField,
    /// By `filter()` or the like.
    PerElement,
}

/// A call of `bind()` whose result is kept.
pub(in crate::report) struct Bind {
    /// Where the engine reports it.
    pub at: u32,
    /// What stands in front of the arguments, but for a function that is written there.
    pub callee: Range<u32>,
    /// Where the engine reports the read of `bind`.
    pub read_at: u32,
    /// The same for the `method` of `object.method.bind()`.
    pub method_read_at: Option<u32>,
    pub is_method_of_this: bool,
    /// Sockets and SQL statements have a `bind()` too.
    pub looks_like_function: bool,
    /// Where its name is.
    pub field: Option<(u32, Holder)>,
    /// `this.a = this.a.bind(this)`
    pub replaces_method: bool,
    pub work: Work,
    known_function_at: Option<u32>,
    name_of_function: Option<Atom>,
    own_name: Atom,
}

fn is_method_of_language(name: &[u8]) -> bool {
    use BuiltinId::{
        ArrayPrototype, FunctionPrototype, MapPrototype, NumberPrototype, ObjectPrototype,
        RegExpPrototype, SetPrototype, StringPrototype,
    };
    table::find_name(name).is_some_and(|name| {
        let prototypes = [
            ArrayPrototype,
            FunctionPrototype,
            MapPrototype,
            NumberPrototype,
            ObjectPrototype,
            RegExpPrototype,
            SetPrototype,
            StringPrototype,
        ];
        (prototypes.into_iter()).any(|it| table::own_member(it, name).is_some())
    })
}

impl Tree<'_, '_> {
    /// The `function` of `function.bind()`.
    fn function_bound_by(&self, call: ExprId) -> Option<(CallId, ExprId)> {
        let ExprKind::Call(site) = self.kind(call) else {
            return None;
        };
        let member = self.named_member(self.callee(site));
        Some((site, member.filter(|it| it.1 == b"bind")?.0))
    }
}

impl Tracer<'_, '_, '_> {
    pub(super) fn find_calls_of_bound_functions(&mut self) -> Vec<(u32, u32, BoundCall)> {
        let (tree, mut calls) = (self.tree, Vec::new());
        if self.outline.binds.is_empty() {
            return calls;
        }
        for expression in tree.expressions() {
            let ExprKind::Call(site) = tree.kind(expression) else {
                continue;
            };
            let callee = tree.callee(site);
            let callback = (tree.argument(site, 0)).filter(|_| tree.has_list_method(site));
            let (function, kind) = match callback {
                Some(callback) => (callback, BoundCall::PerElement),
                None if tree.member(callee).is_some() => (callee, BoundCall::OfField),
                None => (callee, BoundCall::OfVariable),
            };
            let value = self.trace(function, 0);
            if let (Source::Made(made), true) = (value.source, value.is_outermost)
                && let Some((bind, _)) = tree.function_bound_by(made)
            {
                let at = |site| last_token(tree.hir, tree.callee(site));
                calls.push((at(site), at(bind), kind));
            }
        }
        calls
    }
}

impl Outline {
    fn field_set_to(&self, tree: &Tree<'_, '_>, value: ExprId) -> Option<(u32, Holder)> {
        let (hir, (outer, user)) = (tree.hir, tree.user_of(value));
        let class = || {
            let name = self.name_of_class_at(hir[value].pos);
            name.map_or(Holder::Unknown, Holder::ClassNamedAt)
        };
        match tree.bound.parent_of_expr(outer) {
            Parent::Prop(it) => Some((hir[it].pos, Holder::ObjectLiteral)),
            Parent::MemberInit(it) if !hir[it].flags.contains(Flags::STATIC) => {
                Some((hir[it].name_pos, class()))
            }
            _ => match tree.kind(user?) {
                ExprKind::Assign { target, value, .. } if value == outer => {
                    let (object, name) = tree.member(hir.skip_type_assertions(target))?;
                    match tree.kind(object) {
                        _ if name.is_empty() => None,
                        ExprKind::This => Some((name.start, class())),
                        _ => Some((name.start, Holder::Unknown)),
                    }
                }
                _ => None,
            },
        }
    }

    fn bind_of(&self, tree: &Tree<'_, '_>, call: ExprId) -> Option<Bind> {
        let hir = tree.hir;
        let (site, function) = tree.function_bound_by(call)?;
        let callee = tree.callee(site);
        let ExprKind::Dot { name: own_name, .. } = tree.kind(callee) else {
            return None;
        };
        if tree.is_dropped(call) || tree.member_of(call).is_some() {
            return None;
        }
        let text_of = |it| tree.text(tree.range(it));
        let receiver = (tree.argument(site, 0)).map(|it| hir.skip_type_assertions(it));
        let method = tree.named_member(function);
        let is_this = |it| matches!(tree.kind(it), ExprKind::This);
        let is_method_of_this = method.is_some_and(|it| is_this(it.0));
        let is_plain =
            |it| is_this(it) || matches!(text_of(it), b"null" | b"undefined" | b"globalThis");
        let known_function_at = tree.function_at(function).map(|it| hir[it].anchor);
        let is_short = |(object, name): (ExprId, &[u8])| match tree.global(object) {
            b"" => is_method_of_language(name),
            global => GLOBALS_WITH_SHORT_FUNCTIONS.contains(&global),
        };
        Some(Bind {
            at: last_token(hir, callee),
            callee: match tree.kind(function) {
                ExprKind::Fn(_) => hir[function].end..hir[callee].end,
                _ => tree.range(callee),
            },
            read_at: last_token(hir, tree.member(callee)?.0),
            method_read_at: (tree.member(function)).map(|it| last_token(hir, it.0)),
            is_method_of_this,
            looks_like_function: known_function_at.is_some()
                || receiver.is_some_and(is_plain)
                || method.is_some_and(|(object, _)| {
                    receiver.map(text_of) == Some(text_of(object))
                        || text_of(object).ends_with(b".prototype")
                }),
            field: self.field_set_to(tree, call),
            replaces_method: (tree.user_of(call).1).is_some_and(|user| {
                matches!(
                    tree.kind(user),
                    ExprKind::Assign { target, .. } if text_of(target) == text_of(function)
                )
            }),
            work: match method.is_some_and(is_short) {
                true => Work::Little,
                false => Work::Unknown,
            },
            known_function_at,
            name_of_function: match tree.kind(function) {
                ExprKind::Ident(name) | ExprKind::Dot { name, .. } => Some(name),
                _ => None,
            },
            own_name,
        })
    }

    pub(super) fn add_binds(&mut self, tree: &Tree<'_, '_>) {
        let calls = tree.expressions();
        self.binds = calls.filter_map(|it| self.bind_of(tree, it)).collect();
        sort_by_offset(&mut self.binds, |it| it.at);
    }

    pub(super) fn look_up_bound_functions(
        &mut self,
        own_names: &FxHashSet<Atom>,
        names_that_loop: &FxHashSet<Atom>,
    ) {
        let mut binds = take(&mut self.binds);
        binds.retain(|it| it.looks_like_function || !own_names.contains(&it.own_name));
        for bind in &mut binds {
            bind.work = match (bind.known_function_at, bind.name_of_function) {
                (Some(at), _) if self.has_loop_in_scope(at) => Work::Loop,
                (Some(_), _) => Work::Little,
                (_, Some(name)) if names_that_loop.contains(&name) => Work::Loop,
                (_, Some(name)) if own_names.contains(&name) => Work::Little,
                _ => bind.work,
            };
        }
        self.binds = binds;
    }

    pub(in crate::report) fn binds(&self) -> &[Bind] {
        &self.binds
    }

    pub(in crate::report) fn bind_at(&self, offset: u32) -> Option<&Bind> {
        self.bind_around(offset).filter(|it| it.at == offset)
    }

    /// In front of its arguments.
    pub(in crate::report) fn bind_around(&self, offset: u32) -> Option<&Bind> {
        let next = self.binds.partition_point(|it| it.at < offset);
        (self.binds.get(next)).filter(|it| it.callee.contains(&offset))
    }

    /// Each with the `at` of the bind.
    pub(in crate::report) fn calls_of_bound_functions(&self) -> &[(u32, u32, BoundCall)] {
        &self.calls_of_bound_functions
    }
}
