use core::ffi::{CStr, c_void};
use core::fmt::Arguments;

use crate::EncodedSliceJsc as _;
use crate::Error as JscError;
use crate::ErrorCode as NodeErrorCode;
use crate::StringJsc as _;
use crate::bindgen::{Callable, Error, JsHeap, JsLocal, JsScope, Maybe};
use crate::bun_string_jsc::{ErrorKind, error_instance};
use crate::error_code::ErrorBuilder;
use crate::virtual_machine::VirtualMachine;
use crate::{
    CommonStrings, DOMExceptionCode, ErrorableString, JSObject, JSValue, JsError, JsResult,
    MAX_SAFE_INTEGER, MIN_SAFE_INTEGER, VM,
};
use bun_core::{CStrRef, EncodedSlice};

use bun_core::{Output, fmt as bun_fmt};
use bun_core::{String as BunString, StringView};

// ──────────────────────────────────────────────────────────────────────────────
// Opaque FFI handle (Nomicon pattern; !Send + !Sync + !Unpin).
//
// `UnsafeCell` opts the (zero) bytes out of the noalias/readonly guarantee so
// `&JSGlobalObject → *mut JSGlobalObject` (and any C++ write behind it) is
// sound under Stacked Borrows. Rust never reads or writes these bytes
// directly; all access is via FFI.
// ──────────────────────────────────────────────────────────────────────────────
bun_opaque::opaque_handle! { pub struct JSGlobalObject; }

/// VM-lifetime handle to a `JSGlobalObject`, stored as a raw pointer.
///
/// Replaces the `&'static`-lifetime `JSGlobalObject` borrows scattered across
/// heap structs. `'static` was a lie — the global lives as long as its
/// `VirtualMachine`, not the process — and the lie forced every constructor to
/// erase a short-lived `&JSGlobalObject` to `'static`. `GlobalRef`
/// centralises that one `unsafe` inside [`Deref`] (the global outlives any
/// struct that holds a `GlobalRef`; see `LIFETIMES.tsv` JSC_BORROW), and the
/// `From<&JSGlobalObject>` impl makes construction safe at every call site.
///
/// `Copy` so it drops in for the old reference fields; `!Send + !Sync` via
/// `BackRef<JSGlobalObject>` (since `JSGlobalObject: !Sync`), matching
/// `JSGlobalObject`'s own auto-traits (single JS thread).
#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct GlobalRef(bun_ptr::BackRef<JSGlobalObject>);

impl GlobalRef {
    #[inline(always)]
    pub fn new(global: &JSGlobalObject) -> Self {
        Self(bun_ptr::BackRef::new(global))
    }
}

impl core::ops::Deref for GlobalRef {
    type Target = JSGlobalObject;
    #[inline(always)]
    fn deref(&self) -> &JSGlobalObject {
        // Constructed only from a live `&JSGlobalObject`; the global is owned
        // by the VM and outlives every JSC_BORROW holder (LIFETIMES.tsv).
        // `BackRef::get` encapsulates the single deref for what was previously
        // ~90 lifetime erasures to `'static`.
        self.0.get()
    }
}

impl From<&JSGlobalObject> for GlobalRef {
    #[inline(always)]
    fn from(g: &JSGlobalObject) -> Self {
        Self::new(g)
    }
}

impl core::fmt::Debug for GlobalRef {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.debug_tuple("GlobalRef").field(&self.0).finish()
    }
}

bun_core::declare_scope!(TerminationTaken, hidden);

impl JSGlobalObject {
    /// Alias of the macro-provided [`as_mut_ptr`](Self::as_mut_ptr) kept for
    /// call-site readability where mutation is not the intent.
    #[inline(always)]
    pub fn as_ptr(&self) -> *mut JSGlobalObject {
        self.as_mut_ptr()
    }

    pub fn throw_stack_overflow(&self) -> JsError {
        // Wrap the raw FFI throw in a validation scope (mirrors `VM::throw_error`).
        // The generated C++ host function has a `ThrowScope` above us; with that
        // scope present `~ThrowScope` inside `JSGlobalObject__throwStackOverflow` no
        // longer sees its previous scope as above `topEntryFrame`, so it
        // `simulateThrow()`s and leaves `m_needExceptionCheck` set. Observe the
        // exception here so the caller's scope dtor doesn't assert "unchecked
        // exception" under `BUN_JSC_validateExceptionChecks=1`.
        crate::validation_scope!(scope, self);
        JSGlobalObject__throwStackOverflow(self);
        scope.assert_exception_presence_matches(true);
        JsError::Thrown
    }

    #[cold]
    #[inline(never)]
    pub fn throw_out_of_memory(&self) -> JsError {
        // See `throw_stack_overflow` for the validation-scope rationale.
        crate::validation_scope!(scope, self);
        JSGlobalObject__throwOutOfMemoryError(self);
        scope.assert_exception_presence_matches(true);
        JsError::Thrown
    }

    pub fn create_out_of_memory_error(&self) -> JSValue {
        JSGlobalObject__createOutOfMemoryError(self)
    }

    #[cold]
    pub fn throw_string_too_long(&self) -> JsError {
        self.throw_value(self.create_string_too_long_error())
    }

    pub fn create_string_too_long_error(&self) -> JSValue {
        const _: () = assert!(bun_core::string::WTF_STRING_MAX_LENGTH == 2147483647);
        self.err(
            crate::ErrorCode::STRING_TOO_LONG,
            format_args!("Cannot create a string longer than 2147483647 characters"),
        )
        .to_js()
    }

    /// Node's error for a failed allocation, as opposed to JSC's
    /// [`Self::throw_out_of_memory`].
    #[cold]
    pub fn throw_memory_allocation_failed(&self) -> JsError {
        self.throw_value(self.create_memory_allocation_failed_error())
    }

    pub fn create_memory_allocation_failed_error(&self) -> JSValue {
        self.err(
            crate::ErrorCode::MEMORY_ALLOCATION_FAILED,
            format_args!("Failed to allocate memory"),
        )
        .to_js()
    }

    #[cold]
    #[inline(never)]
    pub fn throw_out_of_memory_value(&self) -> JSValue {
        let _ = self.throw_out_of_memory();
        JSValue::ZERO
    }

    #[allow(clippy::too_many_arguments)]
    fn gregorian_date_time_to_ms_impl(
        &self,
        year: i32,
        month: i32,
        day: i32,
        hour: i32,
        minute: i32,
        second: i32,
        millisecond: i32,
        local: bool,
    ) -> JsResult<f64> {
        crate::mark_binding();
        crate::cpp::Bun__gregorianDateTimeToMS(
            self,
            year,
            month,
            day,
            hour,
            minute,
            second,
            millisecond,
            local,
        )
    }

    pub fn gregorian_date_time_to_ms_utc(
        &self,
        year: i32,
        month: i32,
        day: i32,
        hour: i32,
        minute: i32,
        second: i32,
        millisecond: i32,
    ) -> JsResult<f64> {
        self.gregorian_date_time_to_ms_impl(
            year,
            month,
            day,
            hour,
            minute,
            second,
            millisecond,
            false,
        )
    }

    pub fn gregorian_date_time_to_ms(
        &self,
        year: i32,
        month: i32,
        day: i32,
        hour: i32,
        minute: i32,
        second: i32,
        millisecond: i32,
    ) -> JsResult<f64> {
        self.gregorian_date_time_to_ms_impl(
            year,
            month,
            day,
            hour,
            minute,
            second,
            millisecond,
            true,
        )
    }

    fn ms_to_gregorian_date_time_impl(&self, ms: f64, local: bool) -> GregorianDateTime {
        crate::mark_binding();
        let mut dt = GregorianDateTime::default();
        crate::cpp::Bun__msToGregorianDateTime(
            self,
            ms,
            local,
            &mut dt.year,
            &mut dt.month,
            &mut dt.day,
            &mut dt.hour,
            &mut dt.minute,
            &mut dt.second,
            &mut dt.weekday,
        );
        dt
    }

