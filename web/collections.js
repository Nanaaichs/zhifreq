// Collection views use the shared router, reader links, math renderer and store.
import {pinboard, evidenceAssets, reportEvidence} from './pinboard.js';
import {atlasView} from './atlas.js';
import {compareButton,basketBar,toggleBasket} from './compare_tools.js';
import {shelf,config} from './bilingual_workshop.js';
const tiers = { must_read: '必读', core: '核心', extension: '拓展', reference: '参考' };
const difficulties = { foundation: '基础', intermediate: '进阶', advanced: '高阶' };
const statuses = { unread: '未读', reading: '在读', done: '已读' };
const publications = { teaching: '原创教学', local: '本地导入', published: '已发表', early_access: '在线优先', preprint: '预印本', standard_version: '标准' };
const count = n => String(n).padStart(2, '0');
const norm = v => String(v ?? '').normalize('NFKC').toLowerCase().replace(/[\s‐‑–—_-]+/gu, '');
const present = v => v && v !== '—';
const unique = list => [...new Set(list)];
const rawValues = text => unique(text.split(/[、,，;；\n]/u).map(s => s.trim()).filter(present));

function shell(root, {esc}, heading, total, controls, tabs, tab) {
  root.innerHTML = `<section class="page collection">
    <div class="col-header"><h1>${esc(heading)} <span>${total}</span></h1>
      <div class="col-actions">${controls}</div>
    </div>
    <div class="col-tabbar"><div class="col-tabs">${Object.entries(tabs).map(([key, label]) =>
      `<button type="button" data-view="${key}" aria-pressed="${key === tab}">${esc(label)}</button>`).join('')}</div>
      <div class="col-extra"></div>
    </div>
    <div class="col-content"></div>
  </section>`;
  const page = root.firstElementChild;
  const content = page.querySelector('.col-content');
  const extra = page.querySelector('.col-extra');
  return {page, content, extra};
}

function selectTab(page, key) {
  for (const b of page.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === key);
}

function modes({icon}, active) {
  return `<div class="col-switch">${[['table', 'list', '表格'], ['cards', 'grid', '卡片']].map(([key, glyph, label]) =>
    `<button type="button" data-mode="${key}" aria-pressed="${key === active}" title="${label}视图">${icon(glyph, 15)}${label}</button>`).join('')}</div>`;
}

function searchBox({esc, icon}, id, text, query) {
  return `<label class="col-search">${icon('search', 16)}<input type="search" id="${id}" value="${esc(query)}" placeholder="${esc(text)}" aria-label="${esc(text)}"></label>`;
}

function empty(icon, msg, action = '') {
  return `<div class="col-empty">${icon('search', 24)}<strong>${msg}</strong>${action}</div>`;
}

function docLinks(ctx, ids) {
  return ids.map(id => {
    const d = ctx.byId[id];
    return `<button class="col-doc" data-doc="${ctx.esc(id)}" title="${ctx.esc(d.title_en)}">${ctx.icon('book', 14)}
      <span>${ctx.esc(d.title_zh)}</span>${ctx.icon('arrow-up-right', 14)}</button>`;
  }).join('');
}

function termLinks(ctx, ids) {
  return ids.map(id => {
    const t = ctx.terms.find(t => t.id === id);
    return `<button class="col-pill" data-term="${ctx.esc(id)}">${ctx.esc(t.zh)}${present(t.abbr) ? ' · ' + ctx.esc(t.abbr) : ''}</button>`;
  }).join('');
}

