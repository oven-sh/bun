//! Turns schema errors for rule options into one readable message with a location. Used for bunfig.toml's `[lint.rules]`
//! and `--rule`, where the output doesn't have to match ESLint's.

use super::validate::{Of, SchemaError, Step, Why};
use crate::linter::message::write_json;
use crate::options::Json;
use bun_core::strings;
use std::cmp::Ordering;

/// One half of the entry that a path ends at.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum EntryPart {
    Value,
    Key,
}

/// Returned by [`mistake_in_options`](super::mistake_in_options).
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct OptionMistake {
    /// Path from the options array (without the severity) to the invalid value. The value may not exist.
    pub path: Vec<Step>,
    /// Whether the last key in `path` or its value is the problem.
    pub part: EntryPart,
    /// The error, plus indented lines with a hint or the expected values if they're known.
    pub message: Vec<u8>,
}

fn printed(value: &Json) -> Vec<u8> {
    let mut out = Vec::new();
    write_json(&mut out, value);
    out
}

fn string(text: &[u8]) -> Vec<u8> {
    printed(&Json::String(text.to_vec()))
}

/// `a`, `a or b`, `a, b, or c`
fn one_of(items: &[Vec<u8>]) -> Vec<u8> {
    match items {
        [] => Vec::new(),
        [one] => one.clone(),
        [one, other] => [&one[..], b" or ", other].concat(),
        [first @ .., last] => [&first.join(&b", "[..])[..], b", or ", last].concat(),
    }
}

fn counted(count: f64, noun: &str) -> Vec<u8> {
    let plural = if count == 1.0 { "" } else { "s" };
    [
        &printed(&Json::Number(count))[..],
        b" ",
        noun.as_bytes(),
        plural.as_bytes(),
    ]
    .concat()
}

/// Path to the value that caused `error`, and whether the problem is the key itself.
fn error_location(error: &SchemaError) -> (Vec<Step>, EntryPart) {
    let mut path = error.path.clone();
    match &error.why {
        // Point at the first extra item.
        Why::Most(limit, Of::Items) => path.push(Step::Index(*limit as usize)),
        Why::Unknown(key, _) => {
            path.push(Step::Key(key.clone()));
            return (path, EntryPart::Key);
        }
        _ => {}
    }
    (path, EntryPart::Value)
}

/// Orders error paths. A schema alternative that fails later or deeper matched more of the input, so its error is more useful.
fn compare(a: &[Step], b: &[Step]) -> Ordering {
    let differing = a.iter().zip(b).find_map(|steps| match steps {
        (Step::Index(a), Step::Index(b)) if a != b => Some(a.cmp(b)),
        _ => None,
    });
    differing.unwrap_or_else(|| a.len().cmp(&b.len()))
}

/// Adds what `why` expects to `into`. The items are printed after "Expected ".
fn expected_by(why: &Why, into: &mut Vec<Vec<u8>>) {
    let limit = |bound: &str, limit: f64, of: Of| match of {
        Of::Value => [
            b"a number that is ",
            bound.as_bytes(),
            b" ",
            &printed(&Json::Number(limit)),
        ]
        .concat(),
        Of::Characters => [bound.as_bytes(), b" ", &counted(limit, "character")].concat(),
        Of::Items => [bound.as_bytes(), b" ", &counted(limit, "item")].concat(),
        Of::Properties => [bound.as_bytes(), b" ", &counted(limit, "key")].concat(),
    };
    let all: Vec<Vec<u8>> = match why {
        Why::Allowed(values) => values.iter().map(printed).collect(),
        Why::Type(names) => (names.iter())
            .map(|name| match &name[..] {
                b"string" => b"a string".to_vec(),
                b"number" => b"a number".to_vec(),
                b"integer" => b"a whole number".to_vec(),
                b"boolean" => b"true or false".to_vec(),
                b"array" => b"an array".to_vec(),
                b"object" => b"an object".to_vec(),
                name => name.to_vec(),
            })
            .collect(),
        Why::Most(most, of) => vec![limit("at most", *most, *of)],
        Why::Least(least, of) => vec![limit("at least", *least, *of)],
        Why::Pattern(pattern) => vec![[b"a string that matches /", &pattern[..], b"/"].concat()],
        Why::Duplicates => vec![b"no item twice".to_vec()],
        Why::Missing(_) | Why::Unknown(..) | Why::Composite => Vec::new(),
    };
    for it in all {
        if !into.contains(&it) {
            into.push(it);
        }
    }
}

