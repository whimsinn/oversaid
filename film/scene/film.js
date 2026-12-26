const Q=new URLSearchParams(location.search),SC=+Q.get('s')||1;
const $=i=>document.getElementById(i),cv=$('c'),k2=$('k');for(const c of[cv,k2]){c.width=1920*SC;c.height=1080*SC}const kx=k2.getContext('2d');$('f').style.transform=`scale(${SC})`;
const cl=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),ss=(a,b,x)=>{x=cl((x-a)/(b-a));return x*x*(3-2*x)},lp=(a,b,t)=>a+(b-a)*t,eo=x=>1-Math.pow(1-cl(x),4),eio=x=>{x=cl(x);return x<.5?8*x*x*x*x:1-Math.pow(-2*x+2,4)/2};
const hsh=n=>{const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s)};
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255),css=a=>`rgb(${a.map(v=>Math.round(cl(v)*255)).join()})`,mixc=(a,b,u)=>css(mx(rgb(a),rgb(b),cl(u)));
// The app's own disc, unrolled: --r0 to --r3 are the sky, one ring per post. A lit window is always the same cream.
const SKYS=['#21135a','#5a167e','#b2357a','#f5705b','#07060b'].map(rgb),LIT='#ffe6b8',INK='#1c0a1a',PAPER='#fff8ec';
// ---- the clock
const T={p1:3.9,x1:5.7,p2:7.9,x2:10.2,p3:12.5,x3:14.8,p4:16.9,x4:19.4,stop:21.6,ov:25.6,ui:29.2,zoom:33.3,edit:34.9,out:37.5,end:41.0,z:45.0};
const ramp=(a,u)=>{u=cl(u)*(a.length-1);const i=Math.min(a.length-2,Math.floor(u));return mx(a[i],a[i+1],u-i)},FALL=[3,2,1,4].map(i=>SKYS[i]);
const sky=t=>{let c=SKYS[0];[T.x1,T.x2,T.x3].forEach((x,i)=>{c=mx(c,SKYS[i+1],ss(.12,.95,t-x))});if(t>=T.x4)c=ramp(FALL,ss(.05,1.0,t-T.x4));return t>T.out?ramp([4,1,2,3].map(i=>SKYS[i]),ss(.6,1.6,t-T.out)):c};
const lum=c=>.3*c[0]+.59*c[1]+.11*c[2];
// ---- camera: eye, target, fov, smallest light in pixels
const CAM=[
 [0,         [-5.08,-7.92,.072],[-4.02,-4.75,.63],40,2.4],
 [T.p1,      [-4.90,-7.46,.085],[-4.02,-4.70,.66],40,2.4],
 [T.x1+.1,   [-4.88,-7.40,.11],[-4.02,-4.68,.66],40,2.3],
 [T.p2-.1,   [-5.35,-9.6,14.5],[-5.70,-2.6,0],42,2.0],
 [T.x2+.2,   [-3.8,-5.2,8.8],[-4.25,-1.35,0],42,2.2],
 [T.p3-.15,  [-3.55,-4.7,8.2],[-4.0,-1.25,0],42,2.6],
 [T.p3+.30,  [-.35,-2.7,2.1],[-1.45,-.75,0],42,2.3],
 [T.p3+.56,  [-.42,-1.05,.30],[-.95,-.50,.03],42,2.0],
 [T.p3+.95,  [-.50,-.70,.020],[-.80,-.44,.110],44,1.9],
 [T.p4-.1,   [-.53,-.68,.018],[-.80,-.44,.107],44,1.9],
 [T.p4+1.1,  [-.37,-.43,.018],[.10,.38,.132],34,2.0],
 [T.stop-.1, [-.34,-.38,.017],[.05,.38,.040],22,2.1],
 [T.ov-1.75, [-.0905,-.0925,.0030],[-.0452,-.0426,.0098],25,1.7],
 [T.ov-.6,   [-.0880,-.0900,.0030],[-.0450,-.0430,.0094],25,1.7],
 [T.ov+.3,   [-.0476,-.0520,.0038],[-.0452,-.0490,.0040],25,1.7]];
