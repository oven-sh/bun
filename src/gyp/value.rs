//! Python's values. A clone of a list or a dictionary is the same object, which gyp relies on: a
//! variable sees what a condition adds to its list.

use core::cell::RefCell;
use core::fmt;
use std::rc::Rc;

use bstr::BStr;

use crate::error::{Result, check_limits, spend, unsupported};

#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) struct Text(Rc<[u8]>);

impl core::ops::Deref for Text {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        &self.0
    }
}

impl core::borrow::Borrow<[u8]> for Text {
    fn borrow(&self) -> &[u8] {
        &self.0
    }
}

impl fmt::Display for Text {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        BStr::new(&self.0).fmt(f)
    }
}

impl Text {
    #[inline(never)]
    fn new(bytes: &[u8]) -> Self {
        spend(bytes.len() + 2 * size_of::<usize>());
        Self(bytes.into())
    }
}

impl<T: AsRef<[u8]>> From<T> for Text {
    fn from(bytes: T) -> Self {
        Self::new(bytes.as_ref())
    }
}

#[derive(Clone)]
pub(crate) enum Value {
    Str(Text),
    Int(i64),
    Bool(bool),
    None,
    List(List),
    Dict(Dict),
    /// What `v("1.2")` returns.
    Version(Vec<u64>),
}

impl<T: AsRef<[u8]>> From<T> for Value {
    fn from(bytes: T) -> Self {
        Self::Str(bytes.into())
    }
}

impl From<Text> for Value {
    fn from(text: Text) -> Self {
        Self::Str(text)
    }
}

/// For messages.
impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Str(text) => write!(f, "\"{text}\""),
            Self::Int(int) => int.fmt(f),
            Self::Bool(true) => f.write_str("True"),
            Self::Bool(false) => f.write_str("False"),
            Self::None => f.write_str("None"),
            Self::List(_) => f.write_str("a list"),
            Self::Dict(_) => f.write_str("a dictionary"),
            Self::Version(_) => f.write_str("a version"),
        }
    }
}

impl Value {
    pub(crate) fn is_truthy(&self) -> bool {
        match self {
            Self::Str(text) => !text.is_empty(),
            Self::Int(int) => *int != 0,
            Self::Bool(bool) => *bool,
            Self::None => false,
            Self::List(list) => list.len() > 0,
            Self::Dict(dict) => !dict.0.borrow().is_empty(),
            Self::Version(_) => true,
        }
    }

    /// The text of a string or an integer.
    pub(crate) fn scalar(&self) -> Option<Text> {
        match self {
            Self::Str(text) => Some(text.clone()),
            Self::Int(int) => Some(int.to_string().into()),
            _ => None,
        }
    }

    pub(crate) fn expect_scalar(&self) -> Result<Text> {
        (self.scalar()).ok_or_else(|| unsupported!("{self} in place of a string"))
    }

    pub(crate) fn expect_list(&self) -> Result<List> {
        match self {
            Self::List(list) => Ok(list.clone()),
            _ => Err(unsupported!("{self} in place of a list")),
        }
    }

    pub(crate) fn expect_dict(&self) -> Result<Dict> {
        match self {
            Self::Dict(dict) => Ok(dict.clone()),
            _ => Err(unsupported!("{self} in place of a dictionary")),
        }
    }

    pub(crate) fn deep_copy(&self) -> Result<Value> {
        check_limits()?;
        Ok(match self {
            Self::List(list) => {
                let items = list.items();
                Self::List(items.iter().map(Self::deep_copy).collect::<Result<_>>()?)
            }
            Self::Dict(dict) => Self::Dict(dict.deep_copy()?),
            _ => self.clone(),
        })
    }

    /// `JSON.stringify(value, null, 2)`
    pub(crate) fn to_json(&self) -> Result<Vec<u8>> {
        let mut out = Vec::new();
        self.write_json(&mut out, 0)?;
        Ok(out)
    }

