/* Club Molière & Grévisse — application single-page.
   Données centralisées côté serveur : les changements admin impactent
   immédiatement toutes les applications installées. Hors-ligne via service worker.
   Inclut : écran publicitaire d'accueil, compétitions temps réel (SocketIO),
   suivi de progression, upload admin de fichiers audio/vidéo/images. */
"use strict";

// API_BASE : "" pour la PWA servie par Flask (chemins relatifs).
// En APK (Capacitor), on pointe vers l'URL du serveur distant, ex. "https://club.mon-serveur.com".
const API_BASE = window.API_BASE || "";
const API = API_BASE + "/api";
const state = {
  subjects: [], lessons: [], games: [], settings: {}, leconDuJour: null,
  view: "home", token: localStorage.getItem("cmg_token") || "",
  learnerId: localStorage.getItem("cmg_learner") || newId(),
  adminTab: "lessons", comp: null, compCode: null, compRole: null, compName: null,
  myProgress: { lessons_done: [], quiz: [], score_total: 0, name: "" },
  account: null, paySettings: null
};
let currentLesson = null;
let socket = null;

function newId(){ const id = "LRN" + Math.random().toString(36).slice(2,10).toUpperCase(); localStorage.setItem("cmg_learner", id); return id; }

// ---------- utils ----------
const $ = (s, r=document) => r.querySelector(s);
const el = (h) => { const t=document.createElement("template"); t.innerHTML=h.trim(); return t.content.firstElementChild; };
function toast(msg){ const t=el(`<div class="toast">${msg}</div>`); document.body.appendChild(t); setTimeout(()=>t.remove(),3000); }
function esc(s){ return (s||"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
// Résout une URL de média : en APK (API_BASE distant), les chemins "/..." pointent vers le serveur.
function mediaUrl(u){ if(u && u.startsWith("/") && API_BASE) return API_BASE + u; return u; }

async function fetchJSON(url, opts={}){
  const headers = { "Content-Type":"application/json", ...(opts.headers||{}) };
  if (state.token) headers["Authorization"] = "Bearer "+state.token;
  const res = await fetch(url, {...opts, headers});
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || "Erreur réseau");
  return data;
}

async function bootstrap(){
  try{
    const data = await fetchJSON(API+"/bootstrap");
    state.subjects=data.subjects; state.lessons=data.lessons; state.games=data.games;
    state.settings=data.settings||{}; state.leconDuJour=data.lecon_du_jour?.lesson||null;
    await loadAccount();
    render(); loadProgress();
  }catch(e){
    $("#app").innerHTML=`<div class="empty">📴 ${esc(e.message)} — Vérifiez votre connexion. Les leçons enregistrées restent accessibles hors-ligne.</div>`;
  }
}

// ---------- COMPTE / ABONNEMENT / PAIEMENT ----------
function accountToken(){ return state.account ? state.account.token : null; }

async function loadAccount(){
  try{
    const res = await fetch(API+"/me", {headers: accountToken()?{Authorization:"Bearer "+accountToken()}:{}});
    if(res.ok){ const d=await res.json(); state.account=d; if(d.settings) state.paySettings=d.settings; if(d.subjects) state.account.subjects=d.subjects; }
    else state.account = null;
  }catch(e){ /* hors-ligne */ }
  updateAccountBtn();
}

function updateAccountBtn(){
  const b=$("#accountBtn");
  if(!b) return;
  if(state.account){ b.textContent="👤 "+ (state.account.name||state.account.username); b.classList.add("logged"); }
  else { b.textContent="👤 Connexion"; b.classList.remove("logged"); }
}

function accessStatus(){
  if(!state.account) return {status:"none", unlocked:false};
  return state.account.access || {status:"none", unlocked:false};
}

// bouton compte -> ouvrir la modale
function openAccountModal(){
  const box=$("#modalBox");
  if(!state.account){
    box.innerHTML=loginRegisterHTML();
  }else{
    box.innerHTML=accountPanelHTML();
  }
  $("#modal").classList.remove("hidden");
  bindAccountModal();
}

function loginRegisterHTML(){
  const st=accessStatus();
  return `<div class="pay-box" style="max-width:460px">
    <h2>👤 Connexion / Inscription</h2>
    <p style="color:var(--mut);font-size:13px">Créez un compte pour suivre votre progression et profiter de vos <b>3 jours gratuits</b> d'accès.</p>
    <div class="tabs" style="margin:12px 0">
      <button class="active" data-atype="login">Connexion</button>
      <button data-atype="register">Inscription</button>
    </div>
    <div id="authform">
      <label>Nom d'utilisateur</label><input id="au-user" placeholder="ex : marie_k">
      <label>Nom complet (optionnel)</label><input id="au-name" placeholder="Marie Kabila">
      <label>Mot de passe</label><input id="au-pass" type="password">
      <button class="btn" id="au-submit">Se connecter</button>
    </div>
    <button class="btn ghost" id="au-close" style="width:100%;margin-top:8px">Fermer</button>
  </div>`;
}
function accountPanelHTML(){
  const acc=state.account; const st=acc.access;
  const badge = st.status==='trial'?`<span class="access-badge trial">🎁 Essai gratuit — ${st.remaining_trial_days} j</span>`
    : st.status==='subscribed'?`<span class="access-badge subscribed">✅ Abonné</span>`
    : `<span class="access-badge locked">🔒 Abonnement requis</span>`;
  const subs=(st.subs||[]);
  const subList=subs.length?`<div style="margin-top:12px"><b style="font-size:13px">Mes abonnements :</b><div class="pay-history">
    ${subs.map(s=>{const sj=subjectById(s.subject_id);const lbl=(s.level&&s.level!=='*')?' · '+esc(s.level):'';return `<div class="row"><span>${sj.emoji||"📚"} ${esc(sj.name||s.subject_id)}${lbl}<br><small>${s.active?'Valide':'Expiré'} · jusqu'au ${new Date(s.until*1000).toLocaleDateString('fr-FR')}</small></span><span class="status-pill ${s.active?'approved':'rejected'}">${s.active?'✔ Actif':'✘'}</span></div>`;}).join("")}
  </div></div>`:"";
  return `<div class="pay-box" style="max-width:520px">
    <h2>👤 ${esc(acc.name||acc.username)}</h2>
    <div style="margin:10px 0">${badge}</div>
    ${subList}
    <p style="color:var(--mut);font-size:13px;margin-top:12px">Vous êtes connecté sous <b>${esc(acc.username)}</b>.</p>
    <button class="btn ghost" id="acc-pay" style="width:100%">💳 S'abonner à un module / Vérifier mon paiement</button>
    <button class="btn ghost" id="acc-logout" style="width:100%;margin-top:8px">Se déconnecter</button>
    <button class="btn ghost" id="acc-close" style="width:100%;margin-top:8px">Fermer</button>
  </div>`;
}
function bindAccountModal(){
  $("#acc-close")?.addEventListener("click",closeModal);
  $("#au-close")?.addEventListener("click",closeModal);
  $("#acc-logout")?.addEventListener("click",async()=>{
    try{ await fetchJSON(API+"/auth/logout",{method:"POST",headers:{Authorization:"Bearer "+accountToken()}}); }catch(e){}
    state.account=null; closeModal(); loadAccount(); render();
  });
  $("#acc-pay")?.addEventListener("click",()=>{ $("#modalBox").innerHTML=payHTML(); bindPayModal(); });
  // tabs login/register
  document.querySelectorAll("[data-atype]").forEach(t=>t.addEventListener("click",()=>{
    document.querySelectorAll("[data-atype]").forEach(x=>x.classList.toggle("active",x===t));
    const user=$("#au-user"); const name=$("#au-name"); const pass=$("#au-pass"); const btn=$("#au-submit");
    if(t.dataset.atype==="register"){ name.style.display="block"; btn.textContent="Créer mon compte (essai 3 jours)"; }
    else { name.style.display="none"; btn.textContent="Se connecter"; }
  }));
  const submit=$("#au-submit");
  if(submit) submit.addEventListener("click",async()=>{
    const isReg=[...document.querySelectorAll("[data-atype]")].find(x=>x.classList.contains("active"))?.dataset.atype==="register";
    const body={username:$("#au-user").value,password:$("#au-pass").value};
    if(isReg) body.name=$("#au-name").value;
    try{
      const url=API+"/auth/"+ (isReg?"register":"login");
      const r=await fetchJSON(url,{method:"POST",body:JSON.stringify(body)});
      state.account=r; state.paySettings=r.settings||state.paySettings;
      closeModal(); loadAccount(); await bootstrap(); toast(isReg?"🎉 Compte créé — 3 jours d'essai gratuits !":"✔ Connecté !");
    }catch(e){ toast("Erreur : "+esc(e.message)); }
  });
}
function payHTML(preset){
  preset=preset||{};
  const ps=state.paySettings||{};
  const acc=state.account; const st=acc.access;
  const subjects=state.account.subjects||[];
  const currency=ps.currency||"FC";
  const badge = st.status==='trial'?`<span class="access-badge trial">🎁 Essai gratuit — ${st.remaining_trial_days} j restants</span>` : st.status==='subscribed'?`<span class="access-badge subscribed">✅ Abonné</span>`:`<span class="access-badge locked">🔒 Abonnement requis</span>`;
  const subOpts=subjects.map(s=>`<option value="${s.id}" data-price="${s.price||0}" data-levels="${esc(JSON.stringify(s.levels||["Tous"]))}" ${preset.subject===s.id?'selected':''}>${s.emoji} ${esc(s.name)} — ${(s.price||0).toLocaleString('fr-FR')} ${currency}/mois</option>`).join("");
  return `<div class="pay-box">
    <h2>💳 Abonnement par module</h2>
    ${badge}
    <p style="color:var(--mut);font-size:13px;margin-top:8px">Choisissez le <b>module</b> (cours), le <b>niveau</b> et la <b>durée</b>. Le montant est calculé automatiquement.</p>
    <label>Module (cours)</label>
    <select id="pay-subject">${subOpts}</select>
    <label>Niveau</label>
    <select id="pay-level"></select>
    <div class="row">
      <div><label>Durée (mois)</label><select id="pay-months">${[1,2,3,4,5,6,12].map(m=>`<option value="${m}" ${m===(preset.months||1)?'selected':''}>${m} mois</option>`).join("")}</select></div>
      <div><label>Montant à payer</label><div id="pay-amount" style="font-size:24px;font-weight:800;color:var(--or);margin-top:6px"></div></div>
    </div>
    <div class="numbers">
      📲 Envoyez le montant à l'un de ces numéros, <b>depuis votre téléphone</b> :<br>
      <b>M-Pesa :</b> ${esc(ps.mpesa||"")}<br>
      <b>Orange Money :</b> ${esc(ps.orange||"")}<br>
      💬 WhatsApp (support) : ${esc(ps.whatsapp||"")}
    </div>
    <p style="color:var(--mut);font-size:12px">🔒 <b>Sécurité :</b> vous ne copiez jamais le numéro — effectuez le paiement depuis votre propre téléphone, puis indiquez ici votre numéro et le code reçu par SMS.</p>
    <label>Votre numéro mobile (celui qui paie)</label>
    <input id="pay-phone" placeholder="ex : +243 8XX XXX XXX" style="margin-top:4px">
    <label>Moyen de paiement</label>
    <select id="pay-method"><option>M-Pesa</option><option>Orange Money</option></select>
    <label>Code de votre message de confirmation (M-pesa / Orange)</label>
    <input id="pay-txref" placeholder="ex : 8K2N3P4Q" style="margin-top:4px">
    <button class="btn" id="pay-submit">💳 J'ai payé — envoyer pour validation</button>
    <div id="pay-status"></div>
    <div class="pay-history" id="pay-history"></div>
    <button class="btn ghost" id="pay-back" style="width:100%;margin-top:10px">← Retour</button>
  </div>`;
}
function recomputeAmount(){
  const sel=$("#pay-subject"); const opt=sel&&sel.options[sel.selectedIndex];
  const price=opt?parseFloat(opt.dataset.price||0):0;
  const months=parseInt($("#pay-months")?.value||1);
  const curr=(state.paySettings&&state.paySettings.currency)||"FC";
  $("#pay-amount").textContent=(price*months).toLocaleString('fr-FR')+" "+curr;
  // niveaux
  const lvl=$("#pay-level"); if(lvl&&opt){
    const levels=JSON.parse(opt.dataset.levels||'["Tous"]');
    lvl.innerHTML=levels.map(lv=>`<option ${state.payLevel===lv?'selected':''}>${esc(lv)}</option>`).join("");
  }
}
function bindPayModal(){
  $("#pay-back")?.addEventListener("click",()=>{ $("#modalBox").innerHTML=accountPanelHTML(); bindAccountModal(); });
  $("#pay-subject")?.addEventListener("change",recomputeAmount);
  $("#pay-months")?.addEventListener("change",recomputeAmount);
  recomputeAmount();
  $("#pay-submit")?.addEventListener("click",async()=>{
    const body={subject_id:$("#pay-subject").value,level:$("#pay-level").value,months:$("#pay-months").value,method:$("#pay-method").value,phone:$("#pay-phone").value,txref:$("#pay-txref").value};
    try{
      const r=await fetchJSON(API+"/payment/request",{method:"POST",body:JSON.stringify(body),headers:{Authorization:"Bearer "+accountToken()}});
      $("#pay-status").innerHTML=`<div class="status-pill pending" style="margin-top:10px">⏳ Demande envoyée — montant ${(r.amount||0).toLocaleString('fr-FR')} ${(state.paySettings?.currency||"FC")} — en attente de validation par l'admin</div>`;
      await loadPaymentHistory();
    }catch(e){ $("#pay-status").innerHTML=`<div class="status-pill rejected" style="margin-top:10px">✘ ${esc(e.message)}</div>`; }
  });
  loadPaymentHistory();
}
// Ouvre le formulaire de paiement pour un module précis
function openPayFor(subjectId, level, months){
  state.paySubject=subjectId; state.payLevel=level||"*"; state.payMonths=months||1;
  $("#modalBox").innerHTML=payHTML({subject:subjectId, months:months||1});
  $("#modal").classList.remove("hidden");
  bindPayModal();
  recomputeAmount();
}
async function loadPaymentHistory(){
  try{
    const r=await fetchJSON(API+"/payment/status",{headers:{Authorization:"Bearer "+accountToken()}});
    state.account.access=r.access;
    const h=$("#pay-history");
    if(h){
      h.innerHTML=`<h3 style="font-size:14px;color:var(--or)">Historique de mes paiements</h3>`+r.payments.map(p=>`
        <div class="row"><span>${esc(p.method)} · ${esc(p.phone)}<br><small>Ref : ${esc(p.txref)}</small></span><span class="status-pill ${p.status}">${p.status==='pending'?'En attente':p.status==='approved'?'✅ Validé':'✘ Rejeté'}</span></div>`).join("")||`<div class="empty" style="padding:12px">Aucun paiement encore.</div>`;
    }
  }catch(e){}
}
function closeModal(){ $("#modal").classList.add("hidden"); }

