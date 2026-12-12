use bun_lint::prelude::*;
use bun_lint::utils::ast_utils::get_static_key_name;
use bun_lint::utils::is_assignment_target;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;
use std::borrow::Cow;

/// Disallow duplicate keys in object literals.
pub struct NoDupeKeys;

const UNEXPECTED: &Message = &Message::new("unexpected", "Duplicate key '{{name}}'.");

const GET: u8 = 1 << 0;
const SET: u8 = 1 << 1;

/// True if two of `props` may have the same name. Static names are compared by their atom numbers.
fn may_have_same_name<'a>(props: List<'a, Prop<'a>>) -> bool {
    // One bit per name seen so far, picked by its atom number. Names with different bits differ.
    let mut names = 0u128;
    for prop in props {
        match prop.key().map(Key::kind) {
            Some(KeyKind::Computed(_)) => return true,
            Some(KeyKind::Private(_)) | None => {}
            Some(
                KeyKind::Ident(name)
                | KeyKind::String(name)
                | KeyKind::Number(name)
                | KeyKind::ComputedString(name)
                | KeyKind::ComputedNumber(name),
            ) => {
                let bit = 1 << (name.atom().0 % u128::BITS);
                if names & bit != 0 {
                    return may_have_same_name_among_few(props);
                }
                names |= bit;
            }
        }
    }
    false
}

fn may_have_same_name_among_few<'a>(props: List<'a, Prop<'a>>) -> bool {
    let mut names: SmallVec<[u32; 16]> = SmallVec::new();
    for prop in props {
        match prop.key().map(Key::kind) {
            Some(KeyKind::Computed(_)) => return true,
            Some(KeyKind::Private(_)) | None => {}
            Some(_) if names.len() == names.inline_size() => return true,
            Some(
                KeyKind::Ident(name)
                | KeyKind::String(name)
                | KeyKind::Number(name)
                | KeyKind::ComputedString(name)
                | KeyKind::ComputedNumber(name),
            ) => {
                let name = name.atom().0;
                if names.contains(&name) {
                    return true;
                }
                names.push(name);
            }
        }
    }
    false
}

impl NoDupeKeys {
    fn check<'a>(&self, object: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(props) = object.as_object() else {
            return;
        };
        if props.len() < 2 || !may_have_same_name(props) {
            return;
        }
        cx.state.clear();
        let mut is_pattern = None;
        for prop in props {
            let defines = match prop.kind() {
                PropKind::Spread => continue,
                PropKind::Getter => GET,
                PropKind::Setter => SET,
                PropKind::Init | PropKind::Shorthand | PropKind::Method => GET | SET,
            };
            let Some(key) = prop.key() else {
                continue;
            };
            let Some(name) = get_static_key_name(key) else {
                continue;
            };
            // `__proto__: value` sets the prototype and doesn't define a property.
            if prop.kind() == PropKind::Init && !key.is_computed() && &*name == b"__proto__" {
                continue;
            }
            let (here, is_oxlint) = (key.inner_span(cx.file()), cx.language().is_oxlint());
            let (defined, previous) = cx.state.entry(name).or_insert((0, here));
            let is_duplicate = *defined & defines != 0;
            // oxlint only compares with the previous key.
            *defined = if is_oxlint { defines } else { *defined | defines };
            // oxlint reports at the previous key with that name.
            let first = *previous;
            let report_span = if is_oxlint { std::mem::replace(previous, here) } else { here };
            if !is_duplicate {
                continue;
            }
            if *is_pattern.get_or_insert_with(|| is_assignment_target(object)) {
                return;
            }
            // oxlint prints a key that isn't a name or a string as it's written.
            let name = match cx.slice(here) {
                text @ [b'0'..=b'9' | b'.' | b'`', ..] if is_oxlint => Cow::Borrowed(text),
                _ => get_static_key_name(key).unwrap_or_default(),
            };
            cx.report(report_span, UNEXPECTED)
                .data("name", name)
                .hint_with(|| Some(format!("The last one wins. The first is on line {}.", cx.line_of(first.start))))
                .labels_with(|labels| labels.push(here, "and duplicated here"));
        }
    }
}

impl Rule for NoDupeKeys {
    const META: Meta = Meta::eslint("no-dupe-keys", Kind::Problem).recommended().hints();
    const ON: On = On::new().exprs(&[ExprTag::Object]);
    /// For each name: the kinds of property defined so far in the object being checked, and the last key with that
    /// name.
    type State<'a> = FxHashMap<Cow<'a, [u8]>, (u8, Span)>;

    fn new(_: &Options) -> Self {
        NoDupeKeys
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(FxHashMap::default())
    }

    fn expr<'a>(&self, object: Expr<'a>, cx: &mut Cx<'a, Self>) {
        self.check(object, cx);
    }
}
