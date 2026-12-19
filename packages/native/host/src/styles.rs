use gpui::{FontWeight, Styled, px, relative, rgb};
use serde::Deserialize;

#[derive(Default, Deserialize)]
pub(crate) struct StyleMap {
    version: u32,
    rules: Vec<Rule>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    class_name: String,
    declarations: Vec<Declaration>,
}

#[derive(Deserialize)]
#[serde(tag = "property", content = "value", rename_all = "kebab-case")]
enum Declaration {
    Display(Display),
    FlexDirection(Direction),
    AlignItems(Align),
    JustifyContent(Justify),
    TextAlign(TextAlign),
    Gap(f32),
    ColumnGap(f32),
    RowGap(f32),
    Padding(f32),
    PaddingInline(f32),
    PaddingBlock(f32),
    PaddingTop(f32),
    PaddingRight(f32),
    PaddingBottom(f32),
    PaddingLeft(f32),
    Margin(f32),
    MarginInline(f32),
    MarginBlock(f32),
    MarginTop(f32),
    MarginRight(f32),
    MarginBottom(f32),
    MarginLeft(f32),
    Width(f32),
    Height(f32),
    MaxWidth(f32),
    MaxHeight(f32),
    WidthRelative(f32),
    HeightRelative(f32),
    MaxWidthRelative(f32),
    MaxHeightRelative(f32),
    BorderRadius(f32),
    BorderWidth(f32),
    BorderStyle(Border),
    BorderColor(u32),
    BackgroundColor(u32),
    Color(u32),
    FontSize(f32),
    FontWeight(f32),
    LineHeight(f32),
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Display {
    Block,
    Flex,
    None,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Direction {
    Row,
    RowReverse,
    Column,
    ColumnReverse,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Align {
    FlexStart,
    FlexEnd,
    Center,
    Stretch,
    Baseline,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Justify {
    FlexStart,
    FlexEnd,
    Center,
    SpaceBetween,
    SpaceAround,
    SpaceEvenly,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Border {
    Solid,
}

impl StyleMap {
    pub(crate) fn parse(bytes: &[u8]) -> Result<Self, String> {
        let map: Self = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
        if map.version != 1 {
            return Err(format!("Unsupported native style format {}", map.version));
        }
        Ok(map)
    }

    pub(crate) fn len(&self) -> usize {
        self.rules.len()
    }

    pub(crate) fn apply<E: Styled>(&self, mut element: E, classes: &str) -> E {
        if classes.is_empty() {
            return element;
        }
        for rule in &self.rules {
            if classes
                .split_whitespace()
                .any(|class| class == rule.class_name)
            {
                for declaration in &rule.declarations {
                    element = declaration.apply(element);
                }
            }
        }
        element
    }
}

impl Declaration {
    fn apply<E: Styled>(&self, element: E) -> E {
        match *self {
            Self::Display(Display::Block) => element.block(),
            Self::Display(Display::Flex) => element.flex(),
            Self::Display(Display::None) => element.hidden(),
            Self::FlexDirection(Direction::Row) => element.flex_row(),
            Self::FlexDirection(Direction::RowReverse) => element.flex_row_reverse(),
            Self::FlexDirection(Direction::Column) => element.flex_col(),
            Self::FlexDirection(Direction::ColumnReverse) => element.flex_col_reverse(),
            Self::AlignItems(Align::FlexStart) => element.items_start(),
            Self::AlignItems(Align::FlexEnd) => element.items_end(),
            Self::AlignItems(Align::Center) => element.items_center(),
            Self::AlignItems(Align::Stretch) => element.items_stretch(),
            Self::AlignItems(Align::Baseline) => element.items_baseline(),
            Self::JustifyContent(Justify::FlexStart) => element.justify_start(),
            Self::JustifyContent(Justify::FlexEnd) => element.justify_end(),
            Self::JustifyContent(Justify::Center) => element.justify_center(),
            Self::JustifyContent(Justify::SpaceBetween) => element.justify_between(),
            Self::JustifyContent(Justify::SpaceAround) => element.justify_around(),
            Self::JustifyContent(Justify::SpaceEvenly) => element.justify_evenly(),
            Self::TextAlign(TextAlign::Left) => element.text_left(),
            Self::TextAlign(TextAlign::Center) => element.text_center(),
            Self::TextAlign(TextAlign::Right) => element.text_right(),
            Self::Gap(value) => element.gap(px(value)),
            Self::ColumnGap(value) => element.gap_x(px(value)),
            Self::RowGap(value) => element.gap_y(px(value)),
            Self::Padding(value) => element.p(px(value)),
            Self::PaddingInline(value) => element.px(px(value)),
            Self::PaddingBlock(value) => element.py(px(value)),
            Self::PaddingTop(value) => element.pt(px(value)),
            Self::PaddingRight(value) => element.pr(px(value)),
            Self::PaddingBottom(value) => element.pb(px(value)),
            Self::PaddingLeft(value) => element.pl(px(value)),
            Self::Margin(value) => element.m(px(value)),
            Self::MarginInline(value) => element.mx(px(value)),
            Self::MarginBlock(value) => element.my(px(value)),
            Self::MarginTop(value) => element.mt(px(value)),
            Self::MarginRight(value) => element.mr(px(value)),
            Self::MarginBottom(value) => element.mb(px(value)),
            Self::MarginLeft(value) => element.ml(px(value)),
            Self::Width(value) => element.w(px(value)),
            Self::Height(value) => element.h(px(value)),
            Self::MaxWidth(value) => element.max_w(px(value)),
            Self::MaxHeight(value) => element.max_h(px(value)),
            Self::WidthRelative(value) => element.w(relative(value)),
            Self::HeightRelative(value) => element.h(relative(value)),
            Self::MaxWidthRelative(value) => element.max_w(relative(value)),
            Self::MaxHeightRelative(value) => element.max_h(relative(value)),
            Self::BorderRadius(value) => element.rounded(px(value)),
            Self::BorderWidth(value) => element.border(px(value)),
            Self::BorderStyle(Border::Solid) => element,
            Self::BorderColor(value) => element.border_color(rgb(value)),
            Self::BackgroundColor(value) => element.bg(rgb(value)),
            Self::Color(value) => element.text_color(rgb(value)),
            Self::FontSize(value) => element.text_size(px(value)),
            Self::FontWeight(value) => element.font_weight(FontWeight(value)),
            Self::LineHeight(value) => element.line_height(relative(value)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_version_one_and_rejects_unknown_style_formats() {
        let styles = StyleMap::parse(
            br#"{"version":1,"rules":[{"className":"bg-brand","declarations":[{"property":"background-color","value":1193046}]}]}"#,
        )
        .unwrap();
        assert_eq!(styles.len(), 1);
        assert!(StyleMap::parse(br#"{"version":2,"rules":[]}"#).is_err());
    }

    #[test]
    fn uses_the_compiled_stylesheet_order_for_gpui() {
        let styles = StyleMap::parse(
            br#"{"version":1,"rules":[
            {"className":"p-2","declarations":[{"property":"padding","value":8}]},
            {"className":"px-4","declarations":[{"property":"padding-inline","value":16}]}
        ]}"#,
        )
        .unwrap();
        let mut element = styles.apply(gpui::div(), "px-4 p-2");
        let padding = &element.style().padding;
        assert_eq!(padding.left, Some(px(16.).into()));
        assert_eq!(padding.top, Some(px(8.).into()));
    }
}
