# Web views

A web view shows a web page inside a native window, like an `iframe` in a browser: a sign-in page, the product's documentation, or a dashboard that already exists on the web. The rest of the app stays native. GPUI draws your interface and the system's browser engine draws only the page.

`<native-webview>` and `<iframe>` both create one.

::example native-windows#webview

## Props

| Prop             | Type                                | Meaning                                                                       |
| ---------------- | ----------------------------------- | ----------------------------------------------------------------------------- |
| `src`            | `string`                            | Required. An `https://` address, or `http://` for local development           |
| `allowedOrigins` | `string[]`                          | Other origins the page may navigate to, such as `https://sso.example.com`     |
| `onNavigate`     | `(event: { url, allowed }) => void` | Before each navigation, including blocked ones                                |
| `onLoad`         | `(event: { url }) => void`          | A page finished loading                                                       |
| `onMessage`      | `(event: { data, url }) => void`    | The page called `window.joinbud.postMessage(data)`                            |
| `className`      | `string`                            | Size and place it with Tailwind classes. Without them it is 300 by 150 pixels |

The ref is a [`NativeWebViewElement`](/docs/api/native-types/NativeWebViewElement). Its `postMessage(data)` sends a value to the page.

`<NativeWebView>` is the same element as a component. Use it in files whose JSX is typed by React DOM, and to type the messages: `<NativeWebView<FromPage, ToPage>>` types `event.data` in `onMessage` and the argument of `ref.current.postMessage`.

## Talking to the page

Every page in a web view has a small `window.joinbud` object:

```js
// In the web page
window.joinbud.onMessage((data) => {
  document.body.dataset.theme = data.theme;
});
window.joinbud.postMessage({ ready: true });
```

On the app side, `onMessage` receives what the page sent, and `ref.current.postMessage(value)` sends something back. Messages are JSON values: objects, arrays, strings, numbers, booleans and `null`. A message from the page can be at most 1 MiB.

```mermaid
sequenceDiagram
  participant Page as Web page
  participant Host as GPUI host
  participant App as React app
  Page->>Host: window.joinbud.postMessage({ ready: true })
  Host->>Host: is the page on an allowed origin?
  Host->>App: onMessage({ data, url })
  App->>Host: ref.current.postMessage({ theme: 'dark' })
  Host->>Page: window.joinbud.onMessage listeners
```

## Security

A web view runs someone else's code next to your app, so it is shut in by default:

- **Navigation stays on allowed origins.** The origin of `src` is allowed, and so is every entry of `allowedOrigins`. An origin is the scheme, host and port: `https://example.com` does not allow `https://example.com.evil.test` or `http://example.com`. Other navigations are blocked, and `onNavigate` hears about them with `allowed: false`, so the app can open them in the default browser.
- **Pages cannot open windows.** A link with `target="_blank"` or a `window.open` call is blocked and reported through `onNavigate`.
- **Messages only cross on allowed origins.** Only the page itself gets `window.joinbud`, not frames inside it. The host drops a message unless both the page and the frame that sent it are on allowed origins, and a `postMessage` from the app is only delivered if the page is still on the allowed origin when the message arrives.
- **The page gets nothing else.** It cannot call your handlers, read files or reach Node.js or Bun. It gets exactly what your `onMessage` handler chooses to do with its messages. Treat message data as untrusted input and check it before acting on it.
- **Only web addresses load.** `file:`, `javascript:` and other schemes are refused.

::demo native-webview Simulated: choose where a page tries to go and see whether the host allows it. Only the scheme, the host and the port count, and they must match exactly. A blocked navigation still reaches onNavigate with allowed: false.

## Platform support

| Platform | Engine            | Notes                                                                     |
| -------- | ----------------- | ------------------------------------------------------------------------- |
| macOS    | WKWebView         | Part of macOS                                                             |
| Windows  | WebView2          | Included in Windows 11 and current Windows 10; `joinbud doctor` checks it |
| Linux    | Not supported yet | The element shows a notice with the address instead of the page           |

The page is a separate view laid over the element. It follows the element's size and position as the layout changes, and hides when the element is hidden. Native content cannot be drawn on top of it. A dropdown or a dialog that overlaps a web view appears behind the page.

## Common mistakes

- **Forgetting the sign-in provider's origin.** An OAuth flow leaves your page for the provider. Add the provider's origin to `allowedOrigins`, or the redirect is blocked.
- **Posting before the page is ready.** A message sent before the page has registered `window.joinbud.onMessage` is lost. Have the page post `{ ready: true }` first, and answer it.
- **Using a web view for your own interface.** Each web view is a separate browser page with its own memory. Build your interface from native elements, and keep web views for content that only exists on the web.

## API reference

- [`NativeWebView`](/docs/api/native-react/NativeWebView), [`NativeWebViewProps`](/docs/api/native-types/NativeWebViewProps), [`NativeWebViewElement`](/docs/api/native-types/NativeWebViewElement), [`NativeWebViewMessageEvent`](/docs/api/native-types/NativeWebViewMessageEvent)