    pub fn ms_to_gregorian_date_time_utc(&self, ms: f64) -> GregorianDateTime {
        self.ms_to_gregorian_date_time_impl(ms, false)
    }

    pub fn ms_to_gregorian_date_time(&self, ms: f64) -> GregorianDateTime {
        self.ms_to_gregorian_date_time_impl(ms, true)
    }

    pub fn ms_to_gregorian_date_time_in_zone(&self, ms: f64, tz_id: u32) -> GregorianDateTime {
        crate::mark_binding();
        let mut dt = GregorianDateTime::default();
        // SAFETY: FFI — &self is a valid JSGlobalObject*; out-param pointers are to live
        // stack locals (`dt` fields) and remain valid for the duration of the call.
        unsafe {
            crate::cpp::raw::Bun__msToGregorianDateTimeInZone(
                self.as_ptr(),
                ms,
                tz_id,
                &raw mut dt.year,
                &raw mut dt.month,
                &raw mut dt.day,
                &raw mut dt.hour,
                &raw mut dt.minute,
                &raw mut dt.second,
                &raw mut dt.weekday,
            );
        }
        dt
    }

    #[allow(clippy::too_many_arguments)]
    pub fn gregorian_date_time_to_ms_in_zone(
        &self,
        year: i32,
        month: i32,
        day: i32,
        hour: i32,
        minute: i32,
        second: i32,
        millisecond: i32,
        tz_id: u32,
    ) -> f64 {
        crate::mark_binding();
        crate::cpp::Bun__gregorianDateTimeToMSInZone(
            self,
            year,
            month,
            day,
            hour,
            minute,
            second,
            millisecond,
            tz_id,
        )
    }

    /// Resolve an IANA time-zone name to a `TimeZoneID` suitable for
    /// `*_in_zone`. Returns `None` if the name is not recognised.
    pub fn resolve_time_zone_id(name: &[u8]) -> Option<u32> {
        crate::mark_binding();
        let id = crate::cpp::Bun__resolveTimeZoneID(name);
        if id == u32::MAX { None } else { Some(id) }
    }

    /// The `TimeZoneID` that `Date` goes by.
    pub fn local_time_zone_id(&self) -> u32 {
        crate::cpp::Bun__localTimeZoneID(self)
    }

    /// The same on any thread, and without a cache.
    pub fn process_time_zone_id() -> u32 {
        crate::cpp::Bun__processTimeZoneID()
    }

    /// On any thread.
    pub fn utc_offset_seconds_in_zone(ms: i64, tz_id: u32) -> i64 {
        crate::cpp::Bun__utcOffsetNanosecondsInZone(ms, tz_id) / 1_000_000_000
    }

    pub fn throw_todo(&self, msg: &[u8]) -> JsError {
        let err = EncodedSlice::utf8(msg).to_error_instance(self);
        let name_value = match BunString::static_("TODOError").to_js(self) {
            Ok(v) => v,
            Err(_) => return JsError::Thrown,
        };
        err.put(self, b"name", name_value);
        self.throw_value(err)
    }

    #[inline]
    pub fn clear_termination_exception(&self) {
        JSGlobalObject__clearTerminationException(self)
    }

    pub fn set_time_zone(&self, time_zone: &EncodedSlice) -> bool {
        JSGlobalObject__setTimeZone(self, time_zone)
    }

    #[inline]
    pub fn to_js_value(&self) -> JSValue {
        // JSValue is #[repr(transparent)] over the encoded pointer-width word; a
        // cell pointer is encoded as its address.
        JSValue::from_encoded(std::ptr::from_ref::<Self>(self) as usize)
    }

    #[cold]
    #[inline(never)]
    pub fn throw_invalid_arguments(&self, args: Arguments<'_>) -> JsError {
        let err = self.to_invalid_arguments(args);
        self.throw_value(err)
    }

    #[cold]
    #[inline(never)]
    pub fn throw_missing_arguments_value(&self, arg_names: &[&str]) -> JsError {
        match arg_names.len() {
            0 => unreachable!("requires at least one argument"),
            1 => self
                .err(
                    JscError::MISSING_ARGS,
                    format_args!("The \"{}\" argument must be specified", arg_names[0]),
                )
                .throw(),
            2 => self
                .err(
                    JscError::MISSING_ARGS,
                    format_args!(
                        "The \"{}\" and \"{}\" arguments must be specified",
                        arg_names[0], arg_names[1]
                    ),
                )
                .throw(),
            3 => self
                .err(
                    JscError::MISSING_ARGS,
                    format_args!(
                        "The \"{}\", \"{}\", and \"{}\" arguments must be specified",
                        arg_names[0], arg_names[1], arg_names[2]
                    ),
                )
                .throw(),
            _ => unreachable!("implement this message"),
        }
    }

