import {highlights} from './highlights.js';
import {mountDerivations} from './derivation.js';
import {reportEvidence} from './pinboard.js';
import {quickSetup,showCitation} from './atlas.js';
import {bilingualReader,modeBar} from './bilingual.js';
import {handoffButton,handoff,pageViewer,touchPDF} from './mobile_reader.js';

const RATIOS = [68, 52, 70, 50];
const TABS = {overview:'速览', assumptions:'假设排雷', lineage:'血脉与术语', notes:'研读笔记'};
const STATUS = {unread:'未读', reading:'粗读中', done:'已精读'};
const LEVELS = {high:'高度契合', medium:'部分契合', exploratory:'探索阶段', theoretical:'理论研究'};
const QUESTIONS = ['真实物理增益来源与数学本质？','放到高动态 NTN / 失步双基地 ISAC 下哪个假设最先崩塌？','我的可证伪改进构想与验证基线？'];
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const meta = d => [d.team_label, d.venue, d.year].filter((x,i,a)=>x && a.indexOf(x)===i).join(' · ');
const sections = (paper, page, heading='') => {
  // 原文 DOCX 重排后只有条款锚点。同页可能有多个标题，优先使用导学中明确的条号。
  const clause = heading.match(/§\s*([\d.]+\w*)/)?.[1];
  const list = paper.section_anchors;
  return (clause && list.find(s=>s.title.split(/\s/)[0]===clause))
    || list.find(s=>s.page===page) || list.findLast(s=>s.page<page);
};
function citation(ctx, paper) {
  const code = paper.doi_or_arxiv;
  if (!code) return '';
  const url = code.startsWith('arXiv:') ? 'https://arxiv.org/abs/'+code.slice(6) : 'https://doi.org/'+code;
  return `<a class="rd-cite" href="${ctx.esc(url)}" target="_blank" rel="noopener noreferrer">${ctx.esc(code)} ${ctx.icon('arrow-up-right',13)}</a>`;
}

function guideContent(ctx, g, tab) {
  const {esc, rich, math, byId, icon} = ctx;
  const lines = items => `<ul>${items.map(s=>`<li>${rich(s)}</li>`).join('')}</ul>`;
  const pg = item=>`<button type="button" class="rd-page" data-page="${item.page}" data-ref="${esc(item.label)}" title="跳转至原文第 ${item.page} 页">p.${item.page} ${icon('arrow-up-right',12)}</button>`;
  const title = s=>`<h3>${esc(s)}</h3>`;
  const group = (s,v)=>`<div class="rd-block">${title(s)}${Array.isArray(v)?lines(v):`<p>${rich(v)}</p>`}</div>`;
  if (tab==='overview') {
    const nav=g.reading_navigation, io=g.io_pipeline;
    const tier={must_read:'必读',core:'核心',extension:'拓展',reference:'参考'}[g.tier];
    const difficulty={foundation:'基础',intermediate:'进阶',advanced:'高阶'}[g.difficulty];
    return `<div class="rd-guide-meta">${tier}<i></i>${difficulty}<i></i>${icon('clock',14)} ${g.reading_time_min} 分钟</div>
      <p class="rd-lead">${rich(g.one_liner)}</p>
      ${ctx.labLinks('papers',g.id)}
      <div class="rd-labels">${g.tags.map(t=>`<span>${esc(t)}</span>`).join('')}</div>
      ${group('核心直觉',g.core_intuition)}
      ${quickSetup(ctx,g.id)}
      <div class="rd-block">${title('必读导航')}${nav.must_read.map(n=>`<div class="rd-read"><span>${rich(n.label)}</span>${pg(n)}</div>`).join('')}</div>
      <details class="rd-skip"><summary>首读可跳过</summary>${lines(nav.skippable_on_first_pass)}</details>
      <div class="rd-block">${title('关键公式')}${nav.key_equations.map((n,i)=>`<div class="rd-equation"><div class="rd-read"><strong>${esc(n.label)}</strong><button class="hl-pin" data-pin-guide="${i}" aria-label="钉入专题" title="钉入专题">${icon('pin',15)}<span>钉入专题</span></button>${pg(n)}</div><div class="rd-equation-math">${math(n.latex,true)}</div><p>${rich(n.meaning)}</p></div>`).join('')}</div>
      <div class="rd-block">${title('输入、处理与输出')}<ol class="rd-steps">${[['输入信号',io.inputs],['架构与算子',io.architecture],['输出接口',io.outputs],['损失与训练',io.loss_and_training]].map(([name,v])=>`<li><b>${name}</b>${Array.isArray(v)?lines(v):`<p>${rich(v)}</p>`}</li>`).join('')}</ol></div>`;
  }
  if (tab==='assumptions') {
    const r=g.assumption_radar, s=g.standard_alignment, c=g.critical_review;
    return `<div class="rd-warning"><h3>${icon('alert',16)} 关键盲点</h3>${lines(r.fatal_blind_spots)}</div>
      ${group('同步条件',r.synchronization)}${group('信道与导频',r.channel_and_pilots)}
      ${group('信噪比与先验',r.snr_and_priors)}${group('计算与时延',r.compute_and_latency)}
      ${group('真实增益来源',c.true_gain_source)}${group('结论与局限',c.hype_vs_reality)}
      <div class="rd-block">${title('标准距离 · '+LEVELS[s.level])}<p>${rich(s.commentary)}</p>${lines(s.standards_referenced)}</div>
      ${group('博士课题切口',c.phd_research_hooks)}`;
  }
  if (tab==='lineage') {
    const links = (name, rows) => rows.length ? `<div class="rd-block">${title(name)}${rows.map(row=>{
      const id = typeof row==='string'?row:row.id;
      return `<div class="rd-link-row"><button data-doc="${id}">${esc(byId[id].title_zh)} ${icon('arrow-right',14)}</button>
        <button data-compare="${id}" title="与本文对比" aria-label="与本文对比">${icon('compare',15)}</button></div>${row.comparison?`<p>${rich(row.comparison)}</p>`:''}`;
    }).join('')}</div>` : '';
    const {prerequisites,successors,competitors}=g.lineage;
    const terms=new Map(ctx.terms.map(t=>[t.id,t]));
    return `<a class="lab-entry" data-lineage-reader href="#/roadmap?view=graph&amp;focus=${encodeURIComponent(g.id)}">${icon('map',16)}在血脉演化图谱中定位本文 ${icon('arrow-up-right',15)}</a>
      ${links('建议先读',prerequisites)}${links('后续演进',successors)}${links('同赛道与互补路线',competitors)}
      <div class="rd-block">${title('关联术语 · '+g.glossary_terms.length)}<div class="rd-terms">${g.glossary_terms.map(id=>`<button data-term="${id}"><small>${id}</small>${esc(terms.get(id)?.zh||id)}</button>`).join('')}</div></div>`;
  }
  return `<div class="hl-overview"></div><div class="rd-notebar">
    <button data-action="template">${icon('plus',15)} 插入博士精读三问模板</button>
    <button data-action="preview">${icon('eye',15)} 预览</button>
    <button data-action="export" title="导出单篇 Markdown 笔记">${icon('download',15)} .md</button>
    </div><textarea id="rd-note" aria-label="研读笔记" placeholder="记录公式推导、复现实验或下一步问题…&#10;&#10;支持 Markdown 和数学公式" spellcheck="false"></textarea>
    <div class="prose rd-note-preview" hidden></div><div class="rd-note-foot"><span>Markdown · 自动保存</span><output></output></div>`;
}

