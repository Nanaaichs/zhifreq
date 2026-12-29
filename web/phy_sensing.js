// Deterministic complex-baseband experiments. All powers are referred to
// the ideal direct path or the normalized coherent array, never the map max.
const tau = 2 * Math.PI
const rad = Math.PI / 180
const db = p => 10 * Math.log10(Math.max(1e-12, p))
const show = n => (Math.abs(n) < .05 ? 0 : n).toFixed(1) + ' dB'
const N = 64, M = 32, CP = 10, L = N + CP, OS = 4, DOPPLER = 5
const SCS = 30000, FS = N * SCS, DR = 299792458 / FS, DF = FS / (M * L)
const size = M * N

function generator(seed) {
  let x = seed >>> 0
  return () => {
    x = (x + 0x6d2b79f5) >>> 0
    let z = Math.imul(x ^ x >>> 15, 1 | x)
    z ^= z + Math.imul(z ^ z >>> 7, z | 61)
    return ((z ^ z >>> 14) >>> 0) / 4294967296
  }
}

// Split-complex, radix-2. Strided columns avoid transposing the periodogram.
function plan(n) {
  const rev = new Uint16Array(n), cos = new Float64Array(n), sin = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    rev[i] = (rev[i >> 1] >> 1) | ((i & 1) * n / 2)
    cos[i] = Math.cos(tau * i / n)
    sin[i] = Math.sin(tau * i / n)
  }
  return {n, rev, cos, sin}
}
const slow = plan(M), fast = plan(N), dac = plan(N * OS)

function fft(re, im, {n, rev, cos, sin}, inverse, off = 0, step = 1) {
  for (let j = 0; j < n; j++) {
    if (rev[j] <= j) continue
    const a = off + j * step, b = off + rev[j] * step
    const r = re[a], i = im[a]
    re[a] = re[b]; im[a] = im[b]
    re[b] = r; im[b] = i
  }
  for (let h = 1; h < n; h *= 2) {
    const delta = n / (2 * h)
    for (let base = 0; base < n; base += 2 * h) {
      for (let j = 0; j < h; j++) {
        const a = off + (base + j) * step, b = a + h * step
        const c = cos[j * delta], s = (inverse ? 1 : -1) * sin[j * delta]
        const r = c * re[b] - s * im[b], i = s * re[b] + c * im[b]
        re[b] = re[a] - r; im[b] = im[a] - i
        re[a] += r; im[a] += i
      }
    }
  }
  if (inverse) for (let j = 0; j < n; j++) {
    const u = off + j * step
    re[u] /= n; im[u] /= n
  }
}

let cached
function waveform(seed) {
  if (cached?.seed === seed) return cached
  const rand = generator(seed)
  const txR = new Float64Array((M + 1) * L * OS), txI = new Float64Array(txR.length)
  const re = new Float64Array(dac.n), im = new Float64Array(dac.n)
  const xr = new Float64Array(size), xi = new Float64Array(size)
  const nr = new Float64Array(size), ni = new Float64Array(size)
  const ranks = new Uint16Array(size), turn = new Uint8Array(size), data = []
  // One preceding symbol makes the excess-delay ISI physical, including m=0.
  for (let m = -1; m < M; m++) {
    re.fill(0); im.fill(0)
    for (let k = 0; k < N; k++) {
      const bin = k < N / 2 ? k : dac.n + k - N
      re[bin] = rand() < .5 ? -Math.SQRT1_2 : Math.SQRT1_2
      im[bin] = rand() < .5 ? -Math.SQRT1_2 : Math.SQRT1_2
      if (m < 0) continue
      const i = m * N + k
      xr[i] = re[bin]; xi[i] = im[bin]
      if ((m & 3) || (k & 3)) data.push(i)
      const a = Math.sqrt(-Math.log(1 - rand()) * 10 ** (-45 / 10)), phi = rand() * tau
      nr[i] = a * Math.cos(phi); ni[i] = a * Math.sin(phi)
    }
    fft(re, im, dac, true)
    for (let j = 0; j < OS * L; j++) {
      const bin = (j + dac.n - CP * OS) % dac.n
      const ptr = (m + 1) * L * OS + j
      txR[ptr] = re[bin] * dac.n / Math.sqrt(N)
      txI[ptr] = im[bin] * dac.n / Math.sqrt(N)
    }
  }
  // Nested disjoint subsets keep every other random quantity fixed as SER varies.
  for (let j = data.length - 1; j >= 0; j--) {
    const k = Math.floor((j + 1) * rand())
    const ptr = data[k]
    data[k] = data[j]
    ranks[ptr] = j + 1 // zero = known pilot
    turn[ptr] = 1 + Math.floor(3 * rand())
  }
  cached = {seed, txR, txI, xr, xi, nr, ni, ranks, turn, dataCount:data.length}
  return cached
}

