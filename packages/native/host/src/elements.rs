//! HTML elements. Each tag starts from browser-like defaults (the user-agent stylesheet), then
//! the element's classes apply on top. Elements carry their node id so state styles (hover,
//! focus, active) and layout reports can address them.
use std::{cell::RefCell, collections::HashMap, rc::Rc};

use gpui::{
    AnyElement, Bounds, Div, FontWeight, Pixels, Role, SharedString, Stateful, anchored, deferred,
    div, img, prelude::*, px, rgb,
};

use crate::{
    Desktop, EventKind, Node,
    widgets::{FilterDraft, Palette, WidgetEvents},
};

/// Tags laid out inline, so a run of them and text wraps like a line of text.
const INLINE: &[&str] = &[
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "i", "ins", "kbd",
    "label", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var",
    "img", "br", "wbr", "button", "input", "select", "textarea", "output", "meter", "progress",
];

/// Elements that never show their children.
const VOID_OR_HIDDEN: &[&str] = &[
    "head", "script", "style", "template", "meta", "link", "title", "source", "track", "col",
    "colgroup", "datalist", "base", "noscript",
];

const TEXT_INPUTS: &[&str] = &[
    "text",
    "password",
    "email",
    "search",
    "url",
    "tel",
    "number",
    "date",
    "time",
    "datetime-local",
    "month",
    "week",
];

/// Last reported element bounds, so a layout message goes out only when something moved.
pub(crate) type LayoutCache = Rc<RefCell<HashMap<usize, [f32; 4]>>>;

impl Node {
    pub(crate) fn prop_str(&self, name: &str) -> Option<&str> {
        self.props.get(name).and_then(|value| value.as_str())
    }

    pub(crate) fn prop_bool(&self, name: &str) -> bool {
        match self.props.get(name) {
            Some(serde_json::Value::Bool(value)) => *value,
            Some(serde_json::Value::String(value)) => value != "false",
            Some(serde_json::Value::Number(_)) => true,
            _ => false,
        }
    }

    pub(crate) fn listens(&self, event: &str) -> bool {
        self.events.iter().any(|name| name == event)
    }

    fn input_type(&self) -> &str {
        self.prop_str("type").unwrap_or("text")
    }

    fn is_text_input(&self) -> bool {
        (self.tag == "input" && TEXT_INPUTS.contains(&self.input_type())) || self.tag == "textarea"
    }

    /// Elements with an editable draft of their text.
    pub(crate) fn uses_draft(&self) -> bool {
        self.tag == "native-filter" || self.is_text_input()
    }

    /// Elements that take keyboard focus.
    pub(crate) fn focusable(&self) -> bool {
        matches!(
            self.tag.as_str(),
            "button"
                | "input"
                | "textarea"
                | "select"
                | "native-filter"
                | "native-table"
                | "summary"
        ) || (self.tag == "a" && self.props.contains_key("href"))
            || self
                .props
                .get("tabIndex")
                .and_then(|value| value.as_i64())
                .is_some_and(|index| index >= 0)
            || ["keydown", "keyup", "focus", "blur"]
                .iter()
                .any(|event| self.listens(event))
    }

    fn is_inline(&self) -> bool {
        self.tag == "text" || INLINE.contains(&self.tag.as_str())
    }

    fn disabled(&self) -> bool {
        self.prop_bool("disabled")
    }
}

/// The overlay layer a React portal draws into.
pub(crate) fn portal(children: Vec<AnyElement>) -> AnyElement {
    deferred(
        anchored()
            .snap_to_window()
            .child(div().occlude().flex().flex_col().children(children)),
    )
    .with_priority(1)
    .into_any_element()
}

