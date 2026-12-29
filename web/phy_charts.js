// Canvas coordinates stay in CSS pixels. The backing surface follows devicePixelRatio.
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const ticks=(a,b,n)=>Array.from({length:n+1},(_,i)=>a+(b-a)*i/n)
const fmt=n=>Number(n.toFixed(2)).toString()
const db=n=>Number.isFinite(n)?n.toFixed(2)+' dB':'−∞ dB'
const mono='12px Consolas, monospace'
const sans='12px "Segoe UI", "Microsoft YaHei", sans-serif'
const charts={
  nmse:[['逐样本误差分布',['总能量比','线性均值 → dB','逐样本 dB 均值']],
        ['全局相位扫描',['重建 NMSE','SGCS 平方','余弦模值']]],
  pilot:[['时频相关包络',['目标 RE','导频','感受野边界']],
         ['逐符号估计误差基准',['零阶复制','浅层卷积窗','DeepRx 窗']]],
  zc:[['周期相关功率',['单根 ZC','正根分支','负根分支','HFM']],
      ['峰位解算',['真实时延','理论伪峰']]],
  orbit:[['过期相位与合成增益',['相干增益','最差相位残差','非相干基准']],
         ['梳状导频分星窗口',['星间保护窗','时延占用','循环前缀']]],
  bistatic:[['双基地距离–多普勒谱',['直达径','目标真值','CP 边界']],
            ['目标多普勒切片',['功率','目标位置','CP 边界']]],
  beam:[['宽带阵列方向图',['中心频点','下边缘','上边缘']],
        ['角度 RMSE 下界',['已知复散射系数','舒尔补等效界']]]
}

export function figures(id){
  return charts[id].map(([label,keys],i)=>`<section class="pg-panel"><h3>${label}</h3>
    <div class="pg-legend">${keys.map((k,j)=>`<span><i style="--ink:var(--pg-${j})"></i>${k}</span>`).join('')}</div>
    <div class="pg-surface"><canvas aria-label="${label}" role="img" data-chart="${i}"></canvas><div class="pg-tip" hidden></div></div></section>`).join('')
}

