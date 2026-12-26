const M={mul(a,b){const o=new Float32Array(16);for(let i=0;i<4;i++)for(let j=0;j<4;j++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+j]*b[i*4+k];o[i*4+j]=s}return o},
 persp(f,as,n,fr){const t=1/Math.tan(f/2);return new Float32Array([t/as,0,0,0,0,t,0,0,0,0,(fr+n)/(n-fr),-1,0,0,2*fr*n/(n-fr),0])},
 look(e,c,u){let z=nrm(sub(e,c)),x=nrm(crs(u,z)),y=crs(z,x);return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,e),-dot(y,e),-dot(z,e),1])}};
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],crs=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],nrm=a=>{const l=Math.hypot(...a);return a.map(v=>v/l)};
let gl,PR={},G={},W,H,FB;
const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,'#version 300 es\nprecision highp float;'+s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o};
const prog=(v,f)=>{const p=gl.createProgram();gl.attachShader(p,sh(gl.VERTEX_SHADER,v));gl.attachShader(p,sh(gl.FRAGMENT_SHADER,f));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));const u={};for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i<n;i++){const a=gl.getActiveUniform(p,i),k=a.name.replace('[0]','');u[k]=gl.getUniformLocation(p,a.name)}return{p,u}};
const buf=(d,t)=>{const b=gl.createBuffer();gl.bindBuffer(t||gl.ARRAY_BUFFER,b);gl.bufferData(t||gl.ARRAY_BUFFER,d,gl.DYNAMIC_DRAW);return b};
function initGL(cv){W=cv.width;H=cv.height;gl=cv.getContext('webgl2',{antialias:true,alpha:false,preserveDrawingBuffer:true});
 const C=build();G.C=C;
 PR.box=prog(`in vec3 q;in vec4 a;in vec3 b;uniform mat4 vp;uniform float mz;uniform vec3 eye;out float ds;out float sh;void main(){float c=cos(b.y),s=sin(b.y);vec2 p=q.xy*a.zw;vec3 w=vec3(a.xy+vec2(p.x*c-p.y*s,p.x*s+p.y*c),mix(b.z,b.x,q.z));
  int f=gl_VertexID/6;sh=f==0?.10:(f==1||f==3)?0.:.055;ds=length(vec3(a.xy,0.)-eye);gl_Position=vp*vec4(w.xy,w.z*mz,1.);}`,`in float ds;in float sh;uniform vec3 col,sky;uniform float fog;out vec4 o;void main(){float k=clamp(log(ds/fog)*.55,0.,1.);k=floor(k*5.+.5)/5.*.62;o=vec4(mix(mix(col,sky,sh*(1.-k*1.4)),sky,k),1.);}`);
 // step[k]: seconds since the lights that fail post k began to go out (negative = not yet). relit: same for the edit.
 PR.lit=prog(`in vec2 q;in vec3 a;in vec2 n;in vec2 sz;in vec2 lr;uniform mat4 vp;uniform float mz;uniform vec2 res;uniform vec3 eye;uniform float st[5];uniform float relit;uniform vec3 heat[5];uniform vec2 ctr;uniform float minpx,gain,sweep;out vec4 c;
 void main(){float L=lr.x,r=lr.y;float d=length(a.xy-ctr);
  // the dark closes in from far away toward the place that is left
  float on=1.;vec3 col=heat[0];
  for(int k=1;k<5;k++){float s=st[k];float wv=sweep*(1.-smoothstep(0.,(k==1?24.:k==2?11.:k==3?6.:1.05),d))*.6+fract(r*float(k)*7.31+r)*.5;
   if(L<float(k)){on*=1.-smoothstep(wv,wv+.07,s);} else {float h=smoothstep(wv*.8,wv*.8+.45,s);col=mix(col,heat[k],h);} }
  if(relit>-50.){float wv=smoothstep(0.,3.2,d)*1.15+fract(r*13.7)*.45;float s=smoothstep(wv,wv+.09,relit);if(L==3.)on=max(on,s);col=mix(col,heat[3]*1.08,smoothstep(wv,wv+.4,relit));}
  if(on<.01){gl_Position=vec4(2.,2.,2.,1.);c=vec4(0.);return;}
  vec3 toE=eye-a;if(sz.x<0.){float k=1.-smoothstep(L>2.5?3.2:1.6,L>2.5?6.:3.6,length(toE)*(.8+.4*fract(r*17.1)));if(k<.02){gl_Position=vec4(2.,2.,2.,1.);c=vec4(0.);return;}on*=k;}float face=1.;vec3 rt,up=vec3(0.,0.,1.);
  if(n.x==0.&&n.y==0.){rt=normalize(vec3(-toE.y,toE.x,0.)+1e-6);}else{rt=vec3(-n.y,n.x,0.);face=dot(n,normalize(toE.xy));}
  if(face<=0.){gl_Position=vec4(2.,2.,2.,1.);c=vec4(0.);return;}
  vec3 p=a+(n.x==0.&&n.y==0.?vec3(0.):vec3(n*.0006,0.));
  vec4 o=vp*vec4(p.xy,p.z*mz,1.);vec4 ex=vp*vec4((p+rt*abs(sz.x)*.5).xy,p.z*mz,1.),ey=vp*vec4(p.xy,(p.z+sz.y*.5)*mz,1.);
  if(o.w<=0.01){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec2 s0=o.xy/o.w,dx=(ex.xy/ex.w-s0)*res*.5,dy=(ey.xy/ey.w-s0)*res*.5;float lx=length(dx),ly=length(dy);
  float top=smoothstep(.8,3.,eye.z);float m=minpx*(.66+.5*fract(r*91.7)+1.1*step(.93,fract(r*51.3)));float a1=1.;
  if(lx<m){a1*=mix(1.,max(.45,lx/m+.45),.7);dx=lx>1e-5?dx/lx*m:vec2(m,0.);if(abs(dx.x)<m*.8)dx=vec2(m,0.);}
  if(ly<m){a1*=mix(1.,max(.45,ly/m+.45),.7);dy=vec2(0.,m);}
  if(top>0.){dx=mix(dx,vec2(m,0.),top);dy=mix(dy,vec2(0.,m),top);}
  vec2 off=(q.x*dx+q.y*dy)/(res*.5);
  gl_Position=vec4(o.xy+off*o.w,o.z-o.w*(.00002+.0025*top),o.w);
  float br=.5+.7*pow(fract(r*37.7),1.6);float far=clamp(1.15-length(toE)/26.,.16,1.);
  c=vec4(mix(col*mix(.78,1.1,fract(r*5.3)),vec3(1.,.97,.93),.55*step(.9,fract(r*23.9))),on*br*a1*far*gain);}`,`in vec4 c;out vec4 o;void main(){o=c;}`);
 PR.flat=prog(`in vec2 a;uniform mat4 vp;uniform float z;void main(){gl_Position=vp*vec4(a,z,1.);}`,`uniform vec3 col;out vec4 o;void main(){o=vec4(col,1.);}`);
 PR.water=prog(`in vec2 a;uniform mat4 vp;out vec2 w;void main(){w=a;gl_Position=vp*vec4(a,0.,1.);}`,`in vec2 w;uniform sampler2D tx;uniform vec2 res;uniform float t,amt;uniform vec3 col,eye;out vec4 o;
 float h(vec2 p){p=fract(p*vec2(123.34,345.45));p+=dot(p,p+34.345);return fract(p.x*p.y);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
 void main(){vec2 uv=gl_FragCoord.xy/res;vec3 c=col;if(amt>0.){float d=length(vec3(w,0.)-eye);
  // ripples keep a roughly even size on screen, so near water breaks into slabs and far water into threads
  vec2 q=(w-eye.xy);float ld=log(d);float an=atan(q.x,q.y);float r1=n(vec2(an*26.,ld*34.-t*.35)),r2=n(vec2(an*70.,ld*95.+t*.6));
  float k=(r1-.5)*.012+(r2-.5)*.005;vec3 s=vec3(0.);for(int i=0;i<9;i++){float f=float(i)-4.;s+=texture(tx,uv+vec2(k*(1.+.15*f),f*.0085+(r2-.5)*.03)).rgb;}
  s/=9.;float br=smoothstep(.26,.62,r1*.55+r2*.45);float k2=smoothstep(max(col.r,max(col.g,col.b))*.5,1.,min(s.r,min(s.g,s.b))*1.0+max(0.,s.b-col.b)*1.3);vec3 l=vec3(1.,.88,.68)*min(k2*1.35,.95);c=mix(col,min(s,col)+l*br,amt*mix(.55,1.,br));}o=vec4(c,1.);}`);
 G.vb=gl.createVertexArray();gl.bindVertexArray(G.vb);
 const f=[];const face=(a,b,c,d)=>f.push(...a,...b,...c,...a,...c,...d);const v=(x,y,z)=>[x/2,y/2,z];
 face(v(-1,-1,1),v(1,-1,1),v(1,1,1),v(-1,1,1));face(v(-1,-1,0),v(1,-1,0),v(1,-1,1),v(-1,-1,1));face(v(1,-1,0),v(1,1,0),v(1,1,1),v(1,-1,1));face(v(1,1,0),v(-1,1,0),v(-1,1,1),v(1,1,1));face(v(-1,1,0),v(-1,-1,0),v(-1,-1,1),v(-1,1,1));
 const at=(p,nm,n,st,o,dv)=>{const l=gl.getAttribLocation(p.p,nm);if(l<0)return;gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,n,gl.FLOAT,false,st*4,o*4);if(dv)gl.vertexAttribDivisor(l,1)};
 buf(new Float32Array(f));at(PR.box,'q',3,3,0);buf(C.box);at(PR.box,'a',4,7,0,1);at(PR.box,'b',3,7,4,1);
 const qb=buf(new Float32Array([-1,-1,1,-1,-1,1,1,1])),lb=buf(C.lit);G.lb=lb;G.sub=new Float32Array(C.lit.length);
 G.vl=C.start.map(o=>{const v=gl.createVertexArray();gl.bindVertexArray(v);gl.bindBuffer(gl.ARRAY_BUFFER,qb);at(PR.lit,'q',2,2,0);gl.bindBuffer(gl.ARRAY_BUFFER,lb);const f=o*9;at(PR.lit,'a',3,9,f,1);at(PR.lit,'n',2,9,f+3,1);at(PR.lit,'sz',2,9,f+5,1);at(PR.lit,'lr',2,9,f+7,1);return v});
 // land: ear-clipped
 const tri=p=>{p=p.slice();let A=0;for(let i=0,j=p.length-1;i<p.length;j=i++)A+=p[j][0]*p[i][1]-p[i][0]*p[j][1];if(A<0)p.reverse();const o=[];let g=0;while(p.length>2&&g++<999){for(let i=0;i<p.length;i++){const a=p[(i+p.length-1)%p.length],b=p[i],c=p[(i+1)%p.length];if((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<=0)continue;if(p.some(q=>q!==a&&q!==b&&q!==c&&inside([a,b,c],q[0],q[1])))continue;o.push(...a,...b,...c);p.splice(i,1);break}}return o};
 const land=[MAN,ISL,LI,BX,NJ,SI,NE,LONG].flatMap(tri);G.nland=land.length/2;G.va=gl.createVertexArray();gl.bindVertexArray(G.va);buf(new Float32Array(land));at(PR.flat,'a',2,2,0);
 G.vw=gl.createVertexArray();gl.bindVertexArray(G.vw);const S=300;const wq=[];const cs=[-300,-60,-10,-3,3,10,60,300];for(let i=0;i<7;i++)for(let j=0;j<7;j++){const a=cs[i],b=cs[i+1],c=cs[j],d=cs[j+1];wq.push(a,c,b,c,b,d,a,c,b,d,a,d)}G.nw=wq.length/2;buf(new Float32Array(wq));at(PR.water,'a',2,2,0);
 const tx=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tx);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,W/2,H/2,0,gl.RGBA,gl.UNSIGNED_BYTE,null);for(const[k,v2]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v2);
 FB=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,FB);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tx,0);const rb=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,rb);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,W/2,H/2);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,rb);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 G.tx=tx;gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);return C;}
