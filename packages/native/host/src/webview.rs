//! `<native-webview>` and `<iframe>`: a page shown by the system browser engine (WKWebView on
//! macOS, WebView2 on Windows) as a child view placed over the element's bounds.

// On Linux only the notice is drawn, so the web view plumbing is unused there.
#![cfg_attr(
    not(any(target_os = "macos", target_os = "windows")),
    allow(dead_code, unused_imports)
)]

use std::{cell::RefCell, collections::HashMap, rc::Rc};

use gpui::{Bounds, Div, Pixels, Window, canvas, div, prelude::*, px, rgb};

use crate::{EventKind, Node, widgets::Palette, widgets::WidgetEvents};

/// The largest message a page may send, in bytes.
const MESSAGE_LIMIT: usize = 1 << 20;

/// `window.joinbud` in every page. The host only accepts and delivers messages for pages on
/// allowed origins, so a page elsewhere can call it without effect.
const BRIDGE: &str = r#"(() => {
  // Frames inside the page get no bridge; only the page itself talks to the app.
  if (window.joinbud || window !== window.top) return;
  const listeners = new Set();
  Object.defineProperty(window, 'joinbud', {
    value: Object.freeze({
      postMessage(data) { window.ipc.postMessage(JSON.stringify(data)); },
      onMessage(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      _receive(data) { for (const listener of listeners) listener(data); },
    }),
  });
})();"#;

/// `scheme://host[:port]` of an `http` or `https` URL, lowercased; `None` for anything else.
pub(crate) fn origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?;
    // Credentials before `@` are not part of the origin.
    let host = authority.rsplit('@').next()?;
    if host.is_empty() {
        return None;
    }
    Some(format!("{scheme}://{}", host.to_ascii_lowercase()))
}

/// The origin of `src` and of each `allowedOrigins` entry.
pub(crate) fn allowed_origins(node: &Node) -> Vec<String> {
    let mut allowed: Vec<String> = node.prop_str("src").and_then(origin).into_iter().collect();
    if let Some(list) = node.props.get("allowedOrigins").and_then(|v| v.as_array()) {
        allowed.extend(list.iter().filter_map(|v| v.as_str()).filter_map(origin));
    }
    allowed
}

