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
      <div class="grid">
        <div><label>Sitekey</label><input id="f_sitekey"/></div>
        <div><label>KID</label><input id="f_kid" value="k_default"/></div>
        <div><label>站点 Secret (ars_live_*)</label><input id="f_secret" placeholder="留空/掩码=保持原值"/></div>
        <div><label>Token 模式</label><select id="f_tokenMode"><option value="signed">signed(离线)</option><option value="opaque">opaque(在线一次性)</option></select></div>
        <div><label>Provider</label><select id="f_provider"></select></div>
        <div><label>禁用</label><select id="f_disabled"><option value="0">启用</option><option value="1">禁用</option></select></div>
        <div><label>允许的 Origin(逗号分隔,* = 全部)</label><input id="f_origins" value="*"/></div>
        <div><label>可访问 IP 白名单(逗号分隔,支持 CIDR,空=不限)</label><input id="f_ips" placeholder="203.0.113.0/24,10.0.0.5"/></div>
        <div><label>启用的挑战(逗号分隔)</label><input id="f_challenges" value="behavior,pow,slider,image"/></div>
        <div id="pc_siteKey_wrap"><label>Provider SiteKey(公开)</label><input id="f_pc_siteKey"/></div>
        <div id="pc_secretKey_wrap"><label>Provider SecretKey(机密,留空/掩码=保持)</label><input id="f_pc_secretKey"/></div>
        
      </div>
      <label>Provider 额外选项(JSON)</label><input id="f_pc_options" placeholder='{"minScore":0.5}'/>
      <div class="row" style="margin-top:14px"><button onclick="save()">保存</button><button class="ghost" onclick="cancelEdit()">取消</button></div>
    </div>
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
function edit(sitekey){
  EDITING=sitekey;
  $("editor").classList.remove("hidden");
  $("editorTitle").textContent=sitekey?("编辑 "+sitekey):"新建站点";
  const set=(id,v)=>$(id).value=v??"";
  if(sitekey){
    api("GET","/admin/api/sites/"+encodeURIComponent(sitekey)).then(({sitekey,...s})=>{
      set("f_sitekey",sitekey); $("f_sitekey").disabled=true;
      set("f_kid",s.kid); set("f_secret",s.secret||""); set("f_tokenMode",s.tokenMode||"signed");
      set("f_provider",s.provider||"argus"); set("f_disabled",s.disabled?"1":"0");
      set("f_origins",(s.allowedOrigins||["*"]).join(",")); set("f_challenges",(s.challenges||[]).join(","));
      set("f_pc_siteKey",s.providerConfig?.siteKey||""); set("f_pc_secretKey",s.providerConfig?.secretKey||""); set("f_ips",(s.accessibleIps||[]).join(","));
      set("f_pc_options",s.providerConfig?.options?JSON.stringify(s.providerConfig.options):"");
    });
  }else{
    ["f_sitekey","f_secret","f_pc_siteKey","f_pc_secretKey","f_ips","f_pc_options"].forEach(id=>set(id,""));
    set("f_kid","k_default"); set("f_tokenMode","signed"); set("f_provider","argus"); set("f_disabled","0");
    set("f_origins","*"); set("f_challenges","behavior,pow,slider,image"); $("f_sitekey").disabled=false;
  }
}
function cancelEdit(){ EDITING=null; $("editor").classList.add("hidden"); }
async function save(){
  const sitekey=$("f_sitekey").value.trim(); if(!sitekey) return msg("err","sitekey 必填");
  const provider=$("f_provider").value;
  const pc={};
  if($("f_pc_siteKey").value) pc.siteKey=$("f_pc_siteKey").value;
  if($("f_pc_secretKey").value) pc.secretKey=$("f_pc_secretKey").value;
  try{ if($("f_pc_options").value) pc.options=JSON.parse($("f_pc_options").value); }catch{ return msg("err","options 不是合法 JSON"); }
  const body={
    kid:$("f_kid").value, secret:$("f_secret").value, provider,
    providerConfig: (provider!=="argus")?pc:undefined,
    tokenMode:$("f_tokenMode").value, disabled:$("f_disabled").value==="1",
    allowedOrigins:$("f_origins").value.split(",").map(s=>s.trim()).filter(Boolean),
    accessibleIps:$("f_ips").value.split(",").map(s=>s.trim()).filter(Boolean),
    challenges:$("f_challenges").value.split(",").map(s=>s.trim()).filter(Boolean),
  };
  if(body.secret&&body.secret.indexOf("••")===0) delete body.secret; // keep existing
  if(body.providerConfig&&body.providerConfig.secretKey&&body.providerConfig.secretKey.indexOf("••")===0) delete body.providerConfig.secretKey;
  try{ await api("PUT","/admin/api/sites/"+encodeURIComponent(sitekey),body); msg("ok","已保存"); cancelEdit(); await load(); }
  catch(e){ msg("err","保存失败: "+e.message); }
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
