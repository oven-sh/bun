use bun_sort::SortByNumber;
use core::cmp::Reverse;
use core::num::NonZeroU32;

use crate::keep_names::{KeptNames, NameHelper};
use bun_alloc::Arena as Bump;

use bun_ast as js_ast;
use bun_ast::lexer_tables::{
    self as js_lexer, KEYWORDS as Keywords, STRICT_MODE_RESERVED_WORDS as StrictModeReservedWords,
};
use bun_ast::symbol;
use bun_ast::symbol::SlotNamespace;
use bun_ast::{Ref, Symbol};
use bun_collections::{HashMap, StringHashMap, VecExt};
use bun_core::Output;
use bun_core::{MutableString, strings};
use bun_options_types::Format;
use enum_map::EnumMap;

/// Renamed-name strings are either borrowed from `Symbol.original_name` (AST
/// arena) or duped into the renamer's `bumpalo::Bump` arena. `StoreStr` is the
/// arena-backed lifetime-erased slice wrapper that centralises the raw deref
/// (one `unsafe` in `StoreStr::slice`), so the renamer's name-table reads stay
/// safe. Phase B may later thread `'bump` and rewrite to `&'bump [u8]`.
pub type NameStr = bun_ast::StoreStr;

#[inline]
const fn name_str_empty() -> NameStr {
    bun_ast::StoreStr::EMPTY
}

/// The renameable slot namespaces. Skips `MustNotBeRenamed`.
const SLOT_NAMESPACES: [SlotNamespace; 4] = [
    SlotNamespace::Default,
    SlotNamespace::Label,
    SlotNamespace::PrivateName,
    SlotNamespace::MangledProp,
];

/// Lifetime-erased name slice used as the `NumberRenamer` interner key. Every
/// key points either at `Symbol::original_name` (an AST-arena slice that
/// strictly outlives the renamer), at a pinned name (`'a`) or at bytes from the
/// renamer's own `arena` or `reserved_names`, so the borrow contract documented on
/// `StoreStr::slice` is always satisfied.
#[derive(Clone, Copy)]
pub struct NameKey(NameStr);

impl NameKey {
    #[inline]
    fn as_bytes(&self) -> &[u8] {
        self.0.slice()
    }
}

impl core::hash::Hash for NameKey {
    #[inline]
    fn hash<H: core::hash::Hasher>(&self, state: &mut H) {
        // Must match `<[u8] as Hash>::hash` so `Borrow<[u8]>` lookups agree.
        self.as_bytes().hash(state);
    }
}

impl PartialEq for NameKey {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        self.as_bytes() == other.as_bytes()
    }
}
impl Eq for NameKey {}

impl core::borrow::Borrow<[u8]> for NameKey {
    #[inline]
    fn borrow(&self) -> &[u8] {
        self.as_bytes()
    }
}

/// The names are assigned before printing starts, so the printer only reads them.
#[derive(Clone, Copy)]
pub struct Renamer<'a> {
    pub(crate) symbols: &'a symbol::Map<'a>,
    kind: RenamerKind<'a>,
}

#[derive(Clone, Copy)]
enum RenamerKind<'a> {
    Number(&'a NumberRenamer<'a>, &'a CrossChunkNames<'a>),
    NoOp(&'a bun_ast::Source<'a>),
    Minify(&'a MinifyRenamer),
}

impl<'a> Renamer<'a> {
    pub(crate) fn no_op(symbols: &'a symbol::Map<'a>, source: &'a bun_ast::Source<'a>) -> Self {
        let kind = RenamerKind::NoOp(source);
        Renamer { symbols, kind }
    }

    pub fn name_for_symbol(&self, ref_: Ref) -> &'a [u8] {
        match self.kind {
            RenamerKind::Number(r, cross_chunk_names) => {
                r.name_for_symbol(self.symbols, cross_chunk_names, ref_)
            }
            RenamerKind::NoOp(source) => original_name_for_symbol(self.symbols, source, ref_),
            RenamerKind::Minify(r) => r.name_for_symbol(self.symbols, ref_),
        }
    }

    pub(crate) fn name_helper(&self) -> Option<NameHelper<'a>> {
        let RenamerKind::Minify(r) = self.kind else {
            return None;
        };
        let kept = r.kept_names.as_ref()?;
        Some(NameHelper {
            name: r.slots[SlotNamespace::Default][kept.helper_slot]
                .name
                .slice(),
            is_at_top_level: kept.has_top_level_helper,
        })
    }
}

fn original_name_for_symbol<'a>(
    symbols: &'a symbol::Map<'a>,
    source: &'a bun_ast::Source<'a>,
    ref_: Ref,
) -> &'a [u8] {
    if ref_.is_source_contents_slice() {
        return &source.contents
            [ref_.source_index() as usize..(ref_.source_index() + ref_.inner_index()) as usize];
    }

    if let (_, Some(symbol)) = symbols.follow_and_get(ref_) {
        symbol.original_name
    } else {
        Output::panic(format_args!(
            "Invalid symbol {} in {}",
            ref_,
            bstr::BStr::new(source.path.text)
        ));
    }
}

#[derive(Clone, Copy, Default)]
pub struct SymbolSlot {
    /// `number_to_minified_name` writes at most 11 bytes, and a private name has a `#` prefix.
    pub(crate) name: InlineString,
    pub(crate) count: u32,
    pub(crate) needs_capital_for_jsx: bool,
    /// Named ahead of `assign_names_by_frequency` (`MinifyRenamer::pin`).
    pub(crate) pinned: bool,
}

pub(crate) type SymbolSlotList = EnumMap<symbol::SlotNamespace, Vec<SymbolSlot>>;

#[derive(Clone, Copy, Default)]
pub(crate) struct InlineString {
    pub(crate) bytes: [u8; 15],
    pub(crate) len: u8,
}

impl InlineString {
    fn init(str_: &[u8]) -> InlineString {
        let mut this = InlineString::default();
        this.bytes[..str_.len()].copy_from_slice(str_);
        this.len = u8::try_from(str_.len()).expect("int cast");
        this
    }

    fn slice(&self) -> &[u8] {
        &self.bytes[0..self.len as usize]
    }
}

pub struct MinifyRenamer {
    pub(crate) reserved_names: StringHashMap<u32>,
    pub(crate) slots: SymbolSlotList,
    pub(crate) top_level_symbol_to_slot: TopLevelSymbolSlotMap,
    /// Set once use counts are in; `finish` names the slots with it. Kept
    /// here so the bundler can pin cross-chunk names between the two steps.
    pub name_minifier: Option<js_ast::NameMinifier>,
    pub(crate) kept_names: Option<KeptNames>,
}

