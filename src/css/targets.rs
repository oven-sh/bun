use crate as css;
use crate::VendorPrefix;

use bun_core;
use bun_core::strings;

/// Target browsers and features to compile.
#[derive(Debug, Clone, Copy, Default)]
pub struct Targets {
    /// Browser targets to compile the CSS for.
    pub browsers: Option<Browsers>,
    /// Features that should always be compiled, even when supported by targets.
    pub include: Features,
    /// Features that should never be compiled, even when unsupported by targets.
    pub exclude: Features,
    /// Keep what the source has for `LEGACY_BROWSERS`, without compiling anything for them.
    pub keep_legacy: bool,
}

impl Targets {
    fn for_browsers(browsers: &Browsers) -> Targets {
        Targets {
            browsers: Some(*browsers),
            // Their polyfills break a page in a browser that has the feature. That of `light-dark()`
            // needs a compiled `color-scheme` on the element, and `:lang()` ignores `dir`.
            exclude: Features::LIGHT_DARK | Features::DIR_SELECTOR,
            ..Default::default()
        }
    }

    /// Set a sane default for bundler
    pub(crate) fn runtime_default() -> Targets {
        Targets {
            browsers: None,
            ..Default::default()
        }
    }

    #[cfg(debug_assertions)]
    fn parse_debug_target(val_: &[u8]) -> Option<u32> {
        let val = strings::trim(val_, b" \n\r\t");
        if val.is_empty() {
            return None;
        }
        if strings::eql_case_insensitive_ascii(val, b"null", true) {
            return None;
        }

        let mut lhs: u32 = 0;

        let mut i: usize = 0;
        for (j, &c) in val.iter().enumerate() {
            if !c.is_ascii_digit() {
                i = j;
                lhs = strings::parse_int::<u32>(&val[0..j], 10).expect("invalid bytes");
                break;
            }
        }
        if i >= val.len() {
            lhs = strings::parse_int::<u32>(val, 10).expect("invalid bytes");
            return Some(lhs);
        }
        if val[i] != b' ' {
            panic!("bad string");
        }
        i += 1;
        if val[i] != b'<' || i + 1 >= val.len() || val[i + 1] != b'<' {
            panic!("bad string");
        }
        i += 2;
        if val[i] != b' ' {
            panic!("bad string");
        }
        i += 1;
        let rhs: u32 = strings::parse_int::<u32>(&val[i..], 10).expect("invalid bytes");
        Some(lhs << rhs)
    }

    /// `css_target` is the option of that name.
    pub fn for_bundler(target: bun_ast::Target, css_target: Option<&Browsers>) -> Targets {
        if let Some(browsers) = css_target {
            if *browsers == Browsers::default() {
                return Self::runtime_default();
            }
            return Self::for_browsers(browsers);
        }
        #[cfg(debug_assertions)]
        {
            let mut browsers = Browsers::default();
            let mut has_any = false;
            macro_rules! check_field {
                ($field:ident, $env:literal) => {
                    if let Some(val) = bun_core::getenv_z_any_case(bun_core::zstr!($env)) {
                        browsers.$field = Self::parse_debug_target(val);
                        has_any = true;
                    }
                };
            }
            check_field!(android, "BUN_DEBUG_CSS_TARGET_android");
            check_field!(chrome, "BUN_DEBUG_CSS_TARGET_chrome");
            check_field!(edge, "BUN_DEBUG_CSS_TARGET_edge");
            check_field!(firefox, "BUN_DEBUG_CSS_TARGET_firefox");
            check_field!(ie, "BUN_DEBUG_CSS_TARGET_ie");
            check_field!(ios_saf, "BUN_DEBUG_CSS_TARGET_ios_saf");
            check_field!(opera, "BUN_DEBUG_CSS_TARGET_opera");
            check_field!(safari, "BUN_DEBUG_CSS_TARGET_safari");
            check_field!(samsung, "BUN_DEBUG_CSS_TARGET_samsung");
            if has_any {
                return Targets {
                    browsers: Some(browsers),
                    ..Default::default()
                };
            }
        }
        use bun_ast::Target as T;
        match target {
            T::Node | T::Bun => Self::runtime_default(),
            T::Browser | T::BunMacro | T::ServerComponentsSsr => Targets {
                keep_legacy: true,
                ..Self::for_browsers(&BROWSER_DEFAULT)
            },
        }
    }

