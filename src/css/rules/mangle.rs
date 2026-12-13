//! What `--minify-syntax` does to a list of rules, after esbuild's `mangleRules`.

use bun_collections::HashMap;
use bun_core::StackCheck;
use bun_wyhash::Wyhash;

use crate::css_rules::layer::LayerStatementRule;
use crate::css_rules::style::StyleRule;
use crate::css_rules::{CssRule, CssRuleList};
use crate::media_query::MediaList;
use crate::selectors::parser::{Component, Selector, SelectorList};
use crate::{PrintErr, Printer, SmallList};

#[derive(Clone, Copy)]
struct Context<'a, 'bump> {
    stack_check: StackCheck,
    enclosing_at_media: Option<(&'a MediaList<'bump>, &'a Context<'a, 'bump>)>,
    is_in_style_rule: bool,
}

impl<'bump> Context<'_, 'bump> {
    fn is_in_at_media(&self, query: &MediaList<'bump>) -> bool {
        const MAX_LEVELS: usize = 4;
        core::iter::successors(self.enclosing_at_media, |(_, outer)| {
            outer.enclosing_at_media
        })
        .take(MAX_LEVELS)
        .any(|(enclosing, _)| enclosing.eql(query))
    }
}

pub(crate) fn mangle_style_sheet<R>(rules: &mut CssRuleList<R>) {
    let context = Context {
        stack_check: StackCheck::init(),
        enclosing_at_media: None,
        is_in_style_rule: false,
    };
    mangle_rules(rules, &context);
}

fn mangle_rules<'bump, R>(list: &mut CssRuleList<'bump, R>, context: &Context<'_, 'bump>) {
    if list.v.is_empty() || !context.stack_check.is_safe_to_recurse() {
        return;
    }
    // Declarations that end up in one block count as each other's fallbacks, and get no others.
    if context.enclosing_at_media.is_some() && !context.is_in_style_rule {
        unwrap_repeated_at_media(&mut list.v, context);
    }
    list.v.retain_mut(|rule| {
        mangle_contents(rule, context);
        match rule {
            // Without a dead rule between them, `minify` can merge nested rules again and again.
            CssRule::Style(style) if context.is_in_style_rule => !style.is_empty(),
            CssRule::Style(style) => !style.is_empty() && !is_dead(style),
            // `minify` starts over on the rules that it merges across one that it drops.
            CssRule::Media(media) => !media.rules.v.is_empty() && !media.query.never_matches(),
            CssRule::Supports(supports) => !supports.rules.v.is_empty(),
            CssRule::LayerBlock(layer) if layer.rules.v.is_empty() => {
                let Some(name) = layer.name.take_if(|_| !context.is_in_style_rule) else {
                    return layer.name.is_some();
                };
                // "@layer a {}" => "@layer a;"
                *rule = CssRule::LayerStatement(LayerStatementRule {
                    names: SmallList::with_one(name),
                    loc: layer.loc,
                });
                true
            }
            _ => true,
        }
    });
}

/// From the outside in, so that a rule does not move again for each level around it.
fn unwrap_repeated_at_media<'bump, R>(
    rules: &mut Vec<CssRule<'bump, R>>,
    context: &Context<'_, 'bump>,
) {
    if !rules
        .iter()
        .any(|rule| matches!(rule, CssRule::Media(it) if context.is_in_at_media(&it.query)))
    {
        return;
    }
    let mut pending = vec![core::mem::take(rules).into_iter()];
    while let Some(innermost) = pending.last_mut() {
        match innermost.next() {
            Some(CssRule::Media(media)) if context.is_in_at_media(&media.query) => {
                pending.push(media.rules.v.into_iter());
            }
            Some(rule) => rules.push(rule),
            None => drop(pending.pop()),
        }
    }
}