pub(crate) type TopLevelSymbolSlotMap = bun_hash::FxHashMap<Ref, usize>;

impl MinifyRenamer {
    pub fn init(
        first_top_level_slots: &js_ast::SlotCounts,
        mut reserved_names: StringHashMap<u32>,
    ) -> Box<MinifyRenamer> {
        let mut slots = SymbolSlotList::default();

        for (ns, &count) in first_top_level_slots.slots.iter() {
            let count = count as usize;
            let mut v = Vec::with_capacity(count);
            v.resize(count, SymbolSlot::default());
            slots[ns] = v;
        }

        // #14586: here, not in `compute_initial_reserved_names`, so `NumberRenamer` keeps user `$` verbatim.
        reserved_names.put(b"$", 1);

        Box::new(MinifyRenamer {
            reserved_names,
            slots,
            top_level_symbol_to_slot: TopLevelSymbolSlotMap::default(),
            name_minifier: None,
            kept_names: None,
        })
    }

    pub fn as_renamer<'a>(&'a self, symbols: &'a symbol::Map<'a>) -> Renamer<'a> {
        let kind = RenamerKind::Minify(self);
        Renamer { symbols, kind }
    }

    fn name_for_symbol<'a>(&'a self, symbols: &'a symbol::Map<'a>, ref_: Ref) -> &'a [u8] {
        let (ref_, symbol) = symbols.follow_and_get(ref_);
        let symbol = symbol.unwrap();

        let ns = symbol.slot_namespace();
        if ns == SlotNamespace::MustNotBeRenamed
            || (self.kept_names.as_ref()).is_some_and(|it| it.is_unrenamed(ref_, symbol))
        {
            return symbol.original_name;
        }

        let i = match symbol
            .nested_scope_slot()
            .map(|s| s as usize)
            .or_else(|| self.top_level_symbol_to_slot.get(&ref_).copied())
        {
            Some(i) => i,
            None => return symbol.original_name,
        };

        self.slots[ns][i].name.slice()
    }

    pub fn accumulate_symbol_use_counts(
        &mut self,
        symbols: &symbol::Map,
        top_level_symbols: &mut Vec<StableSymbolCount>,
        symbol_uses: &js_ast::part::SymbolUseMap,
        stable_source_indices: &[u32],
    ) {
        // ArrayHashMap exposes parallel keys()/values() slices, no .iter().
        for (key, value) in symbol_uses.keys().iter().zip(symbol_uses.values().iter()) {
            self.accumulate_symbol_use_count(
                symbols,
                top_level_symbols,
                *key,
                value.count_estimate(),
                stable_source_indices,
            );
        }
    }

    pub fn accumulate_symbol_use_count(
        &mut self,
        symbols: &symbol::Map,
        top_level_symbols: &mut Vec<StableSymbolCount>,
        ref_: Ref,
        count: u32,
        stable_source_indices: &[u32],
    ) {
        let ref_ = symbols.follow_printed(ref_);
        let symbol: &Symbol = symbols.get_const(ref_).unwrap();

        let ns = symbol.slot_namespace();
        if ns == SlotNamespace::MustNotBeRenamed {
            return;
        }

        if let Some(i) = symbol.nested_scope_slot() {
            let slots = &mut self.slots[ns];
            if slots.len() <= i as usize {
                slots.resize(i as usize + 1, SymbolSlot::default());
            }
            let slot = &mut slots[i as usize];
            slot.count += count;
            if symbol.must_start_with_capital_letter_for_jsx() {
                slot.needs_capital_for_jsx = true;
            }
            return;
        }

        top_level_symbols.push(StableSymbolCount {
            stable_source_index: stable_source_indices[ref_.source_index() as usize],
            ref_,
            count,
            namespace: ns,
            needs_capital_for_jsx: symbol.must_start_with_capital_letter_for_jsx(),
        });
    }

    /// Adds what `other` accumulated for the symbols of nested scopes.
    pub fn add_nested_counts(&mut self, other: &MinifyRenamer) {
        for (ns, counted) in &other.slots {
            for (slot, counted) in self.slots[ns][..counted.len()].iter_mut().zip(counted) {
                slot.count += counted.count;
                slot.needs_capital_for_jsx |= counted.needs_capital_for_jsx;
            }
        }
    }

    pub fn allocate_top_level_symbol_slots(&mut self, top_level_symbols: &[StableSymbolCount]) {
        // Upper bound (a ref can repeat across files); sizes the map and the
        // default namespace, where nearly all top-level symbols live, once.
        self.top_level_symbol_to_slot
            .reserve(top_level_symbols.len());
        self.slots[SlotNamespace::Default].reserve(top_level_symbols.len());
        for stable in top_level_symbols {
            let slots = &mut self.slots[stable.namespace];
            let index = *self
                .top_level_symbol_to_slot
                .entry(stable.ref_)
                .or_insert_with(|| {
                    slots.push(SymbolSlot::default());
                    slots.len() - 1
                });
            slots[index].count += stable.count;
            slots[index].needs_capital_for_jsx |= stable.needs_capital_for_jsx;
        }
    }

    /// Names this renamer will not hand out (keywords, unbound globals, pinned names).
    pub fn reserved_names(&self) -> &StringHashMap<u32> {
        &self.reserved_names
    }

    /// The accumulated use count of a top-level symbol in this chunk, if it has one.
    pub fn top_level_count(&self, symbols: &symbol::Map, ref_: Ref) -> Option<u32> {
        let ref_ = symbols.follow(ref_);
        let slot = *self.top_level_symbol_to_slot.get(&ref_)?;
        let ns = symbols.get_const(ref_).unwrap().slot_namespace();
        Some(self.slots[ns][slot].count)
    }

    /// Gives top-level symbol `ref_` the name `name` ahead of
    /// `assign_names_by_frequency`, which then hands `name` to nothing else.
    /// Used for bindings that cross chunks, so every chunk calls them the same.
    pub fn pin(&mut self, symbols: &symbol::Map, ref_: Ref, name: &[u8]) {
        let ref_ = symbols.follow(ref_);
        let Some(&slot) = self.top_level_symbol_to_slot.get(&ref_) else {
            return;
        };
        let ns = symbols.get_const(ref_).unwrap().slot_namespace();
        let slot = &mut self.slots[ns][slot];
        slot.name = InlineString::init(name);
        slot.pinned = true;
        self.reserved_names.put(name, 1);
    }

    /// Names every slot not already pinned, using the `name_minifier` stored
    /// by the accumulate step.
    pub fn finish(&mut self) {
        let name_minifier = self
            .name_minifier
            .take()
            .expect("name_minifier set before finish");
        self.assign_names_by_frequency(&name_minifier);
        self.name_minifier = Some(name_minifier);
    }

    pub fn assign_names_by_frequency(&mut self, name_minifier: &js_ast::NameMinifier) {
        let mut name_buf: Vec<u8> = Vec::with_capacity(64);

        let mut sorted: Vec<SlotAndCount> = Vec::new();

        for &ns in SLOT_NAMESPACES.iter() {
            let slots = &mut self.slots[ns];
            sorted.clear();
            sorted.extend(
                slots
                    .iter()
                    .enumerate()
                    .filter(|(_, slot)| !slot.pinned)
                    .map(|(i, slot)| SlotAndCount {
                        slot: u32::try_from(i).expect("int cast"),
                        count: slot.count,
                    }),
            );
            sorted.sort_by_number(|it| (Reverse(it.count), it.slot));

            let mut next_name: isize = 0;

            for data in sorted.iter() {
                name_minifier.number_to_minified_name(&mut name_buf, next_name);
                next_name += 1;

                // Make sure we never generate a reserved name. We only have to worry
                // about collisions with reserved identifiers for normal symbols, and we
                // only have to worry about collisions with keywords for labels. We do
                // not have to worry about either for private names because they start
                // with a "#" character.
                match ns {
                    symbol::SlotNamespace::Default => {
                        let needs_capital = slots[data.slot as usize].needs_capital_for_jsx;
                        while (needs_capital && name_buf[0].is_ascii_lowercase())
                            || self.reserved_names.contains_key(name_buf.as_slice())
                        {
                            name_minifier.number_to_minified_name(&mut name_buf, next_name);
                            next_name += 1;
                        }
                    }
                    symbol::SlotNamespace::Label => {
                        while js_lexer::keyword(name_buf.as_slice()).is_some() {
                            name_minifier.number_to_minified_name(&mut name_buf, next_name);
                            next_name += 1;
                        }
                    }
                    symbol::SlotNamespace::PrivateName => {
                        name_buf.insert(0, b'#');
                    }
                    _ => {}
                }

                slots[data.slot as usize].name = InlineString::init(&name_buf);
            }
        }
    }
}