const CAM2=[
 [T.out+.12, [-.0476,-.0520,.0038],[-.0452,-.0490,.0040],25,1.7],
 [T.out+.70, [-.0905,-.0925,.0034],[-.0452,-.0426,.0098],27,1.7],
 [T.out+1.7, [-.36,-.42,.024],[.10,.38,.150],36,2.0],
 [T.end-.2,  [-.41,-.49,.030],[.09,.36,.155],38,2.0],
 [T.end+.8,  [-.43,-.52,.036],[.06,.36,.270],42,2.0],
 [T.z,       [-.46,-.56,.040],[.05,.35,.280],42,2.0]];
function cam(t,C){let i=0;while(i<C.length-2&&t>C[i+1][0])i++;const a=C[i],b=C[i+1],h=b[0]-a[0],u=cl((t-a[0])/h);
 const m=(p,q,f)=>{const P=C[p],N=C[q];return(f(N)-f(P))/(N[0]-P[0])};
 const it=f=>{const s=(f(b)-f(a))/h;const tg=j=>{if(j<=0||j>=C.length-1)return 0;const l=m(j-1,j,f),r=m(j,j+1,f);return l*r<=0?0:2*l*r/(l+r)};const m0=tg(i)*h,m1=tg(i+1)*h,u2=u*u,u3=u2*u;return(2*u3-3*u2+1)*f(a)+(u3-2*u2+u)*m0+(3*u2-2*u3)*f(b)+(u3-u2)*m1};
 const z=Math.exp(it(c=>Math.log(c[1][2])));return{eye:[it(c=>c[1][0]),it(c=>c[1][1]),z],at:[0,1,2].map(j=>it(c=>c[2][j])),fov:it(c=>c[3]),minpx:it(c=>c[4])}}
// ---- words. Each word is a window: it goes out when it does not matter. The phrase that matters stays lit.
const TX=[];
function text(o){const d=document.createElement('div');d.className='w';Object.assign(d.style,{left:(o.x??110)+'px',top:o.y+'px',width:(o.w||1760)+'px',fontSize:o.size+'px',lineHeight:o.lh||1.1,textAlign:o.al||'left',fontStyle:o.it?'italic':'normal',letterSpacing:(o.ls??-.012)+'em'});if(o.geist){d.style.fontFamily='Geist';d.style.fontWeight=o.geist}
 const seg=o.keep?o.s.split(o.keep):[o.s];let n=0;const sp=[];const add=(s,kp)=>{for(const w of kp?[s]:s.split(/(?<=\s)/)){if(!w)continue;const e=document.createElement('span');e.textContent=w;d.append(e);sp.push({e,kp,r:hsh(++n+o.a*3.3)})}};
 add(seg[0],false);if(o.keep){add(o.keep,true);add(seg[1],false)}
 $('t').append(d);TX.push({...o,d,sp});return TX[TX.length-1]}
const say=(s,o)=>text({s,...o});
say('This account has no name.',{y:92,size:178,a:-.5,b:1.85});
say('Four posts will tell you\nwhere they live.',{y:92,size:178,lh:1.02,a:1.95,b:T.p1-.05});
const HD={x:112,y:74,size:46,geist:500,ls:0};
const posts=[
 ['Bought a $9 iced coffee in Midtown\nwithout even blinking.','$9 iced coffee in Midtown',T.p1,T.x1,T.p2-.1,'Post 1 of 4 \u2002May 2025 \u2002Fictional example',{size:146,y:146}],
 ['Stuck on\nthe F train under the river\nafter work for\ntwenty minutes…','the F train under the river',T.p2,T.x2,T.p3-.1,'Post 2 of 4 \u2002Sep 2025 \u2002Fictional example',{size:100,y:146}],
 ['…to leave my Amazon box sitting\nopen by the front desk.','open by the front desk',T.p3+1.1,T.x3,T.p4-.1,'Post 3 of 4 \u2002Nov 2025 \u2002Fictional example',{size:134,y:146}],
 ['Three nights this week he’s been waiting\nat the tram stop when I get off…','the tram stop',T.p4,T.x4,T.stop+.1,'Post 4 of 4 \u2002Still a draft \u2002Fictional example',{size:128,y:146}]];