/// Picks the most useful of `errors` and describes it. `rule` is the rule name as the user wrote it, and `id` is the
/// rule's own name.
pub(super) fn explain(rule: &[u8], id: &[u8], errors: &[SchemaError]) -> OptionMistake {
    let mut specific = errors.iter().filter(|it| !matches!(it.why, Why::Composite));
    let Some(first) = specific.next() else {
        return OptionMistake {
            path: Vec::new(),
            part: EntryPart::Value,
            message: [b"Invalid options for ", rule].concat(),
        };
    };
    let best = specific.fold(first, |best, it| {
        match compare(&error_location(it).0, &error_location(best).0) {
            Ordering::Greater => it,
            Ordering::Less | Ordering::Equal => best,
        }
    });
    let (path, part) = error_location(best);
    let key = path.iter().rev().find_map(|it| match it {
        Step::Key(key) => Some(string(key)),
        Step::Index(_) => None,
    });
    let mut expected = Vec::new();
    for error in errors.iter().filter(|it| error_location(it).0 == path) {
        expected_by(&error.why, &mut expected);
    }
    let expected = match expected.is_empty() {
        true => Vec::new(),
        false => [b"\n  Expected ", &one_of(&expected)[..]].concat(),
    };
    let message = match (&best.why, &key) {
        (Why::Unknown(name, known), _) => {
            let most = name.len().max(3) / 3;
            let distance = |it: &&Vec<u8>| strings::edit_distance(name.iter().copied(), &it[..]);
            let close = known.iter().min_by_key(distance);
            let names: Vec<Vec<u8>> = known.iter().map(|it| string(it)).collect();
            let keys = match names.is_empty() {
                true => Vec::new(),
                false => [b"\n  Expected ", &one_of(&names)[..]].concat(),
            };
            let is_oxlint_only = matches!(&path[..], [Step::Index(_), Step::Key(_)])
                && super::OXLINT_ONLY_OPTIONS.contains(&(id, &name[..]));
            let hint = match close.filter(|it| distance(it) <= most) {
                Some(close) => [b"\n  Did you mean ", &string(close)[..], b"?"].concat(),
                // The rule accepts the option with an oxlint config. Options are only checked here without a config file.
                None if is_oxlint_only => [
                    b"\n  ",
                    &string(name)[..],
                    b" is an oxlint option\n  This run uses Bun's defaults.",
                    &keys,
                ]
                .concat(),
                None => keys,
            };
            [b"Unknown option ", &string(name)[..], b" for ", rule, &hint].concat()
        }
        (Why::Missing(name), _) => [rule, b" needs the option ", &string(name)].concat(),
        (Why::Most(most, Of::Items), None) if *most == 0.0 => [rule, b" takes no options"].concat(),
        (Why::Most(most, Of::Items), None) => {
            [rule, b" takes at most ", &counted(*most, "option")].concat()
        }
        (Why::Least(least, Of::Items), None) if path.is_empty() => {
            [rule, b" needs at least ", &counted(*least, "option")].concat()
        }
        (Why::Most(_, Of::Items), Some(key)) => {
            [b"Too many items in ", &key[..], b" for ", rule, &expected].concat()
        }
        (_, None) => {
            let value = printed(&best.data);
            [&value[..], b" is not a valid option for ", rule, &expected].concat()
        }
        (_, Some(key)) => {
            let value = printed(&best.data);
            let parts: [&[u8]; 6] = [&value, b" is not valid for ", key, b" of ", rule, &expected];
            parts.concat()
        }
    };
    OptionMistake {
        path,
        part,
        message,
    }
}