// ---------- progression ----------
async function loadProgress(){
  try{ state.myProgress = await fetchJSON(API+"/progress/"+state.learnerId); }
  catch(e){ /* hors-ligne */ }
}
async function markLessonDone(id){
  try{ state.myProgress = await fetchJSON(API+"/progress/"+state.learnerId+"/lesson",{method:"POST",body:JSON.stringify({lesson_id:id})}); toast("✔ Leçon terminée — bravo !"); }
  catch(e){ toast("Hors-ligne : leçon notée localement"); state.myProgress.lessons_done=[...(state.myProgress.lessons_done||[]),id]; }
}
async function saveQuizScore(score,total,game){
  try{ state.myProgress = await fetchJSON(API+"/progress/"+state.learnerId+"/quiz",{method:"POST",body:JSON.stringify({score,total,game})}); }
  catch(e){}
}
async function saveLearnerName(name){
  try{ state.myProgress = await fetchJSON(API+"/progress/"+state.learnerId+"/name",{method:"POST",body:JSON.stringify({name})}); }
  catch(e){}
}

// ---------- navigation ----------
document.querySelectorAll(".nav-btn").forEach(b=>b.addEventListener("click",()=>{
  state.view=b.dataset.view;
  document.querySelectorAll(".nav-btn").forEach(x=>x.classList.toggle("active",x===b));
  render();
}));

