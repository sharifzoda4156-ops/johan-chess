// Zero-dependency ISO/IEC 18004 QR Code (Byte mode, Error Correction Level M, Versions 1-10) -> SVG.
// Compact, pure, deterministic, scannable offline on any phone camera.

// Version capacity table for ECC Level M: [totalCodewords, ecPerBlock, blocksG1, dataPerG1, blocksG2, dataPerG2]
const SPEC=[
 null,
 [26,10,1,16,0,0],
 [44,16,1,28,0,0],
 [70,26,1,44,0,0],
 [100,18,2,32,0,0],
 [134,24,2,43,0,0],
 [172,16,4,27,0,0],
 [196,18,4,31,0,0],
 [242,22,2,38,2,39],
 [292,22,3,36,2,37],
 [346,26,4,43,1,44],
];

const ALIGN=[
 null,
 [],
 [6,18],
 [6,22],
 [6,26],
 [6,30],
 [6,34],
 [6,22,38],
 [6,24,42],
 [6,26,46],
 [6,28,50],
];

// Format info bits (15-bit BCH(15,5) + XOR 0x5412) for ECC Level M (00) and masks 0..7
const FORMAT_M=[0x5412,0x5125,0x5e7c,0x5b4b,0x45f9,0x40ce,0x4f97,0x4aa0];
// Version info bits (18-bit) for versions 7..10
const VERSION_BITS={7:0x07c94,8:0x085bc,9:0x09a99,10:0x0a4d3};

// GF(256) with primitive polynomial 0x11d
const GF_EXP=new Uint8Array(512),GF_LOG=new Uint8Array(256);
for(let x=1,i=0;i<255;i++){GF_EXP[i]=x;GF_LOG[x]=i;x<<=1;if(x&0x100)x^=0x11d;}
for(let i=255;i<512;i++)GF_EXP[i]=GF_EXP[i-255];
const gfMul=(a,b)=>a&&b?GF_EXP[GF_LOG[a]+GF_LOG[b]]:0;

function rsGen(degree){
 let poly=[1];
 for(let i=0;i<degree;i++){
  const next=new Array(poly.length+1).fill(0);
  const root=GF_EXP[i];
  for(let j=0;j<poly.length;j++){next[j]^=poly[j];next[j+1]^=gfMul(poly[j],root);}
  poly=next;
 }
 return poly;
}

function rsRemainder(data,ecLen){
 const gen=rsGen(ecLen),rem=new Uint8Array(ecLen);
 for(const b of data){
  const factor=b^rem[0];
  rem.copyWithin(0,1);rem[ecLen-1]=0;
  for(let j=0;j<ecLen;j++)rem[j]^=gfMul(gen[j+1],factor);
 }
 return rem;
}

function pushBits(bits,val,len){for(let i=len-1;i>=0;i--)bits.push((val>>>i)&1);}

