use bun_collections::array_hash_map::{self, ArrayHashContext, ArrayHashMap};

use crate::shell::EnvStr;

pub(crate) struct EnvMap<'a> {
    map: EnvMapInner<'a>,
}

// Named `EnvMapInner` to avoid rustc confusing it with the unrelated mmap
// `sys::c::MapType` / `sys::posix::MapType` in diagnostic suggestions.
type EnvMapInner<'a> = ArrayHashMap<EnvStr<'a>, EnvStr<'a>, EnvMapContext>;

#[derive(Default)]
struct EnvMapContext;

impl ArrayHashContext<EnvStr<'_>> for EnvMapContext {
    fn hash(&self, s: &EnvStr) -> u32 {
        #[cfg(windows)]
        {
            return <array_hash_map::CaseInsensitiveAsciiStringContext as ArrayHashContext<[u8]>>::hash(
                &array_hash_map::CaseInsensitiveAsciiStringContext::default(),
                s.slice(),
            );
        }
        #[cfg(not(windows))]
        {
            array_hash_map::hash_string(s.slice())
        }
    }

    fn eql(&self, a: &EnvStr, b: &EnvStr, _b_index: usize) -> bool {
        name_eql(a.slice(), b.slice())
    }
}

/// True if `a` and `b` name one variable: the case doesn't matter on Windows.
pub(crate) fn name_eql(a: &[u8], b: &[u8]) -> bool {
    #[cfg(windows)]
    {
        // Must be length-checked: "PATH" must NOT match "PATHEXT".
        return bun_core::strings::eql_case_insensitive_asciii_check_length(a, b);
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

impl<'a> EnvMap<'a> {
    pub(crate) fn init() -> Self {
        EnvMap {
            map: EnvMapInner::new(),
        }
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let mut size: usize = core::mem::size_of::<EnvMap>();
        size += core::mem::size_of_val(self.map.keys());
        size += core::mem::size_of_val(self.map.values());
        debug_assert_eq!(self.map.keys().len(), self.map.values().len());
        for (key, value) in self.map.keys().iter().zip(self.map.values()) {
            size += key.memory_cost();
            size += value.memory_cost();
        }
        size
    }

    pub(crate) fn init_with_capacity(cap: usize) -> Self {
        EnvMap {
            map: EnvMapInner::with_capacity(cap),
        }
    }

    pub(crate) fn insert(&mut self, key: EnvStr<'a>, val: EnvStr<'a>) {
        self.map.put(key, val);
    }

    pub(crate) fn contains(&self, key: &EnvStr<'a>) -> bool {
        self.map.contains(key)
    }

    pub(crate) fn clear(&mut self) {
        self.map.clear();
    }

    pub(crate) fn iter(&self) -> impl core::iter::Iterator<Item = (&EnvStr<'a>, &EnvStr<'a>)> {
        self.map.keys().iter().zip(self.map.values())
    }

    pub(crate) fn ensure_total_capacity(&mut self, new_capacity: usize) {
        self.map.ensure_total_capacity(new_capacity);
    }

    pub(crate) fn get<'s>(&'s self, key: &'s [u8]) -> Option<&'s [u8]> {
        self.map.get(&EnvStr::Slice(key)).map(EnvStr::slice)
    }

    /// True if `name=value` assigns to a variable of this map. On Windows `PATH=` does where it is spelled `Path`, but
    /// a script's own `path` or `temp` is not the `Path` or `TEMP` of the environment.
    pub(crate) fn is_assigned_by(&self, name: &EnvStr<'a>) -> bool {
        let Some(index) = self.map.get_index(name) else {
            return false;
        };
        let (name, key) = (name.slice(), self.map.keys()[index].slice());
        name == key || !name.iter().any(u8::is_ascii_lowercase)
    }

    pub(crate) fn remove(&mut self, key: &EnvStr<'a>) -> Option<EnvStr<'a>> {
        self.map.remove(key)
    }

    pub(crate) fn clone(&self) -> Self {
        EnvMap {
            map: self.map.clone().expect("OOM"),
        }
    }
}