export function palette(el){
  const s=getComputedStyle(el)
  const color=key=>s.getPropertyValue('--'+key).trim()
  return {curves:[0,1,2,3].map(i=>color('pg-'+i)),grid:color('line'),text:color('text'),
    paper:color('paper'),muted:color('muted'),alert:color('danger'),shade:color('soft')}
}
export function surface(canvas){
  const g=canvas.getContext('2d',{alpha:false})
  const dpr=devicePixelRatio||1
  const {width:w,height:h}=canvas.getBoundingClientRect()
  canvas.width=Math.round(w*dpr)
  canvas.height=Math.round(h*dpr)
  // A fractional grid column may round up to an extra device pixel.
  g.setTransform(canvas.width/w||dpr,0,0,canvas.height/h||dpr,0,0)
  return {g,w,h,canvas}
}
function frame(surface,c,o){
  const {g,w,h}=surface
  const left=o.left??42, right=w-(o.y2?42:17), top=28, bottom=h-44
  const W=right-left,H=bottom-top
  const [x0,x1]=o.x, [y0,y1]=o.y
  const X=x=>left+W*(x-x0)/(x1-x0)
  const Y=y=>bottom-H*(y-y0)/(y1-y0)
  const Y2=y=>bottom-H*(y-o.y2[0])/(o.y2[1]-o.y2[0])
  const invX=x=>x0+(x-left)/W*(x1-x0)
  const invY=y=>y0+(bottom-y)/H*(y1-y0)
  g.fillStyle=c.paper;g.fillRect(0,0,w,h)
  g.lineJoin='round';g.lineCap='round'
  function label(s,x,y,color=c.muted,align='center',font=mono){
    g.fillStyle=color;g.font=font;g.textBaseline='middle';g.textAlign=align
    g.fillText(s,x,y)
  }
  function segment(xa,ya,xb,yb,color,size=1,dash=[]){
    g.beginPath();g.lineWidth=size;g.strokeStyle=color;g.setLineDash(dash)
    g.moveTo(xa,ya);g.lineTo(xb,yb);g.stroke();g.setLineDash([])
  }
  function ref(x,col,dash=[4,4],size=1.4){segment(X(x),top,X(x),bottom,col,size,dash)}
  function dot(x,y,col,r=3.7){
    g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=col;g.fill()
    g.strokeStyle=c.paper;g.lineWidth=1.4;g.stroke()
  }
  function band(xa,xb,color,alpha=.1){
    g.fillStyle=color;g.globalAlpha=alpha;g.fillRect(X(xa),top,X(xb)-X(xa),H);g.globalAlpha=1
  }
  function curve(values,col,options={}){
    const {start=x0,step=(x1-x0)/(values.length-1),width=2,dash=[],map=Y}=options
    g.save();g.beginPath();g.rect(left,top-1,W,H+2);g.clip()
    g.lineWidth=width;g.strokeStyle=col;g.setLineDash(dash);g.beginPath()
    for(let i=0;i<values.length;i++){
      const x=X(start+step*i)
      if(x<left-2||x>right+2)continue
      const y=clamp(map(values[i]),top-2,bottom+2)
      g.lineTo(x,y)
    }
    g.stroke();g.restore()
  }
  label(o.ylabel,2,10,o.y2?c.curves[0]:c.muted,'left',sans)
  if(o.y2)label(o.rightLabel,w-2,10,c.curves[1],'right',sans)
  label(o.xlabel,(left+right)/2,h-8,c.muted,'center',sans)
  for(const t of o.xticks||ticks(x0,x1,w<380?4:5)){
    const x=X(t)
    segment(x,top,x,bottom,c.grid)
    label((o.fx||fmt)(t),clamp(x,16,w-18),bottom+15)
  }
  for(const t of o.yticks||ticks(y0,y1,4)){
    const y=Y(t)
    segment(left,y,right,y,c.grid)
    label((o.fy||fmt)(t),left-7,y,c.muted,'right')
    if(o.y2&&!o.ticks2)label(fmt(o.y2[0]+(o.y2[1]-o.y2[0])*(t-y0)/(y1-y0)),right+6,y,c.curves[1],'left')
  }
  for(const [v,s] of o.ticks2||[])label(s,right+6,Y2(v),c.curves[1],'left')
  g.strokeStyle=c.grid;g.strokeRect(left,top,W,H)
  const f={g,w,left,right,top,bottom,W,H,X,Y,Y2,label,segment,ref,band,dot,curve}
  surface.hit=(x,y)=>x>=left&&x<=right&&y>=top&&y<=bottom?[invX(x),invY(y)]:null
  surface.describe=null
  return f
}

function distribution(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const {min,max,step,counts}=r.hist
  const ceiling=Math.ceil(Math.max(...counts)/4)*4
  const A=frame(a,c,{x:[min,max],y:[0,ceiling],ylabel:'样本数',xlabel:'逐样本误差比 / dB',left:36,
    xticks:ticks(min,max,(max-min)/5).filter(t=>t%(max-min>75||a.w<400?20:10)===0)})
  A.band(r.meanDb,r.linear,amber,.13)
  A.g.fillStyle=blue;A.g.globalAlpha=.38
  counts.forEach((v,i)=>A.g.fillRect(A.X(min+i*step)+.7,A.Y(v),Math.max(1,A.W/counts.length-1.4),A.bottom-A.Y(v)))
  A.g.globalAlpha=1
  A.ref(r.energy,blue,[],2.3);A.ref(r.linear,teal,[6,3],2.4);A.ref(r.meanDb,amber,[2,3],2.3)
  a.describe=x=>{const i=clamp(Math.floor((x-min)/step),0,counts.length-1)
    return fmt(min+step*i)+' 至 '+fmt(min+step*(i+1))+' dB · '+counts[i]+' 个样本'}
  const B=frame(b,c,{x:[0,180],xticks:ticks(0,180,b.w<400?4:6),y:[-40,10],yticks:[-40,-30,-20,-10,0,10],
    y2:[0,1],ylabel:'NMSE / dB',rightLabel:'相似度',xlabel:'全局相位 φ / °',left:35})
  B.ref(p.phi,c.muted)
  B.curve(r.nmseCurve,blue)
  B.curve(r.sgcsCurve,teal,{map:B.Y2,width:2.4})
  B.curve(r.cosCurve,amber,{map:B.Y2,dash:[5,4]})
  B.dot(B.X(p.phi),B.Y(Math.max(-40,r.phaseDb)),blue)
  B.dot(B.X(p.phi),B.Y2(r.sgcs),teal);B.dot(B.X(p.phi),B.Y2(r.cosine),amber)
  b.describe=x=>Math.round(x)+'° · '+db(r.nmseCurve[Math.round(x)])+' · SGCS '+r.sgcs.toFixed(3)
}

