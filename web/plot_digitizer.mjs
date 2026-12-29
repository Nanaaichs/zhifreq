// Retain image coordinates, never CSS pixels, so resizing/recalibration is lossless.
export function parseTick(input, log=false) {
  let s=String(input).trim().replace(/[−–]/g,'-').replace(/\s*\^\s*/,'^')
  const power=/^10\^([+-]?\d+(?:\.\d+)?)$/.exec(s)
  const number=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)
  const value=power?10**Number(power[1]):number?Number(s):NaN
  if(!Number.isFinite(value))throw Error('请输入有效刻度，例如 0.01、1e-2 或 10^-2')
  if(log&&value<=0)throw Error('对数轴的刻度必须大于零')
  return value
}

const diff=(p,q)=>({x:p.x-q.x,y:p.y-q.y})
const cross=(p,q)=>p.x*q.y-p.y*q.x

export function calibrate(points, values, xlog=false, ylog=false) {
  if(points.length!==4||points.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))
    throw Error('请依次标定四个刻度')
  const [a,b,c,d]=points, u=diff(b,a),v=diff(d,c),det=cross(u,v)
  if(!det||Math.abs(det)<1e-4*Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y))
    throw Error('请分开选取同轴刻度，两个轴不能平行')
  const project=(n,log)=>log?Math.log10(parseTick(n,true)):parseTick(n)
  const [x1,x2,y1,y2]=values.map((n,i)=>project(n,i<2?xlog:ylog))
  if(x1===x2||y1===y2||values.length!==4)throw Error('同一轴的两个刻度值应不同')
  // Each reference pair has its own origin; the two reference lines need not
  // meet at (X1,Y1). Dual basis inversion also handles skewed scans.
  const fx=p=>cross(diff(p,a),v)/det, fy=p=>cross(u,diff(p,c))/det
  return {
    read(p){
      const tx=x1+fx(p)*(x2-x1),ty=y1+fy(p)*(y2-y1)
      const x=xlog?10**tx:tx,y=ylog?10**ty:ty
      if(!Number.isFinite(x)||!Number.isFinite(y)||(xlog&&!x)||(ylog&&!y))throw Error('取点超出数值范围，请复核标定')
      return {x,y}
    },
    pixel({x,y}){
      const i=(project(x,xlog)-x1)/(x2-x1),j=(project(y,ylog)-y1)/(y2-y1)-fy(a)
      return {x:a.x+u.x*i+v.x*j,y:a.y+u.y*i+v.y*j}
    }
  }
}

export function delta(a,b) {
  const ratio=a.y>0&&b.y>0?b.y/a.y:null
  return {dx:b.x-a.x,dy:b.y-a.y,ratio,db:ratio===null?null:10*Math.log10(ratio)}
}

export function exportPoints(series,format) {
  const py=format==='numpy',csv=format==='csv'
  const lines=csv?['series,x,y']:py?['import numpy as np']:[]
  for(const [i,s] of series.entries()){
    const name=String(s.name||'Curve '+(i+1)).replace(/[\x00-\x1f]/g,' ').trim()
    const quoted='"'+name.replace(/^[=+@\t-]/,"'$&").replace(/"/g,'""')+'"'
    const pairs=s.points.map(({x,y})=>{
      if(![x,y].every(Number.isFinite))throw Error('存在无效采样点')
      return [x,y].map(n=>String(Number(n.toPrecision(12)))).join(', ')
    })
    if(csv)lines.push(...pairs.map(t=>quoted+','+t.replace(', ',',')))
    else {
      lines.push((py?'# ':'% ')+name+'  [X, Y]')
      lines.push('curve_'+(i+1)+' = '+(py
        ?'np.array(['+pairs.map(t=>'['+t+']').join(', ')+'], dtype=float).reshape(-1, 2)'
        :'['+pairs.join('; ')+'];'))
    }
  }
  return lines.join('\n')+'\n'
}
