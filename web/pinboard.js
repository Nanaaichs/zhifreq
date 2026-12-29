// Evidence is kept in reading state. A text pin resolves its live highlight at render/export time.
import {boardDocs,capstoneStyles,matrixURL} from './compare_tools.js'
const templates = [
  '各家复数 CSI 归一化与防泄漏做法',
  '低轨大频偏与定时同步假设对比',
  'WFM 预训练目标与消融证据',
];
const colorNames = {amber:'重点核心', rose:'存疑排雷', teal:'方法借鉴'};
const kindNames = {text:'正文摘录', figure:'论文原图', equation:'核心公式'};
const serial = i => String(i+1).padStart(2,'0');
const lookup = (ctx, item) => ctx.state.docs[item.doc_id]?.highlights?.find(h => h.id === item.highlight_id);
const goBoard = (ctx, board) => ctx.go('library', {tab:'pinboard', board:board?.id});

// Keep this in sync with server.py UNSAFE_EVIDENCE. All displayed user text is escaped separately.
export function safeEvidence(value) {
  return !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|<\s*\/?\s*(?:script|iframe|object|embed|svg|math|img|style|link|base|meta|form|video|audio)\b|<[^<>]*\son[a-z]+\s*=|\b(?:javascript|vbscript)\s*:|\b(?:file|data)\s*:\s*(?:[\\/,]|;base64,|[a-z]+\/)|\\(?:href|url|includegraphics|input|html\w+|def|gdef|newcommand|renewcommand)\b/i.test(value);
}

// Truncate only between math runs, never inside a TeX expression.
export function quoteHTML({esc,math}, quote, limit=Infinity) {
  let html='', used=0;
  for (const [i,part] of quote.split(/(\$[^$\n]+\$)/g).entries()) {
    if (used>=limit) return html+'…';
    html+=i%2 ? math(part.slice(1,-1)) : esc(part.slice(0,limit-used));
    used+=part.length;
    if (used>limit && !(i%2)) return html+'…';
  }
  return html;
}

function highlightText(ctx, h) {
  return `<mark class="pb-quote hl-${h.color}">${quoteHTML(ctx,h.quote)}</mark>`;
}

function takeBack(ctx, item) {
  if(item.kind==='figure'&&item.section?.startsWith('顶刊配图画廊'))
    return ctx.go('library',{tab:'figures',fig:item.doc_id+'__'+item.fig_path.split('/').pop().slice(0,-4)})
  if(item.block_id)return ctx.go('reader',{id:item.doc_id,mode:'bilingual',bid:item.block_id});
  const anchor = item.kind === 'text' ? {hl:item.highlight_id} :
    item.atlas_index != null ? {page:item.page} :
    item.guide_index != null ? {eq:item.guide_index} : {block:item.block};
  ctx.go('reader', {id:item.doc_id, ...anchor});
}

// Keep the exported Markdown readable in a text editor. The local image URLs work while the server runs.
const plain = s => s.replace(/([\\*_[\]`])/g,'\\$1').replaceAll('<','&lt;').replaceAll('>','&gt;');
const comment = (label, text) => text?.trim() ? [`**${label}**　${plain(text.trim()).replaceAll('\n','  \n')}`, ''] : [];
function excerpt(h) {
  return ['> ' + h.quote.replaceAll('\n','\n> '), '', ...comment('行内批注',h.comment)];
}

function material(ctx,item) {
  if (item.kind === 'text') return excerpt(lookup(ctx,item));
  if (item.kind === 'figure') {
    return [`![${plain(item.caption)}](${location.origin}${item.fig_path})`, '', item.caption, ''];
  }
  return [item.label, '', '$$', item.latex, '$$', ''];
}

function exportBoard(ctx, board) {
  const docs = [...new Set(board.items.map(item=>item.doc_id))];
  const lines = ['# '+plain(board.title), '', ...comment('专题导语',board.intro),
    `${docs.length} 份文献 · ${board.items.length} 条证据`, '', '## 专题证据', ''];
  for (const [i,item] of board.items.entries()) {
    const d = ctx.paper(item.doc_id);
    const tag = item.kind === 'text' ? ' · ' + colorNames[lookup(ctx,item).color] : '';
    lines.push(`### ${serial(i)} · ${kindNames[item.kind]}${tag}`, '',
      `[${docs.indexOf(item.doc_id)+1}] ${d.title_zh} · ${item.section} · p.${item.page}`, '',
      ...material(ctx,item), ...comment('跨文对比眉批',item.remark));
  }
  lines.push('## 引用题录', '');
  docs.forEach((id,i)=>{
    const d = ctx.paper(id);
    lines.push(`[${i+1}] **${d.title_zh}**`,'',d.title_en,'',
      `${d.authors.join(', ')}. ${d.venue}, ${d.year}. ${d.doi_or_arxiv || d.standard_id || ''}`,'',
      `${d.team_label} · \`${id}\``,'');
  });
  if (board.items.some(item=>item.kind==='figure')) lines.push('原图链接指向本机研读服务，查看图片时请保持工作台运行。','');
  ctx.download(`专题综述素材-${board.title.replace(/[<>:"/\\|?*]/g,'_')}.md`, lines.join('\n'));
}