    /// "Expected {field} to be a {typename} for '{name}'."
    pub(crate) fn create_invalid_argument_type(
        &self,
        name_: &'static str,
        field: &'static str,
        typename: &'static str,
    ) -> JSValue {
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!("Expected {} to be a {} for '{}'.", field, typename, name_),
        )
        .to_js()
    }

    /// "Expected {field} to be a {typename} for '{name}'."
    pub fn throw_invalid_argument_type(
        &self,
        name_: &'static str,
        field: &'static str,
        typename: &'static str,
    ) -> JsError {
        self.throw_value(self.create_invalid_argument_type(name_, field, typename))
    }

    /// "The {argname} argument is invalid. Received {value}"
    pub fn throw_invalid_argument_value(&self, argname: &[u8], value: JSValue) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        self.err(
            JscError::INVALID_ARG_VALUE,
            format_args!(
                "The \"{}\" argument is invalid. Received {}",
                bstr::BStr::new(argname),
                actual_string_value
            ),
        )
        .throw()
    }

    pub fn throw_invalid_argument_value_custom(
        &self,
        argname: &[u8],
        value: JSValue,
        message: &[u8],
    ) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        self.err(
            JscError::INVALID_ARG_VALUE,
            format_args!(
                "The \"{}\" argument {}. Received {}",
                bstr::BStr::new(argname),
                bstr::BStr::new(message),
                actual_string_value
            ),
        )
        .throw()
    }

    /// Throw an `ERR_INVALID_ARG_VALUE` when the invalid value is a property of an object.
    /// Message depends on whether `expected` is present.
    /// - "The property "{argname}" is invalid. Received {value}"
    /// - "The property "{argname}" is invalid. Expected {expected}, received {value}"
    pub fn throw_invalid_argument_property_value(
        &self,
        argname: &[u8],
        expected: Option<&'static str>,
        value: JSValue,
    ) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        if let Some(expected) = expected {
            self.err(
                JscError::INVALID_ARG_VALUE,
                format_args!(
                    "The property \"{}\" is invalid. Expected {}, received {}",
                    bstr::BStr::new(argname),
                    expected,
                    actual_string_value
                ),
            )
            .throw()
        } else {
            self.err(
                JscError::INVALID_ARG_VALUE,
                format_args!(
                    "The property \"{}\" is invalid. Received {}",
                    bstr::BStr::new(argname),
                    actual_string_value
                ),
            )
            .throw()
        }
    }

    /// Describes `value`'s type for error messages.
    pub fn determine_specific_type(global: &Self, value: JSValue) -> JsResult<bun_core::String> {
        // The C++ side opens a `DECLARE_THROW_SCOPE`; under
        // `BUN_JSC_validateExceptionChecks=1` its dtor sets `m_needExceptionCheck`, so we
        // must have a Rust-side scope live across the FFI call (and query it) rather than
        // post-hoc `has_exception()` (whose own scope ctor would assert first).
        crate::top_scope!(scope, global);
        let str = Bun__ErrorCode__determineSpecificType(global, value);
        scope.return_if_exception()?;
        Ok(str)
    }

    /// Renders `value` the way Node's `ERR_INVALID_ARG_VALUE` does (`util.inspect`
    /// quoting, via the same C++ formatter the C++ overloads use).
    pub fn inspect_for_error_message(global: &Self, value: JSValue) -> JsResult<bun_core::String> {
        crate::top_scope!(scope, global);
        let str = Bun__ErrorCode__inspectForErrorMessage(global, value);
        scope.return_if_exception()?;
        Ok(str)
    }

    pub fn throw_incompatible_option_pair(&self, opt1: &[u8], opt2: &[u8]) -> JsError {
        self.err(
            JscError::INCOMPATIBLE_OPTION_PAIR,
            format_args!(
                "Option \"{}\" cannot be used in combination with option \"{}\"",
                bstr::BStr::new(opt1),
                bstr::BStr::new(opt2)
            ),
        )
        .throw()
    }

    pub fn throw_invalid_scrypt_params(&self) -> JsError {
        let err = bun_boringssl::c::ERR_peek_last_error();
        bun_boringssl::c::ERR_clear_error();
        if err != 0 {
            let mut buf = [0u8; 256];
            let msg = bun_boringssl::c::error_string(err, &mut buf);
            return self
                .err(
                    JscError::CRYPTO_INVALID_SCRYPT_PARAMS,
                    format_args!("Invalid scrypt params: {}", bstr::BStr::new(msg)),
                )
                .throw();
        }

        self.err(
            JscError::CRYPTO_INVALID_SCRYPT_PARAMS,
            format_args!("Invalid scrypt params"),
        )
        .throw()
    }

    /// "The {argname} argument must be of type {typename}. Received {value}"
    ///
    /// Accepts `&str`, `&[u8]`, or `b"..."` for `argname`/`typename`.
    #[inline]
    pub fn throw_invalid_argument_type_value(
        &self,
        argname: impl AsRef<[u8]>,
        typename: impl AsRef<[u8]>,
        value: JSValue,
    ) -> JsError {
        self.throw_invalid_argument_type_value_bytes(argname.as_ref(), typename.as_ref(), value)
    }

    #[cold]
    #[inline(never)]
    fn throw_invalid_argument_type_value_bytes(
        &self,
        argname: &[u8],
        typename: &[u8],
        value: JSValue,
    ) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!(
                "The \"{}\" argument must be of type {}. Received {}",
                bstr::BStr::new(argname),
                bstr::BStr::new(typename),
                actual_string_value
            ),
        )
        .throw()
    }

    pub fn throw_invalid_argument_type_value2(
        &self,
        argname: impl AsRef<[u8]>,
        typename: impl AsRef<[u8]>,
        value: JSValue,
    ) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!(
                "The \"{}\" argument must be {}. Received {}",
                bstr::BStr::new(argname.as_ref()),
                bstr::BStr::new(typename.as_ref()),
                actual_string_value
            ),
        )
        .throw()
    }

    /// `validators.throwErrInvalidArgType` —
    /// `The "<name>" property must be of type <expected>, got <actual>`
    /// where `<actual>` is the JS `typeof` (or `"array"` for arrays).
    #[cold]
    #[inline(never)]
    pub fn throw_invalid_property_type(
        &self,
        name: impl AsRef<[u8]>,
        expected_type: &str,
        value: JSValue,
    ) -> JsError {
        let actual_type = value.type_name(self);
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!(
                "The \"{}\" property must be of type {}, got {}",
                bstr::BStr::new(name.as_ref()),
                expected_type,
                actual_type,
            ),
        )
        .throw()
    }

    /// "The <argname> argument must be one of type <typename>. Received <value>"
    pub fn throw_invalid_argument_type_value_one_of(
        &self,
        argname: impl AsRef<[u8]>,
        typename: impl AsRef<[u8]>,
        value: JSValue,
    ) -> JsError {
        let actual_string_value = match Self::determine_specific_type(self, value) {
            Ok(s) => s,
            Err(e) => return e,
        };
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!(
                "The \"{}\" argument must be one of type {}. Received {}",
                bstr::BStr::new(argname.as_ref()),
                bstr::BStr::new(typename.as_ref()),
                actual_string_value
            ),
        )
        .throw()
    }

    pub fn throw_invalid_property_type_value(
        &self,
        field: &[u8],
        typename: &[u8],
        value: JSValue,
    ) -> JsError {
        let ty_str = value.js_type_string(self);
        self.err(
            JscError::INVALID_ARG_TYPE,
            format_args!(
                "The \"{}\" property must be of type {}. Received {}",
                bstr::BStr::new(field),
                bstr::BStr::new(typename),
                ty_str
            ),
        )
        .throw()
    }

    pub(crate) fn reload(&self) -> JsResult<()> {
        self.vm().drain_microtasks();
        self.vm().collect_async(false);
        crate::cpp::JSC__JSGlobalObject__reload(self)
    }

    /// The same wall-clock milliseconds JS `Date.now()` would return, including
    /// any fake-timers override installed on this global.
    pub fn js_date_now(&self) -> f64 {
        crate::cpp::JSC__JSGlobalObject__jsDateNow(self)
    }

    pub(crate) fn run_on_resolve_plugins(
        &self,
        namespace_: &BunString,
        path: &BunString,
        source: &BunString,
        source_namespace: &BunString,
        resolve_dir: &BunString,
        mode: crate::virtual_machine::ResolveMode,
    ) -> JsResult<Option<JSValue>> {
        crate::mark_binding();
        let ns = (namespace_.length() > 0).then_some(namespace_);
        let result = crate::from_js_host_call(self, || {
            Bun__runOnResolvePlugins(
                self,
                ns,
                path,
                source,
                source_namespace,
                resolve_dir,
                mode as u8,
            )
        })?;
        if result.is_undefined_or_null() {
            return Ok(None);
        }
        Ok(Some(result))
    }

    /// Whether a module is loaded under `key`, as ESM or as CommonJS.
    pub(crate) fn is_key_of_loaded_module(&self, key: &BunString) -> JsResult<bool> {
        crate::from_js_host_call_generic(self, || Bun__isKeyOfLoadedModule(self, key))
    }

    /// Whether an `onResolve` or `onLoad` is registered.
    pub(crate) fn has_plugins(&self) -> bool {
        Bun__hasPlugins(self)
    }

    /// Returns (an `onResolve` is registered in the `file` namespace, one is registered in another namespace).
    pub(crate) fn has_on_resolve(&self) -> (bool, bool) {
        let namespaces = Bun__onResolveNamespaces(self);
        (namespaces & 1 != 0, namespaces & 2 != 0)
    }

    /// The key of the `build.module()` or `mock.module()` module that `specifier` names.
    pub(crate) fn resolve_virtual_module(
        &self,
        specifier: &BunString,
        importer: &BunString,
    ) -> Option<BunString> {
        let key = Bun__resolveVirtualModule(self, specifier, importer);
        (!key.is_dead()).then_some(key)
    }

    /// Whether an `onLoad` would be called to load `key`.
    pub(crate) fn has_on_load(&self, key: &[u8]) -> JsResult<bool> {
        let Some((namespace_, path)) = crate::module_loader::on_load_namespace_and_path(key) else {
            return Ok(false);
        };
        let namespace_ = StringView::from_bytes(namespace_);
        let ns = (namespace_.length() > 0).then_some(&*namespace_);
        crate::from_js_host_call_generic(self, || {
            Bun__hasOnLoad(self, ns, &StringView::from_bytes(path))
        })
    }

    /// `args` formatted as UTF-8. If a `Display` impl fails mid-way (e.g. a
    /// JS `Symbol.toPrimitive` threw), the pending exception is cleared and
    /// the partial message is used rather than an error about an error.
    fn error_message(&self, args: Arguments<'_>) -> Vec<u8> {
        let mut buf: Vec<u8> = Vec::with_capacity(2048);
        use core::fmt::Write;
        if write!(WriteVec(&mut buf), "{}", args).is_err() {
            let _ = self.clear_exception_except_termination();
        }
        buf
    }

    /// An argument-free ASCII literal is atomized (`String::static_`);
    /// anything else is formatted/copied once.
    fn error_instance(&self, kind: ErrorKind, args: Arguments<'_>) -> JSValue {
        match args.as_str() {
            Some(_) => error_instance(&BunString::create_format(args), self, kind),
            None => error_instance(
                &StringView::borrow_utf8(&self.error_message(args)),
                self,
                kind,
            ),
        }
    }

    pub fn create_error_instance(&self, args: Arguments<'_>) -> JSValue {
        self.error_instance(ErrorKind::Error, args)
    }

    pub fn create_type_error_instance(&self, args: Arguments<'_>) -> JSValue {
        self.error_instance(ErrorKind::TypeError, args)
    }

    pub fn create_syntax_error_instance(&self, args: Arguments<'_>) -> JSValue {
        self.error_instance(ErrorKind::SyntaxError, args)
    }

    pub fn create_range_error_instance(&self, args: Arguments<'_>) -> JSValue {
        self.error_instance(ErrorKind::RangeError, args)
    }

    /// With `code: "ABORT_ERR"`. It has no `cause` if that is `undefined`.
    pub(crate) fn create_node_abort_error(&self, cause: JSValue) -> JSValue {
        Bun__wrapAbortError(self, cause)
    }

    pub fn throw_sys_error(&self, code: NodeErrorCode, message: Arguments<'_>) -> JsError {
        let err = self.create_error_instance(message);
        err.put(
            self,
            b"code",
            EncodedSlice::latin1(<&'static str>::from(code).as_bytes()).to_js(self),
        );
        self.throw_value(err)
    }

    /// Throw an Error from a formatted string.
    ///
    /// Note: If you are throwing an error within somewhere in the Bun API,
    /// chances are you should be using `.err(...).throw()` instead.
    #[cold]
    #[inline(never)]
    pub fn throw(&self, args: Arguments<'_>) -> JsError {
        self.throw_value(self.create_error_instance(args))
    }

    pub fn queue_microtask(&self, function: JSValue, args: &[JSValue]) {
        self.queue_microtask_job(
            function,
            args.first().copied().unwrap_or_default(),
            args.get(1).copied().unwrap_or_default(),
        );
    }

    pub fn emit_warning(
        &self,
        warning: JSValue,
        type_: JSValue,
        code: JSValue,
        ctor: JSValue,
    ) -> JsResult<()> {
        crate::from_js_host_call_generic(self, || {
            Bun__Process__emitWarning(self, warning, type_, code, ctor)
        })
    }

    pub(crate) fn queue_microtask_job(&self, function: JSValue, first: JSValue, second: JSValue) {
        JSC__JSGlobalObject__queueMicrotaskJob(self, function, first, second)
    }

    #[cold]
    #[inline(never)]
    pub fn throw_value(&self, value: JSValue) -> JsError {
        // A termination exception (e.g. stack overflow) may already be
        // pending. Don't try to override it — that would hit
        // releaseAssertNoException in VM.throwError.
        if self.has_exception() {
            return JsError::Thrown;
        }
        self.vm().throw_error(self, value)
    }

    #[cold]
    #[inline(never)]
    pub fn throw_type_error(&self, args: Arguments<'_>) -> JsError {
        let instance = self.create_type_error_instance(args);
        self.throw_value(instance)
    }

    pub fn throw_dom_exception(&self, code: DOMExceptionCode, args: Arguments<'_>) -> JsError {
        let heap = JsHeap::from_global(self);
        heap.dom_exception(code, args).into_js_error(self)
    }

    #[allow(clippy::needless_pass_by_value)]
    pub fn throw_error(&self, err: impl bun_core::output::ErrName, fmt: &'static str) -> JsError {
        if err.name() == b"OutOfMemory" {
            return self.throw_out_of_memory();
        }

        // If we're throwing JSError, that means either:
        // - We're throwing an exception while another exception is already active
        // - We're incorrectly returning JSError from a function that did not throw.
        debug_assert!(err.name() != b"JSError");

        self.throw(format_args!("{}: {}", fmt, bstr::BStr::new(err.name())))
    }

    pub fn create_aggregate_error(
        &self,
        errors: &[JSValue],
        message: Arguments<'_>,
    ) -> JsResult<JSValue> {
        let message = BunString::create_format(message);
        // SAFETY: FFI — &self is a valid JSGlobalObject*; `errors.as_ptr()`/`len()` describe
        // a valid stack-rooted slice; `message` borrow outlives the call.
        crate::from_js_host_call(self, || unsafe {
            JSC__JSGlobalObject__createAggregateError(self, errors.as_ptr(), errors.len(), &message)
        })
    }

    pub fn create_aggregate_error_with_array(
        &self,
        error_array: JSValue,
        message: Arguments<'_>,
    ) -> JsResult<JSValue> {
        debug_assert!(error_array.is_array());
        let message = BunString::create_format(message);
        crate::from_js_host_call(self, || {
            JSC__JSGlobalObject__createAggregateErrorWithArray(
                self,
                error_array,
                &message,
                JSValue::UNDEFINED,
            )
        })
    }

    pub(crate) fn generate_heap_snapshot(&self) -> JsResult<JSValue> {
        crate::from_js_host_call(self, || JSC__JSGlobalObject__generateHeapSnapshot(self))
    }

    /// DEPRECATED — use [`TopExceptionScope`](crate::TopExceptionScope) to check for exceptions
    /// and signal exceptions by returning `JsError`.
    ///
    /// **Under `BUN_JSC_validateExceptionChecks=1`**: the C++ side
    /// (`JSGlobalObject__hasException`) constructs a temporary `TopExceptionScope`, whose
    /// ctor *does* call `verifyExceptionCheckNeedIsSatisfied` — so this asserts if
    /// `vm.m_needExceptionCheck` was left set by a prior un-scoped FFI call. The remaining
    /// call sites follow `JsResult`-returning helpers that already opened a scope and
    /// cleared the bit, so they are sound. New code must not
    /// pair this with a raw `extern "C"` throwing call — use the generated
    /// [`crate::cpp`] wrappers or [`top_scope!`](crate::top_scope) instead.
    pub fn has_exception(&self) -> bool {
        JSGlobalObject__hasException(self)
    }

    /// The pending exception is the VM's TerminationException: for host code that handles ordinary errors
    /// itself but must let a termination keep unwinding without taking it.
    #[inline]
    pub fn has_pending_termination_exception(&self) -> bool {
        crate::cpp::JSC__JSGlobalObject__hasPendingTerminationException(self)
    }

    pub fn clear_exception(&self) {
        JSGlobalObject__clearException(self)
    }

    /// Clear the currently active exception off the VM unless it is a
    /// termination exception.
    ///
    /// Returns `true` if the exception was cleared, `false` if it was a
    /// termination exception. Use `clear_exception` to unconditionally clear
    /// exceptions.
    ///
    /// It is safe to call this function when no exception is present.
    pub fn clear_exception_except_termination(&self) -> bool {
        JSGlobalObject__clearExceptionExceptTermination(self)
    }

    /// Clears the current exception and returns that value. Requires compile-time
    /// proof of an exception via `JsError`.
    #[cold]
    #[inline(never)]
    pub fn take_exception(&self, proof: JsError) -> JSValue {
        match proof {
            JsError::Thrown => {}
            JsError::OutOfMemory => {
                let _ = self.throw_out_of_memory();
            }
            // Already taken at the boundary; nothing is pending. Hand back the (inert) termination cell.
            JsError::Terminated => return self.vm().termination_exception(),
        }

        self.try_take_exception().unwrap_or_else(|| {
            // Nothing pending behind a `Thrown`. On a VM whose stop has been carried out that is a
            // `Terminated` that lost its name on the way here (through an error type that has none for
            // it): stand down the same way. Anywhere else it is a bug — the exception was cleared early.
            if self.vm().execution_forbidden() {
                bun_core::scoped_log!(
                    TerminationTaken,
                    "take_exception(Thrown) with nothing pending on a stopped VM: a Terminated collapsed to Thrown"
                );
                return self.vm().termination_exception();
            }
            panic!("A JavaScript exception was thrown, but it was cleared before it could be read.")
        })
    }

    /// The taken exception as an error value; the VM's termination comes back as its (inert) cell —
    /// every reporter recognises and drops it.
    #[cold]
    #[inline(never)]
    pub fn take_error(&self, proof: JsError) -> JSValue {
        let exception = self.take_exception(proof);
        if exception.is_termination_exception() {
            return exception;
        }
        exception.to_error().unwrap_or_else(|| {
            panic!("Couldn't convert a JavaScript exception to an Error instance.");
        })
    }

    pub fn try_take_exception(&self) -> Option<JSValue> {
        let value = JSGlobalObject__tryTakeException(self);
        if value.is_empty() {
            return None;
        }
        Some(value)
    }

    pub fn vm(&self) -> &VM {
        JSC__JSGlobalObject__vm(self)
    }

    pub fn delete_module_registry_entry(&self, name_: &EncodedSlice) -> JsResult<()> {
        crate::from_js_host_call_generic(self, || {
            JSC__JSGlobalObject__deleteModuleRegistryEntry(self, name_)
        })
    }

    fn bun_vm_unsafe(&self) -> *mut c_void {
        JSC__JSGlobalObject__bunVM(self)
    }

    /// What [`Self::bun_vm`] asserts: this global object
    /// names `vm`, the calling thread's VM. Not asked once teardown has gone on
    /// to destroy the JSC VM: finalizers still come here, and the global object
    /// goes in no particular order with them.
    fn names_bun_vm(&self, vm: &VirtualMachine) -> bool {
        vm.event_loop.global_is_going() || core::ptr::eq(self.bun_vm_unsafe().cast(), vm)
    }

    /// Shared-reference accessor for the Bun `VirtualMachine`. Alias of
    /// [`bun_vm`](Self::bun_vm) kept for call-site compatibility.
    #[inline]
    pub fn bun_vm_ref(&self) -> &'static VirtualMachine {
        self.bun_vm()
    }

    /// Returns the Bun `VirtualMachine` owning this global as a safe
    /// `&'static`. The VM is a per-thread singleton allocated once in
    /// `VirtualMachine::init` and never freed while a global exists, so the
    /// `'static` lifetime is sound.
    ///
    /// Reads the thread-local directly instead of calling
    /// `JSC__JSGlobalObject__bunVM` — cross-language LTO does not inline the
    /// C++ shim, and the two are address-equal by construction (asserted in
    /// debug builds). JS thread only; another thread uses a [`VmHandle`](crate::VmHandle).
    #[inline]
    pub fn bun_vm(&self) -> &'static VirtualMachine {
        if cfg!(debug_assertions) {
            // if this fails
            // you most likely need to run
            //   make clean-jsc-bindings
            //   make bindings -j10
            if let Some(vm_) = VirtualMachine::get_or_null() {
                debug_assert!(self.names_bun_vm(vm_));
            } else {
                panic!("This thread lacks a Bun VM");
            }
        }
        VirtualMachine::get()
    }

    /// Runs the `unhandledRejection` machinery, which catches and reports its own exceptions; what
    /// can come back is the VM's termination (taken at this boundary when at loop level).
    pub fn handle_rejected_promises(&self) -> JsResult<()> {
        // A job of that checkpoint may still attach a handler.
        if self.bun_vm().event_loop().defers_checkpoint() {
            return Ok(());
        }
        crate::from_js_host_call_generic(self, || JSC__JSGlobalObject__handleRejectedPromises(self))
    }

    pub fn has_rejected_promises(&self) -> bool {
        JSC__JSGlobalObject__hasRejectedPromises(self)
    }

    // The `readableStreamTo*` consumers throw `ERR_INVALID_ARG_TYPE` when
    // `value` is not a `ReadableStream` and propagate what the consumer throws.
    pub fn readable_stream_to_array_buffer(&self, value: JSValue) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || {
            ZigGlobalObject__readableStreamToArrayBuffer(self, value)
        })
    }

    pub fn readable_stream_to_bytes(&self, value: JSValue) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || ZigGlobalObject__readableStreamToBytes(self, value))
    }

    pub fn readable_stream_to_text(&self, value: JSValue) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || ZigGlobalObject__readableStreamToText(self, value))
    }

    pub fn readable_stream_to_json(&self, value: JSValue) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || ZigGlobalObject__readableStreamToJSON(self, value))
    }

    /// `blob()` of a body that is a stream. `content_type` is its owner's, or undefined.
    pub fn readable_stream_to_body_blob(
        &self,
        value: JSValue,
        content_type: JSValue,
    ) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || {
            ZigGlobalObject__readableStreamToBodyBlob(self, value, content_type)
        })
    }

    pub fn readable_stream_to_form_data(
        &self,
        value: JSValue,
        content_type: JSValue,
    ) -> JsResult<JSValue> {
        crate::call_zero_is_throw(self, || {
            ZigGlobalObject__readableStreamToFormData(self, value, content_type)
        })
    }

    /// Returns a freshly-created `napi_env` on which C++ leaks a ref, for use by
    /// the FFI module. The concrete `NapiEnv` struct lives in `bun_runtime`
    /// (which depends on `bun_jsc`), so this returns the raw pointer untyped.
    pub fn make_napi_env_for_ffi(&self) -> *mut c_void {
        ZigGlobalObject__makeNapiEnvForFFI(self)
    }

    /// Returns the `process.env` object, or `None` if JavaScript hasn't read `process.env` yet.
    pub fn process_env_if_created(&self) -> Option<JSValue> {
        let env = Bun__Process__getEnvObjectIfCreated(self);
        (!env.is_empty()).then_some(env)
    }

    // returns false if it throws
    pub fn validate_object(
        &self,
        arg_name: &'static str,
        value: JSValue,
        opts: ValidateObjectOpts,
    ) -> JsResult<()> {
        if (!opts.nullable && value.is_null())
            || (!opts.allow_array && value.is_array())
            || (!value.is_object() && (!opts.allow_function || !value.is_function()))
        {
            return Err(self.throw_invalid_argument_type_value(
                arg_name.as_bytes(),
                b"object",
                value,
            ));
        }
        Ok(())
    }

    pub fn throw_range_error<V: bun_fmt::OutOfRangeValue>(
        &self,
        value: V,
        options: bun_fmt::OutOfRangeOptions<'_>,
    ) -> JsError {
        self.err(
            JscError::OUT_OF_RANGE,
            format_args!("{}", bun_fmt::out_of_range(value, options)),
        )
        .throw()
    }

    pub fn validate_integer_range<T: bun_core::Integer>(
        &self,
        value: JSValue,
        default: T,
        range: IntegerRange,
    ) -> JsResult<T> {
        if value.is_undefined() || value.is_empty() {
            return Ok(default);
        }

        let min_t: i128 = range.min.max(T::MIN_I128).max(i128::from(MIN_SAFE_INTEGER));
        let max_t: i128 = range.max.min(T::MAX_I128).min(i128::from(MAX_SAFE_INTEGER));

        debug_assert!(min_t <= max_t, "min must be less than or equal to max");

        let field_name = range.field_name;
        debug_assert!(!field_name.is_empty(), "field_name must not be empty");
        // Pass the *unclamped* `range.min`/`range.max` to the range error
        // (not `min_t`/`max_t`). The bounds must fit in the formatter's `i64`
        // range; enforce that as a checked narrowing so an out-of-range bound
        // surfaces as a panic rather than silent wrap.
        let min = i64::try_from(range.min)
            .expect("validate_integer_range: range.min exceeds i64 (Zig comptime invariant)");
        let max = i64::try_from(range.max)
            .expect("validate_integer_range: range.max exceeds i64 (Zig comptime invariant)");

        if value.is_int32() {
            let int = value.to_int32();
            if i128::from(int) < min_t || i128::from(int) > max_t {
                return Err(self.throw_range_error(
                    i64::from(int),
                    bun_fmt::OutOfRangeOptions {
                        field_name,
                        min,
                        max,
                        ..Default::default()
                    },
                ));
            }
            return Ok(T::from_i32(int));
        }

        if !value.is_number() {
            return Err(self.throw_invalid_property_type_value(field_name, b"number", value));
        }
        let f64_val = value.as_number();

        if f64_val.is_nan() {
            // node treats NaN as default
            return Ok(default);
        }
        if f64_val.floor() != f64_val {
            return Err(self.throw_invalid_property_type_value(field_name, b"integer", value));
        }
        // @floatFromInt — i128→f64 (rounds beyond 2^53; bounds are already clamped to safe-integer range).
        if f64_val < (min_t as i64 as f64) || f64_val > (max_t as i64 as f64) {
            return Err(self.throw_range_error(
                f64_val,
                bun_fmt::OutOfRangeOptions {
                    field_name,
                    min,
                    max,
                    ..Default::default()
                },
            ));
        }

        Ok(T::from_f64(f64_val))
    }

    /// Get a lazily-initialized `JSC::String` from `BunCommonStrings.h`.
    #[inline]
    pub fn common_strings(&self) -> CommonStrings<'_> {
        crate::mark_binding();
        CommonStrings {
            global_object: self,
        }
    }

    /// Throw an error from within the Bun runtime.
    ///
    /// The set of errors accepted by `err()` is defined in `ErrorCode.ts`.
    pub fn err<'a>(&'a self, code: JscError, args: Arguments<'a>) -> ErrorBuilder<'a> {
        ErrorBuilder {
            global: self,
            code,
            args,
        }
    }

    pub(crate) fn create_for_test_isolation(old_global: &JSGlobalObject) -> *mut JSGlobalObject {
        Zig__GlobalObject__createForTestIsolation(old_global)
    }

    pub fn to_type_error(&self, code: JscError, args: Arguments<'_>) -> JSValue {
        code.fmt(self, args)
    }

    #[cold]
    pub fn to_invalid_arguments(&self, args: Arguments<'_>) -> JSValue {
        JscError::INVALID_ARG_TYPE.fmt(self, args)
    }
}

