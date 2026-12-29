// Short-preamble and satellite experiments. All internal times are seconds.
const N=139, TAU=2*Math.PI, RAD=Math.PI/180
const mod=n=>(n%N+N)%N
const dB=x=>10*Math.log10(Math.max(1e-24,x))
const vector=()=>new Float64Array(2*N) // interleaved real and imaginary parts
const roots=new Map(), waveforms=new Map()

function rootsFor(u){
  if(roots.has(u))return roots.get(u)
  const a=vector(), b=vector(), sum=vector()
  let inv=1, energy=0
  while(inv<N && u*inv%N!==1)inv++
  if(inv===N)throw new RangeError('ZC 根必须与 139 互素')
  for(let n=0;n<N;n++){
    // Positive chirp and positive delay lag k give k = n0 - eps/u (mod N).
    const angle=TAU*mod(u*n*(n+1)/2)/N
    a[2*n]=b[2*n]=Math.cos(angle)
    a[2*n+1]=Math.sin(angle)
    b[2*n+1]=-a[2*n+1]
    sum[2*n]=2*a[2*n]
    energy+=sum[2*n]**2
  }
  const scale=Math.sqrt(N/energy)
  for(let n=0;n<N;n++)sum[2*n]*=scale
  const result={a,b,sum,inv}
  roots.set(u,result)
  return result
}

function logarithmicPreamble(bw){
  if(waveforms.has(bw))return waveforms.get(bw)
  // Eq. (6) shape, normalized beta and unit identity parameter. Direct 139-point
  // IDFT (prime length) on consecutive centered tones, scaled to energy N.
  const beta=-.65, x=vector()
  for(let k=0;k<bw;k++){
    const f=k-(bw-1)/2, phase=TAU*Math.log1p(beta*k/bw)/beta
    for(let n=0;n<N;n++){
      const angle=phase+TAU*f*n/N
      x[2*n]+=Math.cos(angle)/Math.sqrt(bw)
      x[2*n+1]+=Math.sin(angle)/Math.sqrt(bw)
    }
  }
  let papr=0
  for(let n=0;n<N;n++)papr=Math.max(papr,x[2*n]**2+x[2*n+1]**2)
  // At zero CFO |S| is flat over bw bins, giving an exact Dirichlet cut.
  let l=0,r=N/bw
  for(let i=0;i<36;i++){
    const mid=(l+r)/2
    if((Math.sin(Math.PI*bw*mid/N)/(bw*Math.sin(Math.PI*mid/N)))**2>.5)l=mid
    else r=mid
  }
  const result={x,papr:dB(papr),width:l+r}
  waveforms.set(bw,result)
  return result
}

function receiveAll(inputs,n0,eps,snr,seed){
  const outputs=inputs.map(vector)
  const sigma=10**(-snr/20)
  // Reuse each circular Gaussian draw across designs for a paired comparison.
  function rand(){
    let z=seed=(seed+0x6D2B79F5)>>>0
    z=Math.imul(z^(z>>>15),z|1)
    z^=z+Math.imul(z^(z>>>7),z|61)
    return ((z^(z>>>14))>>>0)/4294967296
  }
  for(let n=0;n<N;n++){
    const radius=sigma*Math.sqrt(-Math.log(1-rand())), angle=TAU*rand()
    const wr=radius*Math.cos(angle), wi=radius*Math.sin(angle)
    const c=Math.cos(TAU*eps*n/N), s=Math.sin(TAU*eps*n/N), j=2*mod(n-n0)
    for(let a=0;a<inputs.length;a++){
      const x=inputs[a]
      outputs[a][2*n]=c*x[j]-s*x[j+1]+wr
      outputs[a][2*n+1]=s*x[j]+c*x[j+1]+wi
    }
  }
  return outputs
}