function termEditor(ctx, current, onSaved) {
  const {esc, icon} = ctx;
  const next = Math.max(0, ...ctx.custom.map(t => Number(t.id.slice(1)) || 0)) + 1;
  const t = current ?? {id: 'U' + String(next).padStart(3, '0'), status: '项目约定'};
  const options = (items, val) => items.map(o => `<option${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('');
  const field = (key, title, hint, required = false, multiline = false) => {
    const raw = Array.isArray(t[key]) ? t[key].join('、') : t[key];
    const val = present(raw) ? esc(raw) : '';
    const attrs = `name="${key}" placeholder="${esc(hint)}" ${required ? 'required' : ''}`;
    return `<label${multiline ? ' class="col-full"' : ''}>${title}${required ? ' *' : ''}
      ${multiline ? `<textarea rows="2" ${attrs}>${val}</textarea>` : `<input ${attrs} value="${val}">`}</label>`;
  };
  const modal = ctx.modal(current ? '维护项目术语' : '新增项目术语', `
    <form id="term-form" class="col-form">
      <label>编号<input name="id" value="${esc(t.id)}" readonly></label>
      <label>范围<select name="scope">${options(unique([...Object.keys(ctx.glossary.counts), t.scope].filter(Boolean)), t.scope)}</select></label>
      ${field('zh', '中文名称', '项目统一名称', true)}
      ${field('en', '英文名称', '英文全称', true)}
      ${field('abbr', '缩写', '无固定缩写可留空')}
      ${field('unit', '统一单位', '如 Hz、dB、1')}
      <div>${field('symbol_latex', '符号', 'LaTeX，不含外层 $')}<output class="col-math-preview"></output></div>
      <label>状态<select name="status">${options(unique([t.status, '项目约定', '待核实'].filter(Boolean)), t.status)}</select></label>
      ${field('aliases', '旧称与检索词', '多个词以顿号分隔')}
      ${field('forbidden', '禁用译法', '多个词以顿号分隔')}
      ${field('definition', '定义及适用条件', '说明物理含义、约定及适用范围', true, true)}
      ${field('source_text', '依据', '文献题名与页码、标准条款或项目约定依据', true, true)}
      <div class="col-error col-full" role="alert"></div>
      <div class="col-actions col-full"><button class="btn" type="button" data-cancel>取消</button>
        <button class="btn primary" type="submit">${icon('check', 16)}保存术语</button></div>
    </form>`);
  const form = modal.querySelector('#term-form');
  const symbol = form.elements.symbol_latex;
  const preview = () => {
    const raw = symbol.value.trim().replace(/^\$|\$$/g, '');
    form.querySelector('output').innerHTML = raw ? ctx.math(raw) : '';
  };
  symbol.oninput = preview;
  preview();
  form.elements.zh.focus();
  form.querySelector('[data-cancel]').onclick = () => ctx.closeModal();
  form.onsubmit = async event => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    const entry = {
      ...t, ...values, id: t.id, abbr: values.abbr || '—', unit: values.unit || '—',
      symbol_latex: values.symbol_latex.replace(/^\$|\$$/g, '') || '—',
      aliases: rawValues(values.aliases), forbidden: rawValues(values.forbidden),
      sources: [], contrast_ids: [], external_refs: [], zh_evidence: '项目用语',
    };
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector('[role="alert"]');
    error.textContent = '';
    if (![entry.zh, entry.en, entry.definition, entry.source_text].every(present)) {
      error.textContent = '请补全中英文名称、定义和依据。';
      return;
    }
    preview();
    if (form.querySelector('.invalid-math')) {
      error.textContent = '符号无法渲染，请检查 LaTeX 表达式。';
      symbol.focus();
      return;
    }
    const shared = scope => ['公共', '全局', '*'].includes(scope);
    const names = term => [term.zh, term.en, term.abbr, ...term.aliases, ...term.forbidden]
      .filter(v => present(v) && !['不适用', '待核实', '-'].includes(v))
      .map(v => v.normalize('NFC').trim().toLowerCase());
    const wanted = new Set(names(entry));
    const clash = ctx.terms.find(other => other.id !== entry.id &&
      (shared(other.scope) || shared(entry.scope) || other.scope === entry.scope) &&
      names(other).some(name => wanted.has(name)));
    if (clash) {
      error.textContent = '与 ' + clash.id + '「' + clash.zh + '」的名称或缩写重复，请核对适用范围。';
      return;
    }
    submit.disabled = true;
    try {
      await ctx.setCustom(current ? ctx.custom.map(o => o.id === t.id ? entry : o) : [...ctx.custom, entry]);
      if (form.isConnected) ctx.closeModal();
      ctx.toast('项目术语已保存');
      onSaved(t.id);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
}

function termMarkup(ctx, t, custom, active) {
  const {esc, icon, glossary} = ctx;
  const copy = (kind, label) => `<button class="col-icon" data-copy-${kind}="${esc(t.id)}" title="${label}" aria-label="${label}">${icon('copy', 14)}</button>`;
  const sources = (t.sources ?? []).map(s => {
    const desc = [ctx.byId[s.doc_id].title_zh, s.role, s.search].filter(Boolean).join(' · ');
    return `<button class="col-link" data-doc="${esc(s.doc_id)}" data-jump="${s.page}" title="${esc(desc)}">${esc(glossary.sources[s.doc_id]?.label || '原文')} p.${s.page}${icon('arrow-up-right', 13)}</button>`;
  }).join('');
  const external = (custom ? [] : t.external_refs).map(ref => {
    const src = glossary.external_sources[ref];
    return `<a class="col-link" title="${esc(src.title)}" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(ref)}${icon('external-link', 12)}</a>`;
  }).join('');
  const links = (custom ? [] : t.contrast_ids).map(id => `<button class="col-link" data-contrast="${esc(id)}">辨析 ${esc(id)}${icon('arrow-right', 13)}</button>`).join('');
  return `<article role="row" class="col-term${active ? ' is-target' : ''}" data-term-row="${esc(t.id)}">
    <div role="cell" class="col-term-head"><div class="col-meta"><span class="col-id">${esc(t.id)}</span>${esc(t.scope)}</div>
      <h3>${esc(t.zh)} ${present(t.abbr) ? `<em>${esc(t.abbr)}</em>` : ''}</h3>
      <div class="col-en">${esc(t.en)} ${copy('en', '复制英文与缩写')}</div>
    </div>
    <div role="cell" class="col-symbol">
      ${present(t.symbol_latex) ? `<div>${ctx.math(t.symbol_latex)} ${copy('tex','复制 LaTeX')}</div>` : '—'}
      <div class="col-unit">单位 · ${esc(t.unit)}</div>
    </div>
    <div role="cell" class="col-definition">${ctx.rich(t.definition)}
      ${t.aliases?.length ? `<div class="col-aliases">检索词 · ${esc(t.aliases.join('、'))}</div>` : ''}
      ${t.forbidden?.length ? `<div class="col-warning">${icon('alert', 13)}<span>禁用 · ${esc(t.forbidden.join('、'))}</span></div>` : ''}
    </div>
    <div role="cell" class="col-cites"><div class="col-meta">${esc(custom ? t.status : t.zh_evidence)}</div>
      <div class="col-links">${sources}${external}${links}</div>
      ${custom ? `<div class="col-source-text">${esc(t.source_text || '')}</div>
        <button class="col-link" data-edit-term="${esc(t.id)}">${icon('edit', 13)}编辑术语</button>` : ''}
    </div>
  </article>`;
}

export function glossary(root, ctx, params = {}) {
  const {esc, icon} = ctx;
  const contrasts = ctx.glossary.contrasts;
  const scopes = Object.keys(ctx.glossary.counts);
  let selected = params.id;
  let tab = params.tab === 'contrasts' || contrasts.some(c => c.id === selected) ? 'contrasts' : 'terms';
  let scope = '', query = params.q || '', mode = 'table';
  const {page, content, extra} = shell(root, ctx, '双语术语库', ctx.terms.length,
    `<a class="btn" href="/api/export/glossary.md" download="科研术语与指标定义.md">${icon('download', 16)}导出术语表</a>
     <button class="btn primary" data-add-term>${icon('plus', 16)}新增术语</button>`,
    {terms:'术语与指标', contrasts:`易混概念辨析 · ${contrasts.length}`}, tab);
  let termMap, index, custom;
  function reindex() {
    termMap = new Map(ctx.terms.map(t => [t.id, t]));
    custom = new Set(ctx.custom.map(t => t.id));
    index = new Map(ctx.terms.map(t => [t.id, norm([t.id, t.zh, t.en, t.abbr, ...t.aliases,
      ...t.forbidden, t.symbol_latex, t.definition, t.source_text, t.unit].join('|'))]));
    page.querySelector('h1 span').textContent = ctx.terms.length;
  }
  function results() {
    const needle = norm(query);
    const hasTerm = id => index.get(id)?.includes(needle);
    const dest = content.querySelector('.col-results');
    const terms = tab === 'terms';
    const data = terms ? ctx.terms.filter(t => (!scope || (scope === 'custom' ? custom.has(t.id) : t.scope === scope)) && hasTerm(t.id))
      : contrasts.filter(c => (!scope || c.term_ids.some(id => termMap.get(id)?.scope === scope)) &&
        (norm([c.id,c.title,c.example,c.distinction].join('|')).includes(needle) || c.term_ids.some(hasTerm)));
    content.querySelector('.col-count').textContent = `${data.length} ${terms ? '条' : '组'}`;
    if (!data.length) {
      dest.innerHTML = empty(icon, '没有符合条件的条目', '<button class="col-link" data-reset>清除筛选</button>');
      return;
    }
    if (terms) {
      dest.innerHTML = `<div role="table" aria-label="术语与指标" class="col-terms col-${mode}">
        <div class="col-term-header" role="row">${['名称与缩写', '符号与单位', '定义及适用条件', '依据与辨析'].map(label => `<span role="columnheader">${label}</span>`).join('')}</div>
        ${data.map(t => termMarkup(ctx, t, custom.has(t.id), t.id === selected)).join('')}</div>`;
    } else {
      dest.innerHTML = `<div class="col-pairs">${data.map(c => `<article class="col-pair${c.id === selected ? ' is-target' : ''}" data-contrast-row="${c.id}">
        <div class="col-meta"><span class="col-id">${c.id}</span>易混概念</div>
        <h2>${esc(c.title)}</h2>
        <p>${ctx.rich(c.distinction)}</p>
        <div class="col-example"><strong>算例与情境</strong>${ctx.rich(c.example)}</div>
        <div class="col-links">${termLinks(ctx, c.term_ids)}</div>
      </article>`).join('')}</div>`;
    }
  }
  function show() {
    selectTab(page, tab);
    extra.innerHTML = tab === 'terms' ? modes(ctx, mode) : '';
    const choices = {'':'全部', ...Object.fromEntries(scopes.map(s => [s, s]))};
    if (tab === 'terms' && custom.size) choices.custom = '自定义';
    content.innerHTML = `<div class="col-tools">
      ${searchBox(ctx, 'gloss-search', '搜索中英文、缩写、旧称或错译', query)}
      <div class="col-scopes">${Object.entries(choices).map(([key,label]) =>
        `<button data-scope="${esc(key)}" aria-pressed="${scope === key}">${esc(label)}</button>`).join('')}</div>
      <span class="col-count" aria-live="polite"></span>
    </div><div class="col-results"></div>`;
    content.querySelector('#gloss-search').oninput = e => { query = e.target.value; selected = ''; results(); };
    results();
    page.querySelector('.is-target')?.scrollIntoView({block:'center'});
  }
  function open(nextTab, id) {
    selected = id;
    tab = nextTab;
    query = scope = '';
    root.scrollTop = 0;
    show();
  }
  page.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.view || 'reset' in data) open(data.view || tab);
    else if (data.mode) { mode = data.mode; show(); }
    else if ('scope' in data) { scope = data.scope; selected = ''; show(); }
    else if (data.contrast) open('contrasts', data.contrast);
    else if (data.copyEn) {
      const t = termMap.get(data.copyEn);
      ctx.copy(t.en + (present(t.abbr) ? ` (${t.abbr})` : ''));
    } else if (data.copyTex) ctx.copy(termMap.get(data.copyTex).symbol_latex);
    else if (data.editTerm || 'addTerm' in data) {
      termEditor(ctx, termMap.get(data.editTerm), id => {
        if (page.isConnected) { reindex(); open('terms', id); }
      });
    }
  };
  reindex();
  show();
}

const dimensions = {
  wfm: {
    signal_representation:'信号表征与输入', backbone_and_scale:'骨干算子与规模',
    pretraining_or_prior:'预训练与先验', claimed_generalization_vs_reality:'泛化声明与实证边界',
    pilot_and_metric_notes:'导频与指标口径', realtime_deployability:'实时性与部署',
    fatal_achilles_heel:'核心软肋', what_to_borrow:'可迁移的方法',
  },
  ntn: {
    orbit_and_band:'轨道与频段', doppler_and_position_error:'多普勒与定位误差',
    standard_compatibility:'标准兼容性', compute_and_latency:'复杂度与时延', fatal_achilles_heel:'核心软肋',
  },
  isac: {
    synchronization_and_duplex:'同步与双工假设', pilots_and_data:'导频与数据辅助',
    crb_and_nuisance:'CRB 与冗余参数', mobility_and_beyond_cp:'高移动与超循环前缀',
    compute_and_latency:'复杂度与时延', fatal_achilles_heel:'核心软肋',
  },
};

function evidence(ctx, rows) {
  return `<div class="col-evidence">${rows.map(({doc_id:id, page, finding}) => {
    const doc = ctx.byId[id];
    return `<button data-evidence data-doc="${ctx.esc(id)}" data-jump="${page}" title="${ctx.esc(doc.title_en)}">
      <span class="col-link">${ctx.esc(doc.title_zh)} · p.${page} ${ctx.icon('arrow-up-right', 14)}</span>
      <span>${ctx.rich(finding)}</span></button>`;
  }).join('')}</div>`;
}

function matrix(content, ctx, key) {
  const {esc, icon, compass, rich} = ctx;
  const wfm = key === 'wfm';
  const rows = wfm ? compass.wfm_ai_rx_matrix : compass.ntn_isac_matrices[key];
  const fields = Object.entries(dimensions[key]);
  const title = wfm ? '团队与代表作' : '问题与物理体制';
  content.innerHTML = `<div class="col-tools col-matrix-tools">
    ${wfm ? `<span class="col-matrix-label">${icon('layers', 16)}${rows.length} 个团队 · ${fields.length} 项维度</span>` :
      `<div class="col-switch">${['ntn','isac'].map(k => `<button data-physical="${k}" aria-pressed="${k === key}">${k === 'ntn' ? 'NTN 同步与接入' : 'ISAC 感知与跟踪'}</button>`).join('')}</div>`}
    <label class="col-focus">高亮维度<select data-focus><option value="">全部维度</option>
      ${fields.map(([field,label]) => `<option value="${field}">${label}</option>`).join('')}</select></label>
    <div class="col-arrows">
      <button class="col-icon" aria-label="向左滚动一列" data-move="-1">${icon('chevron-left')}</button>
      <button class="col-icon" aria-label="向右滚动一列" data-move="1">${icon('chevron-right')}</button>
    </div>
  </div>
  <div class="col-matrix" tabindex="0" role="region" aria-label="${title}横向对比">
    <table><thead><tr><th scope="col">${title}</th>${fields.map(([field, label]) =>
      `<th scope="col" data-col="${field}"><button data-highlight="${field}">${label}${icon('eye',14)}</button></th>`).join('')}</tr></thead>
    <tbody>${rows.map((row, index) => {
      const id = row.team_id || row.id;
      const [name, subtitle] = wfm ? row.team_name.split('｜') : [row.title, row.category];
      const papers = wfm ? row.representative_papers : row.papers;
      return `<tr>
        <th scope="row"><div class="col-meta">${count(index+1)}<span>·</span>${papers.length} 篇</div>
          <h3>${esc(name)}</h3><div class="col-matrix-group">${esc(subtitle)}</div>
          <button data-detail="${id}" class="col-link" aria-controls="detail-${id}" aria-expanded="false">
            ${wfm ? '团队详情' : '体制详情'} · ${row.evidence.length} 条证据 ${icon('chevron-down', 14)}
          </button>
        </th>
        ${fields.map(([field]) => `<td data-col="${field}">${rich(row[field])}</td>`).join('')}
      </tr>
      <tr class="col-matrix-expanded" id="detail-${id}" hidden><td colspan="${fields.length + 1}">
        <div class="col-inside">
          <div class="col-brief">
            <h2>${esc(name)}</h2><div class="col-docs">${docLinks(ctx,papers)}</div>
          </div>
          <dl class="col-facts">${fields.map(([field, label]) => `<div><dt>${label}</dt><dd>${rich(row[field])}</dd></div>`).join('')}</dl>
          <h3>原文证据</h3>${evidence(ctx,row.evidence)}
        </div>
      </td></tr>`;
    }).join('')}</tbody></table>
  </div>`;
  const grid = content.querySelector('.col-matrix');
  const select = content.querySelector('[data-focus]');
  const frozen = grid.querySelector('thead th');
  const arrows = content.querySelectorAll('[data-move]');
  const boundaries = () => {
    arrows[0].disabled = grid.scrollLeft < 1;
    arrows[1].disabled = grid.scrollLeft + grid.clientWidth >= grid.scrollWidth - 1;
  };
  grid.onscroll = boundaries;
  boundaries();
  const resize = new ResizeObserver(boundaries);
  resize.observe(grid);
  function focus(field) {
    select.value = field;
    for (const cell of grid.querySelectorAll('[data-col]')) cell.classList.toggle('is-focus', cell.dataset.col === field);
    const target = grid.querySelector('th.is-focus');
    grid.scrollLeft = target ? target.offsetLeft - frozen.offsetWidth : 0;
  }
  select.onchange = () => focus(select.value);
  content.querySelectorAll('[data-highlight]').forEach(b => {
    b.onclick = () => focus(select.value === b.dataset.highlight ? '' : b.dataset.highlight);
  });
  arrows.forEach(b => { b.onclick = () => {
    grid.scrollBy({left: Number(b.dataset.move) * grid.querySelector('thead [data-col]').offsetWidth, behavior:'smooth'});
  }; });
  grid.querySelectorAll('[data-detail]').forEach(b => {
    b.onclick = () => {
      const row = b.closest('tr');
      const detail = row.nextElementSibling;
      detail.hidden = !detail.hidden;
      b.setAttribute('aria-expanded', String(!detail.hidden));
      row.classList.toggle('is-open', !detail.hidden);
      if (!detail.hidden) {
        grid.scrollLeft = 0;
        grid.scrollTop = detail.offsetTop - frozen.offsetHeight - Math.min(row.offsetHeight, 90);
      }
    };
  });
  return () => resize.disconnect();
}

function pitfalls(ctx) {
  const {esc, rich, icon} = ctx;
  return `<div class="col-pitfalls">${ctx.compass.pitfall_checklist.map((pit, i) => `
    <article class="col-pitfall">
      <div class="col-section-title"><span>${count(i+1)}</span><h2>${esc(pit.title)}</h2></div>
      <div class="col-alert"><h3>${icon('alert',15)}红旗信号</h3><p>${rich(pit.red_flag)}</p></div>
      <div class="col-test"><h3>${icon('check',16)}核查方法</h3><p>${rich(pit.verification)}</p></div>
      <div class="col-links">${termLinks(ctx,pit.related_terms)}</div>
      <details><summary>${icon('book', 15)}案例与原文证据 · ${pit.evidence.length} ${icon('chevron-down',15)}</summary>
        ${evidence(ctx,pit.evidence)}</details>
    </article>`).join('')}</div>`;
}

function topics(ctx) {
  const {esc, rich, icon, state} = ctx;
  const tracks = Object.fromEntries(ctx.roadmap.tracks.map(t => [t.id, t]));
  const bridgeLink = ids => {
    // Select the most specific cross-domain preset shared by this topic's tracks.
    const active = i => ids.includes(ctx.roadmap.tracks[i].id);
    const bridge = ctx.lineage_map.bridges.findLast(b =>
      b.id === 'standards' ? active(0) : b.tracks.every(active));
    return bridge ? `<a class="chip" data-lineage-compass="${bridge.id}" href="#/roadmap?view=graph&amp;bridge=${bridge.id}">${icon('map',14)}桥梁图谱 · ${esc(bridge.title)} ${icon('arrow-up-right',13)}</a>` : '';
  };
  return `<div class="col-topics">
    <aside class="col-topic-menu"><h3>选题索引</h3>${ctx.compass.phd_topic_sandbox.map((t, i) =>
      `<button data-topic-target="${t.topic_id}"><span>${count(i+1)}</span>${esc(t.title)}</button>`).join('')}</aside>
    <div class="col-topic-stack">${ctx.compass.phd_topic_sandbox.map((t, i) => `
      <article class="col-topic" data-topic="${t.topic_id}">
        <div class="col-links">
          ${t.cross_tracks.map(id => `<span class="col-track ${tracks[id].color_semantic}" title="${esc(tracks[id].title)}">${esc(tracks[id].code)}</span>`).join('')}
          ${bridgeLink(t.cross_tracks)}
          <a class="btn" data-write-topic href="#/library?tab=writing&mode=zh_to_en&genre=abstract&topic=${encodeURIComponent(t.topic_id)}">${icon('pen',14)}起草英文 Abstract / 引言</a>
        </div>
        <div class="col-section-title"><span>${count(i+1)}</span><h2>${esc(t.title)}</h2></div>
        <h3>文献缺口与物理约束</h3><p>${rich(t.pain_point_and_gap)}</p>
        <h3>数学模型与架构构想</h3><p>${rich(t.core_formulation_idea)}</p>
        <h3>实验平台</h3><p>${rich(t.recommended_platform)}</p>
        <h3>基线与灵感文献</h3><div class="col-docs">${docLinks(ctx,t.anchor_papers)}</div>
        <details><summary>${icon('book',15)}原文证据 · ${t.evidence.length} ${icon('chevron-down',15)}</summary>${evidence(ctx,t.evidence)}</details>
        <h3>审稿质疑与验证设计</h3>
        ${t.reviewer_attack_and_defense.map(pair => `<div class="col-review"><strong>${rich(pair.attack)}</strong><p>${rich(pair.defense)}</p></div>`).join('')}
        <h3>三个月验证计划与风险</h3><p>${rich(t.risk_and_feasibility)}</p>
        <label class="col-note">${icon('pen',16)}我的选题灵感
          <textarea data-topic-note="${t.topic_id}" rows="4" placeholder="记下可检验的假设、对照组或下一步实验…">${esc(state.topics[t.topic_id] || '')}</textarea>
        </label>
      </article>`).join('')}</div></div>`;
}

export function compass(root, ctx, params = {}) {
  if(ctx.pack.scope && !ctx.compass.wfm_ai_rx_matrix.length){
    const {esc,pack,catalog,guides}=ctx;
    root.innerHTML=`<div class="page subject-page"><div class="eyebrow">RESEARCH COMPASS</div><h1>研究方向与问题</h1>
      <p>${esc(pack.subtitle)}</p>${Object.entries(pack.domains).map(([key,title])=>`<section><h2>${esc(title)}</h2>
      ${catalog.filter(d=>d.domain===key).map(d=>`<article><a href="#/reader?id=${d.id}">${esc(d.title_zh)} ↗</a><p>${esc(guides[d.id].one_liner)}</p></article>`).join('')}</section>`).join('')}
      <a class="btn primary" href="#/library?tab=atlas&mode=matrix">横向对比矩阵 →</a></div>`;
    return;
  }
  let tab = params.id ? 'topics' : params.tab || 'wfm';
  let physical = params.physical === 'isac' ? 'isac' : 'ntn';
  const {page, content} = shell(root, ctx, '科研方向把控台', '',
    `<a class="btn" data-lineage-compass="1a-1b" href="#/roadmap?view=graph&amp;bridge=1a-1b">${ctx.icon('map',15)}跨方向桥梁图谱 ${ctx.icon('arrow-up-right',14)}</a>
     <a class="btn" href="#/library?tab=atlas">${ctx.icon('grid',15)}仿真与公式图鉴 ${ctx.icon('arrow-up-right',14)}</a>`,
    {wfm:'WFM 与 AI 接收机', physical:'NTN 与 ISAC 体制', pitfalls:'审稿排雷清单', topics:'博士选题沙盘'}, tab);
  let cleanup;
  function jump(id) {
    const article = [...content.querySelectorAll('[data-topic]')].find(a => a.dataset.topic === id);
    if (article) article.scrollIntoView({block:'start'});
  }
  function render() {
    cleanup?.();
    cleanup = undefined;
    selectTab(page, tab);
    root.scrollTop = 0;
    if (tab === 'topics') {
      content.innerHTML = topics(ctx);
      for (const area of content.querySelectorAll('[data-topic-note]')) {
        area.oninput = () => { ctx.state.topics[area.dataset.topicNote] = area.value; ctx.save(); };
      }
      const buttons = [...content.querySelectorAll('[data-topic-target]')];
      const articles = [...content.querySelectorAll('[data-topic]')];
      const highlight = () => {
        const top = root.getBoundingClientRect().top + 140;
        const current = articles.findIndex(a => a.getBoundingClientRect().bottom > top);
        buttons.forEach((b,i) => b.setAttribute('aria-current', i === current ? 'location' : 'false'));
      };
      root.addEventListener('scroll', highlight, {passive:true});
      highlight();
      cleanup = () => root.removeEventListener('scroll', highlight);
    } else if (tab === 'pitfalls') content.innerHTML = pitfalls(ctx);
    else cleanup = matrix(content, ctx, tab === 'physical' ? physical : 'wfm');
  }
  page.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.view) { tab = b.dataset.view; render(); }
    else if (b.dataset.physical) { physical = b.dataset.physical; render(); }
    else if (b.dataset.topicTarget) jump(b.dataset.topicTarget);
  };
  render();
  if (params.id) jump(params.id);
  return () => cleanup?.();
}

function report(ctx, docs, selected) {
  const lines = ['# 组会研读简报', '', `${new Date().toLocaleDateString('zh-CN')} · 共 ${docs.length} 份文献`,
    '', `筛选范围　${selected.join(' · ') || '全部文献'}`, ''];
  for (const [i, d] of docs.entries()) {
    const g = ctx.guides[d.id];
    const s = ctx.state.docs[d.id] || {};
    lines.push(`## ${i+1}. ${d.title_zh}`, '', `**${d.title_en}**`, '',
      `${d.authors.join(', ')}. ${d.venue}, ${d.year}. ${d.doi_or_arxiv || d.standard_id || ''}`, '',
      `${ctx.pack.domains[d.domain]} · ${d.team_label} · ${tiers[g.tier]} · ${statuses[s.status || 'unread']}`,
      '', '### 研究定位', '', g.one_liner, '', '### 关键假设与适用边界', '');
    for (const [label,key] of [['同步','synchronization'],['信道与导频','channel_and_pilots'],
      ['信噪比与先验','snr_and_priors'],['算力与时延','compute_and_latency']]) {
      lines.push(`- **${label}**　${g.assumption_radar[key]}`);
    }
    lines.push('', '### 核心盲区', '', ...g.assumption_radar.fatal_blind_spots.map(s => '- ' + s),
      '', '### 个人笔记', '', s.tags?.length ? `标签　${s.tags.join('、')}\n` : '', s.note?.trim() || '尚未记录。', '',
      ...reportEvidence(ctx,d.id));
  }
  ctx.download(`组会研读简报-${docs.length}篇.md`, lines.join('\n'));
}

