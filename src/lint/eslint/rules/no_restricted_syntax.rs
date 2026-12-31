use bun_lint::prelude::*;
use bun_lint::selector::{self, EsNode, Phase, Selector};

/// Disallow specified syntax.
pub struct NoRestrictedSyntax {
    /// In the order ESLint calls a node's listeners.
    restrictions: Vec<Restriction>,
}

struct Restriction {
    selector: Selector,
    message: Box<[u8]>,
}

const RESTRICTED_SYNTAX: &Message = &Message::new("restrictedSyntax", "{{message}}");

fn selector_of(option: &Json) -> Option<&[u8]> {
    option.as_str().or_else(|| option.get(b"selector")?.as_str())
}

impl Rule for NoRestrictedSyntax {
    const META: Meta = Meta::eslint("no-restricted-syntax", Kind::Suggestion);
    const ON: On = On::new().nodes(NodeTags::ALL).finish();
    /// The matching nodes, each with the index of its restriction.
    type State<'a> = Vec<(EsNode<'a>, usize)>;

    fn new(options: &Options) -> Self {
        let mut restrictions: Vec<Restriction> = Vec::new();
        for option in options.all() {
            let Some(source) = selector_of(option) else {
                continue;
            };
            let message: Box<[u8]> = match option.get(b"message").and_then(Json::as_str) {
                Some(message) if !message.is_empty() => message.into(),
                _ => [b"Using '", source, b"' is not allowed."].concat().into(),
            };
            // ESLint's listeners are properties of an object keyed by selector, so a repeated selector overwrites.
            if let Some(same) = restrictions.iter_mut().find(|it| it.selector.source() == source) {
                same.message = message;
            } else if let Ok(selector) = Selector::parse(source) {
                restrictions.push(Restriction { selector, message });
            }
        }
        utils::sort::sort_by(&mut restrictions, |a, b| a.selector.compare(&b.selector));
        NoRestrictedSyntax { restrictions }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        for source in options.all().iter().filter_map(selector_of) {
            Selector::parse(source).map_err(|error| error.message().to_vec())?;
        }
        Ok(())
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.svelte().is_some() {
            return On::new().finish();
        }
        let tags = self.restrictions.iter().fold(NodeTags::EMPTY, |tags, it| tags | it.selector.listens_to());
        On::new().nodes(tags).finish()
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(Vec::new())
    }

    fn node<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        if cx.has_thrown_for_selector() {
            return;
        }
        EsNode::for_each_at(node, |it| {
            for (i, restriction) in self.restrictions.iter().enumerate() {
                match restriction.selector.test(it) {
                    Ok(true) => cx.state.push((it, i)),
                    Ok(false) => {}
                    Err(error) => cx.throw_for_selector(&error),
                }
            }
        });
    }

    fn finish<'a>(&self, cx: &mut Cx<'a, Self>) {
        if cx.file().svelte().is_some() {
            return self.finish_component(cx);
        }
        let mut found = std::mem::take(&mut cx.state);
        if self.restrictions.len() > 1 {
            let phase = |i: usize| self.restrictions.get(i).map_or(Phase::Enter, |it| it.selector.phase());
            selector::sort_as_called(&mut found, phase);
        }
        for (node, i) in found {
            if let Some(restriction) = self.restrictions.get(i) {
                drop(restriction.report(node, cx));
            }
        }
    }
}

impl NoRestrictedSyntax {
    /// A component's tree is svelte-eslint-parser's, which isn't the one that the program's nodes make.
    fn finish_component<'a>(&self, cx: &Cx<'a, Self>) {
        EsNode::for_each_in_component(cx.file(), |it, phase| {
            if cx.has_thrown_for_selector() {
                return;
            }
            for restriction in self.restrictions.iter().filter(|it| it.selector.phase() == phase) {
                match restriction.selector.test(it) {
                    Ok(true) => drop(restriction.report(it, cx).when(match phase {
                        Phase::Enter => When::Entering,
                        Phase::Exit => When::Leaving,
                    })),
                    Ok(false) => {}
                    Err(error) => cx.throw_for_selector(&error),
                }
            }
        });
    }
}

impl Restriction {
    fn report<'a>(&self, node: EsNode<'a>, cx: &Cx<'a, NoRestrictedSyntax>) -> Report<'a> {
        cx.report(node, RESTRICTED_SYNTAX)
            .data("message", self.message.to_vec())
            .listened_as(node, self.selector.source())
    }
}