// Piecewise RGB lookup table for the distance-Doppler image. Equal colour
// intervals correspond to equal dB increments, never to percentiles.
const heatStops=[[19,29,55],[39,63,110],[40,114,145],[28,161,163],[126,201,161],[246,216,119],[255,247,199]]
function thermal(t){
  const z=clamp(t,0,1)*(heatStops.length-1),i=Math.min(heatStops.length-2,Math.floor(z))
  return 'rgb('+heatStops[i].map((v,k)=>Math.round(v+(z-i)*(heatStops[i+1][k]-v))).join(',')+')'
}
const heat=Array.from({length:256},(_,i)=>thermal(i/255))
function scale(A,label,left,width){
  for(let i=0;i<64;i++){
    A.g.fillStyle=heat[Math.floor(i*255/63)]
    A.g.fillRect(left+i*width/64,6,width/64+.4,8)
  }
  A.label(label[0],left-4,10,label[2],'right')
  A.label(label[1],left+width+4,10,label[2],'left')
}
function pilotGrid(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const A=frame(a,c,{x:[.5,14.5],y:[.5,24.5],xticks:[1,3,5,7,9,11,14],yticks:[1,4,8,12,16,20,24],
    ylabel:'子载波编号',xlabel:'符号编号 · 点击选择目标 RE',left:30})
  scale(A,['0','1',c.muted],A.right-85,66)
  const w=A.W/14,h=A.H/24
  for(let i=0;i<336;i++){
    const x=i%14+1,y=Math.floor(i/14)+1
    A.g.fillStyle=heat[Math.round(clamp(r.grid[i],0,1)*255)]
    A.g.fillRect(A.X(x-.5),A.Y(y+.5),w-.2,h-.2)
  }
  for(const [x,y] of r.pilots){
    A.g.fillStyle='#fff';A.g.fillRect(A.X(x)-2.6,A.Y(y)-2.6,5.2,5.2)
    A.g.strokeStyle='#07565b';A.g.strokeRect(A.X(x)-2.6,A.Y(y)-2.6,5.2,5.2)
  }
  const [x1,x2,y1,y2]=r.bounds
  A.g.strokeStyle='#ef9b28';A.g.lineWidth=2.4;A.g.setLineDash([7,3])
  A.g.strokeRect(A.X(x1-.5)+1,A.Y(y2+.5)+1,(x2-x1+1)*w-2,(y2-y1+1)*h-2)
  A.g.setLineDash([]);A.dot(A.X(p.symbol),A.Y(p.carrier),blue,5)
  a.describe=(x,y)=>'RE ('+Math.round(x)+', '+Math.round(y)+') · |R| '+r.grid[(clamp(Math.round(y),1,24)-1)*14+clamp(Math.round(x),1,14)-1].toFixed(3)
  const vals=r.mseCurves.flatMap(v=>Array.from(v))
  const floor=Math.max(-80,Math.floor(Math.min(-25,...vals)/5)*5)
  const B=frame(b,c,{x:[1,14],xticks:[1,3,5,7,9,11,14],y:[floor,5],yticks:ticks(floor,5,(5-floor)/5),ylabel:'归一化 MSE / dB',xlabel:'OFDM 符号编号'})
  B.ref(p.symbol,c.muted)
  for(const i of [0,1,2].filter(i=>i!==p.mode).concat(p.mode)){
    B.curve(r.mseCurves[i],c.curves[i],{width:i===p.mode?2.7:1.35,dash:i===p.mode?[]:[5,4]})
    B.dot(B.X(p.symbol),B.Y(r.mseCurves[i][p.symbol-1]),c.curves[i],3)
  }
  b.describe=x=>'符号 '+Math.round(x)+' · '+db(r.mseCurves[p.mode][Math.round(x)-1])
}