    fn write_json(&self, out: &mut Vec<u8>, depth: usize) -> Result<()> {
        match self {
            Self::Str(text) => bun_core::printer::json_stringify(text, out),
            Self::Int(int) => out.extend_from_slice(int.to_string().as_bytes()),
            Self::Bool(bool) => out.extend_from_slice(bool.to_string().as_bytes()),
            Self::None | Self::Version(_) => out.extend_from_slice(b"null"),
            Self::List(list) => {
                let items = list.items().into_iter().map(|item| (None, item));
                write_json_entries(*b"[]", &items.collect::<Vec<_>>(), out, depth)?;
            }
            Self::Dict(dict) => {
                let entries = (dict.entries().into_iter()).map(|(key, value)| (Some(key), value));
                write_json_entries(*b"{}", &entries.collect::<Vec<_>>(), out, depth)?;
            }
        }
        Ok(())
    }
}

fn write_json_entries(
    [open, close]: [u8; 2],
    entries: &[(Option<Text>, Value)],
    out: &mut Vec<u8>,
    depth: usize,
) -> Result<()> {
    let new_line = |out: &mut Vec<u8>, depth: usize| {
        out.push(b'\n');
        out.resize(out.len() + 2 * depth, b' ');
    };
    out.push(open);
    for (index, (key, value)) in entries.iter().enumerate() {
        check_limits()?;
        let start = out.len();
        out.extend((index > 0).then_some(b','));
        new_line(out, depth + 1);
        if let Some(key) = key {
            bun_core::printer::json_stringify(key, out);
            out.extend_from_slice(b": ");
        }
        if let Value::List(_) | Value::Dict(_) = value {
            spend(out.len() - start);
            value.write_json(out, depth + 1)?;
        } else {
            value.write_json(out, depth + 1)?;
            spend(out.len() - start);
        }
    }
    if !entries.is_empty() {
        new_line(out, depth);
    }
    out.push(close);
    Ok(())
}

/// No method calls out while it borrows the cell.
#[derive(Clone, Default)]
pub(crate) struct List(Rc<RefCell<Vec<Value>>>);

impl<T: Into<Value>> FromIterator<T> for List {
    fn from_iter<I: IntoIterator<Item = T>>(items: I) -> Self {
        let items: Vec<_> = items.into_iter().map(Into::into).collect();
        spend(size_of_val(&items[..]));
        Self(Rc::new(RefCell::new(items)))
    }
}

impl List {
    pub(crate) fn len(&self) -> usize {
        self.0.borrow().len()
    }

    pub(crate) fn get(&self, index: usize) -> Option<Value> {
        self.0.borrow().get(index).cloned()
    }

    pub(crate) fn items(&self) -> Vec<Value> {
        spend(size_of_val(&self.0.borrow()[..]));
        self.0.borrow().clone()
    }

    pub(crate) fn push(&self, item: Value) {
        spend(size_of_val(&item));
        self.0.borrow_mut().push(item);
    }

    /// `list[start:end] = items`
    pub(crate) fn splice(&self, start: usize, end: usize, items: Vec<Value>) {
        spend(size_of_val(&items[..]));
        let mut list = self.0.borrow_mut();
        let range = start.min(list.len())..end.min(list.len());
        list.splice(range, items);
    }

    pub(crate) fn retain(&self, keeps: fn(&Value, &Value) -> bool, other: &Value) {
        self.0.borrow_mut().retain(|item| keeps(item, other));
    }

    /// The items can all be the same object, but what is made of them has a copy of each.
    pub(crate) fn texts(&self) -> Result<Vec<Text>> {
        let texts: Vec<_> =
            (self.items().iter().map(Value::expect_scalar)).collect::<Result<_>>()?;
        spend(texts.iter().map(|text| text.len()).sum());
        check_limits()?;
        Ok(texts)
    }
}

/// In the order of insertion. No method calls out while it borrows the cell.
#[derive(Clone, Default)]
pub(crate) struct Dict(Rc<RefCell<Vec<(Text, Value)>>>);

impl Dict {
    #[inline(never)]
    pub(crate) fn get(&self, key: &[u8]) -> Option<Value> {
        let entries = self.0.borrow();
        let (_, value) = entries.iter().find(|(it, _)| **it == *key)?;
        Some(value.clone())
    }

    #[inline(never)]
    pub(crate) fn has(&self, key: &[u8]) -> bool {
        self.get(key).is_some()
    }