    /// The browsers that must all support something before it replaces its fallback.
    pub(crate) fn fallback_browsers(&self) -> Option<&Browsers> {
        if self.keep_legacy {
            return Some(&LEGACY_BROWSERS);
        }
        self.browsers.as_ref()
    }

    /// The targets to generate the fallbacks of an image for, if any.
    pub(crate) fn for_image_fallbacks(&self, has_fallback: bool) -> Option<Targets> {
        if !has_fallback {
            return Some(*self);
        }
        // A fallback for legacy browsers does not replace the prefixes that `browsers` need.
        self.keep_legacy.then_some(Targets {
            exclude: self.exclude | Features::COLORS,
            ..*self
        })
    }

    pub(crate) fn prefixes(
        &self,
        prefix: VendorPrefix,
        feature: css::prefixes::Feature,
    ) -> VendorPrefix {
        if prefix.contains(VendorPrefix::NONE) && !self.exclude.contains(Features::VENDOR_PREFIXES)
        {
            if self.include.contains(Features::VENDOR_PREFIXES) {
                VendorPrefix::all()
            } else {
                if let Some(b) = self.browsers {
                    feature.prefixes_for(&b.clamped_to_prefix_table())
                } else {
                    prefix
                }
            }
        } else {
            prefix
        }
    }

    pub(crate) fn should_compile_logical(&self, feature: css::compat::Feature) -> bool {
        self.should_compile(feature, Features::LOGICAL_PROPERTIES)
    }

    pub(crate) fn should_compile(&self, feature: css::compat::Feature, flag: Features) -> bool {
        self.include.contains(flag)
            || (!self.exclude.contains(flag) && !self.is_compatible(feature))
    }

    pub(crate) fn should_compile_same(&self, compat_feature: css::compat::Feature) -> bool {
        // PERF: runtime dispatch (a const-generic param
        // would need #[derive(ConstParamTy)] on compat::Feature).
        let target_feature: Features = Features::from_compat(compat_feature);
        self.should_compile(compat_feature, target_feature)
    }

    pub(crate) fn should_compile_selectors(&self) -> bool {
        self.include.intersects(Features::SELECTORS)
            || (!self.exclude.contains(Features::SELECTORS) && self.browsers.is_some())
    }

    pub(crate) fn is_compatible(&self, feature: css::compat::Feature) -> bool {
        if let Some(targets) = &self.browsers {
            return feature.is_compatible(targets);
        }
        true
    }
}

/// Browser versions to compile CSS for.
///
/// Versions are represented as a single 24-bit integer, with one byte
/// per `major.minor.patch` component.
///
/// # Example
///
/// This example represents a target of Safari 13.2.0.
///
/// ```ignore
/// Browsers {
///   safari: Some((13 << 16) | (2 << 8)),
///   ..Browsers::default()
/// }
/// ```
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Browsers {
    pub android: Option<u32>,
    pub chrome: Option<u32>,
    pub edge: Option<u32>,
    pub firefox: Option<u32>,
    pub ie: Option<u32>,
    pub ios_saf: Option<u32>,
    pub opera: Option<u32>,
    pub safari: Option<u32>,
    pub samsung: Option<u32>,
}

const fn version(major: u32, minor: u32) -> Option<u32> {
    Some((major << 16) | (minor << 8))
}

/// Vite 8's default target, "baseline-widely-available".
const BROWSER_DEFAULT: Browsers = Browsers {
    android: None,
    chrome: version(111, 0),
    edge: version(111, 0),
    firefox: version(114, 0),
    ie: None,
    ios_saf: version(16, 4),
    opera: None,
    safari: version(16, 4),
    samsung: None,
};

/// The default target of Bun 1.4, plus iOS so that it covers every browser of `BROWSER_DEFAULT`.
const LEGACY_BROWSERS: Browsers = Browsers {
    android: None,
    chrome: version(80, 0),
    edge: version(80, 0),
    firefox: version(78, 0),
    ie: None,
    ios_saf: version(14, 0),
    opera: version(67, 0),
    safari: version(14, 0),
    samsung: None,
};

