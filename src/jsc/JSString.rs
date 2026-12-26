use core::cell::Cell;
use core::ffi::c_void;
use core::mem::MaybeUninit;

use crate::bindgen::{BufferSource, JsHeap, JsLocal, JsScope, Maybe};
use crate::{JSGlobalObject, JSValue, JsResult};
use bun_alloc::AllocError;
use bun_core::strings::{self, CodeUnits};
use bun_core::vec::BorrowedBuf;
use bun_core::{
    EncodedSlice, RacyBytes, SharedString, StringView, Utf8Bytes, WTFString, WTFStringImplExt as _,
    WTFStringImplStruct,
};

bun_opaque::opaque_handle! {
    /// Opaque JSC `JSString*` cell. Never constructed in Rust; only handled by reference.
    /// A reference keeps the cell alive only from the stack, whatever its lifetime.
    pub struct JSString;
}

unsafe extern "C" {
    /// SAFETY: `owner` is kept alive for as long as the view is used.
    pub(crate) fn JSC__JSString__view<'a>(
        this: &'a JSString,
        global: &JSGlobalObject,
        owner: &mut &'a JSString,
    ) -> StringView<'a>;
    safe fn JSC__JSString__length(this: &JSString) -> usize;
    safe fn JSC__JSString__didDecode(this: &JSString, global: &JSGlobalObject);
    fn JSC__JSString__substringOfResolved(
        this: &JSString,
        global: &JSGlobalObject,
        offset: u32,
        length: u32,
    ) -> JSValue;
    fn JSC__JSString__substringsOfResolved(
        this: &JSString,
        global: &JSGlobalObject,
        ranges: *const [u32; 2],
        count: usize,
        substrings: *mut JSValue,
    );
    fn JSC__JSString__substringMayRetainLargeBase(this: &JSString, length: u32) -> bool;
    fn JSC__JSString__firstCharacters(this: &JSString, characters: *mut u16, capacity: u32);
    safe fn JSC__JSString__addressVersion(this: &JSString) -> u32;
    fn JSC__JSString__leavesOfRope<'a>(
        this: &'a JSString,
        leaves: *mut StringView<'a>,
        capacity: u32,
    ) -> u32;
    safe fn JSC__JSString__singleLatin1Character(global: &JSGlobalObject, character: u8)
    -> JSValue;
    fn JSC__JSString__tryCreateUninitializedLatin1(
        global: &JSGlobalObject,
        length: u32,
        characters: *mut *mut u8,
    ) -> JSValue;
}

/// Where `JSC::JSString` and `JSC::JSRopeString` keep what [`JSString::characters`] reads. bindings.cpp asserts each of these beside `JSC__JSString__substringOfResolved`.
mod layout {
    /// `JSString::m_fiber`: a `StringImpl*`, or the flags of a rope.
    pub(super) const FIBER: usize = 8;
    pub(super) const IS_ROPE: usize = 1;
    pub(super) const IS_SUBSTRING: usize = 2;
    pub(super) const ROPE_LENGTH: usize = 16;
    /// The base of a substring is its second fiber, a pointer in two parts.
    pub(super) const FIBER1_LOWER: usize = 20;
    pub(super) const FIBER1_UPPER: usize = 24;
    /// The offset of a substring is its third fiber: 48 bits that start here.
    pub(super) const FIBER2_LOWER: usize = 26;
}

/// The characters of a string and where they lie in a string that is no rope, so that a part of them can be answered as a substring.
#[derive(Clone, Copy)]
pub(crate) struct Characters<'a> {
    /// The string itself, or the base of a substring. Never a rope. The holder keeps this alive: a substring drops its base when it is resolved.
    pub(crate) owner: &'a JSString,
    /// Where `units` start in `owner`.
    pub(crate) offset: u32,
    pub(crate) units: CodeUnits<'a>,
}