const hex=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
const SKY=hex('#13121b'),SEA=hex('#07070a'),LAND=hex('#0a0a0e'),BLK=hex('#0b0b10');
const HEAT=['#d5ccff','#f3d6ff','#ffe2ee','#fff1d6','#ffdf9f'].flatMap(hex);
const mx=(a,b,u)=>a.map((v,i)=>v+(b[i]-v)*u);
function drawScene(o){o.sky=o.sky||SKY;o.blk=mx(o.sky,[.03,.022,.045],.93);o.land=mx(o.sky,[.03,.022,.045],.84);o.sea=o.sea||mx(o.sky,[.02,.01,.04],.2); // o:{eye,at,fov,st:[5],relit,t,minpx,gain}
 const near=Math.max(.003,o.eye[2]*.04),far=260,asp=W/H,V=M.look(o.eye,o.at,[0,0,1]),PJ=M.persp(o.fov*Math.PI/180,asp,near,far);PJ[9]=o.shift||0;const VP=M.mul(PJ,V),hi=Math.min(1,Math.max(0,(o.eye[2]-1)/4));o.blk=mx(o.sky,[.03,.022,.045],.93-.15*hi);o.land=mx(o.sky,[.03,.022,.045],.84-.14*hi);
 const pass=(mz,w,h)=>{gl.viewport(0,0,w,h);
  gl.useProgram(PR.box.p);gl.uniformMatrix4fv(PR.box.u.vp,false,VP);gl.uniform1f(PR.box.u.mz,mz);gl.uniform3fv(PR.box.u.col,o.blk);gl.uniform3fv(PR.box.u.sky,mz<0?o.sea:o.sky);gl.uniform3fv(PR.box.u.eye,o.eye);gl.uniform1f(PR.box.u.fog,o.fog||1.2);gl.bindVertexArray(G.vb);gl.disable(gl.BLEND);gl.drawArraysInstanced(gl.TRIANGLES,0,30,G.C.nb);gl.enable(gl.BLEND);
  const u=PR.lit.u;gl.useProgram(PR.lit.p);gl.uniformMatrix4fv(u.vp,false,VP);gl.uniform1f(u.mz,mz);gl.uniform2f(u.res,w,h);gl.uniform3fv(u.eye,o.eye);gl.uniform1fv(u.st,o.st);gl.uniform1f(u.relit,o.relit??-99);gl.uniform3fv(u.heat,HEAT);gl.uniform2f(u.ctr,0,.3);gl.uniform1f(u.minpx,(o.minpx||1.5)*(H/1080)*(w/W));gl.uniform1f(u.gain,o.gain??1);gl.uniform1f(u.sweep,1);
  gl.depthMask(false);gl.bindVertexArray(G.vl[0]);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,G.nv);gl.depthMask(true);};
 // send only the lights that can be seen from here
 {let z=0;for(let k=1;k<5;k++)if(o.st[k]>1.6)z=k;if(o.relit>-50)z=Math.min(z,3);const A=G.C.lit,S=G.sub,[ex,ey]=o.eye,ez=o.eye[2];let n=0;for(let i=G.C.start[z]*9;i<A.length;i+=9){const dx=ex-A[i],dy=ey-A[i+1];
  const d2=dx*dx+dy*dy+ez*ez;if(d2>9){const p=Math.pow(9/d2,.62)+ez*.022;if(p<1){const q=A[i+8]*113.7;if(q-Math.floor(q)>p)continue}}
  if((A[i+3]||A[i+4])&&A[i+3]*dx+A[i+4]*dy<=0)continue;if(A[i+5]<0){const m=A[i+7]>2.5?7.5:4.5;if(dx*dx+dy*dy+ez*ez>m*m)continue}
  const x=A[i],y=A[i+1],zz=A[i+2],w=VP[3]*x+VP[7]*y+VP[11]*zz+VP[15],p=VP[0]*x+VP[4]*y+VP[8]*zz+VP[12];if(w<-.02||Math.abs(p)>w*1.04+.03)continue;for(let k=0;k<9;k++)S[n+k]=A[i+k];n+=9}
  G.nv=n/9;gl.bindBuffer(gl.ARRAY_BUFFER,G.lb);gl.bufferSubData(gl.ARRAY_BUFFER,0,S,0,n)}
 gl.enable(gl.DEPTH_TEST);const refl=o.eye[2]<1.2;
 if(refl){gl.bindFramebuffer(gl.FRAMEBUFFER,FB);gl.clearColor(...o.sea,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);pass(-1,W/2,H/2);gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
 gl.viewport(0,0,W,H);gl.clearColor(...o.sky,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 gl.disable(gl.BLEND);{const u=PR.water.u;gl.useProgram(PR.water.p);gl.uniformMatrix4fv(u.vp,false,VP);gl.uniform2f(u.res,W,H);gl.uniform1f(u.t,o.t);gl.uniform1f(u.amt,refl?Math.min(1,(1.2-o.eye[2])/.8)*.9:0);gl.uniform3fv(u.col,o.sea);gl.uniform3fv(u.eye,o.eye);gl.bindTexture(gl.TEXTURE_2D,G.tx);gl.bindVertexArray(G.vw);gl.disable(gl.DEPTH_TEST);gl.drawArrays(gl.TRIANGLES,0,G.nw);
 gl.useProgram(PR.flat.p);gl.uniformMatrix4fv(PR.flat.u.vp,false,VP);gl.uniform1f(PR.flat.u.z,0);gl.uniform3fv(PR.flat.u.col,o.land);gl.bindVertexArray(G.va);gl.drawArrays(gl.TRIANGLES,0,G.nland);gl.enable(gl.DEPTH_TEST);}
 pass(1,W,H);
 return (p)=>{const x=VP[0]*p[0]+VP[4]*p[1]+VP[8]*p[2]+VP[12],y=VP[1]*p[0]+VP[5]*p[1]+VP[9]*p[2]+VP[13],w=VP[3]*p[0]+VP[7]*p[1]+VP[11]*p[2]+VP[15];return[(x/w*.5+.5)*1920,(.5-y/w*.5)*1080,w]};}