function backup(ctx) {
  ctx.download(`知频研读备份-${new Date().toISOString().slice(0,10)}.json`,
    JSON.stringify({state:ctx.state, custom:ctx.custom}, null, 2));
}

async function importBackup(ctx, file) {
  if (!file) return;
  const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
  try {
    const {state, custom} = JSON.parse(await file.text());
    if (!isObject(state) || !isObject(state.docs) || !isObject(state.topics) ||
        !isObject(state.prefs) || !Array.isArray(custom) ||
        ('boards' in state && !Array.isArray(state.boards)) ||
        Object.values(state.docs).some(d=>!isObject(d)||('highlights' in d&&!Array.isArray(d.highlights))))
      throw new Error('请选择本工作台导出的完整 JSON 备份。');
    const summary = (s, terms) => {
      const papers = Object.values(s.docs);
      const notes = papers.filter(p => p?.note?.trim()).length;
      const ideas = Object.values(s.topics).filter(n => n?.trim()).length;
      const highlights = papers.reduce((n,d)=>n+(d.highlights?.length || 0),0);
      const boards = s.boards || [];
      const pins = boards.reduce((n,b)=>n+(Array.isArray(b?.items)?b.items.length:0),0);
      return `${papers.length} 条文献记录，${notes} 份笔记，${highlights} 条高亮，${boards.length} 个专题（${pins} 条证据），${ideas} 条选题灵感，${terms.length} 个自定义术语`;
    };
    const modal = ctx.modal('导入研读备份', `<div class="col-restore">
      <p>导入将覆盖本地的阅读进度、笔记、高亮与批注、专题及眉批、收藏、标签、选题灵感、自定义术语和偏好设置。旧版备份可能不含高亮或专题，请先核对数量。</p>
      <dl><dt>当前数据</dt><dd>${summary(ctx.state,ctx.custom)}</dd>
      <dt>备份文件 · ${ctx.esc(file.name)}</dt><dd>${summary(state,custom)}</dd></dl>
      <div role="alert" class="col-error"></div>
      <div class="col-actions"><button class="btn" data-save-old>备份当前数据</button>
        <button class="btn" data-cancel>取消</button><button class="btn primary" data-confirm-restore>确认覆盖并导入</button>
      </div></div>`);
    modal.querySelector('[data-save-old]').onclick = () => backup(ctx);
    modal.querySelector('[data-cancel]').onclick = () => ctx.closeModal();
    const submit = modal.querySelector('[data-confirm-restore]');
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await ctx.flushNotes();
        if (!submit.isConnected) return;
        await ctx.restore({state, custom});
        if (submit.isConnected) ctx.closeModal();
        ctx.toast('备份已导入');
      } catch (err) {
        modal.querySelector('[role="alert"]').textContent = err.message;
        submit.disabled = false;
      }
    };
  } catch (err) {
    ctx.toast(err instanceof SyntaxError ? 'JSON 解析失败，请核对备份文件。' : err.message);
  }
}