impl JSString {
    /// Counts a new string of 65 to 256 bytes towards the next collection, which it may start.
    #[inline]
    pub fn did_decode(value: JSValue, global: &JSGlobalObject) {
        if let Some(string) = value.as_string() {
            JSC__JSString__didDecode(string, global);
        }
    }

    pub fn to_js(&self) -> JSValue {
        JSValue::from_cell(self)
    }

    #[inline]
    pub fn ensure_still_alive(&self) {
        drop(crate::EnsureStillAlive(self.to_js()));
    }

    /// Throws when resolving a rope runs out of memory.
    #[track_caller]
    pub fn view<'a>(&'a self, global: &JSGlobalObject) -> JsResult<JSStringView<'a>> {
        let mut owner = self;
        // SAFETY: the guard holds `owner`, which roots it while the guard is on the stack.
        let view = crate::call_check_slow(global, || unsafe {
            JSC__JSString__view(self, global, &mut owner)
        })?;
        Ok(JSStringView {
            cell: self,
            owner,
            view,
        })
    }

    pub fn length(&self) -> usize {
        JSC__JSString__length(self)
    }

    #[inline(always)]
    unsafe fn read_at<T: Copy>(&self, offset: usize) -> T {
        // SAFETY: the caller names a field of this cell. `&JSString` covers none of its bytes,
        // so the address goes through an integer, as in `JSValue::js_type`.
        unsafe { ((std::ptr::from_ref(self) as usize + offset) as *const T).read_unaligned() }
    }

    /// The characters of a string that is no rope, read in place.
    #[inline(always)]
    pub(crate) fn flat_characters(&self) -> Option<CodeUnits<'_>> {
        Some(self.flat_impl()?.to_encoded_slice().code_units())
    }

    #[inline(always)]
    pub(crate) fn flat_impl(&self) -> Option<&WTFStringImplStruct> {
        // SAFETY: every JSString has `m_fiber`.
        let fiber: usize = unsafe { self.read_at(layout::FIBER) };
        if fiber & layout::IS_ROPE != 0 {
            return None;
        }
        // SAFETY: the fiber of a string that is no rope is its StringImpl, never null.
        Some(unsafe { &*(fiber as *const WTFStringImplStruct) })
    }

    #[inline(always)]
    pub(crate) fn is_non_substring_rope(&self) -> bool {
        // SAFETY: every JSString has `m_fiber`.
        let fiber: usize = unsafe { self.read_at(layout::FIBER) };
        fiber & layout::IS_ROPE != 0 && fiber & layout::IS_SUBSTRING == 0
    }

    /// The characters, read in place: nothing resolved, nothing thrown. `None` for a rope that is no substring.
    /// The width of a substring's characters is that of its base's storage now: a string that is used as a
    /// property key takes the storage of an equal key, of either width.
    #[inline(always)]
    pub(crate) fn characters(&self) -> Option<Characters<'_>> {
        if let Some(units) = self.flat_characters() {
            return Some(Characters {
                owner: self,
                offset: 0,
                units,
            });
        }
        // SAFETY: every JSString has `m_fiber`.
        let fiber: usize = unsafe { self.read_at(layout::FIBER) };
        if fiber & layout::IS_SUBSTRING == 0 {
            return None;
        }
        // SAFETY: `fiber` says that this cell is a JSRopeString, which has these fields. The
        // base of a substring is a JSString that the substring has kept alive until now.
        let (owner, offset, length) = unsafe {
            let length: u32 = self.read_at(layout::ROPE_LENGTH);
            let lower: u32 = self.read_at(layout::FIBER1_LOWER);
            let upper: u16 = self.read_at(layout::FIBER1_UPPER);
            let offset: u32 = self.read_at(layout::FIBER2_LOWER);
            let owner = &*(((upper as usize) << 32 | lower as usize) as *const JSString);
            (owner, offset, length)
        };
        let range = offset as usize..offset as usize + length as usize;
        let units = owner.flat_characters()?.slice(range);
        Some(Characters {
            // Materializes the pointer, which could otherwise be kept as `upper` and `lower` until `ensure_still_alive`.
            owner: core::hint::black_box(owner),
            offset,
            units,
        })
    }

    /// The first `N` characters, and 0 for those it does not have.
    #[cold]
    pub(crate) fn first_characters<const N: usize>(&self) -> [u16; N] {
        let mut characters = [0; N];
        // SAFETY: at most `N` of them are written.
        unsafe { JSC__JSString__firstCharacters(self, characters.as_mut_ptr(), N as u32) };
        characters
    }

    /// The UTF-8 of a long rope of a few pieces, which stays unresolved. `None` for any other string, or without memory for it.
    /// `None` too for an ASCII rope that was asked for not long ago: whoever resolves it can share the string from then on.
    pub fn rope_to_utf8(&self, global: &JSGlobalObject) -> Option<Vec<u8>> {
        // It takes no longer to resolve a shorter one.
        if self.length() < 16 * 1024 {
            return None;
        }
        let mut leaves: [StringView<'_>; 8] = [const { StringView::EMPTY }; 8];
        // SAFETY: at most `leaves.len()` of them are written.
        let count =
            unsafe { JSC__JSString__leavesOfRope(self, leaves.as_mut_ptr(), leaves.len() as u32) };
        // Nothing here runs JS or allocates a cell, so the pieces stay where they are.
        let leaves = leaves.get(..count as usize).filter(|it| !it.is_empty())?;
        let is_ascii = |leaf: &StringView<'_>| {
            leaf.is_8bit() && bun_core::strings::is_all_ascii(leaf.latin1())
        };
        let last_ropes = &global.bun_vm().rare_data().last_ropes;
        if last_ropes.remember(self) && leaves.iter().all(is_ascii) {
            return None;
        }
        bun_core::strings::try_concat_to_utf8(leaves)
    }

    /// Of one string since the last collection, and of no other.
    pub(crate) fn address_and_version(&self) -> (usize, u32) {
        (
            std::ptr::from_ref(self).addr(),
            JSC__JSString__addressVersion(self),
        )
    }

    /// Whether a short substring of `length` characters could keep a much larger string alive. `self` is not a rope.
    #[inline(always)]
    pub(crate) unsafe fn substring_may_retain_large_base(&self, length: u32) -> bool {
        // SAFETY: the caller's.
        unsafe { JSC__JSString__substringMayRetainLargeBase(self, length) }
    }

    /// `length` characters of this string from `offset` on.
    #[inline(always)]
    pub(crate) unsafe fn substring_of_resolved(
        &self,
        global: &JSGlobalObject,
        offset: u32,
        length: u32,
    ) -> JSValue {
        // SAFETY: the caller's.
        unsafe { JSC__JSString__substringOfResolved(self, global, offset, length) }
    }

    /// As [`substring_of_resolved`](Self::substring_of_resolved), several with one call.
    #[inline(always)]
    pub(crate) unsafe fn substrings_of_resolved<const N: usize>(
        &self,
        global: &JSGlobalObject,
        ranges: &[[u32; 2]; N],
    ) -> [JSValue; N] {
        let mut substrings = [JSValue::ZERO; N];
        // SAFETY: `N` ranges are read and `N` values written.
        unsafe {
            JSC__JSString__substringsOfResolved(
                self,
                global,
                ranges.as_ptr(),
                N,
                substrings.as_mut_ptr(),
            )
        };
        // SAFETY: an element of a local array. One by one, as they were written: a wider load would wait for the stores.
        core::array::from_fn(|index| unsafe { (&raw const substrings[index]).read_volatile() })
    }

    /// `JSString::MaxLength`.
    pub const MAX_LENGTH: usize = i32::MAX as usize;

    /// The string of one 8-bit character, which every VM already has.
    #[inline]
    pub(crate) fn single_latin1_character(global: &JSGlobalObject, character: u8) -> JSValue {
        JSC__JSString__singleLatin1Character(global, character)
    }

    /// A new 8-bit string of `length` characters (2 to [`JSString::MAX_LENGTH`]), `None` when they cannot be allocated. SAFETY: `fill` writes all of them.
    #[inline(always)]
    pub(crate) unsafe fn try_create_latin1_with(
        global: &JSGlobalObject,
        length: usize,
        fill: impl FnOnce(*mut u8),
    ) -> Option<JSValue> {
        assert!(length >= 2 && length <= Self::MAX_LENGTH);
        let mut characters = core::ptr::null_mut();
        // SAFETY: `characters` receives the address of `length` bytes that the new string owns.
        let string = unsafe {
            JSC__JSString__tryCreateUninitializedLatin1(global, length as u32, &raw mut characters)
        };
        if string.is_empty() {
            return None;
        }
        fill(characters);
        Some(string)
    }
}

