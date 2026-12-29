export const TYPES={
  'phy-chain':'收发链路与测试床','nn-wfm-arch':'神经网络与无线大模型','scene-25d':'星地与双基地场景',
  'grid-frame':'资源网格与帧结构','constellation-mech':'信号变换与几何机理',
  'waterfall-bound':'性能曲线与理论界','spectrum-heatmap':'频谱、热力与分布',
  'generalization-bar':'泛化与分组统计','pareto-ablation':'开销权衡与消融','tracking-drift':'时变跟踪与漂移'
}
export const FORMATS={python:'Py IEEE',matlab:'MATLAB',tikz:'TikZ',prompt:'AI Prompt'}
const blocks={
  'phy-chain':['Tx','Channel','Rx'],'nn-wfm-arch':['Encoder','Backbone','Head'],
  'scene-25d':['Tx','Target','Rx'],'grid-frame':['Pilot','Payload','Guard'],
  'constellation-mech':['Input','Transform','Output']
}
const labels={
  'waterfall-bound':['SNR (dB)','BER'],'pareto-ablation':['Latency (ms)','NMSE (dB)'],
  'tracking-drift':['Time (ms)','Error (m)'],'generalization-bar':['Scenario','Accuracy'],
  'spectrum-heatmap':['Doppler (Hz)','Delay (us)']
}
const dimensions=r=>r.column_spec==='double_col'?[7.16,2.85]:[3.5,2.6]
const clean=s=>String(s??'').replace(/[\r\n\x00-\x1f]/g,' ').trim()
const source=r=>[r.venue,r.year,r.title_en||r.doc_id,r.label,r.page?'p.'+r.page:'',r.bibtex_key].filter(Boolean).map(clean).join(' · ')
const rgb=c=>c.slice(1).match(/../g).map(s=>(parseInt(s,16)/255).toFixed(6)).join(' ')
const setup=r=>{
  const [width,height]=dimensions(r),p=r.paradigm
  return {width,height,p,colors:r.palette,parts:blocks[p],labels:labels[p]||labels['waterfall-bound'],
    multi:r.is_multipanel,heading:source(r)+' | '+p+(r.is_multipanel?' | multi-panel':'')}
}
function python(r){
  const {width,height,p,colors,parts,labels:[x,y],heading,multi}=setup(r)
  let plot
  if(p==='grid-frame') plot=`from matplotlib.colors import ListedColormap
grid = np.ones((12, 14), dtype=int)
grid[::2, [2, 11]] = 0
grid[-1, :] = 2
ax.imshow(grid, cmap=ListedColormap(PALETTE[:3]), aspect='auto', interpolation='none', origin='lower')
ax.set(xlabel='OFDM symbol', ylabel='Subcarrier')`
  else if(parts)plot=`modules = dict(zip(${JSON.stringify(parts)}, PALETTE))
ax.set(xlim=(0, 1), ylim=(0, 1))
ax.axis('off')
for i, (name, color) in enumerate(modules.items()):
    px, py = 0.17 + i*0.33, ${p==='scene-25d'?'[0.25, 0.76, 0.25][i]':'0.5'}
    ax.text(px, py, name, ha='center', va='center',
            bbox=dict(facecolor='white', edgecolor=color, pad=4, linewidth=1.4))
    if i:
        ax.annotate('', xy=(px, py), xytext=last,
                    arrowprops=dict(arrowstyle='->', color='0.25', shrinkA=${p==='scene-25d'?14:27}, shrinkB=${p==='scene-25d'?14:27}))
    last = (px, py)`
  else if(p==='spectrum-heatmap')plot=`from matplotlib.colors import LinearSegmentedColormap
cmap = LinearSegmentedColormap.from_list('sampled', PALETTE)
f, t = np.meshgrid(np.linspace(-500, 500, 128), np.linspace(0, 20, 64))
z = np.exp(-((f-90)/120)**2 - ((t-9)/2)**2)
im = ax.pcolormesh(f, t, 10*np.log10(z+1e-5), cmap=cmap, shading='auto', vmin=-50, vmax=0)
fig.colorbar(im, ax=ax, label='Power (dB)')
ax.set(xlabel='${x}', ylabel='${y}')`
  else if(p==='generalization-bar')plot=`x = np.arange(1, 5)
for i, color in enumerate(PALETTE):
    ax.bar(x+(i-2)*0.16, 0.5+0.07*i+0.03*x, 0.15, color=color, hatch=['', '/', 'xx', '..', '+'][i],
           edgecolor='0.25', linewidth=0.4, label=f'M{i+1}')
ax.set(xlabel='${x}', ylabel='${y}', xticks=x, ylim=(0, 1))
ax.legend(frameon=False, ncol=5, columnspacing=0.7, handlelength=1, loc='lower center')`
  else plot=`x = np.linspace(0, 20, 11)
for i, color in enumerate(PALETTE):
    y = ${p==='tracking-drift'?'2 + i + np.sin(0.35*x + i)':p==='pareto-ablation'?'-5 - 4*np.log1p(x) + i':'0.5 * np.exp(-0.38*x/(1+0.15*i))'}
    ax.${p==='waterfall-bound'?'semilogy':'plot'}(x, y, color=color, marker=MARKERS[i], markersize=3.5,
                linestyle=STYLES[i], linewidth=1.2, markevery=2, label=f'M{i+1}')
ax.set(xlabel='${x}', ylabel='${y}')
ax.grid(True, linewidth=0.35, color='0.85')
ax.legend(frameon=False, loc='best', handlelength=2.4, labelspacing=0.25)`
  return `# ${heading}
# Layout demo only. Replace example data with measured results.
import numpy as np
import matplotlib.pyplot as plt
plt.rcParams.update({'font.family':'serif', 'font.serif':['Times New Roman','DejaVu Serif'],
                     'font.size':8, 'mathtext.fontset':'stix', 'pdf.fonttype':42, 'lines.linewidth':1.2})
PALETTE = ${JSON.stringify(colors)}
MARKERS = ['o', 's', '^', 'd', 'v']
STYLES = ['-', '--', '-.', ':', (0, (6, 2, 1, 2))]
fig, ax = plt.subplots(figsize=(${width}, ${height}), constrained_layout=True)
${multi?'# This example shows panel (a). Reuse the same axis limits for all comparisons.\n':''}${plot}
fig.savefig('fig_ieee.pdf', dpi=300)
fig.savefig('fig_ieee.png', dpi=300)
plt.close(fig)`
}
function matlab(r){
  const {width,height,p,colors,parts,labels:[x,y],heading}=setup(r)
  let plot
  if(p==='grid-frame')plot=`gridMap = 2*ones(12,14); gridMap(1:2:end,[3,12])=1; gridMap(end,:)=3;
imagesc(0:13,0:11,gridMap); axis xy; colormap(colors(1:3,:));
xlabel('OFDM symbol'); ylabel('Subcarrier');`
  else if(parts)plot=`names = {'${parts.join("','")}'};
axis([0 1 0 1]); axis off;
ys = ${p==='scene-25d'?'[0.25 0.76 0.25]':'[0.5 0.5 0.5]'};
for k=1:3
    px=0.17+(k-1)*0.33;
    if k>1
        quiver(px-0.21,ys(k-1)+0.36*(ys(k)-ys(k-1)),0.09,0.28*(ys(k)-ys(k-1)),0,'k','MaxHeadSize',1);
    end
    text(px,ys(k),names{k},'HorizontalAlignment','center','EdgeColor',colors(k,:), ...
        'Margin',3,'LineWidth',1.2,'FontSize',8,'FontName','Times New Roman');
end`
  else if(p==='spectrum-heatmap')plot=`[f,t] = meshgrid(linspace(-500,500,128),linspace(0,20,64));
z = exp(-((f-90)/120).^2-((t-9)/2).^2);
imagesc([-500 500],[0 20],10*log10(z+1e-5)); axis xy;
colormap(interp1(linspace(0,1,size(colors,1)),colors,linspace(0,1,256)));
cb=colorbar; ylabel(cb,'Power (dB)'); xlabel('${x}'); ylabel('${y}');`
  else if(p==='generalization-bar')plot=`x = (1:4)'; b=bar(x,0.5+0.03*x+0.07*(0:4),'grouped');
for k=1:5, b(k).FaceColor=colors(k,:); end
xlabel('Scenario'); ylabel('Accuracy'); legend('M1','M2','M3','M4','M5','Location','best');`
  else plot=`x = 0:2:20;
${p==='waterfall-bound'?"set(gca,'YScale','log');":''}
for k=1:5
    y=${p==='tracking-drift'?'1+k+sin(0.35*x+k-1)':p==='pareto-ablation'?'-5-4*log1p(x)+k-1':'0.5*exp(-0.38*x/(1+0.15*(k-1)))'};
    ${p==='waterfall-bound'?'semilogy':'plot'}(x,y,'Color',colors(k,:),'Marker',markers{k},'MarkerSize',3.5, ...
        'LineStyle',styles{k},'LineWidth',1.2,'DisplayName',sprintf('M%d',k));
end
xlabel('${x}'); ylabel('${y}'); legend('Location','best','Box','off');`
  return `% ${heading}
% Layout demo only. Replace example data with measured results.
colors = [
${colors.map(c=>'    '+rgb(c)+'; % '+c).join('\n')}
];
markers={'o','s','^','d','v'}; styles={'-','--','-.',':','-'};
figure('Units','inches','Position',[1 1 ${width} ${height}],'Color','w');
axes; colororder(colors); hold on;
${plot}
${parts?'':'grid on; box on; '}set(gca,'FontName','Times New Roman','FontSize',8);
exportgraphics(gcf, 'fig_ieee.pdf', 'ContentType', 'vector');
exportgraphics(gcf, 'fig_ieee.png', 'Resolution', 300);`
}
function tikz(r){
  const {width,height,parts,colors,p,labels:[x,y],heading}=setup(r)
  const marks=['*','square*','triangle*','diamond*','triangle']
  const styles=['solid','dashed','dashdotted','dotted','densely dashed']
  const cycle=marks.map((m,i)=>'  {ieeeC'+(i+1)+',mark='+m+','+styles[i]+',line width=1.2pt}').join(',\n')
  const example={
    'waterfall-bound':'(0,0.5) (5,0.075) (10,0.011) (15,0.0017)',
    'tracking-drift':'(0,2) (2,2.64) (4,2.99) (6,2.86)',
    'pareto-ablation':'(0,-5) (2,-9.39) (4,-11.44) (6,-12.78)',
    'generalization-bar':'(1,0.53) (2,0.56) (3,0.59) (4,0.62)'
  }
  const plot=p==='spectrum-heatmap'
    ?String.raw`\addplot3[surf,shader=interp,domain=-500:500,y domain=0:20,samples=25] {exp(-((x-90)/120)^2-((y-9)/2)^2)};`
    :String.raw`\addplot+ coordinates {${example[p]||''}};`
  const body=parts?String.raw`\begin{tikzpicture}[x=${width}in,y=${height}in,font=\fontsize{8}{10}\selectfont]
${parts.map((name,i)=>String.raw`\node[draw=ieeeC${i+1},inner sep=3pt] (s${i}) at (${[.15,.5,.85][i]},${p==='scene-25d'&&i===1?.75:.35}) {${name}};`).join('\n')}
\draw[->] (s0) -- (s1);
\draw[->] (s1) -- (s2);
\end{tikzpicture}`:String.raw`\begin{tikzpicture}
\begin{axis}[width=${width}in,height=${height}in,font=\fontsize{8}{10}\selectfont,
  xlabel={${x}},ylabel={${y}},${p==='waterfall-bound'?'ymode=log,':p==='generalization-bar'?'ybar,':''}
  ${p==='spectrum-heatmap'?'view={0}{90},colorbar,colormap={sampled}{'+colors.map((_,j)=>'color=(ieeeC'+(j+1)+')').join('; ')+'},':''}
  cycle list name=ieeeSeries, grid=major, mark size=1.5pt]
% Synthetic layout example. Replace with measured results.
${plot}
\end{axis}
\end{tikzpicture}`
  return String.raw`% ${heading}
% Preamble: \usepackage{pgfplots} \pgfplotsset{compat=1.18}
${colors.map((c,i)=>'\\definecolor{ieeeC'+(i+1)+'}{HTML}{'+c.slice(1)+'}').join('\n')}
\pgfplotscreateplotcyclelist{ieeeSeries}{
${cycle}
}
${body}`
}
function prompt(r){
  const [w,h]=dimensions(r)
  return `按 IEEE 通信论文的制图习惯设计一幅「${TYPES[r.paradigm]}」。
参考出处　${source(r)}
参考图题　${clean(r.caption_zh)}
版面　${w===3.5?'单栏':'跨双栏'} ${w} × ${h} in，原图宽高比 ${r.aspect_ratio}。${r.is_multipanel?'多子图按 (a)(b)… 排列，统一坐标范围和图例，按栏宽调整行列。':'单图居中，保留轴标与必要留白。'}
主色 ${r.palette[0]}，对照 ${r.palette[1]}、${r.palette[2]}，辅助 ${r.palette.slice(3).join('、')}。色阶接近时使用异形标记与虚实线。
${r.section==='hero'?'先交代实体、输入输出和物理链路，箭头不穿字，训练与推理路径用线型区分。':'标明物理量、单位和线性或对数刻度，热力图附色轴，图例避开数据及置信区间。'}
白底，Times New Roman 8pt，线宽 1.2pt。黑白打印可辨，无装饰框、阴影或多余渐变。保留来源引用，仅借鉴布局。缺少实测数据时只给模板，禁止编造结果。输出矢量 PDF 和 300 DPI PNG。`
}
export function generate(r,format){
  if(!r.palette||r.palette.length!==5||r.palette.some(c=>!/^#[\dA-F]{6}$/i.test(c))||!Object.hasOwn(TYPES,r.paradigm))throw Error('缺少有效配色或图型')
  return ({python,matlab,tikz,prompt})[format](r)
}
