//! Skips most of a loop over the properties or the index signatures of a type that has hundreds.
//!
//! Each function here returns the positions that the loop has to visit, ascending, or `None` for all of them. At every
//! other position the loop would find nothing and resolve nothing, so skipping it isn't observable.

use super::unions::PatternsByPrefix;
use super::*;
use bun_sort::SortByNumber;

/// With fewer properties in the target, looking up the inherited names in it costs as much as the loop.
const MIN_PROPERTIES: usize = 48;

/// Iterates over the `items` at `positions`, or over all of them for `None`.
#[inline]
pub(super) fn at_positions<'a, T>(
    items: &'a [T],
    positions: Option<&[u32]>,
) -> impl Iterator<Item = &'a T> {
    (0..positions.map_or(items.len(), <[u32]>::len))
        .map(move |nth| &items[positions.map_or(nth, |it| it[nth] as usize)])
}

impl<'p, 's> Checker<'p, 's> {
    /// The properties of `target` that `property_among` may find in `source`. An element has a few attributes, and its
    /// props type has all the attributes of HTML.
    #[inline]
    pub(super) fn properties_to_look_up(
        &self,
        source: &Members<'p>,
        target: &Members<'p>,
    ) -> Option<Vec<u32>> {
        let count = target.shape().props.len();
        if count < MIN_PROPERTIES || count < 3 * source.shape().props.len() {
            return None;
        }
        self.properties_with_names_of(source, target)
    }

    #[inline(never)]
    fn properties_with_names_of(
        &self,
        source: &Members<'p>,
        target: &Members<'p>,
    ) -> Option<Vec<u32>> {
        let inherited = self.inherited_name_set.as_ref()?;
        if !target.resolved.has_distinct_names() {
            return None;
        }
        let own = source.shape().props.iter().map(|prop| &prop.name);
        let mut positions = Vec::with_capacity(own.len());
        for &name in own.chain(inherited) {
            positions.extend(target.resolved.position(name).map(|at| at as u32));
        }
        positions.sort_numbers();
        positions.dedup();
        Some(positions)
    }

    /// The index signatures of `members` that may apply to `key_type`. A mapped type over
    /// `` `${"sum" | "avg"}(${Field},${string})` `` has one for every pattern, and mapping it again looks up each
    /// pattern among all of them.
    #[inline]
    pub(super) fn index_infos_to_search(
        &mut self,
        members: &Members<'p>,
        key_type: TypeId,
    ) -> Option<Vec<u32>> {
        if members.index_infos().len() < PatternsByPrefix::MIN_PATTERNS {
            return None;
        }
        self.index_infos_with_start_of(members, key_type)
    }

    /// Leaves out what `is_definitely_not_related_to_template_literal` rejects by the first text.
    #[inline(never)]
    fn index_infos_with_start_of(
        &mut self,
        members: &Members<'p>,
        key_type: TypeId,
    ) -> Option<Vec<u32>> {
        let start = match self.data(key_type) {
            TypeData::Template { texts, types } if self.are_plain_placeholders(types) => texts[0],
            _ => self.string_literal_value(key_type)?,
        };
        let address = std::ptr::from_ref(members.resolved).addr();
        if !self.index_keys_by_prefix.contains_key(&address) {
            // Only the address of a provisional shape is reused while the task runs.
            let provisional = &self.provisional_shapes;
            if (0..provisional.len())
                .any(|at| std::ptr::from_ref(provisional.get(at)).addr() == address)
            {
                return None;
            }
            let keys: Vec<TypeId> = members.index_infos().iter().map(|it| it.key).collect();
            let by_prefix = PatternsByPrefix::new(self, &keys);
            self.index_keys_by_prefix.insert(address, by_prefix);
        }
        let mut positions = Vec::new();
        self.index_keys_by_prefix[&address].candidates(self.atoms().bytes(start), &mut positions);
        Some(positions)
    }
}