// ──────────────────────────────────────────────────────────────────────────────
// Nested types (moved out of `impl` since Rust impls cannot contain type defs).
// ──────────────────────────────────────────────────────────────────────────────

// Unified with the crate-root definition (lib.rs) so callers importing
// `bun_jsc::GregorianDateTime` and `bun_jsc::js_global_object::GregorianDateTime`
// see one nominal type (the previous local duplicate diverged from lib.rs).
pub use crate::GregorianDateTime;

// Unified with the crate-root definitions (lib.rs) — re-exported here so
// `bun_jsc::js_global_object::{IntegerRange, ValidateObjectOpts}` keep
// resolving for any caller that named them via this path. The previous local
// `ValidateObjectOpts` diverged from lib.rs (`nullable` vs `allow_nullable`),
// splitting the public API across two incompatible structs.
pub use crate::{IntegerRange, ValidateObjectOpts};

/// `bun.webcore.ScriptExecutionContext.Identifier` (ported here, not in
/// `bun_runtime`, because `JSGlobalObject::script_execution_context_identifier`
/// must return it without a forward dep). `bun_runtime::webcore` re-exports
/// this.
#[repr(transparent)]
#[derive(Copy, Clone, Eq, PartialEq, Hash)]
pub struct ScriptExecutionContextIdentifier(pub u32);