/// The `StringImpl` of a JS string.
pub struct ResolvedString<'h, 'a> {
    owner: JsLocal<'a, JSString>,
    string: &'h WTFStringImplStruct,
}

impl core::ops::Deref for ResolvedString<'_, '_> {
    type Target = WTFStringImplStruct;
    #[inline]
    fn deref(&self) -> &WTFStringImplStruct {
        self.string
    }
}

impl Drop for ResolvedString<'_, '_> {
    #[inline]
    fn drop(&mut self) {
        self.owner.keep_alive();
    }
}

/// How a string's characters are stored.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TextEncoding {
    Utf16,
    Latin1,
}

/// Latin-1, or UTF-16 at any alignment.
#[derive(Clone, Copy)]
pub struct RacyText<'t> {
    pub bytes: RacyBytes<'t>,
    pub encoding: TextEncoding,
}

unsafe extern "C" {
    fn JSC__JSString__tryGetValueImpl<'h>(
        string: JsLocal<'_, JSString>,
    ) -> Option<&'h WTFStringImplStruct>;
    safe fn JSC__JSString__resolve<'h>(
        string: JsLocal<'_, JSString>,
        heap: &'h JsHeap<'_>,
    ) -> Option<&'h WTFStringImplStruct>;
    safe fn WTFStringImpl__shareInPlace(
        string: &WTFStringImplStruct,
        heap: &JsHeap<'_>,
    ) -> Option<SharedString>;
    safe fn JSC__JSString__isEmpty(string: JsLocal<'_, JSString>) -> bool;
    safe fn JSC__JSString__addressOfAtom(string: JsLocal<'_, JSAtomString>) -> usize;
    safe fn JSC__JSValue__callStringConstructor<'a>(
        value: JsLocal<'a>,
        global: &JSGlobalObject,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSValue__toResolvedString<'a>(
        value: JsLocal<'a>,
        global: &JSGlobalObject,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSValue__toAtomString<'a>(
        value: JsLocal<'a>,
        global: &JSGlobalObject,
    ) -> Maybe<'a, JSAtomString>;
    safe fn JSC__JSValue__toUSVString<'a>(
        value: JsLocal<'a>,
        global: &JSGlobalObject,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSString__ownsItsCharacters(string: JsLocal<'_, JSString>) -> bool;
    fn JSC__JSString__createByCopying<'a>(
        heap: &JsHeap<'a>,
        characters: *const u8,
        byte_length: usize,
        is_8bit: bool,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSString__adoptShared<'a>(
        heap: &JsHeap<'a>,
        string: SharedString,
    ) -> JsLocal<'a, JSString>;
    safe fn JSC__JSString__adopt<'a>(heap: &JsHeap<'a>, string: WTFString)
    -> JsLocal<'a, JSString>;
    safe fn JSC__JSString__createSharing<'a>(
        heap: &JsHeap<'a>,
        string: &WTFStringImplStruct,
    ) -> JsLocal<'a, JSString>;
    safe fn JSC__JSString__createFromCodeUnit<'a>(
        heap: &JsHeap<'a>,
        unit: u16,
    ) -> JsLocal<'a, JSString>;
    safe fn JSC__JSString__cachedFor<'a>(
        heap: &JsHeap<'a>,
        string: &WTFStringImplStruct,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSString__cache<'a>(heap: &JsHeap<'a>, string: JsLocal<'a, JSString>);
    safe fn JSC__JSString__concat<'a>(
        heap: &JsHeap<'a>,
        first: JsLocal<'a, JSString>,
        second: JsLocal<'a, JSString>,
        third: JsLocal<'a, JSString>,
    ) -> Maybe<'a, JSString>;
    safe fn JSC__JSString__toInt32(string: JsLocal<'_, JSString>, heap: &JsHeap<'_>) -> i32;
    safe fn JSC__JSValue__toStringImpl(
        value: JsLocal<'_>,
        global: &JSGlobalObject,
    ) -> Option<WTFString>;
    safe fn JSC__Identifier__latin1AtomFor(
        heap: &JsHeap<'_>,
        string: &WTFStringImplStruct,
    ) -> Option<WTFString>;
}