function paper(ctx, d, card) {
  const {esc,icon} = ctx;
  const g = ctx.guides[d.id];
  const s = ctx.state.docs[d.id] || {};
  const status = s.status || 'unread';
  const tags = (s.tags || []).map(tag => `<span class="col-user-tag">${esc(tag)}</span>`).join('');
  return `<article class="col-paper" data-paper="${d.id}">
    <div class="col-paper-domain"><span class="col-domain ${d.domain}">${esc(ctx.pack.domains[d.domain])}</span>
      <span class="col-meta">${d.year}</span></div>
    <div class="col-paper-main">
      <h3><button data-doc="${d.id}" title="${esc(d.title_en)}">${esc(d.title_zh)}</button></h3>
      <div class="col-en">${esc(d.title_en)}</div>
      ${card ? `<p>${esc(g.one_liner)}</p>` : ''}
      <div class="col-links">${tags}</div>
    </div>
    <div class="col-attribution">
      <span title="${esc(d.authors.join(' · '))}">${esc(d.first_author)}${d.authors.length > 1 ? ' 等' : ''}</span>
      <span title="${esc(d.venue)}">${esc(d.venue)}</span>
    </div>
    <div class="col-paper-meta"><span>${tiers[g.tier]}</span><span>${difficulties[g.difficulty]}</span>
      <span>${icon('clock',13)}${g.reading_time_min} 分钟</span></div>
    <div class="col-paper-actions">
      <span class="col-status ${status}">${statuses[status]}</span>
      ${card ? `<span class="col-pub">${publications[d.pub_status]}</span>` : ''}
      ${compareButton(ctx,d.id)}
      <button class="col-icon" data-note="${d.id}" aria-label="打开笔记" title="打开笔记" data-written="${!!s.note?.trim()}">${icon('pen',15)}</button>
      <button class="col-icon" data-fav="${d.id}" aria-label="收藏文献" title="${s.favorite ? '取消收藏' : '收藏'}" aria-pressed="${!!s.favorite}">${icon('star',16)}</button>
    </div>
  </article>`;
}