function subjectById(id){ return state.subjects.find(s=>s.id===id)||{}; }
function lessonsOf(id){ return state.lessons.filter(l=>l.subject_id===id); }
function gamesByIds(ids){ return state.games.filter(g=>ids&&ids.includes(g.id)); }

// ---------- views ----------
function render(){
  const app=$("#app");
  const v=state.view;
  if(v==="home") app.innerHTML=viewHome();
  else if(v==="subjects") app.innerHTML=viewSubjects();
  else if(v==="games") app.innerHTML=viewGames();
  else if(v==="comp") app.innerHTML=viewComp();
  else if(v==="progress") app.innerHTML=viewProgress();
  else if(v==="founder") app.innerHTML=viewFounder();
  else if(v==="admin") app.innerHTML=viewAdmin();
  bind(app);
}

function accountBarHTML(){
  if(!state.account) return `<div class="account-bar"><span class="who">👤 Visiteur</span><span style="color:var(--mut);font-size:13px;flex:1">Créez un compte pour 3 jours d'essai gratuits.</span><button class="btn" data-opengl>Se connecter</button></div>`;
  const st=state.account.access||{};
  const badge = st.status==='trial'?`<span class="access-badge trial">🎁 Essai gratuit — ${st.remaining_trial_days} j</span>`
    : st.status==='subscribed'?`<span class="access-badge subscribed">✅ Abonné — ${st.days_left} j</span>`
    : `<span class="access-badge locked">🔒 Abonnement requis</span>`;
  return `<div class="account-bar"><span class="who">👤 ${esc(state.account.name||state.account.username)}</span><span style="flex:1"></span>${badge}<button class="btn" data-opengl>Mon compte</button></div>`;
}
function viewHome(){
  const ld=state.leconDuJour;
  const featured=state.lessons.slice(0,6);
  const founder=state.settings.founder||null;
  const frRdc=state.lessons.find(l=>l.id==="fp00");
  return `
    ${accountBarHTML()}
    ${founder? `
    <section class="hero">
      <h1>Club des amis de <span>Molière &amp; Grévisse</span></h1>
      <p>Des parcours complets et progressifs : Français parlé, écrit et professionnel, Latin (1re → 4e), Figures de style, Examens d'État, Philosophie et Littérature négro-africaine.</p>
      <div class="founder-row">
        <img src="${mediaUrl(founder.photo||"img/fondateur_daniel_onema.png")}" alt="Daniel ONEMA" class="founder-photo">
        <div>
          <div class="founder-name">${esc(founder.name)}</div>
          <div class="founder-role">${esc(founder.role||"Fondateur")}</div>
        </div>
      </div>
      <p class="founder-msg">${esc(founder.message||"")}</p>
      <button class="btn-primary" data-nav="founder" style="margin-top:14px">📖 Découvrir le fondateur →</button>
    </section>
    ` : `<section class="hero"><h1>Club des amis de <span>Molière &amp; Grévisse</span></h1><p>Français, Latin, Philosophie, Littérature &amp; jeux éducatifs.</p></section>`}
    ${frRdc? `
    <section class="lecon-du-jour">
      <h3>🇨🇩 Notre langue, notre avenir</h3>
      <div class="l-title">${esc(frRdc.title)}</div>
      <div class="l-meta">🗣️ Français parlé · Niveau Tous</div>
      <button data-open="${frRdc.id}">Découvrir l'importance du français en RDC →</button>
    </section>`:""}
    ${ld ? `
    <section class="lecon-du-jour">
      <h3>⭐ Leçon du jour — ${new Date().toLocaleDateString("fr-FR")}</h3>
      <div class="l-title">${esc(ld.title)}</div>
      <div class="l-meta">${subjectById(ld.subject_id).emoji||""} ${esc(subjectById(ld.subject_id).name||"")} · Niveau ${esc(ld.level)}</div>
      <button data-open="${ld.id}">Commencer cette leçon →</button>
    </section>` : ""}
    <h2 class="section-title">Matières disponibles</h2>
    <div class="grid">
      ${state.subjects.map(s=>`
        <div class="subject-card" style="--c:${s.color}" data-subject="${s.id}">
          <div class="emoji">${s.emoji}</div>
          <div class="name">${esc(s.name)}</div>
          <div class="desc">${esc(s.desc)}</div>
          <div class="count">${lessonsOf(s.id)} leçons</div>
        </div>`).join("")}
    </div>
    <h2 class="section-title">À découvrir</h2>
    <div class="grid">${featured.map(l=>lessonCard(l)).join("")}</div>
  `;
}
function viewFounder(){
  const f=state.settings.founder||{};
  const galerie=(f.galerie||[]);
  return `
    <button class="back" data-nav="home">← Retour à l'accueil</button>
    <div class="lesson-hero">
      <div class="founder-row" style="margin-top:0">
        <img src="${mediaUrl(f.photo||"img/fondateur_daniel_onema.png")}" alt="${esc(f.name)}" class="founder-photo founder-photo-lg">
        <div>
          <div class="founder-name" style="font-size:24px">${esc(f.name)}</div>
          <div class="founder-role">${esc(f.role||"Fondateur")}</div>
        </div>
      </div>
      <p class="founder-msg" style="margin-top:14px">${esc(f.message||"")}</p>
    </div>
    <h2 class="section-title">📸 Galerie du fondateur</h2>
    <div class="grid">
      ${galerie.map(g=>`<div class="founder-photo-card"><img src="${mediaUrl("img/"+g)}" alt="Photo du fondateur" loading="lazy"></div>`).join("")||`<div class="empty">Aucune photo ajoutée.</div>`}
    </div>
  `;
}

function lessonCard(l){
  const s=subjectById(l.subject_id);
  return `<div class="lesson-card" data-open="${l.id}">
    <div class="ico">${s.emoji||"📄"}</div>
    <div><div class="t">${esc(l.title)}</div><div class="m">${esc(s.name||"")} · ${esc(l.level)}</div></div>
  </div>`;
}
function viewSubjects(){
  return `<h2 class="section-title">Choisir une matière</h2>
    <div class="grid">
      ${state.subjects.map(s=>`
        <div class="subject-card" style="--c:${s.color}" data-subject="${s.id}">
          <div class="emoji">${s.emoji}</div>
          <div class="name">${esc(s.name)}</div>
          <div class="desc">${esc(s.desc)}</div>
          <div class="count">${lessonsOf(s.id)} leçons</div>
        </div>`).join("")}
    </div>`;
}
function subjectPage(sid){
  const s=subjectById(sid); const ls=lessonsOf(sid);
  return `<button class="back" data-nav="subjects">← Retour aux matières</button>
    <div class="lesson-hero"><h2>${s.emoji} ${esc(s.name)}</h2>
      <p style="color:var(--mut)">${esc(s.desc||"")}</p>
      <div class="meta"><span>${ls.length} leçons</span></div></div>
    ${ls.length? `<div class="grid">${ls.map(l=>lessonCard(l)).join("")}</div>`:`<div class="empty">Aucune leçon publiée pour le moment.</div>`}`;
}

