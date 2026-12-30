/* Turns a clothing photo into a clean cutout, on this device. cutout-worker.js finds the garment;
   this file tidies the mask, cleans the edges and measures the main color. */
window.cutout=(()=>{
  const N=768,waiting=new Map();let worker=null,count=0,idle=0;
  const stop=e=>{worker?.terminate();worker=null;for(const [,no] of waiting.values())no(e);waiting.clear()};
  /* The model holds a lot of memory, so it goes a little after the last photo. A photo that hangs doesn't hold up the rest. */
  const find=px=>new Promise((ok,no)=>{clearTimeout(idle);
    if(!worker){worker=new Worker('cutout-worker.js');worker.onmessage=({data:d})=>{const w=waiting.get(d.id);waiting.delete(d.id);if(!waiting.size)idle=setTimeout(()=>stop(new Error('idle')),20000);d.error?w?.[1](new Error(d.error)):w?.[0](d.m)};worker.onerror=e=>stop(new Error(e.message||'worker'))}
    const id=++count,late=setTimeout(()=>waiting.has(id)&&stop(new Error('too slow')),120000);waiting.set(id,[m=>{clearTimeout(late);ok(m)},e=>{clearTimeout(late);no(e)}]);worker.postMessage({id,px,N},[px.buffer])});
  const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
  /* keep the garment, drop specks: any blob under 6% of the biggest one goes */
  const tidy=m=>{const lab=new Int32Array(N*N),size=[0],q=new Int32Array(N*N);let k=0;
    for(let s=0;s<N*N;s++){if(m[s]<.4||lab[s])continue;let h=0,t=0,n=0;q[t++]=s;lab[s]=++k;
      while(h<t){const p=q[h++],x=p%N;n++;for(const o of[x>0&&p-1,x<N-1&&p+1,p>=N&&p-N,p<N*N-N&&p+N])if(o!==false&&o>=0&&m[o]>=.4&&!lab[o]){lab[o]=k;q[t++]=o}}size.push(n)}
    const top=Math.max(...size),keep=size.map(n=>n>=top*.06);
    for(let i=0;i<N*N;i++)if(lab[i]&&!keep[lab[i]])m[i]=0;return top/(N*N)};
  /* Edge pixels are part garment, part floor, which shows as a colored rim. Give them the color of the garment just inside. */
  const clean=(g,w,h)=>{const I=g.getImageData(0,0,w,h),d=I.data,from=d.slice(),R=4;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4,a=from[i+3];if(!a)continue;
      let edge=a<250;if(!edge)for(const [X,Y] of [[x-2,y],[x+2,y],[x,y-2],[x,y+2]])if(X<0||Y<0||X>=w||Y>=h||from[(Y*w+X)*4+3]<200){edge=true;break}
      if(!edge)continue;let n=0,r=0,G=0,b=0;
      for(let Y=Math.max(0,y-R);Y<=Math.min(h-1,y+R);Y++)for(let X=Math.max(0,x-R);X<=Math.min(w-1,x+R);X++){const k=(Y*w+X)*4;if(from[k+3]<250)continue;
        if((X>1&&from[k-5]<250)||(X<w-2&&from[k+11]<250)||(Y>1&&from[k+3-w*8]<250)||(Y<h-2&&from[k+3+w*8]<250))continue;const t=1/(1+(X-x)**2+(Y-y)**2);n+=t;r+=from[k]*t;G+=from[k+1]*t;b+=from[k+2]*t}
      if(n){d[i]=r/n;d[i+1]=G/n;d[i+2]=b/n}}
    g.putImageData(I,0,0)};
  const mainColor=g=>{const {width:w,height:h}=g.canvas,d=g.getImageData(0,0,w,h).data,bins=new Map();
    for(let y=0;y<h;y+=3)for(let x=0;x<w;x+=3){const i=(y*w+x)*4;if(d[i+3]<220)continue;const k=(d[i]>>5)<<10|(d[i+1]>>5)<<5|d[i+2]>>5,b=bins.get(k)||[0,0,0,0];b[0]++;b[1]+=d[i];b[2]+=d[i+1];b[3]+=d[i+2];bins.set(k,b)}
    /* the biggest cluster, with its neighbors, so folds and shadows don't win */
    const l=[...bins.values()].map(b=>[b[0],b[1]/b[0],b[2]/b[0],b[3]/b[0]]);if(!l.length)return'';let best=null;
    for(const c of l){let n=0,r=0,gg=0,bb=0;for(const o of l)if(Math.hypot(c[1]-o[1],c[2]-o[2],c[3]-o[3])<44){n+=o[0];r+=o[1]*o[0];gg+=o[2]*o[0];bb+=o[3]*o[0]}if(!best||n>best[0])best=[n,r/n,gg/n,bb/n]}
    return'#'+best.slice(1).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')};
  return async(img,max=800)=>{
    const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,c=canvas(N,N),x=c.getContext('2d',{willReadFrequently:true});x.imageSmoothingQuality='high';
    x.drawImage(img,0,0,N,N);let px=x.getImageData(0,0,N,N),clear=0;for(let i=3;i<px.data.length;i+=4)if(px.data[i]<20)clear++;
    let m;
    if(clear>N*N*.08){m=new Float32Array(N*N);for(let i=0;i<N*N;i++)m[i]=px.data[i*4+3]/255} /* already cut out, for example with the iPhone's own Copy Subject */
    else{m=await find(new Uint8ClampedArray(px.data));const area=tidy(m);if(area<.02||area>.97)return null}
    let x0=N,y0=N,x1=0,y1=0;for(let i=0;i<N*N;i++){const v=clear>N*N*.08?m[i]:Math.max(0,Math.min(1,(m[i]-.45)/.35));px.data[i*4+3]=v*255;if(v>.3){const X=i%N,Y=i/N|0;x0=Math.min(x0,X);x1=Math.max(x1,X);y0=Math.min(y0,Y);y1=Math.max(y1,Y)}}
    x.putImageData(px,0,0);
    const X=x0/N*w,Y=y0/N*h,W=(x1-x0+1)/N*w,H=(y1-y0+1)/N*h,k=Math.min(1,max/Math.max(W,H)),o=canvas(Math.max(1,Math.round(W*k)),Math.max(1,Math.round(H*k))),g=o.getContext('2d',{willReadFrequently:true});
    g.imageSmoothingQuality='high';g.drawImage(c,x0,y0,x1-x0+1,y1-y0+1,0,0,o.width,o.height);g.globalCompositeOperation='source-in';g.drawImage(img,X,Y,W,H,0,0,o.width,o.height);clean(g,o.width,o.height);
    const blob=type=>new Promise(r=>o.toBlob(r,type,.88));let f=await blob('image/webp');if(f?.type!=='image/webp')f=await blob('image/png');
    return f&&{blob:f,ratio:o.width/o.height,hex:mainColor(g)}}
})();
