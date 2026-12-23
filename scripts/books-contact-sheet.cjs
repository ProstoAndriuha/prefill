// Generate a searchable, self-contained index with local links to the original browser captures.
const fs = require("node:fs"),
  path = require("node:path");
const dir = path.resolve(process.env.SCREENSHOT_DIR || "../previews/prefill-books-release");
const shots = JSON.parse(fs.readFileSync(path.join(dir, "captures.json")));
const extra = path.join(dir, "more.json");
if (fs.existsSync(extra)) shots.push(...JSON.parse(fs.readFileSync(extra)));
// Start with the reading experience, then keep each remaining flow in test order.
const highlights = [8, 26, 50, 28, 18, 57];
const rank = (shot) => {
  const i = highlights.indexOf(Number(shot.file.slice(0, 3)));
  return i < 0 ? highlights.length : i;
};
shots.sort((a, b) => rank(a) - rank(b));
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prefill Books · Screen gallery</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7f6f2;color:#1d2020;font:15px/1.5 system-ui}main{max-width:1580px;margin:auto;padding:clamp(16px,4vw,64px)}header{display:flex;gap:16px;align-items:center}svg{width:38px;height:38px}h1{margin:0;font-size:clamp(28px,4vw,48px);letter-spacing:-.05em}p{color:#645f58}nav{display:flex;gap:12px;position:sticky;top:0;background:#f7f6f2;z-index:2;padding:16px 0;border-bottom:1px solid #ccc7bd;flex-wrap:wrap}input,select,button,a{font:inherit;cursor:pointer;color:inherit}input,select,button{background:#fff;border:1px solid #d6d3cb;border-radius:7px;padding:9px 14px;min-width:0}input{flex:1;min-width:180px;cursor:text}section{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,360px),1fr));gap:28px 22px;margin:26px 0}section button{background:transparent;border:0;padding:0;text-align:left}section button:hover img{border-color:#383a37}img{display:block;max-width:100%;margin:auto}section img{width:100%;height:clamp(230px,21vw,350px);object-fit:contain;background:#ebe9e2;border-radius:7px;border:1px solid #d6d3cb}b{display:block;margin-top:10px}small{font-family:monospace;color:#716c60}dialog{max-width:97vw;max-height:96dvh;width:fit-content;border:none;border-radius:10px;padding:12px;background:#f7f6f2}dialog::backdrop{background:#121412ce}dialog img{max-height:78dvh}footer{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:10px 0}footer a{margin-right:auto}footer button{padding:6px 12px}output{align-self:center}
</style><main>
<header><svg viewBox="0 0 40 40"><rect width="40" height="40" fill="#edc7cc" rx="5"/><path d="M6 10h10l4 3 4-3h10v20H24l-4 2-4-2H6zM20 13v19M10 17h6m8 0h6" fill="none" stroke="#422932" stroke-width="2"/></svg><h1>Prefill Books</h1></header>
<p>Browser captures from the local test library. Open a screen to inspect it at full resolution. Use the arrow keys to browse.</p>
<nav><input type="search" placeholder="Search screens" aria-label="Search screens"><select aria-label="Viewport"><option value="">All sizes</option></select><output></output></nav><section></section>
<dialog><footer><a target="_blank" rel="noopener"></a><button aria-label="Previous">←</button><button aria-label="Next">→</button><button>Close</button></footer><img alt=""></dialog>
</main><script>
const shots=${JSON.stringify(shots)},q=document.querySelector("input"),s=document.querySelector("select"),grid=document.querySelector("section"),d=document.querySelector("dialog"),a=d.querySelector("a");
let rows=[],index=0;
for(const size of [...new Set(shots.map(x=>x.width+" × "+x.height))])s.add(new Option(size,size));
function openShot(i){index=(i+rows.length)%rows.length;const shot=rows[index];a.textContent=shot.name+" · "+shot.width+" × "+shot.height+" ↗";a.href=shot.file;const img=d.querySelector("img");img.src=shot.file;img.alt=shot.name;if(!d.open)d.showModal()}
function filter(){grid.replaceChildren();rows=shots.filter(x=>(!s.value||x.width+" × "+x.height===s.value)&&x.name.toLowerCase().includes(q.value.toLowerCase()));document.querySelector("output").textContent=rows.length+" screens";rows.forEach((x,i)=>{const b=document.createElement("button");b.innerHTML='<img loading="lazy" alt=""><b></b><small></small>';b.firstChild.src=x.file;b.querySelector("b").textContent=x.name;b.lastChild.textContent=x.width+" × "+x.height;b.onclick=()=>openShot(i);grid.append(b)})}
q.oninput=s.onchange=filter;filter();const [prev,next,close]=d.querySelectorAll("button");prev.onclick=()=>openShot(index-1);next.onclick=()=>openShot(index+1);close.onclick=()=>d.close();d.onkeydown=e=>{if(e.key==="ArrowLeft")prev.click();if(e.key==="ArrowRight")next.click()};
</script></html>`;
for (const shot of shots) if (!fs.existsSync(path.join(dir, shot.file))) throw Error(shot.file);
fs.writeFileSync(path.join(dir, "index.html"), html);
console.log(shots.length + " screenshots indexed");
