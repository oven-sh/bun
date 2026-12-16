use bun_lint_oxlint::ast_util::is_react_component_name;
use crate::jsx::get_jsx_element_name;
use crate::react::is_jsx;
use bun_lint_oxlint::text::glob_match;
use bun_core::strings;
use bun_lint::glob::Minimatch;
use bun_lint::context::interpolate_text;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use rustc_hash::FxHashMap;
use std::borrow::Cow;

type Names = Vec<Box<[u8]>>;

/// A string from the options that can be a glob pattern.
struct Glob {
    pattern_text: Box<[u8]>,
    minimatch: Minimatch,
}

/// The prop's name, or a pattern for it.
enum Forbidden {
    Name(Box<[u8]>),
    Pattern(Glob),
}

struct ForbidOption {
    key: Forbidden,
    allowed_for: Names,
    allowed_for_patterns: Vec<Glob>,
    disallowed_for: Names,
    disallowed_for_patterns: Vec<Glob>,
    message: Option<Box<[u8]>>,
}

/// Disallow certain props on components.
pub struct ForbidComponentProps {
    forbid: Vec<ForbidOption>,
    /// Upstream's `Map`, as indices into `forbid`. A repeated key keeps its first position but takes the last value.
    map: Vec<usize>,
    /// `forbid: []`
    is_empty_list: bool,
}

const PROP_IS_FORBIDDEN: &Message = &Message::new("propIsForbidden", "Prop \"{{prop}}\" is forbidden on Components");
const CUSTOM: &Message = &Message::new("", "{{message}}");
const FORBID_COMPONENT_PROPS: &Message = &Message::new("", "Prop \"{{prop}}\" is forbidden on Components");

impl Rule for ForbidComponentProps {
    const META: Meta = Meta::plugin(Plugin::React, "forbid-component-props", Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    /// `{ forbid: ["a", { propName | propNamePattern, allowedFor, allowedForPatterns, disallowedFor,
    /// disallowedForPatterns, message }] }`
    fn new(options: &Options) -> Self {
        let item = |item: &Json| {
            if let Some(name) = item.as_str() {
                return Some(ForbidOption::new(Forbidden::Name(name.into())));
            }
            let list = |key: &[u8]| {
                item.get(key).and_then(Json::as_array).unwrap_or_default().iter().filter_map(Json::as_str)
            };
            let key = match item.get(b"propName").and_then(Json::as_str) {
                Some(name) => Forbidden::Name(name.into()),
                None => Forbidden::Pattern(Glob::new(item.get(b"propNamePattern")?.as_str()?)),
            };
            Some(ForbidOption {
                allowed_for: list(b"allowedFor").map(Box::from).collect(),
                allowed_for_patterns: list(b"allowedForPatterns").map(Glob::new).collect(),
                disallowed_for: list(b"disallowedFor").map(Box::from).collect(),
                disallowed_for_patterns: list(b"disallowedForPatterns").map(Glob::new).collect(),
                message: item.get(b"message").and_then(Json::as_str).map(Box::from),
                ..ForbidOption::new(key)
            })
        };
        let configuration = options.object(0);
        let mut forbid: Vec<ForbidOption> = configuration.array("forbid").iter().filter_map(item).collect();
        let is_empty_list = forbid.is_empty() && configuration.has("forbid");
        if forbid.is_empty() {
            forbid.extend([&b"className"[..], b"style"].map(|it| ForbidOption::new(Forbidden::Name(it.into()))));
        }
        let mut map: Vec<usize> = Vec::new();
        {
            let mut slot_by_key: FxHashMap<&[u8], usize> = FxHashMap::default();
            for (at, it) in forbid.iter().enumerate() {
                let next = map.len();
                let slot = *slot_by_key.entry(it.key.text()).or_insert(next);
                match map.get_mut(slot) {
                    Some(last) => *last = at,
                    None => map.push(at),
                }
            }
        }
        ForbidComponentProps { forbid, map, is_empty_list }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        // oxlint treats an empty list like a missing one.
        let has_work = if file.language().is_oxlint() { is_jsx(file) } else { !self.is_empty_list };
        has_work.then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let tool = cx.language().tool();
        if jsx.attrs().is_empty() || !jsx.tag().is_some_and(|name| is_component(name, tool)) {
            return;
        }
        let mut tag = None;
        for attribute in jsx.attrs().iter().filter(|it| it.kind() != PropKind::Spread) {
            let Some((key, name)) = attribute.key().and_then(|key| Some((key, key.name()?.bytes()))) else {
                continue;
            };
            let prop_name = match strings::split_once_char(name, b':') {
                None => name,
                // For `a:b` oxlint uses `b`. Upstream gets no name there.
                Some(it) if tool == Tool::Oxlint => it.1,
                Some(_) => continue,
            };
            let Some(option) = self.get_prop_options(prop_name, tool) else {
                continue;
            };
            if !option.is_forbidden(tag.get_or_insert_with(|| tag_of(jsx, tool)).as_deref(), tool) {
                continue;
            }
            // oxlint reports the name.
            let span = if tool == Tool::Oxlint { key.span(cx.file()) } else { attribute.span() };
            match option.message.as_deref().filter(|it| tool == Tool::Oxlint || !it.is_empty()) {
                Some(message) if tool == Tool::Oxlint => cx.report(span, CUSTOM).data("message", message.to_vec()),
                Some(message) => cx.report(span, CUSTOM).data("message", custom_message(message, prop_name)),
                None if tool == Tool::Oxlint => cx.report(span, FORBID_COMPONENT_PROPS).data("prop", prop_name),
                None => cx.report(span, PROP_IS_FORBIDDEN).data("prop", prop_name),
            };
        }
    }
}

impl ForbidComponentProps {
    fn get_prop_options(&self, prop: &[u8], tool: Tool) -> Option<&ForbidOption> {
        // For oxlint the first match wins, whether it's a name or a pattern.
        if tool == Tool::Oxlint {
            return self.forbid.iter().find(|it| match &it.key {
                Forbidden::Name(name) => **name == *prop,
                Forbidden::Pattern(glob) => glob.matches(prop, tool),
            });
        }
        let is_named = |it: &&ForbidOption| it.key.text() == prop;
        let matches = |it: &&ForbidOption| matches!(&it.key, Forbidden::Pattern(glob) if glob.matches(prop, tool));
        let entries = || self.map.iter().filter_map(|at| self.forbid.get(*at));
        entries().find(is_named).or_else(|| entries().find(matches))
    }
}

impl Glob {
    fn new(pattern_text: &[u8]) -> Glob {
        Glob { pattern_text: pattern_text.into(), minimatch: Minimatch::new(pattern_text) }
    }