function peaks(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const xticks=[0,30,60,90,120,138],x=[0,138],xlabel='时延 k / 样点'
  const A=frame(a,c,{x,xticks,y:[-45,5],yticks:[-45,-35,-25,-15,-5,5],ylabel:'相关功率 / dB',xlabel,left:34})
  const curves=[r.single,r.pairA,r.pairB,r.hfm]
  const visible=[[0,1,2,3],[0],[1,2],[3]][p.mode]
  A.ref(p.n0,blue,[4,3],1.7)
  A.ref(r.alias,teal,[2,3],2)
  for(const i of visible){
    A.curve(curves[i],c.curves[i],{width:visible.length>2?1.18:1.8})
    const k=[r.peak,r.peakA,r.peakB,r.hfmPeak][i]
    A.dot(A.X(k),A.Y(curves[i][k]),c.curves[i])
  }
  a.describe=x=>'k = '+Math.round(x)+' · '+visible.map(i=>charts.zc[0][1][i]+' '+db(curves[i][Math.round(x)])).join(' / ')
  const names=['HFM','模均值','负根','正根','单根']
  const vals=[r.hfmPeak,r.paired,r.peakB,r.peakA,r.peak]
  const B=frame(b,c,{x,xticks,y:[-.5,4.5],yticks:[0,1,2,3,4],fy:i=>names[i],
    ylabel:'分支峰与配对估计',xlabel:'时延估计 / 样点',left:55})
  B.ref(p.n0,blue,[],1.8)
  B.ref(r.alias,teal,[5,4],2)
  vals.forEach((v,i)=>{
    const color=[c.curves[3],blue,amber,teal,blue][i],y=B.Y(i)
    B.segment(B.X(p.n0),y,B.X(v),y,color,2.6)
    B.dot(B.X(v),y,color,5)
    B.label(String(v),B.X(v)+(v>120?-9:9),y-9,c.text,v>120?'right':'left')
  })
  B.label('u⁻¹ = '+r.inv,B.right,10,c.muted,'right')
  b.describe=(_,y)=>{const i=clamp(Math.round(y),0,4);return names[i]+' '+vals[i]+' 点 · 真值 '+p.n0}
}