/// Browser defaults for one tag.
fn user_agent(element: Div, node: &Node, palette: Palette) -> Div {
    let element = match node.tag.as_str() {
        "h1" => element.text_3xl().font_weight(FontWeight::BOLD).my_3(),
        "h2" => element.text_2xl().font_weight(FontWeight::BOLD).my_3(),
        "h3" => element.text_xl().font_weight(FontWeight::BOLD).my_2(),
        "h4" => element.text_lg().font_weight(FontWeight::BOLD).my_2(),
        "h5" => element.text_base().font_weight(FontWeight::BOLD).my_1(),
        "h6" => element.text_sm().font_weight(FontWeight::BOLD).my_1(),
        "p" | "blockquote" | "figure" | "dl" | "address" => element.my_3(),
        "pre" => element.my_3().font_family("Menlo").text_sm(),
        "ul" | "ol" | "menu" => element.my_3().pl_6(),
        "dd" => element.pl_8(),
        "strong" | "b" | "dt" | "legend" | "summary" => element.font_weight(FontWeight::BOLD),
        "em" | "i" | "cite" | "dfn" | "var" => element.italic(),
        "u" | "ins" => element.underline(),
        "s" | "del" => element.line_through(),
        "small" | "sub" | "sup" => element.text_sm(),
        "code" | "kbd" | "samp" => element
            .font_family("Menlo")
            .text_sm()
            .px_1()
            .rounded_sm()
            .bg(rgb(palette.selection)),
        "mark" => element.bg(rgb(0xfff3a3)).text_color(rgb(0x111111)),
        "a" => element
            .text_color(rgb(palette.button))
            .underline()
            .cursor_pointer(),
        "fieldset" => element
            .border_1()
            .border_color(rgb(palette.border))
            .rounded_md()
            .p_3()
            .my_2(),
        "table" => element.border_1().border_color(rgb(palette.border)).my_2(),
        "th" | "td" => element
            .when(node.tag == "th", |cell| cell.font_weight(FontWeight::BOLD))
            .flex_1()
            .min_w_0()
            .px_2()
            .py_1()
            .border_1()
            .border_color(rgb(palette.border)),
        "dialog" => element
            .p_4()
            .rounded_lg()
            .border_1()
            .border_color(rgb(palette.border))
            .bg(rgb(palette.panel)),
        _ => element,
    };
    if node.tag == "blockquote" {
        element
            .pl_4()
            .border_l_4()
            .border_color(rgb(palette.border))
    } else {
        element
    }
}

impl Desktop {
    pub(crate) fn render_children(&self, node: &Node, palette: Palette) -> Vec<AnyElement> {
        node.children
            .iter()
            .map(|child| self.render_node(child, palette))
            .collect()
    }

    /// Report the bounds of `node`'s children after layout, for `getBoundingClientRect`.
    fn measure(&self, element: Div, node: &Node) -> Div {
        if node.children.is_empty() {
            return element;
        }
        let ids: Vec<usize> = node.children.iter().map(|child| child.id).collect();
        let cache = self.layout.clone();
        let events = self.events(0);
        element.on_children_prepainted(move |bounds: Vec<Bounds<Pixels>>, _, _| {
            let mut cache = cache.borrow_mut();
            let mut rects = Vec::new();
            for (id, bounds) in ids.iter().zip(bounds) {
                let rect = [
                    f32::from(bounds.origin.x),
                    f32::from(bounds.origin.y),
                    f32::from(bounds.size.width),
                    f32::from(bounds.size.height),
                ];
                if cache.get(id) != Some(&rect) {
                    cache.insert(*id, rect);
                    rects.push((*id, rect[0], rect[1], rect[2], rect[3]));
                }
            }
            if !rects.is_empty() {
                events.send(
                    EventKind::Layout {
                        rects,
                        viewport: None,
                    },
                    "layout",
                );
            }
        })
    }

    pub(crate) fn events(&self, id: usize) -> WidgetEvents {
        WidgetEvents {
            id,
            revision: self.revision,
            sender: self.worker.events.clone(),
            trace: self.trace,
        }
    }

    /// Clicks that change a control's own state: toggles and select menus.
    fn behaviour(
        &self,
        element: Stateful<Div>,
        node: &Node,
        _: Palette,
        events: &WidgetEvents,
    ) -> Stateful<Div> {
        if node.disabled() {
            return element;
        }
        if node.tag == "input" && matches!(node.input_type(), "checkbox" | "radio") {
            let radio = node.input_type() == "radio";
            let checked = node.prop_bool("checked");
            let sender = events.clone();
            return element.cursor_pointer().on_click(move |_, _, cx| {
                if !(radio && checked) {
                    sender.send(
                        EventKind::Change {
                            value: None,
                            checked: Some(!checked || radio),
                        },
                        "pointer",
                    );
                }
                cx.stop_propagation();
            });
        }
        if node.tag == "select" {
            let open = self.open_select.clone();
            let id = node.id;
            return element.cursor_pointer().on_click(move |_, window, cx| {
                let mut open = open.borrow_mut();
                *open = if *open == Some(id) { None } else { Some(id) };
                window.refresh();
                cx.stop_propagation();
            });
        }
        element
    }

