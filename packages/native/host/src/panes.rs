//! Workspace widgets: `native-tabs`, a tab strip, and a `native-split` with draggable dividers.

use std::{cell::RefCell, collections::HashMap, rc::Rc};

use gpui::{
    AnyElement, Context, Div, IntoElement, MouseButton, Render, SharedString, Window, div,
    prelude::*, px, relative, rgb,
};
use serde::Deserialize;

use crate::{EventKind, Node, widgets::Palette, widgets::WidgetEvents};

/// The smallest share of a split a pane can be dragged to.
const MIN_SHARE: f32 = 0.05;

#[derive(Deserialize)]
struct Tab {
    id: String,
    title: String,
    #[serde(default)]
    dirty: bool,
    #[serde(default)]
    pinned: bool,
}

/// A tab being dragged, drawn under the pointer.
#[derive(Clone)]
struct TabDrag {
    strip: usize,
    id: String,
    title: SharedString,
}

impl Render for TabDrag {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
            .px_3()
            .py_1()
            .rounded_md()
            .bg(rgb(0x2b3a52))
            .text_color(rgb(0xeff5ff))
            .text_sm()
            .child(self.title.clone())
    }
}

pub(crate) fn tabs(node: &Node, palette: Palette, events: WidgetEvents) -> AnyElement {
    let tabs: Vec<Tab> = node
        .props
        .get("tabs")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .unwrap_or_default();
    let active = node.prop_str("activeId");
    let strip = node.id;
    div()
        .id(node.id)
        .flex()
        .flex_row()
        .w_full()
        .flex_none()
        .overflow_x_scroll()
        .border_b_1()
        .border_color(rgb(palette.border))
        .bg(rgb(palette.background))
        .children(tabs.into_iter().enumerate().map(|(index, tab)| {
            let is_active = active == Some(tab.id.as_str());
            let select = (events.clone(), tab.id.clone());
            let middle = (events.clone(), tab.id.clone());
            let close = (events.clone(), tab.id.clone());
            let reorder = events.clone();
            let drag = TabDrag {
                strip,
                id: tab.id.clone(),
                title: tab.title.clone().into(),
            };
            div()
                .id(SharedString::from(format!("tab-{strip}-{}", tab.id)))
                .flex()
                .flex_none()
                .items_center()
                .gap_2()
                .px_3()
                .py_1p5()
                .text_sm()
                .cursor_pointer()
                .border_r_1()
                .border_b_2()
                .border_color(rgb(palette.border))
                .when(is_active, |tab| tab.border_color(rgb(palette.button)))
                .text_color(rgb(if is_active {
                    palette.text
                } else {
                    palette.muted
                }))
                .when(is_active, |tab| tab.bg(rgb(palette.panel)))
                .hover(|style| style.text_color(rgb(palette.text)))
                .on_click(move |_, _, _| {
                    select.0.send(
                        EventKind::Select {
                            row_id: select.1.clone(),
                        },
                        "pointer",
                    );
                })
                .when(!tab.pinned, |element| {
                    element.on_mouse_down(MouseButton::Middle, move |_, _, cx| {
                        middle.0.send(
                            EventKind::Close {
                                data: Some(middle.1.clone().into()),
                            },
                            "pointer",
                        );
                        cx.stop_propagation();
                    })
                })
                .on_drag(drag, |drag, _, _, cx| cx.new(|_| drag.clone()))
                .drag_over::<TabDrag>(move |style, drag, _, _| {
                    if drag.strip == strip {
                        style.bg(rgb(palette.selection))
                    } else {
                        style
                    }
                })
                .on_drop(move |drag: &TabDrag, _, _| {
                    if drag.strip == strip {
                        reorder.send(
                            EventKind::Reorder {
                                row_id: drag.id.clone(),
                                index,
                            },
                            "pointer",
                        );
                    }
                })
                .child(tab.title)
                .when(tab.dirty, |element| {
                    element.child(div().size(px(6.)).rounded_full().bg(rgb(palette.muted)))
                })
                .when(!tab.pinned, |element| {
                    element.child(
                        div()
                            .id(SharedString::from(format!("tab-close-{strip}-{}", tab.id)))
                            .px_1()
                            .rounded_sm()
                            .hover(|style| style.bg(rgb(palette.selection)))
                            .aria_label(format!("Close {}", close.1))
                            .child("×")
                            .on_click(move |_, _, cx| {
                                close.0.send(
                                    EventKind::Close {
                                        data: Some(close.1.clone().into()),
                                    },
                                    "pointer",
                                );
                                cx.stop_propagation();
                            }),
                    )
                })
        }))
        .into_any_element()
}

/// A split divider being dragged.
#[derive(Clone)]
struct DividerDrag {
    split: usize,
    divider: usize,
}

impl Render for DividerDrag {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
    }
}

/// Committed sizes and the sizes being dragged, by split ID.
pub(crate) type SplitSizes = Rc<RefCell<HashMap<usize, (Vec<f32>, Vec<f32>)>>>;

