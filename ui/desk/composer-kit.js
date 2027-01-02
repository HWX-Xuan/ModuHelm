// Bundled by ui/desk/build.cjs into the async frontend bundle. Lexical gives us
// rich editing + Markdown shortcuts/import/export + inline atomic attachment
// pills without making model input depend on a browser-specific HTML parser.
import {
  createEditor, DecoratorNode, $getRoot, $getSelection, $isRangeSelection,
  $isElementNode, $createParagraphNode, $createTextNode,
  KEY_ENTER_COMMAND, COMMAND_PRIORITY_HIGH
} from 'lexical'
import { registerRichText, HeadingNode, QuoteNode } from '@lexical/rich-text'
import { registerList, ListNode, ListItemNode } from '@lexical/list'
import { CodeNode } from '@lexical/code'
import { LinkNode, AutoLinkNode } from '@lexical/link'
import {
  registerMarkdownShortcuts, $convertFromMarkdownString, $convertToMarkdownString, TRANSFORMERS
} from '@lexical/markdown'

const MD_OPTIONS = { shouldPreserveNewLines: true, punctuation: 'cjk-friendly' }
const handles = new Map()

class AttachmentNode extends DecoratorNode {
  static getType() { return 'attachment' }
  static clone(node) {
    return new AttachmentNode({ ...node.__meta }, node.__key)
  }
  static importJSON(serialized) {
    return new AttachmentNode(serialized.meta || {})
  }
  constructor(meta = {}, key) {
    super(key)
    this.__meta = {
      attId: String(meta.attId || ''),
      sid: String(meta.sid || ''),
      name: String(meta.name || '文件'),
      kind: String(meta.kind || 'file'),
      tone: String(meta.tone || 'misc'),
      iconSvg: String(meta.iconSvg || ''),
      closeSvg: String(meta.closeSvg || ''),
      url: String(meta.url || ''),
      path: String(meta.path || '')
    }
  }
  exportJSON() {
    return { type: 'attachment', version: 1, meta: { ...this.__meta } }
  }
  isInline() { return true }
  isKeyboardSelectable() { return true }
  getTextContent() { return '' }
  createDOM() {
    const m = this.__meta
    const isImg = m.kind === 'image' || !!m.url
    const el = document.createElement('span')
    el.className = `inlineAttachPill attachPill tone-${m.tone}${isImg ? ' isImage' : ''}`
    el.contentEditable = 'false'
    el.dataset.attId = m.attId
    el.dataset.sid = m.sid
    if (isImg && m.url) el.dataset.pillUrl = m.url
    if (m.path) el.dataset.pillPath = m.path
    el.title = m.path || m.name

    const lead = document.createElement('span')
    lead.className = 'pillLead'
    const icon = document.createElement('span')
    icon.className = 'pillIcon'
    icon.innerHTML = m.iconSvg
    const rm = document.createElement('button')
    rm.type = 'button'
    rm.className = 'pillRemove'
    rm.dataset.a = 'removeFile'
    rm.dataset.attId = m.attId
    rm.title = '移除附件'
    rm.setAttribute('aria-label', '移除 ' + m.name)
    rm.innerHTML = m.closeSvg
    rm.addEventListener('pointerdown', e => e.stopPropagation())
    lead.append(icon, rm)

    const label = document.createElement('span')
    label.className = 'pillName'
    label.textContent = m.name

    el.append(lead, label)
    return el
  }
  updateDOM(prevNode, dom) {
    const a = prevNode.__meta, b = this.__meta
    if (a.name === b.name && a.url === b.url && a.path === b.path && a.tone === b.tone && a.kind === b.kind) return false
    return true
  }
  decorate() { return null }
}

function $isAttachmentNode(node) {
  return node instanceof AttachmentNode
}

function $collectAttachmentNodes(parent = $getRoot(), out = []) {
  for (const child of parent.getChildren()) {
    if ($isAttachmentNode(child)) out.push(child)
    else if ($isElementNode(child)) $collectAttachmentNodes(child, out)
  }
  return out
}