    pub(crate) fn set(&self, key: &[u8], value: impl Into<Value>) {
        self.set_value(key, value.into());
    }

    #[inline(never)]
    fn set_value(&self, key: &[u8], value: Value) {
        let mut entries = self.0.borrow_mut();
        match entries.iter_mut().find(|(it, _)| **it == *key) {
            Some(entry) => entry.1 = value,
            None => entries.push((key.into(), value)),
        }
    }

    pub(crate) fn remove(&self, key: &[u8]) -> Option<Value> {
        let mut entries = self.0.borrow_mut();
        let index = entries.iter().position(|(it, _)| **it == *key)?;
        Some(entries.remove(index).1)
    }

    #[inline(never)]
    pub(crate) fn entries(&self) -> Vec<(Text, Value)> {
        spend(size_of_val(&self.0.borrow()[..]));
        self.0.borrow().clone()
    }

    pub(crate) fn extend(&self, other: &Dict) {
        for (key, value) in other.entries() {
            self.set(&key, value);
        }
    }

    pub(crate) fn deep_copy(&self) -> Result<Dict> {
        let entries = (self.entries().into_iter())
            .map(|(key, value)| Ok((key, value.deep_copy()?)))
            .collect::<Result<_>>()?;
        Ok(Self(Rc::new(RefCell::new(entries))))
    }

    #[inline(never)]
    pub(crate) fn is_truthy(&self, key: &[u8]) -> bool {
        self.get(key).is_some_and(|value| value.is_truthy())
    }

    /// `int(dict.get(key, 0)) != 0`
    pub(crate) fn is_nonzero(&self, key: &[u8]) -> Result<bool> {
        let Some(text) = self.text(key)? else {
            return Ok(false);
        };
        match bun_core::fmt::parse_int::<i64>(text.trim_ascii(), 10) {
            Ok(int) => Ok(int != 0),
            Err(_) => Err(unsupported!("\"{text}\" in place of an integer")),
        }
    }

    #[inline(never)]
    pub(crate) fn text(&self, key: &[u8]) -> Result<Option<Text>> {
        self.get(key).map(|it| it.expect_scalar()).transpose()
    }

    #[inline(never)]
    pub(crate) fn required_text(&self, key: &str) -> Result<Text> {
        (self.text(key.as_bytes())?).ok_or_else(|| unsupported!("leaving out '{key}'"))
    }

    #[inline(never)]
    pub(crate) fn items(&self, key: &[u8]) -> Result<Vec<Value>> {
        match self.get(key) {
            Some(value) => Ok(value.expect_list()?.items()),
            None => Ok(Vec::new()),
        }
    }

    #[inline(never)]
    pub(crate) fn texts(&self, key: &[u8]) -> Result<Vec<Text>> {
        match self.get(key) {
            Some(value) => value.expect_list()?.texts(),
            None => Ok(Vec::new()),
        }
    }

    #[inline(never)]
    pub(crate) fn dicts(&self, key: &[u8]) -> Result<Vec<Dict>> {
        self.items(key)?.iter().map(Value::expect_dict).collect()
    }

    /// Empty, and not a part of `self`, if there is none.
    #[inline(never)]
    pub(crate) fn dict(&self, key: &[u8]) -> Result<Dict> {
        match self.get(key) {
            Some(value) => value.expect_dict(),
            None => Ok(Dict::default()),
        }
    }
}

pub(crate) type Set<T> = bun_collections::hashbrown::HashSet<T, bun_wyhash::BuildHasher>;
pub(crate) type Map<K, V> = bun_collections::hashbrown::HashMap<K, V, bun_wyhash::BuildHasher>;

pub(crate) fn unique<T: Clone + Eq + core::hash::Hash>(
    items: impl IntoIterator<Item = T>,
) -> Vec<T> {
    fn without_repetitions<T: Clone + Eq + core::hash::Hash>(mut items: Vec<T>) -> Vec<T> {
        let mut seen = Set::default();
        items.retain(|item| seen.insert(item.clone()));
        items
    }
    without_repetitions(items.into_iter().collect())
}
