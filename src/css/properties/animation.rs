use crate as css;
use crate::CSSString;
use crate::css_properties::custom::{
    EnvironmentVariable, TokenList, TokenOrValue, UnparsedProperty, Variable,
};
use crate::css_properties::{Property, PropertyId};
use crate::css_values::easing::EasingFunction;
use crate::css_values::ident::{CustomIdent, DashedIdent, is_reserved_custom_ident};
use crate::css_values::number::{CSSNumber, CSSNumberFns};
use crate::css_values::time::Time;
use crate::generics::CssEql;
use crate::{Parser, PrintErr, Printer, Token};
use bun_core::strings;

/// A value for the [animation](https://drafts.csswg.org/css-animations/#animation) shorthand property.
#[derive(CssEql)]
pub struct Animation<'bump> {
    /// The animation name.
    pub name: AnimationName<'bump>,
    /// The animation duration.
    pub(crate) duration: Time,
    /// The easing function for the animation.
    pub(crate) timing_function: EasingFunction,
    /// The number of times the animation will run.
    pub(crate) iteration_count: AnimationIterationCount,
    /// The direction of the animation.
    pub(crate) direction: AnimationDirection,
    /// The current play state of the animation.
    pub(crate) play_state: AnimationPlayState,
    /// The animation delay.
    pub(crate) delay: Time,
    /// The animation fill mode.
    pub(crate) fill_mode: AnimationFillMode,
    /// The animation timeline.
    pub(crate) timeline: AnimationTimeline<'bump>,
}

impl<'bump> Animation<'bump> {
    pub(crate) fn deep_clone(&self, bump: &bun_alloc::Arena) -> Self {
        Animation {
            name: self.name,
            duration: self.duration,
            timing_function: self.timing_function.clone(),
            iteration_count: self.iteration_count,
            direction: self.direction,
            play_state: self.play_state,
            delay: self.delay,
            fill_mode: self.fill_mode,
            timeline: self.timeline.deep_clone(bump),
        }
    }

    // PropertyFieldMap omitted: the animation *longhands* (animation-duration,
    // animation-delay, …) are still unparsed-only, so shorthand→longhand
    // expansion has nothing to map to yet. Re-add the field→PropertyIdTag table
    // once those longhand variants land.

    pub fn parse(input: &mut Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        let mut name: Option<AnimationName> = None;
        let mut duration: Option<Time> = None;
        let mut timing_function: Option<EasingFunction> = None;
        let mut iteration_count: Option<AnimationIterationCount> = None;
        let mut direction: Option<AnimationDirection> = None;
        let mut play_state: Option<AnimationPlayState> = None;
        let mut delay: Option<Time> = None;
        let mut fill_mode: Option<AnimationFillMode> = None;
        let mut timeline: Option<AnimationTimeline> = None;

        loop {
            if duration.is_none() {
                if let Ok(value) = input.try_parse(|i| i.parse_non_negative(Time::parse)) {
                    duration = Some(value);
                    continue;
                }
            }
            if timing_function.is_none() {
                if let Ok(value) = input.try_parse(EasingFunction::parse) {
                    timing_function = Some(value);
                    continue;
                }
            }
            if delay.is_none() && duration.is_some() {
                if let Ok(value) = input.try_parse(Time::parse) {
                    delay = Some(value);
                    continue;
                }
            }
            if iteration_count.is_none() {
                if let Ok(value) = input.try_parse(AnimationIterationCount::parse) {
                    iteration_count = Some(value);
                    continue;
                }
            }
            if direction.is_none() {
                if let Ok(value) = input.try_parse(AnimationDirection::parse) {
                    direction = Some(value);
                    continue;
                }
            }
            if fill_mode.is_none() {
                if let Ok(value) = input.try_parse(AnimationFillMode::parse) {
                    fill_mode = Some(value);
                    continue;
                }
            }
            if play_state.is_none() {
                if let Ok(value) = input.try_parse(AnimationPlayState::parse) {
                    play_state = Some(value);
                    continue;
                }
            }
            if name.is_none() {
                if let Ok(value) = input.try_parse(AnimationName::parse) {
                    name = Some(value);
                    continue;
                }
            }
            if timeline.is_none() {
                if let Ok(value) = input.try_parse(AnimationTimeline::parse) {
                    timeline = Some(value);
                    continue;
                }
            }
            break;
        }

        css::Result::Ok(Animation {
            name: name.unwrap_or(AnimationName::None),
            duration: duration.unwrap_or(Time::Seconds(0.0)),
            timing_function: timing_function.unwrap_or(EasingFunction::Ease),
            iteration_count: iteration_count.unwrap_or(AnimationIterationCount::Number(1.0)),
            direction: direction.unwrap_or(AnimationDirection::Normal),
            play_state: play_state.unwrap_or(AnimationPlayState::Running),
            delay: delay.unwrap_or(Time::Seconds(0.0)),
            fill_mode: fill_mode.unwrap_or(AnimationFillMode::None),
            timeline: timeline.unwrap_or(AnimationTimeline::Auto),
        })
    }