export function bistatic({gap=30, ratio=.8, drift=0, sfo=0, mode=2, ser=3, seed=2718}={}) {
  const {txR, txI, xr, xi, nr, ni, ranks, turn, dataCount} = waveform(seed)
  const target = Math.round(ratio * CP), amp = 10 ** (-gap / 20)
  const referenceCount = mode === 0 ? size - dataCount : size
  const errors = mode === 2 ? Math.round(dataCount * ser / 100) : 0
  const re = new Float64Array(size), im = new Float64Array(size)
  const er = new Float64Array(N), ei = new Float64Array(N)
  const invRate = 1 / (1 + sfo * 1e-6)
  let correctR = 0, correctI = 0, contaminated = 0
  for (let m = 0; m < M; m++) {
    const off = m * N
    contaminated = 0
    for (let n = 0; n < N; n++) {
      const t = (m * L + CP + n) * invRate
      if (t - target < m * L) contaminated++
      const u = (t + L) * OS, a = Math.floor(u), b = a - target * OS, frac = u - a
      // Evaluate the concatenated CP-bearing waveform at the drifting ADC times.
      const dr = txR[a] * (1 - frac) + txR[a+1] * frac
      const di = txI[a] * (1 - frac) + txI[a+1] * frac
      const tr = txR[b] * (1 - frac) + txR[b+1] * frac
      const ti = txI[b] * (1 - frac) + txI[b+1] * frac
      const phase = drift * rad * t / L
      const echoPhase = phase + tau * DOPPLER * t / (M * L)
      const c = Math.cos(phase), s = Math.sin(phase)
      const ec = amp * Math.cos(echoPhase), es = amp * Math.sin(echoPhase)
      er[n] = tr * ec - ti * es
      ei[n] = ti * ec + tr * es
      re[off+n] = dr * c - di * s + er[n] + nr[off+n]
      im[off+n] = dr * s + di * c + ei[n] + ni[off+n]
    }
    fft(re, im, fast, false, off)
    fft(er, ei, fast, false)
    for (let k = 0; k < N; k++) {
      const i = off + k
      if (mode === 0 && ranks[i]) {
        re[i] = im[i] = 0
        continue
      }
      let x = xr[i], y = xi[i]
      if (ranks[i] && ranks[i] <= errors) {
        if (turn[i] === 1) {x = -xi[i]; y = xr[i]}
        else if (turn[i] === 2) {x = -xr[i]; y = -xi[i]}
        else {x = xi[i]; y = -xr[i]}
      }
      const r = re[i]
      re[i] = r * x + im[i] * y
      im[i] = im[i] * x - r * y
      // Project only the simulated echo onto its physical bin. This oracle
      // diagnostic never enters the received-data periodogram.
      const hR = er[k] * x + ei[k] * y, hI = ei[k] * x - er[k] * y
      const f = (k * target - m * DOPPLER * (N / M)) & (N - 1)
      correctR += hR * fast.cos[f] - hI * fast.sin[f]
      correctI += hI * fast.cos[f] + hR * fast.sin[f]
    }
    fft(re, im, fast, true, off)
  }
  for (let l = 0; l < N; l++) fft(re, im, slow, false, l, N)
  const map = new Float64Array(size)
  let background = 0, count = 0, maxSide = 0
  const scale = N / (referenceCount ** 2)
  for (let d = -M/2; d < M/2; d++) {
    for (let l = 0; l < N; l++) {
      const i = ((d + M) % M) * N + l
      const power = (re[i] ** 2 + im[i] ** 2) * scale
      map[(d + M/2) * N + l] = db(power)
      if (d === DOPPLER && Math.abs(l - target) > 1) maxSide = Math.max(maxSide, power)
      if (Math.abs(d) <= 1 && Math.min(l, N-l) <= 1) continue
      if (Math.abs(d - DOPPLER) <= 1 && Math.abs(l-target) <= 1) continue
      background += power; count++
    }
  }
  const slice = map.subarray((DOPPLER + M/2)*N, (DOPPLER + M/2 + 1)*N)
  const targetDb = slice[target], floorDb = db(background / count)
  const echoDb = db((correctR ** 2 + correctI ** 2) / (N * referenceCount ** 2))
  const pslr = targetDb - db(maxSide), scnr = echoDb - floorDb
  const offset = drift * M * invRate / 360
  const ref = mode === 0 ? '稀疏导频使距离每 16 格、多普勒每 8 格出现等高副本。'
    : mode === 1 ? '理想参考保留全部资源，仍受失步与跨符号干扰。'
    : errors === 0 ? '重构无误，所用参考与 Genie 理想数据完全相同。'
    : '在 '+dataCount+' 个数据符号中注入 '+errors+' 个错误，强直达径的残留会污染弱峰。'
  const shift = (drift ? '公共频偏使两峰同移 '+offset.toFixed(2)+' 个多普勒格。' : '') +
    (sfo ? '帧末采样提前 '+((1-invRate) * M * L).toFixed(2)+' 个样点。' : '')
  const limit = contaminated ? '末窗有 '+contaminated+' 个样点跨入前一符号。' : '目标仍在循环延拓区内。'
  return {
    map, slice, target, doppler:DOPPLER, cp:CP, dr:DR, df:DF, pslr, scnr, targetDb, floorDb,
    echoDb, referenceCount, errors, contaminated,
    metrics:[
      ['目标格功率', show(targetDb), '理想相对功率 −'+gap+' dB'],
      ['切片峰旁比', show(pslr), '真值格与最强旁瓣之比'],
      ['等效信杂噪比', show(scnr), '平均背景 '+show(floorDb)],
      ['末窗跨界样点', contaminated+' / '+N, '有效参考 '+referenceCount+' RE']
    ],
    diagnosis:ref+shift+limit+(pslr<=0?' 切片中存在不弱于真值格的竞争峰。':'')
  }
}

