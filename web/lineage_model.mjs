// Pure graph and geometry routines shared with the offline numerical checks.
const pairKey = (a,b) => [a,b].sort().join(':')
const byKey = (a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0

export function buildGraph(map, roadmap, guides) {
  const {layout} = map
  const nodes = Object.create(null), pairs = new Map(), edges = []
  roadmap.tracks.forEach((track,lane) => {
    for (const m of track.milestones) for (const {id} of m.papers) {
      const slot = map.nodes[id]
      nodes[id] = {...slot, id, lane, x:slot.col*layout.dx,
        y:slot.row*layout.dy+lane*layout.gap+(layout.dy-layout.height)/2,
        tier:guides[id].tier, required:guides[id].lineage.prerequisites,
        upstream:[], downstream:[], contrasts:[]}
    }
  })
  function pair(a,b) {
    const key = pairKey(a,b)
    if (!pairs.has(key)) pairs.set(key, {key, from:a, to:b, cross:nodes[a].lane!==nodes[b].lane,
      directed:false, comments:[]})
    return pairs.get(key)
  }
  function link(a,b) {
    const p = pair(a,b)
    if (p.directed) {
      if (p.from !== a) throw new Error('研读依赖存在回环')
      return
    }
    Object.assign(p, {from:a,to:b,directed:true})
    nodes[a].downstream.push(p)
    nodes[b].upstream.push(p)
    edges.push(p)
  }
  const list = Object.values(nodes)
  for (const {id, required} of list) {
    for (const a of required) link(a,id)
    for (const b of guides[id].lineage.successors) link(id,b)
  }
  const competitors = []
  for (const {id} of list) {
    for (const c of guides[id].lineage.competitors) {
      const p = pair(id,c.id)
      if (!p.comments.length) {
        competitors.push(p)
        nodes[id].contrasts.push(p)
        nodes[c.id].contrasts.push(p)
      }
      p.comments.push({author:id, text:c.comparison})
    }
  }
  // Reduce each lane independently. A path through a hidden lane must never
  // eliminate the sole visible connection between two papers.
  const seen = new Set(), memo = new Map()
  function reach(id) {
    if (memo.has(id)) return memo.get(id)
    if (seen.has(id)) throw new Error('研读依赖存在回环')
    seen.add(id)
    const set = new Set()
    for (const {to,cross} of nodes[id].downstream) if (!cross) {
      set.add(to)
      for (const k of reach(to)) set.add(k)
    }
    memo.set(id,set)
    return set
  }
  const backbone = edges.filter(e => !e.cross && !nodes[e.from].downstream.some(
    p => !p.cross && p!==e && reach(p.to).has(e.to)))
  for (const n of list) n.entry = n.upstream.length>0 && n.upstream.every(p=>p.cross)
  return {layout, nodes, list, edges, backbone, competitors, bridges:map.bridges}
}

export function recommend(graph, done) {
  // Only explicit prerequisites count. A recommendation in successors
  // need not be an actual dependency in the reverse guide.
  const pending = new Map(), ready = []
  for (const n of graph.list) {
    if (done.has(n.id)) continue
    const missing = n.required.filter(id=>!done.has(id))
    if (!missing.length) ready.push(n)
    if (missing.length===1) {
      if (!pending.has(missing[0])) pending.set(missing[0],[])
      pending.get(missing[0]).push(n.id)
    }
  }
  const candidates = ready.map(n=>({id:n.id, unlocks:pending.get(n.id)||[],
    primary:n.lane===1||n.lane===2, essential:n.tier==='must_read',
    breadth:new Set(n.downstream.filter(p=>p.cross).map(p=>graph.nodes[p.to].lane)).size}))
  candidates.sort((a,b)=>b.unlocks.length-a.unlocks.length ||
    Number(b.primary)-Number(a.primary) || Number(b.essential)-Number(a.essential) || b.breadth-a.breadth)
  return candidates[0] || null
}

export function bridgeEdges(graph, bridge) {
  return graph.edges.filter(p=>{
    const a=graph.nodes[p.from].lane, b=graph.nodes[p.to].lane
    const [hub,...targets]=bridge.tracks
    return a===hub && targets.includes(b) || b===hub && targets.includes(a)
  })
}

// Route from left to right, then restore the original direction. A column
// gutter handles adjacent nodes, longer runs use an empty horizontal channel.
export function layoutPaths(graph, edges) {
  const {nodes,layout:l}=graph
  const channels = new Map()
  const centers = graph.list.reduce((a,n)=>{a[n.row]=n.y+l.height/2;return a},[])
  const lines = edges.map(edge=>{
    const [s,t]=[nodes[edge.from],nodes[edge.to]].sort((a,b)=>a.col-b.col||a.row-b.row)
    const path={...edge, s,t, bends:[]}
    function request(axis,index) {
      const name=axis+index
      if (!channels.has(name)) channels.set(name,{axis,index,uses:[]})
      channels.get(name).uses.push({path,slot:path.bends.length})
      path.bends.push(0)
    }
    if (s.col===t.col) request('x',s.col===6 ? 5 : s.col)
    else {
      request('x',s.col)
      if (s.col+1<t.col) {
        const middle = s.row===t.row ? Math.min(s.row,centers.length-2) : Math.floor((s.row+t.row-1)/2)
        request('y',l.channels[edge.key]??middle)
        request('x',t.col-1)
      }
    }
    return path
  })
  for (const {axis,index,uses} of channels.values()) {
    const vertical=axis==='x'
    const center=vertical ? l.width/2+(index+.5)*l.dx : (centers[index]+centers[index+1])/2
    const width=vertical ? l.verticalSpread : l.horizontalSpread
    uses.sort(({path:a},{path:b})=> (vertical ?
      a.s.col-b.s.col || a.s.row-b.s.row || Math.abs(b.s.row-b.t.row)-Math.abs(a.s.row-a.t.row) :
      a.s.row-b.s.row) || byKey(a,b))
    uses.forEach(({path,slot},i)=>{path.bends[slot]=center+((i+1)/(uses.length+1)-.5)*width})
  }
  return lines.map(({s,t,bends,...edge})=>{
    const x=bends[0], z=bends[bends.length-1], through=bends.length===3
    const a=centers[s.row], b=centers[t.row]
    const y=a+l.port*Math.sign((through?bends[1]:b)-a)
    const w=b+l.port*Math.sign((through?bends[1]:a)-b)
    const start=[s.x+(x>s.x?l.width:0),y], end=[t.x+(z>t.x?l.width:0),w]
    const points=[start]
    if (through || y!==w) {
      points.push([x,y])
      if (through) points.push([x,bends[1]],[z,bends[1]])
      points.push([z,w])
    }
    points.push(end)
    if (s.id!==edge.from) points.reverse()
    return {...edge,points}
  })
}

export function roundedPath(points,radius) {
  let d='M'+points[0]
  for (let i=1;i<points.length-1;i++) {
    const p=points[i], a=points[i-1], b=points[i+1]
    const distance=q=>Math.abs(q[0]-p[0])+Math.abs(q[1]-p[1])
    const r=Math.min(radius,distance(a)/2,distance(b)/2)
    const cut=q=>p.map((v,j)=>v+Math.sign(q[j]-v)*r)
    d+=' L'+cut(a)+' Q'+p+' '+cut(b)
  }
  return d+' L'+points[points.length-1]
}