impl<'a> JsLocal<'a, JSString> {
    /// `None` for a rope.
    #[inline]
    pub fn resolved<'h>(self, _: &'h JsHeap<'a>) -> Option<ResolvedString<'h, 'a>> {
        // SAFETY: the result holds `self`. What `self` lets go of without JavaScript is kept while the stack has `self`.
        let string = unsafe { JSC__JSString__tryGetValueImpl(self) }?;
        Some(ResolvedString {
            owner: self,
            string,
        })
    }

    /// It fails for a rope when there is no memory.
    #[inline]
    pub fn resolve<'h>(self, heap: &'h JsHeap<'a>) -> JsResult<ResolvedString<'h, 'a>> {
        self.resolved(heap)
            .map_or_else(|| self.resolve_rope(heap), Ok)
    }

    #[cold]
    fn resolve_rope<'h>(self, heap: &'h JsHeap<'a>) -> JsResult<ResolvedString<'h, 'a>> {
        let string = heap.null_is_throw(|| JSC__JSString__resolve(self, heap))?;
        Ok(ResolvedString {
            owner: self,
            string,
        })
    }

    #[inline]
    pub fn is_empty(self) -> bool {
        JSC__JSString__isEmpty(self)
    }

    /// The characters of a rope of ASCII, which stays unresolved. `None` for any other string.
    #[inline]
    pub fn ascii_rope_to_uint8_array(
        self,
        heap: &JsHeap<'a>,
    ) -> JsResult<Option<JsLocal<'a, BufferSource>>> {
        let length = JSC__JSString__lengthIfLatin1Rope(self) as usize;
        if length == 0 {
            return Ok(None);
        }
        // SAFETY: the pieces of a rope cover its length, so all bytes are written unless the copier stops.
        let (array, to) = unsafe { heap.allocate_uint8_array(length)? };
        let mut copier = AsciiCopier {
            data: core::ptr::null_mut(),
            stop: false,
            append8: AsciiCopier::refuse_whole,
            append16: AsciiCopier::refuse_whole,
            write8: AsciiCopier::copy,
            write16: AsciiCopier::refuse,
            to,
        };
        JSC__JSString__iterate(self, &mut copier);
        Ok((!copier.stop).then_some(array))
    }

    /// `string | 0`
    pub fn to_int32(self, heap: &JsHeap<'a>) -> JsResult<i32> {
        heap.unless_thrown(|| JSC__JSString__toInt32(self, heap))
    }

    /// False for a rope.
    pub fn eq_ascii(self, heap: &JsHeap<'a>, ascii: &[u8]) -> bool {
        self.resolved(heap).is_some_and(|it| {
            if it.is_8bit() {
                it.latin1_slice() == ascii
            } else {
                bun_core::strings::eql_comptime_utf16(it.utf16_slice(), ascii)
            }
        })
    }

    /// Neither a rope nor a part of another string.
    #[inline]
    pub fn owns_its_characters(self) -> bool {
        JSC__JSString__ownsItsCharacters(self)
    }
}