/// The browsers of `es2015` and the years after it.
/// Adapted from https://github.com/vitejs/vite/blob/ac329685bba229e1ff43e3d96324f817d48abe48/packages/vite/src/node/plugins/css.ts#L3335
const ES_YEARS: [&[u8]; 9] = [
    b"chrome49,edge13,safari10,ios10,firefox44,opera36",
    b"chrome50,edge13,safari10,ios10,firefox43,opera37",
    b"chrome58,edge15,safari11,ios11,firefox52,opera45",
    b"chrome63,edge79,safari12,ios12,firefox58,opera50",
    b"chrome73,edge79,safari12.1,ios12.2,firefox64,opera60",
    b"chrome80,edge80,safari14.1,ios14.5,firefox80,opera67",
    b"chrome85,edge85,safari14.1,ios14.5,firefox80,opera71",
    b"chrome94,edge94,safari16.4,ios16.4,firefox93,opera80",
    b"chrome110,edge110,safari16.4,ios16.4,firefox115,opera96",
];

/// What follows the rejected target in an error message.
pub const EXPECTED_TARGET: &str = "Expected a browser and version like \"chrome120\" or \"safari16.4\", \"es2015\" to \"es2023\", or \"esnext\"";

impl Browsers {
    /// In `prefixes.rs`, the range of a prefix that is still needed ends at these versions, the
    /// newest in its data. Raise them when that file is generated again.
    fn clamped_to_prefix_table(&self) -> Browsers {
        Browsers {
            chrome: self.chrome.min(version(130, 0)),
            edge: self.edge.min(version(127, 0)),
            // That of Firefox for Android, whose data ends before the desktop's.
            firefox: self.firefox.min(version(127, 0)),
            ios_saf: self.ios_saf.min(version(18, 0)),
            safari: self.safari.min(version(18, 0)),
            ..*self
        }
    }

    /// Adds comma-separated esbuild targets, keeping the oldest version of each browser.
    /// The error is the target that is not valid.
    pub fn add_targets<'a>(&mut self, targets: &'a [u8]) -> Result<(), &'a [u8]> {
        for target in strings::split(targets, b",") {
            let target = target.trim_ascii();
            self.add_target(target).ok_or(target)?;
        }
        Ok(())
    }

    fn add_target(&mut self, target: &[u8]) -> Option<()> {
        let digit = target.iter().position(u8::is_ascii_digit);
        let (name, number) = target.split_at(digit.unwrap_or(target.len()));
        let slot = match &*name.to_ascii_lowercase() {
            b"esnext" => return number.is_empty().then_some(()),
            b"es" => {
                let year = bun_core::parse_unsigned::<usize>(number, 10).ok()?;
                return self
                    .add_targets(ES_YEARS.get(year.checked_sub(2015)?)?)
                    .ok();
            }
            b"chrome" => &mut self.chrome,
            b"edge" => &mut self.edge,
            b"firefox" => &mut self.firefox,
            b"ie" => &mut self.ie,
            b"ios" => &mut self.ios_saf,
            b"opera" => &mut self.opera,
            b"safari" => &mut self.safari,
            _ => return None,
        };

        let mut version = 0;
        let mut shifts = [16, 8, 0].into_iter();
        for part in strings::split(number, b".") {
            if !part.iter().all(u8::is_ascii_digit) {
                return None;
            }
            let part = bun_core::parse_unsigned::<u16>(part, 10).ok()?;
            version |= match shifts.next()? {
                16 => u32::from(part) << 16,
                // No feature arrives this late in a release, as in `chrome120.0.6099`.
                shift => u32::from(part.min(255)) << shift,
            };
        }
        *slot = Some(slot.map_or(version, |oldest| oldest.min(version)));
        Some(())
    }
}