function comparison(ctx, left, right) {
  const {esc,rich,guides,icon}=ctx;
  const list=[left,right];
  const cell = value => Array.isArray(value) ? `<ul>${value.map(s=>`<li>${rich(s)}</li>`).join('')}</ul>` : rich(value);
  const rows=[
    ['研究定位',g=>g.one_liner],['物理直觉',g=>g.core_intuition],
    ['输入信号',g=>g.io_pipeline.inputs],['架构与算子',g=>g.io_pipeline.architecture],
    ['输出接口',g=>g.io_pipeline.outputs],['损失与训练',g=>g.io_pipeline.loss_and_training],
    ['同步条件',g=>g.assumption_radar.synchronization],['信道与导频',g=>g.assumption_radar.channel_and_pilots],
    ['信噪比与先验',g=>g.assumption_radar.snr_and_priors],['计算与时延',g=>g.assumption_radar.compute_and_latency],
    ['关键盲点',g=>g.assumption_radar.fatal_blind_spots],['真实增益来源',g=>g.critical_review.true_gain_source],
    ['结论与局限',g=>g.critical_review.hype_vs_reality],['标准距离',g=>LEVELS[g.standard_alignment.level]+' · '+g.standard_alignment.commentary],
    ['标准依据',g=>g.standard_alignment.standards_referenced],['博士课题切口',g=>g.critical_review.phd_research_hooks]
  ];
  return `<div class="rd-pair rd-pair-head">${list.map((d,i)=>`<div><small>${i?'对照文献':'当前文献'} · ${esc(d.team_label)} · ${d.year}</small>
    <button ${i?`data-doc="${d.id}"`:'data-mode-btn="1"'} title="进入中文精读">${esc(d.title_zh)} ${icon('arrow-up-right',14)}</button></div>`).join('')}</div>
    ${rows.map(([name,val])=>`<section><h3>${name}</h3><div class="rd-pair">${list.map(d=>`<div>${cell(val(guides[d.id]))}</div>`).join('')}</div></section>`).join('')}`;
}