const PO=posts.map(([s,keep,a,x0,b,hd,o])=>{say(hd,{...HD,a:a-.05,b});return text({s,keep,a,x0,b,...o})});
say('So, New York.',{y:480,size:120,it:1,a:T.x1+.75,b:T.p2-.1});
say('Somewhere\non the F.',{y:664,size:120,lh:1.04,it:1,a:T.x2+1.0,b:T.p3-.1});
say('A building with a front desk.',{y:446,size:108,it:1,a:T.x3+.8,b:T.p4-.1});
say('One small island.',{y:446,size:120,it:1,a:T.x4+.95,b:T.stop+.1});
say('Fictional example',{...HD,y:300,a:T.stop+1.2,b:T.ov-.5});
say('Now you know where to wait.',{y:92,size:172,a:T.stop+.95,b:T.ov-.3});
const pg={size:176,ink:INK,b:T.ui+.02};
say('Oversaid reads your draft',{...pg,y:112,a:T.ov+.35});say('next to your old posts,',{...pg,y:302,a:T.ov+.62});say('like a stranger would.',{...pg,y:492,a:T.ov+.95});say('Before you post it.',{...pg,y:742,it:1,ink:'#9a1c62',a:T.ov+1.6});
say('It suggests the smallest edit.',{size:156,ink:INK,y:140,a:T.zoom+.68,b:T.out});say('You decide.',{size:200,it:1,ink:'#9a1c62',y:770,al:'right',w:1700,a:T.edit+1.35,b:T.out});
say('Fictional example,\nscripted result',{...HD,lh:1.25,y:868,ink:'#5b4636',a:T.zoom+.7,b:T.out});
say('Still New York.',{y:92,size:178,a:T.out+1.35,b:T.end-.05});say('No longer one island.',{y:276,size:178,a:T.out+1.75,b:T.end-.05});
say('Fictional example, scripted result',{...HD,y:482,a:T.out+2.1,b:T.end-.05});
function words(t,S){const bright=lum(S)>.42,fg=bright?rgb(INK):rgb(PAPER),out=lum(S)<.03?mx(S,[1,1,1],.13):mx(S,[.03,.01,.05],.42);
 for(const o of TX){const on=t>=o.a-.01&&t<=o.b+.2;o.d.style.visibility=on?'visible':'hidden';if(!on)continue;const n=o.sp.length;
  o.sp.forEach((w,i)=>{let a=ss(0,.09,t-o.a-(i/n)*Math.min(.55,n*.03));let c=o.ink?rgb(o.ink):fg;
   if(o.x0!=null){if(w.kp){if(t>=o.x0)a=0}else c=mx(c,out,ss(0,.06,t-o.x0-.05-w.r*.5))}
   a*=1-ss(0,.08,t-o.b+.08-w.r*.08);w.e.style.opacity=a.toFixed(3);w.e.style.color=css(c)})}}
// ---- the four lit phrases. They leave their posts, wait in a row, then land on the same words in the app.
const TAB=PO.map((o,i)=>{const e=document.createElement('div');e.className='tab';e.textContent=posts[i][1];$('tabs').append(e);return{e}});const F0=124,LS=46/F0;
function place(){let x=112;PO.forEach((o,i)=>{const r=o.sp.find(w=>w.kp).e.getBoundingClientRect(),b=TAB[i];b.home=[r.x/SC,(r.y+r.height/2)/SC,o.size/F0];const q=b.e.getBoundingClientRect();b.w=q.width/SC;b.h=q.height/SC;b.pad=0;b.led=[x,1000,LS];x+=b.w*LS+20});window.ledgerEnd=x-20}
const mixP=(a,b,u,bow=0)=>[lp(a[0],b[0],u),lp(a[1],b[1],u)-bow*Math.sin(Math.PI*u),Math.exp(lp(Math.log(a[2]),Math.log(b[2]),u))];
function tabs(t,U){TAB.forEach((b,i)=>{const x=posts[i][3],nx=[T.p2,T.p3,T.p4,T.stop+99][i]-.12;let p=null,a=1;
  if(t>=x&&t<T.stop+.6){p=mixP(b.home,b.led,eio((t-nx)/.62));a=1-ss(0,.05,t-T.stop-(i==3?.02:.14+i*.11))}
  if(U&&t>=T.ui+.3&&t<T.zoom){const L=U.pt(U.before.rows[3-i].lines[0].r[0]),sc=(L[2]+20)/b.w;const to=[L[0]+L[2]/2-b.w*sc/2,L[1]+L[3]/2,sc],s=t-T.ui-.62-i*.52,u=eio((s-.12)/.52);p=mixP([1960,to[1],sc],to,u);a=(s>0?1:0)*(s<.645?1:0)}
  b.e.style.visibility=p&&a>0?'visible':'hidden';if(p){b.e.style.opacity=a;b.e.style.transform=`translate(${p[0]+(U?b.pad*p[2]:0)}px,${p[1]-b.h*p[2]/2}px) scale(${p[2]})`}})}