// Both the library's reading report and board exports use the same primary material.
// Restrict a filtered report to the selected paper, including its own remarks only.
export function reportEvidence(ctx,id) {
  const lines = [];
  const highlights = ctx.state.docs[id]?.highlights || [];
  if (highlights.length) {
    lines.push('### 高亮与批注', '');
    for (const h of highlights) lines.push(`**${colorNames[h.color]}** · ${h.section} · p.${h.page}`,'',...excerpt(h));
  }
  for (const board of ctx.state.boards) {
    const items = board.items.filter(item=>item.doc_id===id);
    if (!items.length) continue;
    lines.push('### 所属专题 · '+plain(board.title),'',...comment('专题导语',board.intro));
    for (const item of items) {
      lines.push(`**${kindNames[item.kind]}** · ${item.section} · p.${item.page}`, '');
      if (item.kind === 'text') lines.push('> '+lookup(ctx,item).quote.replaceAll('\n','\n> '),'');
      else lines.push(...material(ctx,item));
      lines.push(...comment('跨文对比眉批',item.remark));
    }
  }
  return lines;
}

export function evidenceAssets(ctx) {
  const {state,icon,esc} = ctx;
  const docs = Object.keys(state.docs).filter(id=>state.docs[id].highlights?.length).map(ctx.paper);
  const total = docs.reduce((n,d)=>n+state.docs[d.id].highlights.length,0);
  return `<section><h2>高亮与批注 <span class="col-id">${total}</span></h2>
    ${docs.map(d=>`<article class="col-asset"><h3>${esc(d.title_zh)}</h3>
      <div class="col-asset-text">${state.docs[d.id].highlights.map(h=>`<button class="pb-asset" data-asset-doc="${d.id}" data-asset-hl="${esc(h.id)}">
        <span>${highlightText(ctx,h)}</span>
        ${h.comment?`<span>${esc(h.comment)}</span>`:''}
        <small>${esc(h.section)} · p.${h.page} ${icon('arrow-up-right',13)}</small></button>`).join('')}</div>
      </article>`).join('') || '<p class="pb-muted">在伴读台划选中文正文，保存高亮或批注。</p>'}</section>
    <section><h2>专题剪贴板 <span class="col-id">${state.boards.length}</span></h2>
      ${state.boards.map(board=>`<article class="col-asset"><h3><button data-asset-board="${esc(board.id)}">${esc(board.title)}${icon('arrow-up-right',15)}</button></h3>
        <p class="pb-muted">${board.items.length} 条证据</p>${board.intro?`<p>${esc(board.intro)}</p>`:''}
      </article>`).join('') || '<a class="col-link" href="#/library?tab=pinboard">创建第一个专题</a>'}</section>`;
}

