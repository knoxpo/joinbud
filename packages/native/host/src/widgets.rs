use std::{cell::RefCell, collections::VecDeque, rc::Rc, time::Instant};

use accesskit::ActionData;
use async_channel::Sender;
use gpui::{
    AccessibleAction, AnyElement, App, FocusHandle, FontWeight, Role, ScrollStrategy,
    UniformListScrollHandle, Window, div, prelude::*, px, rgb, uniform_list,
};
use serde::Deserialize;

use crate::{EventKind, HostEvent, Node, PROTOCOL};

#[derive(Clone, Copy)]
pub(crate) struct Palette {
    pub background: u32,
    pub panel: u32,
    pub text: u32,
    pub muted: u32,
    pub border: u32,
    pub button: u32,
    pub focus: u32,
    pub selection: u32,
}

impl Palette {
    pub const CLASSIC: Self = Self {
        background: 0x101826,
        panel: 0x1c2738,
        text: 0xeff5ff,
        muted: 0xa9b7c8,
        border: 0x344258,
        button: 0x327eea,
        focus: 0x8cc8ff,
        selection: 0x244975,
    };

    /// A white page with dark text, the default for HTML outside a `native-surface`.
    pub const DOCUMENT: Self = Self {
        background: 0xffffff,
        panel: 0xffffff,
        text: 0x111827,
        muted: 0x6b7280,
        border: 0xd1d5db,
        button: 0x2563eb,
        focus: 0x2563eb,
        selection: 0xe5e7eb,
    };

