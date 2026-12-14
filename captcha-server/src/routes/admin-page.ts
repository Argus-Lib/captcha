import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";

/**
 * Internal configuration page at /admin (single self-contained HTML). Manage
 * sites + provider configuration. Thin client over /admin/api/*, auth via the
 * admin token (kept in sessionStorage so a refresh doesn't log you out).
 * Disabled unless ARGUS_ADMIN_TOKEN is set.
 */
export function adminPageRoutes(app: FastifyInstance, ctx: ArgusContext) {
  if (!ctx.opts.adminToken) return;

  const page = HTML;
  app.get("/admin", async (_req, reply) =>
    reply
      .type("text/html")
      .header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'")
      .send(page),
  );
  // Silence the browser's automatic favicon request.
  app.get("/favicon.ico", async (_req, reply) => reply.code(204).send());
}

const HTML = String.raw`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Argus · 配置管理</title>
<style>
  :root{--bg:#f6f7f9;--card:#fff;--fg:#0f172a;--muted:#64748b;--border:#e2e8f0;--accent:#2563eb;--accent-fg:#fff;--err:#dc2626;--ok:#059669;--pill:#eef2ff;--pill-fg:#4338ca;--hover:#f1f5f9}
  @media (prefers-color-scheme:dark){:root{--bg:#0b1220;--card:#111827;--fg:#e5e7eb;--muted:#94a3b8;--border:#1f2937;--hover:#1a2333;--pill:#1e1b4b;--pill-fg:#a5b4fc}}
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg)}
  header{position:sticky;top:0;z-index:20;background:var(--card);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;padding:12px 20px}
  header .brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:16px}
  header .dot{width:10px;height:10px;border-radius:50%;background:var(--ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--ok) 25%,transparent)}
  header .dot.off{background:var(--muted);box-shadow:none}
  .wrap{max-width:1040px;margin:0 auto;padding:22px 20px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:20px;margin-bottom:16px}
  h2{margin:0 0 4px;font-size:16px}
  .sub{color:var(--muted);font-size:13px;margin:0}
  .toolbar{display:flex;gap:10px;align-items:center;justify-content:space-between;margin-bottom:14px;flex-wrap:wrap}
  button{padding:9px 15px;border:0;border-radius:9px;background:var(--accent);color:var(--accent-fg);cursor:pointer;font-size:13px;font-weight:600;transition:.15s}
  button:hover{filter:brightness(1.08)} button:disabled{opacity:.5;cursor:default}
  button.ghost{background:transparent;color:var(--fg);border:1px solid var(--border)}
  button.ghost:hover{background:var(--hover)}
  button.danger{background:transparent;color:var(--err);border:1px solid color-mix(in srgb,var(--err) 40%,transparent)}
  button.danger:hover{background:color-mix(in srgb,var(--err) 10%,transparent)}
  button.sm{padding:6px 10px;font-size:12px}
  input,select,textarea{width:100%;padding:9px 11px;border:1px solid var(--border);border-radius:9px;font:inherit;background:var(--card);color:var(--fg)}
  input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 18%,transparent)}
  label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin:12px 0 5px}
  label .req{color:var(--err)}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
  @media(max-width:640px){.grid2{grid-template-columns:1fr}}
  .row{display:flex;gap:10px;align-items:center}
  .spread{justify-content:space-between}
  .muted{color:var(--muted)}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{text-align:left;color:var(--muted);font-weight:600;padding:8px 10px;border-bottom:1px solid var(--border)}
  td{padding:10px;border-bottom:1px solid var(--border)}
  tr:last-child td{border-bottom:0}
  tr:hover td{background:var(--hover)}
  .pill{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;background:var(--pill);color:var(--pill-fg)}
  .pill.gray{background:var(--hover);color:var(--muted)}
  .badge-ok{color:var(--ok);font-weight:600}.badge-off{color:var(--muted);font-weight:600}
  code,.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--hover);padding:2px 7px;border-radius:6px;word-break:break-all}
  .msg{padding:10px 14px;border-radius:10px;margin-bottom:14px;font-size:13px}
  .msg.ok{background:color-mix(in srgb,var(--ok) 12%,transparent);color:var(--ok)}
  .msg.err{background:color-mix(in srgb,var(--err) 12%,transparent);color:var(--err)}
  /* modal */
  .overlay{position:fixed;inset:0;background:rgba(2,6,23,.55);backdrop-filter:blur(2px);z-index:50;display:flex;align-items:flex-start;justify-content:center;padding:40px 16px;overflow:auto}
  .modal{background:var(--card);border:1px solid var(--border);border-radius:16px;width:100%;max-width:680px;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.3)}
  .modal h3{margin:0 0 2px;font-size:17px}
  .modal .actions{display:flex;gap:10px;justify-content:flex-end;margin-top:20px;border-top:1px solid var(--border);padding-top:16px}
  .field-actions{display:flex;gap:6px;margin-top:6px}
  .issued{border:1px solid color-mix(in srgb,var(--ok) 40%,transparent);background:color-mix(in srgb,var(--ok) 8%,transparent)}
  .issued h3{color:var(--ok)}
  .kv{display:grid;grid-template-columns:90px 1fr;gap:8px 12px;align-items:center;margin-top:12px}
  .kv .k{color:var(--muted);font-size:12px;font-weight:600}
  .hidden{display:none!important}
  .hint{font-size:12px;color:var(--muted);margin-top:6px}
  .section-title{margin:18px 0 2px;font-weight:700;font-size:13px;color:var(--fg);border-top:1px dashed var(--border);padding-top:14px}
</style></head>
<body>
<header>
  <div class="brand"><span class="dot off" id="dot"></span> Argus · 配置管理</div>
  <span id="authState" class="muted">未登录</span>
</header>
<div class="wrap">
  <!-- login -->
  <div id="login" class="card" style="max-width:460px;margin:40px auto">
    <h2>管理员登录</h2>
    <p class="sub">输入 <code>ARGUS_ADMIN_TOKEN</code> 以管理站点与 Provider。</p>
    <label>Admin Token</label>
    <input id="tok" type="password" placeholder="ARGUS_ADMIN_TOKEN" autofocus/>
    <div class="row" style="margin-top:16px"><button onclick="login()" style="flex:1">登录</button></div>
    <p class="hint">令牌仅保存在本机 sessionStorage，用于调用 /admin/api/*。</p>
  </div>

  <!-- main -->
  <div id="main" class="hidden">
    <div id="msg"></div>
    <div class="card">
      <div class="toolbar">
        <div><h2>站点 / Provider</h2><p class="sub">每个站点对应一个 sitekey，选择验证 Provider 并配置凭证。</p></div>
        <div class="row">
          <input id="search" placeholder="搜索 sitekey / provider…" oninput="render()" style="width:200px"/>
          <button onclick="openEditor(null)">+ 新建站点</button>
        </div>
      </div>
      <table><thead><tr><th>Sitekey</th><th>Provider</th><th>Token</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
        <tbody id="rows"></tbody></table>
    </div>
  </div>
</div>

<!-- editor modal -->
<div id="editorOverlay" class="overlay hidden">
  <div class="modal" role="dialog" aria-modal="true">
    <h3 id="editorTitle">新建站点</h3>
    <p id="createNote" class="sub">Sitekey 与 Site Secret 由服务端在创建时自动生成，Secret 只显示一次。</p>

    <div class="grid2">
      <div id="row_sitekey"><label>Sitekey（自动生成）</label><input id="f_sitekey" readonly placeholder="创建后生成"/></div>
      <div id="row_secret">
        <label>站点 Secret（自动生成）</label>
        <div class="row"><input id="f_secret" readonly/><button class="ghost sm" onclick="copyVal('f_secret')" title="复制">复制</button></div>
        <div class="field-actions"><button id="regenBtn" class="danger sm hidden" onclick="doRegen()">轮换 Secret</button></div>
      </div>
      <div><label>Provider</label><select id="f_provider" onchange="toggleProvider()"></select></div>
      <div><label>Token 校验模式</label><select id="f_tokenMode">
        <option value="signed">signed · 离线验签</option>
        <option value="opaque">opaque · 在线一次性</option></select></div>
      <div><label>KID（密钥版本；不轮换填 k_default）</label><input id="f_kid" value="k_default"/></div>
      <div><label>状态</label><select id="f_disabled"><option value="0">启用</option><option value="1">禁用</option></select></div>
    </div>

    <label>允许的 Origin（逗号分隔，* = 全部）</label>
    <input id="f_origins" value="*"/>

    <label>可访问 IP 白名单（逗号分隔，支持 IPv4 CIDR，空 = 不限）</label>
    <input id="f_ips" placeholder="203.0.113.0/24, 10.0.0.5"/>
    <p class="hint">仅限制后端 API 调用（/v1/verify、/v1/siteverify、/v1/session）的来源 IP；用户浏览器验证流程不受限。</p>

    <div id="pc_fields" class="hidden">
      <div class="section-title">第三方厂商凭证</div>
      <div class="grid2">
        <div><label>appId（公开）</label><input id="f_pc_appId" placeholder="厂商后台获取"/></div>
        <div><label>appSecret（机密，留空/掩码=保持）</label><input id="f_pc_appSecret"/></div>
      </div>
      <label>额外选项（JSON）</label>
      <input id="f_pc_options" placeholder='{"minScore":0.5}'/>
    </div>
    <p id="nativeNote" class="muted hint hidden">原生验证（argus）使用本服务生成的 sitekey / site secret，无需第三方凭证。</p>

    <div class="actions">
      <button class="ghost" onclick="closeEditor()">取消</button>
      <button onclick="save()">保存</button>
    </div>
  </div>
</div>

<!-- issued credentials modal -->
<div id="issuedOverlay" class="overlay hidden">
  <div class="modal issued" role="dialog" aria-modal="true" style="max-width:560px">
    <h3>站点已创建 — 请立即保存</h3>
    <p class="sub">Site Secret 只显示这一次，之后无法再次查看。</p>
    <div class="kv">
      <span class="k">Sitekey</span>
      <div class="row spread"><code id="issued_sitekey"></code><button class="ghost sm" onclick="copyVal('issued_sitekey')">复制</button></div>
      <span class="k">Site Secret</span>
      <div class="row spread"><code id="issued_secret"></code><button class="ghost sm" onclick="copyVal('issued_secret')">复制</button></div>
    </div>
    <div class="actions"><button onclick="closeIssued()">我已保存</button></div>
  </div>
</div>

<script>
let TOKEN="", PROVIDERS=[], SITES=[], EDITING=null;
const $=(id)=>document.getElementById(id);
const api=async(method,path,body)=>{
  const r=await fetch(path,{method,headers:{"content-type":"application/json","x-argus-admin":TOKEN},body:body?JSON.stringify(body):undefined});
  const j=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(j.error||("HTTP "+r.status));
  return j;
};
function msg(kind,text){const el=$("msg");if(!el)return;el.className="msg "+kind;el.textContent=text;clearTimeout(el._t);el._t=setTimeout(()=>{el.className="";el.textContent="";},4500);}
function copyVal(id){const v=$(id).textContent||$(id).value||"";navigator.clipboard?.writeText(v).then(()=>msg("ok","已复制"),()=>msg("err","复制失败"));}
function esc(s){return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}

async function login(){
  TOKEN=$("tok").value.trim();
  try{
    const p=await api("GET","/admin/api/providers");
    PROVIDERS=["argus",...p.providers.filter(x=>x!=="argus")];
    $("f_provider").innerHTML=PROVIDERS.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join("");
    sessionStorage.setItem("argus_admin_token",TOKEN);
    $("login").classList.add("hidden"); $("main").classList.remove("hidden");
    $("authState").textContent="已登录"; $("dot").className="dot";
    await load();
  }catch(e){ msg("err","登录失败："+e.message); }
}

async function load(){ const {sites}=await api("GET","/admin/api/sites"); SITES=sites; render(); }
function render(){
  const q=($("search").value||"").toLowerCase();
  const list=SITES.filter(s=>!q||s.sitekey.toLowerCase().includes(q)||(s.provider||"").toLowerCase().includes(q));
  $("rows").innerHTML=list.map(s=>'<tr>'+
    '<td><code>'+esc(s.sitekey)+'</code></td>'+
    '<td><span class="pill'+(s.provider==="argus"?" gray":"")+'">'+esc(s.provider||"argus")+'</span></td>'+
    '<td>'+esc(s.tokenMode||"signed")+'</td>'+
    '<td>'+(s.disabled?'<span class="badge-off">禁用</span>':'<span class="badge-ok">启用</span>')+'</td>'+
    '<td><div class="row" style="justify-content:flex-end">'+
      '<button class="ghost sm" onclick="openEditor('+JSON.stringify(s.sitekey).replace(/"/g,"&quot;")+')">编辑</button>'+
      '<button class="danger sm" onclick="del('+JSON.stringify(s.sitekey).replace(/"/g,"&quot;")+')">删除</button>'+
    '</div></td></tr>').join("") || '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">'+(q?"无匹配站点":"暂无站点，点击右上角「新建站点」")+'</td></tr>';
}

function toggleProvider(){
  const isArgus=$("f_provider").value==="argus";
  $("pc_fields").classList.toggle("hidden",isArgus);
  $("nativeNote").classList.toggle("hidden",!isArgus);
}

function openEditor(sitekey){
  EDITING=sitekey;
  const isNew=!sitekey;
  $("editorTitle").textContent=isNew?"新建站点":("编辑 "+sitekey);
  $("createNote").classList.toggle("hidden",!isNew);
  $("row_sitekey").classList.toggle("hidden",isNew);
  $("row_secret").classList.toggle("hidden",isNew);
  $("regenBtn").classList.toggle("hidden",isNew);
  $("editorOverlay").classList.remove("hidden");
  const set=(id,v)=>$(id).value=v??"";
  if(!isNew){
    const s=SITES.find(x=>x.sitekey===sitekey)||{};
    set("f_sitekey",sitekey); set("f_secret",s.secret||"");
    set("f_kid",s.kid||"k_default"); set("f_tokenMode",s.tokenMode||"signed");
    set("f_provider",s.provider||"argus"); set("f_disabled",s.disabled?"1":"0");
    set("f_origins",(s.allowedOrigins||["*"]).join(","));
    set("f_ips",(s.accessibleIps||[]).join(","));
    set("f_pc_appId",s.providerConfig?.appId||""); set("f_pc_appSecret",s.providerConfig?.appSecret||"");
    set("f_pc_options",s.providerConfig?.options?JSON.stringify(s.providerConfig.options):"");
  }else{
    ["f_sitekey","f_secret","f_pc_appId","f_pc_appSecret","f_ips","f_pc_options"].forEach(id=>set(id,""));
    set("f_kid","k_default"); set("f_tokenMode","signed"); set("f_provider","argus"); set("f_disabled","0"); set("f_origins","*");
  }
  toggleProvider();
}
function closeEditor(){ EDITING=null; $("editorOverlay").classList.add("hidden"); }
function closeIssued(){ $("issuedOverlay").classList.add("hidden"); }

function buildBody(){
  const provider=$("f_provider").value;
  const pc={};
  if($("f_pc_appId").value) pc.appId=$("f_pc_appId").value;
  if($("f_pc_appSecret").value) pc.appSecret=$("f_pc_appSecret").value;
  const optRaw=$("f_pc_options").value.trim();
  if(optRaw) pc.options=JSON.parse(optRaw); // throws → caller catches
  return {
    kid:$("f_kid").value.trim()||"k_default", provider,
    providerConfig:(provider!=="argus")?pc:undefined,
    tokenMode:$("f_tokenMode").value, disabled:$("f_disabled").value==="1",
    allowedOrigins:$("f_origins").value.split(",").map(s=>s.trim()).filter(Boolean),
    accessibleIps:$("f_ips").value.split(",").map(s=>s.trim()).filter(Boolean),
  };
}
async function save(){
  let body; try{ body=buildBody(); }catch{ return msg("err","额外选项不是合法 JSON"); }
  try{
    if(!EDITING){
      const r=await api("POST","/admin/api/sites",body);
      closeEditor(); await load();
      $("issued_sitekey").textContent=r.sitekey; $("issued_secret").textContent=r.secret;
      $("issuedOverlay").classList.remove("hidden");
    }else{
      if(body.providerConfig&&body.providerConfig.appSecret&&body.providerConfig.appSecret.indexOf("••")===0) delete body.providerConfig.appSecret;
      await api("PUT","/admin/api/sites/"+encodeURIComponent(EDITING),body);
      closeEditor(); await load(); msg("ok","已保存");
    }
  }catch(e){ msg("err","保存失败："+e.message); }
}
async function doRegen(){
  if(!EDITING) return;
  if(!confirm("轮换后将生成新 Secret，旧 Secret 立即失效（旧 token 在 TTL 后失效）。继续？")) return;
  try{
    const r=await api("PUT","/admin/api/sites/"+encodeURIComponent(EDITING),{regenerateSecret:true});
    $("f_secret").value=r.secret||"";
    $("issued_sitekey").textContent=EDITING; $("issued_secret").textContent=r.secret||"";
    $("issuedOverlay").classList.remove("hidden");
  }catch(e){ msg("err","轮换失败："+e.message); }
}
async function del(sitekey){
  if(!confirm("删除站点 "+sitekey+" ？此操作不可撤销。")) return;
  try{ await api("DELETE","/admin/api/sites/"+encodeURIComponent(sitekey)); await load(); msg("ok","已删除"); }
  catch(e){ msg("err","删除失败："+e.message); }
}

// restore session
(function restore(){
  const t=sessionStorage.getItem("argus_admin_token");
  if(t){ $("tok").value=t; login(); }
})();
</script></body></html>`;