export function boardEditor(ctx, board, onSave) {
  const {esc,state} = ctx;
  if (!board && state.boards.length>=512) return ctx.toast('已达 512 个专题上限');
  const modal = ctx.modal(board?'编辑专题':'新建专题', `<form class="pb-editor">
    <label>专题名称<input data-board-title required maxlength="80" placeholder="想对照哪些论据？" value="${esc(board?.title)}"></label>
    <label>专题导语 <small>选填</small><textarea data-board-intro rows="4" maxlength="2000" placeholder="写下研究问题、对照条件或要查证的假设">${esc(board?.intro)}</textarea></label>
    <div role="alert" class="col-error"></div>
    <div class="col-actions"><button type="button" class="btn" data-cancel>取消</button>
      <button class="btn primary" type="submit" data-save-board>${board?'保存修改':'创建专题'}</button></div></form>`);
  const field = modal.querySelector('[data-board-title]');
  field.focus();
  modal.querySelector('[data-cancel]').onclick = ctx.closeModal;
  modal.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const title = field.value.trim(), intro = modal.querySelector('[data-board-intro]').value.trim();
    const error = modal.querySelector('[role=alert]');
    if (!title) {error.textContent = '请输入专题名称。'; return;}
    if (![title,intro].every(safeEvidence)) {error.textContent = '请移除脚本、嵌入标签或不安全的链接。'; return;}
    if (state.boards.some(b=>b!==board&&b.title===title)) {error.textContent = '已有同名专题，请换一个名称。'; return;}
    if (board) Object.assign(board,{title,intro});
    else {
      board = {id:crypto.randomUUID(), title, intro, items:[]};
      state.boards.unshift(board);
    }
    ctx.save();
    ctx.closeModal();
    onSave(board);
  };
}

function deleteBoard(ctx, board) {
  const modal = ctx.modal('删除专题', `<div class="col-restore">
    <p>将删除「${ctx.esc(board.title)}」及专题中的 ${board.items.length} 条证据和对比眉批。原文中的高亮、行内批注及其他专题均会保留。</p>
    <div class="col-actions pb-confirm"><button class="btn" data-cancel>取消</button>
    <button class="btn" data-confirm-delete-board>删除专题</button></div></div>`);
  modal.querySelector('[data-cancel]').onclick = ctx.closeModal;
  modal.querySelector('[data-confirm-delete-board]').onclick = ()=>{
    ctx.state.boards = ctx.state.boards.filter(b=>b!==board);
    ctx.save();
    goBoard(ctx);
  };
}

// Only wrap a list of self-contained expressions at the author's wide separators.
// Zoom, copy and both Markdown exports always use the unchanged source.
function compactFormula(math, latex) {
  if (!/\\(?:begin|end)\b/.test(latex)) {
    const parts = latex.split(/(?<=,)\s*\\qquad\b\s*/);
    if (parts.length > 1 && parts.every(p=>p.trim() && !math(p,true).includes('invalid-math'))) {
      const display = math('\\begin{gathered}'+parts.join('\\\\')+'\\end{gathered}',true);
      if (!display.includes('invalid-math')) return display;
    }
  }
  return math(latex,true);
}

function pinBody(ctx,item) {
  const {esc,icon,math} = ctx;
  if (item.kind==='text') {
    const h = lookup(ctx,item);
    return `<div class="pb-excerpt">${highlightText(ctx,h)}</div>
      ${h.comment ? `<p class="pb-annotation"><b>批注</b>${esc(h.comment)}</p>` : ''}`;
  }
  if (item.kind==='figure') {
    return `<figure><button class="art-zoom" title="放大查看原图">
      <img src="${esc(item.fig_path)}" alt="${esc(item.caption)}"><span>${icon('zoom-in',15)}</span>
      </button><figcaption>${esc(item.caption)}</figcaption></figure>`;
  }
  return `<div class="pb-equation">${compactFormula(math,item.latex)}</div>
    <div class="pb-equation-desc"><span>${esc(item.label)}</span>
      <button class="icon-btn" data-pin-action="zoom" title="放大查看公式" aria-label="放大查看公式">${icon('zoom-in',15)}</button>
      <button class="icon-btn" data-pin-action="copy" title="复制 LaTeX" aria-label="复制 LaTeX">${icon('copy',15)}</button></div>`;
}