    pub fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        // Extract the inner string slice up front so both the ident and
        // string variants share one code path.
        let name_str: Option<&[u8]> = match &self.name {
            AnimationName::None => None,
            AnimationName::Ident(ident) => Some(ident.v),
            AnimationName::String(s) => Some(s),
        };

        // Unlike lightningcss — which only emits the components when a name is
        // present and relies on its declaration handler to never serialize a
        // name-less shorthand — Bun prints the `Animation` struct directly, so
        // the components must be emitted even when the name is `none`; otherwise
        // `animation: 2s` would collapse to `none` and lose its duration. The
        // keyword-disambiguation checks (a name spelled like a component keyword
        // forces that component to be shown) only apply when there is a name.
        let mut wrote_any = false;
        macro_rules! space {
            () => {
                if wrote_any {
                    dest.write_char(b' ')?;
                }
            };
        }

        if !self.duration.is_zero() || !self.delay.is_zero() {
            space!();
            self.duration.to_css(dest)?;
            wrote_any = true;
        }

        if !self.timing_function.is_ease() || name_str.is_some_and(EasingFunction::is_ident) {
            space!();
            self.timing_function.to_css(dest)?;
            wrote_any = true;
        }

        if !self.delay.is_zero() {
            space!();
            self.delay.to_css(dest)?;
            wrote_any = true;
        }

        if self.iteration_count != AnimationIterationCount::default()
            || name_str.is_some_and(|n| strings::eql_case_insensitive_ascii(n, b"infinite", true))
        {
            space!();
            self.iteration_count.to_css(dest)?;
            wrote_any = true;
        }

        if self.direction != AnimationDirection::default()
            || name_str.is_some_and(|n| {
                css::parse_utility::parse_string::<AnimationDirection>(
                    dest.arena,
                    n,
                    AnimationDirection::parse,
                )
                .is_ok()
            })
        {
            space!();
            self.direction.to_css(dest)?;
            wrote_any = true;
        }

        if self.fill_mode != AnimationFillMode::default()
            || name_str.is_some_and(|n| {
                !strings::eql_case_insensitive_ascii(n, b"none", true)
                    && css::parse_utility::parse_string::<AnimationFillMode>(
                        dest.arena,
                        n,
                        AnimationFillMode::parse,
                    )
                    .is_ok()
            })
        {
            space!();
            self.fill_mode.to_css(dest)?;
            wrote_any = true;
        }

        if self.play_state != AnimationPlayState::default()
            || name_str.is_some_and(|n| {
                css::parse_utility::parse_string::<AnimationPlayState>(
                    dest.arena,
                    n,
                    AnimationPlayState::parse,
                )
                .is_ok()
            })
        {
            space!();
            self.play_state.to_css(dest)?;
            wrote_any = true;
        }

        // A `none` name is redundant once other components were written, so only
        // emit the name when it is a real name or nothing else was written.
        if !matches!(self.name, AnimationName::None) || !wrote_any {
            space!();
            self.name.to_css(dest)?;
        }

        if !matches!(self.name, AnimationName::None)
            && self.timeline != AnimationTimeline::default()
        {
            dest.write_char(b' ')?;
            self.timeline.to_css(dest)?;
        }

        Ok(())
    }
}