fn is_allowed(allowed: &[String], url: &str) -> bool {
    origin(url).is_some_and(|origin| allowed.contains(&origin))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
struct Entry {
    view: wry::WebView,
    src: String,
    allowed: Rc<RefCell<Vec<String>>>,
    window: gpui::WindowId,
    painted: bool,
}

/// The web views of the app, by element ID.
#[derive(Default)]
pub(crate) struct WebViews {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    views: HashMap<usize, Entry>,
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    views: HashMap<usize, ()>,
}

pub(crate) type SharedWebViews = Rc<RefCell<WebViews>>;

impl WebViews {
    /// Drop the web views of elements that are no longer in the tree.
    pub(crate) fn retain(&mut self, ids: &[usize]) {
        self.views.retain(|id, _| ids.contains(id));
    }

    /// Hide the web views of `window` that were not painted since the last call: their element
    /// is hidden, scrolled away inside a hidden parent, or in a closed `<details>`.
    #[cfg_attr(
        not(any(target_os = "macos", target_os = "windows")),
        allow(unused_variables)
    )]
    pub(crate) fn hide_unpainted(&mut self, window: gpui::WindowId) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        for entry in self
            .views
            .values_mut()
            .filter(|entry| entry.window == window)
        {
            if !entry.painted {
                let _ = entry.view.set_visible(false);
            }
            entry.painted = false;
        }
    }

    /// Deliver `data` to the page's `window.joinbud.onMessage` listeners, if the page is on an
    /// allowed origin.
    #[cfg_attr(
        not(any(target_os = "macos", target_os = "windows")),
        allow(unused_variables)
    )]
    pub(crate) fn post(&self, id: usize, data: &serde_json::Value) {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        if let Some(entry) = self.views.get(&id)
            && let Ok(url) = entry.view.url()
            && let Some(origin) = origin(&url)
            && entry.allowed.borrow().contains(&origin)
        {
            // The page may navigate before the script runs, so the script checks the origin
            // again. JSON is a JavaScript expression, so neither value needs more escaping.
            let origin = serde_json::Value::String(origin);
            let _ = entry.view.evaluate_script(&format!(
                "if(location.origin==={origin}&&window.joinbud)window.joinbud._receive({data})"
            ));
        }
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    fn place(
        &mut self,
        id: usize,
        src: &str,
        allowed: Vec<String>,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        events: &WidgetEvents,
    ) {
        use wry::dpi::{LogicalPosition, LogicalSize};
        let rect = wry::Rect {
            position: LogicalPosition::new(
                f64::from(f32::from(bounds.origin.x)),
                f64::from(f32::from(bounds.origin.y)),
            )
            .into(),
            size: LogicalSize::new(
                f64::from(f32::from(bounds.size.width)),
                f64::from(f32::from(bounds.size.height)),
            )
            .into(),
        };
        if let Some(entry) = self.views.get_mut(&id) {
            *entry.allowed.borrow_mut() = allowed;
            if entry.src != src && origin(src).is_some() {
                entry.src = src.to_owned();
                let _ = entry.view.load_url(src);
            }
            let _ = entry.view.set_bounds(rect);
            let _ = entry.view.set_visible(true);
            entry.painted = true;
            return;
        }
        if origin(src).is_none() {
            return;
        }
        let allowed = Rc::new(RefCell::new(allowed));
        let navigation = (allowed.clone(), events.clone());
        let popup = events.clone();
        let load = events.clone();
        // The main page's address, so a message also needs the page around its sender allowed.
        let page = Rc::new(RefCell::new(src.to_owned()));
        let loading = page.clone();
        let ipc = (allowed.clone(), events.clone(), page);
        let built = wry::WebViewBuilder::new()
            .with_url(src)
            .with_bounds(rect)
            .with_initialization_script(BRIDGE)
            .with_navigation_handler(move |url| {
                let allowed = is_allowed(&navigation.0.borrow(), &url);
                navigation
                    .1
                    .send(EventKind::Navigate { url, allowed }, "webview");
                allowed
            })
            // Pages may not open windows; the app hears about it and decides.
            .with_new_window_req_handler(move |url, _| {
                popup.send(
                    EventKind::Navigate {
                        url,
                        allowed: false,
                    },
                    "webview",
                );
                wry::NewWindowResponse::Deny
            })
            .with_on_page_load_handler(move |event, url| match event {
                wry::PageLoadEvent::Started => *loading.borrow_mut() = url,
                wry::PageLoadEvent::Finished => {
                    load.send(EventKind::Load { url }, "webview");
                }
            })
            .with_ipc_handler(move |request| {
                let url = request.uri().to_string();
                let body = request.body();
                let allowed = ipc.0.borrow();
                // `url` is the sending frame's own address; the page holding it must be allowed too.
                if body.len() > MESSAGE_LIMIT
                    || !is_allowed(&allowed, &url)
                    || !is_allowed(&allowed, &ipc.2.borrow())
                {
                    return;
                }
                if let Ok(data) = serde_json::from_str(body) {
                    ipc.1.send(EventKind::Message { url, data }, "webview");
                }
            })
            .build_as_child(&*window);
        match built {
            Ok(view) => {
                self.views.insert(
                    id,
                    Entry {
                        view,
                        src: src.to_owned(),
                        allowed,
                        window: window.window_handle().window_id(),
                        painted: true,
                    },
                );
            }
            Err(error) => eprintln!("Cannot create web view for {src}: {error}"),
        }
    }
}

/// The element a web view is placed over. It is 300 by 150 pixels, as an `iframe` is in a
/// browser, until classes size it.
pub(crate) fn element(
    node: &Node,
    views: SharedWebViews,
    events: WidgetEvents,
    palette: Palette,
) -> Div {
    let frame = div()
        .relative()
        .w(px(300.))
        .h(px(150.))
        .border_1()
        .border_color(rgb(palette.border));
    let src = node.prop_str("src").unwrap_or_default().to_owned();
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let id = node.id;
        let allowed = allowed_origins(node);
        frame.child(
            canvas(
                |_, _, _| (),
                move |bounds, _, window, _| {
                    views
                        .borrow_mut()
                        .place(id, &src, allowed.clone(), bounds, window, &events);
                },
            )
            .size_full(),
        )
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (views, events);
        frame
            .p_2()
            .text_sm()
            .text_color(rgb(palette.muted))
            .child(format!("Web views are not supported on Linux yet: {src}"))
    }
}

#[cfg(test)]
mod tests {
    use super::{is_allowed, origin};

    #[test]
    fn origins_cover_scheme_host_and_port_only() {
        assert_eq!(
            origin("https://Example.com:8443/a?b#c").as_deref(),
            Some("https://example.com:8443")
        );
        assert_eq!(
            origin("http://user:pw@evil.test@site.dev/").as_deref(),
            Some("http://site.dev")
        );
        assert_eq!(origin("file:///etc/passwd"), None);
        assert_eq!(origin("javascript:alert(1)"), None);
        assert_eq!(origin("https:///nohost"), None);
    }

    #[test]
    fn navigation_needs_an_exact_origin() {
        let allowed = vec!["https://docs.example.com".to_owned()];
        assert!(is_allowed(&allowed, "https://docs.example.com/guide"));
        assert!(!is_allowed(&allowed, "https://docs.example.com.evil.test/"));
        assert!(!is_allowed(&allowed, "http://docs.example.com/"));
        assert!(!is_allowed(&allowed, "https://example.com/"));
    }
}