function pinCard(ctx, item, i, length) {
  const {esc,icon} = ctx;
  const doc = ctx.paper(item.doc_id);
  const move = (action, label, disabled) => `<button class="icon-btn" data-pin-action="${action}" title="${label}" aria-label="${label}" ${disabled?'disabled':''}>${icon('arrow-right',15)}</button>`;
  const h = item.kind==='text' && lookup(ctx,item);
  return `<article data-pin-id="${esc(item.id)}" data-kind="${item.kind}" class="pb-card">
    <header><span class="pb-serial">${serial(i)}</span><strong>${kindNames[item.kind]}</strong>
      ${h?`<span class="pb-color pb-${h.color}">${colorNames[h.color]}</span>`:''}
      <div class="pb-sort">${move('up','上移',!i)}${move('down','下移',i===length-1)}
        <button class="icon-btn" data-pin-action="remove" title="移出专题" aria-label="移出专题">${icon('x',15)}</button></div>
    </header>
    <div class="pb-body">${pinBody(ctx,item)}</div>
    <label class="pb-remark"><span>${icon('pen',13)}跨文对比眉批</span>
      <textarea data-remark rows="2" maxlength="3000" placeholder="与其他论文的做法有何异同？">${esc(item.remark)}</textarea>
      <small class="col-error" role="alert"></small></label>
    <footer>
      <h3>${esc(doc.title_zh)}</h3>
      <p>${esc(doc.team_label)} · ${esc(doc.year)}</p>
      <p>${esc(item.section)} · p.${item.page}</p>
      <button class="col-link" data-pin-action="source">${icon('arrow-up-right',14)}回到原文位置</button>
    </footer></article>`;
}