    /// Pointer and keyboard listeners React asked for, plus focus on click.
    fn interactive(
        &self,
        element: Stateful<Div>,
        node: &Node,
        events: &WidgetEvents,
    ) -> Stateful<Div> {
        let mut element = element;
        if let Some(focus) = self.focus.get(&node.id) {
            let focus = focus.clone();
            let pointer = focus.clone();
            element = element
                .track_focus(&focus)
                .tab_stop(!node.disabled())
                .on_mouse_down(gpui::MouseButton::Left, move |_, window, cx| {
                    window.focus(&pointer, cx);
                });
        }
        let clicks = node.clickable
            || node.listens("click")
            || node.listens("dblclick")
            || (node.tag == "a" && node.props.contains_key("href"))
            || (node.tag == "button" && !node.disabled());
        if clicks && !node.disabled() {
            let sender = events.clone();
            let double = node.listens("dblclick");
            element = element.cursor_pointer().on_click(move |event, _, cx| {
                if double && event.click_count() == 2 {
                    sender.send(EventKind::Dblclick, "pointer");
                }
                sender.send(EventKind::Click, "pointer");
                cx.stop_propagation();
            });
            if node.tag == "button" || node.tag == "a" {
                let keyboard = events.clone();
                element = element.on_key_down(move |event, _, cx| {
                    if matches!(event.keystroke.key.as_str(), "enter" | "space") {
                        keyboard.send(EventKind::Click, "keyboard");
                        cx.stop_propagation();
                    }
                });
            }
        }
        if node.listens("mouseenter") || node.listens("mouseleave") {
            let hover = events.clone();
            element = element.on_hover(move |hovered, _, _| {
                hover.send(
                    if *hovered {
                        EventKind::Mouseenter
                    } else {
                        EventKind::Mouseleave
                    },
                    "pointer",
                );
            });
        }
        if (node.listens("keydown") || node.listens("keyup")) && !node.uses_draft() {
            let down = events.clone();
            let up = events.clone();
            element = element
                .on_key_down(move |event, _, _| {
                    down.send(
                        EventKind::Keydown {
                            key: dom_key(&event.keystroke.key),
                            modifiers: (&event.keystroke.modifiers).into(),
                        },
                        "keyboard",
                    );
                })
                .on_key_up(move |event, _, _| {
                    up.send(
                        EventKind::Keyup {
                            key: dom_key(&event.keystroke.key),
                            modifiers: (&event.keystroke.modifiers).into(),
                        },
                        "keyboard",
                    );
                });
        }
        element
    }