function satellites(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const peak=Math.max(...r.phase)
  const factor=10**Math.floor(Math.log10(peak))
  const axis=Math.ceil(peak/factor*2)*factor/2
  const A=frame(a,c,{x:[0,180],xticks:ticks(0,180,a.w<390?4:6),y:[-20,16],yticks:[-20,-12,-4,4,12,16],
    ylabel:'增益 / dB',xlabel:'反馈过期时长 / ms',y2:[0,axis],
    rightLabel:'残差 / '+(factor===1?'':factor.toExponential(0).replace('e+','e')+' ')+'°',
    ticks2:ticks(0,axis,4).map(t=>[t,fmt(t/factor)]),left:35,right:43})
  A.band(0,180,blue,.025)
  A.segment(A.left,A.Y(r.incoherent),A.right,A.Y(r.incoherent),amber,1.7,[4,3])
  A.segment(A.left,A.Y(r.ideal),A.right,A.Y(r.ideal),blue,1,[2,3])
  if(p.q<2){
    A.g.fillStyle=blue;A.g.globalAlpha=.24
    for(let j=0;j<361;j++){
      const upper=A.Y(Math.max(-20,r.high[j]))
      A.g.fillRect(A.X(j/2),upper,A.W/360+.25,A.Y(Math.max(-20,r.low[j]))-upper)
    }
    A.g.globalAlpha=1
  }
  if(p.q)A.curve(r.gain,blue,{width:1.7})
  A.curve(r.phase,teal,{map:A.Y2})
  A.ref(p.ms,c.muted)
  A.dot(A.X(p.ms),A.Y(Math.max(-20,r.actualGain)),blue)
  A.dot(A.X(p.ms),A.Y2(r.actualPhase),teal)
  a.describe=x=>{const i=Math.round(x*2);return i/2+' ms · '+db(r.gain[i])+' · '+r.phase[i].toPrecision(4)+'°'}
  const B=frame(b,c,{x:[0,r.period],xticks:ticks(0,r.period,p.s),y:[0,p.s+1],yticks:ticks(1,p.s,p.s-1),
    fy:i=>'S'+(p.s+1-i),ylabel:'分星窗口',xlabel:'循环时延 / μs',left:30})
  const fail=p.spread>r.margin
  const h=Math.min(28,B.H/(p.s+1)*.58)
  for(let i=0;i<p.s;i++){
    const lo=2*i*r.margin,hi=lo+2*r.margin,center=lo+r.margin, y=B.Y(p.s-i)
    B.g.fillStyle=blue;B.g.globalAlpha=.12
    B.g.fillRect(B.X(lo),y-h*.74,B.X(hi)-B.X(lo),1.48*h)
    B.g.globalAlpha=1
    B.segment(B.X(lo),y-h*.74,B.X(lo),y+h*.74,blue)
    B.segment(B.X(hi),y-h*.74,B.X(hi),y+h*.74,blue)
    for(const shift of [-r.period,0,r.period]){
      const x1=clamp(center+shift-p.spread,0,r.period),x2=clamp(center+shift+p.spread,0,r.period)
      if(x1===x2)continue
      B.g.fillStyle=fail?c.alert:teal;B.g.globalAlpha=.74
      B.g.fillRect(B.X(x1),y-h/2,B.X(x2)-B.X(x1),h);B.g.globalAlpha=1
    }
    B.dot(B.X(center),y,blue,3.5)
  }
  B.ref(r.cp,amber,[4,3],2)
  B.label('CP '+fmt(r.cp)+' μs',B.right,10,amber,'right')
  b.describe=x=>x.toFixed(2)+' μs · 分星单侧余量 '+(r.margin-p.spread).toFixed(2)+' μs'
}