export function pinboard(root,ctx,params) {
  const {state,esc,icon} = ctx;
  const boards = state.boards;
  const current = boards.find(b=>b.id===params.board) || boards[0];
  const create = `<button class="btn" data-new-board>${icon('plus',15)}新建专题</button>`;
  const nav = current ? `<aside class="pb-nav">
    <header><strong>我的专题</strong>${create}</header>
    <div>${boards.map(b=>`<button data-board-id="${esc(b.id)}" aria-pressed="${b===current}">
      <span>${esc(b.title)}</span><small>${b.items.length}</small></button>`).join('')}</div>
    </aside>` : '';
  const empty = `<div class="pb-empty">
    ${icon('layers',30)}
    <h2>${current?'这个专题还没有证据':'把不同论文里的证据放在一起'}</h2>
    <p>在分屏伴读中划选文字，或找到原图和公式，点击「钉入专题」。<br>用眉批记录方法差异、适用条件和待验证的假设。</p>
    ${current?`<button class="btn" data-nav="reader">返回伴读台 ${icon('arrow-right',14)}</button>`:create}
    ${current?'':`<div class="pb-templates"><span>也可以从空白专题模板开始</span>
      ${templates.map((t,i)=>`<button data-template="${i}">${icon('plus',15)}${esc(t)}</button>`).join('')}</div>`}
  </div>`;
  const header = current ? `<div class="pb-heading">
    <div><h2>${esc(current.title)}</h2><p class="pb-muted"></p></div>
    <div class="col-actions"><button class="icon-btn" title="编辑专题名称与导语" aria-label="编辑专题名称与导语" data-edit-board>${icon('edit',16)}</button>
      <button class="icon-btn" title="删除专题" aria-label="删除专题" data-delete-board>${icon('trash',16)}</button>
      <a class="btn" data-write-board href="#/library?tab=writing&mode=related_work&board=${encodeURIComponent(current.id)}">${icon('pen',15)}起草 IEEE Related Work</a>
      <a class="btn" data-pb-matrix href="${matrixURL}&board=${encodeURIComponent(current.id)}">${icon('compare',15)}横向对比矩阵</a>
    </div></div>${current.intro?`<p class="pb-intro">${esc(current.intro)}</p>`:''}
    <div class="pb-brief">
      <button class="btn primary" data-brief="preview">${icon('expand',15)}组会讨论模式</button>
      <button class="btn" data-brief="html">${icon('download',15)}导出离线讨论包 (.html)</button>
      <button class="btn" data-brief="md">${icon('file',15)}导出 Markdown 底稿 (.md)</button>
      <button class="btn" data-export-board>${icon('download',14)}导出本专题 Markdown 综述素材</button>
    </div>` : '';
  root.innerHTML = `<div class="pinboard">${nav}<section class="pb-main">${header}
    <div class="pb-notice" hidden>已移出证据，原文内容不变。<button class="col-link" data-undo-pin>撤销</button></div>
    <div class="pb-stream"></div></section></div>`;
  const pane = root.firstElementChild;
  const stream = pane.querySelector('.pb-stream');
  const notice = pane.querySelector('.pb-notice');
  let removed;
  function refresh(id) {
    const rows = current?.items || [];
    if (current) {
      pane.querySelector('.pb-heading .pb-muted').textContent = `${rows.length} 条证据 · ${new Set(rows.map(item=>item.doc_id)).size} 份文献`;
      pane.querySelector('[data-board-id][aria-pressed=true] small').textContent = rows.length;
      pane.querySelector('[data-pb-matrix]').hidden=boardDocs(ctx,current).length<2;
      for(const b of pane.querySelectorAll('.pb-brief button'))b.disabled=!rows.length;
    }
    notice.hidden = !removed;
    stream.innerHTML = rows.length ? rows.map((item,i)=>pinCard(ctx,item,i,rows.length)).join('') : empty;
    if (id) {
      const target = stream.children[rows.findIndex(row=>row.id===id)];
      target?.classList.add('pb-target');
      target?.scrollIntoView({block:'nearest'});
    }
  }
  refresh(params.pin);

  pane.oninput = e => {
    const field = e.target;
    if (!field.matches('[data-remark]')) return;
    const item = current.items.find(row=>row.id===field.closest('[data-pin-id]').dataset.pinId);
    const valid = safeEvidence(field.value);
    field.nextElementSibling.textContent = valid ? '' : '请移除脚本、嵌入标签或不安全的链接。此修改尚未保存。';
    if (valid) { item.remark = field.value; ctx.save(); }
  };
  pane.onclick = e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const data = btn.dataset;
    if ('newBoard' in data) return boardEditor(ctx,null,b=>goBoard(ctx,b));
    if ('template' in data) {
      const board = {id:crypto.randomUUID(),title:templates[data.template],intro:'',items:[]};
      boards.unshift(board);
      ctx.save();
      return goBoard(ctx,board);
    }
    if (data.boardId) return goBoard(ctx,boards.find(b=>b.id===data.boardId));
    if ('editBoard' in data) return boardEditor(ctx,current,b=>goBoard(ctx,b));
    if ('deleteBoard' in data) return deleteBoard(ctx,current);
    if ('exportBoard' in data) return exportBoard(ctx,current);
    if (data.brief) {
      btn.disabled=true;
      Promise.all([import('./discussion.js'),capstoneStyles()]).then(([mod])=>{
        if(pane.isConnected)return mod.discuss(ctx,current,data.brief)
      }).catch(e=>ctx.toast(e.message)).finally(()=>{btn.disabled=!current.items.length})
      return;
    }
    if ('undoPin' in data && removed) {
      const {i,item} = removed;
      current.items.splice(i,0,item);
      removed = null;
      ctx.save();
      return refresh(item.id);
    }
    if (!data.pinAction) return;
    const rows = current.items;
    const i = rows.findIndex(row=>row.id===btn.closest('[data-pin-id]').dataset.pinId);
    const item = rows[i];
    if (data.pinAction === 'source') return takeBack(ctx,item);
    if (data.pinAction === 'zoom') {
      ctx.modal(item.label,ctx.math(item.latex,true),'pb-full-equation');
      return;
    }
    if (data.pinAction === 'copy') return ctx.copy(item.latex);
    if (data.pinAction === 'remove') {
      removed = {i,item};
      rows.splice(i,1);
    } else {
      const j = data.pinAction === 'up' ? i-1 : i+1;
      if (!rows[j]) return;
      [rows[i],rows[j]] = [rows[j],rows[i]];
    }
    ctx.save();
    refresh(item.id);
  };
}