#[derive(Clone, Copy)]
pub struct StableSymbolCount {
    pub(crate) stable_source_index: u32,
    pub(crate) ref_: Ref,
    pub(crate) count: u32,
    namespace: SlotNamespace,
    needs_capital_for_jsx: bool,
}

pub(crate) type StableSymbolCountArray = Vec<StableSymbolCount>;

impl StableSymbolCount {
    /// One entry per symbol, where its first one is. `allocate_top_level_symbol_slots` makes the same of both lists.
    pub fn sum_by_symbol(counts: &[Self]) -> Vec<Self> {
        let mut index_of = bun_hash::FxHashMap::<Ref, usize>::default();
        let mut sums: Vec<Self> = Vec::new();
        for it in counts {
            let index = *index_of.entry(it.ref_).or_insert_with(|| {
                sums.push(Self { count: 0, ..*it });
                sums.len() - 1
            });
            sums[index].count += it.count;
        }
        sums
    }

    /// What is used the most comes first.
    pub fn order(&self) -> (Reverse<u32>, u32, u32) {
        (
            Reverse(self.count),
            self.stable_source_index,
            self.ref_.inner_index(),
        )
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct SlotAndCount {
    slot: u32,
    count: u32,
}

/// The linker's one name for each binding that crosses chunks.
pub type CrossChunkNames<'a> = HashMap<Ref, &'a [u8]>;

type FileRowMap =
    bun_collections::hashbrown::HashMap<u32, u32, core::hash::BuildHasherDefault<IdHasher>>;

/// Source index -> row of `NumberRenamer::names`.
enum RowOfSource<'a> {
    /// The linker's table for all chunks, where the files of a chunk have consecutive rows.
    Shared(&'a [u32]),
    /// A file is in several chunks (no code splitting): this chunk's files only.
    Own(FileRowMap),
}

/// `'a` is the linker's arena.
pub struct NumberRenamer<'a> {
    row_of_source: RowOfSource<'a>,
    /// The row of the chunk's first file. Row `first_row + i` is `names[i]`.
    first_row: u32,
    /// By file of the chunk, then inner index.
    pub(crate) names: Box<[Vec<NameStr>]>,
    /// Backs top-level renamed-name slices in `names` and interned keys.
    pub(crate) arena: LazyArena,
    /// Backs the interned keys of the reserved names. Never changes after `init`.
    reserved_names: Vec<u8>,
    /// Every name seen in the chunk's root scope → index into `slots`.
    ids: NameIds,
    /// By name id: who holds that name in the root scope.
    slots: Vec<NameSlot>,
}

/// An arena takes several pages, and most chunks of a split bundle make up no name.
type LazyArena = std::sync::LazyLock<Bump>;

type NameIds = bun_collections::hashbrown::HashMap<NameKey, u32, bun_wyhash::BuildHasher>;
/// Name id -> index into `NestedRenamer::slots`, for the names the file's
/// nested scopes bind or renumber; every other id reads the root's slot.
type OverlayMap =
    bun_collections::hashbrown::HashMap<u32, u32, core::hash::BuildHasherDefault<IdHasher>>;

/// Name ids are dense small integers; multiply-shift spreads them for
/// hashbrown's top-bit tag.
#[derive(Default)]
struct IdHasher(u64);

impl core::hash::Hasher for IdHasher {
    #[inline]
    fn write(&mut self, _: &[u8]) {
        unreachable!()
    }
    #[inline]
    fn write_u32(&mut self, n: u32) {
        self.0 = u64::from(n).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

#[derive(Clone, Copy)]
struct NameSlot {
    /// The scope holding this name (`ROOT_SCOPE`, or a `NestedRenamer`
    /// scope serial), or `NO_SCOPE`.
    scope: u32,
    /// Next collision counter for the name in that scope.
    count: u32,
    /// The symbol holding the name, or `Ref::NONE` for reserved names and
    /// counter-only entries, which every inner scope must avoid.
    owner: Ref,
}

const NO_SCOPE: u32 = 0;
const ROOT_SCOPE: u32 = 1;

impl NameSlot {
    const EMPTY: NameSlot = NameSlot {
        scope: NO_SCOPE,
        count: 0,
        owner: Ref::NONE,
    };
}

enum NameUse {
    Unused,
    SameScope(u32),
    Used,
}

/// The name table a binding is checked against: the chunk's root scope
/// (`NumberRenamer`) or one file's nested scopes over it (`NestedRenamer`).
trait NameScopes {
    /// Copies a made-up name (`foo2`) somewhere that outlives printing.
    fn keep_name(&self, name: &[u8]) -> NameStr;
    fn preferred_name(&self, symbol: &Symbol) -> NameStr {
        match symbol.capitalized_name_for_jsx() {
            Some(name) => self.keep_name(&name),
            None => NameStr::new(symbol.original_name),
        }
    }
    /// Serial number of the scope being named.
    fn scope(&self) -> u32;
    fn id_of(&self, name: &[u8]) -> Option<u32>;
    /// `name` must outlive the renamer (an AST `original_name` or a slice of
    /// `arena()`).
    fn intern(&mut self, name: NameStr) -> u32;
    fn slot(&self, id: u32) -> NameSlot;
    /// Give `id` to the current scope.
    fn set_slot(&mut self, id: u32, slot: NameSlot);
    /// Whether the scope being named references `owner`, the symbol holding
    /// a name in an enclosing scope. When it does not, the binding may shadow
    /// it: `owner` only took that name because whatever held it further out
    /// is not referenced beneath `owner`'s scope either.
    fn sees(&self, owner: Ref) -> bool;

    fn find(&self, id: Option<u32>) -> NameUse {
        let Some(id) = id else {
            return NameUse::Unused;
        };
        let slot = self.slot(id);
        if slot.scope == NO_SCOPE {
            NameUse::Unused
        } else if slot.scope == self.scope() {
            NameUse::SameScope(slot.count)
        } else if slot.owner.is_empty() || self.sees(slot.owner) {
            NameUse::Used
        } else {
            NameUse::Unused
        }
    }

    /// Takes `name` for `owner` in the current scope if free, else the first
    /// free `name2`, `name3`, …. `None`: `name` itself was free.
    fn find_unused_name(&mut self, input_name: NameStr, owner: Ref) -> Option<NameStr> {
        let owned_name = valid_identifier_for(input_name.slice());
        let normalized = owned_name.is_some();
        let name: &[u8] = owned_name.as_deref().unwrap_or_else(|| input_name.slice());

        let id = self.id_of(name);
        let use_ = self.find(id);
        if let NameUse::Unused = use_ {
            let unchanged = !normalized || strings::eql_long(name, input_name.slice());
            let name = if unchanged {
                input_name
            } else {
                self.keep_name(name)
            };
            let id = match id {
                Some(id) => id,
                None => self.intern(name),
            };
            let scope = self.scope();
            self.set_slot(
                id,
                NameSlot {
                    scope,
                    count: 1,
                    owner,
                },
            );
            return if unchanged { None } else { Some(name) };
        }

        // To avoid O(n^2) behavior, the number must start off being the number
        // used last time there was a collision with this name in this scope;
        // sibling scopes can reuse the same numbers.
        let prefix_id = id.unwrap();
        let mut tries: u32 = match use_ {
            NameUse::SameScope(count) => count,
            _ => 1,
        };
        let mut candidate = numbered_name_buffer(name);
        loop {
            tries += 1;
            write_numbered_name(&mut candidate, name.len(), tries);
            let candidate_id = self.id_of(candidate.slice());
            if let NameUse::Unused = self.find(candidate_id) {
                let scope = self.scope();
                // Where to resume for the next collision in this scope.
                let prefix_slot = self.slot(prefix_id);
                self.set_slot(
                    prefix_id,
                    NameSlot {
                        scope,
                        count: tries,
                        owner: if prefix_slot.scope == scope {
                            prefix_slot.owner
                        } else {
                            Ref::NONE
                        },
                    },
                );
                let renamed = self.keep_name(candidate.slice());
                let candidate_id = match candidate_id {
                    Some(id) => id,
                    None => self.intern(renamed),
                };
                self.set_slot(
                    candidate_id,
                    NameSlot {
                        scope,
                        count: 1,
                        owner,
                    },
                );
                return Some(renamed);
            }
        }
    }
}

/// `name` made a valid identifier (`let` → `_let`, non-ASCII escapes), or
/// `None` when it already is one.
fn valid_identifier_for(name: &[u8]) -> Option<Box<[u8]>> {
    // `MutableString::ensure_valid_identifier` always heap-allocates, even
    // when the input is already a valid ASCII identifier; the strict-mode
    // reserved-word remap is the only transform that fires for an
    // otherwise-valid ASCII name.
    if is_simple_ascii_identifier(name)
        && !bun_ast::lexer_tables::is_strict_mode_reserved_word(name)
    {
        debug_assert!(js_lexer::is_identifier(name));
        return None;
    }
    let valid = MutableString::ensure_valid_identifier(name);
    debug_assert!(js_lexer::is_identifier(&valid));
    Some(valid)
}

fn numbered_name_buffer(name: &[u8]) -> MutableString {
    let mut candidate = MutableString::init_empty();
    candidate
        .grow_if_needed(name.len() + 4)
        .expect("unreachable");
    candidate.append_slice(name);
    candidate
}

/// `candidate[..prefix_len]` followed by `n`.
fn write_numbered_name(candidate: &mut MutableString, prefix_len: usize, n: u32) {
    candidate.list.truncate(prefix_len);
    candidate.append_int(u64::from(n));
}

fn intern_into(ids: &mut NameIds, next_id: u32, name: NameStr) -> (u32, bool) {
    use bun_collections::hashbrown::hash_map::RawEntryMut;
    match ids.raw_entry_mut().from_key(name.slice()) {
        RawEntryMut::Occupied(o) => (*o.get(), false),
        RawEntryMut::Vacant(v) => {
            v.insert(NameKey(name), next_id);
            (next_id, true)
        }
    }
}

fn store_name(names: &mut Vec<NameStr>, inner_index: u32, name: NameStr) {
    let new_len = names.len().max(inner_index as usize + 1);
    if names.len() < new_len {
        names.resize(new_len, name_str_empty());
    }
    names[inner_index as usize] = name;
}

impl NameScopes for NumberRenamer<'_> {
    fn keep_name(&self, name: &[u8]) -> NameStr {
        NameStr::new(self.arena.alloc_slice_copy(name))
    }
    fn scope(&self) -> u32 {
        ROOT_SCOPE
    }
    fn id_of(&self, name: &[u8]) -> Option<u32> {
        self.ids.get(name).copied()
    }
    fn intern(&mut self, name: NameStr) -> u32 {
        let (id, new) = intern_into(&mut self.ids, self.slots.len() as u32, name);
        if new {
            self.slots.push(NameSlot::EMPTY);
        }
        id
    }
    fn slot(&self, id: u32) -> NameSlot {
        self.slots[id as usize]
    }
    fn set_slot(&mut self, id: u32, slot: NameSlot) {
        self.slots[id as usize] = slot;
    }
    fn sees(&self, _owner: Ref) -> bool {
        // Top-level symbols of the whole chunk share one scope.
        true
    }
}

impl<'a> NumberRenamer<'a> {
    /// `files_in_chunk`: the files whose symbols the chunk declares, to size
    /// the name table. `symbols` spans the whole bundle and every chunk's
    /// renamer is alive at once, so sizing from it costs a bundle-sized table
    /// per chunk.
    pub fn init(
        symbols: &symbol::Map,
        root_names: &StringHashMap<u32>,
        files_in_chunk: &[u32],
        shared_rows: Option<&'a [u32]>,
    ) -> Box<Self> {
        let (row_of_source, first_row) = match (shared_rows, files_in_chunk.first()) {
            (Some(rows), Some(&first)) => (RowOfSource::Shared(rows), rows[first as usize]),
            _ => {
                let rows = files_in_chunk.iter().copied().zip(0u32..).collect();
                (RowOfSource::Own(rows), 0)
            }
        };
        let symbols_in_chunk: usize = files_in_chunk
            .iter()
            .map(|&i| symbols.symbols_for_source[i as usize].len())
            .sum();
        let capacity = root_names.len() + symbols_in_chunk / 4;

        // `root_names` owns its keys and is dropped by the caller; copy them.
        let mut reserved_names = Vec::with_capacity(root_names.len() * 8);
        for (key, _) in root_names.iter() {
            reserved_names.extend_from_slice(key);
        }

        let mut r = Box::new(NumberRenamer {
            row_of_source,
            first_row,
            names: vec![Vec::new(); files_in_chunk.len()].into_boxed_slice(),
            arena: LazyArena::new(Bump::new),
            reserved_names,
            ids: NameIds::with_capacity_and_hasher(capacity, Default::default()),
            slots: Vec::with_capacity(capacity),
        });
        let mut start = 0;
        for (key, &count) in root_names.iter() {
            let duped = NameStr::new(&r.reserved_names[start..start + key.len()]);
            start += key.len();
            let id = r.intern(duped);
            r.slots[id as usize] = NameSlot {
                scope: ROOT_SCOPE,
                count,
                owner: Ref::NONE,
            };
        }

        // Debug-only, presence-checked symbol dump.
        #[cfg(debug_assertions)]
        if bun_core::env_var::BUN_DUMP_SYMBOLS.get().is_some() {
            symbols.dump();
        }

        r
    }