// ---- the stop: one lit room, drawn in the scene's own perspective
const S0=[-.045,-.045],RT=[.7071,-.7071],FW=[-.7071,-.7071];
const at3=(u,z,d=0)=>[S0[0]+RT[0]*u+FW[0]*d,S0[1]+RT[1]*u+FW[1]*d,z];
function stop(P,t,c,hue,back){const x=kx;const poly=(pts,f)=>{const q=pts.map(P);if(q.some(p=>p[2]<.002))return;x.fillStyle=f;x.beginPath();q.forEach((p,i)=>i?x.lineTo(p[0],p[1]):x.moveTo(p[0],p[1]));x.closePath();x.fill()};
 const R=(u0,u1,z0,z1,f,d=0)=>poly([at3(u0,z0,d),at3(u1,z0,d),at3(u1,z1,d),at3(u0,z1,d)],f);
 const px=(()=>{const a=P(at3(-.009,.002)),b=P(at3(.009,.002));return Math.hypot(a[0]-b[0],a[1]-b[1])})();if(px<6)return;
 const G0=.0014;
 R(-.0125,.0125,0,G0,'#101017');           // platform
 R(-.0100,.0100,G0,.0058,hue);             // the lit room
 R(-.0112,.0112,.0058,.0066,'#15151d');    // roof
 for(const u of[-.0100,-.005,.0,.005,.0100])R(u-.00011,u+.00011,G0,.0058,'#15151d');
 R(-.0100,.0100,.0050,.0051,'#15151d');
 R(.0052,.0098,.0021,.00225,'#2a2320');R(.0055,.0057,G0,.0021,'#2a2320');R(.0093,.0095,G0,.0021,'#2a2320'); // bench
 // sign
 R(-.0024,.0024,.0068,.0083,back?'#2a2320':hue);if(px>90){const a=P(at3(0,.00712)),h=P(at3(0,.0083))[1]-P(at3(0,.0068))[1];x.fillStyle='#15151d';x.font=`700 ${Math.abs(h)*.72}px Geist`;x.textAlign='center';x.letterSpacing='0.08em';x.fillText('TRAM',a[0],a[1]);x.letterSpacing='0px'}
 // someone, waiting
 const a=P(at3(-.0027,G0)),b=P(at3(-.0027,G0+.00182)),s=(a[1]-b[1])/100;x.save();x.translate(a[0],a[1]);x.scale(s,s);x.fillStyle='#0a0a0e';x.beginPath();
 x.ellipse(1.5,-91.5,6.6,8.2,.08,0,7);x.fill();x.beginPath();x.moveTo(-3,-85);x.bezierCurveTo(-7,-81,-15,-80,-16.5,-72);x.bezierCurveTo(-18.5,-60,-18.5,-48,-16.5,-41);x.lineTo(-12.5,-41);x.bezierCurveTo(-13,-35,-13,-31,-12.5,-28);x.lineTo(-10,-28);x.lineTo(-9,-3);x.lineTo(-12,0);x.lineTo(-1.5,0);x.lineTo(-.2,-27);x.lineTo(1.2,-27);x.lineTo(3.6,0);x.lineTo(14.5,0);x.lineTo(11.5,-3);x.lineTo(11.2,-28);x.lineTo(13.4,-28);x.bezierCurveTo(14.5,-34,14.4,-38,14,-42);x.lineTo(17,-42);x.bezierCurveTo(19,-52,18.6,-64,17,-72);x.bezierCurveTo(15.5,-80,9,-81,6,-85);x.closePath();x.fill();x.restore();
 // the cable and the car coming in
 if(c){const L=s=>[S0[0]-RT[0]*(.013+.42*s)-FW[0]*(.004+.05*s),S0[1]-RT[1]*(.013+.42*s)-FW[1]*(.004+.05*s),.0119+.056*s-.03*s*(1-s)];x.strokeStyle='#2b2a37';x.lineWidth=2.2;for(const o of[0,.0011]){x.beginPath();let st=0;for(let i=0;i<=60;i++){const p=L(i/60);p[1]+=o;const q=P(p);if(q[2]<.004)break;st++?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1])}x.stroke()}
  const s=c.s,p=L(s),B=(u0,u1,z0,z1,f)=>poly([[u0,z0],[u1,z0],[u1,z1],[u0,z1]].map(([u,z])=>[p[0]+RT[0]*u,p[1]+RT[1]*u,p[2]+z]),f);
  B(-.0002,.0002,-.0024,.0002,'#2b2a37');B(-.0034,.0034,-.0060,-.0024,'#191922');B(-.0031,.0031,-.0044,-.0029,hue);for(const u of[-.00155,0,.00155])B(u-.0001,u+.0001,-.0044,-.0029,'#191922')}
}
// ---- the app itself: its own review panel, captured from the running app, before and after the edit
let UI=null;async function loadUI(){UI=await(await fetch('ui/ui.json')).json();const im=(i,s)=>new Promise((r,x)=>{const e=$(i);e.onload=()=>e.decode().then(r);e.onerror=x;e.src=s});await Promise.all([im('u0','ui/before.png'),im('u1','ui/after.png')]);
 for(const[i,k]of[['u0','before'],['u1','after']]){$(i).style.width=UI[k].clip[2]+'px';$(i).style.height=UI[k].clip[3]+'px'}}