/** @returns {[Float64Array, number]} Normalized correlation in dB and its peak index. */
function matched(y,x){
  const power=new Float64Array(N)
  let peak=0
  for(let k=0;k<N;k++){
    let re=0, im=0, j=k?2*(N-k):0
    for(let i=0;i<2*N;i+=2){
      re+=y[i]*x[j]+y[i+1]*x[j+1]
      im+=y[i+1]*x[j]-y[i]*x[j+1]
      j+=2
      if(j===2*N)j=0
    }
    power[k]=dB((re*re+im*im)/(N*N))
    if(power[k]>power[peak])peak=k
  }
  return [power,peak]
}

export function zc({u=7,n0=37,eps=1,snr=8,seed=139,bw=105}={}){
  const {a,b,sum,inv}=rootsFor(u)
  const {x,papr,width}=logarithmicPreamble(bw)
  const [ys,yp,yh]=receiveAll([a,sum,x],n0,eps,snr,seed)
  const [single,peak]=matched(ys,a)
  const [pairA,peakA]=matched(yp,a), [pairB,peakB]=matched(yp,b)
  const [hfm,hfmPeak]=matched(yh,x)
  const alias=mod(n0-inv*Math.round(eps)), paired=mod(70*(peakA+peakB))
  const tie=Math.abs(eps-Math.round(eps))>.499999
  const metrics=[
    ['单根峰位',peak+' 点','理论 '+alias+' · 真值 '+n0],
    ['配对解算',paired+' 点','两支峰位 '+peakA+' / '+peakB],
    ['HFM 峰位',hfmPeak+' 点','真值处 '+hfm[n0].toFixed(1)+' dB'],
    ['HFM 半功率宽度',width.toFixed(2)+' 点','零频偏 · '+bw+' 个占用频点']
  ]
  const diagnosis=[
    '根逆元为 '+inv+'，'+(tie?'半格频偏产生等高双峰，竖线只标向上取整的一支。':
      '单根实测峰'+(peak===alias?'落在理论位置':'偏离无噪理论位置')+'，'+(peak===n0?'本次定时正确。':'若据此发 TA 将误判。')),
    '模 139 下除以 2 等价于乘 70。两支峰之和为 '+(peakA+peakB)+'，解得 '+paired+' 点，'+
      (paired===n0?'本次对称峰移相抵。':'互扰、噪声或分数频偏使两支未能配对。'),
    'HFM '+(hfmPeak===n0?'峰仍在真值处':'本次也有峰移')+'，时域采样峰均功率比 '+papr.toFixed(1)+' dB。窄带会展宽主瓣，峰位稳定也需核算功放回退。'
  ].join('')
  return {single,pairA,pairB,hfm,peak,peakA,peakB,paired,hfmPeak,alias,inv,papr,width,metrics,diagnosis}
}


// Polar circular passes. gamma_min and phase at the last measurement (degrees).
/** @type {Array<[number, number]>} */
const paths=[[.3,.7],[1.7,-3.6],[1.1,2.4],[2.1,-1.9],[.9,4.4]]
const earth=6371000, mu=3.986004418e14, light=299792458

function geometry(h,q,[gamma,theta]){
  const rs=earth+1000*h, omega=Math.sqrt(mu/rs**3)
  const amp=2*rs*earth*Math.cos(gamma*RAD)
  // Expand D=d^2 first. For orders 1..3 solve P^2=D recursively, where
  // P is the Taylor predictor of d. Direct d-P loses the entire short-time
  // third-order residual: evaluate (D-P^2)/(d+P) instead.
  const coef=new Float64Array(11), p=new Float64Array(4)
  coef[0]=(1000*h)**2+4*rs*earth*(Math.sin(gamma*RAD/2)**2+Math.cos(gamma*RAD)*Math.sin(theta*RAD/2)**2)
  coef[1]=amp*omega*Math.sin(theta*RAD)
  coef[2]=amp*omega**2*Math.cos(theta*RAD)/2
  for(let i=3;i<=10;i++)coef[i]=-(omega**2)*coef[i-2]/(i*(i-1))
  p[0]=Math.sqrt(coef[0])
  for(let i=1;i<=q;i++){
    let cross=0
    for(let k=1;k<i;k++)cross+=p[k]*p[i-k]
    p[i]=(coef[i]-cross)/(2*p[0])
  }
  for(let i=0;i<=q;i++)for(let j=0;j<=q;j++){
    if(i+j>q)coef[i+j]-=p[i]*p[j]
  }
  return {p,coef}
}