/// Marks a [`JsLocal`] that is a string with the characters of an atom, which it keeps.
pub enum JSAtomString {}

impl<'a> JsLocal<'a, JSAtomString> {
    /// The same for two strings exactly if their characters are, while either is alive.
    #[inline]
    pub fn atom(self) -> usize {
        JSC__JSString__addressOfAtom(self)
    }

    /// What is at [`atom`](Self::atom), to keep.
    #[inline]
    pub fn to_atom(self) -> WTFString {
        // SAFETY: `self` holds a ref on it.
        unsafe { WTFString::clone_from_raw(self.atom() as *mut WTFStringImplStruct) }
    }
}

impl<'a> JsLocal<'a> {
    /// `ToString`. The result is no rope.
    pub fn to_string(self, cx: &mut JsScope<'a>) -> JsResult<JsLocal<'a, JSString>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSValue__toResolvedString(self, global).get()
        })
    }

    /// As [`to_string`](Self::to_string), without a cell for the result.
    #[inline]
    pub fn to_wtf_string(self, cx: &mut JsScope<'a>) -> JsResult<WTFString> {
        if let Some(string) = self.as_string().and_then(|it| it.resolved(&cx.heap)) {
            return Ok(WTFString::from(&*string));
        }
        let global = cx.global();
        crate::call_null_is_throw(global, || JSC__JSValue__toStringImpl(self, global))
    }

    /// `USVString` of WebIDL.
    pub fn to_usv_string(self, cx: &mut JsScope<'a>) -> JsResult<JsLocal<'a, JSString>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || JSC__JSValue__toUSVString(self, global).get())
    }

    /// `String(self)`, which describes a symbol.
    pub fn call_string_constructor(self, cx: &mut JsScope<'a>) -> JsResult<JsLocal<'a, JSString>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || {
            JSC__JSValue__callStringConstructor(self, global).get()
        })
    }

    pub fn to_atom_string(self, cx: &mut JsScope<'a>) -> JsResult<JsLocal<'a, JSAtomString>> {
        let global = cx.global();
        crate::call_null_is_throw(global, || JSC__JSValue__toAtomString(self, global).get())
    }
}