    pub(crate) fn render_html(
        &self,
        node: &Node,
        palette: Palette,
        events: WidgetEvents,
    ) -> AnyElement {
        let tag = node.tag.as_str();
        if tag == "text" {
            return div().child(node.text.clone()).into_any_element();
        }
        if VOID_OR_HIDDEN.contains(&tag) || node.prop_bool("hidden") {
            return div().id(node.id).into_any_element();
        }
        let base = div();
        let element = match tag {
            "br" | "wbr" => return div().id(node.id).w_full().h_0().into_any_element(),
            "hr" => base.w_full().h(px(1.)).my_2().bg(rgb(palette.border)),
            "img" => return self.image(node),
            "input" if matches!(node.input_type(), "checkbox" | "radio") => {
                toggle(base, node, palette)
            }
            "input" if matches!(node.input_type(), "hidden") => return div().into_any_element(),
            "input" if matches!(node.input_type(), "submit" | "button" | "reset") => {
                let text = node
                    .prop_str("value")
                    .or(Some(node.value.as_str()).filter(|v| !v.is_empty()))
                    .unwrap_or("Submit")
                    .to_owned();
                self.button(base, node, palette).child(text)
            }
            "input" | "textarea" => self.text_field(base, node, palette, &events),
            "select" => self.select(base, node, palette),
            "button" => self
                .button(base, node, palette)
                .children(self.render_children(node, palette)),
            "ul" | "ol" | "menu" => {
                let ordered = tag == "ol";
                let mut number = node
                    .props
                    .get("start")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(1);
                let items: Vec<AnyElement> = node
                    .children
                    .iter()
                    .map(|child| {
                        if child.tag != "li" {
                            return self.render_node(child, palette);
                        }
                        let marker = if ordered {
                            format!("{number}.")
                        } else {
                            "•".into()
                        };
                        number += 1;
                        div()
                            .flex()
                            .flex_row()
                            .gap_2()
                            .child(div().text_color(rgb(palette.muted)).child(marker))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .child(self.render_node(child, palette)),
                            )
                            .into_any_element()
                    })
                    .collect();
                base.flex().flex_col().gap_1().children(items)
            }
            "tr" => base
                .flex()
                .flex_row()
                .children(self.render_children(node, palette)),
            "table" | "thead" | "tbody" | "tfoot" => base
                .flex()
                .flex_col()
                .children(self.render_children(node, palette)),
            "svg" => {
                let width = node
                    .props
                    .get("width")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(16.) as f32;
                let height = node
                    .props
                    .get("height")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(16.) as f32;
                base.w(px(width)).h(px(height))
            }
            "progress" | "meter" => {
                let max = node
                    .props
                    .get("max")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(1.)
                    .max(f64::EPSILON);
                let value = node.value.parse::<f64>().unwrap_or(0.).clamp(0., max);
                base.w(px(160.))
                    .h(px(8.))
                    .rounded_full()
                    .bg(rgb(palette.border))
                    .child(
                        div()
                            .h_full()
                            .rounded_full()
                            .bg(rgb(palette.button))
                            .w(gpui::relative((value / max) as f32)),
                    )
            }
            "details" if !node.prop_bool("open") => base.flex().flex_col().children(
                node.children
                    .iter()
                    .filter(|child| child.tag == "summary")
                    .map(|child| self.render_node(child, palette)),
            ),
            _ => self.flow(base, node, palette),
        };
        let element = user_agent(element, node, palette);
        let element = accessible(self.measure(element, node).id(node.id), node);
        let element = self.behaviour(element, node, palette, &events);
        let element = self.interactive(element, node, &events);
        let element = if node.disabled() {
            element.opacity(0.5)
        } else {
            element
        };
        let element = self.styles.apply(element, &node.class_name, &self.style_cx);
        let element = if node.disabled() {
            self.styles
                .apply_disabled(element, &node.class_name, &self.style_cx)
        } else {
            element
        };
        element.into_any_element()
    }

    /// Lay out children: a run of inline content wraps like text, anything else stacks.
    fn flow(&self, element: Div, node: &Node, palette: Palette) -> Div {
        let inline = node.children.iter().all(Node::is_inline);
        let element = if inline && !node.children.is_empty() {
            element.flex().flex_row().flex_wrap().items_baseline()
        } else {
            element.flex().flex_col()
        };
        element
            .when(
                node.children
                    .iter()
                    .any(|child| child.tag == "native-table"),
                |pane| pane.flex_1().min_h_0(),
            )
            .children(self.render_children(node, palette))
    }

    fn button(&self, base: Div, node: &Node, palette: Palette) -> Div {
        let styled = node.class_name.is_empty();
        base.flex()
            .flex_row()
            .items_center()
            .justify_center()
            .gap_1()
            .when(styled, |button| {
                button
                    .px_3()
                    .py_1()
                    .rounded_md()
                    .border_1()
                    .border_color(rgb(palette.border))
                    .bg(rgb(palette.panel))
                    .when(!node.disabled(), |button| {
                        button.hover(move |style| style.bg(rgb(palette.selection)))
                    })
            })
            .when(styled, |button| {
                button.focus(move |style| style.border_color(rgb(palette.focus)))
            })
    }

    fn image(&self, node: &Node) -> AnyElement {
        let Some(src) = node.prop_str("src") else {
            return div().id(node.id).into_any_element();
        };
        let width = node.props.get("width").and_then(|v| v.as_f64());
        let height = node.props.get("height").and_then(|v| v.as_f64());
        let Some(source) = image_source(src, std::env::current_dir().ok().as_deref()) else {
            if self.trace {
                eprintln!("gpui img: refused src {src:?}; use https:// or a path inside the app");
            }
            return div().id(node.id).into_any_element();
        };
        let element = div()
            .id(node.id)
            .when_some(node.prop_str("alt").map(str::to_owned), |el, alt| {
                el.role(Role::Image).aria_label(alt)
            })
            .child(
                img(source)
                    .when_some(width, |img, width| img.w(px(width as f32)))
                    .when_some(height, |img, height| img.h(px(height as f32))),
            );
        self.styles
            .apply(element, &node.class_name, &self.style_cx)
            .into_any_element()
    }

    fn select(&self, base: Div, node: &Node, palette: Palette) -> Div {
        let options = options(node);
        let selected = if node.value.is_empty() {
            options
                .iter()
                .find(|(_, _, selected)| *selected)
                .or(options.first())
        } else {
            options.iter().find(|(value, ..)| *value == node.value)
        };
        let shown = selected
            .map(|(_, label, _)| label.clone())
            .unwrap_or_default();
        let open = self.open_select.borrow().as_ref() == Some(&node.id);
        let base = base
            .flex()
            .flex_row()
            .items_center()
            .justify_between()
            .gap_2()
            .min_w(px(120.))
            .px_2()
            .py_1()
            .rounded_md()
            .border_1()
            .border_color(rgb(palette.border))
            .bg(rgb(palette.panel))
            .child(div().child(shown))
            .child(div().text_color(rgb(palette.muted)).child("▾"));
        if !open {
            return base;
        }
        let close = self.open_select.clone();
        let list = div()
            .occlude()
            .flex()
            .flex_col()
            .min_w(px(120.))
            .py_1()
            .rounded_md()
            .border_1()
            .border_color(rgb(palette.border))
            .bg(rgb(palette.panel))
            .shadow_md()
            .children(
                options
                    .into_iter()
                    .enumerate()
                    .map(|(index, (value, label, _))| {
                        let sender = self.events(node.id);
                        let close = close.clone();
                        div()
                            .id(("option", index))
                            .px_2()
                            .py_1()
                            .cursor_pointer()
                            .hover(move |style| style.bg(rgb(palette.selection)))
                            .child(label)
                            .on_click(move |_, window, cx| {
                                sender.send(
                                    EventKind::Change {
                                        value: Some(value.clone()),
                                        checked: None,
                                    },
                                    "pointer",
                                );
                                *close.borrow_mut() = None;
                                window.refresh();
                                cx.stop_propagation();
                            })
                    }),
            );
        base.child(deferred(anchored().snap_to_window().child(list)).with_priority(2))
    }

    fn text_field(&self, base: Div, node: &Node, palette: Palette, events: &WidgetEvents) -> Div {
        let multiline = node.tag == "textarea";
        let masked = node.input_type() == "password";
        let Some(draft) = self.filter_draft.get(&node.id).cloned() else {
            return base;
        };
        let focused = self.focused.values().any(|id| *id == node.id);
        let (before, after) = {
            let draft = draft.borrow();
            let mask = |text: &str| {
                if masked {
                    "•".repeat(text.chars().count())
                } else {
                    text.to_owned()
                }
            };
            let (before, after) = draft.split();
            (mask(before), mask(after))
        };
        let empty = before.is_empty() && after.is_empty();
        let placeholder = node.placeholder.clone();
        let keyboard = draft.clone();
        let sender = events.clone();
        let read_only = node.prop_bool("readOnly") || node.disabled();
        let keys = node.listens("keydown");
        let lines = node
            .props
            .get("lines")
            .and_then(|v| v.as_f64())
            .unwrap_or(3.) as f32;
        base.flex()
            .flex_row()
            .flex_wrap()
            .items_center()
            .min_w(px(160.))
            .when(multiline, |field| {
                field.min_h(px(20. * lines)).items_start()
            })
            .px_2()
            .py_1()
            .rounded_md()
            .border_1()
            .border_color(rgb(palette.border))
            .bg(rgb(palette.panel))
            .when(node.class_name.is_empty(), |field| {
                field.focus(move |style| style.border_color(rgb(palette.focus)))
            })
            .cursor_text()
            .when(empty && !focused, |field| {
                field.child(div().text_color(rgb(palette.muted)).child(placeholder))
            })
            .when(!empty || focused, |field| {
                field
                    .child(div().whitespace_nowrap().child(before))
                    .when(focused, |field| {
                        field.child(div().w(px(1.)).h(px(16.)).bg(rgb(palette.text)))
                    })
                    .child(div().whitespace_nowrap().child(after))
            })
            .on_key_down(move |event, _, cx| {
                let key = &event.keystroke;
                let modifiers = (&key.modifiers).into();
                if keys || key.key == "enter" {
                    sender.send(
                        EventKind::Keydown {
                            key: dom_key(&key.key),
                            modifiers,
                        },
                        "keyboard",
                    );
                }
                if read_only {
                    return;
                }
                let mut draft = keyboard.borrow_mut();
                let secondary = key.modifiers.secondary(cx);
                let changed = match (secondary, key.key.as_str()) {
                    (true, "a") => {
                        draft.select_all();
                        false
                    }
                    (true, "v") => cx
                        .read_from_clipboard()
                        .and_then(|item| item.text())
                        .map(|text| {
                            let text: String = text
                                .chars()
                                .filter(|c| multiline && *c == '\n' || !c.is_control())
                                .collect();
                            draft.insert(&text)
                        })
                        .unwrap_or(false),
                    (_, "left") => draft.move_caret(-1),
                    (_, "right") => draft.move_caret(1),
                    (_, "home") => draft.move_caret(isize::MIN),
                    (_, "end") => draft.move_caret(isize::MAX),
                    (false, "backspace") => draft.delete(-1),
                    (false, "delete") => draft.delete(1),
                    (false, "enter") if multiline => draft.insert("\n"),
                    (false, "enter") => false,
                    (false, _) if !key.modifiers.control && !key.modifiers.platform => {
                        match key.key_char.as_ref().filter(|chars| {
                            !chars.is_empty() && !chars.chars().any(char::is_control)
                        }) {
                            Some(chars) => draft.insert(chars),
                            None => return,
                        }
                    }
                    _ => return,
                };
                if changed {
                    let value = draft.value().to_owned();
                    draft.sent(value.clone());
                    sender.send(EventKind::Input { value }, "keyboard");
                }
                cx.stop_propagation();
            })
    }
}

