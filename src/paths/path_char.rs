//! `PathChar`: what `bun_paths` and `node:path` need from a `u8` or `u16` code unit.

use bun_core::{strings, w};

/// A path code unit: `u8` (UTF-8/WTF-8) or `u16` (WTF-16, Windows).
pub trait PathChar: strings::PathByte + Ord {
    /// `true` iff `Self == u16` (WTF-16).
    const IS_U16: bool;

    const DOT: &'static [Self];
    const DOT_DOT: &'static [Self];
    const DOT_SLASH: &'static [Self];
    const SLASH: &'static [Self];
    const SLASH_SLASH: &'static [Self];
    const BACKSLASH: &'static [Self];
    const UNC: &'static [Self];

    // `from_u8` inherited from `PathByte`.

    fn as_u32(self) -> u32;

    /// `Some(b)` if this code unit is in the ASCII range (`<= 0x7F`), else
    /// `None`. `u8` always returns `Some(self)`.
    #[inline]
    fn to_ascii(self) -> Option<u8> {
        let w = self.as_u32();
        if w < 128 { Some(w as u8) } else { None }
    }

    /// `self == c as Self` — compare against an ASCII byte without widening
    /// the literal at every call site.
    #[inline]
    fn eq_ascii(self, c: u8) -> bool {
        self == Self::from_u8(c)
    }

    /// ASCII upper-case (passes through non-ASCII unchanged).
    #[inline]
    fn to_ascii_upper(self) -> Self {
        match self.to_ascii() {
            Some(b @ b'a'..=b'z') => Self::from_u8(b - 32),
            _ => self,
        }
    }
}

impl PathChar for u8 {
    const IS_U16: bool = false;
    const DOT: &'static [u8] = b".";
    const DOT_DOT: &'static [u8] = b"..";
    const DOT_SLASH: &'static [u8] = b"./";
    const SLASH: &'static [u8] = b"/";
    const SLASH_SLASH: &'static [u8] = b"//";
    const BACKSLASH: &'static [u8] = b"\\";
    const UNC: &'static [u8] = b"UNC";
    #[inline(always)]
    fn as_u32(self) -> u32 {
        self as u32
    }
    #[inline(always)]
    fn to_ascii(self) -> Option<u8> {
        Some(self)
    }
    #[inline(always)]
    fn eq_ascii(self, c: u8) -> bool {
        self == c
    }
    #[inline(always)]
    fn to_ascii_upper(self) -> Self {
        self.to_ascii_uppercase()
    }
}

impl PathChar for u16 {
    const IS_U16: bool = true;
    const DOT: &'static [u16] = w!(".");
    const DOT_DOT: &'static [u16] = w!("..");
    const DOT_SLASH: &'static [u16] = w!("./");
    const SLASH: &'static [u16] = w!("/");
    const SLASH_SLASH: &'static [u16] = w!("//");
    const BACKSLASH: &'static [u16] = w!("\\");
    const UNC: &'static [u16] = w!("UNC");
    #[inline(always)]
    fn as_u32(self) -> u32 {
        self as u32
    }
}