function ui(t){const on=t>=T.ui&&t<T.out+.4,W=UI.before.clip[2],H=UI.before.clip[3];$('ui').style.visibility=on?'visible':'hidden';for(const k of['u0','u1','h0','h1','h2','h3'])$(k).style.visibility='hidden';if(!on)return null;
 const s0=1740/W,k=t<T.edit?'before':'after',row=UI.before.rows[0],A=UI.after.rows[0],y0=Math.max(row.box[1],A.box[1])+1,y1=Math.min(row.box[1]+row.box[3],A.box[1]+A.box[3])-1;
 // the row becomes a band across the whole frame; once the word has changed, the band moves on to the writer's own buttons
 const xa=A.old[0],xb=A.lines[0].r[0][0]+A.lines[0].r[0][2],last=A.btn[A.btn.length-1],s1=1700/(last[0]+last[2]-xa),pan=0;
 const z=eio((t-T.zoom)/.95),s=Math.exp(lp(Math.log(s0),Math.log(s1),z)),io=eo((t-T.ui)/.6),dr=Math.pow(cl((t-T.out)/.4),3);
 const cx=lp(90,110-xa*s1,z)-pan*s,cy=lp((1080-H*s0)/2,540-(y0+y1)/2*s1,z)+(1-io)*1080+dr*1200;const E=$('ui').style;E.width=W+'px';E.height=H+'px';E.transform=`translate(${cx}px,${cy}px) scale(${s})`;
 E.clipPath=`inset(${lp(0,y0,z)}px 0px ${lp(0,H-y1,z)}px 0px round ${lp(12,0,z)}px)`;$('u0').style.visibility=k=='before'?'visible':'hidden';$('u1').style.visibility=k=='after'?'visible':'hidden';
 // where a phrase has landed, its own pixels are inverted: the app's words, lit
 for(let i=0;i<4;i++){const q=UI.before.rows[3-i].lines[0].r[0],h=$('h'+i),a=(t-T.ui-.62-i*.52>=.64?1:0)*(i==3?1:1-z)*(t<T.edit?1:0);Object.assign(h.style,{visibility:a>0?'visible':'hidden',opacity:a,left:q[0]-3+'px',top:q[1]-1+'px',width:q[2]+6+'px',height:q[3]+2+'px'})}
 return{...UI,pt:q=>[cx+q[0]*s,cy+q[1]*s,q[2]*s,q[3]*s]}}