// ---------- lesson detail ----------
function lessonLockedGate(l){
  const acc=state.account;
  const subj=subjectById(l.subject_id);
  const subjName=esc(subj.name||"ce module");
  const levelName=esc(l.level||"");
  // Le serveur ne renvoie jamais le contenu d'une leçon verrouillée.
  if(!acc){
    return `<div class="lesson-locked">
      <div class="lock-ico">🔒</div>
      <h3>${esc(l.title)}</h3>
      <p>Connectez-vous pour accéder à cette leçon et profiter de vos <b>3 jours d'essai gratuits</b>.</p>
      <button class="btn" data-opengl>👤 Se connecter / S'inscrire</button>
    </div>`;
  }
  return `<div class="lesson-locked">
    <div class="lock-ico">🔒</div>
    <h3>Leçon réservée aux abonnés</h3>
    <p class="locked-note"><b>${subjName}</b>${levelName?` · niveau <b>${levelName}</b>`:""}<br>
    Votre essai gratuit est terminé. Abonnez-vous à ce module pour le débloquer.</p>
    <button class="btn" data-subscribe="${l.subject_id}" data-level="${esc(l.level||"*")}">💳 S'abonner à ${subjName}</button>
    <p class="locked-note" style="margin-top:12px;font-size:11px">Paiement M-Pesa / Orange Money, validé par l'admin après réception de votre paiement.</p>
  </div>`;
}
function lessonPage(lid){
  const l=state.lessons.find(x=>x.id===lid);
  if(!l) return `<div class="empty">Leçon introuvable.</div>`;
  if(l.locked){ const gate=lessonLockedGate(l); if(gate) return gate; }
  const s=subjectById(l.subject_id);
  const done=(state.myProgress.lessons_done||[]).includes(lid);
  const media=(l.media_urls||[]).map(u=>{
    const mu=mediaUrl(u);
    if(/\.(mp4|webm|ogg)$/i.test(u)) return `<video controls preload="metadata" src="${esc(mu)}"></video>`;
    if(/\.(mp3|wav|m4a|ogg|flac|opus)$/i.test(u)) return `<audio controls preload="metadata" src="${esc(mu)}"></audio>`;
    return `<img src="${esc(mu)}" alt="Illustration">`;
  }).join("");
  const secs=(l.sections||[]).map(sec=>`<div class="section-block"><h4>${esc(sec.heading)}</h4><p>${esc(sec.body)}</p></div>`).join("");
  const exs=(l.exercises||[]).map((ex,i)=>`
    <div class="exercise" data-ex="${i}">
      <div class="q">✏️ ${esc(ex.question)}</div>
      ${ex.options && ex.options.length? `<div class="opts">${ex.options.map(o=>`<button class="opt" data-opt="${esc(o)}">${esc(o)}</button>`).join("")}</div>`:""}
      ${!ex.options||!ex.options.length? `<input class="free-input" data-free="${i}" placeholder="Écrivez votre réponse…">`:"<div class='feedback' data-fb='"+i+"'></div>"}
      <div class="feedback" data-fb="${i}"></div>
    </div>`).join("");
  return `
    <button class="back" data-back-subject="${s.id}">← ${s.emoji} ${esc(s.name)}</button>
    <div class="lesson-hero"><h2>${esc(l.title)}</h2>
      <div class="meta"><span>${esc(s.name||"")}</span><span>Niveau : ${esc(l.level)}</span><span>${l.type||"texte"}</span></div>
      <div class="lesson-media">${media}</div>
      ${done? `<div class="status-tag" style="background:rgba(74,222,128,.15);color:var(--ok)">✔ Leçon terminée</div>` : `<button class="btn-primary" data-done="${l.id}">✅ Marquer comme terminée</button>`}
    </div>
    ${secs}
    ${exs.length? `<h2 class="section-title">Exercices</h2>${exs}`:""}
    ${l.games&&l.games.length? `<h2 class="section-title">Jeux liés</h2><div class="game-grid">${gamesByIds(l.games).map(g=>gameCard(g)).join("")}</div>`:""}
  `;
}

function bind(app){
  app.querySelectorAll("[data-opengl]").forEach(b=>b.addEventListener("click",()=>{openAccountModal();}));
  app.querySelectorAll("[data-subscribe]").forEach(b=>b.addEventListener("click",()=>{
    if(!state.account){ openAccountModal(); return; }
    openPayFor(b.dataset.subscribe, b.dataset.level, 1);
  }));
  app.querySelectorAll("[data-subject]").forEach(b=>b.addEventListener("click",()=>{app.innerHTML=subjectPage(b.dataset.subject);bind(app);}));
  app.querySelectorAll("[data-open]").forEach(b=>b.addEventListener("click",()=>{currentLesson=state.lessons.find(x=>x.id===b.dataset.open)||null;app.innerHTML=lessonPage(b.dataset.open);bind(app);}));
  app.querySelectorAll("[data-nav]").forEach(b=>b.addEventListener("click",()=>{state.view=b.dataset.nav;document.querySelectorAll(".nav-btn").forEach(x=>x.classList.toggle("active",x.dataset.view===state.view));render();}));
  app.querySelectorAll("[data-back-subject]").forEach(b=>b.addEventListener("click",()=>{app.innerHTML=subjectPage(b.dataset.backSubject);bind(app);}));
  app.querySelectorAll("[data-done]").forEach(b=>b.addEventListener("click",()=>{markLessonDone(b.dataset.done).then(()=>render());}));
  // exercises options
  app.querySelectorAll(".opt").forEach(opt=>opt.addEventListener("click",()=>{
    const exEl=opt.closest(".exercise"); const i=exEl.dataset.ex; const ex=currentLesson.exercises[i];
    exEl.querySelectorAll(".opt").forEach(o=>o.classList.remove("sel"));
    opt.classList.add("sel");
    const fb=exEl.querySelector(".feedback");
    if(opt.dataset.opt.trim().toLowerCase()===String(ex.answer).trim().toLowerCase()){
      opt.classList.add("correct"); fb.className="feedback fb-ok"; fb.textContent="✔ Bonne réponse !";
    }else{ opt.classList.add("wrong"); fb.className="feedback fb-no"; fb.textContent=`✘ Bonne réponse : ${esc(ex.answer)}`; }
  }));
  // free inputs
  app.querySelectorAll("[data-free]").forEach(inp=>inp.addEventListener("change",()=>{
    const exEl=inp.closest(".exercise"); const fb=exEl.querySelector(".feedback");
    if((inp.value||"").trim().toLowerCase()===String(currentLesson.exercises[exEl.dataset.ex].answer).trim().toLowerCase()){
      fb.className="feedback fb-ok"; fb.textContent="✔ Bonne réponse !";
    }else{ fb.className="feedback fb-no"; fb.textContent="✘ Voir la correction en classe."; }
  }));
  // games (already rendered) handled by global click
  bindComp(app);
  bindAdmin(app);
}

// ---------- games ----------
function viewGames(){
  return `<h2 class="section-title">🎮 Jeux éducatifs</h2>
    <p style="color:var(--mut);margin-bottom:18px">En solo, en équipe ou en direct (arbitrés par l'admin). Les jeux sont modifiables depuis l'espace admin.</p>
    <div class="game-grid">${state.games.map(g=>gameCard(g)).join("")}</div>`;
}
function gameCard(g){
  const ico={quiz:"🧠",memory:"🔀",team:"⚔️",scrabble:"🔤"}[g.type]||"🎮";
  const label={quiz:"Quiz",memory:"Mémory",team:"Équipe / Direct",scrabble:"Mots"}[g.type]||g.type;
  return `<div class="game-card" data-game="${g.id}"><div class="ico">${ico}</div><div class="nm">${esc(g.name)}</div><div class="ty">${label}</div></div>`;
}
function gamePage(gid){
  const g=state.games.find(x=>x.id===gid);
  if(!g) return `<div class="empty">Jeu introuvable.</div>`;
  if(g.type==="quiz") return quizHTML(g);
  if(g.type==="memory") return memoryHTML(g);
  if(g.type==="team") return teamHTML(g);
  if(g.type==="scrabble") return scrabbleHTML(g);
  return `<div class="empty">Type de jeu non pris en charge.</div>`;
}
function quizHTML(g){
  const qs=g.config.questions||[];
  return `<button class="back" data-nav="games">← Retour aux jeux</button>
    <div class="quiz-play"><div class="prog" id="qprog">Question 1 / ${qs.length}</div>
    <div class="score" id="qscore">Score : 0</div><div id="qbody"></div></div>`;
}
function teamHTML(g){
  return `<button class="back" data-nav="games">← Retour aux jeux</button>
    <div class="quiz-play"><h2 style="font-family:Georgia,serif">⚔️ ${esc(g.name)}</h2>
    <p style="color:var(--mut);line-height:1.6">${esc(g.config.role||"Les équipes s'affrontent. L'admin anime, arbitre et attribue les points en direct.")}</p>
    <p>🎯 Passez par l'onglet <b>⚡ Compétition</b> pour organiser un duel en temps réel arbitré par l'admin.</p></div>`;
}
function scrabbleHTML(g){
  const mots=(g.config.mots||[]);
  return `<button class="back" data-nav="games">← Retour aux jeux</button>
    <div class="quiz-play"><h2 style="font-family:Georgia,serif">🔤 ${esc(g.name)}</h2>
    <p style="color:var(--mut)">Mots à retrouver (style Scrabble / mots croisés) :</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${mots.map(m=>`<span style="background:#16213d;border:1px solid var(--line);padding:8px 12px;border-radius:9px">${esc(m.toUpperCase())}</span>`).join("")}</div></div>`;
}

