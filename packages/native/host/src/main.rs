use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    env,
    error::Error,
    fs,
    io::{BufRead, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    rc::Rc,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

use async_channel::{Receiver, Sender};
use gpui::{
    AnyElement, AnyWindowHandle, App, Bounds, Context, Entity, FocusHandle,
    UniformListScrollHandle, Window, WindowBounds, WindowOptions, div, prelude::*, px, rgb, size,
};
use serde::{Deserialize, Serialize};
use styles::{StyleContext, Styles};

mod elements;
mod panes;
mod styles;
mod webview;
mod widgets;

use elements::dom_key;
use widgets::{FilterDraft, Palette, TableRow, TableSelection, TimelineStep, WidgetEvents};

const PROTOCOL: u32 = 2;

#[derive(Deserialize)]
struct WorkerMessage {
    protocol: u32,
    #[serde(flatten)]
    message: Message,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Message {
    Commit {
        revision: u64,
        children: Vec<Node>,
        #[serde(skip)]
        received: Option<Instant>,
    },
    Error {
        message: String,
    },
    Command {
        action: String,
        id: Option<usize>,
        url: Option<String>,
        data: Option<serde_json::Value>,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    id: usize,
    /// HTML tag, a `native-*` widget, `native-portal`, or `text` for a text node.
    tag: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    class_name: String,
    clickable: bool,
    accessibility_label: Option<String>,
    theme: Option<String>,
    #[serde(default)]
    value: String,
    #[serde(default)]
    placeholder: String,
    #[serde(default)]
    columns: Vec<String>,
    #[serde(default)]
    rows: Arc<Vec<TableRow>>,
    selected_id: Option<String>,
    #[serde(default)]
    steps: Vec<TimelineStep>,
    /// Other serialisable attributes: `type`, `checked`, `disabled`, `href`, `src`, ...
    #[serde(default)]
    props: serde_json::Map<String, serde_json::Value>,
    /// Event types React listens for on this element.
    #[serde(default)]
    events: Vec<String>,
    children: Vec<Node>,
}

#[derive(Serialize)]
struct HostEvent {
    protocol: u32,
    id: usize,
    revision: u64,
    #[serde(flatten)]
    action: EventKind,
}

/// Modifier keys held during an event.
#[derive(Serialize, Clone, Copy, Default, Debug)]
struct Modifiers {
    shift: bool,
    ctrl: bool,
    alt: bool,
    meta: bool,
}

impl From<&gpui::Modifiers> for Modifiers {
    fn from(held: &gpui::Modifiers) -> Self {
        Self {
            shift: held.shift,
            ctrl: held.control,
            alt: held.alt,
            meta: held.platform,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum EventKind {
    Click,
    Dblclick,
    Mouseenter,
    Mouseleave,
    Input {
        value: String,
    },
    Change {
        #[serde(skip_serializing_if = "Option::is_none")]
        value: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        checked: Option<bool>,
    },
    Keydown {
        key: String,
        modifiers: Modifiers,
    },
    Keyup {
        key: String,
        modifiers: Modifiers,
    },
    Focus,
    Blur,
    Select {
        #[serde(rename = "rowId")]
        row_id: String,
    },
    /// A window's close button, or a tab's close button with the tab ID in `data`.
    Close {
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<serde_json::Value>,
    },
    /// A window's new content size, or a split's new sizes in `data`.
    Resize {
        #[serde(skip_serializing_if = "Option::is_none")]
        width: Option<f32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        height: Option<f32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<serde_json::Value>,
    },
    Navigate {
        url: String,
        allowed: bool,
    },
    Load {
        url: String,
    },
    Message {
        url: String,
        data: serde_json::Value,
    },
    Reorder {
        #[serde(rename = "rowId")]
        row_id: String,
        index: usize,
    },
    /// Bounds of elements after a frame, for the worker's DOM: `[id, x, y, width, height]`.
    Layout {
        rects: Vec<(usize, f32, f32, f32, f32)>,
        #[serde(skip_serializing_if = "Option::is_none")]
        viewport: Option<(f32, f32)>,
    },
}

struct Worker {
    child: Child,
    events: Sender<HostEvent>,
}

impl Worker {
    fn start(
        node: &Path,
        worker: &Path,
        calculator: &Path,
    ) -> Result<(Self, Receiver<Message>), Box<dyn Error>> {
        let mut child = Command::new(node)
            .arg(worker)
            .arg(calculator)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()?;

        let input = child.stdin.take().expect("child stdin is piped");
        let output = child.stdout.take().expect("child stdout is piped");
        let (events, outgoing) = async_channel::unbounded::<HostEvent>();
        let (incoming, messages) = async_channel::bounded::<Message>(32);

        thread::spawn(move || {
            let mut input = BufWriter::new(input);
            while let Ok(event) = outgoing.recv_blocking() {
                if serde_json::to_writer(&mut input, &event).is_err()
                    || input.write_all(b"\n").is_err()
                    || input.flush().is_err()
                {
                    break;
                }
            }
        });

        thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                let message = match line {
                    Ok(line) => {
                        let received_at = Instant::now();
                        match serde_json::from_str::<WorkerMessage>(&line) {
                            Ok(mut frame) if frame.protocol == PROTOCOL => {
                                if let Message::Commit { received, .. } = &mut frame.message {
                                    *received = Some(received_at);
                                }
                                frame.message
                            }
                            Ok(frame) => Message::Error {
                                message: format!("Unsupported worker protocol {}", frame.protocol),
                            },
                            Err(error) => Message::Error {
                                message: format!("Invalid worker message: {error}"),
                            },
                        }
                    }
                    Err(error) => Message::Error {
                        message: format!("Cannot read worker output: {error}"),
                    },
                };
                if incoming.send_blocking(message).is_err() {
                    break;
                }
            }
        });

        Ok((Self { child, events }, messages))
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.events.close();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Desktop {
    children: Vec<Node>,
    revision: u64,
    worker: Worker,
    error: Option<String>,
    trace: bool,
    traced_revision: u64,
    styles: Styles,
    /// Window width and colour scheme that responsive and `dark:` classes read.
    style_cx: StyleContext,
    focus: HashMap<usize, FocusHandle>,
    scroll: HashMap<usize, UniformListScrollHandle>,
    filter_draft: HashMap<usize, Rc<RefCell<FilterDraft>>>,
    selection: HashMap<usize, Rc<RefCell<TableSelection>>>,
    received: Option<Instant>,
    /// Bounds last sent to the worker for its DOM.
    layout: elements::LayoutCache,
    /// Content size last reported for each window: 0 is the main window, others a
    /// `native-window`'s ID.
    viewports: HashMap<usize, (f32, f32)>,
    /// `native-window`s and their titles; the handle arrives once the OS window is open.
    windows: HashMap<usize, (Option<AnyWindowHandle>, String)>,
    /// Windows the user closed that had no `onClose`; they stay closed while mounted.
    dismissed: HashSet<usize>,
    /// The window each element renders in.
    owner: HashMap<usize, usize>,
    webviews: webview::SharedWebViews,
    split_sizes: panes::SplitSizes,
    /// The select whose option list is open.
    open_select: Rc<RefCell<Option<usize>>>,
    /// The element that has keyboard focus in each window, as last reported to the worker.
    focused: HashMap<usize, usize>,
    /// A focus or blur the worker asked for, applied on the next frame.
    focus_request: Option<(String, usize)>,
}

impl Desktop {
    fn apply(&mut self, message: Message, cx: &mut Context<Self>) {
        match message {
            Message::Commit {
                revision,
                children,
                received,
            } if revision > self.revision => {
                self.revision = revision;
                self.received = received;
                let previous_rows: HashMap<_, _> = self
                    .children
                    .iter()
                    .flat_map(Node::descendants)
                    .filter(|node| node.tag == "native-table")
                    .map(|node| (node.id, node.rows.len()))
                    .collect();
                let mut focus = HashMap::new();
                let mut scroll = HashMap::new();
                let mut filter_draft = HashMap::new();
                let mut selection = HashMap::new();
                for node in children.iter().flat_map(Node::descendants) {
                    if node.clickable || node.focusable() {
                        let handle = self
                            .focus
                            .remove(&node.id)
                            .unwrap_or_else(|| cx.focus_handle().tab_stop(true));
                        focus.insert(node.id, handle);
                    }
                    if node.tag == "native-table" {
                        let handle = self.scroll.remove(&node.id).unwrap_or_default();
                        if previous_rows.get(&node.id) != Some(&node.rows.len())
                            && let Some(index) = widgets::selected_row(node)
                        {
                            handle.scroll_to_item(index, gpui::ScrollStrategy::Nearest);
                        }
                        scroll.insert(node.id, handle);
                        let selected = node.selected_id.as_deref();
                        let pending = self.selection.remove(&node.id).unwrap_or_else(|| {
                            Rc::new(RefCell::new(TableSelection::new(selected)))
                        });
                        pending.borrow_mut().reconcile(selected);
                        selection.insert(node.id, pending);
                    }
                    if node.uses_draft() {
                        let draft = self.filter_draft.remove(&node.id).unwrap_or_else(|| {
                            Rc::new(RefCell::new(FilterDraft::new(&node.value)))
                        });
                        draft.borrow_mut().reconcile(&node.value);
                        filter_draft.insert(node.id, draft);
                    }
                }
                self.focus = focus;
                self.scroll = scroll;
                self.filter_draft = filter_draft;
                self.selection = selection;
                self.children = children;
                self.error = None;
                let mut owner = HashMap::new();
                for root in &self.children {
                    root.assign_owner(0, &mut owner);
                }
                self.owner = owner;
                let webviews: Vec<usize> = self
                    .children
                    .iter()
                    .flat_map(Node::descendants)
                    .filter(|node| node.is_webview())
                    .map(|node| node.id)
                    .collect();
                self.webviews.borrow_mut().retain(&webviews);
                self.sync_windows(cx);
            }
            Message::Commit { .. } => return,
            Message::Error { message } => self.error = Some(message),
            Message::Command {
                action,
                id,
                url,
                data,
            } => match (action.as_str(), id, url) {
                ("focus", Some(id), _) if self.windows.contains_key(&id) => {
                    if let Some(handle) = self.windows[&id].0 {
                        let _ = handle.update(cx, |_, window, _| window.activate_window());
                    }
                    return;
                }
                ("focus" | "blur", Some(id), _) => self.focus_request = Some((action, id)),
                ("post-message", Some(id), _) => {
                    if let Some(data) = data {
                        self.webviews.borrow().post(id, &data);
                    }
                    return;
                }
                ("open-url", _, Some(url)) => {
                    // Only web and mail links: a file or app URL must not launch programs.
                    if url.starts_with("https://")
                        || url.starts_with("http://")
                        || url.starts_with("mailto:")
                    {
                        cx.open_url(&url);
                    }
                    return;
                }
                _ => return,
            },
        }
        cx.notify();
    }

    fn render_node(&self, node: &Node, palette: Palette) -> AnyElement {
        let events = WidgetEvents {
            id: node.id,
            revision: self.revision,
            sender: self.worker.events.clone(),
            trace: self.trace,
        };
        match node.tag.as_str() {
            "native-surface" => self
                .styles
                .apply_static(
                    div()
                        .size_full()
                        .flex()
                        .flex_col()
                        .gap_5()
                        .p_6()
                        .bg(rgb(palette.background))
                        .text_color(rgb(palette.text))
                        .children(
                            node.children
                                .iter()
                                .map(|child| self.render_node(child, palette)),
                        ),
                    &node.class_name,
                    &self.style_cx,
                )
                .into_any_element(),
            // A window's content renders in its own OS window.
            "native-window" => div().into_any_element(),
            "native-webview" | "iframe" => self
                .styles
                .apply_static(
                    webview::element(node, self.webviews.clone(), events, palette),
                    &node.class_name,
                    &self.style_cx,
                )
                .into_any_element(),
            "native-tabs" => panes::tabs(node, palette, events),
            "native-split" if node.props.contains_key("sizes") => self
                .styles
                .apply_static(
                    panes::resizable_split(
                        node,
                        self.render_children(node, palette),
                        self.split_sizes.clone(),
                        palette,
                        events,
                    ),
                    &node.class_name,
                    &self.style_cx,
                )
                .into_any_element(),
            "native-split" => self
                .styles
                .apply_static(
                    div().flex().gap_5().flex_1().min_h_0().children(
                        node.children.iter().enumerate().map(|(index, child)| {
                            div()
                                .id(format!("split-{}-{index}", node.id))
                                .flex()
                                .flex_col()
                                .min_w_0()
                                .min_h_0()
                                .rounded_lg()
                                .border_1()
                                .border_color(rgb(palette.border))
                                .bg(rgb(palette.panel))
                                .p_4()
                                .when(index == 0, |pane| pane.flex_1())
                                .when(index > 0, |pane| {
                                    pane.w(gpui::relative(0.35)).overflow_y_scroll()
                                })
                                .child(self.render_node(child, palette))
                        }),
                    ),
                    &node.class_name,
                    &self.style_cx,
                )
                .into_any_element(),
            "native-filter" => widgets::filter(
                node,
                self.focus[&node.id].clone(),
                self.filter_draft[&node.id].clone(),
                palette,
                events,
            ),
            "native-table" => widgets::table(
                node,
                self.focus[&node.id].clone(),
                self.scroll[&node.id].clone(),
                self.selection[&node.id].clone(),
                palette,
                events,
                self.received,
            ),
            "native-timeline" => widgets::timeline(node, palette),
            "native-portal" => elements::portal(self.render_children(node, palette)),
            _ => self.render_html(node, palette, events),
        }
    }
}

/// What a `native-window` element asks for.
struct WindowSpec {
    id: usize,
    title: String,
    width: f32,
    height: f32,
    min: Option<(f32, f32)>,
    resizable: bool,
    tabbing: Option<String>,
}

impl WindowSpec {
    fn of(node: &Node) -> Self {
        let number = |name| {
            node.props
                .get(name)
                .and_then(serde_json::Value::as_f64)
                .map(|value| value as f32)
                .filter(|value| *value > 0.)
        };
        Self {
            id: node.id,
            title: node.prop_str("title").unwrap_or_default().to_owned(),
            width: number("width").unwrap_or(800.),
            height: number("height").unwrap_or(600.),
            min: match (number("minWidth"), number("minHeight")) {
                (None, None) => None,
                (width, height) => Some((width.unwrap_or(0.), height.unwrap_or(0.))),
            },
            resizable: node.props.get("resizable") != Some(&serde_json::Value::Bool(false)),
            tabbing: node.prop_str("tabbingId").map(str::to_owned),
        }
    }
}

/// A `native-window`'s OS window. It draws the window's part of the shared [`Desktop`].
struct WindowView {
    desktop: Entity<Desktop>,
    id: usize,
}

impl Render for WindowView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let id = self.id;
        self.desktop
            .update(cx, |desktop, cx| desktop.render_window(id, window, cx))
    }
}

/// Send a key event to the element that has keyboard focus, or to the document (ID 0) when
/// none has. The worker bubbles it from there, so each key is sent once.
fn send_key(
    focus: &HashMap<usize, FocusHandle>,
    mut events: WidgetEvents,
    window: &Window,
    action: EventKind,
) {
    events.id = focus
        .iter()
        .find(|(_, handle)| handle.is_focused(window))
        .map_or(0, |(id, _)| *id);
    events.send(action, "keyboard");
}

impl Desktop {
    fn new(worker: Worker, trace: bool, styles: Styles) -> Self {
        Desktop {
            children: Vec::new(),
            revision: 0,
            worker,
            error: None,
            trace,
            traced_revision: 0,
            styles,
            style_cx: StyleContext::default(),
            focus: HashMap::new(),
            scroll: HashMap::new(),
            filter_draft: HashMap::new(),
            selection: HashMap::new(),
            received: None,
            layout: Rc::default(),
            viewports: HashMap::new(),
            windows: HashMap::new(),
            dismissed: HashSet::new(),
            owner: HashMap::new(),
            webviews: Rc::default(),
            split_sizes: Rc::default(),
            open_select: Rc::default(),
            focused: HashMap::new(),
            focus_request: None,
        }
    }

    /// Report every key press in any window, before elements and widgets act on it, so that
    /// `document` listeners hear keys whether or not an element asked for them.
    fn forward_keys(cx: &mut Context<Self>) {
        let desktop = cx.weak_entity();
        cx.intercept_keystrokes(move |event, window, cx| {
            let key = &event.keystroke;
            let Some(desktop) = desktop.upgrade() else {
                return;
            };
            let desktop = desktop.read(cx);
            // A modifier on its own reaches here on release; it is not a key press.
            if desktop.revision == 0 || key.is_modifier_key() {
                return;
            }
            let action = EventKind::Keydown {
                key: dom_key(&key.key),
                modifiers: (&key.modifiers).into(),
            };
            send_key(&desktop.focus, desktop.events(0), window, action);
        })
        .detach();
    }

    fn find(&self, id: usize) -> Option<&Node> {
        self.children
            .iter()
            .flat_map(Node::descendants)
            .find(|node| node.id == id)
    }

    /// The top-level nodes drawn in window `key`: 0 is the main window.
    fn page(&self, key: usize) -> Vec<&Node> {
        let nodes: Vec<&Node> = if key == 0 {
            self.children.iter().collect()
        } else {
            self.find(key)
                .map(|window| window.children.iter().collect())
                .unwrap_or_default()
        };
        nodes
            .into_iter()
            .filter(|node| node.tag != "native-window")
            .collect()
    }

    /// Open, retitle and close OS windows to match the `native-window` elements.
    fn sync_windows(&mut self, cx: &mut Context<Self>) {
        let specs: Vec<WindowSpec> = self
            .children
            .iter()
            .flat_map(Node::descendants)
            .filter(|node| node.tag == "native-window")
            .map(WindowSpec::of)
            .collect();
        self.dismissed
            .retain(|id| specs.iter().any(|spec| spec.id == *id));
        let gone: Vec<usize> = self
            .windows
            .keys()
            .filter(|id| !specs.iter().any(|spec| spec.id == **id))
            .copied()
            .collect();
        for id in gone {
            if let Some((Some(handle), _)) = self.windows.remove(&id) {
                let _ = handle.update(cx, |_, window, _| window.remove_window());
            }
        }
        for spec in specs {
            if self.dismissed.contains(&spec.id) {
                continue;
            }
            if let Some((handle, title)) = self.windows.get_mut(&spec.id) {
                if *title != spec.title {
                    title.clone_from(&spec.title);
                    if let Some(handle) = handle {
                        let _ =
                            handle.update(cx, |_, window, _| window.set_window_title(&spec.title));
                    }
                }
                continue;
            }
            self.open_window(spec, cx);
        }
    }

    fn open_window(&mut self, spec: WindowSpec, cx: &mut Context<Self>) {
        let desktop = cx.entity();
        let id = spec.id;
        let title = spec.title.clone();
        let bounds = Bounds::centered(None, size(px(spec.width), px(spec.height)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            window_min_size: spec.min.map(|(width, height)| size(px(width), px(height))),
            is_resizable: spec.resizable,
            tabbing_identifier: spec.tabbing,
            ..Default::default()
        };
        let opened = cx.open_window(options, move |window, cx| {
            window.set_window_title(&title);
            let closing = desktop.clone();
            window.on_window_should_close(cx, move |_, cx| {
                closing.update(cx, |desktop, _| desktop.window_closing(id))
            });
            cx.new(|cx: &mut Context<WindowView>| {
                cx.observe(&desktop, |_, _, cx| cx.notify()).detach();
                cx.observe_window_appearance(window, |_, _, cx| cx.notify())
                    .detach();
                let activation = desktop.clone();
                cx.observe_window_activation(window, move |_, window, cx| {
                    let kind = if window.is_window_active() {
                        EventKind::Focus
                    } else {
                        EventKind::Blur
                    };
                    activation.read(cx).events(id).send(kind, "window");
                })
                .detach();
                WindowView { desktop, id }
            })
        });
        self.windows.insert(id, (None, spec.title));
        cx.spawn(async move |this, cx| {
            let opened = opened.await;
            let _ = this.update(cx, |desktop, cx| match opened {
                Ok(handle) => match desktop.windows.get_mut(&id) {
                    Some(entry) => entry.0 = Some(handle.into()),
                    // React removed the window while it was opening.
                    None => {
                        let _ = handle.update(cx, |_, window, _| window.remove_window());
                    }
                },
                Err(error) => {
                    desktop.windows.remove(&id);
                    desktop.error = Some(format!("Cannot open window: {error}"));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// The user asked to close window `id`. With `onClose` React decides; otherwise it closes.
    fn window_closing(&mut self, id: usize) -> bool {
        if self.find(id).is_some_and(|node| node.listens("close")) {
            self.events(id)
                .send(EventKind::Close { data: None }, "window");
            return false;
        }
        self.dismissed.insert(id);
        self.windows.remove(&id);
        true
    }

    /// Report window `key`'s size and focus changes to the worker, and apply focus requests.
    fn sync_window(&mut self, key: usize, window: &mut Window, cx: &mut App) {
        let size = window.viewport_size();
        // A native-surface's theme decides `dark:`; otherwise the system appearance does.
        let surface_theme = match self.page(key).as_slice() {
            [surface] if surface.tag == "native-surface" => surface.theme.clone(),
            _ => None,
        };
        self.style_cx = StyleContext {
            width: size.width,
            dark: match surface_theme.as_deref() {
                Some(theme) => theme == "dark",
                None => matches!(
                    window.appearance(),
                    gpui::WindowAppearance::Dark | gpui::WindowAppearance::VibrantDark
                ),
            },
        };
        let viewport = (f32::from(size.width), f32::from(size.height));
        if self.viewports.get(&key) != Some(&viewport) {
            self.viewports.insert(key, viewport);
            let event = if key == 0 {
                EventKind::Layout {
                    rects: Vec::new(),
                    viewport: Some(viewport),
                }
            } else {
                EventKind::Resize {
                    width: Some(viewport.0),
                    height: Some(viewport.1),
                    data: None,
                }
            };
            self.events(key).send(event, "window");
        }
        self.webviews
            .borrow_mut()
            .hide_unpainted(window.window_handle().window_id());
        let mine = |id: &usize| self.owner.get(id).copied().unwrap_or(0) == key;
        if let Some((action, id)) = self.focus_request.clone()
            && mine(&id)
            && let Some(handle) = self.focus.get(&id)
        {
            self.focus_request = None;
            if action == "focus" {
                window.focus(handle, cx);
            } else if handle.is_focused(window) {
                window.blur(cx);
            }
        }
        let focused = self
            .focus
            .iter()
            .filter(|(id, _)| mine(id))
            .find(|(_, handle)| handle.is_focused(window))
            .map(|(id, _)| *id);
        let previous = self.focused.get(&key).copied();
        if focused != previous {
            if let Some(previous) = previous {
                self.events(previous).send(EventKind::Blur, "focus");
            }
            match focused {
                Some(next) => {
                    self.events(next).send(EventKind::Focus, "focus");
                    self.focused.insert(key, next);
                }
                None => {
                    self.focused.remove(&key);
                }
            }
        }
    }

    /// A page of top-level nodes: a native surface, or HTML filling the window like a document.
    fn render_page(&self, key: usize, window: &Window) -> Option<AnyElement> {
        if self.error.is_some() || self.revision == 0 {
            return None;
        }
        let tab_keys = |event: &gpui::KeyDownEvent, window: &mut Window, cx: &mut App| {
            if event.keystroke.key == "tab" {
                if event.keystroke.modifiers.shift {
                    window.focus_prev(cx);
                } else {
                    window.focus_next(cx);
                }
                cx.stop_propagation();
            }
        };
        // GPUI offers no hook for every release: this one runs while an element has focus.
        let (focus, events) = (self.focus.clone(), self.events(0));
        let key_up = move |event: &gpui::KeyUpEvent, window: &mut Window, _: &mut App| {
            let action = EventKind::Keyup {
                key: dom_key(&event.keystroke.key),
                modifiers: (&event.keystroke.modifiers).into(),
            };
            send_key(&focus, events.clone(), window, action);
        };
        let page = self.page(key);
        if let [surface] = page.as_slice()
            && surface.tag == "native-surface"
        {
            let palette = Palette::for_theme(surface.theme.as_deref());
            if self.trace {
                let focused = surface.descendants().iter().find_map(|node| {
                    self.focus
                        .get(&node.id)
                        .filter(|handle| handle.is_focused(window))
                        .and(node.accessibility_label.as_ref())
                });
                eprintln!(
                    "gpui surface: window={key} revision={} theme={} size={:?} focus={focused:?}",
                    self.revision,
                    surface.theme.as_deref().unwrap_or("dark"),
                    window.viewport_size()
                );
            }
            return Some(
                div()
                    .size_full()
                    .on_key_down(tab_keys)
                    .capture_key_up(key_up)
                    .child(self.render_node(surface, palette))
                    .into_any_element(),
            );
        }
        let palette = Palette::DOCUMENT;
        Some(
            div()
                .id(("joinbud-document", key))
                .size_full()
                .overflow_y_scroll()
                .flex()
                .flex_col()
                .bg(rgb(palette.background))
                .text_color(rgb(palette.text))
                .text_base()
                .on_key_down(tab_keys)
                .capture_key_up(key_up)
                .children(page.into_iter().map(|node| self.render_node(node, palette)))
                .into_any_element(),
        )
    }

    fn render_window(&mut self, key: usize, window: &mut Window, cx: &mut App) -> AnyElement {
        self.sync_window(key, window, cx);
        self.render_page(key, window)
            .unwrap_or_else(|| div().size_full().into_any_element())
    }
}

impl Node {
    fn descendants(&self) -> Vec<&Self> {
        let mut nodes = vec![self];
        for child in &self.children {
            nodes.extend(child.descendants());
        }
        nodes
    }

    fn label(&self) -> String {
        let mut label = self.text.clone();
        for child in &self.children {
            label.push_str(&child.label());
        }
        label
    }

    /// Record the window each node renders in: a `native-window`'s content renders in it.
    fn assign_owner(&self, window: usize, owner: &mut HashMap<usize, usize>) {
        owner.insert(self.id, window);
        let inner = if self.tag == "native-window" {
            self.id
        } else {
            window
        };
        for child in &self.children {
            child.assign_owner(inner, owner);
        }
    }

    fn is_webview(&self) -> bool {
        self.tag == "native-webview" || self.tag == "iframe"
    }
}

impl Render for Desktop {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.sync_window(0, window, cx);
        if self.trace && self.traced_revision != self.revision {
            self.traced_revision = self.revision;
            let labels: Vec<String> = self.children.iter().map(Node::label).collect();
            eprintln!(
                "gpui render: revision={} text={labels:?} windows={}",
                self.revision,
                self.windows.len()
            );
        }
        if let Some(page) = self.render_page(0, window) {
            return page;
        }

        let panel = div()
            .w_full()
            .max_w(px(370.))
            .p_6()
            .rounded_lg()
            .border_1()
            .border_color(rgb(0x344258))
            .bg(rgb(0x1c2738));

        let panel = if let Some(error) = &self.error {
            panel.text_color(rgb(0xffb2b2)).child(error.clone())
        } else {
            panel.child("Loading React…")
        };

        div()
            .flex()
            .items_center()
            .justify_center()
            .size_full()
            .bg(rgb(0x101826))
            .text_color(rgb(0xeff5ff))
            .child(panel)
            .into_any_element()
    }
}

fn watch_styles(path: PathBuf, mut previous: Vec<u8>, cx: &mut Context<Desktop>) {
    let background = cx.background_executor().clone();
    cx.spawn(async move |view, cx| {
        loop {
            background.timer(Duration::from_millis(250)).await;
            if view.upgrade().is_none() {
                return;
            }
            let path = path.clone();
            let Ok(bytes) = background.spawn(async move { fs::read(path) }).await else {
                continue;
            };
            if bytes == previous {
                continue;
            }
            previous = bytes;
            match Styles::parse(&previous) {
                Ok(styles) => {
                    if view
                        .update(cx, |view, cx| {
                            if view.trace {
                                eprintln!(
                                    "gpui styles reloaded: revision={} rules={}",
                                    view.revision,
                                    styles.len()
                                );
                            }
                            view.styles = styles;
                            cx.notify();
                        })
                        .is_err()
                    {
                        return;
                    }
                }
                Err(error) => eprintln!("Cannot reload native styles: {error}"),
            }
        }
    })
    .detach();
}

fn run(
    node: &Path,
    worker: &Path,
    calculator: &Path,
    style_path: Option<PathBuf>,
    desk: bool,
) -> Result<(), Box<dyn Error>> {
    #[cfg(target_os = "linux")]
    if env::var_os("DISPLAY").is_none_or(|display| display.is_empty()) {
        return Err(
            "JoinBud Native requires an X11 display on Linux. Run it with DISPLAY set.".into(),
        );
    }

    let mut style_watch = None;
    let styles = if let Some(path) = style_path {
        let bytes = fs::read(&path)?;
        let styles = Styles::parse(&bytes)?;
        if env::var("JOINBUD_NATIVE_WATCH_STYLES").is_ok_and(|value| value == "1") {
            style_watch = Some((path, bytes));
        }
        styles
    } else {
        Styles::default()
    };
    let (worker, messages) = Worker::start(node, worker, calculator)?;
    let trace = env::var("JOINBUD_NATIVE_TRACE").is_ok_and(|value| value == "1");
    let state = Desktop::new(worker, trace, styles);
    let launch_error = Rc::new(RefCell::new(None));
    let report_error = launch_error.clone();

    #[cfg(target_os = "linux")]
    let application = gpui_platform::linux(gpui::WindowingModes::X11);
    #[cfg(not(target_os = "linux"))]
    let application = gpui_platform::application();

    let (title, (width, height)) = window_config(
        desk,
        env::var("JOINBUD_NATIVE_TITLE").ok(),
        env::var("JOINBUD_NATIVE_WINDOW_SIZE").ok().as_deref(),
    );

    application.run(move |cx: &mut App| {
        let window_size = size(px(width), px(height));
        let bounds = Bounds::centered(None, window_size, cx);
        let window = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: desk.then(|| size(px(780.), px(450.))),
                // Install GPUI’s frame callbacks before AppKit orders in the window.
                show: !cfg!(target_os = "macos"),
                ..Default::default()
            },
            move |window, cx| {
                window.set_window_title(&title);
                cx.new(|cx: &mut Context<Desktop>| {
                    Desktop::forward_keys(cx);
                    // `dark:` classes follow the system appearance.
                    cx.observe_window_appearance(window, |_, _, cx| cx.notify())
                        .detach();
                    if let Some((path, bytes)) = style_watch {
                        watch_styles(path, bytes, cx);
                    }
                    cx.spawn(async move |view, cx| {
                        while let Ok(message) = messages.recv().await {
                            if view.update(cx, |view, cx| view.apply(message, cx)).is_err() {
                                return;
                            }
                        }
                        let _ = view.update(cx, |view, cx| {
                            if view.error.is_none() {
                                view.apply(
                                    Message::Error {
                                        message: "React worker exited".into(),
                                    },
                                    cx,
                                );
                            }
                        });
                    })
                    .detach();
                    state
                })
            },
        );
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        cx.spawn(async move |cx: &mut gpui::AsyncApp| match window.await {
            Ok(window) => {
                cx.update(|cx| cx.activate(true));
                #[cfg(target_os = "macos")]
                if let Err(error) = window.update(cx, |_, window, _| window.activate_window()) {
                    report_error.replace(Some(error.to_string()));
                    cx.update(|cx| cx.quit());
                }
                #[cfg(not(target_os = "macos"))]
                let _ = window;
            }
            Err(error) => {
                report_error.replace(Some(error.to_string()));
                cx.update(|cx| cx.quit());
            }
        })
        .detach();
    });
    match launch_error.take() {
        Some(error) => Err(format!("Cannot open GPUI window: {error}").into()),
        None => Ok(()),
    }
}

fn parse_window_size(value: &str) -> Option<(f32, f32)> {
    let (width, height) = value.split_once('x')?;
    let width = width.parse::<u16>().ok().filter(|width| *width > 0)?;
    let height = height.parse::<u16>().ok().filter(|height| *height > 0)?;
    Some((width.into(), height.into()))
}

fn window_config(desk: bool, title: Option<String>, size: Option<&str>) -> (String, (f32, f32)) {
    let title = title.unwrap_or_else(|| {
        if desk {
            "JoinBud Native · Orders Desk".into()
        } else {
            "JoinBud Native".into()
        }
    });
    let size =
        size.and_then(parse_window_size)
            .unwrap_or(if desk { (1120., 720.) } else { (500., 320.) });
    (title, size)
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    let desk = env::var("JOINBUD_NATIVE_WINDOW").is_ok_and(|value| value == "orders-desk");
    match args.as_slice() {
        [node, worker, calculator] => run(
            Path::new(node),
            Path::new(worker),
            Path::new(calculator),
            None,
            desk,
        ),
        [node, worker, calculator, styles] => run(
            Path::new(node),
            Path::new(worker),
            Path::new(calculator),
            Some(PathBuf::from(styles)),
            desk,
        ),
        _ => Err("Expected <node> <worker> <calculator> [<styles>]".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_config_prefers_overrides_and_ignores_malformed_sizes() {
        assert_eq!(
            window_config(false, None, None),
            ("JoinBud Native".into(), (500., 320.)),
        );
        assert_eq!(
            window_config(true, None, None),
            ("JoinBud Native · Orders Desk".into(), (1120., 720.)),
        );
        assert_eq!(
            window_config(true, Some("Invoices".into()), Some("900x600")),
            ("Invoices".into(), (900., 600.)),
        );
        for malformed in ["", "900", "900x", "x600", "0x600", "900x-1", "9e2x600"] {
            assert_eq!(parse_window_size(malformed), None, "{malformed}");
            assert_eq!(window_config(false, None, Some(malformed)).1, (500., 320.));
        }
    }

    /// Every key reaches the worker once: at the focused element, or the document (ID 0).
    #[gpui::test]
    fn keys_reach_the_worker_with_and_without_focus(cx: &mut gpui::TestAppContext) {
        let (events, sent) = async_channel::unbounded();
        let worker = Worker {
            child: Command::new(if cfg!(windows) { "cmd" } else { "true" })
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .spawn()
                .expect("a child process to stand in for the worker"),
            events,
        };
        let (desktop, cx) = cx.add_window_view(|_, cx| {
            Desktop::forward_keys(cx);
            Desktop::new(worker, false, Styles::default())
        });
        let message: WorkerMessage = serde_json::from_value(serde_json::json!({
            "protocol": PROTOCOL, "kind": "commit", "revision": 1,
            "children": [{
                "id": 7, "tag": "input", "clickable": false,
                "events": ["keydown", "keyup"], "children": []
            }]
        }))
        .expect("a commit");
        desktop.update(cx, |desktop, cx| desktop.apply(message.message, cx));
        cx.run_until_parked();

        let keys = || {
            std::iter::from_fn(|| sent.try_recv().ok())
                .filter_map(|event| match event.action {
                    EventKind::Keydown { key, modifiers } => Some((event.id, key, modifiers.meta)),
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        cx.simulate_keystrokes("escape cmd-k");
        assert_eq!(keys(), [(0, "Escape".into(), false), (0, "k".into(), true)]);

        desktop.update_in(cx, |desktop, window, cx| {
            window.focus(&desktop.focus[&7], cx);
        });
        cx.run_until_parked();
        cx.simulate_keystrokes("enter a");
        assert_eq!(keys(), [(7, "Enter".into(), false), (7, "a".into(), false)]);

        cx.simulate_event(gpui::KeyUpEvent {
            keystroke: gpui::Keystroke::parse("a").expect("a keystroke"),
        });
        let released: Vec<_> = std::iter::from_fn(|| sent.try_recv().ok())
            .filter_map(|event| match event.action {
                EventKind::Keyup { key, .. } => Some((event.id, key)),
                _ => None,
            })
            .collect();
        assert_eq!(released, [(7, "a".into())]);
    }
}
