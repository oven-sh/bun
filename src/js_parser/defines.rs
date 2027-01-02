//! What `--define` and `--drop` match, and the globals that are known to have no side effects.
//! `bun_bundler::defines` fills the table and `visit/visit_define.rs` applies it.

use crate::defines_table;
use crate::lexer::{self, Lexer, T};
use bun_alloc::Arena;
use bun_ast::{E, ExprData, Log, Source, StoreRef};
use bun_collections::StringHashMap;
use bun_core::strings;
use bun_sort::SharedSort;

/// The names in "a.b.c"
pub type Parts = Box<[Box<[u8]>]>;

/// The nodes are immutable and outlive the table, which threads share.
#[derive(Clone)]
pub enum DefineExpr {
    /// A primitive literal
    Constant(ExprData),
    /// A name or a property chain, which can start with "this" or "import.meta"
    Parts(Parts),
    /// An object or an array. esbuild shares one, but the text of a function has to work without the rest of the bundle.
    Injected(ExprData),
}

bitflags::bitflags! {
    #[derive(Clone, Copy, Default)]
    pub struct DefineFlags: u8 {
        /// Reading this has no side effects.
        const CAN_BE_REMOVED_IF_UNUSED = 1 << 0;
        /// Calling this has no side effects, other than converting its arguments to strings.
        const CALL_CAN_BE_UNWRAPPED_IF_TO_STRING_SAFE = 1 << 1;
        /// Set by `--drop`.
        const METHOD_CALLS_MUST_BE_REPLACED_WITH_UNDEFINED = 1 << 2;
        /// "a.b" matches, but "a['b']" and "a?.b" do not. Bun inlines environment variables that no
        /// `--define` names, and programs use those forms to read them at run time.
        const ONLY_MATCHES_PLAIN_DOT = 1 << 3;
        /// Set by `insert_in_specifiers`.
        const ONLY_IN_SPECIFIERS = 1 << 4;
    }
}

#[derive(Clone, Default)]
pub struct DefineData {
    pub expr: Option<DefineExpr>,
    pub flags: DefineFlags,
}

impl DefineData {
    pub const fn init(expr: DefineExpr) -> DefineData {
        DefineData {
            expr: Some(expr),
            flags: DefineFlags::empty(),
        }
    }

    pub const fn init_flags(flags: DefineFlags) -> DefineData {
        DefineData { expr: None, flags }
    }

    pub const fn init_constant(value: ExprData) -> DefineData {
        Self::init(DefineExpr::Constant(value))
    }

    pub const fn init_boolean(value: bool) -> DefineData {
        Self::init_constant(ExprData::EBoolean(E::Boolean { value }))
    }

    pub fn init_static_string(value: &'static E::EString) -> DefineData {
        Self::init_constant(ExprData::EString(StoreRef::from_static(value)))
    }
}

#[derive(Clone)]
pub struct DotDefine {
    pub parts: Parts,
    pub data: DefineData,
}

#[derive(Clone, Default)]
pub struct Define {
    identifiers: StringHashMap<DefineData>,
    /// By the last part
    dots: StringHashMap<Vec<DotDefine>>,
    /// Which `DotFilter::bit`s the keys of `dots` set. The visitor asks
    /// about every property access; nearly all miss, and this says so
    /// without hashing the name.
    dots_filter: DotFilter,
    pub(crate) has_non_ascii_dot: bool,
    pub drop_debugger: bool,
    /// Reading a key of `import.meta.env`, which browsers do not have, results in `undefined` instead of an error.
    pub allows_missing_import_meta_env: bool,
    /// See `use_static_tier_mode`.
    pub(crate) has_static_tier_mode: bool,
    pub(crate) has_specifier_defines: bool,
    /// The environment variables whose values are in the table. `user_hash` has them with their values.
    pub inlined_variables: Vec<Box<[u8]>>,
    /// Only a build has any, so `user_hash` leaves them out.
    pub drop_labels: Box<[Box<[u8]>]>,
    /// What `--loader` maps to data or code. See `Loader::is_ignored_by_re_export_of`.
    pub parsed_extensions: Vec<Box<[u8]>>,
    /// `hash_user_inputs` of this table's inputs, for the runtime transpiler cache key.
    pub user_hash: Option<u64>,
}

#[derive(Clone)]
struct DotFilter([u64; 64]);

impl Default for DotFilter {
    fn default() -> Self {
        DotFilter([0; 64])
    }
}

impl DotFilter {
    #[inline]
    fn bit(name: &[u8]) -> usize {
        let (first, last) = match name {
            [] => (0, 0),
            [first, .., last] | [first @ last] => (*first as usize, *last as usize),
        };
        (name.len().wrapping_mul(131) ^ first.wrapping_mul(31) ^ last.wrapping_mul(7)) & 4095
    }

    #[inline]
    fn insert(&mut self, name: &[u8]) {
        let bit = Self::bit(name);
        self.0[bit / 64] |= 1 << (bit % 64);
    }

