// The city: every light is one person who could have written the post. Units are km, origin at the tram stop.
// Coastlines and the train line are hand-plotted approximations, not map data.
const KX=84.2,KY=111.2,LA0=40.7574,LO0=-73.9541;
const P=(la,lo)=>[(lo-LO0)*KX,(la-LA0)*KY];
const pl=a=>a.map(([a,b])=>P(a,b));
const MAN=pl([[40.7005,-74.0155],[40.718,-74.0165],[40.742,-74.0095],[40.757,-74.0045],[40.772,-73.9945],[40.8,-73.9745],[40.825,-73.959],[40.85,-73.946],[40.877,-73.927],[40.874,-73.911],[40.856,-73.922],[40.835,-73.9345],[40.813,-73.9335],[40.8,-73.929],[40.787,-73.9375],[40.776,-73.942],[40.765,-73.9525],[40.758,-73.9588],[40.75,-73.9665],[40.743,-73.9715],[40.735,-73.9742],[40.727,-73.9715],[40.713,-73.9765],[40.7085,-73.989],[40.705,-74.005]]);
const ISL=pl([[40.7493,-73.9616],[40.7502,-73.9604],[40.7575,-73.9524],[40.7650,-73.9452],[40.7715,-73.9402],[40.7728,-73.9408],[40.7705,-73.9428],[40.7640,-73.9482],[40.75698,-73.95462],[40.75675,-73.95424]]);
const LI=pl([[40.7862,-73.912],[40.778,-73.935],[40.769,-73.9385],[40.76,-73.947],[40.748,-73.9566],[40.742,-73.961],[40.7375,-73.962],[40.73,-73.962],[40.715,-73.969],[40.7045,-73.973],[40.704,-73.99],[40.693,-74.003],[40.675,-74.017],[40.655,-74.02],[40.638,-74.038],[40.609,-74.038],[40.592,-74.0],[40.573,-74.01],[40.572,-73.94],[40.585,-73.90],[40.62,-73.84],[40.64,-73.74],[40.72,-73.72],[40.79,-73.76],[40.795,-73.84],[40.77,-73.86],[40.775,-73.89]]);
const BX=pl([[40.8,-73.928],[40.813,-73.932],[40.835,-73.933],[40.856,-73.9205],[40.874,-73.9095],[40.878,-73.925],[40.912,-73.91],[40.895,-73.80],[40.815,-73.80],[40.80,-73.86],[40.805,-73.90]]);
const NJ=pl([[40.655,-74.10],[40.70,-74.04],[40.72,-74.032],[40.75,-74.0225],[40.80,-73.991],[40.85,-73.957],[40.92,-73.92],[41.1,-73.89],[41.1,-74.8],[40.4,-74.8],[40.5,-74.25],[40.64,-74.2]]);
const SI=pl([[40.645,-74.075],[40.60,-74.055],[40.50,-74.25],[40.62,-74.20]]);
const NE=pl([[40.92,-73.905],[40.90,-73.79],[41.0,-73.6],[41.1,-73.3],[41.5,-73.0],[41.6,-73.85],[41.1,-73.875]]);
const LONG=pl([[40.795,-73.755],[40.72,-73.715],[40.64,-73.735],[40.59,-73.5],[40.65,-72.8],[40.95,-72.8],[40.92,-73.4],[40.87,-73.65]]);
const PARK=pl([[40.7681,-73.9819],[40.7644,-73.973],[40.7968,-73.9493],[40.8005,-73.9582]]);
const FL=pl([[40.7025,-73.801],[40.7215,-73.8445],[40.7466,-73.8913],[40.7541,-73.9426],[40.7591,-73.9532],[40.7646,-73.9661],[40.764,-73.9773],[40.7587,-73.9813],[40.7497,-73.9878],[40.7382,-73.9962],[40.7323,-74.0005],[40.7254,-73.9962],[40.7234,-73.9899],[40.7186,-73.9881],[40.7137,-73.9902],[40.7014,-73.9868],[40.6923,-73.9873],[40.6861,-73.9908],[40.6736,-73.9959],[40.6663,-73.9803],[40.6441,-73.9795],[40.62,-73.9765],[40.5774,-73.9811]]);
let sd=20250519;const R=()=>{sd=sd+0x6D2B79F5|0;let t=Math.imul(sd^sd>>>15,1|sd);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const inside=(p,x,y)=>{let c=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])c=!c}return c};
const dF=(x,y)=>{let m=1e9;for(let i=1;i<FL.length;i++){const[a,b]=FL[i-1],[c,d]=FL[i],u=c-a,v=d-b;let k=((x-a)*u+(y-b)*v)/(u*u+v*v);k=Math.max(0,Math.min(1,k));m=Math.min(m,Math.hypot(x-a-k*u,y-b-k*v))}return m};
const gs=(x,y,c,s)=>Math.exp(-((x-c[0])**2+(y-c[1])**2)/(2*s*s));
const MID=P(40.757,-73.976),FID=P(40.7085,-74.011),LIC=P(40.7475,-73.9475),DBK=P(40.692,-73.986);