/// A value for the [animation-name](https://drafts.csswg.org/css-animations/#animation-name) property.
#[derive(Clone, Copy, css::CssEql, css::generics::CssHash, css::DeepClone)]
pub enum AnimationName<'bump> {
    /// The `none` keyword.
    None,
    /// An identifier of a `@keyframes` rule.
    Ident(CustomIdent<'bump>),
    /// A `<string>` name of a `@keyframes` rule.
    String(CSSString<'bump>),
}

impl<'bump> AnimationName<'bump> {
    pub fn parse(input: &mut Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        // `none` keyword, then `<string>`, else `<custom-ident>`.
        if input
            .try_parse(|i| i.expect_ident_matching(b"none"))
            .is_ok()
        {
            return Ok(AnimationName::None);
        }
        if let Ok(s) = input.try_parse(|i| i.expect_string()) {
            return Ok(AnimationName::String(s));
        }
        let ident = CustomIdent::parse(input)?;
        Ok(AnimationName::Ident(ident))
    }

    pub fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        let css_module_animation_enabled = if let Some(css_module) = &dest.css_module {
            css_module.config.animation
        } else {
            false
        };

        match self {
            AnimationName::None => return dest.write_str("none"),
            AnimationName::Ident(s) => {
                return s.to_css_with_options(dest, css_module_animation_enabled);
            }
            AnimationName::String(name) => {
                // CSS-wide keywords and `none` cannot remove quotes
                if strings::eql_case_insensitive_ascii_check_length(name, b"none")
                    || is_reserved_custom_ident(name)
                {
                    return dest.serialize_string(name);
                }

                return dest.write_ident(name, css_module_animation_enabled);
            }
        }
    }
}

/// The raw-token fallback of `animation` and `animation-name`. In a CSS module it tags the keyframes names.
#[cold]
pub(crate) fn parse_unparsed<'bump>(
    property_id: PropertyId<'bump>,
    input: &mut Parser<'_, 'bump>,
    options: &css::ParserOptions,
) -> css::Result<'bump, Property<'bump>> {
    let mut unparsed = UnparsedProperty::parse(property_id, input, options)?;
    if input.flags.css_modules() {
        tag_names(&mut unparsed.value);
    }
    Ok(Property::Unparsed(unparsed))
}

fn tag_names(tokens: &mut TokenList) {
    let loses_quotes = |token: &TokenOrValue| {
        matches!(token, TokenOrValue::AnimationName(AnimationName::String(_)))
    };
    let separates = |token: &TokenOrValue| {
        matches!(
            token,
            TokenOrValue::Token(Token::Whitespace(_) | Token::Comma)
        )
    };
    for mut token in core::mem::take(&mut tokens.v) {
        match &mut token {
            TokenOrValue::Token(Token::Ident(ident)) if !is_keyword(ident) => {
                if let Some(ident) = CustomIdent::new(ident) {
                    token = TokenOrValue::AnimationName(AnimationName::Ident(ident));
                }
            }
            TokenOrValue::Token(Token::QuotedString(name)) => {
                token = TokenOrValue::AnimationName(AnimationName::String(name));
            }
            TokenOrValue::Var(Variable {
                fallback: Some(fallback),
                ..
            })
            | TokenOrValue::Env(EnvironmentVariable {
                fallback: Some(fallback),
                ..
            }) => tag_names(fallback),
            _ => {}
        }
        if let Some(last) = tokens.v.last()
            && (loses_quotes(last) || loses_quotes(&token))
            && !separates(last)
            && !separates(&token)
        {
            tokens.v.push(TokenOrValue::Token(Token::Whitespace(b" ")));
        }
        tokens.v.push(token);
    }
}

/// Whether `ident` is a keyword of the `animation` shorthand and so not the name of a `@keyframes` rule.
fn is_keyword(ident: &[u8]) -> bool {
    EasingFunction::is_ident(ident)
        || <AnimationDirection as css::EnumProperty>::from_ascii_case_insensitive(ident).is_some()
        || <AnimationFillMode as css::EnumProperty>::from_ascii_case_insensitive(ident).is_some()
        || <AnimationPlayState as css::EnumProperty>::from_ascii_case_insensitive(ident).is_some()
        || strings::eql_any_case_insensitive_ascii(ident, &[b"infinite", b"auto", b"none"])
}

/// A value for the [animation-iteration-count](https://drafts.csswg.org/css-animations/#animation-iteration-count) property.
#[derive(Clone, Copy, PartialEq)]
pub enum AnimationIterationCount {
    /// The animation will repeat the specified number of times.
    Number(CSSNumber),
    /// The animation will repeat forever.
    Infinite,
}