export function encodeQrMatrix(text){
 const bytes=new TextEncoder().encode(String(text||''));
 let ver=0;
 for(let v=1;v<SPEC.length;v++){
  const [,,b1,d1,b2,d2]=SPEC[v];
  const dataCap=b1*d1+b2*d2;
  const headerBits=4+(v<10?8:16);
  if(Math.ceil((headerBits+bytes.length*8)/8)<=dataCap){ver=v;break;}
 }
 if(!ver)throw Error('URL слишком длинный для QR-кода');
 const [totalCw,ecLen,b1,d1,b2,d2]=SPEC[ver];
 const dataCap=b1*d1+b2*d2;

 // Build bit stream (Byte mode 0100)
 const bits=[];
 pushBits(bits,0b0100,4);
 pushBits(bits,bytes.length,ver<10?8:16);
 for(const b of bytes)pushBits(bits,b,8);
 const maxBits=dataCap*8;
 for(let i=0;i<4&&bits.length<maxBits;i++)bits.push(0);
 while(bits.length%8)bits.push(0);
 const codewords=[];
 for(let i=0;i<bits.length;i+=8){
  let v=0;for(let j=0;j<8;j++)v=(v<<1)|bits[i+j];
  codewords.push(v);
 }
 for(let pad=0;codewords.length<dataCap;pad++)codewords.push(pad%2===0?0xec:0x11);

 // Split into RS blocks & interleave
 const blocks=[],ecs=[];let off=0;
 for(let i=0;i<b1;i++){const blk=codewords.slice(off,off+d1);off+=d1;blocks.push(blk);ecs.push(rsRemainder(blk,ecLen));}
 for(let i=0;i<b2;i++){const blk=codewords.slice(off,off+d2);off+=d2;blocks.push(blk);ecs.push(rsRemainder(blk,ecLen));}
 const finalBytes=[];
 const maxD=Math.max(d1,d2);
 for(let i=0;i<maxD;i++)for(const blk of blocks)if(i<blk.length)finalBytes.push(blk[i]);
 for(let i=0;i<ecLen;i++)for(const ec of ecs)finalBytes.push(ec[i]);
 if(finalBytes.length!==totalCw)throw Error('QR internal length mismatch');

 const size=21+(ver-1)*4;
 const mat=Array.from({length:size},()=>new Int8Array(size));
 const fn=Array.from({length:size},()=>new Uint8Array(size));
 const setFn=(r,c,v)=>{if(r>=0&&r<size&&c>=0&&c<size){mat[r][c]=v?1:0;fn[r][c]=1;}};

 // Finder patterns + separators
 for(const [fr,fc] of [[0,0],[0,size-7],[size-7,0]]){
  for(let dr=-1;dr<=7;dr++)for(let dc=-1;dc<=7;dc++){
   const inside=dr>=0&&dr<=6&&dc>=0&&dc<=6;
   const dark=inside&&(dr===0||dr===6||dc===0||dc===6||(dr>=2&&dr<=4&&dc>=2&&dc<=4));
   setFn(fr+dr,fc+dc,dark);
  }
 }
 // Timing patterns
 for(let i=8;i<size-8;i++){setFn(6,i,i%2===0);setFn(i,6,i%2===0);}
 // Alignment patterns
 const pos=ALIGN[ver];
 for(const ar of pos)for(const ac of pos){
  if(fn[ar][ac])continue;
  for(let dr=-2;dr<=2;dr++)for(let dc=-2;dc<=2;dc++){
   setFn(ar+dr,ac+dc,Math.max(Math.abs(dr),Math.abs(dc))!==1);
  }
 }
 // Dark module + reserve format areas
 setFn(size-8,8,1);
 for(let i=0;i<9;i++){if(i!==6){fn[8][i]=1;fn[i][8]=1;}}
 for(let i=0;i<8;i++){fn[8][size-1-i]=1;fn[size-1-i][8]=1;}
 if(ver>=7){
  const vb=VERSION_BITS[ver];
  for(let i=0;i<18;i++){
   const bit=(vb>>>i)&1,r=Math.floor(i/3),c=size-11+(i%3);
   setFn(r,c,bit);setFn(c,r,bit);
  }
 }

 // Place data bits zig-zag
 const dataBits=[];
 for(const b of finalBytes)for(let i=7;i>=0;i--)dataBits.push((b>>>i)&1);
 let bi=0,up=true;
 for(let right=size-1;right>=1;right-=2){
  if(right===6)right=5;
  for(let step=0;step<size;step++){
   const r=up?size-1-step:step;
   for(const c of [right,right-1]){
    if(!fn[r][c]){mat[r][c]=bi<dataBits.length?dataBits[bi++]:0;}
   }
  }
  up=!up;
 }

 // Evaluate 8 standard masks and pick lowest penalty
 const masks=[
  (r,c)=>(r+c)%2===0,
  (r)=>r%2===0,
  (_,c)=>c%3===0,
  (r,c)=>(r+c)%3===0,
  (r,c)=>(Math.floor(r/2)+Math.floor(c/3))%2===0,
  (r,c)=>((r*c)%2+(r*c)%3)===0,
  (r,c)=>((r*c)%2+(r*c)%3)%2===0,
  (r,c)=>((r+c)%2+(r*c)%3)%2===0,
 ];

 function applyMask(mIdx){
  const out=mat.map(row=>Int8Array.from(row));
  const pred=masks[mIdx];
  for(let r=0;r<size;r++)for(let c=0;c<size;c++)if(!fn[r][c]&&pred(r,c))out[r][c]^=1;
  const fmt=FORMAT_M[mIdx];
  for(let i=0;i<=5;i++)out[8][i]=(fmt>>>(14-i))&1;
  out[8][7]=(fmt>>>8)&1;out[8][8]=(fmt>>>7)&1;out[7][8]=(fmt>>>6)&1;
  for(let i=9;i<15;i++)out[14-i][8]=(fmt>>>(14-i))&1;
  for(let i=0;i<8;i++)out[8][size-1-i]=(fmt>>>i)&1;
  for(let i=0;i<7;i++)out[size-1-i][8]=(fmt>>>(14-i))&1;
  return out;
 }

 function score(grid){
  let p=0,dark=0;
  for(let r=0;r<size;r++){
   let run=1;
   for(let c=0;c<size;c++){
    dark+=grid[r][c];
    if(c>0){if(grid[r][c]===grid[r][c-1])run++;else{if(run>=5)p+=3+(run-5);run=1;}}
   }
   if(run>=5)p+=3+(run-5);
  }
  for(let c=0;c<size;c++){
   let run=1;
   for(let r=1;r<size;r++){
    if(grid[r][c]===grid[r-1][c])run++;else{if(run>=5)p+=3+(run-5);run=1;}
   }
   if(run>=5)p+=3+(run-5);
  }
  for(let r=0;r<size-1;r++)for(let c=0;c<size-1;c++){
   const v=grid[r][c];if(v===grid[r][c+1]&&v===grid[r+1][c]&&v===grid[r+1][c+1])p+=3;
  }
  const ratio=Math.abs(dark*100/(size*size)-50);
  p+=Math.floor(ratio/5)*10;
  return p;
 }

 let best=null,bestScore=Infinity;
 for(let m=0;m<8;m++){
  const g=applyMask(m),sc=score(g);
  if(sc<bestScore){bestScore=sc;best=g;}
 }
 return {size,version:ver,matrix:best};
}

export function qrToSvg(text,{quiet=4,dark='#0b0e14',light='#ffffff'}={}){
 const {size,matrix}=encodeQrMatrix(text);
 const total=size+quiet*2;
 let d='';
 for(let r=0;r<size;r++){
  let c=0;
  while(c<size){
   if(!matrix[r][c]){c++;continue;}
   const start=c;
   while(c<size&&matrix[r][c])c++;
   d+=`M${start+quiet},${r+quiet}h${c-start}v1h${start-c}z`;
  }
 }
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR-код приглашения"><rect width="${total}" height="${total}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
}