// ---- the F, drawn once the rest of the city is out, and one train that stops under the river
const FP=(()=>{const o=[],n=FL.length,q=i=>FL[cl(i,0,n-1)];for(let i=0;i<n-1;i++)for(let k=0;k<8;k++){const u=k/8,[a,b,c,d]=[q(i-1),q(i),q(i+1),q(i+2)];o.push([0,1].map(j=>.5*(2*b[j]+(c[j]-a[j])*u+(2*a[j]-5*b[j]+4*c[j]-d[j])*u*u+(3*b[j]-a[j]-3*c[j]+d[j])*u*u*u)))}o.push(FL[n-1]);return o})(),flen=(()=>{const o=[0];for(let i=1;i<FP.length;i++)o.push(o[i-1]+Math.hypot(FP[i][0]-FP[i-1][0],FP[i][1]-FP[i-1][1]));return o})(),fAt=s=>{s=cl(s,0,flen[flen.length-1]);let i=1;while(flen[i]<s)i++;const u=(s-flen[i-1])/(flen[i]-flen[i-1]);return[lp(FP[i-1][0],FP[i][0],u),lp(FP[i-1][1],FP[i][1],u),0]};
const RIV=flen[32]+(flen[40]-flen[32])*.22-.24,MID0=flen[72];
function fline(P,t,S){const a=ss(.15,.4,t-T.x2)*(1-ss(.0,.2,t-T.p3+.1));if(a<=0)return;const x=kx;const seg=(s0,s1,w,c)=>{x.strokeStyle=c;x.lineWidth=w;x.lineCap='butt';x.lineJoin='round';x.beginPath();let st=0;for(let i=0;i<=260;i++){const q=P(fAt(lp(s0,s1,i/260)));if(q[2]<.05)continue;st++?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1])}x.stroke()};
 x.globalAlpha=a;const g=eio((t-T.x2-.15)/1.0)*flen[flen.length-1];seg(0,g,7,css(mx(S,[.03,.01,.05],.86)));seg(0,g,3,LIT);
 const u=1-Math.pow(1-cl((t-T.x2-.45)/1.5),3),c=lp(MID0,RIV,u);x.globalAlpha=a*ss(.3,.5,t-T.x2);seg(c-.02,c+.46,20,css(mx(S,[.03,.01,.05],.9)));for(let i=0;i<4;i++)seg(c+i*.112,c+.094+i*.112,13,LIT);x.globalAlpha=1}
// ---- the front desks: a lit lobby, a desk, someone behind it, one parcel left open
function lobby(P,t,S){const C=G.C;const a=ss(.2,.8,t-T.p3)*(1-ss(.3,1.0,t-T.p4));if(a<=0)return;kx.globalAlpha=a;const blk=css(mx(S,[.03,.022,.045],.95));C.lobbies.forEach(([m,w,at],j)=>{const Q=(u,z)=>{const p=at(m+u,.029);return P([p[0],p[1],z])};const R=(u0,u1,z0,z1,f)=>{const q=[Q(u0,z0),Q(u1,z0),Q(u1,z1),Q(u0,z1)];if(q.some(p=>p[2]<.01))return;kx.fillStyle=f;kx.beginPath();q.forEach((p,i)=>i?kx.lineTo(p[0],p[1]):kx.moveTo(p[0],p[1]));kx.closePath();kx.fill()};
  R(-w*.62,w*.62,.0066,.0075,blk);R(-w*.5,w*.5,.0006,.0066,LIT);const d=(j%2?-1:1)*w*.12;R(d-.0030,d+.0030,.0007,.0021,blk);R(d-.0034,d+.0034,.0021,.0024,blk);R(d-.0006,d+.0006,.0024,.0034,blk);R(d-.00035,d+.00035,.0036,.0043,blk);
  const b=d+(j%2?.0052:-.0068);R(b,b+.0016,.0007,.0019,blk);R(b-.0007,b+.0001,.0019,.0021,blk);R(b+.0015,b+.0023,.0019,.0021,blk);R(-w*.5,-w*.5+.0003,.0007,.0065,blk);R(w*.5-.0003,w*.5,.0007,.0065,blk)});kx.globalAlpha=1}
