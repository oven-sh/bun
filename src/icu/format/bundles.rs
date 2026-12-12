//! Reads the bundles of locales from a package.

use crate::locales::{Locale, Locales};
use crate::model::Model;
use crate::package::{
    FIRST_SCHEMA, FIRST_TREE_COLUMN, KEYS, LOCALES, MODEL_COLUMN, NUMBER_CODES, Package, keys_of,
};
use crate::record::{Record, record_in};
use crate::schema::Schema;
use crate::squeezed::Squeezed;
use crate::text::Strings;

#[derive(Clone, Copy)]
pub struct Bundles<'a>(pub Package<'a>);

impl<'a> Bundles<'a> {
    /// The pool of keys and what follows it.
    #[inline]
    pub fn keys(self, tree: usize) -> &'a [u8] {
        self.0.from_item(keys_of(tree))
    }

    /// Returns the index of a locale.
    #[inline]
    pub fn find(self, name: &[u8]) -> Option<usize> {
        self.locales().find(self.0.from_item(KEYS), name)
    }

    #[inline]
    pub fn locales(self) -> Locales<'a> {
        Locales::new(self.0.item(LOCALES))
    }

    #[inline]
    pub fn schema(self, tree: usize) -> Schema<'a> {
        Schema::new(self.0.item(FIRST_SCHEMA + tree))
    }

    /// The item that has the bundle.
    #[inline]
    pub fn cell(self, locale: Locale, tree: usize) -> usize {
        self.0.cell(locale.unit, FIRST_TREE_COLUMN + tree)
    }

    pub fn record(self, locale: Locale, tree: usize) -> Record<'a> {
        let cell = self.cell(locale, tree);
        let start = record_in(self.0.item(cell), locale.record);
        let record = start.and_then(|start| self.0.from_item(cell).get(start..));
        Record::new(record.unwrap_or_default(), self.schema(tree).hosts())
    }

    pub fn model(self, unit: usize) -> Model<'a> {
        Model::new(self.0.from_item(self.0.cell(unit, MODEL_COLUMN)))
    }

    /// Returns the image of the chunk `part`, which `record` has, unless it takes `read_chunk`.
    pub fn squeezed(self, record: &Record<'a>, tree: usize, part: usize) -> Option<Squeezed<'a>> {
        self.schema(tree).chunk(part).is_squeezed().then_some(())?;
        Some(Squeezed::new(record.coded(part).unwrap_or_default()))
    }

    /// Passes the image of the chunk `part`, which `record` has, to `take`.
    pub fn read_chunk(
        self,
        model: &Model,
        record: &Record,
        tree: usize,
        part: usize,
        take: &mut dyn FnMut(&[u16]),
    ) -> Option<()> {
        let numbers = self.0.item(NUMBER_CODES).as_chunks().0.as_chunks().0;
        let numbers = numbers.as_chunks().0.first_chunk()?;
        let mut strings = <Strings>::new(self.schema(tree).chunk(part));
        strings.read_keys(self.keys(tree));
        strings.read(model, numbers, record.coded(part)?)?;
        take(strings.image(model));
        Some(())
    }
}
