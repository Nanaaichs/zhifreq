// QR Model 2, byte mode, level L. Per version: payload codewords, parity
// codewords per block, number of RS blocks, alignment pattern centers.
const versions=[
  [19,7,1,[]],[34,10,1,[6,18]],[55,15,1,[6,22]],[80,20,1,[6,26]],
  [108,26,1,[6,30]],[136,18,2,[6,34]],[156,20,2,[6,22,38]],
  [194,24,2,[6,24,42]],[232,30,2,[6,26,46]],[274,18,4,[6,28,50]]
]

function multiply(a,b){
  let result=0
  for(;b;b>>=1){
    if(b&1)result^=a
    a=(a<<1)^((a&128)?0x11d:0)
  }
  return result
}

function parity(bytes,count){
  let poly=[1],root=1
  for(let i=0;i<count;i++){
    const next=[...poly,0]
    poly.forEach((c,k)=>{next[k+1]^=multiply(c,root)})
    poly=next
    root=multiply(root,2)
  }
  const work=bytes.concat(Array(count).fill(0))
  for(let i=0;i<bytes.length;i++){
    const lead=work[i]
    poly.forEach((c,k)=>{work[i+k]^=multiply(lead,c)})
  }
  return work.slice(-count)
}

function codewords(bytes,version,eci){
  const [capacity,degree,count]=versions[version-1],bits=[]
  function put(n,width){for(let i=width-1;i>=0;i--)bits.push(n>>i&1)}
  if(eci){put(7,4);put(26,8)} // UTF-8 ECI for non-ASCII content
  put(4,4);put(bytes.length,version<10?8:16)
  bytes.forEach(b=>put(b,8))
  put(0,Math.min(4,capacity*8-bits.length))
  while(bits.length%8)bits.push(0)
  const data=[]
  for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((n,b)=>2*n+b))
  for(let i=0;data.length<capacity;i++)data.push(i%2?0x11:0xec)
  const blocks=[],checks=[],out=[]
  for(let i=0;i<count;i++){
    const block=data.splice(0,Math.floor(capacity/count)+Number(i>=count-capacity%count))
    blocks.push(block);checks.push(parity(block,degree))
  }
  for(const group of [blocks,checks]){
    for(let i=0;i<group[count-1].length;i++){
      for(const block of group)if(i<block.length)out.push(block[i])
    }
  }
  return out
}

function bch(n,shift,polynomial){
  let rest=n<<shift
  for(let i=31-Math.clz32(rest);i>=shift;i--)if(rest>>i&1)rest^=polynomial<<(i-shift)
  return n<<shift|rest
}

export function qrMatrix(text){
  const bytes=new TextEncoder().encode(text),eci=bytes.some(b=>b>127)
  const version=1+versions.findIndex(([size],i)=>bytes.length*8+(i===9?20:12)+(eci?12:0)<=size*8)
  if(!version)throw new Error('链接过长，请缩短服务器地址或直接复制链接。')
  const n=17+4*version,words=codewords(bytes,version,eci)
  const rows=Array.from({length:n},()=>Array(n).fill(null))
  const set=(x,y,v)=>{if(x>=0&&y>=0&&x<n&&y<n)rows[y][x]=Number(v)}
  for(let i=0;i<n;i++){set(6,i,1-i%2);set(i,6,1-i%2)}
  function square(cx,cy,r,black){
    for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)set(cx+x,cy+y,black(Math.max(Math.abs(x),Math.abs(y))))
  }
  for(const [x,y] of [[3,3],[n-4,3],[3,n-4]])square(x,y,4,d=>d!==2&&d!==4)
  const centers=versions[version-1][3]
  for(const x of centers)for(const y of centers){
    if((x===6&&(y===6||y===n-7))||(x===n-7&&y===6))continue
    square(x,y,2,d=>d!==1)
  }
  if(version>=7){
    const info=bch(version,12,0x1f25)
    for(let i=0;i<18;i++){
      const x=n-11+i%3,y=Math.floor(i/3),v=info>>i&1
      set(x,y,v);set(y,x,v)
    }
  }
  // Fixed mask 000, format bits for level L (01), plus the fixed dark module.
  const format=bch(8,10,0x537)^0x5412
  for(let i=0;i<15;i++){
    const v=format>>i&1
    if(i<=7)set(8,i+(i>=6?1:0),v)
    else set(i===8?7:14-i,8,v)
    if(i<8)set(n-1-i,8,v)
    else set(8,n-15+i,v)
  }
  set(8,n-8,1)
  let bit=0,up=true
  for(let right=n-1;right>0;right-=2){
    if(right===6)right--
    for(let i=0;i<n;i++){
      const y=up?n-1-i:i
      for(const x of [right,right-1]){
        if(rows[y][x]!==null)continue
        const v=words[bit>>3]>>(7-bit%8)&1
        set(x,y,v^Number((x+y)%2===0))
        bit++
      }
    }
    up=!up
  }
  return rows
}

export function qrSVG(text){
  const matrix=qrMatrix(text),n=matrix.length
  let path=''
  matrix.forEach((row,y)=>row.forEach((v,x)=>{if(v)path+=`M${x+4} ${y+4}h1v1h-1z`}))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n+8} ${n+8}" data-modules="${n}" shape-rendering="crispEdges" role="img" aria-label="扫码在手机上继续阅读"><rect width="100%" height="100%" fill="white"/><path d="${path}" fill="#101728"/></svg>`
}