impl From<u32> for ScriptExecutionContextIdentifier {
    #[inline]
    fn from(id: u32) -> Self {
        Self(id)
    }
}
impl From<ScriptExecutionContextIdentifier> for u32 {
    #[inline]
    fn from(id: ScriptExecutionContextIdentifier) -> u32 {
        id.0
    }
}

use bun_core::fmt::VecWriter as WriteVec;

// ──────────────────────────────────────────────────────────────────────────────
// Exported `extern "C"` functions.
// ──────────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
extern "C" fn Zig__GlobalObject__resolve(
    res: &mut ErrorableString,
    global: &JSGlobalObject,
    specifier: &BunString,
    source: &BunString,
    query: &mut BunString,
) {
    crate::mark_binding();
    match VirtualMachine::resolve_maybe_needs_trailing_slash::<true>(
        global,
        specifier,
        source,
        Some(query),
        crate::virtual_machine::ResolveMode::Esm,
    ) {
        Ok(Ok(path)) => *res = ErrorableString::ok(path),
        Ok(Err(value)) => *res = ErrorableString::err(value),
        Err(_) => debug_assert!(global.has_exception()),
    }
}

bun_core::declare_scope!(importMetaResolve, visible);

#[unsafe(no_mangle)]
extern "C" fn Bun__importMetaResolve(
    res: &mut ErrorableString,
    global: &JSGlobalObject,
    specifier: &BunString,
    source: &BunString,
    query: &mut BunString,
) {
    bun_core::scoped_log!(
        importMetaResolve,
        "source: {}, specifier: {}",
        source,
        specifier
    );
    match VirtualMachine::resolve_maybe_needs_trailing_slash::<true>(
        global,
        specifier,
        source,
        Some(query),
        crate::virtual_machine::ResolveMode::EsmResolve,
    ) {
        Ok(Ok(path)) => *res = ErrorableString::ok(path),
        Ok(Err(value)) => *res = ErrorableString::err(value),
        Err(_) => debug_assert!(global.has_exception()),
    }
}