    fn matches(&self, name: &[u8], tool: Tool) -> bool {
        // oxlint uses the `fast-glob` crate.
        if tool == Tool::Oxlint { glob_match(&self.pattern_text, name) } else { self.minimatch.matches(name) }
    }
}

impl Forbidden {
    fn text(&self) -> &[u8] {
        match self {
            Forbidden::Name(name) => name,
            Forbidden::Pattern(glob) => &glob.pattern_text,
        }
    }
}

impl ForbidOption {
    fn new(key: Forbidden) -> ForbidOption {
        ForbidOption {
            key,
            allowed_for: Vec::new(),
            allowed_for_patterns: Vec::new(),
            disallowed_for: Vec::new(),
            disallowed_for_patterns: Vec::new(),
            message: None,
        }
    }

    /// `tag` is `None` for a tag that can't equal any string.
    fn is_forbidden(&self, tag: Option<&[u8]>, tool: Tool) -> bool {
        let is_in = |names: &Names| tag.is_some_and(|tag| names.iter().any(|it| **it == *tag));
        let matches_any =
            |patterns: &[Glob]| tag.is_some_and(|tag| patterns.iter().any(|it| it.matches(tag, tool)));
        if self.disallowed_for.is_empty() && self.disallowed_for_patterns.is_empty() {
            !is_in(&self.allowed_for) && !matches_any(&self.allowed_for_patterns)
        } else {
            is_in(&self.disallowed_for) || matches_any(&self.disallowed_for_patterns)
        }
    }
}

/// True if the element with that name is a component.
fn is_component(name: Expr<'_>, tool: Tool) -> bool {
    // oxlint checks for an ASCII capital.
    if tool == Tool::Oxlint {
        return get_component_name(name).is_some_and(is_react_component_name);
    }
    // `componentName[0] !== componentName[0].toUpperCase()`. Half of a surrogate pair has no case.
    let is_dom_node = |name: &[u8]| {
        let (first, size) = strings::wtf8_codepoint_at(name, 0);
        first <= 0xFFFF && name.get(..size).is_some_and(|it| !text::is_upper_case(it))
    };
    match name.kind() {
        // Upstream gets no name there.
        ExprKind::String(name) if strings::contains_char(name.bytes(), b':') => true,
        _ => get_component_name(name).is_some_and(|it| !is_dom_node(it)),
    }
}

/// Returns the tag name that the options' lists are matched against.
fn tag_of(jsx: Jsx<'_>, tool: Tool) -> Option<Cow<'_, [u8]>> {
    match jsx.tag()?.kind() {
        // For `<a:b>` upstream has a node instead of a name,
        ExprKind::String(name) if tool == Tool::Eslint && strings::contains_char(name.bytes(), b':') => None,
        // and for `<a.b.c>` it reads the `name` of an `object` that has none.
        ExprKind::Dot { obj, name, .. } if tool == Tool::Eslint && obj.tag() == ExprTag::Dot => {
            Some(Cow::Owned([&b"undefined."[..], name.bytes()].concat()))
        }
        _ => Some(get_jsx_element_name(jsx)),
    }
}

/// ESLint interpolates `data` into a message from the options too.
#[cold]
pub(crate) fn custom_message(message: &[u8], prop: &[u8]) -> Vec<u8> {
    match std::str::from_utf8(message) {
        Ok(message) => interpolate_text(message, |name| (name == "prop").then_some(prop)),
        Err(_) => message.to_vec(),
    }
}

/// Returns the last part of an element's name, which decides whether it's a component.
fn get_component_name(name: Expr<'_>) -> Option<&[u8]> {
    match name.kind() {
        ExprKind::Ident(name) => Some(name.bytes()),
        ExprKind::String(name) => {
            Some(strings::split_once_char(name.bytes(), b':').map_or_else(|| name.bytes(), |it| it.1))
        }
        ExprKind::Dot { name, .. } => Some(name.bytes()),
        _ => None,
    }
}
