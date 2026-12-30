// Context Insights v2.1 — Official ModuHelm UI Kit v1 + mh.statistics.get Flagship Plugin
(() => {
  'use strict';

  const pending = new Map();
  let seq = 0;

  const state = {
    meta: { id: 'context-insights', version: '2.1.0', binding: 'follow', surface: 'dock' },
    cfg: { warnThreshold: 75, defaultTab: 'overview', timelineMode: 'total', usageDays: '7', accentColor: '#83b0ff' },
    tab: 'overview',
    timelineMode: 'total',
    usageDays: 7,
    selectedStepIdx: -1,
    sessionSearch: '',
    sessionMode: 'all',
    sessionSort: 'updated',
    sessionArchived: true,
    env: null,
    sessionStat: null,
    timelineStat: null,
    timingStat: null,
    usageStat: null,
    activityStat: null,
    sessionsStat: null,
    wsForbidden: false,
    sessForbidden: false,
    refreshTimer: 0,
  };

  function callBridge(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = 'ci_' + (++seq) + '_' + Date.now();
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('Bridge timeout'));
        }
      }, 6000);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      parent.postMessage({ id, method, params }, '*');
    });
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtTok(n) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return '未知';
    const v = Number(n);
    if (Math.abs(v) >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (Math.abs(v) >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (Math.abs(v) >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function fmtMs(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '未知';
    const v = Number(ms);
    if (v < 1000) return Math.round(v) + ' ms';
    const sec = v / 1000;
    if (sec < 60) return (sec >= 10 ? Math.round(sec) : sec.toFixed(1).replace(/\.0$/, '')) + 's';
    const m = Math.floor(sec / 60);
    const s = Math.round(sec - m * 60);
    return `${m}m${s}s`;
  }

  function fmtDateShort(ms) {
    if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '未知';
    const d = new Date(Number(ms));
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${mm}-${dd}`;
  }

  function fmtRelTime(ms) {
    if (!ms || !Number.isFinite(Number(ms)) || Number(ms) <= 0) return '未知';
    const diff = Math.max(0, Date.now() - Number(ms));
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return '刚刚';
    if (mins < 60) return mins + ' 分钟前';
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + ' 小时前';
    const days = Math.floor(hrs / 24);
    if (days < 30) return days + ' 天前';
    const d = new Date(Number(ms));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function applyAppearance(env) {
    const app = env?.appearance;
    if (app?.themeId) {
      document.documentElement.dataset.theme = app.themeId;
    }
    const reduced = !!(app?.reducedMotion ?? env?.reducedMotion);
    document.documentElement.classList.toggle('no-motion', reduced);
  }

  function applyConfig() {
    const thresh = Math.max(40, Math.min(95, Number(state.cfg.warnThreshold) || 75));
    state.cfg.warnThreshold = thresh;
    document.getElementById('threshSlider').value = String(thresh);
    document.getElementById('threshValLabel').textContent = thresh + '%';
    document.getElementById('ctxThreshMark').style.left = thresh + '%';
    if (typeof state.cfg.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.cfg.accentColor)) {
      document.documentElement.style.setProperty('--ci-accent', state.cfg.accentColor);
    }
    const days = Number(state.cfg.usageDays);
    if ([7, 14, 28].includes(days)) state.usageDays = days;
    syncDaysButtons();
  }

  function setTab(nextTab, loadNow = true) {
    if (!['overview', 'timeline', 'workspace', 'sessions'].includes(nextTab)) nextTab = 'overview';
    state.tab = nextTab;
    document.querySelectorAll('[data-tab]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.tab === nextTab ? 'true' : 'false');
    });
    ['overview', 'timeline', 'workspace', 'sessions'].forEach((t) => {
      document.getElementById('pane-' + t).hidden = t !== nextTab;
    });
    if (loadNow) refreshActiveView();
  }

  function syncDaysButtons() {
    document.querySelectorAll('[data-days]').forEach((b) => {
      b.setAttribute('aria-pressed', Number(b.dataset.days) === state.usageDays ? 'true' : 'false');
    });
  }

  function syncTimelineButtons() {
    document.getElementById('tlModeTotal').setAttribute('aria-pressed', state.timelineMode === 'total' ? 'true' : 'false');
    document.getElementById('tlModeDelta').setAttribute('aria-pressed', state.timelineMode === 'delta' ? 'true' : 'false');
  }

  function snapshotViewState() {
    return {
      tab: state.tab,
      timelineMode: state.timelineMode,
      usageDays: state.usageDays,
      sessionSearch: state.sessionSearch,
      sessionMode: state.sessionMode,
      sessionSort: state.sessionSort,
      sessionArchived: state.sessionArchived,
    };
  }

  function restoreViewState(vs) {
    if (!vs || typeof vs !== 'object') return;
    if (vs.timelineMode === 'total' || vs.timelineMode === 'delta') {
      state.timelineMode = vs.timelineMode;
      syncTimelineButtons();
    }
    if ([7, 14, 28].includes(Number(vs.usageDays))) {
      state.usageDays = Number(vs.usageDays);
      syncDaysButtons();
    }
    if (typeof vs.sessionSearch === 'string') {
      state.sessionSearch = vs.sessionSearch;
      document.getElementById('sessSearch').value = vs.sessionSearch;
    }
    if (typeof vs.sessionMode === 'string') {
      state.sessionMode = vs.sessionMode;
      document.getElementById('sessModeFilter').value = vs.sessionMode;
    }
    if (typeof vs.sessionSort === 'string') {
      state.sessionSort = vs.sessionSort;
      document.getElementById('sessSort').value = vs.sessionSort;
    }
    if (typeof vs.sessionArchived === 'boolean') {
      state.sessionArchived = vs.sessionArchived;
      document.getElementById('sessShowArchived').checked = vs.sessionArchived;
    }
    if (typeof vs.tab === 'string') setTab(vs.tab, true);
  }

  // ===== Renderers =====
  const BREAKDOWN_SPEC = [
    ['system', '系统提示词', 'var(--ci-c-sys)'],
    ['template', '消息模板', 'var(--ci-c-tpl)'],
    ['summary', '历史摘要', 'var(--ci-c-sum)'],
    ['tools', '工具定义', 'var(--ci-c-tools)'],
    ['toolCalls', '工具调用', 'var(--ci-c-tcall)'],
    ['toolResults', '工具结果', 'var(--ci-c-tres)'],
    ['reasoning', '回传推理', 'var(--ci-c-reason)'],
    ['current', '当前消息', 'var(--ci-c-cur)'],
    ['history', '历史对话', 'var(--ci-c-hist)'],
    ['attachments', '图片附件', 'var(--ci-c-img)'],
    ['reserveOutput', '输出预留', 'var(--ci-c-res)'],
    ['safetyMargin', '安全余量', 'var(--ci-c-safe)'],
  ];

  const TOOL_CAT_LABELS = {
    read: '文件读取与检索',
    write: '文件写入与编辑',
    terminal: '受限终端执行',
    other: '其他工具调用',
  };

  function renderOverview() {
    const res = state.sessionStat;
    const timingRes = state.timingStat;
    const d = res?.data || state.env?.context || null;
    const q = res?.quality || null;

    const qTag = document.getElementById('qualityTag');
    if (q) {
      qTag.hidden = false;
      const parts = [];
      if (q.estimated) parts.push('估算');
      if (q.partial) parts.push('部分数据');
      if (!parts.length) parts.push('实测');
      if (q.samples != null) parts.push(q.samples + ' 样本');
      qTag.textContent = parts.join(' · ');
    } else {
      qTag.hidden = true;
    }

    const pct = d?.pct != null && Number.isFinite(Number(d.pct)) ? Math.min(100, Math.max(0, Math.round(Number(d.pct)))) : null;
    const used = d?.used ?? null;
    const limit = d?.limit ?? null;
    const thresh = state.cfg.warnThreshold;

    const ring = document.getElementById('ctxRing');
    const bar = document.querySelector('.ciThreshBar');
    ring.style.setProperty('--pct', (pct ?? 0) + '%');
    document.getElementById('ctxPct').textContent = pct != null ? pct + '%' : '—';
    document.getElementById('ctxBarFill').style.width = (pct ?? 0) + '%';
    document.getElementById('ctxUsedLimit').textContent = used != null
      ? `${fmtTok(used)} / ${limit != null ? fmtTok(limit) : '未知上限'} tok`
      : '暂无发送记录';

    const hTag = document.getElementById('ctxHealthTag');
    bar.classList.remove('warn', 'hot');
    if (pct == null) {
      ring.style.color = 'var(--ci-accent)';
      hTag.textContent = '待机';
      hTag.className = 'tag muted';
      document.getElementById('ctxAdvice').textContent = '发送消息后将展示当前会话的实时上下文占比与压缩建议。';
    } else if (pct >= 92) {
      ring.style.color = 'var(--error)';
      bar.classList.add('hot');
      hTag.textContent = '接近上限';
      hTag.className = 'tag error';
      document.getElementById('ctxAdvice').textContent = `当前占用 ${pct}%，已逼近模型上限，建议立即执行 /compact 压缩或新开分支。`;
    } else if (pct >= thresh) {
      ring.style.color = 'var(--warn)';
      bar.classList.add('warn');
      hTag.textContent = '超过警戒线';
      hTag.className = 'tag warn';
      document.getElementById('ctxAdvice').textContent = `已超过设定的 ${thresh}% 警戒阈值，可准备使用 AI 摘要清理较早轮次。`;
    } else {
      ring.style.color = 'var(--ci-accent)';
      hTag.textContent = '余量健康';
      hTag.className = 'tag ok';
      document.getElementById('ctxAdvice').textContent = `当前余量充足（警戒线 ${thresh}%），适合持续多轮深度协作。`;
    }

    // Tokens & Timing KPIs
    const tok = d?.tokens || {};
    const tim = timingRes?.data || d?.timing || {};
    document.getElementById('kpiTotalTok').textContent = tok.total != null ? fmtTok(tok.total) : '未知';
    document.getElementById('kpiInOut').textContent = `${fmtTok(tok.prompt)} / ${fmtTok(tok.completion)}`;
    document.getElementById('kpiTurnsReqs').textContent = `${d?.turns ?? 0} 轮 / ${tok.requests ?? 0} 次`;

    document.getElementById('kpiCacheRate').textContent = tok.cacheRate != null ? Number(tok.cacheRate).toFixed(1).replace(/\.0$/, '') + '%' : '未知';
    document.getElementById('kpiCachedTok').textContent = fmtTok(tok.cached);
    document.getElementById('kpiTps').textContent = tim.tps != null ? Number(tim.tps).toFixed(1) + ' tok/s' : '未知';

    document.getElementById('kpiElapsed').textContent = fmtMs(tim.elapsedMs);
    const p50 = tim.ttft?.p50;
    const p95 = tim.ttft?.p95;
    document.getElementById('kpiTtft').textContent = p50 != null ? `${fmtMs(p50)} / ${fmtMs(p95)}` : '未知';
    document.getElementById('kpiSteps').textContent = `${tim.modelSteps ?? 0} 步 / ${tim.toolSteps ?? 0} 工具`;

    // Breakdown stacked bar + legend
    const bd = d?.breakdown || {};
    const rows = BREAKDOWN_SPEC.map(([key, label, color]) => ({
      key, label, color, val: bd[key] != null && Number.isFinite(Number(bd[key])) ? Number(bd[key]) : 0,
    })).filter((x) => x.val > 0);
    const bdSum = rows.reduce((a, b) => a + b.val, 0);
    document.getElementById('breakdownTotal').textContent = bdSum > 0 ? `分项合计 ~${fmtTok(bdSum)} tok` : '暂无组成数据';

    const barEl = document.getElementById('breakdownBar');
    const legEl = document.getElementById('breakdownLegend');
    if (bdSum > 0) {
      barEl.innerHTML = rows.map((r) => `<span style="width:${(r.val / bdSum * 100).toFixed(2)}%;background:${r.color}" title="${esc(r.label)}: ${esc(fmtTok(r.val))}"></span>`).join('');
      legEl.innerHTML = rows.map((r) => `
        <div class="ciLegItem">
          <span class="ciLegDot" style="background:${r.color}"></span>
          <span class="ciLegName">${esc(r.label)}</span>
          <span class="ciLegVal">${esc(fmtTok(r.val))}</span>
          <span class="ciLegPct">${Math.round(r.val / bdSum * 100)}%</span>
        </div>`).join('');
    } else {
      barEl.innerHTML = '';
      legEl.innerHTML = '<div class="ciEmpty">当前会话尚未记录上下文分项，发送一次请求后即可查看。</div>';
    }

    // Timing & Tool categories
    document.getElementById('timingSummary').textContent = tim.model?.samples ? `${tim.model.samples} 次模型样本` : '暂无样本';
    const timingCards = [
      ['模型累计耗时', fmtMs(tim.modelMs ?? tim.model?.totalMs)],
      ['模型 p50 / p95', tim.model?.p50 != null ? `${fmtMs(tim.model.p50)} / ${fmtMs(tim.model.p95)}` : '未知'],
      ['工具累计耗时', fmtMs(tim.toolMs ?? tim.tool?.totalMs)],
      ['工具 p50 / p95', tim.tool?.p50 != null ? `${fmtMs(tim.tool.p50)} / ${fmtMs(tim.tool.p95)}` : '未知'],
    ];
    document.getElementById('timingGrid').innerHTML = timingCards.map(([k, v]) =>
      `<div class="ciMiniMetric"><small>${esc(k)}</small><b>${esc(v)}</b></div>`
    ).join('');

    const tools = Array.isArray(d?.toolStats) ? d.toolStats : [];
    const maxTool = Math.max(1, ...tools.map((t) => Number(t.count) || 0));
    const toolListEl = document.getElementById('toolList');
    if (tools.length) {
      toolListEl.innerHTML = tools.map((t) => {
        const cnt = Number(t.count) || 0;
        const ok = Number(t.ok) || 0;
        const err = Number(t.error) || 0;
        const den = Number(t.denied) || 0;
        const cat = TOOL_CAT_LABELS[t.category] || t.category || '其他';
        return `<div class="ciToolRow">
          <div class="ciToolTop">
            <span><b>${esc(cat)}</b></span>
            <span class="mono muted">${cnt} 次 · 成功 ${ok}${den ? ' · 拒绝 ' + den : ''}${err ? ' · 失败 ' + err : ''} · 均 ${esc(fmtMs(t.avgMs))}</span>
          </div>
          <div class="ciToolBar"><i style="width:${Math.max(4, Math.round(cnt / maxTool * 100))}%"></i></div>
        </div>`;
      }).join('');
    } else {
      toolListEl.innerHTML = '<div class="ciEmpty">当前会话暂无工具调用记录。</div>';
    }
  }

  function renderTimeline() {
    const res = state.timelineStat;
    const pts = Array.isArray(res?.data) ? res.data : [];
    document.getElementById('tlCountMeta').textContent = `最近 ${pts.length} 步${res?.quality?.estimated ? ' · 含估算' : ''}`;
    const wrap = document.getElementById('tlChartWrap');
    const inspect = document.getElementById('tlInspect');
    if (!pts.length) {
      wrap.innerHTML = '<div class="ciEmpty">当前会话暂无请求步进数据。发送消息后将在此绘制上下文增长曲线。</div>';
      inspect.hidden = true;
      return;
    }

    const isDelta = state.timelineMode === 'delta';
    const vals = pts.map((p) => isDelta ? (p.delta != null ? Number(p.delta) : 0) : (Number(p.total) || 0));
    const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));
    const W = Math.max(360, pts.length * 24 + 44);
    const H = 186;
    const padL = 36, padR = 10, padT = 14, padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const baseY = isDelta ? padT + plotH * 0.55 : padT + plotH;
    const barW = Math.max(8, Math.min(22, (plotW / pts.length) - 4));

    const bars = pts.map((p, idx) => {
      const x = padL + (idx + 0.5) * (plotW / pts.length) - barW / 2;
      const v = vals[idx];
      let y, h, fill;
      if (isDelta) {
        if (p.delta === null || p.delta === undefined) {
          y = baseY - 4; h = 4; fill = 'var(--muted)';
        } else if (v >= 0) {
          h = Math.max(3, (v / maxAbs) * (baseY - padT - 4));
          y = baseY - h;
          fill = p.trimmed ? 'var(--ok)' : 'var(--ci-accent)';
        } else {
          h = Math.max(3, (Math.abs(v) / maxAbs) * (padT + plotH - baseY - 4));
          y = baseY;
          fill = 'var(--ok)';
        }
      } else {
        h = Math.max(3, (Math.max(0, v) / maxAbs) * (plotH - 4));
        y = padT + plotH - h;
        const ratio = p.limit ? (v / p.limit) * 100 : 0;
        fill = ratio >= 92 ? 'var(--error)' : ratio >= state.cfg.warnThreshold ? 'var(--warn)' : 'var(--ci-accent)';
      }
      const act = idx === state.selectedStepIdx ? ' active' : '';
      return `<rect class="ciBarRect${act}" data-step-idx="${idx}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}"><title>#${p.seq} · 总量 ${fmtTok(p.total)} · 增量 ${p.delta == null ? '基线' : (p.delta >= 0 ? '+' : '') + fmtTok(p.delta)}</title></rect>`;
    }).join('');

    const labels = pts.map((p, idx) => {
      if (pts.length > 16 && idx % 3 !== 0 && idx !== pts.length - 1) return '';
      const x = padL + (idx + 0.5) * (plotW / pts.length);
      return `<text x="${x.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">#${p.seq}</text>`;
    }).join('');

    wrap.innerHTML = `<svg class="ciSvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMid meet">
      <line x1="${padL}" y1="${baseY.toFixed(1)}" x2="${W - padR}" y2="${baseY.toFixed(1)}" stroke="var(--line)" stroke-width="1"/>
      <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">${esc(fmtTok(maxAbs))}</text>
      <text x="${padL - 4}" y="${baseY + 3}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">0</text>
      ${bars}
      ${labels}
    </svg>`;

    const idx = state.selectedStepIdx >= 0 && state.selectedStepIdx < pts.length ? state.selectedStepIdx : pts.length - 1;
    const p = pts[idx];
    inspect.hidden = false;
    inspect.innerHTML = `
      <div class="spread">
        <b>第 #${esc(p.seq)} 步详情${p.trimmed ? ' · 已触发压缩' : ''}${p.estimated ? ' · 含估算' : ''}</b>
        <small class="muted">点击上方柱条可切换查看任意步骤</small>
      </div>
      <div class="ciInspectGrid">
        <div><span>上下文总量</span><b>${esc(fmtTok(p.total))}${p.limit ? ' / ' + esc(fmtTok(p.limit)) : ''}</b></div>
        <div><span>相对上步增量</span><b>${p.delta === null || p.delta === undefined ? '基线（首点）' : (p.delta >= 0 ? '+' : '') + esc(fmtTok(p.delta))}</b></div>
        <div><span>输入 / 输出</span><b>${esc(fmtTok(p.prompt))} / ${esc(fmtTok(p.completion))}</b></div>
        <div><span>缓存读取</span><b>${esc(fmtTok(p.cached))}</b></div>
        <div><span>模型耗时</span><b>${esc(fmtMs(p.modelMs))}</b></div>
        <div><span>首字延迟</span><b>${esc(fmtMs(p.ttftMs))}</b></div>
      </div>`;
  }

  function renderWorkspace() {
    const gate = document.getElementById('wsAuthGate');
    const content = document.getElementById('wsContent');
    if (state.wsForbidden) {
      gate.hidden = false;
      content.hidden = true;
      return;
    }
    gate.hidden = true;
    content.hidden = false;

    const uDays = Array.isArray(state.usageStat?.data) ? state.usageStat.data : [];
    const sumTok = uDays.reduce((a, x) => a + (Number(x.tokens) || 0), 0);
    const sumReq = uDays.reduce((a, x) => a + (Number(x.requests) || 0), 0);
    const sumCached = uDays.reduce((a, x) => a + (Number(x.cached) || 0), 0);
    const sumPrompt = uDays.reduce((a, x) => a + (Number(x.prompt) || 0), 0);
    const cachePct = sumPrompt > 0 ? (sumCached / sumPrompt * 100).toFixed(1).replace(/\.0$/, '') + '%' : '未知';

    document.getElementById('usageSummary').innerHTML = `
      <div class="ciUsagePill">窗口总 Token<b>${esc(fmtTok(sumTok))}</b></div>
      <div class="ciUsagePill">请求次数<b>${esc(sumReq)}</b></div>
      <div class="ciUsagePill">缓存读取<b>${esc(fmtTok(sumCached))}</b></div>
      <div class="ciUsagePill">粗略命中<b>${esc(cachePct)}</b></div>
    `;

    const uWrap = document.getElementById('usageChartWrap');
    if (!uDays.length) {
      uWrap.innerHTML = '<div class="ciEmpty">当前工作区近 ' + state.usageDays + ' 天暂无用量记录。</div>';
    } else {
      const maxVal = Math.max(1, ...uDays.map((d) => Number(d.tokens) || Number(d.requests) || 0));
      const useReqFallback = uDays.every((d) => !d.tokens);
      const W = Math.max(360, uDays.length * 36 + 44);
      const H = 180, padL = 40, padR = 12, padT = 16, padB = 26;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const barW = Math.max(10, Math.min(28, (plotW / uDays.length) - 6));
      const bars = uDays.map((d, idx) => {
        const val = useReqFallback ? (Number(d.requests) || 0) : (Number(d.tokens) || 0);
        const h = val > 0 ? Math.max(3, (val / maxVal) * (plotH - 4)) : 2;
        const x = padL + (idx + 0.5) * (plotW / uDays.length) - barW / 2;
        const y = padT + plotH - h;
        const fill = val > 0 ? 'var(--ci-accent)' : 'var(--hover)';
        return `<rect class="ciBarRect" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}"><title>${fmtDateShort(d.day)} (UTC) · ${d.requests || 0} 次请求 · ${fmtTok(d.tokens)} tok</title></rect>`;
      }).join('');
      const labels = uDays.map((d, idx) => {
        if (uDays.length > 10 && idx % 2 !== 0 && idx !== uDays.length - 1) return '';
        const x = padL + (idx + 0.5) * (plotW / uDays.length);
        return `<text x="${x.toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--muted)" font-size="10" font-family="var(--mono)">${esc(fmtDateShort(d.day))}</text>`;
      }).join('');
      uWrap.innerHTML = `<svg class="ciSvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMid meet">
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="var(--line)" stroke-width="1"/>
        <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" fill="var(--muted)" font-size="10" font-family="var(--mono)">${esc(useReqFallback ? maxVal + '次' : fmtTok(maxVal))}</text>
        ${bars}${labels}
      </svg>`;
    }

    // 28-Day Activity Heatmap
    const actDays = Array.isArray(state.activityStat?.data) ? state.activityStat.data : [];
    const totals = actDays.map((d) => (d.hours || []).reduce((a, b) => a + (Number(b) || 0), 0));
    const activeDays = totals.filter((v) => v > 0).length;
    const totalReqs28 = totals.reduce((a, b) => a + b, 0);
    const maxDay = Math.max(1, ...totals);
    document.getElementById('activitySummary').textContent = `近 28 天活跃 ${activeDays} 天 · 累计 ${totalReqs28} 次请求`;

    const hWrap = document.getElementById('heatmapWrap');
    if (!actDays.length) {
      hWrap.innerHTML = '<div class="ciEmpty">暂无活跃度记录。</div>';
    } else {
      hWrap.innerHTML = actDays.map((d, idx) => {
        const cnt = totals[idx];
        const lv = cnt === 0 ? 0 : cnt >= maxDay * 0.75 ? 4 : cnt >= maxDay * 0.5 ? 3 : cnt >= maxDay * 0.25 ? 2 : 1;
        let peakHour = -1, peakCnt = 0;
        (d.hours || []).forEach((c, h) => { if (c > peakCnt) { peakCnt = c; peakHour = h; } });
        const tip = `${fmtDateShort(d.day)} (UTC) · ${cnt} 次请求${peakHour >= 0 ? ` · 高峰 ${String(peakHour).padStart(2, '0')}:00 UTC (${peakCnt}次)` : ''}`;
        return `<div class="ciHeatCell lv${lv}" title="${esc(tip)}"><span>${esc(fmtDateShort(d.day))}</span><b>${cnt}</b></div>`;
      }).join('');
    }
  }

  function renderSessions() {
    const gate = document.getElementById('sessAuthGate');
    const content = document.getElementById('sessContent');
    if (state.sessForbidden) {
      gate.hidden = false;
      content.hidden = true;
      return;
    }
    gate.hidden = true;
    content.hidden = false;

    const raw = Array.isArray(state.sessionsStat?.data) ? state.sessionsStat.data : [];
    const q = state.sessionSearch.trim().toLowerCase();
    const list = raw.filter((s) => {
      if (!state.sessionArchived && s.archived) return false;
      if (state.sessionMode !== 'all' && s.mode !== state.sessionMode) return false;
      if (q && ![s.title, s.model, s.mode].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      if (state.sessionSort === 'tokens') return (Number(b.totalTokens) || 0) - (Number(a.totalTokens) || 0);
      if (state.sessionSort === 'pct') return (Number(b.contextPct) || 0) - (Number(a.contextPct) || 0);
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    });

    document.getElementById('sessCountMeta').textContent = `当前工作区共 ${raw.length} 个会话 · 当前显示 ${list.length} 个`;
    const grid = document.getElementById('sessGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="box ciEmpty">没有符合筛选条件的会话记录。</div>';
      return;
    }
    const modeLabel = { agent: 'Agent', preset: '预设', chat: '聊天', unknown: '会话' };
    grid.innerHTML = list.map((s) => {
      const pct = s.contextPct != null ? Math.min(100, Math.max(0, Math.round(Number(s.contextPct)))) : null;
      return `<article class="box ciSessCard">
        <div class="ciSessTop">
          <div class="ciMiniRing" style="--pct:${pct ?? 0}%"><span>${pct != null ? pct + '%' : '—'}</span></div>
          <div class="grow col" style="gap:3px">
            <div class="ciSessTitle" title="${esc(s.title)}">${esc(s.title || '未命名会话')}</div>
            <div class="row" style="gap:5px">
              <span class="tag">${esc(modeLabel[s.mode] || '会话')}</span>
              ${s.archived ? '<span class="tag muted">已归档</span>' : ''}
              ${s.partial ? '<span class="tag warn">部分统计</span>' : ''}
              <small class="muted cut">${esc(s.model || '模型未知')}</small>
            </div>
          </div>
        </div>
        <div class="ciSessStats">
          <div><small>轮次 / 步数</small><b>${esc(s.turns ?? 0)} / ${esc(s.steps ?? 0)}</b></div>
          <div><small>累计 Token</small><b>${esc(fmtTok(s.totalTokens))}</b></div>
          <div><small>最近活动</small><b>${esc(fmtRelTime(s.updatedAt))}</b></div>
        </div>
      </article>`;
    }).join('');
  }

  function renderFooter() {
    const hw = state.env?.hardware;
    const hwParts = [];
    if (hw?.ramText) hwParts.push('RAM ' + hw.ramText);
    if (hw?.gpuText && hw.gpuText !== '未知') hwParts.push('GPU ' + hw.gpuText);
    document.getElementById('footHw').textContent = hwParts.length ? hwParts.join(' · ') : '只读统计模式';
  }

  // ===== On-Demand Statistics Loaders =====
  async function loadSessionViews() {
    const [sess, tl, tim] = await Promise.all([
      callBridge('mh.statistics.get', { view: 'session' }).catch(() => null),
      callBridge('mh.statistics.get', { view: 'timeline', limit: 48 }).catch(() => null),
      callBridge('mh.statistics.get', { view: 'timing', scope: 'session' }).catch(() => null),
    ]);
    if (sess) state.sessionStat = sess;
    if (tl) state.timelineStat = tl;
    if (tim) state.timingStat = tim;
    renderOverview();
    if (state.tab === 'timeline') renderTimeline();
  }

  async function loadWorkspaceViews() {
    try {
      const [usage, act] = await Promise.all([
        callBridge('mh.statistics.get', { view: 'usage', scope: 'workspace', days: state.usageDays }),
        callBridge('mh.statistics.get', { view: 'activity', scope: 'workspace', days: 28 }),
      ]);
      state.wsForbidden = false;
      state.usageStat = usage;
      state.activityStat = act;
    } catch {
      state.wsForbidden = true;
    }
    renderWorkspace();
  }

  async function loadSessionsView() {
    try {
      const res = await callBridge('mh.statistics.get', { view: 'sessions', scope: 'workspace', limit: 64 });
      state.sessForbidden = false;
      state.sessionsStat = res;
    } catch {
      state.sessForbidden = true;
    }
    renderSessions();
  }

  async function refreshActiveView() {
    if (state.tab === 'overview' || state.tab === 'timeline') {
      await loadSessionViews();
      if (state.tab === 'timeline') renderTimeline();
    } else if (state.tab === 'workspace') {
      await loadWorkspaceViews();
    } else if (state.tab === 'sessions') {
      await loadSessionsView();
    }
  }

  function scheduleRefresh() {
    clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(() => refreshActiveView(), 160);
  }

  async function loadSettings(applyDefaults = false) {
    try {
      const res = await callBridge('mh.settings.get', {});
      if (res?.values && typeof res.values === 'object') {
        Object.assign(state.cfg, res.values);
        applyConfig();
        if (applyDefaults) {
          if (state.cfg.timelineMode === 'delta' || state.cfg.timelineMode === 'total') {
            state.timelineMode = state.cfg.timelineMode;
            syncTimelineButtons();
          }
          if (['overview', 'timeline', 'workspace', 'sessions'].includes(state.cfg.defaultTab)) {
            setTab(state.cfg.defaultTab, false);
          }
        }
      }
    } catch {}
  }

  // ===== Strict Host Message Router =====
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;

    if (d.type === 'mh:host-env') {
      state.env = { ...(state.env || {}), ...d, context: d.context !== undefined ? d.context : state.env?.context };
      applyAppearance(state.env);
      renderFooter();
      if (d.context !== undefined && !state.sessionStat) renderOverview();
      return;
    }
    if (d.type === 'mh:statistics-changed') {
      scheduleRefresh();
      return;
    }
    if (d.type === 'mh:settings-changed') {
      loadSettings(false).then(() => renderOverview());
      return;
    }
    if (d.type === 'mh:prepare-detach') {
      parent.postMessage({ type: 'mh:save-view-state', state: snapshotViewState() }, '*');
      return;
    }
    if (d.type === 'mh:restore-view-state') {
      restoreViewState(d.state);
      return;
    }
    if (typeof d.id === 'string' && pending.has(d.id)) {
      const p = pending.get(d.id);
      pending.delete(d.id);
      if (d.error) p.reject(new Error(d.error.message || d.error.code || 'Bridge error'));
      else p.resolve(d.result);
    }
  });

  // ===== UI Events =====
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.tab, true));
  });
  document.getElementById('refreshBtn').addEventListener('click', () => refreshActiveView());
  document.getElementById('tlModeTotal').addEventListener('click', () => { state.timelineMode = 'total'; syncTimelineButtons(); renderTimeline(); });
  document.getElementById('tlModeDelta').addEventListener('click', () => { state.timelineMode = 'delta'; syncTimelineButtons(); renderTimeline(); });

  document.getElementById('tlChartWrap').addEventListener('click', (e) => {
    const bar = e.target.closest?.('[data-step-idx]');
    if (!bar) return;
    state.selectedStepIdx = Number(bar.dataset.stepIdx);
    renderTimeline();
  });

  document.querySelectorAll('[data-days]').forEach((b) => {
    b.addEventListener('click', () => {
      state.usageDays = Number(b.dataset.days) || 7;
      syncDaysButtons();
      loadWorkspaceViews();
    });
  });

  document.querySelectorAll('[data-open-perms]').forEach((b) => {
    b.addEventListener('click', () => parent.postMessage({ type: 'mh:open-permissions' }, '*'));
  });
  document.getElementById('retryWsBtn').addEventListener('click', () => loadWorkspaceViews());
  document.getElementById('retrySessBtn').addEventListener('click', () => loadSessionsView());

  document.getElementById('sessSearch').addEventListener('input', (e) => { state.sessionSearch = e.target.value; renderSessions(); });
  document.getElementById('sessModeFilter').addEventListener('change', (e) => { state.sessionMode = e.target.value; renderSessions(); });
  document.getElementById('sessSort').addEventListener('change', (e) => { state.sessionSort = e.target.value; renderSessions(); });
  document.getElementById('sessShowArchived').addEventListener('change', (e) => { state.sessionArchived = !!e.target.checked; renderSessions(); });

  const slider = document.getElementById('threshSlider');
  slider.addEventListener('input', () => {
    state.cfg.warnThreshold = Number(slider.value);
    document.getElementById('threshValLabel').textContent = slider.value + '%';
    document.getElementById('ctxThreshMark').style.left = slider.value + '%';
    renderOverview();
  });
  document.getElementById('saveThreshBtn').addEventListener('click', async () => {
    const val = Number(slider.value);
    try {
      await callBridge('mh.settings.set', { values: { warnThreshold: val } });
      document.getElementById('threshHint').textContent = `已持久化警戒阈值 ${val}%（跨重启与所有面板同步生效）。`;
    } catch (err) {
      document.getElementById('threshHint').textContent = '保存失败：' + (err?.message || err);
    }
  });

  // ===== Boot =====
  (async () => {
    try {
      const ctx = await callBridge('mh.context', {});
      state.meta = { ...state.meta, ...(ctx || {}) };
      document.getElementById('verMeta').textContent = 'v' + (state.meta.version || '2.1.0');
      document.getElementById('bindingTag').textContent = state.meta.binding === 'session' ? '固定会话' : '跟随当前会话';
      await loadSettings(true);
      await refreshActiveView();
    } catch (err) {
      parent.postMessage({ type: 'mh:plugin-error', level: 'error', message: 'context-insights init: ' + (err?.message || err) }, '*');
    }
  })();
})();