// Real centered Dirichlet sum, including its signed limit at 2π multiples.
function kernel(n, x) {
  const den = Math.sin(x / 2)
  if (Math.abs(den) < 1e-10) return n * (Math.round(x / tau) * (n - 1) % 2 ? -1 : 1)
  return Math.sin(n * x / 2) / den
}

function pattern(n, u0, u, ratio, ttd) {
  const x = Math.PI * (ratio * u - u0)
  if (!ttd || ratio === 1) return (kernel(n, x) / n) ** 2
  // The phase shifters handle the offset within each 8-element subarray.
  // Each group center, including the last short group, follows a true delay.
  const y = Math.PI * ratio * (u - u0)
  const full = n >> 3, tail = n % 8
  const a = kernel(8, x) * kernel(full, 8 * y)
  if (!tail) return (a / n) ** 2
  const b = kernel(tail, x)
  return (a*a + b*b + 2*a*b*Math.cos(n*y/2)) / (n*n)
}

// Exact frequency integral of normalized on-target power for flat spectra.
// Each pair of antennas contributes sinc(B times the residual delay).
function bandGain(n, u0, fractional, ttd) {
  const positions = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    const first = 8 * (j >> 3)
    const center = first + (Math.min(n-first,8) - 1) / 2
    positions[j] = ttd ? j - center : j
  }
  let total = n
  const slope = Math.PI * fractional * u0 / 2
  for (let i = 0; i < n; i++) for (let j = i+1; j < n; j++) {
    const x = slope * (positions[j] - positions[i])
    total += 2 * (x === 0 ? 1 : Math.sin(x)/x)
  }
  return total / (n*n)
}

