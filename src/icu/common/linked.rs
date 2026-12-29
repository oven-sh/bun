//! Finds items in the linked package, and expands the text of locales when it is first read.

use crate::common::bytes::U16s;
use crate::common::charstr::SmallChars;
use crate::common::cstring::find_byte;
use crate::common::memory::{
    Appendable, best_effort, check_oom, defer_oom, try_box, try_with_capacity, try_zeroed,
};
use crate::common::slice_ext::SliceExt;
use crate::common::udata::Data;
use crate::common::umutex::{Mutex, OnceBox, OnceUnits};
use crate::common::uresdata::Form;
use crate::common::utypes::{U_INVALID_FORMAT_ERROR, UErrorCode};
use crate::sys::package::{abort_for_removed_item, linked};
use bun_core::{MutexGuard, cast_slice_mut, slice_as_bytes, slice_as_bytes_mut};
use bun_icu_format::bundles::Bundles;
use bun_icu_format::locales::{File, FileKind, Files, Link};
use bun_icu_format::model::Model;
use bun_icu_format::package::{FILES, FIRST_SCHEMA, MODEL_COLUMN, Package, TREES};
use bun_icu_format::record::Record;
use bun_icu_format::schema::{Host, MAX_PARTS, Schema, Target};
use bun_icu_format::squeezed::{MAX_ITEMS, Squeezed};
use bun_icu_format::text::item;
use std::hint::black_box;

fn abort_if_removed(package: Package, item: usize, path: &[u8]) {
    if let Some(removal) = package.removal(item) {
        abort_for_removed_item(removal, path);
    }
}

/// Splits a name of the main tree. `%%ALIAS` and `%%Parent` in a file, and the host's locale, can be "coll/de".
/// Perf: a search in 16 bytes can use AVX-512, after which some CPUs run slower for a while.
pub(crate) fn tree_and_name(name: &[u8]) -> (&[u8], &[u8]) {
    const LONGEST: usize = "region/".len();
    match find_byte(name.get(..LONGEST).unwrap_or(name), b'/') {
        Some(at @ 1..) => (name.slice(..at), name.slice(at + 1..)),
        _ => (&[], name),
    }
}

fn index_of_tree(tree: &[u8]) -> Option<usize> {
    TREES.iter().position(|&it| it == tree)
}

enum Found {
    Text { locale: usize, tree: usize },
    File(File),
}

/// Returns the index of the item, and how to read it.
fn locate(path: &[u8], bundle: Option<(&[u8], &[u8])>) -> Option<(usize, Found)> {
    let bundles = Bundles(linked());
    if let Some((tree, name)) = bundle
        && let Some(tree) = index_of_tree(tree)
        && let Some(locale) = bundles.find(name)
    {
        let found = bundles.locales().get(locale);
        let text = (bundles.cell(found, tree), Found::Text { locale, tree });
        return (found.trees >> tree & 1 != 0).then_some(text);
    }
    let file = Files::new(bundles.0.from_item(FILES)).find(path)?;
    Some((file.item, Found::File(file)))
}

