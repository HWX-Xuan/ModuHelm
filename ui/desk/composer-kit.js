// Bundled by ui/desk/build.cjs into the async frontend bundle. Lexical gives us
// rich editing + Markdown shortcuts/import/export without making model input
// depend on a browser-specific HTML parser.
import { createEditor, $getRoot, $getSelection, $isRangeSelection, $createParagraphNode, KEY_ENTER_COMMAND, COMMAND_PRIORITY_HIGH } from 'lexical'
import { registerRichText, HeadingNode, QuoteNode } from '@lexical/rich-text'
import { registerList, ListNode, ListItemNode } from '@lexical/list'
import { CodeNode } from '@lexical/code'
import { LinkNode, AutoLinkNode } from '@lexical/link'
import {
  registerMarkdownShortcuts, $convertFromMarkdownString, $convertToMarkdownString, TRANSFORMERS
} from '@lexical/markdown'

const MD_OPTIONS = { shouldPreserveNewLines: true, punctuation: 'cjk-friendly' }
const handles = new Map()

function emptyEditor() {
  const root = $getRoot()
  root.clear()
  root.append($createParagraphNode())
}

function markdownOf(editor) {
  return editor.getEditorState().read(() => {
    const text = exportMarkdown()
    return { text, plain: $getRoot().getTextContent() }
  })
}

// The editor is a WYSIWYG surface, not a Markdown syntax highlighter: literal
// punctuation the user typed should reach the model exactly as typed. Lexical
// escapes plain *, _, # etc for a lossless Markdown round-trip; undo only those
// source escapes. Real formatting nodes still serialize as **bold**, # heading,
// - list etc and have no backslashes.
function exportMarkdown() {
  return $convertToMarkdownString(TRANSFORMERS, undefined, MD_OPTIONS)
    .replace(/\\([\\`*_{}\[\]()#+\-.!>~|])/g, '$1')
}

function makeEditor(initial, onChange) {
  let ready = false
  const editor = createEditor({
    namespace: 'moduhelm-composer',
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, CodeNode, LinkNode, AutoLinkNode],
    onError(error) { console.error('composer editor', error) }
  })
  registerRichText(editor)
  registerList(editor)
  registerMarkdownShortcuts(editor, TRANSFORMERS)
  // Enter sends from the host composer. Shift+Enter is the editor's "new
  // block" gesture so block Markdown (heading/list/quote/code) works at the
  // new line; plain paragraphs serialize back to Markdown source.
  editor.registerCommand(KEY_ENTER_COMMAND, (event) => {
    if (event?.shiftKey && !event.isComposing) {
      event.preventDefault()
      const selection = $getSelection()
      if ($isRangeSelection(selection)) selection.insertParagraph()
      return true
    }
    return false
  }, COMMAND_PRIORITY_HIGH)
  return { editor, ready: false, emit: onChange }
}

export function mountComposer(key, root, initial, onChange) {
  let h = handles.get(key)
  if (!h) {
    h = makeEditor(initial || '', onChange)
    handles.set(key, h)
  }
  h.emit = onChange
  h.root = root
  try { h.editor.setRootElement(null) } catch {}
  h.editor.setRootElement(root)
  if (!h.ready) {
    h.ready = true
    // The constructor runs the initial state before listeners attach. Listen
    // now and sync the root/placeholder through a discrete update.
    h.editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const md = exportMarkdown()
        const plain = $getRoot().getTextContent()
        h.md = md
        h.plain = plain
        if (h.root) {
          const wrap = h.root.closest('.draftWrap')
          if (wrap) wrap.dataset.empty = plain.length ? 'false' : 'true'
          h.root.dataset.len = String(plain.length)
        }
        if (!h.syncing && h.emit) h.emit(md, plain)
      })
    })
  }
  if (h.md === undefined) {
    h.editor.update(() => {
      const r = $getRoot(); r.clear()
      if (initial) $convertFromMarkdownString(initial, TRANSFORMERS, undefined, MD_OPTIONS)
      if (!r.getChildrenSize()) r.append($createParagraphNode())
    }, { discrete: true })
    h.md = initial || ''
    h.plain = initial ? initial.replace(/[#*_`>\[\]()~-]/g, '').trim() : ''
    const wrap = root.closest('.draftWrap')
    if (wrap) wrap.dataset.empty = h.plain.length ? 'false' : 'true'
  } else if (initial !== h.md) {
    h.syncing = true
    h.editor.update(() => {
      $getRoot().clear()
      if (initial) $convertFromMarkdownString(initial, TRANSFORMERS, undefined, MD_OPTIONS)
      if (!$getRoot().getChildrenSize()) emptyEditor()
    }, { discrete: true, onUpdate: () => { h.syncing = false } })
  }
  return h
}

export function setComposerMarkdown(key, markdown) {
  const h = handles.get(key); if (!h) return false
  h.syncing = true
  h.editor.update(() => {
    $getRoot().clear()
    if (markdown) $convertFromMarkdownString(markdown, TRANSFORMERS, undefined, MD_OPTIONS)
    if (!$getRoot().getChildrenSize()) $getRoot().append($createParagraphNode())
  }, { discrete: true, onUpdate: () => { h.syncing = false; h.md = markdown || '' } })
  return true
}

export function focusComposer(key) {
  const h = handles.get(key); if (!h) return false
  h.editor.focus(); return true
}

export function getComposerMarkdown(key) {
  const h = handles.get(key); if (!h) return ''
  return markdownOf(h.editor).text
}

export function execComposer(key, command) {
  const h = handles.get(key); if (!h) return false
  // Formatting shortcuts are handled by Lexical itself. This hook exists for
  // deterministic UI tests and optional toolbar buttons.
  const map = { bold: 'Bold', italic: 'Italic', underline: 'Underline', code: 'Code' }
  return false
}

export { handles as composerHandles }
