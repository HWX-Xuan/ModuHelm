// v0.4.2 composer: text chat uses a rich, source-of-truth-Markdown editor;
// audio/transcription/voice-design keep their textarea with the same auto-grow
// rule. Every path persists Markdown/source text in r.draft, never HTML.
function draftPlaceholder(t) {
  return ['输入消息…', '输入配音文案…', '选择一段音频或视频…', '描述想要的声音…'][t] || ''
}

function draftFieldHTML(r, t) {
  const ph = esc(draftPlaceholder(t))
  if (t === 0) {
    const hasAtts = (uploads.get(r.id)?.length || 0) > 0
    return `<div class="draftWrap" data-empty="${(r.draft || hasAtts) ? 'false' : 'true'}"><div id="draft" class="draftEditor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${ph}" spellcheck="false"></div><div class="draftPlaceholder" aria-hidden="true">${ph}</div></div>`
  }
  return `<textarea id="draft" placeholder="${ph}">${esc(r.draft)}</textarea>`
}

function growDraftTextarea(el) {
  if (!el || el.tagName !== 'TEXTAREA') return
  const max = Math.max(110, Math.floor((window.innerHeight || 800) / 3))
  el.style.height = 'auto'
  const content = Math.max(55, el.scrollHeight)
  el.style.height = Math.min(content, max) + 'px'
  el.style.overflowY = content > max ? 'auto' : 'hidden'
}

function fitDraftField(root = document) {
  root.querySelectorAll?.('textarea#draft').forEach(growDraftTextarea)
}

function mountDraftField(r, t) {
  const el = $('draft')
  if (!el || !r) return
  if (t === 0 && el.classList.contains('draftEditor')) {
    try {
      composerKit.mountComposer(r.id, el, r.draft || '', (md) => {
        if (r.draft === md) return
        r.draft = md
        if (typeof syncComposeSendButton === 'function') syncComposeSendButton(r.id)
        save()
      }, (presentAttIds) => {
        const list = uploads.get(r.id)
        if (!list?.length) return
        const keep = new Set(presentAttIds)
        let changed = false
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i]._inComposer && !keep.has(list[i].attId)) {
            list.splice(i, 1)
            changed = true
          }
        }
        if (changed) {
          hidePillPreview()
          r.file = list[0]?.name || ''
          if (!list.length) uploads.delete(r.id)
          if (typeof syncComposeSendButton === 'function') syncComposeSendButton(r.id)
          save()
        }
      })
      const list = uploads.get(r.id)
      if (list?.length) {
        const metas = list.map(v => attachmentNodeMeta(r.id, v))
        composerKit.syncAttachments(r.id, metas)
        list.forEach(v => { v._inComposer = true })
      }
    } catch (e) {
      console.error('rich composer mount failed', e)
      say('富文本输入启动失败：' + (e.message || e))
    }
  } else if (el.tagName === 'TEXTAREA') {
    growDraftTextarea(el)
  }
}

function focusDraftFor(sessionId) {
  try {
    if (composerKit.focusComposer(sessionId)) return true
  } catch {}
  const target = refs[sessionId]?.querySelector('#draft')
  if (target) { target.focus(); return true }
  return false
}

function disposeDraftField(sessionId) {
  if (!sessionId) return
  try {
    if (typeof composerKit?.disposeComposer === 'function') composerKit.disposeComposer(sessionId)
  } catch {}
}

window.addEventListener('resize', () => {
  clearTimeout(window.__draftResizeTimer)
  window.__draftResizeTimer = setTimeout(() => fitDraftField(document), 80)
})