impl<'a> JsHeap<'a> {
    #[inline]
    pub fn copy_text(&self, text: RacyText<'_>) -> JsResult<JsLocal<'a, JSString>> {
        let (start, length) = (text.bytes.as_ptr(), text.bytes.len());
        // SAFETY: C++ only copies them.
        self.empty_is_throw(|| unsafe {
            JSC__JSString__createByCopying(
                self,
                start,
                length,
                text.encoding == TextEncoding::Latin1,
            )
        })
    }

    /// `None` if another thread has to get a copy.
    #[inline]
    pub fn share_string_in_place(&self, string: &WTFStringImplStruct) -> Option<SharedString> {
        WTFStringImpl__shareInPlace(string, self)
    }

    /// `None` if there is no memory for a copy.
    #[inline]
    pub fn try_share_string(&self, string: &WTFStringImplStruct) -> Option<SharedString> {
        (self.share_string_in_place(string)).or_else(|| SharedString::try_copy(string))
    }

    #[inline]
    pub fn adopt_shared_string(&self, string: SharedString) -> JsLocal<'a, JSString> {
        JSC__JSString__adoptShared(self, string)
    }

    #[inline]
    pub fn adopt_string(&self, string: WTFString) -> JsLocal<'a, JSString> {
        JSC__JSString__adopt(self, string)
    }

    #[inline]
    pub fn create_atom_string(&self, text: EncodedSlice<'_>) -> JsLocal<'a, JSAtomString> {
        JSC__JSString__createAtom(self, &text)
    }

    /// `first + second + third`, which copies no characters.
    pub fn concat_strings(
        &self,
        [first, second, third]: [JsLocal<'a, JSString>; 3],
    ) -> JsResult<JsLocal<'a, JSString>> {
        self.empty_is_throw(|| JSC__JSString__concat(self, first, second, third))
    }

    /// It allocates nothing, so `string` can be in a cell that is borrowed.
    #[inline]
    pub fn prepare_string(&self, string: &WTFStringImplStruct) -> PreparedString<'a> {
        if string.length() > 1 {
            return PreparedString::ToCreate(string.into());
        }
        self.prepare_short_string(string)
    }

    /// As `JSC::jsStringWithCache`: the last JS string that it made is used again for the same string.
    #[inline]
    pub fn prepare_string_with_cache(&self, string: &WTFStringImplStruct) -> PreparedString<'a> {
        if string.length() > 1 {
            let cached = JSC__JSString__cachedFor(self, string).get();
            return cached.map_or_else(
                || PreparedString::ToCache(string.into()),
                PreparedString::Exists,
            );
        }
        self.prepare_short_string(string)
    }

    #[inline]
    fn prepare_short_string(&self, string: &WTFStringImplStruct) -> PreparedString<'a> {
        match string.length() {
            0 => PreparedString::Exists(self.empty_string()),
            _ if string.is_8bit() => {
                PreparedString::Exists(self.create_latin1_string(&string.latin1_slice()[..1]))
            }
            _ => PreparedString::CodeUnit(string.utf16_slice()[0]),
        }
    }

    /// As [`prepare_string_with_cache`](Self::prepare_string_with_cache), in one step.
    #[inline]
    pub fn create_string_with_cache(&self, string: &WTFStringImplStruct) -> JsLocal<'a, JSString> {
        if string.length() > 1 {
            let cached = JSC__JSString__cachedFor(self, string).get();
            return cached.unwrap_or_else(|| {
                let created = JSC__JSString__createSharing(self, string);
                JSC__JSString__cache(self, created);
                created
            });
        }
        self.prepare_short_string(string).finish(self)
    }

    /// `cell` can be used while this allocates.
    #[inline]
    pub fn create_string_of(&self, cell: &StringCell) -> Option<JsLocal<'a, JSString>> {
        self.create_string_of_with(cell, |it| JSC__JSString__createSharing(self, it))
    }

    #[inline]
    pub fn create_string_with_cache_of(&self, cell: &StringCell) -> Option<JsLocal<'a, JSString>> {
        self.create_string_of_with(cell, |it| self.create_string_with_cache(it))
    }

    /// `create` gets a string of two units or more, and refs it before it allocates.
    #[inline]
    fn create_string_of_with(
        &self,
        cell: &StringCell,
        create: impl FnOnce(&WTFStringImplStruct) -> JsLocal<'a, JSString>,
    ) -> Option<JsLocal<'a, JSString>> {
        // SAFETY: a `Cell` lends no reference that this could alias. It keeps the string alive until something
        // allocates, and by then `string` is either not used any more or has another ref.
        let string = unsafe { &*cell.as_ptr() }.as_deref()?;
        if string.length() > 1 {
            return Some(create(string));
        }
        Some(self.prepare_short_string(string).finish(self))
    }

    /// As [`prepare_string`](Self::prepare_string), for a copy of Latin-1 or UTF-16.
    #[inline]
    pub fn prepare_copy(&self, text: EncodedSlice<'_>) -> Result<PreparedString<'a>, AllocError> {
        match text.code_units() {
            CodeUnits::U8(short @ ([] | [_])) => {
                Ok(PreparedString::Exists(self.create_latin1_string(short)))
            }
            _ => WTFString::try_copy(text).map(PreparedString::ToCreate),
        }
    }

    /// The atom for a 16-bit string that could be an 8-bit one.
    pub fn latin1_atom_for(&self, string: &WTFStringImplStruct) -> Option<WTFString> {
        JSC__Identifier__latin1AtomFor(self, string)
    }
}

