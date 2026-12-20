use std::{
    cell::RefCell,
    collections::HashMap,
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
    AnyElement, App, Bounds, Context, FocusHandle, UniformListScrollHandle, Window, WindowBounds,
    WindowOptions, div, prelude::*, px, rgb, size,
};
use serde::{Deserialize, Serialize};
use styles::StyleMap;

mod elements;
mod styles;
mod widgets;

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
    styles: StyleMap,
    focus: HashMap<usize, FocusHandle>,
    scroll: HashMap<usize, UniformListScrollHandle>,
    filter_draft: HashMap<usize, Rc<RefCell<FilterDraft>>>,
    selection: HashMap<usize, Rc<RefCell<TableSelection>>>,
    received: Option<Instant>,
    /// Bounds last sent to the worker for its DOM.
    layout: elements::LayoutCache,
    viewport: Option<(f32, f32)>,
    /// The select whose option list is open.
    open_select: Rc<RefCell<Option<usize>>>,
    /// The element that has keyboard focus, as last reported to the worker.
    focused: Option<usize>,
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
            }
            Message::Commit { .. } => return,
            Message::Error { message } => self.error = Some(message),
            Message::Command { action, id, url } => match (action.as_str(), id, url) {
                ("focus" | "blur", Some(id), _) => self.focus_request = Some((action, id)),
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
                .apply(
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
                )
                .into_any_element(),
            "native-split" => self
                .styles
                .apply(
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

impl Desktop {
    /// Report the window size and focus changes to the worker, and apply focus requests.
    fn sync_window(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let size = window.viewport_size();
        let viewport = (f32::from(size.width), f32::from(size.height));
        if self.viewport != Some(viewport) {
            self.viewport = Some(viewport);
            self.events(0).send(
                EventKind::Layout {
                    rects: Vec::new(),
                    viewport: Some(viewport),
                },
                "window",
            );
        }
        if let Some((action, id)) = self.focus_request.take()
            && let Some(handle) = self.focus.get(&id)
        {
            if action == "focus" {
                window.focus(handle, cx);
            } else if handle.is_focused(window) {
                window.blur(cx);
            }
        }
        let focused = self
            .focus
            .iter()
            .find(|(_, handle)| handle.is_focused(window))
            .map(|(id, _)| *id);
        if focused != self.focused {
            if let Some(previous) = self.focused {
                self.events(previous).send(EventKind::Blur, "focus");
            }
            if let Some(next) = focused {
                self.events(next).send(EventKind::Focus, "focus");
            }
            self.focused = focused;
        }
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
}

impl Render for Desktop {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.sync_window(window, cx);
        if self.trace && self.traced_revision != self.revision {
            self.traced_revision = self.revision;
            let labels: Vec<String> = self.children.iter().map(Node::label).collect();
            eprintln!("gpui render: revision={} text={labels:?}", self.revision);
        }

        if self.error.is_none()
            && let [surface] = self.children.as_slice()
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
                    "gpui surface: revision={} theme={} size={:?} focus={focused:?}",
                    self.revision,
                    surface.theme.as_deref().unwrap_or("dark"),
                    window.viewport_size()
                );
            }
            return div()
                .size_full()
                .on_key_down(|event, window, cx| {
                    if event.keystroke.key == "tab" {
                        if event.keystroke.modifiers.shift {
                            window.focus_prev(cx);
                        } else {
                            window.focus_next(cx);
                        }
                        cx.stop_propagation();
                    }
                })
                .child(self.render_node(surface, palette))
                .into_any_element();
        }

        // An ordinary HTML tree fills the window like a page.
        if self.error.is_none() && self.revision > 0 {
            let palette = Palette::DOCUMENT;
            return div()
                .id("joinbud-document")
                .size_full()
                .overflow_y_scroll()
                .flex()
                .flex_col()
                .bg(rgb(palette.background))
                .text_color(rgb(palette.text))
                .text_base()
                .on_key_down(|event, window, cx| {
                    if event.keystroke.key == "tab" {
                        if event.keystroke.modifiers.shift {
                            window.focus_prev(cx);
                        } else {
                            window.focus_next(cx);
                        }
                        cx.stop_propagation();
                    }
                })
                .children(
                    self.children
                        .iter()
                        .map(|node| self.render_node(node, palette)),
                )
                .into_any_element();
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
        } else if self.revision == 0 {
            panel.child("Loading React…")
        } else {
            panel.children(
                self.children
                    .iter()
                    .map(|node| self.render_node(node, Palette::CLASSIC)),
            )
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
            match StyleMap::parse(&previous) {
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
        let styles = StyleMap::parse(&bytes)?;
        if env::var("JOINBUD_NATIVE_WATCH_STYLES").is_ok_and(|value| value == "1") {
            style_watch = Some((path, bytes));
        }
        styles
    } else {
        StyleMap::default()
    };
    let (worker, messages) = Worker::start(node, worker, calculator)?;
    let trace = env::var("JOINBUD_NATIVE_TRACE").is_ok_and(|value| value == "1");
    let state = Desktop {
        children: Vec::new(),
        revision: 0,
        worker,
        error: None,
        trace,
        traced_revision: 0,
        styles,
        focus: HashMap::new(),
        scroll: HashMap::new(),
        filter_draft: HashMap::new(),
        selection: HashMap::new(),
        received: None,
        layout: Rc::default(),
        viewport: None,
        open_select: Rc::default(),
        focused: None,
        focus_request: None,
    };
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

#[cfg(target_os = "macos")]
fn app_resources(executable: &Path) -> Option<PathBuf> {
    let macos = executable.parent()?;
    let contents = macos.parent()?;
    if !macos.ends_with("Contents/MacOS") || contents.parent()?.extension()? != "app" {
        return None;
    }
    Some(contents.join("Resources"))
}

#[cfg(target_os = "macos")]
fn run_bundled_orders_desk() -> Result<(), Box<dyn Error>> {
    let resources = app_resources(&env::current_exe()?)
        .ok_or("Expected <node> <worker> <calculator> [<styles>]")?;
    let node = resources.join("runtime/bin/node");
    let worker = resources.join("worker.cjs");
    let calculator = resources.join("joinbud-calculation");
    let styles = resources.join("styles.json");
    for path in [&node, &worker, &calculator, &styles] {
        if !path.is_file() {
            return Err(format!("Missing bundled Orders Desk resource {}", path.display()).into());
        }
    }
    run(&node, &worker, &calculator, Some(styles), true)
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    let desk = env::var("JOINBUD_NATIVE_WINDOW").is_ok_and(|value| value == "orders-desk");
    match args.as_slice() {
        #[cfg(target_os = "macos")]
        [] => run_bundled_orders_desk(),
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

    #[cfg(target_os = "macos")]
    #[test]
    fn resolves_resources_relative_to_the_app_executable() {
        let bundle = Path::new("/Clean Install/JoinBud Orders Desk.app/Contents");
        assert_eq!(
            app_resources(&bundle.join("MacOS/JoinBudOrdersDesk")),
            Some(bundle.join("Resources")),
        );
        assert_eq!(app_resources(Path::new("/tmp/joinbud-native-host")), None);
        assert_eq!(app_resources(Path::new("/tmp/Contents/MacOS/host")), None);
    }
}
