// Real-valued displays are derived from complex samples or a covariance model.
// The pilot curves are analytic baselines, not predictions of a trained CNN.
const PI = Math.PI
const db = ratio => 10 * Math.log10(ratio)
const fmt = x => (x === -Infinity ? '−∞' : (Math.abs(x) < .005 ? 0 : x).toFixed(2)) + ' dB'

function random(seed) {
  let x = (seed >>> 0) || 0x6d2b79f5
  return () => {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    return ((x >>> 0) + .5) / 4294967296
  }
}

// For a nonzero complex scalar channel h and additive error e, each point
// represents one independent subband. Rician E|h|² = 1, E|e|² = 1/SNR
// except on a fixed-size random subset where the error power rises by 20 dB.
export function nmse({m, k, snr, out, phi, angle, seed = 42}) {
  const rng = random(seed)
  const K = 10 ** (k / 10)
  const los = Math.sqrt(K / (K + 1))
  const errScale = 10 ** (-snr / 10)
  const outliers = Math.round(m * out / 100)
  const order = Array.from({length:m}, (_, i) => i)
  for (let i=m-1; i>0; i--) {
    const j = Math.floor(rng() * (i+1))
    const x = order[i]
    order[i] = order[j]
    order[j] = x
  }
  const dbSamples = []
  let sumH = 0, sumE = 0, sumRatio = 0, sumDb = 0
  for (let i=0; i<m; i++) {
    const radius = Math.sqrt(-Math.log(rng()) / (K+1))
    const a = 2*PI*rng()
    const h2 = (los + radius*Math.cos(a))**2 + (radius*Math.sin(a))**2
    // |CN(0,σ²)|² is exponential; the error phase cancels in all three ratios.
    const e2 = -Math.log(rng()) * errScale * (order[i] < outliers ? 100 : 1)
    const ratio = e2 / h2
    const sample = db(ratio)
    dbSamples.push(sample)
    sumH += h2
    sumE += e2
    sumRatio += ratio
    sumDb += sample
  }
  const energy = db(sumE/sumH), linear = db(sumRatio/m), meanDb = sumDb/m
  const jensen = linear - meanDb
  const min = 5 * Math.floor(Math.min(...dbSamples)/5)
  const max = 5 * Math.ceil(Math.max(...dbSamples)/5)
  const step = (max-min)/32
  const counts = Array(32).fill(0)
  for (const value of dbSamples) counts[Math.min(31,Math.floor((value-min)/step))]++

  // By unitary invariance choose v = [1,0] and vhat = exp(jφ)[cos β,sin β].
  // Keep the exact -Infinity at zero error. Only the plotted axis may clip it.
  const cosine = angle === 90 ? 0 : Math.cos(angle*PI/180)
  const sgcs = cosine**2
  const mseDb = deg => db(2*(1-cosine*Math.cos(deg*PI/180)))
  const phaseDb = mseDb(phi)
  const nmseCurve = Array.from({length:181}, (_, deg) => mseDb(deg))
  return {
    energy, linear, meanDb, jensen, dbSamples, hist:{min,max,step,counts}, outliers,
    phaseDb, sgcs, cosine, nmseCurve, sgcsCurve:Array(181).fill(sgcs), cosCurve:Array(181).fill(cosine),
    metrics:[
      ['线性均值取 dB', fmt(linear), '总能量比 ' + fmt(energy)],
      ['琴生差', fmt(jensen), '逐样本 dB 均值 ' + fmt(meanDb)],
      ['向量重建 NMSE', fmt(phaseDb), '同方向反相时 +6.02 dB'],
      ['平方 SGCS', sgcs.toFixed(3), '未平方 ' + cosine.toFixed(3)]
    ],
    diagnosis:`本次 ${m} 个样本含 ${outliers} 个困难样本。先取对数再平均，读数降低 ${fmt(jensen)}。总能量比按真值功率加权，比等权线性口径${energy>linear?'高':'低'} ${fmt(Math.abs(energy-linear))}。右图固定方向扰动 ${angle}°，旋转 ${phi}° 后向量重建误差为 ${fmt(phaseDb)}，全局相位不改变相似度。省去平方会将读数抬高 ${(cosine-sgcs).toFixed(3)}。`
  }
}

// J0(x) = (1/π) ∫₀^π cos(x cos θ) dθ. The angular midpoint rule avoids
// cancellation in the power series at large x. Grid domain |x| < 76.
const directions = Float64Array.from({length:96}, (_, i) => Math.cos(PI*(i+.5)/96))
export function j0(x) {
  let sum = 0
  for (let i=0; i<directions.length; i++) sum += Math.cos(x*directions[i])
  return sum / directions.length
}

const NT = 14, NF = 24
const NOISE = .01 // 20 dB pilot SNR, channel power normalized to one
// DeepRx Table I and Fig. 3, unit stride, two spatial kernels per block.
// Per-axis radius: input + output + 2 * sum(block dilation).
const dilation = [[1,1],[1,1],[2,3],[2,3],[2,3],[3,6],[2,3],[2,3],[2,3],[1,1],[1,1]]
const radii = [0,1].map(i => dilation.reduce((s,d) => s+2*d[i], 2))