fn mangle_contents<'bump, R>(rule: &mut CssRule<'bump, R>, context: &Context<'_, 'bump>) {
    let mut inner = *context;
    match rule {
        // An empty "@keyframes" stays: it still dispatches animation events.
        CssRule::Keyframes(rule) => rule.keyframes.retain(|k| !k.declarations.is_empty()),
        CssRule::Media(media) => {
            inner.enclosing_at_media = Some((&media.query, context));
            mangle_rules(&mut media.rules, &inner);
        }
        CssRule::Style(style) => {
            remove_duplicate_selectors(&mut style.selectors);
            inner.is_in_style_rule = true;
            mangle_rules(&mut style.rules, &inner);
        }
        CssRule::LayerBlock(layer) => {
            mangle_rules(&mut layer.rules, context);

            // "@layer a { @layer b { c {} } }" => "@layer a.b { c {} }"
            let (Some(name), [only]) = (&mut layer.name, layer.rules.v.as_mut_slice()) else {
                return;
            };
            if let CssRule::LayerBlock(only) = only
                && let Some(inner_name) = &only.name
            {
                name.v.append_slice(inner_name.v.slice());
                layer.rules = core::mem::take(&mut only.rules);
            } else if let CssRule::LayerStatement(only) = only
                && let [inner_name] = only.names.slice()
            {
                name.v.append_slice(inner_name.v.slice());
                layer.rules.v.clear();
            }
        }
        CssRule::Scope(rule) => mangle_rules(&mut rule.rules, context),
        CssRule::Supports(rule) => mangle_rules(&mut rule.rules, context),
        CssRule::Container(rule) => mangle_rules(&mut rule.rules, context),
        CssRule::MozDocument(rule) => mangle_rules(&mut rule.rules, context),
        CssRule::StartingStyle(rule) => mangle_rules(&mut rule.rules, context),
        _ => {}
    }
}

impl<R> CssRule<'_, R> {
    /// Prints the comments before this top-level rule, and returns where its own text will start.
    /// `None` if it has an effect even when a copy of it follows, as the first mention of a layer has.
    pub fn start_if_removable(&self, dest: &mut Printer) -> Result<Option<usize>, PrintErr> {
        let Some(loc) = self.loc().filter(|_| self.is_removable()) else {
            return Ok(None);
        };
        dest.print_legal_comments_before(loc)?;
        Ok(Some(dest.bytes_written()))
    }

    fn is_removable(&self) -> bool {
        let mut pending = Vec::new();
        let mut next = Some(core::slice::from_ref(self));
        while let Some(rules) = next {
            for rule in rules {
                let nested = match rule {
                    CssRule::Style(rule) => &rule.rules,
                    CssRule::Media(rule) => &rule.rules,
                    CssRule::Supports(rule) => &rule.rules,
                    CssRule::Container(rule) => &rule.rules,
                    CssRule::MozDocument(rule) => &rule.rules,
                    CssRule::Scope(rule) => &rule.rules,
                    CssRule::StartingStyle(rule) => &rule.rules,
                    CssRule::Ignored
                    | CssRule::NestedDeclarations(_)
                    | CssRule::Keyframes(_)
                    | CssRule::FontFace(_)
                    | CssRule::FontPaletteValues(_)
                    | CssRule::CounterStyle(_)
                    | CssRule::Page(_)
                    | CssRule::Property(_)
                    | CssRule::Viewport(_)
                    | CssRule::Known(_) => continue,
                    _ => return false,
                };
                if !nested.v.is_empty() {
                    pending.push(nested.v.as_slice());
                }
            }
            next = pending.pop();
        }
        true
    }
}

/// `:is()` and `:where()` match nothing. A nested `:not(&)` still would.
fn is_dead<R>(rule: &StyleRule<R>) -> bool {
    let matches_nothing = |component: &Component| matches!(component, Component::Is(list) | Component::Where(list) if list.is_empty());
    rule.rules.v.is_empty()
        && (rule.selectors.v.slice().iter()).all(|one| one.components.iter().any(matches_nothing))
}

fn remove_duplicate_selectors(list: &mut SelectorList) {
    // A few selectors are compared faster than they are hashed.
    let mut unchecked: &[Selector] = list.v.slice();
    while let [first, rest @ ..] = unchecked
        && rest.len() < 16
        && !rest.iter().any(|other| first.eql(other))
    {
        unchecked = rest;
    }
    if unchecked.is_empty() {
        return;
    }
    let mut first_with_hash: HashMap<u64, usize> = HashMap::default();
    for selector in core::mem::take(&mut list.v) {
        let mut hasher = Wyhash::init(0);
        selector.hash(&mut hasher);
        let kept: &[Selector] = list.v.slice();
        let first = *first_with_hash
            .entry(hasher.final_())
            .or_insert_with(|| kept.len());
        if !kept.get(first).is_some_and(|first| first.eql(&selector)) {
            list.v.append(selector);
        }
    }
}