// Quiz runner
let qindex=0, qscore=0, qgame=null;
function quizRunner(g){
  qgame=g; qindex=0; qscore=0;
  const qs=g.config.questions||[];
  const box=$("#qbody"); const prog=$("#qprog"); const score=$("#qscore");
  function show(){
    if(qindex>=qs.length){
      box.innerHTML=`<div style="text-align:center"><div style="font-size:44px">🏆</div><h2>Quiz terminé !</h2><p>Score : <b>${qscore}</b> / ${qs.length}</p><button data-again="1" style="margin-top:10px;background:var(--or);border:none;color:#0f172a;font-weight:700;padding:10px 18px;border-radius:10px">Rejouer</button></div>`;
      saveQuizScore(qscore, qs.length, g.name);
      box.querySelector("[data-again]")?.addEventListener("click",()=>quizRunner(g)); return;
    }
    const q=qs[qindex];
    prog.textContent=`Question ${qindex+1} / ${qs.length}`; score.textContent=`Score : ${qscore}`;
    box.innerHTML=`<div class="qq">${esc(q.q)}</div><div class="choices">${q.opts.map(o=>`<button class="choice" data-a="${esc(o)}">${esc(o)}</button>`).join("")}</div>`;
    box.querySelectorAll(".choice").forEach(c=>c.addEventListener("click",()=>{
      const correct=String(q.a).trim().toLowerCase()===c.dataset.a.trim().toLowerCase();
      box.querySelectorAll(".choice").forEach(x=>x.disabled=true);
      box.querySelectorAll(".choice").forEach(x=>{ if(String(x.dataset.a).trim().toLowerCase()===String(q.a).trim().toLowerCase()) x.classList.add("correct"); });
      if(!correct){ c.classList.add("wrong"); } else qscore++;
      score.textContent=`Score : ${qscore}`;
      setTimeout(show,1200);
    }));
  }
  show();
}

// Memory runner
let memSel=null, memMatch=0;
function memoryHTML(g){
  return `<button class="back" data-nav="games">← Retour aux jeux</button>
    <div class="memory"><h2 style="font-family:Georgia,serif;text-align:center">🔀 ${esc(g.name)}</h2>
    <div class="pairs" id="mempairs"></div>
    <p style="text-align:center;color:var(--mut);margin-top:12px" id="memscore">Retournez deux cartes identiques.</p></div>`;
}
function memoryRunner(g){
  memMatch=0; memSel=null;
  const pairs=g.config.pairs||[];
  const items=[...pairs,...pairs];
  for(let i=items.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [items[i],items[j]]=[items[j],items[i]]; }
  const box=$("#mempairs"); const score=$("#memscore");
  box.innerHTML=items.map((it,i)=>`<div class="card" data-i="${i}" data-v="${esc(it)}">?</div>`).join("");
  const cards=box.querySelectorAll(".card");
  cards.forEach(c=>c.addEventListener("click",()=>{
    if(c.classList.contains("matched")||c.classList.contains("up")) return;
    c.textContent=c.dataset.v; c.classList.add("up");
    if(memSel){ if(memSel.dataset.v===c.dataset.v&&memSel.dataset.i!==c.dataset.i){ memSel.classList.add("matched");c.classList.add("matched");memMatch++; score.textContent=memMatch===pairs.length?`🎉 Félicitations !`:`Paires : ${memMatch}/${pairs.length}`; }
      else{ const a=memSel; setTimeout(()=>{ a.classList.remove("up");a.textContent="?"; if(!c.classList.contains("matched")){c.classList.remove("up");c.textContent="?";} },700); }
      memSel=null;
    } else memSel=c;
  }));
}

// ---------- COMPÉTITION TEMPS RÉEL ----------
function viewComp(){
  const isAdmin=!!state.token;
  if(isAdmin) return compAdminHTML();
  return compTeamHTML();
}
function compAdminHTML(){
  return `<div class="comp-wrap">
    <div class="comp-card"><h3>⚡ Compétition en direct (arbitrage admin)</h3>
    <p style="color:var(--mut);font-size:13px">Vous êtes connecté en tant qu'<b>admin</b>. Créez une compétition, communiquez le code aux équipes, posez des questions, arbitrez en temps réel.</p>
    <div class="comp-field"><input id="cc-name" placeholder="Nom de la compétition (ex : Débat finalistes)"><button class="act" id="cc-create">🚀 Créer</button></div>
    <div id="cc-status"></div>
    <div id="cc-live" class="hidden">
      <div class="comp-field"><input id="cc-question" placeholder="Poser une question à toutes les équipes…"><button class="act" id="cc-send">📢 Poser</button></div>
      <div class="answers-flow" id="cc-answers"></div>
      <h3 style="margin-top:14px">🏆 Classement en direct</h3>
      <ul class="leaderboard" id="cc-board"></ul>
    </div>
    </div>
    <div class="comp-card"><h3>📊 Statistiques des apprenants</h3><div id="cc-stats"></div></div>
  </div>`;
}
function compTeamHTML(){
  return `<div class="comp-wrap">
    <div class="comp-card"><h3>⚡ Rejoindre une compétition</h3>
    <p style="color:var(--mut);font-size:13px">Entrez le <b>code</b> donné par votre enseignant et le <b>nom de votre équipe</b>. Répondez aux questions et gagnez des points en direct !</p>
    <div class="comp-field"><input id="ct-code" placeholder="Code (ex : 4521)"><input id="ct-team" placeholder="Nom de l'équipe"><button class="act" id="ct-join">🎮 Rejoindre</button></div>
    <div id="ct-status"></div>
    <div id="ct-live" class="hidden">
      <div class="question-banner" id="ct-question">En attente de la première question…</div>
      <div class="comp-field"><input id="ct-answer" placeholder="Tapez votre réponse ici…"><button class="act" id="ct-send">📨 Envoyer ma réponse</button></div>
      <button class="ghost" id="ct-buzz" style="margin-top:8px">🔔 Buzz (je veux répondre)</button>
      <h3 style="margin-top:14px">🏆 Classement</h3>
      <ul class="leaderboard" id="ct-board"></ul>
    </div>
    </div>
  </div>`;
}
function initSocket(){
  if(socket) return;
  // En APK, la socket doit pointer vers le serveur distant (même origine que l'API).
  socket = io(API_BASE ? API_BASE : undefined);
  socket.on("comp_created", d=>{ state.compCode=d.code; state.compName=d.name; $("#cc-status").innerHTML=`<div class="status-tag running">Compétition « ${esc(d.name)} » créée — Code : <b>${d.code}</b></div>`; $("#cc-live").classList.remove("hidden"); });
  socket.on("comp_joined", d=>{ state.compCode=d.code; state.compName=d.name; $("#ct-status").innerHTML=`<div class="status-tag running">Connecté — Compétition « ${esc(d.name)} »</div>`; $("#ct-live").classList.remove("hidden"); });
  socket.on("comp_started", d=>{ if(state.compRole==="admin") $("#cc-status").insertAdjacentHTML("beforeend",`<div class="status-tag running" style="margin-top:6px">▶ Compétition démarrée</div>`); });
  socket.on("comp_question", d=>{ if(state.compRole==="team" && $("#ct-question")){ $("#ct-question").innerHTML=esc(d.q); } });
  socket.on("comp_answer", d=>{ if(state.compRole==="admin" && $("#cc-answers")){ $("#cc-answers").insertAdjacentHTML("afterbegin",`<div class="answer-row"><span class="team">${esc(d.team)}</span><span class="txt">${esc(d.text)}</span><button class="plus" data-score-team="${esc(d.team)}" data-delta="5">+5</button><button class="plus" data-score-team="${esc(d.team)}" data-delta="2">+2</button><button class="minus" data-score-team="${esc(d.team)}" data-delta="-3">-3</button></div>`); bindScoreButtons(); } });
  socket.on("comp_buzz", d=>{ if(state.compRole==="admin" && $("#cc-answers")){ $("#cc-answers").insertAdjacentHTML("afterbegin",`<div class="answer-row buzz"><span class="team">🔔 ${esc(d.team)}</span><span class="txt" style="color:var(--or)">veut répondre !</span></div>`); } });
  socket.on("comp_leaderboard", d=>{ if(d.code!==state.compCode) return; const board=d.board; const html=board.map((b,i)=>`<li class="${i<3?'podium':''}"><span class="rank">${i+1}</span>${esc(b.team)}<span class="pts">${b.points} pts</span></li>`).join("")||`<li>En attente d'équipes…</li>`;
    if($("#cc-board")) $("#cc-board").innerHTML=html; if($("#ct-board")) $("#ct-board").innerHTML=html; });
  socket.on("error", d=>toast("Erreur : "+esc(d.msg)));
}
function bindScoreButtons(){
  document.querySelectorAll("[data-score-team]").forEach(b=>b.addEventListener("click",()=>{
    socket.emit("comp_score",{code:state.compCode,team:b.dataset.scoreTeam,delta:b.dataset.delta});
  }));
}
function bindComp(app){
  initSocket();
  const cc=$("#cc-create");
  if(cc) cc.addEventListener("click",()=>{
    state.compRole="admin"; state.compName=$("#cc-name").value||"Compétition";
    socket.emit("comp_create",{name:state.compName});
  });
  const cj=$("#ct-join");
  if(cj) cj.addEventListener("click",()=>{
    state.compRole="team"; state.compCode=$("#ct-code").value.trim();
    const team=$("#ct-team").value.trim();
    if(!state.compCode||!team){ toast("Entrez le code et le nom de l'équipe"); return; }
    state.compTeam=team;
    socket.emit("comp_join",{code:state.compCode,team});
  });
  const cs=$("#cc-send");
  if(cs) cs.addEventListener("click",()=>{ const q=$("#cc-question").value.trim(); if(q){ socket.emit("comp_question",{code:state.compCode,text:q}); $("#cc-question").value=""; } });
  const ts=$("#ct-send");
  if(ts) ts.addEventListener("click",()=>{ const t=$("#ct-answer").value.trim(); if(t){ socket.emit("comp_answer",{code:state.compCode,team:state.compTeam,text:t}); $("#ct-answer").value=""; } });
  const tb=$("#ct-buzz");
  if(tb) tb.addEventListener("click",()=>socket.emit("comp_buzz",{code:state.compCode,team:state.compTeam}));
  // stats for admin
  if(state.token && $("#cc-stats")){
    fetchJSON(API+"/admin/stats").then(s=>{
      const learners=Object.values(s.learners||{});
      $("#cc-stats").innerHTML=`<p>👥 ${s.count} apprenants enregistrés · Total points : ${learners.reduce((a,l)=>a+(l.score_total||0),0)}</p>`;
    }).catch(()=>{});
  }
}

