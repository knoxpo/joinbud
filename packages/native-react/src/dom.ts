// A partial DOM for libraries that expect a browser. Elements are views of the committed host
// tree; layout comes from the host one frame late. Anything not modelled throws NotSupportedError
// with the API's name, so a failure points at the missing piece instead of a vague TypeError.
import type { NativeCommand, NativeLayout } from '@joinbud/native-types';

/** Thrown by DOM APIs that JoinBud Native does not provide. */
export class NotSupportedError extends Error {
  constructor(api: string) {
    super(`${api} is not supported by JoinBud Native`);
    this.name = 'NotSupportedError';
  }
}

/** The part of a host node the DOM layer reads. */
export interface DomSource {
  id: number;
  tag: string;
  text?: string;
  props?: Record<string, unknown>;
  parent?: DomSource;
  children: DomSource[];
  hidden?: boolean;
  /** Value and checked state the user has typed or toggled since the last commit. */
  live?: { value?: string; checked?: boolean };
}

type Listener = (event: DomEvent) => void;
interface ListenerEntry {
  listener: Listener;
  capture: boolean;
  once: boolean;
}

/** Event object passed to React handlers and to `addEventListener` listeners. */
export class DomEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly timeStamp = Date.now();
  target: unknown = null;
  currentTarget: unknown = null;
  eventPhase = 0;
  defaultPrevented = false;
  propagationStopped = false;
  immediateStopped = false;
  key?: string;
  code?: string;
  shiftKey = false;
  ctrlKey = false;
  altKey = false;
  metaKey = false;
  detail = 0;
  constructor(type: string, init: Partial<DomEvent> & { bubbles?: boolean } = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    Object.assign(this, init);
  }
  /** The same object: native and synthetic events are one here. */
  get nativeEvent() {
    return this;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediateStopped = true;
  }
  isDefaultPrevented() {
    return this.defaultPrevented;
  }
  isPropagationStopped() {
    return this.propagationStopped;
  }
  persist() {}
}

class Listeners {
  private map = new Map<string, ListenerEntry[]>();
  add(type: string, listener: Listener | null, options?: boolean | AddEventListenerOptions) {
    if (!listener) return;
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const once = typeof options === 'object' && Boolean(options?.once);
    const list = this.map.get(type) ?? [];
    if (!list.some((entry) => entry.listener === listener && entry.capture === capture))
      list.push({ listener, capture, once });
    this.map.set(type, list);
    const signal = typeof options === 'object' ? options?.signal : undefined;
    signal?.addEventListener('abort', () => this.remove(type, listener, options), { once: true });
  }
  remove(type: string, listener: Listener | null, options?: boolean | EventListenerOptions) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.map.get(type);
    if (!list) return;
    this.map.set(
      type,
      list.filter((entry) => !(entry.listener === listener && entry.capture === capture)),
    );
  }
  run(event: DomEvent, capture: boolean, self: unknown) {
    for (const entry of [...(this.map.get(event.type) ?? [])]) {
      if (entry.capture !== capture) continue;
      if (entry.once) this.remove(event.type, entry.listener, entry.capture);
      event.currentTarget = self;
      entry.listener.call(self, event);
      if (event.immediateStopped) return;
    }
  }
}

/** Parse and match the selector subset libraries use: tag, #id, .class, [attr], [attr="v"],
 * `*`, descendant and child combinators, and comma lists. */
interface Compound {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: [string, string | undefined][];
}
interface Selector {
  parts: Compound[];
  combinators: ('>' | ' ')[];
}