type StringCell = Cell<Option<WTFString>>;

/// All that it takes to make a JS string.
pub enum PreparedString<'a> {
    Exists(JsLocal<'a, JSString>),
    CodeUnit(u16),
    ToCreate(WTFString),
    ToCache(WTFString),
}

impl<'a> PreparedString<'a> {
    #[inline]
    pub fn finish(self, heap: &JsHeap<'a>) -> JsLocal<'a, JSString> {
        match self {
            Self::Exists(existing) => existing,
            Self::CodeUnit(unit) => JSC__JSString__createFromCodeUnit(heap, unit),
            Self::ToCreate(string) => heap.adopt_string(string),
            Self::ToCache(string) => {
                let string = heap.adopt_string(string);
                JSC__JSString__cache(heap, string);
                string
            }
        }
    }
}

/// A JSString's characters, borrowed via `JSString::view` (a substring rope
/// is viewed in place, not flattened). Keeps the cell observable to the GC's
/// conservative stack scan until dropped (the Rust counterpart of
/// `GCOwnedDataScope`), so a string `toString()` just created cannot be
/// collected while its characters are in use.
pub struct JSStringView<'a> {
    pub(crate) cell: &'a JSString,
    /// The cell that owns the characters. It's the base string when `cell` is a substring rope.
    pub(crate) owner: &'a JSString,
    pub(crate) view: StringView<'a>,
}