/// `path` is like "coll/de.res", and `bundle` is the tree and the name if it is a bundle. `accept` gets a file with its header.
pub(crate) fn find(
    path: &[u8],
    bundle: Option<(&[u8], &[u8])>,
    accept: &mut dyn FnMut(&'static [u8]) -> Option<Data>,
) -> Result<Option<Data>, UErrorCode> {
    let Some((item, found)) = locate(path, bundle) else {
        return Ok(None);
    };
    let (package, bundles) = (linked(), Bundles(linked()));
    abort_if_removed(package, item, path);
    let file = match found {
        Found::Text { locale, tree } => {
            return Ok(Some(Data::Text(Text::new(bundles, locale, tree)?)));
        }
        Found::File(file) => file,
    };
    let bytes = match file.is_squeezed {
        true => expand(package, item)?,
        false => package.item(item),
    };
    Ok(match file.kind {
        FileKind::Plain => accept(bytes),
        FileKind::Bundle { root, no_fallback } => Some(Data::Image {
            bytes,
            keys: bundles.keys(bundle.and_then(|it| index_of_tree(it.0)).unwrap_or(0)),
            root,
            no_fallback,
            form: match bundle {
                Some((b"coll", _)) => Form::Tailorings,
                _ => Form::Image,
            },
        }),
    })
}

fn units_of(squeezed: Squeezed) -> Result<Vec<u16>, UErrorCode> {
    let mut units = try_zeroed((squeezed.length + Squeezed::SLACK) / 2)?;
    squeezed.expand(slice_as_bytes_mut(&mut units));
    units.truncate(squeezed.length / 2);
    Ok(units)
}

fn expand(package: Package<'static>, item: usize) -> Result<&'static [u8], UErrorCode> {
    static EXPANDED: [OnceBox<Vec<u16>>; MAX_ITEMS] = [const { OnceBox::new() }; _];
    let (number, squeezed) = Squeezed::numbered(package.from_item(item));
    let cell = EXPANDED.get(number).ok_or(U_INVALID_FORMAT_ERROR)?;
    let units = cell.get_or_try_init(|| units_of(squeezed))?;
    Ok(slice_as_bytes(units))
}

/// Perf: the allocator has other pages for each size, and the first write to a page is slow.
static SPARE: Mutex<&'static mut [u16]> = Mutex::new(&mut []);

fn lock_spare(count: usize) -> Result<MutexGuard<'static, &'static mut [u16]>, UErrorCode> {
    /// Tests can refuse each allocation, and ASAN knows where it ends.
    const BLOCK: usize = if cfg!(debug_assertions) { 1 } else { 1 << 15 };
    check_oom()?;
    let mut spare = SPARE.lock();
    if spare.len() < count {
        // `OnceUnits` asks for this alignment.
        let count = count.max(BLOCK);
        let block = try_zeroed::<u32>(count.div_ceil(2))?;
        *spare = cast_slice_mut(block.leak()).slice_mut(count % 2..);
    }
    Ok(spare)
}

/// Returns zeros that are never freed.
fn reserve(count: usize) -> Result<&'static mut [u16], UErrorCode> {
    Ok(lock_spare(count)?
        .split_off_mut(..count)
        .unwrap_or_default())
}

/// Returns an item that `ICU_DATA` does not replace.
pub(crate) fn file(path: &[u8]) -> Option<&'static [u8]> {
    let (package, (item, _)) = (linked(), locate(path, None)?);
    abort_if_removed(package, item, path);
    Some(package.item(item))
}

/// Only the linked package is trusted to have sound data in the formats of `bun_icu_format`.
pub(crate) fn contains(bytes: &[u8]) -> bool {
    linked().contains(bytes)
}

/// Returns whether `--trim` removed the bundle `name` of the main tree. Returns `None` if it is missing.
pub(crate) fn is_removed(name: &[u8]) -> Option<bool> {
    let mut path = SmallChars::of(name);
    path.add_all(b".res");
    let (item, _) = locate(&path, Some(tree_and_name(name)))?;
    Some(linked().removal(item).is_some())
}

/// The bundle of a locale.
pub(crate) struct Text {
    schema: Schema<'static>,
    record: Record<'static>,
    /// By the rank of the chunk.
    images: Vec<OnceUnits>,
    /// So that no image takes room twice.
    filling: Mutex<()>,
    model: OnceBox<Model<'static>>,
    unit: u16,
    tree: u8,
    hosts: u16,
    pub(crate) link: Link,
    names_of_locales: U16s<'static>,
}

/// What a host has at a key.
#[derive(Clone, Copy)]
pub(crate) enum Child {
    Host(usize),
    /// An item of the image at `rank`.
    Item {
        rank: usize,
        item: u16,
    },
    /// The offset of a string among the names of locales.
    Link(u16),
}