function distance(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const xlab='双基地超额路程 / m',xticks=[0,16,32,48,63]
  const A=frame(a,c,{x:[-.5,63.5],y:[-16.5,15.5],xticks,fx:k=>Math.round(k*r.dr),
    yticks:[-16,-8,0,8,15],fy:i=>fmt(i*r.df/1000),ylabel:'多普勒 / kHz',xlabel:xlab,left:51})
  scale(A,['−75','0 dB',c.muted],A.right-105,78)
  const w=A.W/64,h=A.H/32
  for(let i=0;i<r.map.length;i++){
    A.g.fillStyle=heat[clamp(Math.round(255*(1+r.map[i]/75)),0,255)]
    A.g.fillRect(A.left+(i%64)*w,A.top+(31-Math.floor(i/64))*h,w+.5,h+.5)
  }
  A.ref(r.cp,'#ffc76b',[3,3])
  for(const [x,y] of [[0,0],[r.target,r.doppler]]){
    const u=A.X(x),v=A.Y(y)
    // Keep the centre bin visible and the direct-path marker clear of the y axis.
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      if(!x&&dx<0)continue
      for(const [stroke,width] of [['#14213b',4.5],['white',3],[x?teal:blue,1.5]]){
        A.segment(u+dx*4,v+dy*4,u+dx*11,v+dy*11,stroke,width)
      }
    }
    const caption=x?'目标':'直达'
    A.g.fillStyle='#12243ebd';A.g.fillRect(u+6,v-22,33,18)
    A.label(caption,u+10,v-13,'#fff','left',sans)
  }
  a.describe=(x,y)=>{
    const k=clamp(Math.round(x),0,63),j=clamp(Math.round(y),-16,15)
    return Math.round(k*r.dr)+' m · '+Math.round(j*r.df)+' Hz · '+db(r.map[(j+16)*64+k])
  }
  const B=frame(b,c,{x:[0,63],y:[-90,0],yticks:[-90,-75,-60,-45,-30,-15,0],xticks,
    fx:k=>Math.round(k*r.dr),ylabel:'功率 / dB',xlabel:xlab,left:36})
  B.label('f = '+fmt(r.doppler*r.df/1000)+' kHz',B.right,10,c.muted,'right')
  B.ref(r.cp,amber);B.ref(r.target,teal,[3,2],1.8)
  B.curve(r.slice,blue)
  B.dot(B.X(r.target),B.Y(Math.max(-90,r.targetDb)),teal,4.3)
  b.describe=x=>Math.round(Math.round(x)*r.dr)+' m · '+db(r.slice[Math.round(x)])
}

function arrayPlot(a,b,c,p,r){
  const [blue,teal,amber]=c.curves
  const zoom=clamp(Math.ceil((180/p.n/Math.cos(p.theta*Math.PI/180)*2+1.6*p.bw/p.fc/1000*90)/5)*5,10,90)
  const lo=Math.max(-90,p.theta-zoom),hi=Math.min(90,p.theta+zoom)
  const A=frame(a,c,{x:[lo,hi],xticks:ticks(lo,hi,4),y:[-45,0],yticks:[-45,-30,-20,-10,-3,0],
    ylabel:'归一化功率 / dB',xlabel:'到达角 θ / °',left:36})
  A.ref(p.theta,c.muted)
  A.segment(A.left,A.Y(-3),A.right,A.Y(-3),c.muted,1,[3,4])
  for(const [i,values] of [r.mid,r.low,r.high].entries()){
    A.curve(values,c.curves[i],{start:-90,step:.1,width:1.6,dash:i===0?[]:i===1?[6,2]:[3,2]})
  }
  a.describe=x=>{const i=Math.round((x+90)*10);return fmt(r.angles[i])+'° · '+[r.mid[i],r.low[i],r.high[i]].map(db).join(' / ')}
  const lower=Math.floor(Math.log10(r.naive.at(-1))),upper=Math.ceil(Math.log10(r.truth[0]))
  const B=frame(b,c,{x:[-10,25],xticks:[-10,0,10,20,25],y:[lower,upper],
    yticks:ticks(lower,upper,upper-lower),fy:e=>Number((10**e).toPrecision(1)),
    ylabel:'RMSE 下界 / °（对数轴）',xlabel:'每阵元快拍 SNR / dB',left:57})
  B.ref(p.snr,c.muted)
  B.curve(r.naive,blue,{map:n=>B.Y(Math.log10(n)),width:2.6})
  B.curve(r.truth,teal,{map:n=>B.Y(Math.log10(n)),dash:[6,4],width:2.5})
  B.dot(B.X(p.snr),B.Y(Math.log10(r.naiveDeg)),blue)
  B.dot(B.X(p.snr),B.Y(Math.log10(r.trueDeg)),teal)
  b.describe=x=>{const i=Math.round(x)+10;return r.snrs[i]+' dB · '+r.naive[i].toPrecision(3)+'° / '+r.truth[i].toPrecision(3)+'°'}
}

export const drawCharts={nmse:distribution,pilot:pilotGrid,zc:peaks,orbit:satellites,bistatic:distance,beam:arrayPlot}