    #[inline]
    fn may_contain(&self, name: &[u8]) -> bool {
        let bit = Self::bit(name);
        self.0[bit / 64] & (1 << (bit % 64)) != 0
    }
}

impl Define {
    /// A table with only the globals that are known to have no side effects.
    pub fn with_pure_globals(omit_unused_global_calls: bool) -> Box<Define> {
        let mut define = Box::<Define>::default();
        define.dots.reserve(124);

        let mut flags = DefineFlags::CAN_BE_REMOVED_IF_UNUSED;
        for global in defines_table::GLOBAL_NO_SIDE_EFFECT_PROPERTY_ACCESSES {
            define.insert(global, DefineData::init_flags(flags));
        }
        if omit_unused_global_calls {
            flags |= DefineFlags::CALL_CAN_BE_UNWRAPPED_IF_TO_STRING_SAFE;
        }
        for global in defines_table::GLOBAL_NO_SIDE_EFFECT_FUNCTION_CALLS_SAFE_FOR_TO_STRING {
            define.insert(global, DefineData::init_flags(flags));
        }
        define
    }

    /// The dot defines whose last part is `name` (`NODE_ENV` for
    /// `process.env.NODE_ENV`).
    #[inline]
    pub(crate) fn dots_for(&self, name: &[u8]) -> &[DotDefine] {
        if !self.dots_filter.may_contain(name) {
            return &[];
        }
        self.dots.get(name).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn for_identifier(&self, name: &[u8]) -> Option<&DefineData> {
        (self.identifiers.get(name))
            .or_else(|| defines_table::lookup_pure_global_identifier(name).map(|it| it.value()))
    }

    pub fn get(&self, key: &[&[u8]]) -> Option<&DefineData> {
        match key {
            [name] => self.identifiers.get(*name),
            _ => (self.dots_for(key.last()?).iter())
                .find(|define| are_parts_equal(&define.parts, key))
                .map(|define| &define.data),
        }
    }

    pub fn only_match_plain_dot(&mut self, key: &[&[u8]]) {
        if let Some(mut data) = self.get(key).cloned() {
            data.flags |= DefineFlags::ONLY_MATCHES_PLAIN_DOT;
            self.insert(key, data);
        }
    }

    /// For packages/bun-static, which gives a default to the forms of `process.env.NODE_ENV` that the mode does not replace.
    #[cold]
    pub fn use_static_tier_mode(&mut self) {
        self.has_static_tier_mode = true;
        let path = |name: &[u8]| -> Parts {
            ([&b"process"[..], b"env", name].into_iter().map(Box::from)).collect()
        };
        // The first define that matches counts.
        if let Some(defines) = self.dots.get_mut(&b"NODE_ENV"[..]) {
            defines.push(DotDefine {
                parts: path(b"NODE_ENV"),
                data: DefineData::init(DefineExpr::Parts(path(b"NODE_ENV__or_as_production"))),
            });
        }
    }

    /// Every key with its data, in no particular order
    pub fn iter(&self) -> impl Iterator<Item = (Vec<&[u8]>, &DefineData)> {
        let identifiers = (self.identifiers.iter()).map(|(name, data)| (vec![&**name], data));
        let dots = (self.dots.values().flatten())
            .map(|dot| (dot.parts.iter().map(|part| &**part).collect(), &dot.data));
        identifiers.chain(dots)
    }

    /// The values that are a single name
    pub(crate) fn aliased_names(&self) -> impl Iterator<Item = &[u8]> {
        let dots = self.dots.values().flatten().map(|dot| &dot.data);
        (self.identifiers.values().chain(dots)).filter_map(|data| match &data.expr {
            Some(DefineExpr::Parts(parts)) if let [name] = &**parts => Some(&**name),
            _ => None,
        })
    }

    /// Replaces what `key` was defined as, but a known global stays free of side effects.
    pub fn insert(&mut self, key: &[&[u8]], mut data: DefineData) {
        let tail = match *key {
            [] => return,
            [name] => return self.identifiers.put_assume_capacity(name, data),
            [.., tail] => tail,
        };
        self.dots_filter.insert(tail);
        self.has_non_ascii_dot |= !tail.is_ascii();
        let parts = key.iter().map(|&part| Box::from(part)).collect();
        let Some(defines) = self.dots.get_mut(tail) else {
            return (self.dots).put_assume_capacity(tail, vec![DotDefine { parts, data }]);
        };
        match defines.iter_mut().find(|old| old.parts == parts) {
            Some(old) => {
                data.flags |= old.data.flags & DefineFlags::CAN_BE_REMOVED_IF_UNUSED;
                old.data = data;
            }
            None => defines.push(DotDefine { parts, data }),
        }
    }

    /// Like `insert`, but `key` is only replaced in the path of a `require()`, `require.resolve()`
    /// or `import()`. A condition that chooses between paths keeps it, so each path gets an import record.
    pub fn insert_in_specifiers(&mut self, key: &[&[u8]], mut data: DefineData) {
        self.has_specifier_defines = true;
        data.flags |= DefineFlags::ONLY_IN_SPECIFIERS;
        self.insert(key, data);
    }

    /// Order-independent, length-prefixed hash of the three inputs. `None` when all are empty.
    pub fn hash_user_inputs<'i>(
        defines: impl IntoIterator<Item = (&'i [u8], &'i [u8])>,
        env_defines: impl IntoIterator<Item = (&'i [u8], &'i [u8])>,
        drop: impl IntoIterator<Item = &'i [u8]>,
    ) -> Option<u64> {
        let mut defines: Vec<(&[u8], &[u8])> = defines.into_iter().collect();
        let mut env_defines: Vec<(&[u8], &[u8])> = env_defines.into_iter().collect();
        let mut drop: Vec<&[u8]> = drop.into_iter().filter(|item| !item.is_empty()).collect();
        if defines.is_empty() && env_defines.is_empty() && drop.is_empty() {
            return None;
        }
        defines.shared_sort();
        env_defines.shared_sort();
        drop.shared_sort();
        drop.dedup();

        let mut hasher = bun_wyhash::Wyhash::init(0);
        let mut update = |bytes: &[u8]| {
            hasher.update(&(bytes.len() as u64).to_le_bytes());
            hasher.update(bytes);
        };
        // Separate sections: an env pair overrides a user pair.
        for pairs in [defines, env_defines] {
            update(&(pairs.len() as u64).to_le_bytes());
            for (key, value) in pairs {
                update(key);
                update(value);
            }
        }
        update(&(drop.len() as u64).to_le_bytes());
        for item in drop {
            update(item);
        }
        Some(hasher.final_())
    }
}