    /// `cross_chunk_names`: this renamer reserves the names of other chunks' symbols and stores no copy.
    pub fn as_renamer<'r>(
        &'r self,
        symbols: &'r symbol::Map<'r>,
        cross_chunk_names: &'r CrossChunkNames<'r>,
    ) -> Renamer<'r> {
        let kind = RenamerKind::Number(self, cross_chunk_names);
        Renamer { symbols, kind }
    }

    /// The row of `names` for a file of the chunk. `None`: the file is in another chunk.
    #[inline]
    fn row(&self, source_index: u32) -> Option<usize> {
        let row = match &self.row_of_source {
            RowOfSource::Shared(rows) => rows.get(source_index as usize)?,
            RowOfSource::Own(rows) => rows.get(&source_index)?,
        };
        let row = row.wrapping_sub(self.first_row) as usize;
        (row < self.names.len()).then_some(row)
    }

    /// (rows, name slots) this renamer holds, for the `ChunkRenamer` debug log.
    pub fn table_size(&self) -> (usize, usize) {
        (self.names.len(), self.names.iter().map(Vec::len).sum())
    }

    pub fn add_top_level_symbol(&mut self, symbols: &symbol::Map, input_ref: Ref) {
        let ref_ = symbols.follow(input_ref);

        // A symbol of another chunk's file prints under its `cross_chunk_names` entry.
        let Some(row) = self.row(ref_.source_index()) else {
            return;
        };

        // Don't rename the same symbol more than once
        let inner: &Vec<NameStr> = &self.names[row];
        if inner.len() > ref_.inner_index() as usize && inner[ref_.inner_index() as usize].len() > 0
        {
            return;
        }

        // Don't rename unbound symbols, symbols marked as reserved names, labels, or private names
        let symbol: &Symbol = symbols.get_const(ref_).unwrap();
        if symbol.slot_namespace() != SlotNamespace::Default {
            return;
        }

        let original_name = self.preferred_name(symbol);
        let name = self
            .find_unused_name(original_name, ref_)
            .unwrap_or(original_name);
        store_name(&mut self.names[row], ref_.inner_index(), name);
    }