impl JSStringView<'_> {
    /// UTF-8 bytes; borrows when 8-bit ASCII, allocates otherwise. Never refs.
    #[inline]
    pub fn to_utf8(&self) -> Utf8Bytes<'_> {
        self.view.to_utf8()
    }
}

impl core::ops::Deref for JSStringView<'_> {
    type Target = bun_core::String;

    #[inline]
    fn deref(&self) -> &bun_core::String {
        &self.view
    }
}

impl core::fmt::Display for JSStringView<'_> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        core::fmt::Display::fmt(&*self.view, f)
    }
}

impl Drop for JSStringView<'_> {
    #[inline]
    fn drop(&mut self) {
        self.cell.ensure_still_alive();
        self.owner.ensure_still_alive();
    }
}

/// A `jsstring_iterator`, and what its functions write to.
#[repr(C)]
struct AsciiCopier<'t> {
    data: *mut c_void,
    stop: bool,
    append8: extern "C" fn(&mut Self, *const c_void, u32),
    append16: extern "C" fn(&mut Self, *const c_void, u32),
    write8: unsafe extern "C" fn(&mut Self, *const u8, u32, u32),
    write16: extern "C" fn(&mut Self, *const c_void, u32, u32),
    to: &'t mut [MaybeUninit<u8>],
}

impl AsciiCopier<'_> {
    /// SAFETY: there are `length` characters at `piece`.
    unsafe extern "C" fn copy(&mut self, piece: *const u8, length: u32, offset: u32) {
        // SAFETY: forwarded.
        let piece = unsafe { core::slice::from_raw_parts(piece, length as usize) };
        let mut to = BorrowedBuf::from(&mut self.to[offset as usize..][..piece.len()]);
        if strings::copy_ascii_prefix(to.unfilled(), piece) != piece.len() {
            self.stop = true;
        }
    }

    extern "C" fn refuse(&mut self, _: *const c_void, _: u32, _: u32) {
        self.stop = true;
    }

    extern "C" fn refuse_whole(&mut self, _: *const c_void, _: u32) {
        self.stop = true;
    }
}

unsafe extern "C" {
    safe fn JSC__JSString__createAtom<'a>(
        heap: &JsHeap<'a>,
        text: &EncodedSlice<'_>,
    ) -> JsLocal<'a, JSAtomString>;
    /// 0 for any other string.
    safe fn JSC__JSString__lengthIfLatin1Rope(string: JsLocal<'_, JSString>) -> u32;
    #[expect(improper_ctypes, reason = "C++ does not see `to`")]
    safe fn JSC__JSString__iterate(string: JsLocal<'_, JSString>, copier: &mut AsciiCopier<'_>);
}