/// Move divider `divider` to `share` of the split, keeping both neighbours above
/// [`MIN_SHARE`] and the total unchanged.
fn drag_divider(sizes: &mut [f32], divider: usize, share: f32) {
    if divider + 1 >= sizes.len() {
        return;
    }
    let before: f32 = sizes[..divider].iter().sum();
    let pair = sizes[divider] + sizes[divider + 1];
    let first = (share - before).clamp(MIN_SHARE.min(pair / 2.), (pair - MIN_SHARE).max(pair / 2.));
    sizes[divider] = first;
    sizes[divider + 1] = pair - first;
}

/// Panes with draggable dividers, sized by the `sizes` prop.
pub(crate) fn resizable_split(
    node: &Node,
    panes: Vec<AnyElement>,
    state: SplitSizes,
    palette: Palette,
    events: WidgetEvents,
) -> Div {
    let committed: Vec<f32> = node
        .props
        .get("sizes")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .unwrap_or_default();
    let count = panes.len().max(1);
    let sizes = {
        let mut state = state.borrow_mut();
        let entry = state
            .entry(node.id)
            .or_insert_with(|| (Vec::new(), Vec::new()));
        // New sizes from React replace whatever was dragged.
        if entry.0 != committed || entry.1.len() != count {
            entry.0 = committed.clone();
            entry.1 = if committed.len() == count {
                committed
            } else {
                vec![1. / count as f32; count]
            };
        }
        entry.1.clone()
    };
    let vertical = node.prop_str("direction") == Some("vertical");
    let split = node.id;
    let mut children = Vec::new();
    let last = panes.len().saturating_sub(1);
    for (index, pane) in panes.into_iter().enumerate() {
        let share = relative(sizes.get(index).copied().unwrap_or(1. / count as f32));
        children.push(
            div()
                .flex()
                .flex_col()
                .min_w_0()
                .min_h_0()
                .overflow_hidden()
                .when(vertical, |pane| pane.h(share).w_full())
                .when(!vertical, |pane| pane.w(share).h_full())
                .child(pane)
                .into_any_element(),
        );
        if index < last {
            children.push(
                div()
                    .id(SharedString::from(format!("divider-{split}-{index}")))
                    .flex_none()
                    .bg(rgb(palette.border))
                    .hover(|style| style.bg(rgb(palette.button)))
                    .when(vertical, |divider| {
                        divider.h(px(4.)).w_full().cursor_row_resize()
                    })
                    .when(!vertical, |divider| {
                        divider.w(px(4.)).h_full().cursor_col_resize()
                    })
                    .on_drag(
                        DividerDrag {
                            split,
                            divider: index,
                        },
                        |drag, _, _, cx| cx.new(|_| drag.clone()),
                    )
                    .into_any_element(),
            );
        }
    }
    let moving = state.clone();
    let dropped = state;
    div()
        .flex()
        .size_full()
        .min_h_0()
        .min_w_0()
        .when(vertical, |element| element.flex_col())
        .on_drag_move::<DividerDrag>(move |event, window, cx| {
            let drag = event.drag(cx);
            if drag.split != split {
                return;
            }
            let (position, origin, length) = if vertical {
                (
                    event.event.position.y,
                    event.bounds.origin.y,
                    event.bounds.size.height,
                )
            } else {
                (
                    event.event.position.x,
                    event.bounds.origin.x,
                    event.bounds.size.width,
                )
            };
            let length = f32::from(length);
            if length <= 0. {
                return;
            }
            let share = f32::from(position - origin) / length;
            if let Some((_, live)) = moving.borrow_mut().get_mut(&split) {
                drag_divider(live, drag.divider, share);
            }
            window.refresh();
        })
        .on_drop(move |drag: &DividerDrag, _, _| {
            if drag.split != split {
                return;
            }
            if let Some((_, live)) = dropped.borrow().get(&split) {
                events.send(
                    EventKind::Resize {
                        width: None,
                        height: None,
                        data: Some(live.iter().map(|size| f64::from(*size)).collect()),
                    },
                    "pointer",
                );
            }
        })
        .children(children)
}

#[cfg(test)]
mod tests {
    use super::drag_divider;

    #[test]
    fn dragging_a_divider_keeps_the_total_and_a_minimum() {
        let close = |a: &[f32], b: &[f32]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-5);
        let mut sizes = vec![0.25, 0.25, 0.5];
        drag_divider(&mut sizes, 1, 0.6);
        assert!(close(&sizes, &[0.25, 0.35, 0.4]), "{sizes:?}");
        drag_divider(&mut sizes, 0, 0.0);
        assert!(close(&sizes, &[0.05, 0.55, 0.4]), "{sizes:?}");
        // The last pane has no divider after it.
        drag_divider(&mut sizes, 2, 0.9);
        assert!(close(&sizes, &[0.05, 0.55, 0.4]), "{sizes:?}");
    }
}
