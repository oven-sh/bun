use bun_core::strings;

use crate::VendorPrefix;
use crate::css_properties::background::BackgroundProperty;
use crate::css_properties::border::BorderProperty;
use crate::css_properties::border_image::BorderImageProperty;
use crate::css_properties::custom::CustomPropertyName;
use crate::css_properties::{Property, PropertyId};

/// A set of the longhands that an `@supports` rule with a color fallback can set.
#[derive(Clone, Copy, Default)]
pub(crate) struct Longhands(u64);

impl Longhands {
    const BORDER_IMAGE_SHIFT: u32 = 24;
    const BACKGROUND_SHIFT: u32 = 32;
    const UNKNOWN_BACKGROUND: u64 = 1 << 48;
    const BOX_SHADOW: u64 = 1 << 49;
    const COLOR: u64 = 1 << 50;
    const TEXT_SHADOW: u64 = 1 << 51;
    const FILTER: u64 = 1 << 52;
    const BACKDROP_FILTER: u64 = 1 << 53;

    pub(crate) fn of(property_id: PropertyId) -> Self {
        let border_image =
            |image: BorderImageProperty| u64::from(image.bits()) << Self::BORDER_IMAGE_SHIFT;
        let background =
            |background: BackgroundProperty| u64::from(background.bits()) << Self::BACKGROUND_SHIFT;

        let tag = property_id.tag();
        Longhands(match property_id {
            PropertyId::Custom(CustomPropertyName::Custom(_)) => 0,
            PropertyId::Custom(CustomPropertyName::Unknown(name)) => {
                return Self::of_unknown(name.v);
            }
            PropertyId::Color => Self::COLOR,
            PropertyId::TextShadow => Self::TEXT_SHADOW,
            PropertyId::BoxShadow(_) => Self::BOX_SHADOW,
            PropertyId::Filter(_) => Self::FILTER,
            PropertyId::BackdropFilter(_) => Self::BACKDROP_FILTER,
            PropertyId::BackgroundClip(_) => background(BackgroundProperty::CLIP),
            PropertyId::Background => {
                background(BackgroundProperty::all()) | Self::UNKNOWN_BACKGROUND
            }
            PropertyId::Border => {
                u64::from(BorderProperty::BORDER.bits()) | border_image(BorderImageProperty::all())
            }
            _ => {
                BorderProperty::try_from_property_id(tag).map_or(0, |border| border.bits().into())
                    | BorderImageProperty::try_from_property_id(tag).map_or(0, border_image)
                    | BackgroundProperty::try_from_property_id(property_id).map_or(0, background)
            }
        })
    }

    fn of_unknown(name: &[u8]) -> Self {
        let (prefix, name) = VendorPrefix::strip_from(name);
        match PropertyId::from_string(name) {
            PropertyId::Custom(_) => {}
            // `-webkit-background-size`
            known => return Self::of(known),
        }
        if strings::starts_with_case_insensitive_ascii(name, b"background-") {
            Longhands(Self::UNKNOWN_BACKGROUND)
        } else if prefix != VendorPrefix::NONE
            && strings::starts_with_case_insensitive_ascii(name, b"border-")
        {
            // `-webkit-border-start`
            Longhands(BorderProperty::all().bits().into())
        } else {
            Longhands::default()
        }
    }

    /// Empty if a browser with P3 colors may drop the declaration.
    pub(crate) fn always_set_by(declaration: &Property) -> Self {
        if declaration.resets_all() {
            return Longhands(u64::MAX);
        }
        let property_id = declaration.property_id();
        let is_always_valid = match declaration {
            Property::Unparsed(unparsed) => {
                unparsed.is_always_valid() || unparsed.value.is_any_keyword(&[b"revert"])
            }
            Property::Custom(_) => false,
            _ => true,
        };
        if is_always_valid && property_id.prefix().or_none().contains(VendorPrefix::NONE) {
            Self::of(property_id)
        } else {
            Longhands::default()
        }
    }

    /// A logical side can be any physical side.
    pub(crate) fn in_any_writing_mode(self) -> Self {
        let mut longhands = self;
        for (block, inline, physical) in [
            (
                BorderProperty::BORDER_BLOCK_COLOR,
                BorderProperty::BORDER_INLINE_COLOR,
                BorderProperty::BORDER_COLOR,
            ),
            (
                BorderProperty::BORDER_BLOCK_WIDTH,
                BorderProperty::BORDER_INLINE_WIDTH,
                BorderProperty::BORDER_WIDTH,
            ),
            (
                BorderProperty::BORDER_BLOCK_STYLE,
                BorderProperty::BORDER_INLINE_STYLE,
                BorderProperty::BORDER_STYLE,
            ),
        ] {
            if self.0 & u64::from((block | inline).bits()) != 0 {
                longhands.0 |= u64::from(physical.bits());
            }
        }
        longhands
    }

    pub(crate) fn contains(self, other: Self) -> bool {
        self.0 & other.0 == other.0
    }

    pub(crate) fn intersects(self, other: Self) -> bool {
        self.0 & other.0 != 0
    }

    pub(crate) fn insert(&mut self, other: Self) {
        self.0 |= other.0;
    }
}
