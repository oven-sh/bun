use bun_collections::smallvec::SmallVec;

/// Values in the order of their ids, each greater than those before. To remove one takes logarithmic time on average.
pub(super) struct Ordered<T, const INLINE: usize> {
    /// `None` where one has been removed. Never the last.
    entries: SmallVec<[(u64, Option<T>); INLINE]>,
    len: usize,
}

impl<T, const INLINE: usize> Default for Ordered<T, INLINE> {
    fn default() -> Self {
        Self {
            entries: SmallVec::new(),
            len: 0,
        }
    }
}

/// Where a walk is that can add and remove as it goes.
pub(super) struct Cursor {
    ids: core::ops::Range<u64>,
    /// Where the entry for `ids.start` is, unless the entries have moved.
    index: usize,
}

impl Cursor {
    /// It does not get to what has this id or a greater one.
    pub(super) fn up_to(end: u64) -> Self {
        Self {
            ids: 0..end,
            index: 0,
        }
    }

    pub(super) fn over(ids: core::ops::Range<u64>) -> Self {
        // No entry is there, so the first one is searched for.
        let index = usize::MAX;
        Self { ids, index }
    }
}

impl<T, const INLINE: usize> Ordered<T, INLINE> {
    const FEW: usize = 16;

    pub(super) fn len(&self) -> usize {
        self.len
    }

    pub(super) fn is_empty(&self) -> bool {
        self.len == 0
    }

    pub(super) fn bytes_on_heap(&self) -> usize {
        if self.entries.spilled() {
            self.entries.capacity() * size_of::<(u64, Option<T>)>()
        } else {
            0
        }
    }

    pub(super) fn push(&mut self, id: u64, value: T) {
        debug_assert!(self.entries.last().is_none_or(|it| it.0 < id));
        self.entries.push((id, Some(value)));
        self.len += 1;
    }

    pub(super) fn last(&self) -> Option<&T> {
        self.entries.last()?.1.as_ref()
    }

    pub(super) fn iter(&self) -> impl Iterator<Item = (u64, &T)> {
        (self.entries.iter()).filter_map(|(id, value)| Some((*id, value.as_ref()?)))
    }

    pub(super) fn into_entries(self) -> impl Iterator<Item = (u64, T)> {
        (self.entries.into_iter()).filter_map(|(id, value)| Some((id, value?)))
    }

    pub(super) fn into_values(self) -> impl Iterator<Item = T> {
        self.into_entries().map(|it| it.1)
    }

    fn position(&self, id: u64) -> Option<usize> {
        let (first, last) = (self.entries.first()?.0, self.entries.last()?.0);
        // No more entries than ids are between it and either end.
        let start = (self.entries.len() - 1).saturating_sub(last.checked_sub(id)? as usize);
        let end = (self.entries.len()).min(id.checked_sub(first)? as usize + 1);
        let found = self.entries[start..end].binary_search_by_key(&id, |it| it.0);
        Some(start + found.ok()?)
    }

    pub(super) fn get_mut(&mut self, id: u64) -> Option<&mut T> {
        let index = self.position(id)?;
        self.entries[index].1.as_mut()
    }

    pub(super) fn remove(&mut self, id: u64) -> Option<T> {
        let removed = self.position(id)?;
        let value = self.entries[removed].1.take()?;
        self.len -= 1;
        while self.entries.last().is_some_and(|it| it.1.is_none()) {
            self.entries.pop();
        }
        if self.entries.len() > 2 * self.len {
            self.entries.retain(|it| it.1.is_some());
        }
        let used = self.entries.len().max(Self::FEW);
        if self.entries.capacity() > 8 * used {
            self.entries.grow(2 * used);
        }
        Some(value)
    }

    pub(super) fn next(&self, cursor: &mut Cursor) -> Option<(u64, &T)> {
        if let Some(before) = cursor.index.checked_sub(1)
            && (self.entries.get(before)).is_none_or(|it| it.0 + 1 != cursor.ids.start)
        {
            cursor.index = self.entries.partition_point(|it| it.0 < cursor.ids.start);
        }
        loop {
            let (id, value) = self.entries.get(cursor.index)?;
            if *id >= cursor.ids.end {
                return None;
            }
            cursor.index += 1;
            cursor.ids.start = id + 1;
            if let Some(value) = value {
                return Some((*id, value));
            }
        }
    }
}