const MARK=`<svg viewBox="0 0 32 32" width="128" height="128"><path fill="${INK}" fill-rule="evenodd" d="M16 2a14 14 0 1 1 0 28 14 14 0 0 1 0-28Zm0 6a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 7a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z"/></svg>`;
$('end').innerHTML=`<div class=e0 style="left:106px;top:74px;display:flex;align-items:center;gap:40px">${MARK}<b style="font:650 84px/1 Geist;letter-spacing:.24em">OVERSAID</b></div><div class=e1 style="left:100px;top:222px;font:400 218px/1 Instr;letter-spacing:-.02em;white-space:nowrap">oversaid-editor.web.app</div><div class=e2 style="left:112px;top:474px;font:600 58px/1.36 Geist;white-space:nowrap">Free and open source. <span style="font-weight:450">github.com/whimsinn/oversaid</span><br>You approve every review before it is sent.</div>`;
window.render=t=>{kx.setTransform(SC,0,0,SC,0,0);kx.clearRect(0,0,1920,1080);const cut=t>=T.out,c=cut?cam(Math.max(t,T.out+.12),CAM2):cam(t,CAM),S=sky(t);
 const st=[0,t-T.x1,t-T.x2,t-T.x3,t-T.x4],relit=t>=T.out+.55?t-T.out-.55:-99,blind=t>=T.ov+.3&&t<T.out+.12;
 cv.style.visibility=blind?'hidden':'visible';if(blind){kx.fillStyle=LIT;kx.fillRect(0,0,1920,1080)}
 else{const w=1-ss(.12,.7,c.eye[2]),hd=Math.hypot(c.at[0]-c.eye[0],c.at[1]-c.eye[1]),pt=(c.at[2]-c.eye[2])/hd,sh=w*pt/Math.tan(c.fov*Math.PI/360);c.at=[c.at[0],c.at[1],lp(c.at[2],c.eye[2],w)];const P=drawScene({...c,shift:sh,st,relit,t,gain:1.3,sky:S,fog:c.eye[2]>1.5?9:c.eye[2]>.3?3:.9+ss(T.p3,0,t)*1.6});const d=Math.hypot(c.eye[0],c.eye[1]);
  fline(P,t,S);if(!cut)lobby(P,t,S);if(d<1.6&&c.eye[2]<.6&&t>T.p4){const car=!cut&&t>T.stop+.5?{s:lp(.42,.0075,Math.pow(ss(-.1,1,(t-T.stop-.4)/(T.ov-T.stop-.85)),.8))}:null;stop(P,t,car,LIT,cut)}}
 words(t,S);const U=ui(t);tabs(t,U);const e=$('end');e.style.visibility=t>=T.end?'visible':'hidden';if(t>=T.end)[...e.children].forEach((d,i)=>d.style.opacity=ss(0,.16,t-T.end-.12-i*.22))};
window.T=T;window.poster=()=>{render(T.ov-1.62);for(const o of TX)o.d.style.visibility='hidden';kx.clearRect(0,0,1920,1080);const S=SKYS[1],off=-99;
 const e=[-.1010,-.0965,.0030],a=[-.0475,-.0415,.0030];const P=drawScene({eye:e,at:a,fov:23,minpx:1.7,shift:.67,st:[0,9,9,9,9],relit:off,t:8,gain:1.3,sky:S,fog:1.2});stop(P,24,null,LIT,false);
 const d=document.createElement('div');d.innerHTML=`<div style="position:absolute;left:100px;top:52px;font:400 238px/.94 Instr;letter-spacing:-.02em;color:${PAPER};white-space:pre">Four posts will tell you\nwhere they live.</div><div style="position:absolute;right:100px;top:352px;display:flex;align-items:center;gap:24px;color:${PAPER}">${MARK.replace(INK,PAPER).replace(/128/g,'70')}<b style="font:650 46px/1 Geist;letter-spacing:.24em;margin-right:-.24em">OVERSAID</b></div>`;$('f').append(d)};
window.ready=(async()=>{initGL(cv);await loadUI();await Promise.all(['100px Instr','italic 100px Instr','600 50px Geist'].map(f=>document.fonts.load(f)));await document.fonts.ready;place();return true})();