bitflags::bitflags! {
    /// Autogenerated by build-prefixes.js
    /// Features to explicitly enable or disable.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct Features: u32 {
        const NESTING                           = 1 << 0;
        const NOT_SELECTOR_LIST                 = 1 << 1;
        const DIR_SELECTOR                      = 1 << 2;
        const LANG_SELECTOR_LIST                = 1 << 3;
        const IS_SELECTOR                       = 1 << 4;
        const TEXT_DECORATION_THICKNESS_PERCENT = 1 << 5;
        const MEDIA_INTERVAL_SYNTAX             = 1 << 6;
        const MEDIA_RANGE_SYNTAX                = 1 << 7;
        const CUSTOM_MEDIA_QUERIES              = 1 << 8;
        const CLAMP_FUNCTION                    = 1 << 9;
        const COLOR_FUNCTION                    = 1 << 10;
        const OKLAB_COLORS                      = 1 << 11;
        const LAB_COLORS                        = 1 << 12;
        const P3_COLORS                         = 1 << 13;
        const HEX_ALPHA_COLORS                  = 1 << 14;
        const SPACE_SEPARATED_COLOR_NOTATION    = 1 << 15;
        const FONT_FAMILY_SYSTEM_UI             = 1 << 16;
        const DOUBLE_POSITION_GRADIENTS         = 1 << 17;
        const VENDOR_PREFIXES                   = 1 << 18;
        const LOGICAL_PROPERTIES                = 1 << 19;
        const LIGHT_DARK                        = 1 << 20;

        const SELECTORS = Self::NESTING.bits()
            | Self::NOT_SELECTOR_LIST.bits()
            | Self::DIR_SELECTOR.bits()
            | Self::LANG_SELECTOR_LIST.bits()
            | Self::IS_SELECTOR.bits();

        const MEDIA_QUERIES = Self::MEDIA_INTERVAL_SYNTAX.bits()
            | Self::MEDIA_RANGE_SYNTAX.bits()
            | Self::CUSTOM_MEDIA_QUERIES.bits();

        const COLORS = Self::COLOR_FUNCTION.bits()
            | Self::OKLAB_COLORS.bits()
            | Self::LAB_COLORS.bits()
            | Self::P3_COLORS.bits()
            | Self::HEX_ALPHA_COLORS.bits()
            | Self::SPACE_SEPARATED_COLOR_NOTATION.bits()
            | Self::LIGHT_DARK.bits();
    }
}

impl Default for Features {
    fn default() -> Self {
        Features::empty()
    }
}

impl Features {
    /// Map a `compat::Feature` enum variant to the same-named `Features` bitflag.
    ///
    /// The variant is taken at runtime, so the table is
    /// hand-written: every `compat::Feature` whose snake_case tag matches a
    /// `Features` field gets an arm; any other variant is a programmer error.
    pub(crate) fn from_compat(compat_feature: css::compat::Feature) -> Features {
        use css::compat::Feature;
        match compat_feature {
            Feature::Nesting => Features::NESTING,
            Feature::NotSelectorList => Features::NOT_SELECTOR_LIST,
            Feature::DirSelector => Features::DIR_SELECTOR,
            Feature::LangSelectorList => Features::LANG_SELECTOR_LIST,
            Feature::IsSelector => Features::IS_SELECTOR,
            Feature::TextDecorationThicknessPercent => Features::TEXT_DECORATION_THICKNESS_PERCENT,
            Feature::MediaIntervalSyntax => Features::MEDIA_INTERVAL_SYNTAX,
            Feature::MediaRangeSyntax => Features::MEDIA_RANGE_SYNTAX,
            Feature::CustomMediaQueries => Features::CUSTOM_MEDIA_QUERIES,
            Feature::ClampFunction => Features::CLAMP_FUNCTION,
            Feature::ColorFunction => Features::COLOR_FUNCTION,
            Feature::OklabColors => Features::OKLAB_COLORS,
            Feature::LabColors => Features::LAB_COLORS,
            Feature::P3Colors => Features::P3_COLORS,
            Feature::HexAlphaColors => Features::HEX_ALPHA_COLORS,
            Feature::SpaceSeparatedColorNotation => Features::SPACE_SEPARATED_COLOR_NOTATION,
            Feature::FontFamilySystemUi => Features::FONT_FAMILY_SYSTEM_UI,
            Feature::DoublePositionGradients => Features::DOUBLE_POSITION_GRADIENTS,
            Feature::LightDark => Features::LIGHT_DARK,
            // A tag with no matching `Features` field is a programmer error,
            // guarded by a runtime unreachable.
            _ => unreachable!(
                "compat::Feature::{:?} has no same-named targets::Features flag",
                compat_feature
            ),
        }
    }
}