    pub fn for_theme(theme: Option<&str>) -> Self {
        if theme == Some("light") {
            Self {
                background: 0xeff3f8,
                panel: 0xffffff,
                text: 0x13263a,
                muted: 0x465d74,
                border: 0xc9d5e1,
                button: 0x155db8,
                focus: 0x115fbe,
                selection: 0xd9eaff,
            }
        } else {
            Self::CLASSIC
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct TableRow {
    id: String,
    cells: Vec<String>,
}

#[derive(Deserialize)]
pub(crate) struct TimelineStep {
    label: String,
    detail: String,
    complete: bool,
}

#[derive(Clone)]
pub(crate) struct WidgetEvents {
    pub id: usize,
    pub revision: u64,
    pub sender: Sender<HostEvent>,
    pub trace: bool,
}

impl WidgetEvents {
    pub fn send(&self, action: EventKind, source: &str) -> bool {
        if self.trace && !matches!(action, EventKind::Layout { .. }) {
            eprintln!(
                "gpui event: revision={} id={} via={source} {action:?}",
                self.revision, self.id
            );
        }
        match self.sender.try_send(HostEvent {
            protocol: PROTOCOL,
            id: self.id,
            revision: self.revision,
            action,
        }) {
            Ok(()) => true,
            Err(error) => {
                eprintln!("Cannot send GPUI event: {error}");
                false
            }
        }
    }
}

/// Text the user is editing. Edits are sent at once and shown before React commits them; a
/// commit that is not one of ours replaces the text.
pub(crate) struct FilterDraft {
    value: String,
    committed: String,
    pending: VecDeque<String>,
    selected_all: bool,
    /// Caret position in characters.
    caret: usize,
}

impl FilterDraft {
    pub fn new(value: &str) -> Self {
        Self {
            value: value.into(),
            committed: value.into(),
            pending: VecDeque::new(),
            selected_all: false,
            caret: value.chars().count(),
        }
    }

    pub fn reconcile(&mut self, value: &str) {
        if let Some(index) = self.pending.iter().rposition(|pending| pending == value) {
            self.pending.drain(..=index);
        } else if self.committed != value {
            self.pending.clear();
            self.value = value.into();
            self.caret = self.value.chars().count();
        }
        self.committed = value.into();
    }

    pub fn value(&self) -> &str {
        &self.value
    }

    pub fn caret(&self) -> usize {
        self.caret.min(self.value.chars().count())
    }

    pub fn select_all(&mut self) {
        self.selected_all = true;
    }

    /// Record an edit already sent to the worker, so its commit is recognised.
    pub fn sent(&mut self, value: String) {
        self.pending.push_back(value);
    }

    fn byte(&self, caret: usize) -> usize {
        self.value
            .char_indices()
            .nth(caret)
            .map_or(self.value.len(), |(index, _)| index)
    }

    /// Insert at the caret, replacing everything after select-all. Returns whether text changed.
    pub fn insert(&mut self, text: &str) -> bool {
        if self.selected_all {
            self.selected_all = false;
            self.value.clear();
            self.caret = 0;
        }
        if text.is_empty() {
            return false;
        }
        let at = self.byte(self.caret());
        self.value.insert_str(at, text);
        self.caret = self.caret() + text.chars().count();
        true
    }

    /// Delete one character before (`-1`) or after (`1`) the caret, or everything after
    /// select-all.
    pub fn delete(&mut self, direction: isize) -> bool {
        if self.selected_all {
            self.selected_all = false;
            let had = !self.value.is_empty();
            self.value.clear();
            self.caret = 0;
            return had;
        }
        let caret = self.caret();
        let (start, end) = if direction < 0 {
            if caret == 0 {
                return false;
            }
            (caret - 1, caret)
        } else {
            if caret >= self.value.chars().count() {
                return false;
            }
            (caret, caret + 1)
        };
        let (from, to) = (self.byte(start), self.byte(end));
        self.value.replace_range(from..to, "");
        self.caret = start;
        true
    }

    /// Move the caret; `isize::MIN` and `isize::MAX` go to the start and end. Never edits text.
    pub fn move_caret(&mut self, by: isize) -> bool {
        self.selected_all = false;
        let length = self.value.chars().count() as isize;
        self.caret = (self.caret() as isize).saturating_add(by).clamp(0, length) as usize;
        false
    }

    fn change(&mut self, value: String, events: &WidgetEvents, source: &str) {
        self.selected_all = false;
        if self.value != value
            && events.send(
                EventKind::Input {
                    value: value.clone(),
                },
                source,
            )
        {
            self.value = value.clone();
            self.caret = self.value.chars().count();
            self.pending.push_back(value);
        }
    }
}

pub(crate) struct TableSelection {
    committed: Option<String>,
    pending: VecDeque<String>,
}

impl TableSelection {
    pub fn new(selected: Option<&str>) -> Self {
        Self {
            committed: selected.map(Into::into),
            pending: VecDeque::new(),
        }
    }

    pub fn reconcile(&mut self, selected: Option<&str>) {
        let acknowledged =
            selected.and_then(|id| self.pending.iter().rposition(|pending| pending == id));
        if let Some(index) = acknowledged {
            self.pending.drain(..=index);
        } else if self.committed.as_deref() != selected {
            self.pending.clear();
        }
        self.committed = selected.map(Into::into);
    }

    fn current(&self) -> Option<&str> {
        self.pending
            .back()
            .map(String::as_str)
            .or(self.committed.as_deref())
    }

    fn select(&mut self, row_id: String, events: &WidgetEvents, source: &str) {
        if events.send(
            EventKind::Select {
                row_id: row_id.clone(),
            },
            source,
        ) {
            self.pending.push_back(row_id);
        }
    }
}

pub(crate) fn filter(
    node: &Node,
    focus: FocusHandle,
    draft: Rc<RefCell<FilterDraft>>,
    palette: Palette,
    events: WidgetEvents,
) -> AnyElement {
    let value = draft.borrow().value.clone();
    let label = node
        .accessibility_label
        .as_deref()
        .unwrap_or("Filter")
        .to_owned();
    let keyboard_draft = draft.clone();
    let keyboard_events = events.clone();
    let pointer_focus = focus.clone();
    let text = if value.is_empty() {
        node.placeholder.clone()
    } else {
        value.clone()
    };
    div()
        .id(node.id)
        .role(Role::SearchInput)
        .aria_label(label)
        .aria_placeholder(node.placeholder.clone())
        .aria_value(value.clone())
        .track_focus(&focus)
        .tab_stop(true)
        .rounded_md()
        .border_1()
        .border_color(rgb(palette.border))
        .focus(move |style| style.border_color(rgb(palette.focus)))
        .px_3()
        .py_2()
        .text_color(rgb(if value.is_empty() {
            palette.muted
        } else {
            palette.text
        }))
        .child(text)
        .on_click(move |_, window, cx| window.focus(&pointer_focus, cx))
        .on_key_down(move |event, _, cx| {
            let key = &event.keystroke;
            let mut draft = keyboard_draft.borrow_mut();
            let mut value = if draft.selected_all {
                String::new()
            } else {
                draft.value.clone()
            };
            match (key.modifiers.secondary(cx), key.key.as_str()) {
                (true, "a") => draft.selected_all = true,
                (true, "v") => {
                    if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
                        value.extend(text.chars().filter(|character| !character.is_control()));
                        draft.change(value, &keyboard_events, "keyboard");
                    }
                }
                (false, "backspace") => {
                    value.pop();
                    draft.change(value, &keyboard_events, "keyboard");
                }
                (false, "escape") => draft.change(String::new(), &keyboard_events, "keyboard"),
                (false, _) if !key.modifiers.control && !key.modifiers.platform => {
                    let Some(chars) = key
                        .key_char
                        .as_ref()
                        .filter(|chars| !chars.is_empty() && !chars.chars().any(char::is_control))
                    else {
                        return;
                    };
                    value.push_str(chars);
                    draft.change(value, &keyboard_events, "keyboard");
                }
                _ => return,
            }
            cx.stop_propagation();
        })
        .on_a11y_action(AccessibleAction::SetValue, move |data, _, _| {
            if let Some(ActionData::Value(value)) = data {
                draft
                    .borrow_mut()
                    .change(value.to_string(), &events, "accessibility");
            }
        })
        .into_any_element()
}

pub(crate) fn selected_row(node: &Node) -> Option<usize> {
    let id = node.selected_id.as_ref()?;
    node.rows.iter().position(|row| &row.id == id)
}

pub(crate) fn table(
    node: &Node,
    focus: FocusHandle,
    scroll: UniformListScrollHandle,
    selection: Rc<RefCell<TableSelection>>,
    palette: Palette,
    events: WidgetEvents,
    received: Option<Instant>,
) -> AnyElement {
    let label = node
        .accessibility_label
        .as_deref()
        .unwrap_or("Orders")
        .to_owned();
    let rows = node.rows.clone();
    let selected_id = node.selected_id.clone();
    let length = rows.len();
    let selected = selected_row(node);
    let key_rows = rows.clone();
    let key_events = events.clone();
    let key_scroll = scroll.clone();
    let key_selection = selection.clone();
    let render_focus = focus.clone();
    // AccessKit does not expose selectable grid rows on macOS or Windows.
    let use_accessible_list = cfg!(any(target_os = "macos", target_os = "windows"));
    let header = div()
        .id("header")
        .when(!use_accessible_list, |header| header.role(Role::Row))
        .flex()
        .rounded_t_md()
        .px_2()
        .py_2()
        .bg(rgb(palette.background))
        .text_color(rgb(palette.muted))
        .text_sm()
        .font_weight(FontWeight::SEMIBOLD)
        .children(node.columns.iter().enumerate().map(|(index, column)| {
            div()
                .id(index)
                .when(!use_accessible_list, |heading| {
                    heading
                        .role(Role::ColumnHeader)
                        .aria_column_index(index)
                        .aria_label(column.clone())
                })
                .flex_1()
                .min_w_0()
                .child(column.clone())
        }));
    div().id(node.id).role(if use_accessible_list { Role::ListBox } else { Role::Grid }).aria_label(label)
        .when(!use_accessible_list, |grid| grid.aria_row_count(length).aria_column_count(node.columns.len()))
        .track_focus(&focus).tab_stop(true)
        .flex().flex_col().w_full().flex_1().min_h_0()
        .rounded_md().border_1().border_color(rgb(palette.border))
        .focus(move |style| style.border_color(rgb(palette.focus)))
        .on_key_down(move |event, window, cx| {
            if length == 0 {
                return;
            }
            let mut selection = key_selection.borrow_mut();
            // Navigate from the newest requested row, not the last committed one.
            let selected = selection.current()
                .and_then(|id| key_rows.iter().position(|row| row.id == id))
                .or(selected);
            let index = match event.keystroke.key.as_str() {
                "up" => selected.map_or(0, |index| index.saturating_sub(1)),
                "down" => selected.map_or(0, |index| (index + 1).min(length - 1)),
                "home" => 0,
                "end" => length - 1,
                _ => return,
            };
            key_scroll.scroll_to_item(index, ScrollStrategy::Nearest);
            selection.select(key_rows[index].id.clone(), &key_events, "keyboard");
            window.refresh();
            cx.stop_propagation();
        })
        .child(header)
        .when(length == 0, |grid| grid.child(
            div().id("empty").role(Role::Label).aria_label("No matching orders")
                .p_3().child("No matching orders")
        ))
        .when(length > 0, |grid| {
            grid.child(uniform_list("visible-orders", length, move |range, _, _| {
                if events.trace && !range.is_empty() {
                    let elapsed_ms = received.map(|time| time.elapsed().as_secs_f64() * 1000.);
                    eprintln!(
                        "gpui table: revision={} rows={length} visible={}..{} selected={selected_id:?} snapshot_to_layout_ms={elapsed_ms:?}",
                        events.revision, range.start, range.end,
                    );
                }
                range.map(|index| render_row(index, &rows[index], length, selected, palette, &render_focus, &selection, &events))
                    .collect()
            }).w_full().flex_1().min_h_0().track_scroll(&scroll))
        })
        .into_any_element()
}

#[allow(clippy::too_many_arguments)] // One row of a virtual list; a struct would only rename them.
fn render_row(
    index: usize,
    row: &TableRow,
    length: usize,
    selected: Option<usize>,
    palette: Palette,
    focus: &FocusHandle,
    selection: &Rc<RefCell<TableSelection>>,
    events: &WidgetEvents,
) -> AnyElement {
    let is_selected = selected == Some(index);
    let use_accessible_list = cfg!(any(target_os = "macos", target_os = "windows"));
    let label = row.cells.join(", ");
    let pointer_events = events.clone();
    let accessible_events = events.clone();
    let pointer_id = row.id.clone();
    let accessible_id = row.id.clone();
    let pointer_focus = focus.clone();
    let accessible_focus = focus.clone();
    let pointer_selection = selection.clone();
    let accessible_selection = selection.clone();
    let select = move |row_id,
                       source,
                       focus: &FocusHandle,
                       window: &mut Window,
                       cx: &mut App,
                       selection: &RefCell<TableSelection>,
                       events: &WidgetEvents| {
        window.focus(focus, cx);
        selection.borrow_mut().select(row_id, events, source);
    };
    div()
        .id(row.id.clone())
        .role(if use_accessible_list {
            Role::ListBoxOption
        } else {
            Role::Row
        })
        .aria_label(label.clone())
        .aria_selected(is_selected)
        .when(use_accessible_list, |line| {
            line.aria_value(label)
                .aria_position_in_set(index + 1)
                .aria_size_of_set(length)
                .when(is_selected, |line| line.aria_active_descendant())
        })
        .when(!use_accessible_list, |line| line.aria_row_index(index))
        .flex()
        .w_full()
        .h(px(38.))
        .items_center()
        .px_2()
        .text_sm()
        .border_b_1()
        .border_color(rgb(palette.border))
        .cursor_pointer()
        .when(is_selected, |line| line.bg(rgb(palette.selection)))
        .hover(move |line| line.bg(rgb(palette.selection)))
        .children(row.cells.iter().enumerate().map(|(index, cell)| {
            div()
                .id(index)
                .when(!use_accessible_list, |cell_view| {
                    cell_view
                        .role(Role::Cell)
                        .aria_column_index(index)
                        .aria_label(cell.clone())
                })
                .flex_1()
                .min_w_0()
                .truncate()
                .child(cell.clone())
        }))
        .on_click(move |_, window, cx| {
            select(
                pointer_id.clone(),
                "pointer",
                &pointer_focus,
                window,
                cx,
                &pointer_selection,
                &pointer_events,
            );
        })
        .on_a11y_action(AccessibleAction::Click, move |_, window, cx| {
            select(
                accessible_id.clone(),
                "accessibility",
                &accessible_focus,
                window,
                cx,
                &accessible_selection,
                &accessible_events,
            );
        })
        .into_any_element()
}

pub(crate) fn timeline(node: &Node, palette: Palette) -> AnyElement {
    let title = node
        .accessibility_label
        .as_deref()
        .unwrap_or("Status timeline")
        .to_owned();
    div()
        .id(node.id)
        .role(Role::List)
        .aria_label(title.clone())
        .flex()
        .flex_col()
        .gap_3()
        .child(
            div()
                .id("title")
                .role(Role::Heading)
                .aria_level(3)
                .aria_label(title.clone())
                .text_sm()
                .font_weight(FontWeight::SEMIBOLD)
                .child(title),
        )
        .children(node.steps.iter().enumerate().map(|(index, step)| {
            let state = if step.complete {
                "Completed"
            } else {
                "Pending"
            };
            div()
                .id(index)
                .role(Role::ListItem)
                .aria_label(format!("{}, {state}, {}", step.label, step.detail))
                .flex()
                .gap_3()
                .items_start()
                .child(
                    div()
                        .mt_1()
                        .size(px(12.))
                        .rounded_full()
                        .border_1()
                        .border_color(rgb(palette.focus))
                        .when(step.complete, |dot| dot.bg(rgb(palette.focus))),
                )
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap_1()
                        .child(
                            div()
                                .text_sm()
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(step.label.clone()),
                        )
                        .child(
                            div()
                                .text_xs()
                                .text_color(rgb(palette.muted))
                                .child(step.detail.clone()),
                        ),
                )
        }))
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn table_selection_navigates_from_pending_rows_until_committed() {
        let mut selection = TableSelection::new(Some("a"));
        assert_eq!(selection.current(), Some("a"));
        selection.pending.extend(["b".to_owned(), "c".to_owned()]);
        assert_eq!(selection.current(), Some("c"));
        // A commit for the first request keeps the newer one pending.
        selection.reconcile(Some("b"));
        assert_eq!(selection.current(), Some("c"));
        selection.reconcile(Some("c"));
        assert!(selection.pending.is_empty());
        assert_eq!(selection.current(), Some("c"));
        // A selection the host did not request replaces pending rows.
        selection.pending.push_back("d".to_owned());
        selection.reconcile(Some("z"));
        assert_eq!(selection.current(), Some("z"));
        selection.pending.push_back("d".to_owned());
        selection.reconcile(None);
        assert_eq!(selection.current(), None);
    }
}