impl AnimationIterationCount {
    // Port of `css.DeriveParse(@This()).parse` — payload (`number: f32`) declared
    // first, single void variant (`infinite`) last → try number, then ident.
    pub fn parse<'bump>(input: &mut Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        if let Ok(v) = input.try_parse(|i| i.parse_non_negative(CSSNumberFns::parse)) {
            return Ok(AnimationIterationCount::Number(v));
        }
        input.expect_ident_matching(b"infinite")?;
        Ok(AnimationIterationCount::Infinite)
    }

    // Port of `css.DeriveToCss(@This()).toCss`.
    pub fn to_css(self, dest: &mut Printer) -> Result<(), PrintErr> {
        match self {
            AnimationIterationCount::Number(n) => CSSNumberFns::to_css(n, dest),
            AnimationIterationCount::Infinite => dest.write_str(b"infinite"),
        }
    }

    pub(crate) fn default() -> AnimationIterationCount {
        AnimationIterationCount::Number(1.0)
    }
}

/// A value for the [animation-direction](https://drafts.csswg.org/css-animations/#animation-direction) property.
#[derive(Clone, Copy, PartialEq, Eq, Hash, css::DefineEnumProperty)]
pub enum AnimationDirection {
    /// The animation is played as specified
    Normal,
    /// The animation is played in reverse.
    Reverse,
    /// The animation iterations alternate between forward and reverse.
    Alternate,
    /// The animation iterations alternate between forward and reverse, with reverse occurring first.
    AlternateReverse, // css: "alternate-reverse"
}

impl AnimationDirection {
    pub(crate) fn default() -> AnimationDirection {
        AnimationDirection::Normal
    }
}

/// A value for the [animation-play-state](https://drafts.csswg.org/css-animations/#animation-play-state) property.
#[derive(Clone, Copy, PartialEq, Eq, Hash, css::DefineEnumProperty)]
pub enum AnimationPlayState {
    /// The animation is playing.
    Running,
    /// The animation is paused.
    Paused,
}

impl AnimationPlayState {
    pub(crate) fn default() -> AnimationPlayState {
        AnimationPlayState::Running
    }
}

/// A value for the [animation-fill-mode](https://drafts.csswg.org/css-animations/#animation-fill-mode) property.
#[derive(Clone, Copy, PartialEq, Eq, Hash, css::DefineEnumProperty)]
pub enum AnimationFillMode {
    /// The animation has no effect while not playing.
    None,
    /// After the animation, the ending values are applied.
    Forwards,
    /// Before the animation, the starting values are applied.
    Backwards,
    /// Both forwards and backwards apply.
    Both,
}

impl AnimationFillMode {
    pub(crate) fn default() -> AnimationFillMode {
        AnimationFillMode::None
    }
}

/// A value for the [animation-timeline](https://drafts.csswg.org/css-animations-2/#animation-timeline) property.
#[derive(PartialEq, Eq)]
pub enum AnimationTimeline<'bump> {
    /// The animation's timeline is a DocumentTimeline, more specifically the default document timeline.
    Auto,
    /// The animation is not associated with a timeline.
    None,
    /// A timeline referenced by name.
    DashedIdent(DashedIdent<'bump>),
}

impl<'bump> AnimationTimeline<'bump> {
    pub fn parse(input: &mut Parser<'_, 'bump>) -> css::Result<'bump, Self> {
        let state = input.state();
        if let Ok(ident) = input.expect_ident() {
            if strings::eql_case_insensitive_ascii_check_length(ident, b"auto") {
                return Ok(AnimationTimeline::Auto);
            }
            if strings::eql_case_insensitive_ascii_check_length(ident, b"none") {
                return Ok(AnimationTimeline::None);
            }
            input.reset(&state);
        } else {
            input.reset(&state);
        }
        DashedIdent::parse(input).map(AnimationTimeline::DashedIdent)
    }

    pub fn to_css(&self, dest: &mut Printer) -> Result<(), PrintErr> {
        match self {
            AnimationTimeline::Auto => dest.write_str(b"auto"),
            AnimationTimeline::None => dest.write_str(b"none"),
            AnimationTimeline::DashedIdent(d) => d.to_css(dest),
        }
    }

    pub(crate) fn default() -> AnimationTimeline<'bump> {
        AnimationTimeline::Auto
    }

    pub(crate) fn deep_clone(&self, _bump: &bun_alloc::Arena) -> Self {
        match self {
            AnimationTimeline::Auto => AnimationTimeline::Auto,
            AnimationTimeline::None => AnimationTimeline::None,
            AnimationTimeline::DashedIdent(d) => AnimationTimeline::DashedIdent(*d),
        }
    }
}