    /// Gives top-level symbol `ref_` the name `name` (taken to be free in the
    /// root scope) so later symbols are numbered around it. Used for bindings
    /// that cross chunks, so every chunk calls them the same.
    pub fn pin_top_level_symbol(&mut self, symbols: &symbol::Map, ref_: Ref, name: &'a [u8]) {
        let ref_ = symbols.follow(ref_);
        if symbols.get_const(ref_).unwrap().slot_namespace() != SlotNamespace::Default {
            return;
        }
        let name = NameStr::new(name);
        let id = self.intern(name);
        self.slots[id as usize] = NameSlot {
            scope: ROOT_SCOPE,
            count: 1,
            owner: ref_,
        };
        if let Some(row) = self.row(ref_.source_index()) {
            store_name(&mut self.names[row], ref_.inner_index(), name);
        }
    }

    /// Takes the names a `NestedRenamer` over this renamer assigned.
    pub fn absorb(&mut self, nested: NestedNames) {
        if let Some(row) = self.row(nested.source_index) {
            self.names[row] = nested.names;
        }
    }

    fn name_for_symbol<'r>(
        &'r self,
        symbols: &'r symbol::Map<'r>,
        cross_chunk_names: &CrossChunkNames<'r>,
        ref_: Ref,
    ) -> &'r [u8] {
        if ref_.is_source_contents_slice() {
            unreachable!("Unexpected unbound symbol!\n{}", ref_);
        }

        let resolved = symbols.follow(ref_);

        let source_index = resolved.source_index();
        let inner_index = resolved.inner_index();

        let Some(row) = self.row(source_index) else {
            let symbol = &symbols.symbols_for_source[source_index as usize][inner_index as usize];
            if symbol.slot_namespace() == SlotNamespace::Default {
                if let Some(&name) = cross_chunk_names.get(&resolved) {
                    return name;
                }
            }
            return symbol.original_name;
        };
        let renamed_list = &self.names[row];

        if renamed_list.len() > inner_index as usize {
            let renamed: NameStr = renamed_list[inner_index as usize];
            if renamed.raw_len() > 0 {
                // `StoreStr::slice` centralises the deref; allocated from
                // `self.arena` (or a bundler worker arena) or borrows an AST-arena `original_name`, both
                // of which outlive `self`.
                return renamed.slice();
            }
        }

        symbols.symbols_for_source[source_index as usize][inner_index as usize].original_name
    }
}