// Conditional variance 1 - kᴴC⁻¹k = 1 - ||L⁻¹k||² for C=LLᴴ. The 2-D
// kernel is J0(2πfDΔt) / (1 + j 2πστΔf) for a one-sided exponential PDP.
function pilotBound(points, rt, scale) {
  const n = points.length
  const re = new Float64Array(n*n), im = new Float64Array(n*n)
  const u = new Float64Array(n), v = new Float64Array(n)
  for (let i=0; i<n; i++) {
    const [ti, fi] = points[i]
    for (let j=0; j<=i; j++) {
      const [tj, fj] = points[j]
      const x = scale*(fi-fj)
      let a = rt[Math.abs(ti-tj)]/(1+x*x), b = -a*x
      for (let k=0; k<j; k++) {
        const s = i*n+k, t = j*n+k
        a -= re[s]*re[t]+im[s]*im[t]
        b -= im[s]*re[t]-re[s]*im[t]
      }
      if (i===j) re[i*n+i] = Math.sqrt(a+NOISE)
      else {
        re[i*n+j] = a/re[j*n+j]
        im[i*n+j] = b/re[j*n+j]
      }
    }
  }
  return (symbol,carrier) => {
    let explained = 0
    for (let i=0; i<n; i++) {
      const [ti,fi] = points[i]
      const x = scale*(fi-carrier)
      let a = rt[Math.abs(ti-symbol)]/(1+x*x), b = -a*x
      for (let k=0; k<i; k++) {
        const s = i*n+k
        a -= re[s]*u[k]-im[s]*v[k]
        b -= im[s]*u[k]+re[s]*v[k]
      }
      u[i] = a/re[i*n+i]
      v[i] = b/re[i*n+i]
      explained += u[i]**2+v[i]**2
    }
    return db(1-explained) // Empty footprint → zero-mean prior, MSE=1.
  }
}

export function pilot({fc,speed,scs,tau,columns,spacing,mode,symbol=9,carrier=14}) {
  const fd = fc*1e9 * (speed/3.6) / 299792458
  const symbolPeriod = .001 * (15/scs) / NT // slot duration divided by 14, mean normal CP
  const scale = 2*PI * tau*1e-9 * scs*1000
  const rt = Array.from({length:NT}, (_,d) => j0(2*PI*fd*d*symbolPeriod))
  const grid = Array.from({length:NT*NF}, (_,i) =>
    Math.abs(rt[Math.abs(i%NT+1-symbol)]) / Math.hypot(1, scale*(Math.floor(i/NT)+1-carrier)))
  const pilots = []
  for (const t of columns===2 ? [3,12] : [3]) {
    for (let f=1; f<=NF; f+=spacing) pilots.push([t,f])
  }
  const nearest = pilots.reduce((p,q) => Math.abs(q[1]-carrier)<Math.abs(p[1]-carrier) ? q : p)
  const window = t => pilots.filter(([i,j]) => Math.abs(i-t)<=3 && Math.abs(j-carrier)<=3)
  const selected = mode===0 ? [nearest] : mode===1 ? window(symbol) : pilots
  const [dt,df] = mode===2 ? radii : [3,3]
  const bounds = mode===0 ? [nearest[0],nearest[0],nearest[1],nearest[1]]
    : [Math.max(1,symbol-dt), Math.min(NT,symbol+dt),Math.max(1,carrier-df),Math.min(NF,carrier+df)]
  const field = mode===0 ? [1,1] : [2*dt+1,2*df+1]
  const padding = 1-((bounds[1]-bounds[0]+1)*(bounds[3]-bounds[2]+1))/(field[0]*field[1])
  const deep = pilotBound(pilots, rt, scale)
  const local = new Map()
  const mseCurves = [[],[],[]]
  const freqGap = scale*(nearest[1]-carrier)
  for (let t=1; t<=NT; t++) {
    const points = window(t)
    const key = points[0]?.[0] || 0 // 3 and 12 are farther apart than the shallow span.
    if (!local.has(key)) local.set(key, pilotBound(points,rt,scale))
    mseCurves[0].push(db(2+NOISE - 2*rt[Math.abs(t-3)]/(1+freqGap**2)))
    mseCurves[1].push(local.get(key)(t,carrier))
    mseCurves[2].push(deep(t,carrier))
  }
  const mse = mseCurves[mode][symbol-1]
  const rho = Math.max(0,...selected.map(([t,f]) => grid[(f-1)*NT+t-1]))
  const detail = mode===0 ? '单列复制只取符号 3 上频率最近的一个导频。'
    : selected.length ? '可见导频支持协方差插值。曲线仅量化可见性，不代表训练后的网络性能。'
      : '当前窗口无导频，线性估计退回零均值先验，归一化误差为 0 dB。'
  return {
    grid, pilots, bounds, field, mseCurves, padding, fd, mse, rho, selected, symbolPeriod,
    metrics:[
      ['最大多普勒频移', fd.toFixed(1)+' Hz', '平均符号时长 '+(symbolPeriod*1e6).toFixed(2)+' μs'],
      ['可见导频', selected.length+' / '+pilots.length, '最大相关模 '+rho.toFixed(3)],
      ['补零占比', (padding*100).toFixed(1)+'%', '理论跨度 '+field.join(' × ')+' RE'],
      ['目标 RE 归一化 MSE', fmt(mse), '单列复制 '+fmt(mseCurves[0][symbol-1])]
    ],
    diagnosis:`第 ${symbol} 个符号、第 ${carrier} 个子载波${pilots.some(([t,f])=>t===symbol && f===carrier)?'本身是导频':'是数据位置'}。${detail}${padding>.5?' 理论窗口大部分超出时频网格，补零比例只刻画几何面积，不等于误差增幅。':''}${fd/(scs*1000)>.1?' 多普勒频移已超过子载波间隔的十分之一，本例忽略子载波间干扰，不能直接外推链路性能。':''}`
  }
}