fn toggle(base: Div, node: &Node, palette: Palette) -> Div {
    let radio = node.input_type() == "radio";
    let checked = node.prop_bool("checked");
    base.size(px(16.))
        .flex()
        .items_center()
        .justify_center()
        .border_1()
        .border_color(rgb(if checked {
            palette.button
        } else {
            palette.border
        }))
        .bg(rgb(if checked {
            palette.button
        } else {
            palette.panel
        }))
        .when(radio, |toggle| toggle.rounded_full())
        .when(!radio, |toggle| toggle.rounded_sm())
        .when(checked, |toggle| {
            toggle.child(
                div()
                    .size(px(if radio { 6. } else { 8. }))
                    .bg(rgb(0xffffff))
                    .when(radio, |dot| dot.rounded_full()),
            )
        })
}

/// Role, name and placeholder for assistive technology.
fn accessible(element: Stateful<Div>, node: &Node) -> Stateful<Div> {
    let role = match node.tag.as_str() {
        "button" => Some(Role::Button),
        "a" => Some(Role::Link),
        "select" => Some(Role::ComboBox),
        "textarea" => Some(Role::MultilineTextInput),
        "input" => Some(match node.input_type() {
            "checkbox" => Role::CheckBox,
            "radio" => Role::RadioButton,
            "search" => Role::SearchInput,
            "submit" | "button" | "reset" => Role::Button,
            _ => Role::TextInput,
        }),
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => Some(Role::Heading),
        "ul" | "ol" | "menu" => Some(Role::List),
        "li" => Some(Role::ListItem),
        "table" => Some(Role::Table),
        "tr" => Some(Role::Row),
        "td" => Some(Role::Cell),
        "th" => Some(Role::ColumnHeader),
        "img" => Some(Role::Image),
        "nav" => Some(Role::Navigation),
        "main" => Some(Role::Main),
        "form" => Some(Role::Form),
        "dialog" => Some(Role::Dialog),
        "label" | "span" | "p" | "strong" => Some(Role::Label),
        _ => None,
    };
    let label = node
        .accessibility_label
        .clone()
        .or_else(|| node.prop_str("aria-label").map(str::to_owned))
        .or_else(|| {
            (node.tag == "img")
                .then(|| node.prop_str("alt").map(str::to_owned))
                .flatten()
        });
    let level = node
        .tag
        .strip_prefix('h')
        .and_then(|n| n.parse::<usize>().ok())
        .filter(|n| (1..=6).contains(n));
    element
        .when_some(role, |element, role| element.role(role))
        .when_some(label, |element, label| element.aria_label(label))
        .when_some(level, |element, level| element.aria_level(level))
        .when(
            node.is_text_input() && !node.placeholder.is_empty(),
            |element| element.aria_placeholder(node.placeholder.clone()),
        )
}