// ---------- PROGRÈS ----------
function viewProgress(){
  const done=state.myProgress.lessons_done||[]; const quiz=state.myProgress.quiz||[];
  const totalScore=quiz.reduce((a,q)=>a+(q.score||0),0);
  const pct=state.lessons.length? Math.round(done.length/state.lessons.length*100):0;
  return `<div class="prog-wrap">
    <div class="comp-card"><h3>📈 Mon parcours</h3>
      <div class="comp-field"><input id="pname" value="${esc(state.myProgress.name||"")}" placeholder="Votre nom (visible par l'enseignant)"><button class="act" id="psave">💾 Enregistrer</button></div>
    </div>
    <div class="stat-cards">
      <div class="stat-card"><div class="v">${done.length}</div><div class="k">Leçons terminées</div></div>
      <div class="stat-card"><div class="v">${quiz.length}</div><div class="k">Quiz joués</div></div>
      <div class="stat-card"><div class="v">${totalScore}</div><div class="k">Points gagnés</div></div>
      <div class="stat-card"><div class="v">${pct}%</div><div class="k">Avancement global</div></div>
    </div>
    <div class="progress-bar"><span style="width:${pct}%"></span></div>
    <h2 class="section-title">Leçons terminées</h2>
    ${done.length? `<div class="grid">${done.map(id=>{const l=state.lessons.find(x=>x.id===id);return l?lessonCard(l):"";}).join("")}</div>`:`<div class="empty">Commencez à apprendre et vos leçons terminées apparaîtront ici. 💪</div>`}
  </div>`;
}