function $collectSegments() {
  const segs = []
  const pushText = (t) => {
    if (!t) return
    if (segs.length && segs[segs.length - 1].kind === 'text') segs[segs.length - 1].text += t
    else segs.push({ kind: 'text', text: t })
  }
  const walk = (node) => {
    if ($isAttachmentNode(node)) {
      segs.push({ kind: 'att', attId: node.__meta.attId })
    } else if ($isElementNode(node)) {
      for (const ch of node.getChildren()) walk(ch)
    } else {
      pushText(node.getTextContent())
    }
  }
  const blocks = $getRoot().getChildren()
  blocks.forEach((b, i) => {
    if (i > 0) pushText('\n')
    walk(b)
  })
  return segs
}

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
  const editor = createEditor({
    namespace: 'moduhelm-composer',
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, CodeNode, LinkNode, AutoLinkNode, AttachmentNode],
    onError(error) { console.error('composer editor', error) }
  })
  const cleanups = [
    registerRichText(editor),
    registerList(editor),
    registerMarkdownShortcuts(editor, TRANSFORMERS),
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
  ]
  return { editor, ready: false, emit: onChange, onAttSync: null, cleanups }
}

export function mountComposer(key, root, initial, onChange, onAttSync) {
  let h = handles.get(key)
  if (!h) {
    h = makeEditor(initial || '', onChange)
    handles.set(key, h)
  }
  h.emit = onChange
  if (onAttSync) h.onAttSync = onAttSync
  h.root = root
  // Reattaching Lexical can synchronously publish the previous document.
  // Keep that stale value out of the session while mounting its saved draft.
  h.syncing = true
  try {
    h.editor.setRootElement(null)
    h.editor.setRootElement(root)
  } finally {
    h.syncing = false
  }
  if (!h.ready) {
    h.ready = true
    // The constructor runs the initial state before listeners attach. Listen
    // now and sync the root/placeholder through a discrete update.
    h.cleanups.push(h.editor.registerUpdateListener(({ editorState }) => {
      editorState.read(() => {
        const md = exportMarkdown()
        const plain = $getRoot().getTextContent()
        const attIds = $collectAttachmentNodes().map(n => n.__meta.attId)
        h.md = md
        h.plain = plain
        h.attIds = attIds
        if (h.root) {
          const wrap = h.root.closest('.draftWrap')
          if (wrap) wrap.dataset.empty = (plain.length || attIds.length) ? 'false' : 'true'
          h.root.dataset.len = String(plain.length)
        }
        if (!h.syncing) {
          if (h.emit) h.emit(md, plain)
          if (h.onAttSync) h.onAttSync(attIds)
        }
      })
    }))
  }
  if (h.md === undefined) {
    h.editor.update(() => {
      const r = $getRoot(); r.clear()
      if (initial) $convertFromMarkdownString(initial, TRANSFORMERS, undefined, MD_OPTIONS)
      if (!r.getChildrenSize()) r.append($createParagraphNode())
    }, { discrete: true })
    h.md = initial || ''
    h.plain = initial ? initial.replace(/[#*_`>\[\]()~-]/g, '').trim() : ''
    h.attIds = []
    const wrap = root.closest('.draftWrap')
    if (wrap) wrap.dataset.empty = h.plain.length ? 'false' : 'true'
  } else if (initial !== h.md) {
    h.syncing = true
    h.editor.update(() => {
      $getRoot().clear()
      if (initial) $convertFromMarkdownString(initial, TRANSFORMERS, undefined, MD_OPTIONS)
      if (!$getRoot().getChildrenSize()) emptyEditor()
    }, { discrete: true, onUpdate: () => { h.syncing = false } })
  } else if (h.root) {
    const wrap = h.root.closest('.draftWrap')
    if (wrap) wrap.dataset.empty = ((h.plain && h.plain.length) || (h.attIds && h.attIds.length)) ? 'false' : 'true'
  }
  return h
}

export function insertAttachments(key, metas) {
  const h = handles.get(key)
  if (!h || !Array.isArray(metas) || !metas.length) return false
  h.syncing = true
  try {
    h.editor.update(() => {
      const existing = new Set($collectAttachmentNodes().map(n => n.__meta.attId))
      const toAdd = metas.filter(m => m && m.attId && !existing.has(m.attId))
      if (!toAdd.length) return
      const nodes = []
      for (const meta of toAdd) {
        nodes.push(new AttachmentNode(meta))
        nodes.push($createTextNode(' '))
      }
      const sel = $getSelection()
      if ($isRangeSelection(sel)) {
        sel.insertNodes(nodes)
      } else {
        const root = $getRoot()
        let last = root.getLastChild()
        if (!last || !$isElementNode(last)) {
          last = $createParagraphNode()
          root.append(last)
        }
        last.append(...nodes)
        const tail = nodes[nodes.length - 1]
        if (tail) tail.selectEnd()
      }
    }, { discrete: true })
  } finally {
    h.syncing = false
  }
  if (h.root) {
    const wrap = h.root.closest('.draftWrap')
    if (wrap) wrap.dataset.empty = 'false'
    try { h.editor.focus() } catch {}
  }
  return true
}

export function removeAttachment(key, attId) {
  const h = handles.get(key)
  if (!h || !attId) return false
  h.syncing = true
  try {
    h.editor.update(() => {
      for (const n of $collectAttachmentNodes()) {
        if (n.__meta.attId === attId) n.remove()
      }
    }, { discrete: true })
  } finally {
    h.syncing = false
  }
  return true
}

export function syncAttachments(key, metas) {
  const h = handles.get(key)
  if (!h) return false
  const list = Array.isArray(metas) ? metas : []
  const wanted = new Map(list.map(m => [m.attId, m]))
  h.syncing = true
  try {
    h.editor.update(() => {
      const present = new Set()
      for (const n of $collectAttachmentNodes()) {
        const id = n.__meta.attId
        if (!wanted.has(id)) {
          n.remove()
        } else {
          present.add(id)
          const next = wanted.get(id)
          if (n.__meta.url !== (next.url || '') || n.__meta.path !== (next.path || '') || n.__meta.name !== (next.name || '')) {
            n.replace(new AttachmentNode(next))
          }
        }
      }
      const missing = list.filter(m => m && m.attId && !present.has(m.attId))
      if (missing.length) {
        const root = $getRoot()
        let last = root.getLastChild()
        if (!last || !$isElementNode(last)) {
          last = $createParagraphNode()
          root.append(last)
        }
        const nodes = []
        for (const meta of missing) {
          nodes.push(new AttachmentNode(meta))
          nodes.push($createTextNode(' '))
        }
        last.append(...nodes)
      }
    }, { discrete: true })
  } finally {
    h.syncing = false
  }
  return true
}

export function clearComposer(key) {
  const h = handles.get(key)
  if (!h) return false
  h.syncing = true
  try {
    h.editor.update(() => {
      emptyEditor()
    }, { discrete: true })
    h.md = ''
    h.plain = ''
    h.attIds = []
    if (h.root) {
      const wrap = h.root.closest('.draftWrap')
      if (wrap) wrap.dataset.empty = 'true'
    }
  } finally {
    h.syncing = false
  }
  return true
}

export function exportSegments(key) {
  const h = handles.get(key)
  if (!h) return null
  return h.editor.getEditorState().read(() => $collectSegments())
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

export function disposeComposer(key) {
  const h = handles.get(key)
  if (!h) return false
  handles.delete(key)
  h.syncing = true
  try {
    h.editor.setRootElement(null)
  } catch {}
  if (Array.isArray(h.cleanups)) {
    for (const fn of h.cleanups) {
      try { if (typeof fn === 'function') fn() } catch {}
    }
    h.cleanups.length = 0
  }
  h.root = null
  h.emit = null
  h.onAttSync = null
  return true
}

export function execComposer(key, command) {
  const h = handles.get(key); if (!h) return false
  return false
}

export { handles as composerHandles }