// Narrowband receive experiment, one snapshot. Noise variance is 1/rho,
// |alpha| = 1. Form D=[alpha da/dtheta, a, i a] in real coordinates.
function information(n, theta, centered) {
  const origin = centered ? (n - 1)/2 : 0
  const ar = Math.cos(.7), ai = Math.sin(.7)
  let aa = 0, da = 0, dbeta = 0, dd = 0
  for (let j = 0; j < n; j++) {
    const q = Math.PI * (j-origin)
    const arg = q * Math.sin(theta), slope = q * Math.cos(theta)
    const x = Math.cos(arg), y = Math.sin(arg)
    const dr = -slope * (ar * y + ai * x)
    const di = slope * (ar * x - ai * y)
    aa += x*x + y*y
    da += dr*x + di*y
    dbeta += di*x - dr*y
    dd += dr*dr + di*di
  }
  // Re(a^H i a)=0, so the nuisance block is aa I_2 before scaling.
  return {dd, da, dbeta, aa, schur:dd - (da*da + dbeta*dbeta) / aa}
}

const angularGrid = Float64Array.from({length:1801}, (_, j) => (j-900)/10)
const uGrid = angularGrid.map(a => Math.sin(a * rad))
const snrGrid = Float64Array.from({length:36}, (_, j) => j - 10)

export function beam({n=96, fc=20, bw=1600, theta=50, ttd=0, snr=0, centered=0}={}) {
  const theta0 = theta * rad, u0 = Math.sin(theta0), fraction = bw / (fc * 1000)
  const rLo = 1 - fraction/2, rHi = 1 + fraction/2
  const mid = new Float64Array(angularGrid.length)
  const low = new Float64Array(mid.length), high = new Float64Array(mid.length)
  for (let i = 0; i < angularGrid.length; i++) {
    const u = uGrid[i]
    mid[i] = Math.max(-100, db(pattern(n, u0, u, 1, ttd)))
    low[i] = Math.max(-100, db(pattern(n, u0, u, rLo, ttd)))
    high[i] = Math.max(-100, db(pattern(n, u0, u, rHi, ttd)))
  }
  const lossDb = Math.max(0,-db(bandGain(n, u0, fraction, ttd)))
  const edgeDb = db(pattern(n, u0, u0, rHi, ttd))
  const info = information(n, theta0, centered)
  const mult = 2 * 10 ** (snr / 10)
  const naiveCRB = 1 / (mult * info.dd), trueCRB = 1 / (mult * info.schur)
  const naiveDeg = Math.sqrt(naiveCRB) / rad, trueDeg = Math.sqrt(trueCRB) / rad
  const naive = snrGrid.map(s => 1 / (rad * Math.sqrt(2 * 10 ** (s/10) * info.dd)))
  const truth = snrGrid.map(s => 1 / (rad * Math.sqrt(2 * 10 ** (s/10) * info.schur)))
  const spread = u0 > rLo ? '低端理论峰已超出可见角域。'
    : '固定移相时，低、高端主峰分别指向 '+(Math.asin(u0/rLo)/rad).toFixed(1)+'° 和 '+
      (Math.asin(u0/rHi)/rad).toFixed(1)+'°。'
  const gain = (ttd?'加入子阵真时延后，':'')+'目标方向的边频功率'+
    (edgeDb < -3.0103 ? '已低于中心频点的一半。' : '仍在半功率范围内。')
  const crb = centered ? '阵心参考使两个交叉项同时为零，角度界重合。'
    : '首阵元参考时，未知散射下的角度标准差下界为已知时的 '+(trueDeg / naiveDeg).toFixed(2)+' 倍。'
  return {
    angles:angularGrid, low, mid, high, lossDb, edgeDb, snrs:snrGrid, naive, truth,
    naiveCRB, trueCRB, naiveDeg, trueDeg,
    fim:[[info.dd,info.da,info.dbeta],[info.da,info.aa,0],[info.dbeta,0,info.aa]].map(r=>r.map(x=>x*mult)),
    metrics:[
      ['全带平均损失', lossDb.toFixed(2)+' dB', '相对带宽 '+(100*fraction).toFixed(2)+'%'],
      ['边频目标增益', show(edgeDb), '中心频点 0 dB'],
      ['已知复散射', naiveDeg.toFixed(4)+'°', '角度 RMSE 条件下界'],
      ['未知复散射', trueDeg.toFixed(4)+'°', '舒尔补后 RMSE 下界']
    ],
    diagnosis:spread+gain+crb
  }
}