/// `import.meta.resolve()` skips the resolver for a path or `file:` URL, so it runs `onResolve` plugins through this.
/// Returns false when no plugin claims `specifier` or the plugin returns it unchanged.
#[unsafe(no_mangle)]
extern "C" fn Bun__resolveWithOnResolve(
    res: &mut ErrorableString,
    global: &JSGlobalObject,
    specifier: &BunString,
    source: &BunString,
    query: &mut BunString,
    loads: bool,
) -> bool {
    use crate::virtual_machine::ResolveMode;
    crate::mark_binding();
    // Skip plugins when an `onResolve` callback is the caller, or a catch-all filter would recurse forever.
    if global.bun_vm().is_in_on_resolve.get() {
        return false;
    }
    let path_of_url = |string: &BunString| {
        string
            .starts_with_ascii(b"file://")
            .then(|| bun_url::path_from_file_url(string))
    };
    let (specifier_path, source_path) = (path_of_url(specifier), path_of_url(source));
    match VirtualMachine::resolve_with_on_resolve::<true>(
        global,
        specifier_path.as_ref().unwrap_or(specifier),
        source_path.as_ref().unwrap_or(source),
        Some(query),
        if loads {
            ResolveMode::Esm
        } else {
            ResolveMode::EsmResolve
        },
        true,
    ) {
        Ok(None) => return false,
        Ok(Some(Ok(path))) => *res = ErrorableString::ok(path),
        Ok(Some(Err(value))) => *res = ErrorableString::err(value),
        Err(_) => debug_assert!(global.has_exception()),
    }
    true
}

#[unsafe(no_mangle)]
extern "C" fn Zig__GlobalObject__onCrash() {
    crate::mark_binding();
    Output::flush();
    panic!("A C++ exception occurred");
}

// LAYERING: `getBodyStreamOrBytesForWasmStreaming` deals entirely
// in `webcore` types (`Response`, `Body.Value`, `Blob`, `ReadableStream`)
// which live in `bun_runtime`. The exported `extern "C"` symbol
// `Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming` is therefore
// defined in `bun_runtime::webcore::wasm_streaming` rather than here, to
// avoid a forward dep cycle. See `src/runtime/webcore/wasm_streaming.rs`.