function assets(ctx) {
  const {state, esc, icon} = ctx;
  const notes = Object.keys(state.docs).filter(id=>state.docs[id].note?.trim()).map(ctx.paper);
  const ideas = ctx.compass.phd_topic_sandbox.filter(t => state.topics[t.topic_id]?.trim());
  function list(items, heading, attr, id, title, text, hint) {
    return `<section><h2>${heading} <span class="col-id">${items.length}</span></h2>
      ${items.map(t => `<article class="col-asset">
        <h3><button ${attr}="${id(t)}">${esc(title(t))}${icon('arrow-up-right',15)}</button></h3>
        <div class="col-asset-text">${ctx.markdown(text(t), {highlight:false})}</div>
      </article>`).join('') || empty(icon, hint)}</section>`;
  }
  return `<div class="col-assets">${list(notes, '文献笔记','data-note',d=>d.id,d=>d.title_zh,d=>state.docs[d.id].note,'在精读页记录的笔记会汇总到这里')}
    ${list(ideas, '选题灵感','data-idea',t=>t.topic_id,t=>t.title,t=>state.topics[t.topic_id],'在选题沙盘记录的灵感会汇总到这里')}
    ${evidenceAssets(ctx)}</div>`;
}

export function library(root, ctx, params = {}) {
  const domains=ctx.pack.domains;
  const {catalog, guides, esc, icon, state} = ctx;
  let release;
  let tab = ['assets','pinboard','atlas','bilingual','figures','writing'].includes(params.tab) ? params.tab : 'all';
  let mode = 'cards';
  const all = arr => Object.fromEntries(unique(arr).map(x => [x,x]));
  const subtrack = Object.fromEntries(catalog.map(d => [d.subtrack,d.group_label]));
  if(!ctx.pack.scope) Object.assign(subtrack, {wfm_world_model:'WFM 与世界模型',ai_rx_foundation:'AI 接收机基石', '3gpp_tr':'3GPP TR', '3gpp_ts':'3GPP TS'});
  const options = {
    domain:['领域', domains, d=>d.domain], subtrack:['子轨', subtrack, d=>d.subtrack],
    team:['团队',all(catalog.map(d=>d.team_label)),d=>d.team_label],
    tier:['精读分级',tiers,d=>guides[d.id].tier], difficulty:['难度',difficulties,d=>guides[d.id].difficulty],
    status:['阅读状态',statuses,d=>state.docs[d.id]?.status || 'unread'],
    tag:['个人标签',all([...ctx.tags,...catalog.flatMap(d=>state.docs[d.id]?.tags || [])]),d=>state.docs[d.id]?.tags || []],
  };
  const rank = (obj, key) => Object.keys(obj).indexOf(key);
  const sort = {
    catalog:['默认顺序'], newest:['年份从新到旧',(a,b)=>b.year-a.year], oldest:['年份从旧到新',(a,b)=>a.year-b.year],
    tier:['必读优先',(a,b)=>rank(tiers,guides[a.id].tier)-rank(tiers,guides[b.id].tier)],
    difficulty:['难度从低到高',(a,b)=>rank(difficulties,guides[a.id].difficulty)-rank(difficulties,guides[b.id].difficulty)],
    time:['用时从短到长',(a,b)=>guides[a.id].reading_time_min-guides[b.id].reading_time_min],
    title:['英文题名字顺',(a,b)=>a.title_en.localeCompare(b.title_en)],
  };
  let filters = Object.fromEntries(Object.keys(options).map(k=>[k, Object.hasOwn(options[k][1],params[k]) ? params[k] : '']));
  let query = params.q || '', order = 'catalog', favorites = false, docs = [];
  const index = Object.fromEntries(catalog.map(d => [d.id,norm([d.id,d.title_en,d.title_zh,d.authors.join(' '),d.team_label,d.group_label,
    d.venue,d.year,d.doi_or_arxiv,guides[d.id].one_liner,...guides[d.id].tags,state.docs[d.id]?.note,
    ...(state.docs[d.id]?.highlights || []).flatMap(h=>[h.quote,h.comment])].join('|'))]));
  const {page,content,extra} = shell(root,ctx,'全景文献库',catalog.length,
    `<button class="btn" data-wizard>${icon('layers',15)}客制化建库</button>
    <button class="btn" data-backup>${icon('download',15)}备份</button>
    <button class="btn" data-import>${icon('upload',15)}导入</button>
    <input type="file" id="restore-data" accept=".json,application/json" hidden>
    <button class="btn primary" data-export-report>${icon('file',16)}导出组会简报</button>`,
    {all:'全部文献',figures:'顶刊配图画廊',writing:'IEEE 英文精写台',bilingual:'双语精译书架',atlas:'仿真与公式图鉴',pinboard:'专题剪贴板',assets:'个人资产'},tab);
  page.querySelector('[data-wizard]').onclick=()=>packWizard(ctx);
  if(params.wizard==='1')packWizard(ctx);
  const exportButton = page.querySelector('[data-export-report]');
  const filterLabels = () => [query && `关键词「${query}」`,favorites && '仅收藏',
    ...Object.entries(filters).filter(([,v])=>v).map(([k,v])=>options[k][1][v])].filter(Boolean);
  function results() {
    const needle = norm(query);
    docs = catalog.filter(d => (!favorites || state.docs[d.id]?.favorite) && index[d.id].includes(needle)
      && Object.entries(filters).every(([key,value])=>{
        if (!value) return true;
        const got = options[key][2](d);
        return Array.isArray(got) ? got.includes(value) : got === value;
      }));
    if (sort[order][1]) docs.sort(sort[order][1]);
    content.querySelector('.col-count').textContent = `${docs.length} / ${catalog.length} 份`;
    exportButton.disabled = !docs.length;
    exportButton.title = `按当前筛选顺序导出 ${docs.length} 份文献与笔记`;
    const dest = content.querySelector('.col-results');
    dest.innerHTML = docs.length ? `<div class="col-papers col-${mode}">
      ${mode === 'table' ? '<div class="col-paper-heading"><span>领域与年份</span><span>中英文题名</span><span>作者与出处</span><span>研读要求</span><span>阅读状态</span></div>' : ''}
      ${docs.map(d=>paper(ctx,d,mode === 'cards')).join('')}</div>` :
      empty(icon,'当前组合没有匹配的文献','<button class="col-link" data-reset>清除筛选</button>');
  }
  function render() {
    selectTab(page,tab);
    exportButton.hidden = tab !== 'all';
    extra.innerHTML = tab === 'all' ? modes(ctx,mode) : '';
    if (tab === 'figures' || tab === 'writing') {
      const writing=tab==='writing';
      page.classList.add(writing?'writing-page':'gallery-page');
      const css=document.createElement('link');
      css.rel='stylesheet'; css.href=writing?'/web/writing.css':'/web/figure_gallery.css';
      const styles=new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=reject});
      document.head.append(css);
      let dispose;
      release=()=>{dispose?.();css.remove()};
      content.innerHTML=writing?'<p class="boot">正在载入精写台…</p>':'<p class="boot">正在载入配图索引…</p>';
      const resources=writing?[import('./writing.js'),ctx.get('/api/writing/studio'),ctx.get('/api/writing/drafts')]:
        [import('./figure_gallery.js'),ctx.get('/api/figure-gallery')];
      Promise.all([...resources,styles]).then(([mod,data,drafts])=>{
        if(content.isConnected)dispose=writing?mod.writing(content,ctx,data,params,drafts.drafts,domains):mod.gallery(content,ctx,data,params);
      }).catch(err=>{
        if(!content.isConnected)return;
        content.innerHTML='<p class="boot">内容暂时不可用。<button class="btn">重新加载</button></p>';
        content.querySelector('button').onclick=()=>ctx.go('library',params);
        console.error(err);
      });
      return;
    }
    if (tab === 'bilingual') { release=shelf(content,ctx); return; }
    if (tab === 'pinboard') { pinboard(content,ctx,params); return; }
    if (tab === 'atlas') { atlasView(content,ctx,params,domains); return; }
    if (tab === 'assets') { content.innerHTML = assets(ctx); return; }
    content.innerHTML = `<div class="col-tools">
      ${searchBox(ctx,'library-search','搜索标题、作者、团队、DOI 或笔记',query)}
      <button class="col-only-fav" data-favorites aria-pressed="${favorites}">${icon('star',15)}仅收藏</button>
      <span class="col-count" aria-live="polite"></span>
      <select data-filter="sort" aria-label="排序">${Object.entries(sort).map(([key,[label]]) =>
        `<option value="${key}"${key===order?' selected':''}>${label}</option>`).join('')}</select>
    </div>
    <div class="col-filters">${Object.entries(options).map(([key,[title,choices]])=>`
      <select data-filter="${key}" aria-label="${title}" class="${filters[key]?'is-filtered':''}">
        <option value="">全部${title}</option>
        ${Object.entries(choices).map(([val,label]) => `<option value="${esc(val)}"${filters[key]===val?' selected':''}>${esc(label)}</option>`).join('')}
      </select>`).join('')}
      <button class="col-link" data-reset>${icon('rotate',14)}重置</button>
    </div><div class="mx-basket" aria-live="polite">${basketBar(ctx)}</div><div class="col-results"></div>`;
    content.querySelector('#library-search').oninput = e => { query = e.target.value; results(); };
    content.querySelectorAll('[data-filter]').forEach(select => {
      select.onchange = () => {
        const key = select.dataset.filter;
        if (key === 'sort') order = select.value;
        else { filters[key] = select.value; select.classList.toggle('is-filtered', !!select.value); }
        results();
      };
    });
    results();
  }
  const fileInput = page.querySelector('#restore-data');
  fileInput.onchange = () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (file) importBackup(ctx,file);
  };
  page.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    const data = b.dataset;
    if (data.view) {
      if (data.view === tab) return;
      if ([data.view,tab].some(v=>['pinboard','atlas','bilingual','figures','writing'].includes(v))) return ctx.go('library',{tab:data.view});
      tab = data.view;
      const query = new URLSearchParams(location.hash.split('?')[1]);
      if (tab === 'all') query.delete('tab'); else query.set('tab',tab);
      history.pushState(null,'','#/library'+(query.size?'?'+query:''));
      render();
    }
    else if (data.basket || 'clearBasket' in data) toggleBasket(ctx,content,data.basket);
    else if (data.assetHl) ctx.go('reader',{id:data.assetDoc,hl:data.assetHl});
    else if (data.assetBoard) ctx.go('library',{tab:'pinboard',board:data.assetBoard});
    else if (data.mode) { mode = data.mode; render(); }
    else if ('reset' in data) { filters = {}; favorites = false; order = 'catalog'; query = ''; render(); }
    else if ('favorites' in data) { favorites = !favorites; b.setAttribute('aria-pressed',favorites); results(); }
    else if (data.fav) {
      const s = ctx.docState(data.fav);
      s.favorite = !s.favorite;
      ctx.save();
      if (favorites) results();
      else { b.setAttribute('aria-pressed',s.favorite); b.title = s.favorite ? '取消收藏' : '收藏'; }
    } else if (data.note) ctx.go('reader',{id:data.note,tab:'notes'});
    else if (data.idea) ctx.go('compass',{tab:'topics',id:data.idea});
    else if ('exportReport' in data) report(ctx,docs,filterLabels());
    else if ('backup' in data) backup(ctx);
    else if ('import' in data) fileInput.click();
  };
  render();
  return release;
}


