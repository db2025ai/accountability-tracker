/* Removes the background from a clothing photo, on this device.
   Model: U2-Net (small), Apache 2.0. Runtime: ONNX Runtime Web, MIT. Both load the first time a photo is added. */
window.cutout=(()=>{
  let session;const N=320,here=p=>new URL(p,document.baseURI).href;
  const script=src=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>no(new Error('load '+src));document.head.append(s)});
  const bytes=async p=>{const r=await fetch(here(p));if(!r.ok)throw new Error('load '+p);return r.arrayBuffer()};
  const open=()=>session||=(async()=>{
    const [,wasm,model]=await Promise.all([script(here('vendor/ort.js')),bytes('vendor/ort.wasm'),bytes('vendor/u2netp.onnx')]);
    ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths={mjs:here('vendor/ort-glue.js')};ort.env.wasm.wasmBinary=wasm;
    return ort.InferenceSession.create(new Uint8Array(model),{executionProviders:['wasm']})})().catch(e=>{session=null;throw e});
  const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
  /* keep the garment, drop specks: any blob under 6% of the biggest one goes */
  const tidy=m=>{const lab=new Int32Array(N*N),size=[0],q=new Int32Array(N*N);let k=0;
    for(let s=0;s<N*N;s++){if(m[s]<.4||lab[s])continue;let h=0,t=0,n=0;q[t++]=s;lab[s]=++k;
      while(h<t){const p=q[h++],x=p%N;n++;for(const o of[x>0&&p-1,x<N-1&&p+1,p>=N&&p-N,p<N*N-N&&p+N])if(o!==false&&o>=0&&m[o]>=.4&&!lab[o]){lab[o]=k;q[t++]=o}}size.push(n)}
    const top=Math.max(...size),keep=size.map(n=>n>=top*.06);
    for(let i=0;i<N*N;i++)if(lab[i]&&!keep[lab[i]])m[i]=0;return top/(N*N)};
  const mainColor=g=>{const {width:w,height:h}=g.canvas,d=g.getImageData(0,0,w,h).data,bins=new Map();
    for(let y=0;y<h;y+=3)for(let x=0;x<w;x+=3){const i=(y*w+x)*4;if(d[i+3]<220)continue;const k=(d[i]>>5)<<10|(d[i+1]>>5)<<5|d[i+2]>>5,b=bins.get(k)||[0,0,0,0];b[0]++;b[1]+=d[i];b[2]+=d[i+1];b[3]+=d[i+2];bins.set(k,b)}
    /* the biggest cluster, with its neighbors, so folds and shadows don't win */
    const l=[...bins.values()].map(b=>[b[0],b[1]/b[0],b[2]/b[0],b[3]/b[0]]);if(!l.length)return'';let best=null;
    for(const c of l){let n=0,r=0,gg=0,bb=0;for(const o of l)if(Math.hypot(c[1]-o[1],c[2]-o[2],c[3]-o[3])<44){n+=o[0];r+=o[1]*o[0];gg+=o[2]*o[0];bb+=o[3]*o[0]}if(!best||n>best[0])best=[n,r/n,gg/n,bb/n]}
    return'#'+best.slice(1).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')};
  return async(img,max=640)=>{
    const s=await open(),w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
    const c=canvas(N,N),x=c.getContext('2d',{willReadFrequently:true});x.imageSmoothingQuality='high';x.fillStyle='#fff';x.fillRect(0,0,N,N);x.drawImage(img,0,0,N,N);
    const px=x.getImageData(0,0,N,N),t=new Float32Array(3*N*N);let hi=1;for(let i=0;i<N*N;i++)hi=Math.max(hi,px.data[i*4],px.data[i*4+1],px.data[i*4+2]);
    const mean=[.485,.456,.406],sd=[.229,.224,.225];for(let i=0;i<N*N;i++)for(let j=0;j<3;j++)t[j*N*N+i]=(px.data[i*4+j]/hi-mean[j])/sd[j];
    const out=await s.run({[s.inputNames[0]]:new ort.Tensor('float32',t,[1,3,N,N])}),raw=out[s.outputNames[0]].data,m=new Float32Array(N*N);
    let a=1/0,b=-1/0;for(let i=0;i<N*N;i++){a=Math.min(a,raw[i]);b=Math.max(b,raw[i])}
    for(let i=0;i<N*N;i++)m[i]=(raw[i]-a)/(b-a||1);
    const area=tidy(m);if(area<.03||area>.97)return null;
    let x0=N,y0=N,x1=0,y1=0;for(let i=0;i<N*N;i++){const v=Math.max(0,Math.min(1,(m[i]-.62)/.26));px.data[i*4+3]=v*255;if(v>.3){const X=i%N,Y=i/N|0;x0=Math.min(x0,X);x1=Math.max(x1,X);y0=Math.min(y0,Y);y1=Math.max(y1,Y)}}
    x.putImageData(px,0,0);
    const X=x0/N*w,Y=y0/N*h,W=(x1-x0+1)/N*w,H=(y1-y0+1)/N*h,k=Math.min(1,max/Math.max(W,H)),o=canvas(Math.round(W*k),Math.round(H*k)),g=o.getContext('2d',{willReadFrequently:true});
    g.imageSmoothingQuality='high';g.drawImage(c,x0,y0,x1-x0+1,y1-y0+1,0,0,o.width,o.height);g.globalCompositeOperation='source-in';g.drawImage(img,X,Y,W,H,0,0,o.width,o.height);
    const blob=type=>new Promise(r=>o.toBlob(r,type,.86));let f=await blob('image/webp');if(f?.type!=='image/webp')f=await blob('image/png');
    return f&&{blob:f,ratio:o.width/o.height,hex:mainColor(g)}}
})();