// ──────────────────────────────────────────────────────────────────────────────
// extern "C" declarations
// ──────────────────────────────────────────────────────────────────────────────
// `safe fn`: parameters are either value types (`JSValue`, scalars) or Rust
// references (`&JSGlobalObject`, `&EncodedSlice`) which are ABI-identical to
// non-null pointers and carry the validity guarantee the C++ side requires.
// Functions taking nullable raw pointers / `(ptr,len)` pairs / opaque ctx that
// the C++ side dereferences stay `unsafe` and are wrapped at the call site.
unsafe extern "C" {
    safe fn JSGlobalObject__throwStackOverflow(this: &JSGlobalObject);
    safe fn JSGlobalObject__throwOutOfMemoryError(this: &JSGlobalObject);
    safe fn JSGlobalObject__createOutOfMemoryError(this: &JSGlobalObject) -> JSValue;

    safe fn Bun__ErrorCode__determineSpecificType(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> BunString;

    safe fn Bun__ErrorCode__inspectForErrorMessage(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> BunString;

    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
    // ABI-identical to non-null `*const`); `Option<&BunString>` is ABI-identical
    // to a nullable `*const BunString` via the guaranteed null-pointer
    // optimization (C++ reads `nullptr` as "no namespace"); `&BunString` is a
    // non-null `*const BunString` borrow.
    safe fn Bun__runOnResolvePlugins(
        global: &JSGlobalObject,
        namespace_: Option<&BunString>,
        path: &BunString,
        source: &BunString,
        source_namespace: &BunString,
        resolve_dir: &BunString,
        mode: u8,
    ) -> JSValue;
    safe fn Bun__hasPlugins(global: &JSGlobalObject) -> bool;
    safe fn Bun__isKeyOfLoadedModule(global: &JSGlobalObject, key: &BunString) -> bool;
    safe fn Bun__onResolveNamespaces(global: &JSGlobalObject) -> u8;
    safe fn Bun__resolveVirtualModule(
        global: &JSGlobalObject,
        specifier: &BunString,
        importer: &BunString,
    ) -> BunString;
    safe fn Bun__hasOnLoad(
        global: &JSGlobalObject,
        namespace_: Option<&BunString>,
        path: &BunString,
    ) -> bool;

    safe fn Bun__Process__getEnvObjectIfCreated(global_object: &JSGlobalObject) -> JSValue;
    safe fn Bun__wrapAbortError(global: &JSGlobalObject, cause: JSValue) -> JSValue;
    safe fn Bun__Process__emitWarning(
        global_object: &JSGlobalObject,
        warning: JSValue,
        type_: JSValue,
        code: JSValue,
        ctor: JSValue,
    );

    safe fn JSC__JSGlobalObject__queueMicrotaskJob(
        this: &JSGlobalObject,
        function: JSValue,
        first: JSValue,
        second: JSValue,
    );

    fn JSC__JSGlobalObject__createAggregateError(
        global: &JSGlobalObject,
        errors: *const JSValue,
        len: usize,
        message: &BunString,
    ) -> JSValue;
    safe fn JSC__JSGlobalObject__createAggregateErrorWithArray(
        global: &JSGlobalObject,
        error_array: JSValue,
        message: &BunString,
        options: JSValue,
    ) -> JSValue;
    safe fn JSC__JSGlobalObject__generateHeapSnapshot(this: &JSGlobalObject) -> JSValue;

    safe fn JSC__JSGlobalObject__handleRejectedPromises(this: &JSGlobalObject);
    safe fn JSC__JSGlobalObject__hasRejectedPromises(this: &JSGlobalObject) -> bool;

    safe fn ZigGlobalObject__readableStreamToArrayBuffer(
        this: &JSGlobalObject,
        value: JSValue,
    ) -> JSValue;
    safe fn ZigGlobalObject__readableStreamToBytes(
        this: &JSGlobalObject,
        value: JSValue,
    ) -> JSValue;
    safe fn ZigGlobalObject__readableStreamToText(this: &JSGlobalObject, value: JSValue)
    -> JSValue;
    safe fn ZigGlobalObject__readableStreamToJSON(this: &JSGlobalObject, value: JSValue)
    -> JSValue;
    safe fn ZigGlobalObject__readableStreamToFormData(
        this: &JSGlobalObject,
        value: JSValue,
        content_type: JSValue,
    ) -> JSValue;
    safe fn ZigGlobalObject__readableStreamToBodyBlob(
        this: &JSGlobalObject,
        value: JSValue,
        content_type: JSValue,
    ) -> JSValue;

    safe fn ZigGlobalObject__makeNapiEnvForFFI(this: &JSGlobalObject) -> *mut c_void;

    safe fn JSC__JSGlobalObject__bunVM(this: &JSGlobalObject) -> *mut c_void;
    safe fn JSC__JSGlobalObject__vm(this: &JSGlobalObject) -> &VM;
    safe fn JSC__JSGlobalObject__deleteModuleRegistryEntry(
        this: &JSGlobalObject,
        name_: &EncodedSlice,
    );
    safe fn JSGlobalObject__clearException(this: &JSGlobalObject);
    safe fn JSGlobalObject__clearExceptionExceptTermination(this: &JSGlobalObject) -> bool;
    safe fn JSGlobalObject__clearTerminationException(this: &JSGlobalObject);
    safe fn JSGlobalObject__hasException(this: &JSGlobalObject) -> bool;
    safe fn JSGlobalObject__setTimeZone(this: &JSGlobalObject, time_zone: &EncodedSlice) -> bool;
    safe fn JSGlobalObject__tryTakeException(this: &JSGlobalObject) -> JSValue;

    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
    // ABI-identical to non-null `*const`).
    safe fn Zig__GlobalObject__createForTestIsolation(
        old_global: &JSGlobalObject,
    ) -> *mut JSGlobalObject;
}

unsafe extern "C" {
    safe fn Zig__GlobalObject__performanceObject<'a>(heap: &JsHeap<'a>) -> JsLocal<'a, JSObject>;
    safe fn Zig__GlobalObject__globalScope<'a>(heap: &JsHeap<'a>) -> Maybe<'a, JSObject>;
    safe fn Zig__GlobalObject__setGlobalScope(heap: &JsHeap<'_>, scope: JsLocal<'_, JSObject>);
    safe fn Zig__GlobalObject__fromReceiver<'h, 'a>(
        heap: &'h JsHeap<'a>,
        receiver: JsLocal<'a>,
    ) -> Option<&'h JsHeap<'a>>;
    safe fn Zig__GlobalObject__fromValue<'h, 'a>(value: JsLocal<'a>) -> Option<&'h JsHeap<'a>>;
    safe fn JSC__AOT__noteGlobalObjectStoodInForReceiverOfEvents(heap: &JsHeap<'_>);
    safe fn Zig__GlobalObject__utilInspectFunction(global: &JSGlobalObject) -> JSValue;
    safe fn JSC__describeLimitOfHeap() -> BunString;
    safe fn JSC__createErrorForLimitOfHeap<'a>(heap: &JsHeap<'a>) -> JsLocal<'a>;
    safe fn Bun__createCodeGenerationFromStringsError<'a>(heap: &JsHeap<'a>) -> JsLocal<'a>;
    safe fn Bun__validateArray(global: &JSGlobalObject, value: JsLocal<'_>, name: CStrRef<'static>);
    safe fn Bun__validateObject(
        global: &JSGlobalObject,
        value: JsLocal<'_>,
        name: CStrRef<'static>,
    );
    safe fn Bun__throwInvalidArgType(
        global: &JSGlobalObject,
        value: JsLocal<'_>,
        name: CStrRef<'static>,
        expected: CStrRef<'static>,
    );
    safe fn Bun__throwInvalidArgInstance(
        global: &JSGlobalObject,
        value: JsLocal<'_>,
        name: CStrRef<'static>,
        expected: CStrRef<'static>,
    );
    safe fn Bun__Process__emitWorkerEvent(global: &JSGlobalObject, worker: JsLocal<'_>);
    safe fn Bun__loadNodeWorkerThreadsModule(
        global: &JSGlobalObject,
        is_module_hooks_thread: bool,
    ) -> JSValue;
    safe fn Bun__constructExperimentalWebWorker(
        global: &JSGlobalObject,
        frame: &crate::CallFrame,
    ) -> JSValue;
    safe fn Bun__applyResourceLimits(
        global: &JSGlobalObject,
        limits: &crate::web_worker::ResourceLimits,
    );
    safe fn Bun__exposeGCToWorker(global: &JSGlobalObject);
}

impl JSGlobalObject {
    /// Together with those of the flags of the process.
    pub(crate) fn apply_resource_limits(&self, limits: &crate::web_worker::ResourceLimits) {
        Bun__applyResourceLimits(self, limits);
    }

    /// If `--expose-gc` holds for new contexts.
    pub(crate) fn expose_gc_to_worker(&self) {
        Bun__exposeGCToWorker(self);
    }
}

impl<'a> JsHeap<'a> {
    /// The `performance` that the [default realm](Self::default_realm) starts with.
    pub fn performance_object(&self) -> JsLocal<'a, JSObject> {
        Zig__GlobalObject__performanceObject(self)
    }

    /// What the [default realm](Self::default_realm) keeps for [`GlobalScope`](crate::webcore::GlobalScope).
    #[inline]
    pub(crate) fn global_scope_object(&self) -> Option<JsLocal<'a, JSObject>> {
        Zig__GlobalObject__globalScope(self).get()
    }

    pub(crate) fn set_global_scope_object(&self, scope: JsLocal<'a, JSObject>) {
        Zig__GlobalObject__setGlobalScope(self, scope);
    }

    /// The realm whose `globalThis` is `receiver`, or this one if there is no receiver. Not a `node:vm` context.
    pub(crate) fn realm_of_global_receiver(&self, receiver: JsLocal<'a>) -> Option<&Self> {
        Zig__GlobalObject__fromReceiver(self, receiver)
    }

    /// The realm whose [`global_object_value`](Self::global_object_value) is `value`. Not a `node:vm` context.
    pub(crate) fn realm_of_global_object(&self, value: JsLocal<'a>) -> Option<&Self> {
        Zig__GlobalObject__fromValue(value)
    }

    /// Empty if the heap has no limit of its own.
    pub(crate) fn describe_limit(&self) -> BunString {
        JSC__describeLimitOfHeap()
    }

    /// A `RangeError` that [describes the limit](Self::describe_limit).
    pub(crate) fn create_error_for_limit(&self) -> JsLocal<'a> {
        JSC__createErrorForLimitOfHeap(self)
    }

    #[cold]
    pub(crate) fn code_generation_from_strings_error(&self) -> Error<'a> {
        Error::from_value(Bun__createCodeGenerationFromStringsError(self))
    }

    /// For `--aot`: what the global object leads to may have been left out.
    pub(crate) fn note_global_object_stood_in_for_receiver_of_events(&self) {
        JSC__AOT__noteGlobalObjectStoodInForReceiverOfEvents(self);
    }
}