function build(){
  const box=[],lit=[]; // box: x y w d h ang ; lit: x y z nx ny w h level rnd
  let rank=0,base=99;const light=(x,y,z,nx,ny,w,h,L)=>{lit.push(x,y,z,nx,ny,(rank++>=0&&R()>base?-w:w),h,L,R())};
  const bx=(x,y,w,d,z0,z1,a)=>box.push(x,y,w,d,z1,a,z0);
  const tower=(x,y,w,d,h,a,L,near,cap,dens)=>{
    box.push(x,y,w,d,h,a,0);
    const ca=Math.cos(a),sa=Math.sin(a),fl=Math.floor(h/.0036);
    const sides=[[w,0,-d/2,0,-1],[w,0,d/2,0,1],[d,-w/2,0,-1,0],[d,w/2,0,1,0]];
    let tot=0;for(const s of sides)tot+=Math.floor(s[0]/.0042)*fl;
    const want=Math.min(cap,tot*dens),p=want/Math.max(1,tot);base=near||L===3?(farN(h)*(L===3?1.6:1)/Math.max(1,want)):99;
    if(tot>4000&&p<.05){for(let i=0;i<want;i++){const s=sides[R()*4|0],n=Math.floor(s[0]/.0042),c=R()*n|0,f=1+(R()*fl|0),o=(c+.5)/n*s[0]-s[0]/2,lx=s[1]+(s[3]?0:o),ly=s[2]+(s[3]?o:0);light(x+lx*ca-ly*sa,y+lx*sa+ly*ca,f*.0036-.0014,s[3]*ca-s[4]*sa,s[3]*sa+s[4]*ca,.0028,.0022,L)}return}
    for(const s of sides){const n=Math.floor(s[0]/.0042);for(let f=1;f<=fl;f++){const fb=R()<.08?2.2:1;for(let c=0;c<n;c++){if(R()>p*fb)continue;const o=(c+.5)/n*s[0]-s[0]/2,lx=s[1]+(s[3]?0:o),ly=s[2]+(s[3]?o:0);
      light(x+lx*ca-ly*sa,y+lx*sa+ly*ca,f*.0036-.0014,s[3]*ca-s[4]*sa,s[3]*sa+s[4]*ca,.0028,.0022,L)}}}
    base=99};const farN=h=>16+Math.min(60,h*300);
  const area=(poly,ang,ax,ay,lots,fn)=>{const c=Math.cos(ang),s=Math.sin(ang);let a=1e9,b=-1e9,d=1e9,e=-1e9;for(const[x,y]of poly){const u=x*c+y*s,v=-x*s+y*c;a=Math.min(a,u);b=Math.max(b,u);d=Math.min(d,v);e=Math.max(e,v)}
    for(let u=a;u<b;u+=ax)for(let v=d;v<e;v+=ay)for(let i=0;i<lots;i++){const lu=u+.012+(i+.5)*(ax-.024)/lots,lv=v+ay/2,x=lu*c-lv*s,y=lu*s+lv*c;if(inside(poly,x,y))fn(x,y,(ax-.024)/lots,ay-.018)}};
  // The row on the river that the third post is about: walk-ups and towers side by side, seen square on
  const RA=P(40.75,-73.9665),RU=[.588,.809],RN=[-.809,.588];const rowS=(x,y)=>(x-RA[0])*RU[0]+(y-RA[1])*RU[1],rowN=(x,y)=>(x-RA[0])*RN[0]+(y-RA[1])*RN[1];
  const onRow=(x,y,m)=>{const a=rowS(x,y),b=rowN(x,y);return a>.18&&a<.98&&b>-.06&&b<m};
  const lvl=(x,y,h)=>{const d=dF(x,y);return d<.16+.42*Math.pow(R(),1.5)?(h>.036?3:2):1};
  // Manhattan
  area(MAN,-29*Math.PI/180,.25,.08,5,(x,y,w,d)=>{if(inside(PARK,x,y)||onRow(x,y,.11))return;const near=Math.hypot(x,y+.6)<2.6||Math.hypot(x-FID[0],y-FID[1])<1.1,g=gs(x,y,MID,1.25)+1.1*gs(x,y,FID,.7);
    let h=.014+.03*R()+g*(.05+.2*R()*R()*(R()<.5?1.2:.4));if(g>.35&&R()<.07)h+=.1+.16*R();if(R()<.07)h+=.045*R()+.02;if(Math.hypot(x,y)<1.35)h=Math.min(h,.075+.03*R());
    {const q=Math.hypot(x+.5,y+.7);if(q<2.6)h=Math.min(h,.022+.17*q)}const L=lvl(x,y,h);tower(x,y,w*(.75+.2*R()),d*(.7+.25*R()),h,-29*Math.PI/180,L,near,L===3?(near?620:260):near?330:farN(h)*1.5,L===3?.5:near?.45:.6);if(R()<.55)light(x+w*.6,y,.006,0,0,.003,.003,L>2?2:L)});
  // Queens and Brooklyn
  area(LI,12*Math.PI/180,.21,.1,2,(x,y,w,d)=>{const dd=Math.hypot(x-.3,y+1);if(dd>9&&R()<.35)return;const near=dd<2.6,g=gs(x,y,LIC,.5)+.8*gs(x,y,DBK,.6);let h=.008+.008*R()+g*(.03+.17*R()*R());if(R()<.035)h+=.04+.03*R();const L=lvl(x,y,h);
    tower(x,y,w*.8,d*.75,h,12*Math.PI/180,L,near,L===3?(near?420:80):near?70:farN(h)*.8,L===3?.5:near?.34:.6);light(x+w*.55,y+d*.6,.006,0,0,.003,.003,L>2?2:L);if(R()<.6)light(x-w*.55,y+d*.3,.006,0,0,.003,.003,L>2?2:L)});
  // both shores by the island: the neighbours it can be lost among
  for(let i=0;i<40;i++){const y=-.42+i*.044,x=(y<.84?-.396+.632*y:.135+.7*(y-.84))-.03-.07*(i%3)-.02*R();if(!onRow(x,y,.11))tower(x,y,.032+.02*R(),.026+.02*R(),i<16?.044+.02*R():.05+.085*R(),-29*Math.PI/180,3,true,520,.46)}
  for(let i=0;i<30;i++){const y=-.62+i*.05,x=.115+.6*(y+.5)+.05+.07*(i%3)+.02*R();tower(x,y,.03+.02*R(),.026+.02*R(),.045+.075*R(),12*Math.PI/180,3,true,520,.46)}
  const RANG=Math.atan2(RU[1],RU[0]);const row=[[.036,.021,2],[.032,.078,3],[.03,.017,2],[.036,.026,2],[.034,.056,3],[.028,.0195,2],[.03,.0255,2],[.036,.0165,2],[.034,.088,3],[.030,.022,2],[.036,.0275,2],[.030,.0175,2],[.040,.066,3],[.028,.024,2],[.034,.0185,2],[.030,.096,3],[.036,.0215,2],[.03,.0265,2],[.034,.0175,2],[.034,.07,3],[.032,.022,2]];
  const lobbies=[];{let s=.215;const at=(s,n)=>[RA[0]+RU[0]*s+RN[0]*n,RA[1]+RU[1]*s+RN[1]*n];
   row.forEach(([w,h,L],i)=>{const m=s+w/2,[x,y]=at(m,.045);tower(x,y,w-.0012,.03,h,RANG,L,true,900,L===3?.6:.62);
    if(L===2){const[tx,ty]=at(m+(i%2?.006:-.007),.045);bx(tx,ty,.0036,.0036,h,h+.0022,RANG);bx(tx,ty,.0054,.0054,h+.0022,h+.0066,RANG);bx(tx,ty,.0034,.0034,h+.0066,h+.0078,RANG)}
    else{const[tx,ty]=at(m,.045);bx(tx,ty,w*.5,.016,h,h+.005,RANG);const[lx,ly]=at(m,.0294);lit.push(lx,ly,.0036,-RN[0],-RN[1],w*.62,.0058,3,.0252);lobbies.push([m,w*.62,at])}
    s+=w})
   // the next street back, so there is sky only above the roofs
   for(let i=0;i<26;i++){const[x,y]=at(.2+i*.031,.135+.03*(i%2));tower(x,y,.026+.008*R(),.03,.012+.02*R(),RANG,2,true,120,.4)}}
  // The Brooklyn Bridge
  {const A=P(40.7077,-73.9993),B=P(40.7043,-73.9945),d=Math.hypot(B[0]-A[0],B[1]-A[1]),u=[(B[0]-A[0])/d,(B[1]-A[1])/d],an=Math.atan2(u[1],u[0]);const at=s=>[A[0]+u[0]*s,A[1]+u[1]*s];
   for(const s of[0,d]){const[x,y]=at(s);for(const o of[-.012,0,.012])bx(x-u[1]*o,y+u[0]*o,.014,.006,0,.085,an);bx(x,y,.014,.032,.072,.087,an)}
   const n=70;for(let i=0;i<=n;i++){const s=-.29+(d+.58)*i/n,[x,y]=at(s);bx(x,y,(d+.58)/n+.001,.026,.040-(s<0?-s*.05:s>d?(s-d)*.05:0),.0445-(s<0?-s*.05:s>d?(s-d)*.05:0),an);
    const k=s<0?-s/.29:s>d?(s-d)/.29:0,z=s>=0&&s<=d?.047+.037*Math.pow(2*s/d-1,2):.084-.042*k;bx(x,y,(d+.58)/n+.001,.022,z-.0012,z+.0012,an);if(i%2===0)bx(x,y,.0012,.022,.042,z,an);if(i%3===0)light(x,y,z+.002,0,0,.003,.003,1)}}
  // Landmarks, so the skyline is somewhere
  {const LM=(la,lo,parts,L)=>{const[x,y]=P(la,lo);for(const[w,d,h,n]of parts){if(n)tower(x,y,w,d,h,-29*Math.PI/180,L,false,n,.6);else bx(x,y,w,d,0,h,-29*Math.PI/180)}};
   LM(40.7484,-73.9857,[[.12,.055,.085,120],[.085,.05,.20,160],[.052,.042,.31,140],[.018,.018,.375],[.005,.005,.443]],3);
   LM(40.7516,-73.9755,[[.06,.055,.13,90],[.034,.034,.245,110],[.022,.022,.275,20],[.012,.012,.295],[.0035,.0035,.319]],1);
   LM(40.7127,-74.0134,[[.062,.062,.26,320],[.05,.05,.36,120],[.036,.036,.417,40],[.005,.005,.541]],1);
   
   LM(40.7074,-74.0088,[[.05,.04,.17,120],[.028,.028,.25,60],[.006,.006,.29]],1);LM(40.7105,-74.0113,[[.05,.05,.297,200]],1)}
  // The Bronx
  area(BX,-20*Math.PI/180,.25,.13,2,(x,y,w,d)=>{const h=.012+.02*R();for(let i=0;i<5;i++)light(x+(R()-.5)*w,y+(R()-.5)*d,h*R(),0,0,.003,.003,1)});
  // Everywhere else, out past the horizon
  const wild=(poly,n,cs)=>{let a=1e9,b=-1e9,d=1e9,e=-1e9;for(const[x,y]of poly){a=Math.min(a,x);b=Math.max(b,x);d=Math.min(d,y);e=Math.max(e,y)}let k=0,g=0;while(k<n&&g++<n*30){let x=a+R()*(b-a),y=d+R()*(e-d);if(R()<.72){const c=cs[R()*cs.length|0];const r=c[2]*Math.pow(R(),.8)*2,th=R()*6.283;x=c[0]+r*Math.cos(th);y=c[1]+r*Math.sin(th)}if(R()<.5){if(R()<.5)x=Math.round(x/.22)*.22;else y=Math.round(y/.22)*.22}if(!inside(poly,x,y))continue;light(x,y,.006+.02*R()*R(),0,0,.003,.003,0);k++}};
  const cl=(n,x0,x1,y0,y1,s)=>Array.from({length:n},()=>[x0+R()*(x1-x0),y0+R()*(y1-y0),s*(.4+R())]);
  wild(NJ,150000,[P(40.735,-74.06).concat(2.2),P(40.76,-74.03).concat(1),P(40.79,-74.02).concat(1.5),P(40.735,-74.17).concat(3),P(40.86,-74.15).concat(4),...cl(24,-60,-6,-30,30,3)]);
  wild(SI,7000,cl(6,-22,-10,-24,-13,2));wild(NE,30000,cl(20,5,60,18,70,3));wild(LONG,32000,cl(20,18,80,-12,18,3));
  // The island: a spine of towers, a low end, one stop
  const A=Math.atan2(1.7,1.16)-Math.PI/2; // along the island
  const along=(s,o)=>{const ux=.555,uy=.832;return[ux*s+uy*o,uy*s-ux*o]};
  const it=[[.30,-.05,.052,.02,.062],[.34,.055,.05,.02,.052],[.43,-.05,.06,.02,.074],[.48,.05,.055,.02,.06],[.56,-.045,.05,.022,.068],[.62,.05,.05,.02,.07],[.70,-.04,.055,.02,.058],[.78,.045,.05,.02,.066],[.88,-.035,.05,.02,.06],[.97,.04,.05,.02,.056],[1.08,-.02,.05,.02,.05],[1.35,0,.04,.024,.064],[.17,-.055,.05,.018,.047],[.2,.05,.045,.018,.05]];
  for(const[s,o,w,d,h]of it){const[x,y]=along(s,o);tower(x,y,d,w,h,A,h>.045?4:2,true,400,.42)}
  for(let i=0;i<30;i++){const s=.05+i*.05,[x,y]=along(s,i%2?.08:-.08);light(x,y,.005,0,0,.0022,.0022,i%3?2:4)}
  // the stop's own light, so the water can find it; the gap is the person standing in it
  for(const[u0,u1]of[[-.0097,-.00318],[-.00222,.0097]]){const u=(u0+u1)/2;lit.push(-.0451+.7071*u,-.0451-.7071*u,.0036,-.7071,-.7071,u1-u0,.0044,4,.0252)}
  // nearest the end survive longest: sort so that dead lights can be skipped
  const n9=lit.length/9,cnt=[0,0,0,0,0,0];for(let i=0;i<n9;i++)cnt[lit[i*9+7]+1]++;for(let i=1;i<6;i++)cnt[i]+=cnt[i-1];const start=cnt.slice(0,5),L=new Float32Array(lit.length),at=cnt.slice();
  for(let i=0;i<n9;i++){const j=at[lit[i*9+7]]++;for(let k=0;k<9;k++)L[j*9+k]=lit[i*9+k]}
  return{lobbies,RU,RN,box:new Float32Array(box),lit:L,start,nb:box.length/7,nl:lit.length/9};
}