impl Text {
    fn new(bundles: Bundles<'static>, index: usize, tree: usize) -> Result<Box<Self>, UErrorCode> {
        let locale = bundles.locales().get(index);
        let record = bundles.record(locale, tree);
        let mut images = try_with_capacity(record.chunks())?;
        images.resize_with(record.chunks(), OnceUnits::default);
        let schema = bundles.schema(tree);
        let text = try_box(Self {
            schema,
            record,
            images,
            filling: Mutex::new(()),
            model: OnceBox::new(),
            unit: locale.unit as u16,
            tree: tree as u8,
            hosts: schema.hosts() as u16,
            link: locale.link,
            names_of_locales: U16s::of(bundles.locales().words().as_bytes()),
        })?;
        // Perf: ICU4C's package is slow to open such a bundle and quick to read from it, so this is the time to wait for memory.
        if tree > 0 && record.chunks() > 4 {
            const PAGE: usize = 2048;
            if !cfg!(debug_assertions)
                && let Some(mut spare) = best_effort(|| lock_spare(PAGE))
            {
                (spare.iter_mut().step_by(PAGE).take(3)).for_each(|unit| *unit = 0);
            }
            // Squeezed chunks come first. The image would leak if another thread is first to open the bundle.
            if let Some(last) = record.last()
                && !schema.chunk(last).is_squeezed()
                && let Some(model) = best_effort(|| text.model())
            {
                text.decode(model, last, None);
                let (package, cell) = (bundles.0, bundles.cell(locale, tree));
                let model = package.cell(locale.unit, MODEL_COLUMN);
                for item in [model, cell, FIRST_SCHEMA + tree] {
                    black_box(package.item(item).iter().step_by(64).fold(0, |a, b| a ^ b));
                }
            }
        }
        Ok(text)
    }

    fn model(&self) -> Result<&Model<'static>, UErrorCode> {
        (self.model).get_or_try_init(|| Ok(Bundles(linked()).model(self.unit.into())))
    }

    pub(crate) fn keys(&self) -> &'static [u8] {
        Bundles(linked()).keys(self.tree.into())
    }

    #[inline]
    pub(crate) fn host(&self, part: usize) -> Host<'static> {
        self.schema.host(part)
    }

    #[inline(always)]
    pub(crate) fn may_have(&self, target: Target) -> bool {
        self.record.has(target.part()) || target.part() >= MAX_PARTS
    }

    /// Returns `None` if the bundle lacks it, or if allocation fails.
    #[inline(always)]
    pub(crate) fn child(&self, target: Target) -> Option<Child> {
        let part = target.part();
        if !self.record.has(part) {
            return self.link.offset_for(target).map(Child::Link);
        } else if part < self.hosts.into() {
            return Some(Child::Host(part));
        }
        let rank = self.record.rank(part);
        let cached = self.images.get(rank)?;
        let image = cached.get().or_else(|| self.expand(part, cached))?;
        let item = U16s::from_chunks(image).at(item::index_of(target.slot(), image.len()));
        (item != 0).then_some(Child::Item { rank, item })
    }

    #[cold]
    #[inline(never)]
    fn expand(&self, chunk: usize, cached: &OnceUnits) -> Option<&'static [[u8; 2]]> {
        let (bundles, tree) = (Bundles(linked()), self.tree.into());
        if let Some(squeezed) = bundles.squeezed(&self.record, tree, chunk) {
            let fill = |out: &mut _| squeezed.expand(slice_as_bytes_mut(out));
            return self.keep(cached, squeezed.length / 2, Squeezed::SLACK / 2, fill);
        }
        self.decode(defer_oom(self.model())?, chunk, Some(cached));
        cached.get()
    }

    /// Perf: `new` passes `None` to drop the image, so that this code has run before the first name is read.
    #[inline(never)]
    fn decode(&self, model: &Model, chunk: usize, cached: Option<&OnceUnits>) {
        let copy = &mut |image: &[_]| {
            if let Some(cached) = cached {
                self.keep(cached, image.len(), 0, |out| out.copy_at(0, image));
            }
        };
        Bundles(linked()).read_chunk(model, &self.record, self.tree.into(), chunk, copy);
    }

    /// `fill` writes `count` units, and can overwrite `slack` more.
    fn keep(
        &self,
        cached: &OnceUnits,
        count: usize,
        slack: usize,
        fill: impl FnOnce(&mut [u16]),
    ) -> Option<&'static [[u8; 2]]> {
        let _filling = self.filling.lock();
        if cached.get().is_none() {
            let units = defer_oom(reserve(count + slack))?;
            fill(units);
            cached.set(units.slice_mut(..count));
        }
        cached.get()
    }

    /// Returns an image that `child` has led to, or else the units that links lead to.
    #[inline]
    pub(crate) fn units(&self, rank: usize) -> U16s<'static> {
        match self.images.get(rank).and_then(OnceUnits::get) {
            Some(image) => U16s::from_chunks(image),
            None => self.names_of_locales,
        }
    }
}