/// Names the nested scopes of one file once every top-level symbol of the
/// chunk is named (`NumberRenamer`), which it only reads; files can run in
/// parallel. `into_names` hands the result back for `NumberRenamer::absorb`.
pub struct NestedRenamer<'r> {
    root: &'r NumberRenamer<'r>,
    symbols: &'r symbol::Map<'r>,
    cross_chunk_names: &'r CrossChunkNames<'r>,
    uses: &'r ScopeUses<'r>,
    source_index: u32,
    /// This file's names; starts as the top-level ones.
    names: Vec<NameStr>,
    /// Name id (the root's ids, then `local_ids`) -> index in `slots` of the
    /// innermost enclosing scope's slot for that name; ids not present read
    /// the root's slot. Slots of scopes already left are dropped, so a present
    /// slot is always an enclosing one.
    overlay: OverlayMap,
    /// Ids `root.slots.len()..next_local_id` are this file's `local_ids`.
    next_local_id: u32,
    slots: Vec<NameSlot>,
    /// Names first seen in this file's nested scopes.
    local_ids: NameIds,
    /// `(id, 0)` for an id the scope added to `overlay`, else `(id, 1 + the
    /// index it mapped to)`; restored on scope exit.
    undo: Vec<(u32, u32)>,
    /// The AST scope being named and its serial number (from `ROOT_SCOPE + 1`).
    scope: u32,
    next_scope: u32,
    /// What a binding of `scope` can shadow.
    span: Option<(u32, u32)>,
    arena: &'r bun_alloc::Arena,
}

pub struct NestedNames {
    source_index: u32,
    names: Vec<NameStr>,
}

impl<'r> NameScopes for NestedRenamer<'r> {
    fn keep_name(&self, name: &[u8]) -> NameStr {
        NameStr::new(self.arena.alloc_slice_copy(name))
    }
    fn scope(&self) -> u32 {
        self.scope
    }
    fn id_of(&self, name: &[u8]) -> Option<u32> {
        self.root
            .ids
            .get(name)
            .or_else(|| self.local_ids.get(name))
            .copied()
    }
    fn intern(&mut self, name: NameStr) -> u32 {
        debug_assert!(self.root.ids.get(name.slice()).is_none());
        let (id, new) = intern_into(&mut self.local_ids, self.next_local_id, name);
        if new {
            self.next_local_id += 1;
        }
        id
    }
    fn slot(&self, id: u32) -> NameSlot {
        match self.overlay.get(&id) {
            None => self
                .root
                .slots
                .get(id as usize)
                .copied()
                .unwrap_or(NameSlot::EMPTY),
            Some(&local) => self.slots[local as usize],
        }
    }
    fn set_slot(&mut self, id: u32, slot: NameSlot) {
        debug_assert_eq!(slot.scope, self.scope);
        match self.overlay.entry(id) {
            bun_collections::hashbrown::hash_map::Entry::Occupied(mut entry) => {
                let local = *entry.get();
                if self.slots[local as usize].scope == self.scope {
                    self.slots[local as usize] = slot;
                } else {
                    self.undo.push((id, local + 1));
                    *entry.get_mut() = self.slots.len() as u32;
                    self.slots.push(slot);
                }
            }
            bun_collections::hashbrown::hash_map::Entry::Vacant(entry) => {
                self.undo.push((id, 0));
                entry.insert(self.slots.len() as u32);
                self.slots.push(slot);
            }
        }
    }
    fn sees(&self, owner: Ref) -> bool {
        self.uses.sees(owner, self.span)
    }
}

impl<'r> NestedRenamer<'r> {
    /// `arena`: where made-up names go; must outlive printing (the bundler
    /// passes the worker thread's arena).
    pub fn new(
        root: &'r NumberRenamer<'r>,
        cross_chunk_names: &'r CrossChunkNames<'r>,
        uses: &'r ScopeUses<'r>,
        source_index: u32,
        arena: &'r bun_alloc::Arena,
    ) -> Self {
        let symbol_count = uses.symbols.symbols_for_source[source_index as usize].len();
        let mut names = Vec::with_capacity(symbol_count);
        if let Some(row) = root.row(source_index) {
            names.extend_from_slice(&root.names[row]);
        }
        names.resize(symbol_count, name_str_empty());
        NestedRenamer {
            root,
            symbols: uses.symbols,
            cross_chunk_names,
            uses,
            source_index,
            names,
            overlay: OverlayMap::default(),
            next_local_id: root.slots.len() as u32,
            slots: Vec::new(),
            local_ids: NameIds::default(),
            undo: Vec::new(),
            scope: ROOT_SCOPE,
            next_scope: ROOT_SCOPE + 1,
            span: None,
            arena,
        }
    }

    /// Reserves `name` for this file. Call it before `assign_names_recursive`.
    pub fn reserve(&mut self, name: &'r [u8]) {
        debug_assert_eq!(self.scope, ROOT_SCOPE);
        let id = match self.id_of(name) {
            Some(id) => id,
            None => self.intern(NameStr::new(name)),
        };
        if self.slot(id).scope != NO_SCOPE {
            return;
        }
        self.set_slot(
            id,
            NameSlot {
                scope: ROOT_SCOPE,
                count: 1,
                owner: Ref::NONE,
            },
        );
    }

    pub fn into_names(self) -> NestedNames {
        NestedNames {
            source_index: self.source_index,
            names: self.names,
        }
    }

