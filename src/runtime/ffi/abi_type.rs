//! `ABIType` — the FFI C-type tag enum, its label table, and the C/JS
//! source-code formatters. Single source of truth: must be kept in sync with
//! `JSFFIFunction.h`.

use core::fmt;

use bstr::BStr;

// ═════════════════════════════════════════════════════════════════════════════
// ABIType — must be kept in sync with JSFFIFunction.h
// ═════════════════════════════════════════════════════════════════════════════

#[repr(i32)]
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(crate) enum ABIType {
    Char = 0,

    Int8T = 1,
    Uint8T = 2,

    Int16T = 3,
    Uint16T = 4,

    Int32T = 5,
    Uint32T = 6,

    Int64T = 7,
    Uint64T = 8,

    Double = 9,
    Float = 10,

    Bool = 11,

    Ptr = 12,

    Void = 13,

    CString = 14,

    I64Fast = 15,
    U64Fast = 16,

    Function = 17,
    NapiEnv = 18,
    NapiValue = 19,
    Buffer = 20,
    BufferLength = 21,
    PtrBigInt = 22,
}

bun_core::comptime_string_map! {
    /// String-to-tag lookup table for `args:`/`returns:`
    /// option parsing. Associated `static` items aren't allowed in Rust, so the
    /// table lives at module scope and is re-exposed as `ABIType::LABEL` so callers
    /// can keep using `ABIType::LABEL.get(...)` (auto-deref handles the reference).
    pub(crate) static ABI_TYPE_LABEL: ABIType = {
    b"bool" => ABIType::Bool,
    b"c_int" => ABIType::Int32T,
    b"c_uint" => ABIType::Uint32T,
    b"char" => ABIType::Char,
    b"char*" => ABIType::Ptr,
    b"double" => ABIType::Double,
    b"f32" => ABIType::Float,
    b"f64" => ABIType::Double,
    b"float" => ABIType::Float,
    b"i16" => ABIType::Int16T,
    b"i32" => ABIType::Int32T,
    b"i64" => ABIType::Int64T,
    b"i8" => ABIType::Int8T,
    b"int" => ABIType::Int32T,
    b"int16_t" => ABIType::Int16T,
    b"int32_t" => ABIType::Int32T,
    b"int64_t" => ABIType::Int64T,
    b"int8_t" => ABIType::Int8T,
    b"isize" => ABIType::Int64T,
    b"u16" => ABIType::Uint16T,
    b"u32" => ABIType::Uint32T,
    b"u64" => ABIType::Uint64T,
    b"u8" => ABIType::Uint8T,
    b"uint16_t" => ABIType::Uint16T,
    b"uint32_t" => ABIType::Uint32T,
    b"uint64_t" => ABIType::Uint64T,
    b"uint8_t" => ABIType::Uint8T,
    b"usize" => ABIType::Uint64T,
    b"size_t" => ABIType::Uint64T,
    b"buffer" => ABIType::Buffer,
    b"buffer_length" => ABIType::BufferLength,
    b"buffer_bytelength" => ABIType::BufferLength,
    b"void*" => ABIType::Ptr,
    b"ptr" => ABIType::Ptr,
    b"pointer" => ABIType::Ptr,
    b"ptr_bigint" => ABIType::PtrBigInt,
    b"void" => ABIType::Void,
    b"cstring" => ABIType::CString,
    b"i64_fast" => ABIType::I64Fast,
    b"u64_fast" => ABIType::U64Fast,
    b"function" => ABIType::Function,
    b"callback" => ABIType::Function,
    b"fn" => ABIType::Function,
    b"napi_env" => ABIType::NapiEnv,
    b"napi_value" => ABIType::NapiValue,
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-variant string table — single source of truth for typename_label /
// ToCFormatter / ToJSFormatter. Indexed by `self as usize`.
// ─────────────────────────────────────────────────────────────────────────────

/// Selects the `FFI.h` function a generated wrapper calls to convert an argument.
enum ToC {
    /// Either [`ToCFormatter`] writes the conversion inline or this isn't an argument type.
    Special,
    /// `f(arg)`
    Infallible(&'static str),
    /// `f(JS_GLOBAL_OBJECT, <ABIType>, &threw, arg)`. Can throw from `JSVALUE_TO_SLOT_SLOW`.
    Fallible(&'static str),
    /// The low bits of `arg`, once the wrapper has converted a value that is not an int32.
    SmallInt,
}

struct AbiRow {
    c_type: &'static [u8],
    to_c: ToC,
    to_js: Option<(&'static str, &'static str)>,
}

#[rustfmt::skip]
static ABI_TABLE: [AbiRow; 23] = {
    use ToC::*;
    const fn r(
        c_type: &'static [u8],
        to_c: ToC,
        to_js: Option<(&'static str, &'static str)>,
    ) -> AbiRow {
        AbiRow { c_type, to_c, to_js }
    }
    [
    /* Char      */ r(b"char",       SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Int8T     */ r(b"int8_t",     SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Uint8T    */ r(b"uint8_t",    SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Int16T    */ r(b"int16_t",    SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Uint16T   */ r(b"uint16_t",   SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Int32T    */ r(b"int32_t",    SmallInt,                         Some(("INT32_TO_JSVALUE((int32_t)", ")"))),
    /* Uint32T   */ r(b"uint32_t",   SmallInt,                         Some(("UINT32_TO_JSVALUE(", ")"))),
    /* Int64T    */ r(b"int64_t",    Fallible("JSVALUE_TO_INT64"),     Some(("INT64_TO_JSVALUE_SLOW(JS_GLOBAL_OBJECT, ", ")"))),
    /* Uint64T   */ r(b"uint64_t",   Fallible("JSVALUE_TO_UINT64"),    Some(("UINT64_TO_JSVALUE_SLOW(JS_GLOBAL_OBJECT, ", ")"))),
    /* Double    */ r(b"double",     Infallible("JSVALUE_TO_DOUBLE"),  Some(("DOUBLE_TO_JSVALUE(", ")"))),
    /* Float     */ r(b"float",      Infallible("JSVALUE_TO_FLOAT"),   Some(("FLOAT_TO_JSVALUE(", ")"))),
    /* Bool      */ r(b"bool",       Infallible("JSVALUE_TO_BOOL"),    Some(("BOOLEAN_TO_JSVALUE(", ")"))),
    /* Ptr       */ r(b"void*",      Fallible("JSVALUE_TO_PTR"),       Some(("PTR_TO_JSVALUE(", ")"))),
    /* Void      */ r(b"void",       Special,                          None),
    /* CString   */ r(b"void*",      Fallible("JSVALUE_TO_PTR"),       Some(("PTR_TO_JSVALUE(", ")"))),
    /* I64Fast   */ r(b"int64_t",    Fallible("JSVALUE_TO_INT64"),     Some(("INT64_TO_JSVALUE(JS_GLOBAL_OBJECT, (int64_t)", ")"))),
    /* U64Fast   */ r(b"uint64_t",   Fallible("JSVALUE_TO_UINT64"),    Some(("UINT64_TO_JSVALUE(JS_GLOBAL_OBJECT, ", ")"))),
    /* Function  */ r(b"void*",      Fallible("JSVALUE_TO_PTR"),       Some(("PTR_TO_JSVALUE(", ")"))),
    /* NapiEnv   */ r(b"napi_env",   Special,                          None),
    /* NapiValue */ r(b"napi_value", Special,                          None),
    /* Buffer    */ r(b"void*",      Fallible("JSVALUE_TO_BUFFER"),    None),
    /* BufferLen */ r(b"uint64_t",   Special,                          None),
    /* PtrBigInt */ r(b"uintptr_t",  Fallible("JSVALUE_TO_PTR_BIGINT"), Some(("UINT64_TO_JSVALUE_SLOW(JS_GLOBAL_OBJECT, ", ")"))),
    ]
};

impl ABIType {
    #[inline]
    fn row(self) -> &'static AbiRow {
        &ABI_TABLE[self as usize]
    }
}

impl ABIType {
    pub(crate) const MAX: i32 = ABIType::PtrBigInt as i32;

    /// See [`ABI_TYPE_LABEL`].
    pub(crate) const LABEL: &'static __ComptimeStringMap_ABI_TYPE_LABEL = &ABI_TYPE_LABEL;

    /// Returns `None` for out-of-range discriminants.
    #[inline]
    pub(crate) const fn from_int(n: i32) -> Option<Self> {
        Some(match n {
            0 => Self::Char,
            1 => Self::Int8T,
            2 => Self::Uint8T,
            3 => Self::Int16T,
            4 => Self::Uint16T,
            5 => Self::Int32T,
            6 => Self::Uint32T,
            7 => Self::Int64T,
            8 => Self::Uint64T,
            9 => Self::Double,
            10 => Self::Float,
            11 => Self::Bool,
            12 => Self::Ptr,
            13 => Self::Void,
            14 => Self::CString,
            15 => Self::I64Fast,
            16 => Self::U64Fast,
            17 => Self::Function,
            18 => Self::NapiEnv,
            19 => Self::NapiValue,
            20 => Self::Buffer,
            21 => Self::BufferLength,
            22 => Self::PtrBigInt,
            _ => return None,
        })
    }

    /// JSC tag for call and slot conversion: `Uint64T` shares the 64-bit integer ABI and always boxes to `bigint`.
    pub(crate) const fn jsc_type_tag(self) -> u8 {
        match self {
            Self::PtrBigInt => Self::Uint64T as u8,
            _ => self as u8,
        }
    }

    pub(crate) fn is_floating_point(self) -> bool {
        matches!(self, ABIType::Double | ABIType::Float)
    }

    /// True if converting an argument of this type can throw. See [`ToC::Fallible`].
    pub(crate) fn arg_conversion_can_throw(self) -> bool {
        matches!(self.row().to_c, ToC::Fallible(_))
    }

    /// See [`ToC::SmallInt`].
    pub(crate) fn is_small_int(self) -> bool {
        matches!(self.row().to_c, ToC::SmallInt)
    }

    pub(crate) fn to_c(self, symbol: &[u8]) -> ToCFormatter<'_> {
        ToCFormatter { tag: self, symbol }
    }

    pub(crate) fn to_js(self, symbol: &[u8]) -> ToJSFormatter<'_> {
        ToJSFormatter { tag: self, symbol }
    }

    pub(crate) fn typename(self, writer: &mut impl std::io::Write) -> Result<(), crate::Error> {
        writer.write_all(self.typename_label())?;
        Ok(())
    }

    pub(crate) fn typename_label(self) -> &'static [u8] {
        self.row().c_type
    }
}

pub(crate) struct ToCFormatter<'a> {
    pub(crate) symbol: &'a [u8],
    pub(crate) tag: ABIType,
}

impl fmt::Display for ToCFormatter<'_> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        let symbol = BStr::new(self.symbol);
        match self.tag.row().to_c {
            ToC::Infallible(function) => write!(writer, "{function}({symbol})"),
            ToC::Fallible(function) => write!(
                writer,
                "{function}(JS_GLOBAL_OBJECT, {}, &threw, {symbol})",
                self.tag.jsc_type_tag()
            ),
            ToC::SmallInt => write!(writer, "{symbol}.asInt64"),
            ToC::Special => match self.tag {
                ABIType::Void => Ok(()),
                ABIType::NapiEnv => writer.write_str("((napi_env)&Bun__thisFFIModuleNapiEnv)"),
                ABIType::NapiValue => write!(writer, "{symbol}.asNapiValue"),
                _ => unreachable!(),
            },
        }
    }
}

pub(crate) struct ToJSFormatter<'a> {
    pub(crate) symbol: &'a [u8],
    pub(crate) tag: ABIType,
}

impl fmt::Display for ToJSFormatter<'_> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.tag.row().to_js {
            Some((pre, suf)) => write!(writer, "{pre}{}{suf}", BStr::new(self.symbol)),
            None => match self.tag {
                ABIType::Void => Ok(()),
                ABIType::NapiEnv => writer.write_str("((napi_env)&Bun__thisFFIModuleNapiEnv)"),
                // NULL has the same bits as the empty JSValue. Return `undefined` like Node does.
                ABIType::NapiValue => write!(
                    writer,
                    "({sym} ? ((EncodedJSValue) {{.asNapiValue = {sym} }}) : ValueUndefined)",
                    sym = BStr::new(self.symbol)
                ),
                ABIType::Buffer => writer.write_str("0"),
                _ => unreachable!(),
            },
        }
    }
}
