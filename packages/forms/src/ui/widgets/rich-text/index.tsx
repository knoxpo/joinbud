import { createElement, type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { InputWidgetProps } from '../../types.js';
import { htmlToMarkdown, type MarkdownNode, parseMarkdown } from './markdown.js';

const tools = [
  { command: 'bold', label: 'Bold' },
  { command: 'italic', label: 'Italic' },
  { command: 'insertUnorderedList', label: 'Bulleted list' },
  { command: 'insertOrderedList', label: 'Numbered list' },
] as const;

interface RenderedEditor {
  node: HTMLDivElement;
  markdown: string;
  draftVersion?: number;
}

function editorContent(node: MarkdownNode, key: number): ReactNode {
  if (typeof node === 'string') return node;
  if (node.tag === 'br') return <br key={key} />;
  return createElement(node.tag, { key, start: node.start }, node.children.map(editorContent));
}

function editableNode(document: Document, node: MarkdownNode): Node {
  if (typeof node === 'string') return document.createTextNode(node);
  const element = document.createElement(node.tag);
  if (node.start !== undefined) element.setAttribute('start', `${node.start}`);
  element.append(...node.children.map((child) => editableNode(document, child)));
  return element;
}

export function RichTextWidget(props: InputWidgetProps<string>) {
  const { control, value, onValueChange, draftVersion, placeholder, rows, className } = props;
  const { disabled, onBlur, ...editorAttributes } = control;
  const editable = !disabled && !control['aria-readonly'] && !control.hidden;
  const markup = useMemo(() => parseMarkdown(value), [value]);
  const [initial] = useState(() => ({ value, draftVersion, content: markup?.map(editorContent) }));
  const [showSource, setShowSource] = useState(false);
  const sourceMode = showSource || markup === undefined;
  const editor = useRef<HTMLDivElement>(null);
  const synced = useRef<RenderedEditor>(null);
  const selection = useRef<Range>(null);
  const composing = useRef(false);

  useLayoutEffect(() => {
    const node = editor.current;
    if (!node || sourceMode || markup === undefined) {
      synced.current = null;
      selection.current = null;
      return;
    }
    const previous = synced.current;
    if (
      previous?.node === node &&
      previous.markdown === value &&
      previous.draftVersion === draftVersion
    )
      return;
    if (previous || value !== initial.value || draftVersion !== initial.draftVersion) {
      node.replaceChildren(...markup.map((child) => editableNode(node.ownerDocument, child)));
    }
    synced.current = { node, markdown: value, draftVersion };
    selection.current = null;
    composing.current = false;
  }, [draftVersion, initial, markup, sourceMode, value]);

  function rememberSelection() {
    const node = editor.current;
    const selected = node?.ownerDocument.getSelection();
    if (!node || !selected?.rangeCount) return;
    const range = selected.getRangeAt(0);
    if (node.contains(range.commonAncestorContainer)) selection.current = range.cloneRange();
  }

  function publish() {
    const node = editor.current;
    if (!node || !editable || composing.current) return;
    const markdown = htmlToMarkdown(node);
    const prior = synced.current?.markdown;
    synced.current = { node, markdown, draftVersion };
    if (markdown !== value && markdown !== prior) onValueChange(markdown);
    rememberSelection();
  }

  function format(command: (typeof tools)[number]['command']) {
    const node = editor.current;
    if (!node || !editable) return;
    const document = node.ownerDocument;
    const selected = document.getSelection();
    rememberSelection();
    node.focus();
    if (selected && selection.current && node.contains(selection.current.commonAncestorContainer)) {
      selected.removeAllRanges();
      selected.addRange(selection.current);
    }
    const before = node.innerHTML;
    document.execCommand(command);
    if (node.innerHTML !== before) publish();
  }

  return (
    <div className={className} data-joinbud-rich-text="joinbud-rich-text" hidden={control.hidden}>
      <fieldset data-joinbud-rich-toolbar aria-label="Text formatting">
        {!sourceMode &&
          tools.map(({ command, label }) => (
            <button
              key={command}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => format(command)}
              disabled={!editable}
            >
              {label}
            </button>
          ))}
        <button
          type="button"
          onClick={() => setShowSource(!sourceMode)}
          disabled={disabled || markup === undefined}
        >
          {sourceMode ? 'Visual editor' : 'Markdown source'}
        </button>
      </fieldset>
      {markup === undefined && (
        <p data-joinbud-rich-status role="status">
          This content is available in Markdown source mode.
        </p>
      )}
      {sourceMode ? (
        <textarea
          {...control}
          data-joinbud-rich-editor
          value={value}
          onChange={(event) => {
            if (editable) onValueChange(event.currentTarget.value);
          }}
          readOnly={!editable}
          placeholder={placeholder}
          rows={rows}
        />
      ) : (
        // biome-ignore lint/a11y/useSemanticElements: A contenteditable surface needs rich editing and a textbox name.
        <div
          {...editorAttributes}
          data-joinbud-field={disabled ? undefined : control['data-joinbud-field']}
          data-joinbud-rich-editor
          data-empty={!value.trim() || undefined}
          data-placeholder={placeholder}
          ref={editor}
          role="textbox"
          aria-multiline="true"
          aria-disabled={disabled || undefined}
          tabIndex={disabled ? -1 : 0}
          contentEditable={editable}
          suppressContentEditableWarning
          onBlur={() => {
            rememberSelection();
            onBlur();
          }}
          onSelect={rememberSelection}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
            publish();
          }}
          onInput={publish}
          onPaste={(event) => {
            event.preventDefault();
            if (!editable) return;
            const text = event.clipboardData.getData('text/plain');
            if (text) event.currentTarget.ownerDocument.execCommand('insertText', false, text);
          }}
          onDrop={(event) => event.preventDefault()}
        >
          {initial.content}
        </div>
      )}
    </div>
  );
}