    fn assign_name(&mut self, input_ref: Ref) {
        let symbols = self.symbols;
        let ref_ = symbols.follow(input_ref);
        // A link out of the file leads to a top-level symbol, already named.
        if ref_.source_index() != self.source_index {
            debug_assert!(
                !self
                    .root
                    .name_for_symbol(symbols, self.cross_chunk_names, ref_)
                    .is_empty()
            );
            return;
        }
        // Don't rename the same symbol more than once
        if self.names[ref_.inner_index() as usize].len() > 0 {
            return;
        }
        // Don't rename unbound symbols, symbols marked as reserved names, labels, or private names
        let symbol: &Symbol = symbols.get_const(ref_).unwrap();
        if symbol.slot_namespace() != SlotNamespace::Default {
            return;
        }
        let original_name = self.preferred_name(symbol);
        let name = self
            .find_unused_name(original_name, ref_)
            .unwrap_or(original_name);
        self.names[ref_.inner_index() as usize] = name;
    }

    /// Names `scope` and everything below it.
    pub fn assign_names_recursive(
        &mut self,
        scope: &js_ast::Scope,
        span: Option<(u32, u32)>,
        sorted: &mut Vec<u32>,
    ) {
        scope.prefetch_later_scopes();
        let parent = (self.scope, self.span);
        let undo_mark = self.undo.len();
        let slots_mark = self.slots.len();
        self.scope = self.next_scope;
        self.next_scope += 1;
        self.span = span;

        sorted.clear();
        sorted.extend(scope.members.values().map(|value_ref| {
            debug_assert!(!value_ref.ref_.is_source_contents_slice());
            value_ref.ref_.inner_index()
        }));
        debug_assert_eq!(sorted.len(), scope.members.count());
        sorted.sort_numbers();
        for i in 0..sorted.len() {
            self.assign_name(Ref::new(
                sorted[i],
                self.source_index,
                bun_ast::RefTag::Symbol,
            ));
        }
        for ref_ in scope.generated.slice() {
            self.assign_name(*ref_);
        }

        for child in scope.children() {
            use js_ast::scope::Kind::{Block, CatchBinding, FunctionBody};
            // A function body or catch block also sees its parameter scope, which it cannot redeclare.
            let spanning = match (child.kind, scope.kind) {
                (FunctionBody, _) | (Block, CatchBinding) => scope,
                _ => child,
            };
            self.assign_names_recursive(child, spanning.visit_span(), sorted);
        }

        for &(id, prev) in self.undo[undo_mark..].iter().rev() {
            match prev {
                0 => {
                    self.overlay.remove(&id);
                }
                local => {
                    self.overlay.insert(id, local - 1);
                }
            }
        }
        self.undo.truncate(undo_mark);
        self.slots.truncate(slots_mark);
        (self.scope, self.span) = parent;
    }
}

/// Fast-path for `MutableString::ensure_valid_identifier`: returns `true` iff
/// `s` is a non-empty ASCII identifier (`[A-Za-z_$][A-Za-z0-9_$]*`), for which
/// that function returns the input unchanged (modulo the strict-mode reserved
/// word remap, handled by the caller) but still allocates.
#[inline]
fn is_simple_ascii_identifier(s: &[u8]) -> bool {
    s.is_ascii() && js_lexer::is_identifier(s)
}

/// One file's `Ast::scope_uses`, indexed on first use so the number renamer
/// can ask whether a nested binding would capture a reference to an enclosing
/// binding of the same name.
pub struct ScopeUses<'a> {
    source_index: u32,
    list: &'a js_ast::ast_result::ScopeUseList,
    parts: &'a [js_ast::Part],
    parts_live: &'a bun_collections::AutoBitSet,
    symbols: &'a symbol::Map<'a>,
    index: core::cell::OnceCell<ScopeUseIndex>,
}

/// Scopes are numbered in pre-order (`Scope::visit_span`), so a scope
/// together with everything inside it is the span `[first, last]`.
#[derive(Default)]
struct ScopeUseIndex {
    /// `scope_indices[offsets[i]..offsets[i + 1]]`: the scopes that reference
    /// row `i`, ascending. The rows are this file's symbols, then `aliased`.
    offsets: Vec<u32>,
    scope_indices: Vec<u32>,
    /// By row, sorted. `last` is the greatest of the row up to there.
    spans: Vec<js_ast::ast_result::ScopeUseSpan>,
    /// Printed symbols the linker added uses of: no scope on record, so they
    /// may be printed anywhere in the file.
    everywhere: HashMap<Ref, ()>,
    /// The symbols that other symbols of this file print as (linked import items, hoisted
    /// duplicates, namespace members). Sorted. The row of each has the uses of all those others.
    aliased: Vec<u64>,
}

impl<'a> ScopeUses<'a> {
    pub fn new(
        source_index: u32,
        list: &'a js_ast::ast_result::ScopeUseList,
        parts: &'a [js_ast::Part],
        parts_live: &'a bun_collections::AutoBitSet,
        symbols: &'a symbol::Map<'a>,
    ) -> Self {
        ScopeUses {
            source_index,
            list,
            parts,
            parts_live,
            symbols,
            index: core::cell::OnceCell::new(),
        }
    }

    /// Whether `symbol` is referenced in `span`, where a binding would capture the reference.
    pub fn sees(&self, symbol: Ref, span: Option<(u32, u32)>) -> bool {
        let Some(span) = span else {
            return true;
        };
        if !self.list.tracked {
            return true;
        }
        let index = self.index.get_or_init(|| ScopeUseIndex::build(self));
        if index.everywhere.contains_key(&symbol) {
            return true;
        }
        if symbol.source_index() == self.source_index && index.sees(symbol.inner_index(), span) {
            return true;
        }
        let symbols_len = index.offsets.len() - 1 - index.aliased.len();
        (index.aliased.binary_search(&symbol.to_raw_bits()))
            .is_ok_and(|i| index.sees((symbols_len + i) as u32, span))
    }
}

impl ScopeUseIndex {
    fn sees(&self, row: u32, (first, last): (u32, u32)) -> bool {
        let (lo, hi) = (self.offsets[row as usize], self.offsets[row as usize + 1]);
        let scopes = &self.scope_indices[lo as usize..hi as usize];
        let i = scopes.partition_point(|&at| at < first);
        if scopes.get(i).is_some_and(|&at| at <= last) {
            return true;
        }
        let i = (self.spans).partition_point(|s| (s.symbol, s.first) <= (row, last));
        (self.spans[..i].last()).is_some_and(|s| s.symbol == row && first <= s.last)
    }