/// `option` children of a select, through `optgroup`s: value, label, selected.
fn options(node: &Node) -> Vec<(String, String, bool)> {
    let mut found = Vec::new();
    for child in &node.children {
        match child.tag.as_str() {
            "option" => {
                let label = child.label();
                let value = child
                    .prop_str("value")
                    .map(str::to_owned)
                    .or_else(|| Some(child.value.clone()).filter(|v| !v.is_empty()))
                    .unwrap_or_else(|| label.clone());
                found.push((value, label, child.prop_bool("selected")));
            }
            "optgroup" => found.extend(options(child)),
            _ => {}
        }
    }
    found
}

/// Where an `img` may load from: an `http(s)` address, or a relative path that stays inside the
/// app folder after resolving links. Absolute and UNC paths, `..` escapes and other schemes are
/// refused, so app content cannot read arbitrary files or reach network shares.
fn image_source(src: &str, root: Option<&std::path::Path>) -> Option<gpui::ImageSource> {
    if src.starts_with("https://") || src.starts_with("http://") {
        return Some(SharedString::from(src.to_owned()).into());
    }
    if src.contains(':') || src.starts_with('\\') || src.starts_with('/') {
        return None;
    }
    let relative = std::path::Path::new(src);
    if relative.components().any(|part| {
        !matches!(
            part,
            std::path::Component::Normal(_) | std::path::Component::CurDir
        )
    }) {
        return None;
    }
    let root = root?.canonicalize().ok()?;
    let path = root.join(relative).canonicalize().ok()?;
    path.starts_with(&root).then(|| path.into())
}

