use std::collections::HashMap;

use gpui::{
    AbsoluteLength, BoxShadow, CursorStyle, DefiniteLength, FontStyle, FontWeight, Hsla,
    InteractiveElement, Length, Overflow, Pixels, Refineable, StatefulInteractiveElement,
    StyleRefinement, Styled, UnderlineStyle, Visibility, point, px, relative, rgba,
};
use serde::Deserialize;

/// What a `className` resolves against at render time.
#[derive(Clone, Copy, Debug)]
pub(crate) struct StyleContext {
    pub width: Pixels,
    pub dark: bool,
}

impl Default for StyleContext {
    fn default() -> Self {
        Self {
            width: px(1024.),
            dark: false,
        }
    }
}

/// The compiled `styles.json` (version 2), indexed by class name.
#[derive(Default)]
pub(crate) struct Styles {
    rules: Vec<Rule>,
    index: HashMap<String, Vec<usize>>,
}

#[derive(Deserialize)]
struct StyleFile {
    version: u32,
    rules: Vec<Rule>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    class_name: String,
    #[serde(default)]
    state: Option<State>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    min_width: Option<f32>,
    #[serde(default)]
    max_width: Option<f32>,
    #[serde(default)]
    dark: bool,
    declarations: Vec<Declaration>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum State {
    Hover,
    Focus,
    FocusVisible,
    Active,
    Disabled,
    GroupHover,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(untagged)]
enum Len {
    Px(f32),
    Rel { rel: f32 },
    Auto(Auto),
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum Auto {
    Auto,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(untagged)]
enum Span {
    Count(u16),
    Full(Full),
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum Full {
    Full,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
struct Shadow {
    x: f32,
    y: f32,
    blur: f32,
    spread: f32,
    color: u32,
    #[serde(default)]
    inset: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "property", content = "value", rename_all = "kebab-case")]
enum Declaration {
    Display(Display),
    Position(Placement),
    Visibility(Shown),
    OverflowX(Flow),
    OverflowY(Flow),
    Top(Len),
    Right(Len),
    Bottom(Len),
    Left(Len),
    Width(Len),
    Height(Len),
    MinWidth(Len),
    MinHeight(Len),
    MaxWidth(Len),
    MaxHeight(Len),
    AspectRatio(f32),
    FlexGrow(f32),
    FlexShrink(f32),
    FlexBasis(Len),
    FlexWrap(Wrapping),
    FlexDirection(Direction),
    AlignItems(Align),
    AlignSelf(Align),
    AlignContent(Align),
    JustifyContent(Align),
    RowGap(Len),
    ColumnGap(Len),
    GridCols(u16),
    GridRows(u16),
    ColSpan(Span),
    RowSpan(Span),
    ColStart(i16),
    ColEnd(i16),
    RowStart(i16),
    RowEnd(i16),
    PaddingTop(Len),
    PaddingRight(Len),
    PaddingBottom(Len),
    PaddingLeft(Len),
    MarginTop(Len),
    MarginRight(Len),
    MarginBottom(Len),
    MarginLeft(Len),
    BorderTopWidth(f32),
    BorderRightWidth(f32),
    BorderBottomWidth(f32),
    BorderLeftWidth(f32),
    BorderStyle(Line),
    BorderColor(u32),
    BorderTopLeftRadius(f32),
    BorderTopRightRadius(f32),
    BorderBottomRightRadius(f32),
    BorderBottomLeftRadius(f32),
    BackgroundColor(u32),
    Color(u32),
    Opacity(f32),
    BoxShadow(Vec<Shadow>),
    ShadowColor(u32),
    RingWidth(f32),
    RingColor(u32),
    OutlineWidth(f32),
    OutlineColor(u32),
    FontSize(f32),
    FontWeight(f32),
    FontStyle(Slant),
    LineHeight(Len),
    TextAlign(TextAlign),
    TextDecorationLine(Decoration),
    TextDecorationColor(u32),
    TextDecorationStyle(Line),
    TextDecorationThickness(f32),
    WhiteSpace(Wrapping),
    TextOverflow(Ellipsis),
    LineClamp(usize),
    Cursor(Cursor),
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Display {
    Block,
    Flex,
    Grid,
    None,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Placement {
    Absolute,
    Relative,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Shown {
    Visible,
    Hidden,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Flow {
    Visible,
    Hidden,
    Scroll,
}

/// `flex-wrap` and `white-space` share their keywords.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Wrapping {
    Wrap,
    Nowrap,
    WrapReverse,
    Normal,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Direction {
    Row,
    RowReverse,
    Column,
    ColumnReverse,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Align {
    Start,
    End,
    Center,
    Stretch,
    Baseline,
    SpaceBetween,
    SpaceAround,
    SpaceEvenly,
}

/// Border and text decoration line styles.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Line {
    Solid,
    Dashed,
    Wavy,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Slant {
    Normal,
    Italic,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Decoration {
    Underline,
    LineThrough,
    None,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Ellipsis {
    Ellipsis,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Cursor {
    Arrow,
    PointingHand,
    IBeam,
    IBeamVertical,
    Crosshair,
    OpenHand,
    ClosedHand,
    NotAllowed,
    ContextMenu,
    DragLink,
    DragCopy,
    ResizeColumn,
    ResizeRow,
    ResizeLeftRight,
    ResizeUpDown,
    ResizeUpLeftDownRight,
    ResizeUpRightDownLeft,
    ResizeLeft,
    ResizeRight,
    ResizeUp,
    ResizeDown,
}

fn color(value: u32) -> Hsla {
    rgba(value).into()
}

impl Len {
    fn length(self) -> Length {
        match self {
            Self::Px(value) => Length::Definite(px(value).into()),
            Self::Rel { rel } => Length::Definite(relative(rel)),
            Self::Auto(_) => Length::Auto,
        }
    }

    fn definite(self) -> Option<DefiniteLength> {
        match self {
            Self::Px(value) => Some(px(value).into()),
            Self::Rel { rel } => Some(relative(rel)),
            Self::Auto(_) => None,
        }
    }
}

/// Shadow, ring and outline compose into one GPUI shadow list, as Tailwind composes them.
#[derive(Clone, Default)]
struct Paint {
    shadow: Option<Vec<Shadow>>,
    shadow_color: Option<u32>,
    ring: Option<f32>,
    ring_color: Option<u32>,
    outline: Option<f32>,
    outline_color: Option<u32>,
    dirty: bool,
}

impl Paint {
    fn finish(&self, style: &mut StyleRefinement) {
        if !self.dirty {
            return;
        }
        // Tailwind's ring and outline default to currentcolor.
        let current = style.text.color.unwrap_or_else(|| color(0x000000ff));
        let mut list: Vec<BoxShadow> = self
            .shadow
            .iter()
            .flatten()
            .map(|shadow| BoxShadow {
                color: self.shadow_color.map_or(color(shadow.color), color),
                offset: point(px(shadow.x), px(shadow.y)),
                blur_radius: px(shadow.blur),
                spread_radius: px(shadow.spread),
                inset: shadow.inset,
            })
            .collect();
        for (width, tint) in [
            (self.ring, self.ring_color),
            (self.outline, self.outline_color),
        ] {
            if let Some(width) = width.filter(|width| *width > 0.) {
                list.push(BoxShadow {
                    color: tint.map_or(current, color),
                    offset: point(px(0.), px(0.)),
                    blur_radius: px(0.),
                    spread_radius: px(width),
                    inset: false,
                });
            }
        }
        style.box_shadow = Some(list);
    }
}

impl Declaration {
    fn apply(&self, mut s: StyleRefinement, paint: &mut Paint) -> StyleRefinement {
        match self {
            Self::Display(Display::Block) => s.block(),
            Self::Display(Display::Flex) => s.flex(),
            Self::Display(Display::Grid) => s.grid(),
            Self::Display(Display::None) => s.hidden(),
            Self::Position(Placement::Absolute) => s.absolute(),
            Self::Position(Placement::Relative) => s.relative(),
            Self::Visibility(shown) => {
                s.visibility = Some(match shown {
                    Shown::Visible => Visibility::Visible,
                    Shown::Hidden => Visibility::Hidden,
                });
                s
            }
            Self::OverflowX(flow) => {
                s.overflow.x = Some(flow.overflow());
                s
            }
            Self::OverflowY(flow) => {
                s.overflow.y = Some(flow.overflow());
                s
            }
            Self::Top(value) => {
                s.inset.top = Some(value.length());
                s
            }
            Self::Right(value) => {
                s.inset.right = Some(value.length());
                s
            }
            Self::Bottom(value) => {
                s.inset.bottom = Some(value.length());
                s
            }
            Self::Left(value) => {
                s.inset.left = Some(value.length());
                s
            }
            Self::Width(value) => s.w(value.length()),
            Self::Height(value) => s.h(value.length()),
            Self::MinWidth(value) => s.min_w(value.length()),
            Self::MinHeight(value) => s.min_h(value.length()),
            Self::MaxWidth(value) => s.max_w(value.length()),
            Self::MaxHeight(value) => s.max_h(value.length()),
            Self::AspectRatio(value) => s.aspect_ratio(*value),
            Self::FlexGrow(value) => s.flex_grow(*value),
            Self::FlexShrink(value) => s.flex_shrink(*value),
            Self::FlexBasis(value) => s.flex_basis(value.length()),
            Self::FlexWrap(Wrapping::Wrap) => s.flex_wrap(),
            Self::FlexWrap(Wrapping::WrapReverse) => s.flex_wrap_reverse(),
            Self::FlexWrap(_) => s.flex_nowrap(),
            Self::FlexDirection(Direction::Row) => s.flex_row(),
            Self::FlexDirection(Direction::RowReverse) => s.flex_row_reverse(),
            Self::FlexDirection(Direction::Column) => s.flex_col(),
            Self::FlexDirection(Direction::ColumnReverse) => s.flex_col_reverse(),
            Self::AlignItems(align) => match align {
                Align::Start => s.items_start(),
                Align::End => s.items_end(),
                Align::Center => s.items_center(),
                Align::Baseline => s.items_baseline(),
                _ => s.items_stretch(),
            },
            Self::AlignSelf(align) => match align {
                Align::Start => s.self_start(),
                Align::End => s.self_end(),
                Align::Center => s.self_center(),
                Align::Baseline => s.self_baseline(),
                _ => s.self_stretch(),
            },
            Self::AlignContent(align) => match align {
                Align::Start => s.content_start(),
                Align::End => s.content_end(),
                Align::Center => s.content_center(),
                Align::SpaceBetween => s.content_between(),
                Align::SpaceAround => s.content_around(),
                Align::SpaceEvenly => s.content_evenly(),
                _ => s.content_stretch(),
            },
            Self::JustifyContent(align) => match align {
                Align::End => s.justify_end(),
                Align::Center => s.justify_center(),
                Align::SpaceBetween => s.justify_between(),
                Align::SpaceAround => s.justify_around(),
                Align::SpaceEvenly => s.justify_evenly(),
                _ => s.justify_start(),
            },
            Self::RowGap(value) => {
                s.gap.height = value.definite();
                s
            }
            Self::ColumnGap(value) => {
                s.gap.width = value.definite();
                s
            }
            Self::GridCols(count) => s.grid_cols(*count),
            Self::GridRows(count) => s.grid_rows(*count),
            Self::ColSpan(Span::Count(count)) => s.col_span(*count),
            Self::ColSpan(Span::Full(_)) => s.col_span_full(),
            Self::RowSpan(Span::Count(count)) => s.row_span(*count),
            Self::RowSpan(Span::Full(_)) => s.row_span_full(),
            Self::ColStart(line) => s.col_start(*line),
            Self::ColEnd(line) => s.col_end(*line),
            Self::RowStart(line) => s.row_start(*line),
            Self::RowEnd(line) => s.row_end(*line),
            Self::PaddingTop(value) => {
                s.padding.top = value.definite();
                s
            }
            Self::PaddingRight(value) => {
                s.padding.right = value.definite();
                s
            }
            Self::PaddingBottom(value) => {
                s.padding.bottom = value.definite();
                s
            }
            Self::PaddingLeft(value) => {
                s.padding.left = value.definite();
                s
            }
            Self::MarginTop(value) => {
                s.margin.top = Some(value.length());
                s
            }
            Self::MarginRight(value) => {
                s.margin.right = Some(value.length());
                s
            }
            Self::MarginBottom(value) => {
                s.margin.bottom = Some(value.length());
                s
            }
            Self::MarginLeft(value) => {
                s.margin.left = Some(value.length());
                s
            }
            Self::BorderTopWidth(value) => {
                s.border_widths.top = Some(absolute(*value));
                s
            }
            Self::BorderRightWidth(value) => {
                s.border_widths.right = Some(absolute(*value));
                s
            }
            Self::BorderBottomWidth(value) => {
                s.border_widths.bottom = Some(absolute(*value));
                s
            }
            Self::BorderLeftWidth(value) => {
                s.border_widths.left = Some(absolute(*value));
                s
            }
            Self::BorderStyle(Line::Dashed) => s.border_dashed(),
            Self::BorderStyle(_) => {
                s.border_style = Some(gpui::BorderStyle::Solid);
                s
            }
            Self::BorderColor(value) => s.border_color(color(*value)),
            Self::BorderTopLeftRadius(value) => {
                s.corner_radii.top_left = Some(absolute(*value));
                s
            }
            Self::BorderTopRightRadius(value) => {
                s.corner_radii.top_right = Some(absolute(*value));
                s
            }
            Self::BorderBottomRightRadius(value) => {
                s.corner_radii.bottom_right = Some(absolute(*value));
                s
            }
            Self::BorderBottomLeftRadius(value) => {
                s.corner_radii.bottom_left = Some(absolute(*value));
                s
            }
            Self::BackgroundColor(value) => s.bg(color(*value)),
            Self::Color(value) => s.text_color(color(*value)),
            Self::Opacity(value) => s.opacity(*value),
            Self::BoxShadow(list) => {
                paint.shadow = Some(list.clone());
                paint.dirty = true;
                s
            }
            Self::ShadowColor(value) => {
                paint.shadow_color = Some(*value);
                paint.dirty = true;
                s
            }
            Self::RingWidth(value) => {
                paint.ring = Some(*value);
                paint.dirty = true;
                s
            }
            Self::RingColor(value) => {
                paint.ring_color = Some(*value);
                paint.dirty = true;
                s
            }
            Self::OutlineWidth(value) => {
                paint.outline = Some(*value);
                paint.dirty = true;
                s
            }
            Self::OutlineColor(value) => {
                paint.outline_color = Some(*value);
                paint.dirty = true;
                s
            }
            Self::FontSize(value) => s.text_size(px(*value)),
            Self::FontWeight(value) => s.font_weight(FontWeight(*value)),
            Self::FontStyle(Slant::Italic) => s.italic(),
            Self::FontStyle(Slant::Normal) => {
                s.text.font_style = Some(FontStyle::Normal);
                s
            }
            Self::LineHeight(value) => match value.definite() {
                Some(height) => s.line_height(height),
                None => s,
            },
            Self::TextAlign(TextAlign::Left) => s.text_left(),
            Self::TextAlign(TextAlign::Center) => s.text_center(),
            Self::TextAlign(TextAlign::Right) => s.text_right(),
            Self::TextDecorationLine(Decoration::Underline) => s.underline(),
            Self::TextDecorationLine(Decoration::LineThrough) => s.line_through(),
            Self::TextDecorationLine(Decoration::None) => {
                s.text.underline = None;
                s.text.strikethrough = None;
                s
            }
            Self::TextDecorationColor(value) => {
                let tint = Some(color(*value));
                if let Some(line) = s.text.strikethrough.as_mut() {
                    line.color = tint;
                }
                s.text.underline.get_or_insert_with(underline).color = tint;
                s
            }
            Self::TextDecorationStyle(Line::Wavy) => s.text_decoration_wavy(),
            Self::TextDecorationStyle(_) => s.text_decoration_solid(),
            Self::TextDecorationThickness(value) => {
                if let Some(line) = s.text.strikethrough.as_mut() {
                    line.thickness = px(*value);
                }
                s.text.underline.get_or_insert_with(underline).thickness = px(*value);
                s
            }
            Self::WhiteSpace(Wrapping::Nowrap) => s.whitespace_nowrap(),
            Self::WhiteSpace(_) => s.whitespace_normal(),
            Self::TextOverflow(Ellipsis::Ellipsis) => s.text_ellipsis(),
            Self::LineClamp(lines) => s.line_clamp(*lines),
            Self::Cursor(cursor) => {
                s.mouse_cursor = Some(cursor.style());
                s
            }
        }
    }
}

fn absolute(value: f32) -> AbsoluteLength {
    px(value).into()
}

fn underline() -> UnderlineStyle {
    UnderlineStyle {
        thickness: px(1.),
        ..Default::default()
    }
}

impl Flow {
    fn overflow(self) -> Overflow {
        match self {
            Self::Visible => Overflow::Visible,
            Self::Hidden => Overflow::Hidden,
            Self::Scroll => Overflow::Scroll,
        }
    }
}

impl Cursor {
    fn style(self) -> CursorStyle {
        match self {
            Self::Arrow => CursorStyle::Arrow,
            Self::PointingHand => CursorStyle::PointingHand,
            Self::IBeam => CursorStyle::IBeam,
            Self::IBeamVertical => CursorStyle::IBeamCursorForVerticalLayout,
            Self::Crosshair => CursorStyle::Crosshair,
            Self::OpenHand => CursorStyle::OpenHand,
            Self::ClosedHand => CursorStyle::ClosedHand,
            Self::NotAllowed => CursorStyle::OperationNotAllowed,
            Self::ContextMenu => CursorStyle::ContextualMenu,
            Self::DragLink => CursorStyle::DragLink,
            Self::DragCopy => CursorStyle::DragCopy,
            Self::ResizeColumn => CursorStyle::ResizeColumn,
            Self::ResizeRow => CursorStyle::ResizeRow,
            Self::ResizeLeftRight => CursorStyle::ResizeLeftRight,
            Self::ResizeUpDown => CursorStyle::ResizeUpDown,
            Self::ResizeUpLeftDownRight => CursorStyle::ResizeUpLeftDownRight,
            Self::ResizeUpRightDownLeft => CursorStyle::ResizeUpRightDownLeft,
            Self::ResizeLeft => CursorStyle::ResizeLeft,
            Self::ResizeRight => CursorStyle::ResizeRight,
            Self::ResizeUp => CursorStyle::ResizeUp,
            Self::ResizeDown => CursorStyle::ResizeDown,
        }
    }
}

impl Rule {
    fn applies(&self, cx: &StyleContext) -> bool {
        self.min_width.is_none_or(|min| cx.width >= px(min))
            && self.max_width.is_none_or(|max| cx.width < px(max))
            && (!self.dark || cx.dark)
    }

    /// Base, then media, then dark, then interaction states, each in stylesheet order.
    fn phase(&self) -> u8 {
        if self.state.is_some() {
            3
        } else if self.dark {
            2
        } else if self.min_width.is_some() || self.max_width.is_some() {
            1
        } else {
            0
        }
    }
}

/// A class string resolved for one render: base refinement plus one refinement per state.
#[derive(Default)]
struct Resolved {
    base: StyleRefinement,
    states: Vec<(State, Option<String>, StyleRefinement)>,
    groups: Vec<String>,
}

impl Styles {
    pub(crate) fn parse(bytes: &[u8]) -> Result<Self, String> {
        let file: StyleFile = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if file.version != 2 {
            return Err(format!("Unsupported native style format {}", file.version));
        }
        let mut index: HashMap<String, Vec<usize>> = HashMap::new();
        for (position, rule) in file.rules.iter().enumerate() {
            index
                .entry(rule.class_name.clone())
                .or_default()
                .push(position);
        }
        Ok(Self {
            rules: file.rules,
            index,
        })
    }

    pub(crate) fn len(&self) -> usize {
        self.rules.len()
    }

    fn resolve(&self, classes: &str, cx: &StyleContext) -> Resolved {
        let mut resolved = Resolved::default();
        let mut matched = Vec::new();
        for token in classes.split_whitespace() {
            if token == "group" || token.starts_with("group/") {
                resolved.groups.push(token.to_owned());
            }
            for &position in self.index.get(token).into_iter().flatten() {
                let rule = &self.rules[position];
                if rule.applies(cx) {
                    matched.push((rule.phase(), position));
                }
            }
        }
        matched.sort_unstable();
        matched.dedup();

        let mut base_paint = Paint::default();
        let mut state_paints: Vec<Paint> = Vec::new();
        for (_, position) in matched {
            let rule = &self.rules[position];
            let Some(state) = rule.state else {
                for declaration in &rule.declarations {
                    resolved.base = declaration.apply(resolved.base, &mut base_paint);
                }
                continue;
            };
            let slot = match resolved
                .states
                .iter()
                .position(|(s, g, _)| *s == state && *g == rule.group)
            {
                Some(slot) => slot,
                None => {
                    resolved
                        .states
                        .push((state, rule.group.clone(), StyleRefinement::default()));
                    // State shadows layer onto the element's own, as Tailwind's variables do.
                    state_paints.push(Paint {
                        dirty: false,
                        ..base_paint.clone()
                    });
                    resolved.states.len() - 1
                }
            };
            let refinement = std::mem::take(&mut resolved.states[slot].2);
            let paint = &mut state_paints[slot];
            resolved.states[slot].2 = rule
                .declarations
                .iter()
                .fold(refinement, |style, declaration| {
                    declaration.apply(style, paint)
                });
        }
        base_paint.finish(&mut resolved.base);
        for ((_, _, refinement), paint) in resolved.states.iter_mut().zip(&state_paints) {
            paint.finish(refinement);
        }
        resolved
    }

    /// Apply base, responsive and dark rules, and attach interaction-state styles.
    #[allow(dead_code)] // main.rs moves to this once every element carries an id.
    pub(crate) fn apply<E>(&self, mut element: E, class_name: &str, cx: &StyleContext) -> E
    where
        E: Styled + InteractiveElement + StatefulInteractiveElement,
    {
        if class_name.is_empty() {
            return element;
        }
        let resolved = self.resolve(class_name, cx);
        for group in resolved.groups {
            element = element.group(group);
        }
        element.style().refine(&resolved.base);
        for (state, group, refinement) in resolved.states {
            element = match state {
                State::Hover => element.hover(|_| refinement),
                State::Focus => element.focus(|_| refinement),
                State::FocusVisible => element.focus_visible(|_| refinement),
                State::Active => element.active(|_| refinement),
                State::GroupHover => {
                    element.group_hover(group.unwrap_or_else(|| "group".into()), |_| refinement)
                }
                State::Disabled => element,
            };
        }
        element
    }

    /// Apply base, responsive and dark rules to an element without interaction state.
    pub(crate) fn apply_static<E: Styled>(
        &self,
        mut element: E,
        class_name: &str,
        cx: &StyleContext,
    ) -> E {
        if !class_name.is_empty() {
            element.style().refine(&self.resolve(class_name, cx).base);
        }
        element
    }

    /// Apply `disabled:` rules; call after `apply` for a disabled control.
    #[allow(dead_code)] // main.rs calls this once controls report their disabled state.
    pub(crate) fn apply_disabled<E: Styled>(
        &self,
        mut element: E,
        class_name: &str,
        cx: &StyleContext,
    ) -> E {
        for (state, _, refinement) in self.resolve(class_name, cx).states {
            if state == State::Disabled {
                element.style().refine(&refinement);
            }
        }
        element
    }
}

/// The pre-`StyleContext` entry point that `main.rs` uses until it passes a context.
#[derive(Default)]
pub(crate) struct StyleMap(Styles);

impl StyleMap {
    pub(crate) fn parse(bytes: &[u8]) -> Result<Self, String> {
        Styles::parse(bytes).map(Self)
    }

    pub(crate) fn len(&self) -> usize {
        self.0.len()
    }

    pub(crate) fn apply<E: Styled>(&self, element: E, class_name: &str) -> E {
        self.0
            .apply_static(element, class_name, &StyleContext::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{GridLocation, GridPlacement, GridTemplate, Position};

    fn styles(rules: &str) -> Styles {
        Styles::parse(format!(r#"{{"version":2,"rules":[{rules}]}}"#).as_bytes()).unwrap()
    }

    fn rule(class: &str, declarations: &str) -> String {
        format!(r#"{{"className":"{class}","declarations":[{declarations}]}}"#)
    }

    fn base(styles: &Styles, classes: &str) -> StyleRefinement {
        styles.resolve(classes, &StyleContext::default()).base
    }

    #[test]
    fn accepts_version_two_and_rejects_other_formats() {
        let parsed = styles(&rule(
            "bg-brand",
            r#"{"property":"background-color","value":305441535}"#,
        ));
        assert_eq!(parsed.len(), 1);
        assert!(Styles::parse(br#"{"version":1,"rules":[]}"#).is_err());
        assert!(StyleMap::parse(br#"{"version":2,"rules":[]}"#).is_ok());
    }

    #[test]
    fn uses_the_compiled_stylesheet_order_and_ignores_unknown_tokens() {
        let parsed = styles(&format!(
            "{},{}",
            rule(
                "p-2",
                r#"{"property":"padding-left","value":8},{"property":"padding-top","value":8}"#
            ),
            rule("px-4", r#"{"property":"padding-left","value":16}"#),
        ));
        let style = base(&parsed, "px-4 not-a-class p-2");
        assert_eq!(style.padding.left, Some(px(16.).into()));
        assert_eq!(style.padding.top, Some(px(8.).into()));
        let mut element = StyleMap(parsed).apply(gpui::div(), "px-4");
        assert_eq!(element.style().padding.left, Some(px(16.).into()));
    }

    #[test]
    fn layout_display_position_and_overflow() {
        let parsed = styles(&rule(
            "box",
            r#"{"property":"display","value":"grid"},{"property":"position","value":"absolute"},
            {"property":"top","value":0},{"property":"left","value":{"rel":0.5}},{"property":"right","value":"auto"},
            {"property":"overflow-x","value":"hidden"},{"property":"overflow-y","value":"scroll"},
            {"property":"visibility","value":"hidden"}"#,
        ));
        let style = base(&parsed, "box");
        assert_eq!(style.display, Some(gpui::Display::Grid));
        assert_eq!(style.position, Some(Position::Absolute));
        assert_eq!(style.inset.top, Some(Length::Definite(px(0.).into())));
        assert_eq!(style.inset.left, Some(Length::Definite(relative(0.5))));
        assert_eq!(style.inset.right, Some(Length::Auto));
        assert_eq!(style.overflow.x, Some(Overflow::Hidden));
        assert_eq!(style.overflow.y, Some(Overflow::Scroll));
        assert_eq!(style.visibility, Some(Visibility::Hidden));
    }

    #[test]
    fn sizes_flex_and_alignment() {
        let parsed = styles(&rule(
            "item",
            r#"{"property":"width","value":{"rel":1}},{"property":"min-height","value":0},
            {"property":"max-width","value":"auto"},{"property":"aspect-ratio","value":2},
            {"property":"flex-grow","value":1},{"property":"flex-shrink","value":0},
            {"property":"flex-basis","value":{"rel":0}},{"property":"flex-wrap","value":"wrap"},
            {"property":"align-items","value":"center"},{"property":"justify-content","value":"space-between"},
            {"property":"row-gap","value":4},{"property":"column-gap","value":{"rel":0.1}}"#,
        ));
        let style = base(&parsed, "item");
        assert_eq!(style.size.width, Some(Length::Definite(relative(1.))));
        assert_eq!(style.min_size.height, Some(Length::Definite(px(0.).into())));
        assert_eq!(style.max_size.width, Some(Length::Auto));
        assert_eq!(style.aspect_ratio, Some(2.));
        assert_eq!(style.flex_grow, Some(1.));
        assert_eq!(style.flex_shrink, Some(0.));
        assert_eq!(style.flex_wrap, Some(gpui::FlexWrap::Wrap));
        assert_eq!(style.align_items, Some(gpui::AlignItems::Center));
        assert_eq!(
            style.justify_content,
            Some(gpui::JustifyContent::SpaceBetween)
        );
        assert_eq!(style.gap.height, Some(px(4.).into()));
        assert_eq!(style.gap.width, Some(relative(0.1)));
    }

    #[test]
    fn grid_tracks_and_placement() {
        let parsed = styles(&format!(
            "{},{},{}",
            rule("grid-cols-3", r#"{"property":"grid-cols","value":3}"#),
            rule("col-span-2", r#"{"property":"col-span","value":2}"#),
            rule("col-span-full", r#"{"property":"col-span","value":"full"}"#),
        ));
        assert_eq!(
            base(&parsed, "grid-cols-3").grid_cols,
            Some(GridTemplate {
                repeat: 3,
                ..Default::default()
            })
        );
        let span: Option<GridLocation> = base(&parsed, "col-span-2").grid_location;
        assert_eq!(span.unwrap().column.start, GridPlacement::Span(2));
        assert!(base(&parsed, "col-span-full").grid_location.is_some());
    }

    #[test]
    fn spacing_borders_and_corners() {
        let parsed = styles(&rule(
            "card",
            r#"{"property":"margin-top","value":-8},{"property":"margin-left","value":"auto"},
            {"property":"padding-bottom","value":{"rel":0.25}},{"property":"border-top-width","value":2},
            {"property":"border-style","value":"dashed"},{"property":"border-color","value":4278190335},
            {"property":"border-top-left-radius","value":8},{"property":"border-bottom-right-radius","value":4}"#,
        ));
        let style = base(&parsed, "card");
        assert_eq!(style.margin.top, Some(Length::Definite(px(-8.).into())));
        assert_eq!(style.margin.left, Some(Length::Auto));
        assert_eq!(style.padding.bottom, Some(relative(0.25)));
        assert_eq!(style.border_widths.top, Some(px(2.).into()));
        assert_eq!(style.border_widths.left, None);
        assert_eq!(style.border_style, Some(gpui::BorderStyle::Dashed));
        assert_eq!(style.border_color, Some(color(0xff0000ff)));
        assert_eq!(style.corner_radii.top_left, Some(px(8.).into()));
        assert_eq!(style.corner_radii.bottom_right, Some(px(4.).into()));
    }

    #[test]
    fn colors_opacity_and_cursor() {
        let parsed = styles(&rule(
            "tint",
            r#"{"property":"background-color","value":4278190208},{"property":"color","value":255},
            {"property":"opacity","value":0.5},{"property":"cursor","value":"pointing-hand"}"#,
        ));
        let style = base(&parsed, "tint");
        assert_eq!(style.background, Some(color(0xff000080).into()));
        assert_eq!(style.text.color, Some(color(0x000000ff)));
        assert_eq!(style.opacity, Some(0.5));
        assert_eq!(style.mouse_cursor, Some(CursorStyle::PointingHand));
    }

    #[test]
    fn shadows_rings_and_outlines_compose() {
        let parsed = styles(&format!(
            "{},{},{},{}",
            rule(
                "shadow",
                r#"{"property":"box-shadow","value":[{"x":0,"y":4,"blur":6,"spread":-1,"color":26}]}"#
            ),
            rule("ring-2", r#"{"property":"ring-width","value":2}"#),
            rule(
                "ring-red",
                r#"{"property":"ring-color","value":4278190335}"#
            ),
            r#"{"className":"focus:ring-4","state":"focus","declarations":[{"property":"ring-width","value":4}]}"#,
        ));
        let resolved = parsed.resolve(
            "shadow ring-2 ring-red focus:ring-4",
            &StyleContext::default(),
        );
        let list = resolved.base.box_shadow.unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].offset, point(px(0.), px(4.)));
        assert_eq!(list[1].spread_radius, px(2.));
        assert_eq!(list[1].color, color(0xff0000ff));
        let focus = resolved.states[0].2.box_shadow.clone().unwrap();
        assert_eq!(focus.len(), 2);
        assert_eq!(focus[1].spread_radius, px(4.));
    }

    #[test]
    fn typography() {
        let parsed = styles(&rule(
            "text",
            r#"{"property":"font-size","value":14},{"property":"line-height","value":{"rel":1.5}},
            {"property":"font-weight","value":600},{"property":"font-style","value":"italic"},
            {"property":"text-align","value":"center"},{"property":"text-decoration-line","value":"underline"},
            {"property":"text-decoration-color","value":4278190335},{"property":"white-space","value":"nowrap"},
            {"property":"text-overflow","value":"ellipsis"},{"property":"line-clamp","value":2}"#,
        ));
        let style = base(&parsed, "text");
        assert_eq!(style.text.font_size, Some(px(14.).into()));
        assert_eq!(style.text.line_height, Some(relative(1.5)));
        assert_eq!(style.text.font_weight, Some(FontWeight(600.)));
        assert_eq!(style.text.font_style, Some(FontStyle::Italic));
        assert_eq!(style.text.text_align, Some(gpui::TextAlign::Center));
        assert_eq!(style.text.underline.unwrap().color, Some(color(0xff0000ff)));
        assert_eq!(style.text.white_space, Some(gpui::WhiteSpace::Nowrap));
        assert!(style.text.text_overflow.is_some());
        assert_eq!(style.text.line_clamp, Some(2));
    }

    #[test]
    fn responsive_and_dark_rules_follow_the_context() {
        let parsed = styles(&format!(
            "{},{},{},{}",
            r#"{"className":"md:p-4","minWidth":768,"declarations":[{"property":"padding-top","value":16}]}"#,
            r#"{"className":"max-md:hidden","maxWidth":768,"declarations":[{"property":"display","value":"none"}]}"#,
            r#"{"className":"dark:text-white","dark":true,"declarations":[{"property":"color","value":4294967295}]}"#,
            rule("text-black", r#"{"property":"color","value":255}"#),
        ));
        let narrow = StyleContext {
            width: px(500.),
            dark: true,
        };
        let style = parsed
            .resolve("md:p-4 max-md:hidden dark:text-white text-black", &narrow)
            .base;
        assert_eq!(style.padding.top, None);
        assert_eq!(style.display, Some(gpui::Display::None));
        // dark rules apply after base rules regardless of class order
        assert_eq!(style.text.color, Some(color(0xffffffff)));
        let wide = StyleContext {
            width: px(768.),
            dark: false,
        };
        let style = parsed
            .resolve("md:p-4 max-md:hidden dark:text-white text-black", &wide)
            .base;
        assert_eq!(style.padding.top, Some(px(16.).into()));
        assert_eq!(style.display, None);
        assert_eq!(style.text.color, Some(color(0x000000ff)));
    }

    #[test]
    fn states_collect_per_variant_and_attach_to_stateful_elements() {
        let parsed = styles(&format!(
            "{},{},{},{}",
            r#"{"className":"hover:bg-red","state":"hover","declarations":[{"property":"background-color","value":4278190335}]}"#,
            r#"{"className":"hover:underline","state":"hover","declarations":[{"property":"text-decoration-line","value":"underline"}]}"#,
            r#"{"className":"group-hover:italic","state":"group-hover","group":"group/card","declarations":[{"property":"font-style","value":"italic"}]}"#,
            r#"{"className":"disabled:opacity-50","state":"disabled","declarations":[{"property":"opacity","value":0.5}]}"#,
        ));
        let classes = "group hover:bg-red hover:underline group-hover:italic disabled:opacity-50";
        let resolved = parsed.resolve(classes, &StyleContext::default());
        assert_eq!(resolved.groups, ["group"]);
        assert_eq!(resolved.states.len(), 3);
        let (state, _, hover) = &resolved.states[0];
        assert_eq!(*state, State::Hover);
        assert!(hover.background.is_some() && hover.text.underline.is_some());
        assert_eq!(resolved.states[1].1.as_deref(), Some("group/card"));
        assert_eq!(resolved.base.opacity, None);

        let element = gpui::div().id("button");
        let _ = parsed.apply(element, classes, &StyleContext::default());
        let mut disabled = parsed.apply_disabled(gpui::div(), classes, &StyleContext::default());
        assert_eq!(disabled.style().opacity, Some(0.5));
    }
}