    fn build(file: &ScopeUses<'_>) -> ScopeUseIndex {
        let mut index = ScopeUseIndex::default();

        for (part_index, part) in file.parts.iter().enumerate() {
            if !file.parts_live.is_set(part_index) {
                continue;
            }
            for (ref_, use_) in part
                .symbol_uses
                .keys()
                .iter()
                .zip(part.symbol_uses.values())
            {
                if use_.has_unscoped() {
                    index
                        .everywhere
                        .insert(file.symbols.follow_printed(*ref_), ());
                }
            }
        }

        let file_symbols = &file.symbols.symbols_for_source[file.source_index as usize];
        let mut aliases: Vec<(u64, u32)> = Vec::new();
        for (inner, symbol) in file_symbols.iter().enumerate() {
            if !symbol.has_link() && symbol.namespace_alias.is_none() {
                continue;
            }
            let own = Ref::new(inner as u32, file.source_index, bun_ast::RefTag::Symbol);
            let printed = file.symbols.follow_printed(own);
            if printed != own {
                aliases.push((printed.to_raw_bits(), inner as u32));
            }
        }
        aliases.sort_numbers();
        let mut aliased_row: Vec<Option<NonZeroU32>> = vec![None; file_symbols.len()];
        for group in aliases.chunk_by(|a, b| a.0 == b.0) {
            let row = NonZeroU32::new((file_symbols.len() + index.aliased.len()) as u32);
            index.aliased.push(group[0].0);
            for &(_, own) in group {
                aliased_row[own as usize] = row;
            }
        }
        let rows_of = |symbol: u32| {
            core::iter::once(symbol).chain(aliased_row[symbol as usize].map(NonZeroU32::get))
        };

        // Bucket the points by row (counting sort), then order each
        // row's scopes.
        let points = file.list.points.as_slice();
        let rows_len = file_symbols.len() + index.aliased.len();
        // `offsets[i]` = end of bucket `i`; filling each bucket from its end
        // turns it into the start.
        let mut offsets = vec![0u32; rows_len + 1];
        for row in points.iter().flat_map(|point| rows_of(point.symbol)) {
            offsets[row as usize] += 1;
        }
        for i in 1..offsets.len() {
            offsets[i] += offsets[i - 1];
        }
        let mut scope_indices = vec![0u32; offsets[rows_len] as usize];
        for point in points.iter().rev() {
            for row in rows_of(point.symbol) {
                let slot = &mut offsets[row as usize];
                *slot -= 1;
                scope_indices[*slot as usize] = point.scope;
            }
        }
        for row in 0..rows_len {
            scope_indices[offsets[row] as usize..offsets[row + 1] as usize].sort_numbers();
        }
        index.offsets = offsets;
        index.scope_indices = scope_indices;

        for &span in file.list.spans.iter() {
            let in_row = |symbol| js_ast::ast_result::ScopeUseSpan { symbol, ..span };
            index.spans.extend(rows_of(span.symbol).map(in_row));
        }
        index.spans.sort_numbers();
        for row in index.spans.chunk_by_mut(|a, b| a.symbol == b.symbol) {
            for i in 1..row.len() {
                row[i].last = row[i].last.max(row[i - 1].last);
            }
        }
        index
    }
}

pub fn compute_initial_reserved_names(
    output_format: Format,
    keep_names: bool,
) -> StringHashMap<u32> {
    #[cfg(target_arch = "wasm32")]
    {
        unreachable!();
    }

    let mut names = StringHashMap::<u32>::default();

    /// Globals the linker or printer reference by name in generated code. A
    /// user binding with one of these names is renamed so the reference
    /// reaches the global: the printer emits `ENumber` NaN/±Infinity and
    /// `EUndefined` as the bare identifiers when the renamer has run.
    const EXTRAS: [&[u8]; 5] = [b"Promise", b"Require", b"NaN", b"Infinity", b"undefined"];

    const CJS_NAMES: [&[u8]; 2] = [b"exports", b"module"];

    let cjs_names_len: u32 = if output_format == Format::Cjs {
        CJS_NAMES.len() as u32
    } else {
        0
    };

    names.ensure_total_capacity(
        cjs_names_len as usize
            + (Keywords.len() + StrictModeReservedWords.len() + 1 + EXTRAS.len()),
    );

    for keyword in Keywords.keys() {
        names.put_static_key(keyword, 1);
    }

    for keyword in StrictModeReservedWords.iter() {
        names.put_static_key(keyword, 1);
    }

    // Node contains code that scans CommonJS modules in an attempt to statically
    // detect the set of export names that a module will use. However, it doesn't
    // do any scope analysis so it can be fooled by local variables with the same
    // name as the CommonJS module-scope variables "exports" and "module". Avoid
    // using these names in this case even if there is not a risk of a name
    // collision because there is still a risk of node incorrectly detecting
    // something in a nested scope as an top-level export.
    if output_format == Format::Cjs {
        for name in CJS_NAMES {
            names.put_assume_capacity(name, 1);
        }
    }

    for extra in EXTRAS {
        names.put_assume_capacity(extra, 1);
    }

    if keep_names {
        for name in crate::keep_names::NAMING_GLOBALS {
            names.put(name, 1);
        }
    }

    names
}

pub fn compute_reserved_names_for_scope(
    scope: &js_ast::Scope,
    symbols: &symbol::Map,
    names: &mut StringHashMap<u32>,
) {
    for_each_reserved_name_in_scope(scope, symbols, &mut |name| {
        names.put(name, 1);
    });
}

/// Calls `f` with every name that `scope` must keep.
pub fn for_each_reserved_name_in_scope<'a>(
    scope: &js_ast::Scope,
    symbols: &symbol::Map<'a>,
    f: &mut impl FnMut(&'a [u8]),
) {
    // No recursion: this thread's stack can be smaller than that of the thread that parsed the file.
    let mut pending = vec![scope];
    while let Some(scope) = pending.pop() {
        for member in scope.members.values() {
            let symbol: &Symbol = symbols.get_const(member.ref_).unwrap();
            if symbol.kind == symbol::Kind::Unbound || symbol.must_not_be_renamed() {
                f(symbol.original_name);
            }
        }

        for ref_ in scope.generated.slice() {
            let symbol: &Symbol = symbols.get_const(*ref_).unwrap();
            if symbol.kind == symbol::Kind::Unbound || symbol.must_not_be_renamed() {
                f(symbol.original_name);
            }
        }

        // Keep traversing down the scope tree toward a direct "eval" or a "with" to get all reserved names
        if scope.contains_direct_eval || scope.contains_with {
            for child in scope.children().rev() {
                if child.contains_direct_eval || child.contains_with {
                    pending.push(child);
                }
            }
        }
    }
}
