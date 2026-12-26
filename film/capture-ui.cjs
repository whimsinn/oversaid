// Captures the app's own review panel (fictional example, scripted review), before and after the edit, from the
// running app. node capture-ui.cjs <app url>. Rerun after any app change; the film reads every position from ui.json.
const {chromium}=require('playwright'),fs=require('fs'),path=require('path');
(async()=>{const url=process.argv[2]||'http://127.0.0.1:5327/',out=path.join(__dirname,'scene/ui');fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch();try{const c=await b.newContext({viewport:{width:+process.env.VW||544,height:1000},deviceScaleFactor:8,reducedMotion:'reduce',colorScheme:'dark'});
await c.route('**/*',r=>{const u=new URL(r.request().url());return u.hostname==='127.0.0.1'||['data:','blob:'].includes(u.protocol)?r.continue():r.abort()});
const p=await c.newPage();await p.goto(url);
await p.getByRole('button',{name:/open the fictional example/i}).first().click();await p.locator('.post-input').waitFor();
await p.locator('.ws-btn.primary',{hasText:'Check'}).first().click();const a=p.locator('.ws-btn.cloud',{hasText:'Rehearse'});await a.waitFor({timeout:30000});await a.click();
await p.locator('.ws-f').first().waitFor({timeout:30000});await p.waitForTimeout(1500);
const q=async(n,f)=>{await p.getByRole('button',{name:n,exact:true}).click();await p.mouse.move(2,990);await p.evaluate(()=>document.activeElement?.blur());await p.waitForTimeout(900);
 const r=await p.evaluate(()=>{const P=document.querySelector('.ws-panel').getBoundingClientRect(),F=document.querySelector('.ws-f').getBoundingClientRect(),R=e=>{const r=e.getBoundingClientRect();return[r.x-P.x,r.y-P.y,r.width,r.height]};
  return{clip:[P.x,P.y,P.width,F.bottom-P.y+8],f:R(document.querySelector('.ws-f')),rows:[...document.querySelectorAll('.ws-cl')].map(e=>({box:R(e),date:e.querySelector('.ws-cl-d')?.textContent,text:R(e.querySelector('.ws-cl-t')),lines:[...e.querySelectorAll('b')].map(b=>({s:b.textContent,r:[...b.getClientRects()].map(r=>[r.x-P.x,r.y-P.y,r.width,r.height]),fs:getComputedStyle(b).fontSize})),old:e.querySelector('s')?R(e.querySelector('s')):null,btn:[...e.querySelectorAll('button')].map(R)})),txt:document.querySelector('.ws-panel').innerText}});
 const[x,y,w,h]=r.clip;await p.screenshot({path:`${out}/${f}.png`,clip:{x,y,width:w,height:h}});return r};
const o={before:await q('Before','before'),after:await q('After','after')};fs.writeFileSync(out+'/ui.json',JSON.stringify(o,null,1));
for(const k in o)console.log(k,o[k].clip,o[k].rows.map(r=>[r.date,...r.lines.map(l=>l.s+' x'+l.r.length)]).join(' | '));
const need=['the tram stop','open by the front desk','the F train under the river','$9 iced coffee in Midtown'];const got=o.before.rows.map(r=>r.lines[0]?.s);if(need.some((n,i)=>got[i]!==n||o.before.rows[i].lines[0].r.length!==1))throw new Error('The review no longer matches the film: '+JSON.stringify(got));
if(!/the transit stop/.test(o.after.txt))throw new Error('The edit no longer matches the film');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)})