function residual({p,coef},t,q){
  const pred=p[0]+t*(p[1]+t*(p[2]+t*p[3]))
  // |omega*t| < 2.1e-4. Remainder of the degree-10 expansion of d^2
  // is below 1e-32 m^2 throughout this experiment.
  let diff=coef[10]
  for(let i=9;i>q;i--)diff=diff*t+coef[i]
  for(let i=0;i<=q;i++)diff*=t
  return diff/(Math.sqrt(pred*pred+diff)+pred)
}

function angleValue(x){
  return (x>=10000||x>0&&x<.01?x.toExponential(2):x.toFixed(2))+'°'
}

export function orbit({s=2,h=350,fc=2,ms=80,q=1,comb=60,spread=2}={}){
  const sats=paths.slice(0,s).map(path=>geometry(h,q,path))
  const w=-TAU*fc*1e9/light
  let maxAngle=0
  function at(t){
    let re=0,im=0
    maxAngle=0
    for(let i=0;i<s;i++){
      const angle=w*residual(sats[i],t,q)
      maxAngle=Math.max(maxAngle,Math.abs(angle))
      re+=Math.cos(angle)
      im+=Math.sin(angle)
    }
    return re*re+im*im
  }
  const phase=new Float64Array(361), gain=new Float64Array(361)
  const low=new Float64Array(361), high=new Float64Array(361)
  for(let i=0;i<=360;i++){
    const power=at(i/2000)
    gain[i]=dB(power)
    phase[i]=maxAngle/RAD
    let minPower=power,maxPower=power
    // For uncompensated Doppler, one pixel may contain hundreds of cycles.
    // Show only sampled extrema; stagger the samples to avoid coherent aliasing.
    const count=q===0?32:q===1?8:0
    for(let j=0;j<count;j++){
      const fraction=(j+(.61803398875*(j+count*i)%1))/count
      const t=(i+fraction-.5)/2000
      if(t<0||t>.18)continue
      const v=at(t)
      minPower=Math.min(minPower,v)
      maxPower=Math.max(maxPower,v)
    }
    low[i]=dB(minPower)
    high[i]=dB(maxPower)
  }
  const actualGain=dB(at(ms/1000)), actualPhase=maxAngle/RAD
  const ideal=20*Math.log10(s), incoherent=10*Math.log10(s)
  const period=1000/comb, margin=period/(2*s), cp=144*1e6/(2048*15000)
  const limit=spread>margin, beyond=spread>cp
  const metrics=[
    ['最差单星相位残差',angleValue(actualPhase),'未卷绕 · '+ms+' ms'],
    ['相干合成增益',actualGain.toFixed(2)+' dB','同相 '+ideal.toFixed(2)+' dB'],
    ['无模糊周期',period.toFixed(2)+' μs','相邻梳齿 '+comb+' kHz'],
    ['分星净余量',(margin-spread).toFixed(2)+' μs','单侧上限 '+margin.toFixed(2)+' μs']
  ]
  const diagnosis=[
    limit?(beyond?'分星窗与循环前缀均越界。':'尚未超出 CP，却已越过分星边界。')+
      '单侧越界 '+(spread-margin).toFixed(2)+' μs，可能把路径错归邻星。':
      (beyond?'分星窗仍足够，路径已超出 CP。':'路径仍在分星窗和 CP 内。'),
    '各星等幅且单星功率不变，当前较理想同相合成损失 '+(ideal-actualGain).toFixed(2)+
      ' dB。'+(actualGain<incoherent?'瞬时功率已低于独立随机相位的平均功率。':'相消取决于相对相位，共同旋转不损失合成功率。'),
    q===0?'零阶相位旋转过快，阴影仅为每格加密采样的增益范围。':'假定轨道参数精确，未计星历、相位测量和时钟误差。'
  ].join('')
  return {phase,gain,low,high,actualGain,actualPhase,ideal,incoherent,period,margin,cp,metrics,diagnosis}
}