pub fn are_parts_equal(a: &[Box<[u8]>], b: &[&[u8]]) -> bool {
    a.iter().map(|part| &**part).eq(b.iter().copied())
}

#[optimize(size)]
fn split_identifiers(text: &[u8]) -> Option<Parts> {
    strings::split(text, b".")
        .map(|part| lexer::is_identifier(part).then(|| Box::from(part)))
        .collect()
}

/// `None` unless `parse` consumes all of `text` without an error.
fn lex<R>(text: &[u8], parse: impl FnOnce(&mut Lexer<'_, '_>) -> Option<R>) -> Option<R> {
    let (log, arena) = (Log::init(), Arena::new());
    let source = Source::init_path_string("", text);
    let mut lexer = Lexer::init_without_reading(&log, &source, &arena);
    lexer.step();
    lexer.next().ok()?;
    parse(&mut lexer).filter(|_| lexer.token == T::TEndOfFile && !log.has_errors())
}

/// The names in "a.b['c-d']"
#[optimize(size)]
pub fn parse_global_name(text: &[u8]) -> Option<Parts> {
    fn name(lexer: &mut Lexer<'_, '_>) -> Option<Box<[u8]>> {
        let name = (lexer.is_identifier_or_keyword()).then(|| Box::from(lexer.identifier));
        lexer.next().ok().and(name)
    }

    split_identifiers(text).or_else(|| {
        lex(text, |lexer| {
            let mut parts = vec![name(lexer)?];
            while let token @ (T::TDot | T::TOpenBracket) = lexer.token {
                lexer.next().ok()?;
                if token == T::TDot {
                    parts.push(name(lexer)?);
                } else if lexer.token == T::TStringLiteral {
                    parts.push(Box::from(lexer.to_e_string().ok()?.slice(lexer.arena)));
                    lexer.next().ok()?;
                    lexer.expect(T::TCloseBracket).ok()?;
                } else {
                    return None;
                }
            }
            Some(parts.into())
        })
    })
}

/// The values that are JavaScript but not JSON: a property chain or a bigint.
pub fn parse_non_json_define_expr(text: &[u8], arena: &Arena) -> Option<DefineExpr> {
    if let [b'0'..=b'9', .., b'n'] = text {
        return lex(text, |lexer| {
            let value = E::Str::new(arena.alloc_slice_copy(lexer.identifier));
            lexer.expect(T::TBigIntegerLiteral).ok()?;
            let value = StoreRef::from_bump(arena.alloc(E::BigInt { value }));
            Some(DefineExpr::Constant(ExprData::EBigInt(value)))
        });
    }

    // Don't allow most keywords as the identifier
    let parts = split_identifiers(text)?;
    match lexer::keyword(parts.first()?) {
        // Unlike in esbuild, `example.in` and `Main.class` are strings without quotes.
        None if parts.iter().any(|part| lexer::keyword(part).is_some()) => return None,
        None | Some(T::TNull | T::TThis) => {}
        Some(T::TImport) if **parts.get(1)? == *b"meta" => {}
        Some(_) => return None,
    }
    Some(DefineExpr::Parts(parts))
}