async function packWizard(ctx) {
  let presets;
  try { presets=await ctx.get('/api/pack-presets') }
  catch { ctx.toast('暂时无法读取建库预设，请检查本地服务。'); return }
  let preset=Object.hasOwn(presets,ctx.pack.preset)?ctx.pack.preset:'ee_general';
  const body=ctx.modal('客制化建库',`
    <div class="kit-intro"><span class="eyebrow">EE GRADUATE WORKBENCH · 电子电气研读建库</span>
      <h2>为你的课题建一座论文库</h2>
      <p>从 IEEEtran 双栏对读、公式推导到组会对比，按研究方向维护课题组文献。</p></div>
    <section><b>01</b><div><h3>按研究方向批量建库</h3>
      <p>把 PDF 按方向放进 <code>papers/</code> 的一级子文件夹。首次运行 <code>start.bat</code> 或 <code>./start.sh</code> 默认采用通用 EE 预设。</p>
      <div class="kit-options" role="group" aria-label="EE 专业方向">${Object.entries(presets).map(([k,p])=>
        `<button data-kit-preset="${ctx.esc(k)}">${ctx.esc(p.label)}</button>`).join('')}</div>
      <div class="kit-summary" aria-live="polite"></div>
      <label>工作台名称 <input value="我的课题工作台" maxlength="32"></label>
      <div class="kit-code"><code></code><button class="btn" data-copy-pack>复制命令</button></div>
      <p>将 Zotero、IEEE Xplore 或知网导出的 .bib / .ris 与 PDF 一同放入 papers/，建库时自动配对题录。</p>
      <small>自选预设或名称时，先在项目目录执行上方命令，再启动工作台。已有数据包不会被覆盖。</small></div></section>
    <section><b>02</b><div class="kit-next"><div><h3>先读一篇新论文</h3>
      <p>拖入单篇 PDF，或用 arXiv 编号拉取 LaTeX 源码与原版 PDF。</p></div>
      <button class="btn" data-kit-shelf>双语精译书架 →</button></div></section>
    <section><b>03</b><div class="kit-next"><div><h3>按需接入科研引擎</h3>
      <p>使用个人 DeepSeek API Key 或已登录的本机 Harness，也可导出任务包交给 Codex 或 Claude Code。普通阅读无需配置。</p></div>
      <button class="btn primary" data-kit-engine>科研引擎设置</button></div></section>`,'kit-dialog');
  const input=body.querySelector('input'),cmd=body.querySelector('.kit-code code');
  input.oninput=()=>{
    const name=input.value.replace(/[^\p{L}\p{N} ._-]/gu,'').trim()||'我的课题工作台';
    cmd.textContent=`python scripts/manage_pack.py init --preset ${preset} --papers-dir ./papers --out ./my_pack --name "${name}"`;
  };
  const buttons=body.querySelectorAll('[data-kit-preset]');
  function choose(key){
    preset=key;
    buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kitPreset===key)));
    const p=presets[key];
    body.querySelector('.kit-summary').innerHTML=`
      <span>目录示例</span><div>${p.folders.map(f=>`<code>papers/${ctx.esc(f)}/</code>`).join('')}</div>
      <span>期刊雷达</span><div>IEEE　${ctx.esc(p.journals.join(' · '))}</div>
      <span>arXiv</span><div>${ctx.esc(p.categories.join('　'))}</div>`;
    input.oninput();
  }
  buttons.forEach(b=>b.onclick=()=>choose(b.dataset.kitPreset));
  choose(preset);
  body.querySelector('[data-copy-pack]').onclick=()=>ctx.copy(cmd.textContent);
  body.querySelector('[data-kit-shelf]').onclick=()=>{ctx.closeModal();ctx.go('library',{tab:'bilingual'})};
  body.querySelector('[data-kit-engine]').onclick=()=>config(ctx);
}
