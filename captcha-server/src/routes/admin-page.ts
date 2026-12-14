import type { FastifyInstance } from "fastify";
import type { ArgusContext } from "../app.js";

/**
 * Internal configuration page at /admin (HTML). Lets an operator list/add/edit/
 * delete sites and choose each site's provider + credentials. It is a thin client
 * over /admin/api/* — auth via the admin token (prompted once, kept in memory).
 *
 * Disabled unless ARGUS_ADMIN_TOKEN is set.
 */
export function adminPageRoutes(app: FastifyInstance, ctx: ArgusContext) {
  if (!ctx.opts.adminToken) return;

  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Argus — configuration</title>
<style>
  :root{--fg:#111827;--muted:#6b7280;--bg:#f9fafb;--card:#fff;--border:#e5e7eb;--accent:#2563eb;--err:#dc2626}
  *{box-sizing:border-box}body{margin:0;font:14px system-ui;background:var(--bg);color:var(--fg)}
  header{padding:14px 20px;background:#111827;color:#fff;display:flex;justify-content:space-between;align-items:center}
  header b{font-size:16px}.wrap{max-width:960px;margin:0 auto;padding:24px 20px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:20px;margin-bottom:16px}
  table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--border)}
  th{color:var(--muted);font-weight:600}.pill{font-size:12px;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#4338ca}
  button{padding:8px 14px;border:0;border-radius:8px;background:var(--accent);color:#fff;cursor:pointer;font-size:13px}
  button.ghost{background:#fff;color:var(--fg);border:1px solid var(--border)}button.danger{background:var(--err)}
  input,select{width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;font:inherit}
  label{display:block;font-size:12px;font-weight:600;margin:10px 0 4px;color:var(--muted)}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.row{display:flex;gap:8px;align-items:center}
  .muted{color:var(--muted)}.msg{padding:10px;border-radius:8px;margin:10px 0}.msg.ok{background:#ecfdf5;color:#065f46}.msg.err{background:#fef2f2;color:#991b1b}
  .hidden{display:none}
</style></head><body>
<header><b>Argus · 配置管理</b><span id="authState" class="muted" style="color:#9ca3af">未登录</span></header>
<div class="wrap">
  <div id="login" class="card">
    <label>Admin Token</label>
    <div class="row"><input id="tok" type="password" placeholder="ARGUS_ADMIN_TOKEN"/><button onclick="login()">登录</button></div>
    <p class="muted">令牌仅保存在当前页面内存，用于调用 /admin/api/*。</p>
  </div>
  <div id="main" class="hidden">
    <div id="msg"></div>
    <div class="card">
      <div class="row" style="justify-content:space-between"><b>站点 / Provider</b>
        <button onclick="edit(null)">+ 新建站点</button></div>
      <table><thead><tr><th>Sitekey</th><th>Provider</th><th>Token 模式</th><th>状态</th><th></th></tr></thead>
        <tbody id="rows"></tbody></table>
    </div>
    <div id="editor" class="card hidden">
      <b id="editorTitle">编辑站点</b>
      <p id="createNote" class="muted hidden">Sitekey 与 Site Secret 将在<b>创建时由服务端自动生成</b>，创建后只显示一次 secret。</p>
      <div class="grid">
        <div id="row_sitekey"><label>Sitekey(自动生成)</label><input id="f_sitekey" readonly placeholder="创建后生成"/></div>
        <div><label>KID(密钥版本, 不轮换填 k_default)</label><input id="f_kid" value="k_default"/></div>
        <div id="row_secret"><label>站点 Secret(自动生成)</label><input id="f_secret" placeholder="创建后只显示一次"/></div>
        <div><label>Token 模式</label><select id="f_tokenMode"><option value="signed">signed(离线)</option><option value="opaque">opaque(在线一次性)</option></select></div>
        <div><label>Provider</label><select id="f_provider" onchange="toggleProvider()"></select></div>
        <div><label>禁用</label><select id="f_disabled"><option value="0">启用</option><option value="1">禁用</option></select></div>
        <div><label>允许的 Origin(逗号分隔,* = 全部)</label><input id="f_origins" value="*"/></div>
        <div><label>可访问 IP 白名单(逗号分隔,支持 CIDR,空=不限)</label><input id="f_ips" placeholder="203.0.113.0/24,10.0.0.5"/></div>
      </div>
      <div id="pc_fields" class="hidden">
        <p class="muted" id="pc_hint" style="margin-top:10px">第三方厂商凭证(在厂商后台获取)：</p>
        <div class="grid">
          <div><label>Provider appId(公开)</label><input id="f_pc_appId"/></div>
          <div><label>Provider appSecret(机密,留空/掩码=保持)</label><input id="f_pc_appSecret"/></div>
        </div>
        <label>Provider 额外选项(JSON)</label><input id="f_pc_options" placeholder='{"minScore":0.5}'/>
      </div>
      <p id="nativeNote" class="muted hidden" style="margin-top:10px">原生验证使用本服务生成的 sitekey 与 site secret，无需第三方凭证。</p>
      <div class="row" style="margin-top:14px"><button onclick="save()">保存</button><button class="ghost" onclick="cancelEdit()">取消</button></div>
    </div>
    <div id="issued" class="card hidden"></div>
  </div>
</div>
<script>
let TOKEN="", PROVIDERS=[], EDITING=null;
const $=(id)=>document.getElementById(id);
const api=async(method,path,body)=>{
  const r=await fetch(path,{method,headers:{"content-type":"application/json","x-argus-admin":TOKEN},body:body?JSON.stringify(body):undefined});
  const j=await r.json(); if(!r.ok) throw new Error(j.error||("HTTP "+r.status)); return j;
};
function msg(kind,text){const el=$("msg");el.className="msg "+kind;el.textContent=text;setTimeout(()=>{el.className="";},4000);}
async function login(){
  TOKEN=$("tok").value.trim();
  try{
    const p=await api("GET","/admin/api/providers"); PROVIDERS=["argus",...p.providers.filter(x=>x!=="argus")];
    $("f_provider").innerHTML=PROVIDERS.map(p=>'<option>'+p+'</option>').join("");
    $("login").classList.add("hidden"); $("main").classList.remove("hidden");
    $("authState").textContent="已登录"; $("authState").style.color="#a7f3d0";
    await load();
  }catch(e){ msg("err","登录失败: "+e.message); }
}
async function load(){
  const {sites}=await api("GET","/admin/api/sites");
  $("rows").innerHTML=sites.map(s=>\`<tr>
    <td><code>\${s.sitekey}</code></td>
    <td><span class="pill">\${s.provider||"argus"}</span></td>
    <td>\${s.tokenMode||"signed"}</td>
    <td>\${s.disabled?"<span style='color:#dc2626'>禁用</span>":"<span style='color:#16a34a'>启用</span>"}</td>
    <td class="row"><button class="ghost" onclick='edit(\${JSON.stringify(s.sitekey)})'>编辑</button>
      <button class="danger" onclick='del(\${JSON.stringify(s.sitekey)})'>删除</button></td></tr>\`).join("") || "<tr><td colspan=5 class='muted'>暂无站点</td></tr>";
}
function toggleProvider(){
  const isArgus = $("f_provider").value === "argus";
  $("pc_fields").classList.toggle("hidden", isArgus);
  $("nativeNote").classList.toggle("hidden", !isArgus);
}
function edit(sitekey){
  EDITING=sitekey;
  $("editor").classList.remove("hidden");
  $("issued").classList.add("hidden");
  const isNew = !sitekey;
  $("editorTitle").textContent=sitekey?("编辑 "+sitekey):"新建站点";
  $("createNote").classList.toggle("hidden", !isNew);
  // Sitekey/secret are generated on create; on edit show (secret masked, read-only-ish).
  $("row_sitekey").classList.toggle("hidden", isNew);
  $("row_secret").classList.toggle("hidden", isNew);
  const set=(id,v)=>$(id).value=v??"";
  if(sitekey){
    api("GET","/admin/api/sites/"+encodeURIComponent(sitekey)).then(({sitekey,...s})=>{
      set("f_sitekey",sitekey); $("f_sitekey").readOnly=true;
      set("f_kid",s.kid); set("f_secret",s.secret||""); set("f_tokenMode",s.tokenMode||"signed");
      set("f_provider",s.provider||"argus"); set("f_disabled",s.disabled?"1":"0");
      set("f_origins",(s.allowedOrigins||["*"]).join(","));
      set("f_pc_appId",s.providerConfig?.appId||""); set("f_pc_appSecret",s.providerConfig?.appSecret||""); set("f_ips",(s.accessibleIps||[]).join(","));
      set("f_pc_options",s.providerConfig?.options?JSON.stringify(s.providerConfig.options):"");
      toggleProvider();
    });
  }else{
    ["f_sitekey","f_secret","f_pc_appId","f_pc_appSecret","f_ips","f_pc_options"].forEach(id=>set(id,""));
    set("f_kid","k_default"); set("f_tokenMode","signed"); set("f_provider","argus"); set("f_disabled","0");
    set("f_origins","*"); toggleProvider();
  }
}
function cancelEdit(){ EDITING=null; $("editor").classList.add("hidden"); }
async function save(){
  const isNew = !EDITING;
  // On create: sitekey + site secret are GENERATED by the server (not typed here).
  // On edit: sitekey is fixed; secret is masked/keep-if-blank.
  const provider=$("f_provider").value;
  const pc={};
  if($("f_pc_appId").value) pc.appId=$("f_pc_appId").value;
  if($("f_pc_appSecret").value) pc.appSecret=$("f_pc_appSecret").value;
  try{ if($("f_pc_options").value) pc.options=JSON.parse($("f_pc_options").value); }catch{ return msg("err","options 不是合法 JSON"); }
  const body={
    kid:$("f_kid").value, provider,
    providerConfig: (provider!=="argus")?pc:undefined,
    tokenMode:$("f_tokenMode").value, disabled:$("f_disabled").value==="1",
    allowedOrigins:$("f_origins").value.split(",").map(s=>s.trim()).filter(Boolean),
    accessibleIps:$("f_ips").value.split(",").map(s=>s.trim()).filter(Boolean),
  };
  try{
    if(isNew){
      const r=await api("POST","/admin/api/sites",body);
      // Show the generated sitekey + secret ONCE.
      $("issued").classList.remove("hidden");
      $("issued").innerHTML='<b>站点已创建 — 请立即复制（secret 只显示这一次）</b>'+
        '<div class="row" style="margin-top:8px"><label style="margin:0">Sitekey</label><code>'+r.sitekey+'</code></div>'+
        '<div class="row"><label style="margin:0">Site Secret</label><code>'+r.secret+'</code></div>';
      msg("ok","创建成功"); cancelEdit(); await load();
    }else{
      if($("f_secret").value && $("f_secret").value.indexOf("••")!==0) body.secret=$("f_secret").value;
      if(body.providerConfig&&body.providerConfig.appSecret&&body.providerConfig.appSecret.indexOf("••")===0) delete body.providerConfig.appSecret;
      await api("PUT","/admin/api/sites/"+encodeURIComponent(EDITING),body);
      msg("ok","已保存"); cancelEdit(); await load();
    }
  }catch(e){ msg("err","保存失败: "+e.message); }
}
async function del(sitekey){
  if(!confirm("删除站点 "+sitekey+" ?")) return;
  try{ await api("DELETE","/admin/api/sites/"+encodeURIComponent(sitekey)); msg("ok","已删除"); await load(); }
  catch(e){ msg("err","删除失败: "+e.message); }
}
</script></body></html>`;

  app.get("/admin", async (_req, reply) =>
    reply
      .type("text/html")
      .header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'")
      .send(page),
  );
}