/// GPUI key names to `KeyboardEvent.key` values.
pub(crate) fn dom_key(key: &str) -> String {
    match key {
        "enter" => "Enter",
        "escape" => "Escape",
        "tab" => "Tab",
        "backspace" => "Backspace",
        "delete" => "Delete",
        "space" => " ",
        "up" => "ArrowUp",
        "down" => "ArrowDown",
        "left" => "ArrowLeft",
        "right" => "ArrowRight",
        "home" => "Home",
        "end" => "End",
        "pageup" => "PageUp",
        "pagedown" => "PageDown",
        other => return other.to_owned(),
    }
    .to_owned()
}

impl FilterDraft {
    fn split(&self) -> (&str, &str) {
        let index = self
            .value()
            .char_indices()
            .nth(self.caret())
            .map_or(self.value().len(), |(index, _)| index);
        self.value().split_at(index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_load_only_from_the_web_or_inside_the_app() {
        let root = std::env::temp_dir().join(format!("joinbud-img-{}", std::process::id()));
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("assets/logo.png"), b"png").unwrap();
        assert!(image_source("https://example.com/a.png", None).is_some());
        assert!(image_source("assets/logo.png", Some(&root)).is_some());
        assert!(image_source("./assets/logo.png", Some(&root)).is_some());
        for refused in [
            "/etc/passwd",
            "file:///etc/passwd",
            "../secret.png",
            "assets/../../secret.png",
            r"\\server\share\a.png",
            r"C:\a.png",
            "data:image/png;base64,AAAA",
            "assets/missing.png",
        ] {
            assert!(image_source(refused, Some(&root)).is_none(), "{refused}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn keys_use_dom_names() {
        assert_eq!(dom_key("enter"), "Enter");
        assert_eq!(dom_key("left"), "ArrowLeft");
        assert_eq!(dom_key("a"), "a");
    }
}