// ---------- ADMIN ----------
function viewAdmin(){
  if(!state.token) return loginHTML();
  return adminDashboardHTML();
}
function loginHTML(){
  return `<div class="admin-panel" style="max-width:420px;margin:0 auto">
    <h2>🔒 Espace admin sécurisé</h2>
    <p style="color:var(--mut);font-size:13px">Réservé à l'administrateur du club. Gérez leçons, jeux, fichiers audio/vidéo, compétitions et leçon du jour — chaque modification est appliquée immédiatement sur toutes les applications.</p>
    <input id="aduser" placeholder="Nom d'utilisateur">
    <input id="adpass" type="password" placeholder="Mot de passe">
    <button class="btn" id="adlogin">Se connecter</button>
  </div>`;
}
function adminDashboardHTML(){
  const tab=state.adminTab||"lessons";
  return `<div class="admin-panel" style="max-width:940px">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <h2>🛠️ Tableau de bord admin</h2>
      <button class="btn danger" id="adlogout">Se déconnecter</button>
    </div>
    <div class="tabs">
      <button class="${tab==='lessons'?'active':''}" data-atab="lessons">Leçons</button>
      <button class="${tab==='games'?'active':''}" data-atab="games">Jeux</button>
      <button class="${tab==='upload'?'active':''}" data-atab="upload">📁 Fichiers</button>
      <button class="${tab==='pay'?'active':''}" data-atab="pay">💰 Abonnements</button>
      <button class="${tab==='day'?'active':''}" data-atab="day">Leçon du jour</button>
      <button class="${tab==='new'?'active':''}" data-atab="new">+ Nouvelle leçon</button>
    </div>
    <div id="adbody"></div>
  </div>`;
}
function adminBody(){
  const tab=state.adminTab||"lessons"; const box=$("#adbody");
  if(tab==="lessons"){
    box.innerHTML=`<div class="admin-list">${state.lessons.map(l=>`
      <div class="item"><div class="t">${subjectById(l.subject_id).emoji||""} ${esc(l.title)}</div>
      <button data-edit="${l.id}">✏️</button><button class="del" data-del="${l.id}">🗑️</button></div>`).join("")||`<div class="empty">Aucune leçon.</div>`}</div>`;
    box.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editLesson(b.dataset.edit)));
    box.querySelectorAll("[data-del]").forEach(b=>b.addEventListener("click",()=>delLesson(b.dataset.del)));
  }else if(tab==="games"){
    box.innerHTML=`<div class="admin-list">${state.games.map(g=>`
      <div class="item"><div class="t">${esc(g.name)} <span style="color:var(--mut)">(${g.type})</span></div>
      <button class="del" data-delg="${g.id}">🗑️</button></div>`).join("")||`<div class="empty">Aucun jeu.</div>`}</div>
      <p style="color:var(--mut);font-size:12px;margin-top:10px">Les jeux se créent aussi par le formulaire de leçon (champ « jeux »). Les quiz/mémory sont jouables en solo ; les duels en équipe passent par l'onglet ⚡ Compétition.</p>`;
    box.querySelectorAll("[data-delg]").forEach(b=>b.addEventListener("click",()=>delGame(b.dataset.delg)));
  }else if(tab==="pay"){
    box.innerHTML=`<h3 style="color:var(--or)">💰 Demandes d'abonnement (à valider)</h3>
      <p style="color:var(--mut);font-size:13px">Vérifiez le message de paiement reçu (M-Pesa / Orange) puis validez. L'apprenant est débloqué immédiatement.</p>
      <div id="pay-admin"></div>
      <hr style="border-color:var(--line);margin:16px 0">
      <h3 style="color:var(--or)">💱 Prix des modules (par mois)</h3>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px" id="price-grid">
        ${state.subjects.map(s=>`<div><label>${s.emoji} ${esc(s.name)}</label><input type="number" data-price-for="${s.id}" value="${s.price||0}"></div>`).join("")}
      </div>
      <hr style="border-color:var(--line);margin:16px 0">
      <label>Réglages généraux</label>
      <div class="row">
        <div><label>Jours d'essai gratuits</label><input id="as-trial" type="number" value="${state.settings.trial_days||3}"></div>
        <div><label>Monnaie</label><input id="as-currency" value="${esc(state.settings.currency||"FC")}"></div>
      </div>
      <div class="row">
        <div><label>M-Pesa</label><input id="as-mpesa" value="${esc(state.settings.mpesa||"+243 82 59 011 17")}"></div>
        <div><label>Orange Money</label><input id="as-orange" value="${esc(state.settings.orange||"+243 89 44 36 77 4")}"></div>
      </div>
      <div class="row">
        <div><label>WhatsApp</label><input id="as-whatsapp" value="${esc(state.settings.whatsapp||"+243 89 44 36 77 4")}"></div>
      </div>
      <button class="btn" id="as-save">💾 Enregistrer les réglages</button>
      <div id="as-msg"></div>
      <hr style="border-color:var(--line);margin:16px 0">
      <h3 style="color:var(--or)">👥 Gérer un abonnement manuellement</h3>
      <div id="subs-admin"></div>`;
    $("#as-save").addEventListener("click",async()=>{
      const prices={};
      document.querySelectorAll("[data-price-for]").forEach(inp=>prices[inp.dataset.priceFor]=parseInt(inp.value||0));
      const body={trial_days:parseInt($("#as-trial").value||3),currency:$("#as-currency").value,mpesa:$("#as-mpesa").value,orange:$("#as-orange").value,whatsapp:$("#as-whatsapp").value,subject_prices:prices};
      await fetchJSON(API+"/admin/settings",{method:"PUT",body:JSON.stringify(body)});
      $("#as-msg").innerHTML=`<div class="status-pill approved" style="margin-top:10px">✔ Réglages enregistrés</div>`; bootstrap();
    });
    loadAdminPayments();
    loadAdminSubs();
  }else if(tab==="upload"){
    box.innerHTML=`<h3 style="color:var(--or)">📁 Téléverser des fichiers (audio / vidéo / image)</h3>
      <p style="color:var(--mut);font-size:13px">Les fichiers sont stockés sur le serveur et servis à toutes les applications. Copiez l'URL générée dans une leçon (champ « URLs média »).</p>
      <div class="upload-zone" id="upzone">Cliquez ou déposez un fichier ici<br><small>MP3, MP4, WebM, PNG, JPG… (max 200 Mo)</small><input type="file" id="upfile"></div>
      <div class="uploaded-files" id="upfiles"></div>`;
    bindUpload(box);
  }else if(tab==="day"){
    box.innerHTML=`<label>Choisir la leçon du jour</label>
      <select id="dayselect">${state.lessons.map(l=>`<option value="${l.id}" ${state.leconDuJour&&state.leconDuJour.id===l.id?'selected':''}>${esc(l.title)}</option>`).join("")}</select>
      <button class="btn" id="daysave">💾 Enregistrer la leçon du jour</button>`;
    $("#daysave").addEventListener("click",async()=>{
      const id=$("#dayselect").value;
      await fetchJSON(API+"/admin/settings",{method:"PUT",body:JSON.stringify({lecon_du_jour:{id}})});
      toast("Leçon du jour mise à jour ✔"); bootstrap();
    });
  }else if(tab==="new"){
    box.innerHTML=newLessonForm(); bindLessonForm(box);
  }
}
function bindUpload(box){
  const zone=$("#upzone"); const inp=$("#upfile");
  zone.addEventListener("click",()=>inp.click());
  inp.addEventListener("change",async()=>{
    const file=inp.files[0]; if(!file) return;
    const fd=new FormData(); fd.append("file",file);
    try{
      const res=await fetch(API+"/admin/upload",{method:"POST",headers:{Authorization:"Bearer "+state.token},body:fd});
      const data=await res.json();
      if(!res.ok) throw new Error(data.error);
      const chip=el(`<span class="upfile">${esc(data.url)} <button data-copy="${esc(data.url)}">📋</button></span>`);
      chip.querySelector("[data-copy]").addEventListener("click",()=>{ navigator.clipboard&&navigator.clipboard.writeText(data.url); toast("URL copiée : "+data.url); });
      $("#upfiles").appendChild(chip);
      toast("✔ Fichier téléversé");
    }catch(e){ toast("Erreur : "+esc(e.message)); }
    inp.value="";
  });
  zone.addEventListener("dragover",e=>e.preventDefault());
  zone.addEventListener("drop",e=>{ e.preventDefault(); if(e.dataTransfer.files[0]){ inp.files=e.dataTransfer.files; inp.dispatchEvent(new Event("change")); } });
}
function newLessonForm(l={}){
  const subOpts=state.subjects.map(s=>`<option value="${s.id}" ${l.subject_id===s.id?'selected':''}>${s.emoji} ${esc(s.name)}</option>`).join("");
  return `
    <label>Matière</label><select id="nf-subject">${subOpts}</select>
    <div class="row"><div><label>Titre</label><input id="nf-title" value="${esc(l.title||"")}"></div>
    <div><label>Niveau</label><input id="nf-level" value="${esc(l.level||"Tous")}"></div></div>
    <div class="row"><div><label>Type (text/image/video/audio)</label><input id="nf-type" value="${esc(l.type||"text")}"></div>
    <div><label>Publiée</label><select id="nf-published"><option value="true" ${l.published!==false?'selected':''}>Oui</option><option value="false" ${l.published===false?'selected':''}>Non</option></select></div></div>
    <label>URLs média (séparées par des virgules) — ou utilisez l'onglet « 📁 Fichiers »</label>
    <input id="nf-media" value="${esc((l.media_urls||[]).join(","))}" placeholder="/static/uploads/xx.mp3, /static/img/xx.png">
    <label>Contenu — sections : heading | body (une section par ligne, séparées par &&)</label>
    <textarea id="nf-sections" placeholder="Objectif | Contenu du texte...&&Leçon du jour | Texte...">${esc((l.sections||[]).map(s=>s.heading+" | "+s.body).join("&&"))}</textarea>
    <label>Exercices — question | answer | options,séparées,par,virgule | solved(true/false) (un par ligne)</label>
    <textarea id="nf-exercises" placeholder="Complétez : ... | Bonne réponse | mauvaise1,mauvaise2 | true">${esc((l.exercises||[]).map(e=>[e.question,e.answer,(e.options||[]).join(","),e.solved?"true":"false"].join(" | ")).join("\n"))}</textarea>
    <label>Jeux liés (IDs, virgule)</label><input id="nf-games" value="${esc((l.games||[]).join(","))}">
    <button class="btn" id="nf-save">${l.id?"💾 Mettre à jour":"➕ Créer la leçon"}</button>
    <button class="btn ghost" id="nf-cancel">Annuler</button>`;
}
function bindLessonForm(box,lid){
  $("#nf-cancel").addEventListener("click",()=>{state.adminTab="lessons";render();});
  $("#nf-save").addEventListener("click",async()=>{
    const sections=($("#nf-sections").value||"").split("&&").filter(Boolean).map(x=>{const[h,...b]=x.split("|");return{heading:h.trim(),body:b.join("|").trim()};});
    const exercises=($("#nf-exercises").value||"").split("\n").filter(Boolean).map(x=>{const p=x.split("|").map(t=>t.trim());return{question:p[0],answer:p[1],options:(p[2]?p[2].split(",").map(t=>t.trim()):[p[1]]),solved:p[3]!=="false"};});
    const payload={subject_id:$("#nf-subject").value,title:$("#nf-title").value,level:$("#nf-level").value,type:$("#nf-type").value,published:$("#nf-published").value==="true",media_urls:($("#nf-media").value||"").split(",").map(t=>t.trim()).filter(Boolean),sections,exercises,games:($("#nf-games").value||"").split(",").map(t=>t.trim()).filter(Boolean)};
    try{
      if(lid){ await fetchJSON(API+"/admin/lessons/"+lid,{method:"PUT",body:JSON.stringify(payload)}); toast("Leçon mise à jour ✔"); }
      else{ await fetchJSON(API+"/admin/lessons",{method:"POST",body:JSON.stringify(payload)}); toast("Leçon créée ✔"); }
      state.adminTab="lessons"; bootstrap();
    }catch(e){ toast("Erreur : "+esc(e.message)); }
  });
}
function editLesson(id){
  const l=state.lessons.find(x=>x.id===id); if(!l) return;
  state.adminTab="new"; render();
  const box=$("#adbody"); if(box){ box.innerHTML=newLessonForm(l); bindLessonForm(box,l.id); }
}
async function delLesson(id){
  if(!confirm("Supprimer cette leçon ?")) return;
  await fetchJSON(API+"/admin/lessons/"+id,{method:"DELETE"}); toast("Leçon supprimée"); bootstrap();
}
async function loadAdminSubs(){
  const box=$("#subs-admin"); if(!box) return;
  try{
    const r=await fetchJSON(API+"/admin/subs");
    const ls=Object.entries(r.learners||{});
    const subOpts=state.subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("");
    box.innerHTML=ls.length?ls.map(([u,L])=>`
      <div class="pay-history"><div class="row" style="flex-wrap:wrap">
        <span><b>${esc(L.name)}</b> (@${esc(u)}) · ${L.access.status}</span>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:4px 0">
        <select class="subm-sub" data-user="${esc(u)}">${subOpts}</select>
        <select class="subm-months" data-user="${esc(u)}">${[1,2,3,4,5,6,12].map(m=>`<option value="${m}">${m} mois</option>`).join("")}</select>
        <button class="btn" data-addsub="${esc(u)}">+ Ajouter</button>
      </div></div>`).join(""):`<div class="empty">Aucun apprenant inscrit.</div>`;
    box.querySelectorAll("[data-addsub]").forEach(b=>b.addEventListener("click",async()=>{
      const u=b.dataset.addsub;
      const subj=$(`.subm-sub[data-user="${u}"]`).value; const months=$(`.subm-months[data-user="${u}"]`).value;
      await fetchJSON(API+"/admin/subs/add",{method:"POST",body:JSON.stringify({username:u,subject_id:subj,level:"*",months:parseInt(months)})});
      toast("Abonnement ajouté/étendu ✔"); loadAdminSubs();
    }));
  }catch(e){ box.innerHTML=`<div class="empty">Erreur : ${esc(e.message)}</div>`; }
}
async function loadAdminPayments(){
  const box=$("#pay-admin"); if(!box) return;
  try{
    const r=await fetchJSON(API+"/admin/payments");
    const pays=r.payments||[];
    const pending=pays.filter(p=>p.status==="pending");
    box.innerHTML=`<div style="color:var(--mut);font-size:13px;margin-bottom:8px">${pending.length} demande(s) en attente</div>`+
      (pays.length?pays.map(p=>`
        <div class="pay-history"><div class="row" style="flex-wrap:wrap">
          <span><b>${esc(p.name||p.username)}</b> (@${esc(p.username)})<br><small>${esc(p.method)} · ${esc(p.phone)} · Ref ${esc(p.txref)}</small></span>
          <span class="status-pill ${p.status}">${p.status==='pending'?'En attente':p.status==='approved'?'✅ Validé':'✘ Rejeté'}</span>
        </div>
        ${p.status==='pending'?`<div style="display:flex;gap:8px;margin:6px 0">
          <button class="btn" data-approve="${p.id}">✅ Valider (débloque l'apprenant)</button>
          <button class="btn danger" data-reject="${p.id}">✘ Rejeter</button>
        </div>`:""}
        </div>`).join(""):`<div class="empty">Aucune demande de paiement.</div>`);
    box.querySelectorAll("[data-approve]").forEach(b=>b.addEventListener("click",async()=>{
      await fetchJSON(API+"/admin/payments/"+b.dataset.approve,{method:"POST",body:JSON.stringify({action:"approve"})});
      toast("✅ Abonnement validé — apprenant débloqué"); loadAdminPayments();
    }));
    box.querySelectorAll("[data-reject]").forEach(b=>b.addEventListener("click",async()=>{
      await fetchJSON(API+"/admin/payments/"+b.dataset.reject,{method:"POST",body:JSON.stringify({action:"reject"})});
      toast("Paiement rejeté"); loadAdminPayments();
    }));
  }catch(e){ box.innerHTML=`<div class="empty">Erreur : ${esc(e.message)}</div>`; }
}
async function delGame(id){
  if(!confirm("Supprimer ce jeu ?")) return;
  await fetchJSON(API+"/admin/games/"+id,{method:"DELETE"}); toast("Jeu supprimé"); bootstrap();
}
function bindAdmin(app){
  app.querySelectorAll("[data-atab]").forEach(b=>b.addEventListener("click",()=>{state.adminTab=b.dataset.atab;render();}));
  const lg=$("#adlogin");
  if(lg) lg.addEventListener("click",async()=>{
    try{ const r=await fetchJSON(API+"/admin/login",{method:"POST",body:JSON.stringify({username:$("#aduser").value,password:$("#adpass").value})}); state.token=r.token;localStorage.setItem("cmg_token",r.token);toast("Connexion admin ✔");render(); }
    catch(e){ toast("Accès refusé : "+esc(e.message)); }
  });
  const lo=$("#adlogout");
  if(lo) lo.addEventListener("click",async()=>{ try{await fetchJSON(API+"/admin/logout",{method:"POST"});}catch(e){} state.token="";localStorage.removeItem("cmg_token");render(); });
  const ps=$("#psave");
  if(ps) ps.addEventListener("click",()=>saveLearnerName($("#pname").value).then(()=>toast("Nom enregistré ✔")));
}

// ---------- global game clicks ----------
document.addEventListener("click",(e)=>{
  const gb=e.target.closest("[data-game]");
  if(gb){ const g=state.games.find(x=>x.id===gb.dataset.game); if(!g)return;
    if(g.type==="quiz"){ render(); const app=$("#app"); app.innerHTML=quizHTML(g); bind(app); quizRunner(g); }
    else if(g.type==="memory"){ render(); const app=$("#app"); app.innerHTML=memoryHTML(g); bind(app); memoryRunner(g); }
    else { const app=$("#app"); app.innerHTML=gamePage(g.id); bind(app); }
  }
});

// ---------- SPLASH publicitaire ----------
function initSplash(){
  const splash=$("#splash"); const video=$("#splashVideo");
  if(!splash) return;
  let muted=true;
  const soundBtn=$("#splashSound"); const skipBtn=$("#splashSkip");
  soundBtn.addEventListener("click",()=>{ muted=!muted; video.muted=muted; soundBtn.textContent=muted?"🔇":"🔊"; });
  skipBtn.addEventListener("click",dismissSplash);
  video.addEventListener("ended",()=>{ video.currentTime=0; video.play().catch(()=>{}); });
  video.play().catch(()=>{});
  // force-skip after max duration (garde-fou)
  setTimeout(dismissSplash, 210000);
  // son activable dès le premier geste (règle auto-play)
  document.addEventListener("click",()=>{ if(video.muted){ video.muted=false; muted=false; soundBtn.textContent="🔊"; } },{once:true});
  function dismissSplash(){ splash.classList.add("hidden-splash"); video.pause(); }
}

// ---------- offline / install ----------
window.addEventListener("online",()=>{ $("#offline-banner").classList.add("hidden"); toast("🌍 Retour en ligne — contenu mis à jour."); bootstrap(); });
window.addEventListener("offline",()=>{ $("#offline-banner").classList.remove("hidden"); });

let deferredPrompt;
window.addEventListener("beforeinstallprompt",(e)=>{ e.preventDefault(); deferredPrompt=e; $("#installBtn").classList.remove("hidden"); });
$("#installBtn")?.addEventListener("click",async()=>{ if(deferredPrompt){ deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt=null; $("#installBtn").classList.add("hidden"); } else { toast("📲 Menu navigateur → « Ajouter à l'écran d'accueil »"); } });

// bouton compte + fermeture de modale
$("#accountBtn")?.addEventListener("click",openAccountModal);
$("#modal")?.addEventListener("click",(e)=>{ if(e.target.id==="modal") closeModal(); });
document.addEventListener("keydown",(e)=>{ if(e.key==="Escape") closeModal(); });

if("serviceWorker" in navigator){ navigator.serviceWorker.register("/sw.js").catch(()=>{}); }

bootstrap();
initSplash();