impl<'a> JsScope<'a> {
    /// `validateArray()` of Node's lib/internal/validators.js.
    pub(crate) fn validate_array(
        &mut self,
        value: JsLocal<'a>,
        name: &'static CStr,
    ) -> JsResult<()> {
        let global = self.global();
        crate::call_check_slow(global, || Bun__validateArray(global, value, name.into()))
    }

    /// `validateObject()` of the same.
    pub(crate) fn validate_object(
        &mut self,
        value: JsLocal<'a>,
        name: &'static CStr,
    ) -> JsResult<()> {
        let global = self.global();
        crate::call_check_slow(global, || Bun__validateObject(global, value, name.into()))
    }

    /// `throw new ERR_INVALID_ARG_TYPE(name, expected, value)`
    #[cold]
    pub fn throw_invalid_arg_type(
        &mut self,
        name: &'static CStr,
        expected: &'static CStr,
        value: JsLocal<'a>,
    ) -> JsError {
        let global = self.global();
        let throw = || Bun__throwInvalidArgType(global, value, name.into(), expected.into());
        crate::call_check_slow(global, throw).expect_err("it throws")
    }

    /// As [`throw_invalid_arg_type`](Self::throw_invalid_arg_type), with "an instance of" for "of type".
    #[cold]
    pub fn throw_invalid_arg_instance(
        &mut self,
        name: &'static CStr,
        expected: &'static CStr,
        value: JsLocal<'a>,
    ) -> JsError {
        let global = self.global();
        let throw = || Bun__throwInvalidArgInstance(global, value, name.into(), expected.into());
        crate::call_check_slow(global, throw).expect_err("it throws")
    }

    /// `process.emit("worker", worker)`, on the next tick.
    pub(crate) fn emit_worker_event(&mut self, worker: JsLocal<'a>) -> JsResult<()> {
        let global = self.global();
        crate::call_check_slow(global, || Bun__Process__emitWorkerEvent(global, worker))
    }

    /// `require("node:worker_threads")`. For the thread of `module.register()`, returns what to call after its preloads.
    pub(crate) fn load_node_worker_threads(
        &mut self,
        is_module_hooks_thread: bool,
    ) -> JsResult<Option<JsLocal<'a, JSObject>>> {
        let global = self.global();
        let load = || Bun__loadNodeWorkerThreadsModule(global, is_module_hooks_thread);
        let start = crate::call_zero_is_throw(global, load)?;
        Ok(JsLocal::new(&self.heap, start).downcast())
    }

    /// `new Worker()` of `--experimental-web-worker`. `None` without that flag.
    pub(crate) fn construct_experimental_web_worker(
        &mut self,
        frame: &crate::CallFrame,
    ) -> JsResult<Option<JsLocal<'a>>> {
        let global = self.global();
        let construct = || Bun__constructExperimentalWebWorker(global, frame);
        let worker = crate::call_check_slow(global, construct)?;
        Ok((!worker.is_empty()).then(|| JsLocal::new(&self.heap, worker)))
    }

    pub(crate) fn util_inspect_function(&mut self) -> JsResult<JsLocal<'a, Callable>> {
        let global = self.global();
        let inspect =
            crate::call_zero_is_throw(global, || Zig__GlobalObject__utilInspectFunction(global))?;
        let inspect = JsLocal::new(&self.heap, inspect).as_callable();
        Ok(inspect.expect("it is a function"))
    }

    /// `util.inspect(value, options)`, with `value` as the receiver.
    pub(crate) fn util_inspect(
        &mut self,
        value: JsLocal<'a, JSObject>,
        options: JsLocal<'a, JSObject>,
    ) -> crate::bindgen::Result<'a, JsLocal<'a>> {
        let arguments = [value.as_value(), options.as_value()];
        (self.util_inspect_function()?).call(self.default_realm(), value, &arguments)
    }
}

impl ScriptExecutionContextIdentifier {
    /// Whether the context referred to by `self` still exists.
    pub fn valid(self) -> bool {
        crate::webcore::DomContext::exists(self.0)
    }
}

impl<'a> JsScope<'a> {
    /// `context` is what `AsyncLocalStorage` held at another time. `None` leaves it as it is.
    #[inline]
    pub fn with_async_context<R>(
        &mut self,
        context: Option<JsLocal<'a>>,
        f: impl FnOnce(&mut Self) -> R,
    ) -> R {
        let previous = context.map(|it| Bun__AsyncContext__enter(&self.heap, it));
        let result = f(self);
        if let Some(previous) = previous {
            Bun__AsyncContext__leave(&self.heap, previous);
        }
        result
    }
}

unsafe extern "C" {
    /// The one to put back.
    safe fn Bun__AsyncContext__enter<'a>(heap: &JsHeap<'a>, context: JsLocal<'a>) -> JsLocal<'a>;
    safe fn Bun__AsyncContext__leave<'a>(heap: &JsHeap<'a>, previous: JsLocal<'a>);
}