export function reader(root, ctx, params={}) {
  if(params.mode==='bilingual'||/^(ext|arxiv)_/.test(params.id))return bilingualReader(root,ctx,params);
  const {catalog,byId,guides,esc,icon,roadmap}=ctx;
  const options=ctx.state.prefs.reader ||= {};
  const doc=Object.hasOwn(byId,params.id)?byId[params.id]:byId[ctx.state.prefs.lastDoc]||catalog[0];
  const {id}=doc, guide=guides[id], record=ctx.docState(id);
  const position=record.position ||= {};
  const ratios=options.ratios ||= {};
  const byTrack=roadmap.tracks.find(t=>t.milestones.some(m=>m.papers.some(p=>p.id===id)));
  const trackDocs=byTrack.milestones.flatMap(m=>m.papers.map(p=>p.id));
  const current=trackDocs.indexOf(id);
  const isHtml=doc.viewer_rel_path.endsWith('.html');
  const suggested=[...new Set([...guide.lineage.competitors.map(c=>c.id),...guide.lineage.successors,...guide.lineage.prerequisites])];
  const eligible=x=>x!==id && Object.hasOwn(byId,x);
  const compareIds=[...new Set([...suggested,...catalog.map(d=>d.id)])].filter(eligible);
  let target=eligible(params.compare)?params.compare:compareIds[0];
  let evidenceTarget=params.hl||params.block!=null||params.eq!=null;
  let tab=Object.hasOwn(TABS,params.tab)&&params.eq==null?params.tab:'overview';
  let mode=params.compare?4:params.page?2:params.tab||params.section||evidenceTarget?1:clamp(Math.trunc(+options.mode)||1,1,3);
  if(['1','2','3','4'].includes(params.mode))mode=Number(params.mode);
  let rightGuide=mode===2&&!!params.tab;
  const imageMode=!isHtml&&touchPDF();
  let alt=!!(!imageMode&&doc.alt_versions.length && position.alt && !params.page);
  let page=Number(params.page)||Number(position.page)||1;
  let anchor=params.page?null:position.anchor;
  let highlight=options.highlight!==false, font=[16,16.5,17].includes(options.font)?options.font:16.5;
  const controller=new AbortController();
  const listen=(el,name,fn,extra={})=>el.addEventListener(name,fn,{...extra,signal:controller.signal});
  const button=(key,symbol,title,text='',extra='')=>`<button type="button" data-action="${key}" title="${esc(title)}" aria-label="${esc(title)}" ${extra}>${symbol?icon(symbol,16):''}${text}</button>`;
  const neighbor=diff=>{
    const key=trackDocs[current+diff], name=diff<0?'上一篇':'下一篇';
    const help=key?name+' · '+byId[key].title_zh:'已到本路线'+(diff<0?'起点':'终点');
    return `<button title="${esc(help)}" aria-label="${name}" ${key?`data-doc="${key}"`:'disabled'}>${icon(diff<0?'chevron-left':'chevron-right',16)}</button>`;
  };
  const route=byTrack.milestones.map((m,i)=>`<section><h4>${String(i+1).padStart(2,'0')}　${esc(m.title)}</h4>${m.papers.map(p=>{
    const d=byId[p.id];
    return `<button data-doc="${p.id}" title="${esc(p.why_here)}" ${id===p.id?'aria-current="page"':''}><span>${ctx.state.docs[p.id]?.status==='done'?icon('check',13):String(trackDocs.indexOf(p.id)+1).padStart(2,'0')}</span>${esc(d.title_zh)}</button>`;
  }).join('')}</section>`).join('');
  const el=document.createElement('div');
  el.className='rd-root';
  el.innerHTML=`<aside class="rd-rail">
    <div class="rd-rail-head">${button('rail','panel-left','切换路线目录')}<strong>${esc(byTrack.code)}</strong></div>
    <div class="rd-track" aria-label="当前阅读路线">${route}</div>
    <div class="rd-rail-mini"><span>${current+1}</span><i></i><span>${trackDocs.length}</span>${button('prev','chevron-left','上一篇')}${button('next','chevron-right','下一篇')}</div>
  </aside>
  <div class="rd-main">
    <header class="rd-header">
      <div class="rd-info">
        <h1 title="${esc(doc.title_zh)}">${esc(doc.title_zh)}</h1>
        <div class="rd-en" lang="en" title="${esc(doc.title_en)}">${esc(doc.title_en)}</div>
        <div class="rd-meta"><span title="${esc(meta(doc))}">${esc(meta(doc))}</span><span class="rd-citation">${citation(ctx,doc)}</span>
          <button data-action="cite" data-reader-cite title="复制主版本的 BibTeX 或 IEEE 引用">${icon('copy',13)}引用 / BibTeX</button></div>
      </div>
      <div class="rd-record">
        <select id="rd-status" aria-label="阅读状态">${Object.entries(STATUS).map(([key,s])=>`<option value="${key}">${s}</option>`).join('')}</select>
        <div class="rd-pop">
          ${button('tags','tag','个人标签','<span></span>','aria-expanded="false"')}
          <div class="rd-menu rd-tagmenu" hidden><strong>个人标签</strong>${[...new Set([...ctx.tags,...record.tags])].map(t=>`<label><input type="checkbox" data-tag="${esc(t)}"> ${esc(t)}</label>`).join('')}</div>
        </div>
        ${button('favorite','star','收藏本文')}
      </div>
    </header>
    <div class="rd-tools">
      <div class="rd-nav">${button('rail','panel-left','阅读路线')}${neighbor(-1)}<span title="${esc(byTrack.title)}">${esc(byTrack.code)}　${current+1} / ${trackDocs.length}</span>${neighbor(1)}</div>
      ${modeBar(ctx,id)}
      <div class="rd-extra">${handoffButton}${button('quicknote','pen','研读笔记','<span>笔记</span>')}</div>
      <div class="rd-pop rd-search" hidden>${icon('search',15)}<input type="search" id="rd-compare-search" aria-label="搜索对照文献" placeholder="搜索对照文献" autocomplete="off"><div class="rd-menu rd-results" hidden></div></div>
    </div>
    <div class="rd-canvas">
      <section class="rd-pane rd-source${imageMode?' rd-images':''}" hidden>
        <div class="rd-bar">
          <div class="rd-pager"><input id="rd-page" type="number" inputmode="numeric" min="1" aria-label="原文页码" title="输入原文页码后回车"><span></span></div>
          <select id="rd-clause" aria-label="原文章节" title="跳转到原文章节"></select>
          ${doc.alt_versions.length?'<select id="rd-version" aria-label="原文版本"><option value="main">IEEE 正式版</option><option value="alt">arXiv 预印本</option></select>':''}
          <span class="rd-spacer"></span>
          <label for="rd-filter">${isHtml?'原文':'PDF'} 护眼滤镜</label>
          <select id="rd-filter" aria-label="原文护眼滤镜" title="原文护眼滤镜"><option value="normal">原色</option><option value="warm">暖纸柔光</option><option value="dark">深色反相</option></select>
          ${button('external','external-link','用系统应用打开原文')}
          ${isHtml?button('raw','download','打开原始 ZIP 压缩包','ZIP'):''}
        </div>
        ${imageMode?'<div class="rd-frame"></div>':`<iframe class="rd-frame" title="${esc(doc.title_en)}"></iframe>`}
      </section>
      <section class="rd-pane rd-chinese">
        <div class="rd-bar">
          <div class="rd-pop">${button('toc','list','章节目录','<span>目录</span>','aria-expanded="false"')}<div class="rd-menu rd-toc" hidden></div></div>
          <div class="rd-type">${button('smaller','','减小字号','A−')}${button('reset','','恢复字号','A')}${button('larger','','增大字号','A+')}</div>
          ${button('highlight','layers','术语高亮','<span>术语高亮</span>')}
          <span class="rd-spacer"></span>
          ${button('guide','panel-right','打开导学','导学')}
        </div>
        <div class="rd-text"><article class="rd-article prose" aria-busy="true">正在打开中文读本…</article></div>
      </section>
      <aside class="rd-pane rd-guide">
        <div class="rd-bar rd-tabs" aria-label="导学与笔记">${button('article','book','返回中文读本','<span>中文</span>')}
          ${Object.entries(TABS).map(([k,v])=>`<button data-tab="${k}">${v}</button>`).join('')}
        </div>
        <div class="rd-guide-body"></div>
      </aside>
      <div class="rd-compare-body" hidden></div>
      <div class="rd-splitter" role="separator" aria-orientation="vertical" aria-label="调整左右分栏宽度" tabindex="0" title="拖动调整分栏，双击恢复默认"><i></i></div>
    </div>
  </div>`;
  root.replaceChildren(el);
  const $=s=>el.querySelector(s), all=s=>[...el.querySelectorAll(s)];
  const body=$('.rd-guide-body'), article=$('.rd-article'), text=$('.rd-text'), frame=$('.rd-frame');
  const canvas=$('.rd-canvas'), handle=$('.rd-splitter'), rail=$('.rd-track'), results=$('.rd-results');
  const other=$('#rd-compare-search'), status=$('#rd-status'), filter=$('#rd-filter'), version=$('#rd-version');
  const pageBox=$('#rd-page'), menu=$('#rd-clause');
  const inset=()=>parseFloat(getComputedStyle(text).paddingTop);
  let heads=[], savedSection=+params.section||+position.section||0, offset=params.section?-inset():+position.offset||0;
  let ready=false, disposed=false, articleFrame, loading=0, scrollTimer, lastFrame='', previousTab='';
  const tabY={};
  const highlighter=highlights(ctx,{el,article,body,text,record,doc,listen,
    showArticle:()=>{if($('.rd-chinese').hidden){rightGuide=false;switchMode(1);}}});
  function syncRecord(){
    status.value=record.status;
    status.dataset.value=record.status;
    $('[data-action="favorite"]').setAttribute('aria-pressed',record.favorite?'true':'false');
    $('[data-action="favorite"]').title=record.favorite?'取消收藏':'收藏本文';
    $('[data-action="tags"] span').textContent=record.tags.length||'';
    for (const x of all('[data-tag]')) x.checked=record.tags.includes(x.dataset.tag);
    $('.rd-track [aria-current] span').innerHTML=record.status==='done'?icon('check',13):String(current+1).padStart(2,'0');
  }
  function toggleRail(yes){
    el.classList.toggle('rd-open',!!yes);
    all('[data-action="rail"]').forEach(x=>x.setAttribute('aria-expanded',!!yes));
    if (yes) rail.scrollTop=Math.max(0,rail.querySelector('[aria-current]').offsetTop-rail.clientHeight*.35);
  }
  function menus(except=null){
    for(const m of all('.rd-menu')) if(m!==except){
      m.hidden=true;
      m.parentElement.querySelector('[aria-expanded]')?.setAttribute('aria-expanded','false');
    }
  }
  function toggleMenu(btn){
    const m=btn.nextElementSibling;
    menus(m);
    m.hidden=!m.hidden;
    btn.setAttribute('aria-expanded',!m.hidden);
    if(!m.hidden && m.classList.contains('rd-toc')) m.querySelector('.is-current')?.scrollIntoView({block:'nearest'});
  }
  function guidePanel(){
    if(previousTab===tab) return;
    if(previousTab) tabY[previousTab]=body.scrollTop;
    previousTab=tab;
    for(const x of all('[data-tab]')) x.setAttribute('aria-pressed',x.dataset.tab===tab);
    body.dataset.active=tab;
    body.innerHTML=guideContent(ctx,guide,tab);
    mountDerivations(ctx,body,'guide',id);
    if(tab==='notes'){
      highlighter.overview();
      $('#rd-note').value=record.note;
      $('.rd-note-foot output').textContent=record.note.length+' 字符';
    }
    body.scrollTop=tabY[tab]||0;
  }
  function rememberText(){
    if(!ready||!heads.length||$('.rd-chinese').hidden||!text.clientHeight) return;
    const top=text.getBoundingClientRect().top;
    const threshold=top+inset()+1;
    savedSection=heads.filter(h=>h.getBoundingClientRect().top<=threshold).length;
    offset=savedSection?top-heads[savedSection-1].getBoundingClientRect().top:text.scrollTop;
    if(position.section!==savedSection||position.offset!==offset){
      Object.assign(position,{section:savedSection,offset,heading:heads[savedSection-1]?.textContent.trim()||'题录与摘要',ts:Date.now()});
      ctx.save();
    }
    all('[data-section]').forEach(x=>x.classList.toggle('is-current',+x.dataset.section===savedSection));
  }
  function restoreText(){
    if(!ready||$('.rd-chinese').hidden) return;
    const h=heads[savedSection-1];
    // Leave enough scroll range to align even a short final section.
    if(h&&h===heads.at(-1)){
      const tail=article.getBoundingClientRect().bottom-h.getBoundingClientRect().top;
      const extra=text.clientHeight-inset()-tail;
      text.style.paddingBottom=extra>84?Math.ceil(extra)+'px':'';
    }else text.style.paddingBottom='';
    text.scrollTop=h?text.scrollTop+h.getBoundingClientRect().top-text.getBoundingClientRect().top+offset:offset;
    rememberText();
  }
  function focusSection(number){
    savedSection=number;
    offset=-inset();
    restoreText();
  }
  async function loadArticle(){
    const n=++loading;
    ready=false;
    try{
      const source=await ctx.edition(id);
      if(disposed||n!==loading) return;
      article.innerHTML=ctx.markdown(source,{id,highlight});
      mountDerivations(ctx,article,'edition',id);
      highlighter.paint();
      for(const img of article.querySelectorAll('img')){
        const f=doc.figures.find(x=>img.getAttribute('src')?.endsWith(x.fig_id+'.png'));
        if(f) img.style.aspectRatio=f.width+' / '+f.height;
      }
      heads=[...article.querySelectorAll('h2')];
      $('.rd-toc').innerHTML=`<strong>章节目录</strong>${heads.map((h,i)=>{
        const title=h.cloneNode(true);
        title.querySelectorAll('[data-page]').forEach(x=>x.remove());
        return `<button data-section="${i+1}">${esc(title.textContent.trim())}</button>`;
      }).join('')}`;
      article.setAttribute('aria-busy','false');
      articleFrame=requestAnimationFrame(()=>{
        if(disposed||n!==loading)return;
        ready=true;
        restoreText();
        if(evidenceTarget){
          evidenceTarget=false;
          highlighter.locate(params);
        }
      });
    }catch(e){
      if(!disposed) article.innerHTML=`<p>中文读本加载失败 · ${esc(e.message)}</p>${button('retry','rotate','重试','重试')}`;
    }
  }

  function refreshSource(force=false) {
    const file=alt?doc.alt_versions[0]:doc;
    page=clamp(Math.trunc(+page)||1,1,file.page_count);
    const active=alt||anchor==='top'?null:doc.section_anchors.find(s=>s.anchor===anchor)||sections(doc,page);
    anchor=active?.anchor||'top';
    pageBox.value=page;
    pageBox.max=file.page_count;
    $('.rd-pager span').textContent='/ '+file.page_count;
    menu.hidden=alt;
    if(!menu.children.length) menu.innerHTML='<option value="top">原文目录</option>'+doc.section_anchors.map(s=>`<option value="${s.anchor}">p.${s.page} · ${esc(s.title)}</option>`).join('');
    menu.value=anchor;
    menu.title=active?`${active.title} · p.${active.page}`:'原文章节';
    if(version) version.value=alt?'alt':'main';
    $('.rd-citation').innerHTML=citation(ctx,file);
    if(position.page!==page||position.alt!==alt||position.anchor!==anchor)position.ts=Date.now();
    Object.assign(position,{page,alt,anchor});
    if(version) position[alt?'preprintPage':'publishedPage']=page;
    const key=[file.viewer_rel_path, page, anchor].join('|');
    if(!force&&key===lastFrame) return;
    lastFrame=key;
    const url='/'+file.viewer_rel_path.split('/').map(encodeURIComponent).join('/');
    // 每次显式跳页更换查询串，避免 Chromium 内置 PDF 阅读器忽略后续片段变更。
    if(isHtml){
      // 报告中的关键词过滤会隐藏不匹配的整节。显式跳转被隐藏条款时清除过滤。
      const section=frame.contentDocument?.getElementById(anchor);
      frame.src=url+(section?.hidden?'?jump='+Date.now():'')+'#'+anchor;
      if(section&&!section.hidden) section.scrollIntoView({container:'nearest'});
    } else if(imageMode){
      pageViewer(frame,{id,page,total:file.page_count,url,change:n=>{
        page=n;anchor=sections(doc,n)?.anchor||'top';
        pageBox.value=page;menu.value=anchor;lastFrame='';
        Object.assign(position,{page,anchor,ts:Date.now()});ctx.save();
      }});
    } else frame.src=url+'?jump='+Date.now()+'#page='+page;
    ctx.save();
  }
  function jump(p,hint,sourceAnchor){
    if(alt) ctx.toast('导学与中文版按 IEEE 正式版标页，已切回正式版');
    alt=false;
    page=p;
    anchor=sourceAnchor||sections(doc,page,hint)?.anchor;
    if(mode!==3) {rightGuide=false; switchMode(2,true);}
    else refreshSource(true);
  }
  async function openFile(raw){
    if(ctx.role==='viewer')return ctx.toast('访客请在浏览器中查看原文。');
    try {
      const res=await fetch('/api/open-external',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({doc_id:id,alt,raw})});
      if(!res.ok) throw new Error((await res.json()).error||'系统未能打开原文');
      ctx.toast('已请求系统打开文件');
    } catch(err) {ctx.toast(err.message);}
  }
  function setRatio(n){
    const lower=Math.min(45,Math.max(20,28000/Math.max(1,canvas.clientWidth)));
    const ratio=clamp(n,lower,100-lower);
    canvas.style.setProperty('--split',ratio+'%');
    handle.setAttribute('aria-valuenow',Math.round(ratio));
    handle.setAttribute('aria-valuemin',Math.floor(lower));
    handle.setAttribute('aria-valuemax',Math.ceil(100-lower));
    return ratio;
  }
  const width=()=>+ratios[mode]||RATIOS[mode-1];
  function showMatches(){
    const needle=other.value.trim().toLowerCase();
    const matches=compareIds.filter(key=>{
      const d=byId[key];
      return [key,d.title_zh,d.title_en,d.team_label,d.venue,d.year,...d.authors,...guides[key].tags].join(' ').toLowerCase().includes(needle);
    });
    results.innerHTML=matches.map(key=>`<button data-compare="${key}" aria-pressed="${key===target}"><small>${suggested.includes(key)?'血脉推荐 · ':''}${esc(byId[key].team_label)} · ${byId[key].year}</small>${esc(byId[key].title_zh)}</button>`).join('')||'<p>没有匹配文献</p>';
    results.hidden=false;
    results.scrollTop=0;
  }
  function switchMode(next,reload=false){
    rememberText();
    menus();
    mode=next;
    el.dataset.mode=mode;
    const compare=mode===4, original=mode===2||mode===3;
    ctx.readerResume={id,mode,...(compare?{compare:target}:{})};
    const inGuide=mode===3||mode===2&&rightGuide;
    $('.rd-source').hidden=!original;
    $('.rd-chinese').hidden=compare||inGuide;
    $('.rd-guide').hidden=compare||mode===2&&!inGuide;
    $('.rd-search').hidden=!compare;
    $('.rd-extra').hidden=compare;
    $('.rd-compare-body').hidden=!compare;
    for(const btn of all('.rd-modes button')) btn.setAttribute('aria-pressed',+btn.dataset.modeBtn===mode);
    if(compare){
      const container=$('.rd-compare-body');
      container.innerHTML=target?comparison(ctx,doc,byId[target]):'<p class="boot">再导入一篇文献，即可并排对照阅读。</p>';
      container.scrollTop=0;
      other.value='';
    } else {
      options.mode=mode;
      if(original) refreshSource(reload);
      guidePanel();
    }
    setRatio(width());
    restoreText();
    ctx.save();
  }
  function selectTab(k){
    tab=k;
    rightGuide=true;
    if(mode===4) switchMode(1);
    else if(mode===2&&$('.rd-guide').hidden) switchMode(2);
    else guidePanel();
    if(tab==='notes') $('#rd-note')?.focus({preventScroll:true});
  }
  function notesChanged(){
    record.note=$('#rd-note').value;
    $('.rd-note-foot output').textContent=record.note.length+' 字符';
    ctx.save();
  }
  function preview(on){
    const area=$('#rd-note'), pane=$('.rd-note-preview');
    area.hidden=on;pane.hidden=!on;
    if(on) pane.innerHTML=record.note.trim()?ctx.markdown(record.note,{id,edition:false}):'<p>还没有笔记。</p>';
    $('[data-action="preview"]').innerHTML=on?icon('edit',15)+' 编辑':icon('eye',15)+' 预览';
    if(!on) area.focus();
  }
  function addTemplate(){
    preview(false);
    const area=$('#rd-note'), at=area.selectionEnd;
    const sample=QUESTIONS.map((q,i)=>'### '+['①','②','③'][i]+' '+q).join('\n\n\n');
    area.setRangeText((at?'\n\n':'')+sample+'\n\n',at,at,'end');
    notesChanged();
    const start=area.value.indexOf(QUESTIONS[0],at)+QUESTIONS[0].length+2;
    area.setSelectionRange(start,start);
  }
  function shortcut(e){
    if(!e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing||document.querySelector('dialog[open]'))return;
    const n=Number(e.key);
    if(n===5){e.preventDefault();ctx.go('reader',{id,mode:'bilingual'});return}
    if(n>=1&&n<=4){
      e.preventDefault();
      rightGuide=false;
      switchMode(n);
    }
  }
  listen(window,'keydown',shortcut);
  listen(document,'pointerdown',e=>{
    const pop=e.target.closest('.rd-pop');
    if(!pop) menus();
    else menus(pop.querySelector('.rd-menu'));
    if(el.classList.contains('rd-open')&&innerWidth<940&&!e.target.closest('.rd-rail,[data-action="rail"]'))toggleRail(false);
  });
  listen(document,'keydown',e=>{
    if(e.key==='Escape'){
      menus();
      if(innerWidth<940) toggleRail(false);
    }
  });
  listen(frame,'load',()=>{
    if(!isHtml||!frame.contentDocument) return;
    const win=frame.contentWindow;
    listen(win,'keydown',shortcut);
    listen(win,'keydown',e=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault();
        document.querySelector('#find').click();
      }
    });
    listen(win,'hashchange',()=>{
      const a=doc.section_anchors.find(s=>s.anchor===win.location.hash.slice(1));
      if(a){
        anchor=a.anchor;
        if(lastFrame.endsWith('|'+anchor)) return;
        page=a.page;pageBox.value=page;menu.value=anchor;
        Object.assign(position,{page,anchor,ts:Date.now()});
        ctx.save();
      }
    });
  });
  listen(text,'scroll',()=>{
    clearTimeout(scrollTimer);
    scrollTimer=setTimeout(rememberText,160);
  },{passive:true});
  listen(other,'focus',showMatches);
  listen(other,'click',showMatches);
  listen(other,'input',showMatches);
  listen(other,'keydown',e=>{
    if(e.key==='Enter'||e.key==='ArrowDown'){
      e.preventDefault();
      const first=results.querySelector('button');
      if(e.key==='Enter') first?.click(); else first?.focus();
    }
  });
  listen(pageBox,'keydown',e=>{if(e.key==='Enter')pageBox.blur();});
  listen(pageBox,'change',()=>{page=pageBox.valueAsNumber;anchor=null;refreshSource(true);});
  listen(menu,'change',()=>jump(doc.section_anchors.find(s=>s.anchor===menu.value)?.page||1,'',menu.value));
  listen(filter,'change',()=>{
    frame.dataset.filter=options.filter=filter.value;
    ctx.save();
  });
  if(version) listen(version,'change',()=>{
    alt=version.value==='alt';
    page=position[alt?'preprintPage':'publishedPage']||1;
    anchor=null;
    refreshSource(true);
    ctx.toast(alt?'预印本页码独立，中文与导学跳页将切回正式版':'已切换至 IEEE 正式版');
  });
  listen(status,'change',()=>{record.status=status.value;syncRecord();ctx.save();});
  listen($('[data-mobile-handoff]'),'click',()=>{
    rememberText();
    const ready=ctx.shelf?.some(row=>row.id===id&&row.status==='completed');
    const top=text.getBoundingClientRect().top;
    const visible=mode===1&&[...article.querySelectorAll('[data-source-page]')].find(n=>n.getBoundingClientRect().bottom>top);
    const at=Number(visible?.dataset.sourcePage)||page;
    if(ready&&mode!==4)return handoff(ctx,{id,mode:'bilingual',page:at});
    handoff(ctx,{id,mode,page:at,...(mode===1?{section:savedSection}:{}),...(mode===4&&target?{compare:target}:{})});
  });
  listen(el,'change',e=>{
    const key=e.target.dataset.tag;
    if(key){
      record.tags=all('[data-tag]:checked').map(x=>x.dataset.tag);
      syncRecord();ctx.save();
    }
  });
  listen(el,'input',e=>{if(e.target.id==='rd-note')notesChanged();});
  listen(el,'click',e=>{
    const btn=e.target.closest('[data-page],[data-action],[data-section],[data-mode-btn],[data-tab],[data-compare]');
    if(!btn||!el.contains(btn))return;
    const data=btn.dataset, act=data.action;
    if(data.page){
      e.preventDefault();
      jump(+data.page,data.ref||'');
      const heading=btn.closest('.rd-article h2');
      if(heading) focusSection(heads.indexOf(heading)+1);
    } else if(data.modeBtn){
      if(data.modeBtn==='bilingual')return ctx.go('reader',{id,mode:'bilingual'});
      rightGuide=false;switchMode(+data.modeBtn);
    } else if(data.tab) selectTab(data.tab);
    else if(data.compare){
      target=data.compare;
      switchMode(4);
    } else if(data.section){
      menus();
      focusSection(+data.section);
    } else if(act==='tags'||act==='toc') toggleMenu(btn);
    else if(act==='rail'){
      toggleRail(!el.classList.contains('rd-open'));
      if(innerWidth>=940){options.rail=el.classList.contains('rd-open');ctx.save();}
    } else if(act==='prev'||act==='next') $('.rd-nav [aria-label="'+(act==='prev'?'上一篇':'下一篇')+'"]').click();
    else if(act==='favorite'){
      record.favorite=!record.favorite;
      syncRecord();ctx.save();
    } else if(act==='quicknote') selectTab('notes');
    else if(act==='guide') selectTab('overview');
    else if(act==='article'){rightGuide=false;switchMode(2);}
    else if(act==='template') addTemplate();
    else if(act==='preview') preview(!$('#rd-note').hidden);
    else if(act==='export') ctx.download(id+'-研读笔记.md','# '+doc.title_zh+'\n\n'+doc.title_en+'\n\n'+record.note+'\n\n'+reportEvidence(ctx,id).join('\n'));
    else if(act==='retry') loadArticle();
    else if(act==='cite') showCitation(ctx,id);
    else if(act==='external'||act==='raw') openFile(act==='raw');
    else if(act==='highlight'){
      rememberText();
      highlight=options.highlight=!highlight;
      btn.setAttribute('aria-pressed',highlight);
      loadArticle();ctx.save();
    } else if(['smaller','larger','reset'].includes(act)){
      rememberText();
      font=options.font=act==='reset'?16.5:act==='larger'?17:16;
      el.style.setProperty('--reading-size',font+'px');
      restoreText();ctx.save();
    }
  });
  listen(handle,'pointerdown',e=>{
    if(e.button!==0)return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    canvas.classList.add('rd-resizing');
  });
  listen(handle,'pointermove',e=>{
    if(!handle.hasPointerCapture(e.pointerId))return;
    const rect=canvas.getBoundingClientRect();
    ratios[mode]=setRatio((e.clientX-rect.left)*100/rect.width);
  });
  listen(handle,'lostpointercapture',()=>{canvas.classList.remove('rd-resizing');ctx.save();});
  listen(handle,'dblclick',()=>{ratios[mode]=setRatio(RATIOS[mode-1]);ctx.save();});
  listen(handle,'keydown',e=>{
    if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return;
    e.preventDefault();
    ratios[mode]=setRatio(e.key==='Home'?RATIOS[mode-1]:width()+(e.key==='ArrowRight'?2:-2));
    ctx.save();
  });
  const resized=new ResizeObserver(()=>setRatio(width()));
  resized.observe(canvas);
  filter.value=options.filter||'normal';
  frame.dataset.filter=filter.value;
  el.style.setProperty('--reading-size',font+'px');
  $('[data-action="highlight"]').setAttribute('aria-pressed',highlight);
  $('[data-action="prev"]').disabled=current===0;
  $('[data-action="next"]').disabled=current===trackDocs.length-1;
  syncRecord();
  toggleRail(options.rail&&innerWidth>=940);
  switchMode(mode);
  let shelfTimer;
  async function checkEdition(){
    const rows=document.hidden?[]:await ctx.refreshShelf().catch(()=>[]);
    if(disposed)return;
    if(rows.some(r=>r.id===id&&r.status==='completed'))
      el.querySelector('[data-mode-btn=bilingual]')?.classList.add('bi-ready');
    else if(doc.viewer_rel_path.endsWith('.pdf'))shelfTimer=setTimeout(checkEdition,10000);
  }
  checkEdition();
  loadArticle();
  return ()=>{
    disposed=true;
    clearTimeout(shelfTimer);
    rememberText();
    clearTimeout(scrollTimer);
    cancelAnimationFrame(articleFrame);
    resized.disconnect();
    highlighter.dispose();
    controller.abort();
  };
}