function parseSelector(text: string): Selector[] {
  return text.split(',').map((one) => {
    const tokens = one
      .trim()
      .replace(/\s*>\s*/g, ' > ')
      .split(/\s+/)
      .filter(Boolean);
    const parts: Compound[] = [];
    const combinators: ('>' | ' ')[] = [];
    let pending: '>' | ' ' = ' ';
    for (const token of tokens) {
      if (token === '>') {
        pending = '>';
        continue;
      }
      if (parts.length) combinators.push(pending);
      pending = ' ';
      const compound: Compound = { classes: [], attrs: [] };
      const pattern = /([#.]?)([\w-]+|\*)|\[([\w-]+)(?:([~|^$*]?=)["']?([^"'\]]*)["']?)?\]/g;
      let match: RegExpExecArray | null = pattern.exec(token);
      if (!match) throw new SyntaxError(`Unsupported selector ${one}`);
      while (match) {
        if (match[3]) compound.attrs.push([match[3], match[4] ? match[5] : undefined]);
        else if (match[1] === '#') compound.id = match[2];
        else if (match[1] === '.') compound.classes.push(match[2]);
        else if (match[2] !== '*') compound.tag = match[2].toLowerCase();
        match = pattern.exec(token);
      }
      parts.push(compound);
    }
    return { parts, combinators };
  });
}

/** One document per mounted tree. */
export class NativeDocument {
  readonly nodeType = 9;
  readonly readyState = 'complete';
  readonly visibilityState = 'visible';
  readonly hidden = false;
  readonly listeners = new Listeners();
  readonly elements = new Map<number, NativeElement | NativeText>();
  readonly rects = new Map<number, [number, number, number, number]>();
  readonly body: NativeElement;
  readonly documentElement: NativeElement;
  readonly head: NativeElement;
  activeId: number | undefined;
  viewport: [number, number] = [0, 0];
  constructor(
    readonly roots: () => DomSource[],
    readonly command: (command: Omit<NativeCommand, 'protocol' | 'kind'>) => void,
  ) {
    const body: DomSource = {
      id: 0,
      tag: 'body',
      children: [],
    };
    Object.defineProperty(body, 'children', { get: () => this.roots() });
    this.body = new NativeElement(this, body);
    this.documentElement = new NativeElement(this, {
      id: -1,
      tag: 'html',
      children: [body],
    });
    this.head = new NativeElement(this, { id: -2, tag: 'head', children: [] });
  }
  get defaultView() {
    return globalThis.window;
  }
  get activeElement() {
    return (this.activeId !== undefined && this.elements.get(this.activeId)) || this.body;
  }
  /** The element or text view of a host node. */
  view(node: DomSource): NativeElement | NativeText {
    let view = this.elements.get(node.id);
    if (!view || view.source !== node) {
      view = node.tag === 'text' ? new NativeText(this, node) : new NativeElement(this, node);
      this.elements.set(node.id, view);
    }
    return view;
  }
  forget(id: number) {
    this.elements.delete(id);
    this.rects.delete(id);
    if (this.activeId === id) this.activeId = undefined;
  }
  layout(message: NativeLayout) {
    for (const [id, x, y, width, height] of message.rects)
      this.rects.set(id, [x, y, width, height]);
    if (message.viewport) {
      const changed =
        message.viewport[0] !== this.viewport[0] || message.viewport[1] !== this.viewport[1];
      this.viewport = [message.viewport[0], message.viewport[1]];
      if (changed) nativeWindow?.resized();
    }
  }
  getElementById(id: string) {
    return this.body.querySelector(`#${id}`);
  }
  querySelector(selector: string) {
    return this.body.querySelector(selector);
  }
  querySelectorAll(selector: string) {
    return this.body.querySelectorAll(selector);
  }
  getElementsByTagName(tag: string) {
    return this.body.querySelectorAll(tag);
  }
  getElementsByClassName(name: string) {
    return this.body.querySelectorAll(`.${name}`);
  }
  addEventListener(type: string, listener: Listener, options?: boolean | AddEventListenerOptions) {
    this.listeners.add(type, listener, options);
  }
  removeEventListener(type: string, listener: Listener, options?: boolean | EventListenerOptions) {
    this.listeners.remove(type, listener, options);
  }
  dispatchEvent(event: DomEvent) {
    event.target ??= this;
    this.listeners.run(event, true, this);
    this.listeners.run(event, false, this);
    return !event.defaultPrevented;
  }
  hasFocus() {
    return true;
  }
  createElement(tag: string): never {
    throw new NotSupportedError(`document.createElement('${tag}')`);
  }
  createTextNode(): never {
    throw new NotSupportedError('document.createTextNode');
  }
}

class NativeNode {
  constructor(
    readonly ownerDocument: NativeDocument,
    readonly source: DomSource,
  ) {}
  get parentNode(): NativeElement | null {
    if (this.source.parent) return this.ownerDocument.view(this.source.parent) as NativeElement;
    return this.source.id > 0 ? this.ownerDocument.body : null;
  }
  get parentElement() {
    return this.parentNode;
  }
  get isConnected(): boolean {
    return (this.ownerDocument.elements.get(this.source.id) as unknown) === this;
  }
  get textContent(): string {
    if (this.source.tag === 'text') return this.source.text ?? '';
    return this.source.children.map((child) => this.ownerDocument.view(child).textContent).join('');
  }
  get nextSibling() {
    const siblings = this.source.parent?.children ?? this.ownerDocument.roots();
    const next = siblings[siblings.indexOf(this.source) + 1];
    return next ? this.ownerDocument.view(next) : null;
  }
  get previousSibling() {
    const siblings = this.source.parent?.children ?? this.ownerDocument.roots();
    const previous = siblings[siblings.indexOf(this.source) - 1];
    return previous ? this.ownerDocument.view(previous) : null;
  }
}

/** A text node view. */
export class NativeText extends NativeNode {
  readonly nodeType = 3;
  readonly nodeName = '#text';
  get data() {
    return this.source.text ?? '';
  }
  get nodeValue() {
    return this.data;
  }
}

/** An element view with the DOM members components and libraries most often use. */
export class NativeElement extends NativeNode {
  readonly nodeType = 1;
  readonly listeners = new Listeners();
  /** Inline style writes are kept so reads return them; the host does not draw them. */
  readonly style: Record<string, string> = {};
  get id(): number {
    return this.source.id;
  }
  /** Lowercase tag, as JoinBud Native refs have always exposed. */
  get tag() {
    return this.source.tag;
  }
  get tagName() {
    return this.source.tag.toUpperCase();
  }
  get nodeName() {
    return this.tagName;
  }
  private get props(): Record<string, unknown> {
    return this.source.props ?? {};
  }
  get className() {
    return String(this.props.className ?? '');
  }
  get classList() {
    const tokens = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (token: string) => tokens().includes(token),
      get length() {
        return tokens().length;
      },
      item: (index: number) => tokens()[index] ?? null,
      // Class changes made outside React are not drawn: React owns className.
      add() {},
      remove() {},
      toggle: (token: string) => tokens().includes(token),
      [Symbol.iterator]: () => tokens()[Symbol.iterator](),
    };
  }
  get dataset() {
    return Object.fromEntries(
      Object.entries(this.props)
        .filter(([name]) => name.startsWith('data-'))
        .map(([name, value]) => [
          name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
          String(value),
        ]),
    );
  }
  get value(): string {
    return this.source.live?.value ?? String(this.props.value ?? this.props.defaultValue ?? '');
  }
  set value(next: string) {
    this.source.live = { ...this.source.live, value: String(next) };
  }
  get checked(): boolean {
    return this.source.live?.checked ?? Boolean(this.props.checked ?? this.props.defaultChecked);
  }
  set checked(next: boolean) {
    this.source.live = { ...this.source.live, checked: Boolean(next) };
  }
  get disabled() {
    return Boolean(this.props.disabled);
  }
  get type() {
    return String(this.props.type ?? (this.source.tag === 'button' ? 'submit' : 'text'));
  }
  get name() {
    return String(this.props.name ?? '');
  }
  get href() {
    return String(this.props.href ?? '');
  }
  get children() {
    return this.source.children
      .filter((child) => child.tag !== 'text')
      .map((child) => this.ownerDocument.view(child) as NativeElement);
  }
  get childNodes() {
    return this.source.children.map((child) => this.ownerDocument.view(child));
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get innerText() {
    return this.textContent;
  }
  getAttribute(name: string): string | null {
    const key = name === 'class' ? 'className' : name === 'for' ? 'htmlFor' : name;
    if (name === 'id' && this.props.id !== undefined) return String(this.props.id);
    const value = this.props[key];
    return value === undefined || value === null || value === false ? null : String(value);
  }
  hasAttribute(name: string) {
    return this.getAttribute(name) !== null;
  }
  setAttribute(): void {}
  removeAttribute(): void {}
  matches(selector: string) {
    return parseSelector(selector).some((one) => this.matchesSelector(one));
  }
  closest(selector: string): NativeElement | null {
    const selectors = parseSelector(selector);
    for (let element: NativeElement | null = this; element; element = element.parentElement) {
      if (element.source.id >= 0 && selectors.some((one) => element?.matchesSelector(one)))
        return element;
    }
    return null;
  }
  contains(other: unknown): boolean {
    for (let node = other as NativeNode | null; node; node = node.parentNode) {
      if (node === this) return true;
    }
    return false;
  }
  querySelectorAll(selector: string): NativeElement[] {
    const selectors = parseSelector(selector);
    const found: NativeElement[] = [];
    const walk = (element: NativeElement) => {
      for (const child of element.children) {
        if (selectors.some((one) => child.matchesSelector(one))) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  private matchesCompound(compound: Compound) {
    if (compound.tag && compound.tag !== this.source.tag) return false;
    if (compound.id && this.getAttribute('id') !== compound.id) return false;
    if (compound.classes.some((name) => !this.classList.contains(name))) return false;
    return compound.attrs.every(([name, value]) =>
      value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value,
    );
  }
  matchesSelector({ parts, combinators }: Selector): boolean {
    const last = parts.length - 1;
    if (!this.matchesCompound(parts[last])) return false;
    let element: NativeElement | null = this;
    for (let index = last - 1; index >= 0; index--) {
      const combinator = combinators[index];
      element = element?.parentElement ?? null;
      if (combinator === '>') {
        if (!element?.matchesCompound(parts[index])) return false;
      } else {
        while (element && !element.matchesCompound(parts[index])) element = element.parentElement;
        if (!element) return false;
      }
    }
    return true;
  }
  /** Bounds measured after the last frame; zero before the host reported them. */
  getBoundingClientRect() {
    const [x, y, width, height] = this.ownerDocument.rects.get(this.source.id) ?? [0, 0, 0, 0];
    return { x, y, left: x, top: y, width, height, right: x + width, bottom: y + height };
  }
  getClientRects() {
    return [this.getBoundingClientRect()];
  }
  get offsetWidth() {
    return this.getBoundingClientRect().width;
  }
  get offsetHeight() {
    return this.getBoundingClientRect().height;
  }
  get offsetLeft() {
    return this.getBoundingClientRect().left;
  }
  get offsetTop() {
    return this.getBoundingClientRect().top;
  }
  get clientWidth() {
    return this.offsetWidth;
  }
  get clientHeight() {
    return this.offsetHeight;
  }
  get scrollWidth() {
    return this.offsetWidth;
  }
  get scrollHeight() {
    return this.offsetHeight;
  }
  scrollTop = 0;
  scrollLeft = 0;
  scrollIntoView() {}
  scrollTo() {}
  focus() {
    this.ownerDocument.command({ action: 'focus', id: this.source.id });
  }
  blur() {
    this.ownerDocument.command({ action: 'blur', id: this.source.id });
  }
  /** Send a JSON value to the page of a web view, which receives it through
   * `window.joinbud.onMessage`. The host drops it unless the page is on an allowed origin.
   * @param data - Any JSON value. */
  postMessage(data: unknown) {
    this.ownerDocument.command({ action: 'post-message', id: this.source.id, data });
  }
  /** Run click handlers as the host would for a pointer click. */
  click() {
    nativeDispatch?.(this.source, new DomEvent('click'));
  }
  addEventListener(type: string, listener: Listener, options?: boolean | AddEventListenerOptions) {
    this.listeners.add(type, listener, options);
  }
  removeEventListener(type: string, listener: Listener, options?: boolean | EventListenerOptions) {
    this.listeners.remove(type, listener, options);
  }
  dispatchEvent(event: DomEvent) {
    nativeDispatch?.(this.source, event);
    return !event.defaultPrevented;
  }
  appendChild(): never {
    throw new NotSupportedError('Element.appendChild');
  }
  removeChild(): never {
    throw new NotSupportedError('Element.removeChild');
  }
  insertBefore(): never {
    throw new NotSupportedError('Element.insertBefore');
  }
  attachShadow(): never {
    throw new NotSupportedError('Element.attachShadow');
  }
  set innerHTML(_: string) {
    throw new NotSupportedError('Element.innerHTML');
  }
}

/** Set by the renderer: deliver an event to a host node through React and DOM listeners. */
let nativeDispatch: ((target: DomSource, event: DomEvent) => void) | undefined;
export function setDispatcher(dispatch: (target: DomSource, event: DomEvent) => void) {
  nativeDispatch = dispatch;
}

type MediaListener = (event: { matches: boolean; media: string }) => void;

function evaluateMedia(query: string, width: number, dark: boolean): boolean {
  return query.split(',').some((part) =>
    [...part.matchAll(/\(\s*([a-z-]+)\s*:\s*([^)]+)\)/g)].every(([, feature, raw]) => {
      const value = raw.trim();
      const pixels =
        Number.parseFloat(value) * (value.endsWith('rem') || value.endsWith('em') ? 16 : 1);
      if (feature === 'min-width') return width >= pixels;
      if (feature === 'max-width') return width <= pixels;
      if (feature === 'prefers-color-scheme') return (value === 'dark') === dark;
      if (feature === 'prefers-reduced-motion') return value === 'no-preference';
      if (feature === 'hover') return value === 'hover';
      if (feature === 'pointer') return value === 'fine';
      return false;
    }),
  );
}

class NativeWindow {
  readonly listeners = new Listeners();
  readonly media = new Set<{ query: string; listeners: Set<MediaListener>; last: boolean }>();
  dark = false;
  constructor(readonly document: NativeDocument) {}
  get innerWidth() {
    return this.document.viewport[0];
  }
  get innerHeight() {
    return this.document.viewport[1];
  }
  resized() {
    const width = this.innerWidth;
    for (const entry of this.media) {
      const matches = evaluateMedia(entry.query, width, this.dark);
      if (matches === entry.last) continue;
      entry.last = matches;
      for (const listener of entry.listeners) listener({ matches, media: entry.query });
    }
    const event = new DomEvent('resize', { bubbles: false });
    event.target = this;
    this.listeners.run(event, false, this);
  }
  matchMedia(query: string) {
    const entry = {
      query,
      listeners: new Set<MediaListener>(),
      last: evaluateMedia(query, this.innerWidth, this.dark),
    };
    this.media.add(entry);
    const self = this;
    return {
      media: query,
      get matches() {
        return evaluateMedia(query, self.innerWidth, self.dark);
      },
      onchange: null,
      addEventListener: (_: string, listener: MediaListener) => entry.listeners.add(listener),
      removeEventListener: (_: string, listener: MediaListener) => entry.listeners.delete(listener),
      addListener: (listener: MediaListener) => entry.listeners.add(listener),
      removeListener: (listener: MediaListener) => entry.listeners.delete(listener),
      dispatchEvent: () => true,
    };
  }
  addEventListener(type: string, listener: Listener, options?: boolean | AddEventListenerOptions) {
    if (type === 'resize') this.listeners.add(type, listener, options);
    else this.document.addEventListener(type, listener, options);
  }
  removeEventListener(type: string, listener: Listener, options?: boolean | EventListenerOptions) {
    this.listeners.remove(type, listener, options);
    this.document.removeEventListener(type, listener, options);
  }
  dispatchEvent(event: DomEvent) {
    return this.document.dispatchEvent(event);
  }
  getComputedStyle(element: NativeElement) {
    return new Proxy(element.style, {
      get: (style, name) =>
        name === 'getPropertyValue'
          ? (key: string) => style[key] ?? ''
          : (style[name as string] ?? ''),
    });
  }
  requestAnimationFrame(callback: (time: number) => void) {
    return setTimeout(() => callback(performance.now()), 16) as unknown as number;
  }
  cancelAnimationFrame(handle: number) {
    clearTimeout(handle);
  }
  scrollTo() {}
  scrollBy() {}
  get devicePixelRatio() {
    return 2;
  }
}

let nativeWindow: NativeWindow | undefined;

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => void values.delete(key),
    setItem: (key: string, value: string) => void values.set(key, String(value)),
  };
}

/** Install `window`, `document` and friends for the worker's one application. Existing globals
 * (for example Node's own `navigator`) are left in place. */
export function installGlobals(document: NativeDocument) {
  const window = new NativeWindow(document);
  nativeWindow = window;
  const target = globalThis as Record<string, unknown>;
  const define = (name: string, value: unknown) => {
    if (!(name in target))
      Object.defineProperty(target, name, { value, configurable: true, writable: true });
  };
  define('document', document);
  define(
    'window',
    new Proxy(window, {
      get: (self, name) => (name in self ? Reflect.get(self, name, self) : target[name as string]),
      has: (self, name) => name in self || name in target,
    }),
  );
  define('self', target.window);
  define('localStorage', storage());
  define('sessionStorage', storage());
  define('matchMedia', (query: string) => window.matchMedia(query));
  define('requestAnimationFrame', window.requestAnimationFrame.bind(window));
  define('cancelAnimationFrame', window.cancelAnimationFrame.bind(window));
  define('getComputedStyle', window.getComputedStyle.bind(window));
  define('location', {
    href: 'app://joinbud/',
    origin: 'app://joinbud',
    protocol: 'app:',
    host: 'joinbud',
    hostname: 'joinbud',
    pathname: '/',
    search: '',
    hash: '',
    assign() {},
    replace() {},
    reload() {},
  });
  define('history', {
    length: 1,
    state: null,
    pushState() {},
    replaceState() {},
    back() {},
    forward() {},
    go() {},
  });
  return window;
}

/** Set the theme `matchMedia('(prefers-color-scheme: dark)')` reports. */
export function setDarkMode(dark: boolean) {
  if (!nativeWindow || nativeWindow.dark === dark) return;
  nativeWindow.dark = dark;
  nativeWindow.resized();
}
