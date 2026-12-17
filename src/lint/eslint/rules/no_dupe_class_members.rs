use bun_lint::prelude::*;
use rustc_hash::{FxHashMap, FxHashSet};
use std::borrow::Cow;

/// Disallow duplicate class members.
pub struct NoDupeClassMembers;

const UNEXPECTED: &Message = &Message::new("unexpected", "Duplicate name '{{name}}'.");

const INIT: u8 = 1 << 0;
const GET: u8 = 1 << 1;
const SET: u8 = 1 << 2;
/// How far those three bits are shifted for a static member.
const STATIC: u8 = 3;

/// Only kept between classes to reuse its allocations.
#[derive(Default)]
pub struct Seen<'a> {
    /// The names of one class's members so far, as written in their keys.
    names: FxHashSet<Name<'a>>,
    /// The names that one class's members have defined so far, each with the kinds of definition. With an oxlint
    /// config, also the last member with that name.
    defined: FxHashMap<Cow<'a, [u8]>, (u8, Option<Member<'a>>)>,
}

/// The range of ESLint's `key`.
fn key_span(member: Member<'_>) -> Option<Span> {
    match member.constructor_keyword() {
        Some(keyword) => Some(keyword.span()),
        None => Some(member.key()?.inner_span(member.file())),
    }
}

/// oxlint compares a member with the last one before it that has the same name, whatever kind that is. Two members with
/// the same private name are a syntax error.
fn oxlint_redeclares(member: Member<'_>, before: Member<'_>) -> bool {
    let is_private = |it: Member<'_>| it.key().is_some_and(Key::is_private);
    let is_accessor = |it: Member<'_>| matches!(it.kind(), MemberKind::Getter | MemberKind::Setter);
    member.is_static() == before.is_static()
        && !is_private(member)
        && !is_private(before)
        && (member.kind() == before.kind() || !(is_accessor(member) && is_accessor(before)))
}

/// With `ignores_computed`, a member with a computed name is skipped.
pub fn check<'a, R: Rule>(
    class: Class<'a>,
    ignores_computed: bool,
    seen: &mut Seen<'a>,
    cx: &Cx<'a, R>,
) {
    let members = class.members();
    if members.len() < 2 {
        return;
    }
    // Fast path, since few classes have two members with the same name. Only `static constructor` and `[("a")]` have a
    // name that isn't a `Name`.
    seen.names.clear();
    seen.names.reserve(members.len());
    let may_have_duplicates = members.iter().any(|member| match member.kind() {
        MemberKind::Constructor => member.is_static(),
        _ => {
            member.computed_key().is_some()
                || member.key().and_then(Key::name).is_some_and(|name| !seen.names.insert(name))
        }
    });
    if !may_have_duplicates {
        return;
    }
    let seen = &mut seen.defined;
    seen.clear();
    seen.reserve(members.len());
    let tool = cx.language().tool();
    for member in members {
        // Skip overloads, and members that are neither a `MethodDefinition` nor a `PropertyDefinition`. oxlint doesn't
        // make that distinction.
        if tool == Tool::Eslint && member.flags().intersects(Flags::ABSTRACT | Flags::ACCESSOR)
            || member.func().is_some_and(|func| !func.has_body())
        {
            continue;
        }
        let mut has_key = true;
        let name = match member.kind() {
            MemberKind::Constructor if member.is_static() => {
                has_key = member.constructor_keyword().is_some();
                Cow::Borrowed(&b"constructor"[..])
            }
            MemberKind::Method if member.is_constructor() => continue,
            MemberKind::Property | MemberKind::Method | MemberKind::Getter | MemberKind::Setter => {
                let Some(key) = member.key() else {
                    continue;
                };
                if ignores_computed && key.is_computed() {
                    continue;
                }
                let name = match tool {
                    Tool::Oxlint => utils::oxlint::property_key_name(key).map(Cow::Borrowed),
                    Tool::Eslint => ast_utils::get_static_key_name(key),
                };
                let Some(name) = name else {
                    continue;
                };
                name
            }
            _ => continue,
        };
        let (own, conflicting) = match member.kind() {
            MemberKind::Getter => (GET, INIT | GET),
            MemberKind::Setter => (SET, INIT | SET),
            _ => (INIT, INIT | GET | SET),
        };
        let shift = if member.is_static() { STATIC } else { 0 };
        let (state, last) = seen.entry(name.clone()).or_insert((0, None));
        let is_defined = *state & (conflicting << shift) != 0;
        *state |= own << shift;
        if !has_key {
            continue;
        }
        let before = if tool == Tool::Oxlint { last.replace(member) } else { None };
        let is_duplicate = match tool {
            Tool::Oxlint => before.is_some_and(|before| oxlint_redeclares(member, before)),
            Tool::Eslint => is_defined,
        };
        if is_duplicate && let Some(key) = key_span(member) {
            // oxlint reports at the earlier member.
            let report_span = if tool == Tool::Oxlint { before.and_then(key_span).unwrap_or_default() } else { key };
            cx.report(report_span, UNEXPECTED)
                .hint("The last one wins.")
                .labels_with(|labels| {
                    labels.push(key, format!("\"{}\" is re-declared here", bstr::BStr::new(&name[..])));
                })
                .data("name", name);
        }
    }
}

impl Rule for NoDupeClassMembers {
    const META: Meta = Meta::eslint("no-dupe-class-members", Kind::Problem).recommended().hints();
    const ON: On = On::new().classes();
    type State<'a> = Seen<'a>;

    fn new(_: &Options) -> Self {
        NoDupeClassMembers
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Seen<'a>> {
        Some(Seen::default())
    }

    fn class<'a>(&self, class: Class<'a>, cx: &mut Cx<'a, Self>) {
        let mut seen = std::mem::take(&mut cx.state);
        check(class, false, &mut seen, cx);
        cx.state = seen;
    }
}
