const $ = (id) => document.getElementById(id);

const months = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];

function randId() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function escapeHtml(s) {
  return (s||"").replace(/[&<>"']/g, (c) => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[c]));
}

let sid = localStorage.getItem("retro_sid") || randId();
localStorage.setItem("retro_sid", sid);

let myName = localStorage.getItem("retro_name") || "";
let myCohort = localStorage.getItem("retro_cohort") || "";
let myTeam = localStorage.getItem("retro_team") || "";

let identified = false;

let presenterMode = (localStorage.getItem("retro_presenter") || "0") === "1";
const isPresenterPage = (document.body?.dataset?.presenter || "0") === "1";

let ws = null;
let state = null;

let sentTimeline = false;
let sentVeterans = false;
let sentRadar = false;
let sentTweetVote = false;

function setPresenter(on){
  presenterMode = !!on;
  localStorage.setItem("retro_presenter", presenterMode ? "1" : "0");
  document.body.classList.toggle("presenter", presenterMode);
  if ($("presenterToggle")) $("presenterToggle").checked = presenterMode;
}

function setPhaseUI(phaseId) {
  ["timeline","veterans_value","radar","future_tweet","menti_year"].forEach(v => {
    $("view_" + v).classList.add("hidden");
  });
  $("view_" + phaseId).classList.remove("hidden");
}

function connectWS() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/ws?sid=${encodeURIComponent(sid)}`);

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "state") {
      state = msg.data;
      render(state);
    }
  };

  ws.onclose = () => setTimeout(connectWS, 800);
}

function send(type, data) {
  if (isPresenterPage) return;
  if (!ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type, data }));
}

function updateJoinUI() {
  if (isPresenterPage) {
    $("joinCard").classList.add("hidden");
    $("stageCard").classList.remove("hidden");
    $("progressCard").classList.remove("hidden");
    return;
  }

  if (identified) {
    $("joinCard").classList.add("hidden");
    $("stageCard").classList.remove("hidden");
    $("progressCard").classList.remove("hidden");
  } else {
    $("joinCard").classList.remove("hidden");
    $("stageCard").classList.add("hidden");
    $("progressCard").classList.add("hidden");
  }
}

function renderProgress(s) {
  const total = (s.phases || []).length;
  const idx = (s.phase_index || 0) + 1;
  $("progressText").textContent = `${idx}/${total}`;

  const pct = total > 0 ? Math.round(((idx-1) / (total-1)) * 100) : 0;
  $("progressFill").style.width = `${pct}%`;

  const steps = (s.phases || []).map((p, i) => {
    const active = i === s.phase_index;
    const done = i < s.phase_index;
    return `<div class="step ${active ? "active" : ""} ${done ? "done" : ""}">
      <div class="dot"></div>
      <div class="label">${escapeHtml(p.name)}</div>
    </div>`;
  }).join("");
  $("progressSteps").innerHTML = steps;
}

function render(s) {
  $("phaseName").textContent = `Dinámica: ${s.phase.name}`;
  $("stageTitle").textContent = s.phase.name;

  const helpMap = {
    "timeline": "Quienes ingresaron en 2025 suman mes de ingreso + un momento 🟢 y 🔴 (anónimo).",
    "veterans_value": "Antes de 2025: qué aportaron las nuevas incorporaciones. Ingresé 2025: qué te aportó el equipo para integrarte.",
    "radar": "Votá 1–5 en cada eje. Verás el promedio en vivo.",
    "future_tweet": "Cada equipo escribe un tweet + hashtag. Luego votamos el hashtag ganador.",
    "menti_year": "Escribí palabras que representen el año del equipo. Se arma una nube en vivo."
  };
  $("stageHelp").textContent = helpMap[s.phase.id] || "";

  setPhaseUI(s.phase.id);
  renderProgress(s);

  if ($("timelineInputPanel") && $("timelineVeteranHint")) {
    const disableTimeline = (myCohort === "before_2025") || isPresenterPage || presenterMode;
    if (myCohort === "before_2025" && !isPresenterPage) {
      $("timelineVeteranHint").style.display = "block";
    } else {
      $("timelineVeteranHint").style.display = "none";
    }
    $("timelineInputPanel").style.display = disableTimeline ? "none" : "";
  }

  const board = $("timelineBoard");
  if (board) {
    board.innerHTML = "";
    for (let m=1; m<=12; m++){
      const col = document.createElement("div");
      col.className = "monthCol";
      col.innerHTML = `<div class="monthTitle">${months[m-1]}</div><div class="cards" id="m${m}"></div>`;
      board.appendChild(col);
    }
    (s.timeline.posts || []).forEach(p => {
      const wrap = $("m" + p.month);
      if (!wrap) return;
      const card = document.createElement("div");
      card.className = "postit";
      const g = (p.green || "").trim();
      const r = (p.red || "").trim();
      card.innerHTML = `
        ${g ? `<div class="g">🟢 ${escapeHtml(g)}</div>` : ""}
        ${r ? `<div class="r">🔴 ${escapeHtml(r)}</div>` : ""}
      `;
      wrap.appendChild(card);
    });
  }

  if ($("veteransPromptText")) {
    if (myCohort === "before_2025") {
      $("veteransPromptTitle").textContent = `Antes del 2025 — ${myTeam}`;
      $("veteransPromptText").textContent =
        "¿Qué aportaron las nuevas incorporaciones a tu equipo (o a vos) este año? (1 ejemplo concreto)";
      $("veteransText").placeholder = "Ej: trajeron foco, nuevas prácticas, aceleraron entregas, mejoraron X…";
    } else {
      $("veteransPromptTitle").textContent = `Ingresé en 2025 — ${myTeam}`;
      $("veteransPromptText").textContent =
        "¿Qué te aportó el equipo para integrarte/mejorar? (1 ejemplo concreto)";
      $("veteransText").placeholder = "Ej: pairing, onboarding, acompañamiento, feedback…";
    }

    const counts = s.veterans_value.counts || {};
    $("veteransCounts").textContent = `Antes 2025: ${counts.before_2025||0} • Ingresé 2025: ${counts.in_2025||0}`;

    const vb = $("veteransBoard");
    vb.innerHTML = "";
    (s.veterans_value.posts || []).forEach(p => {
      const c = document.createElement("div");
      c.className = "note";
      c.innerHTML = `<div class="noteText">${escapeHtml(p.text || "")}</div>`;
      vb.appendChild(c);
    });
  }

  if ($("radarForm")) {
    $("radarForm").innerHTML = "";
    (s.radar.axes || []).forEach(axis => {
      const row = document.createElement("div");
      row.className = "voteRow";
      row.innerHTML = `
        <div class="axis">${escapeHtml(axis)}</div>
        <div class="scale">
          ${[1,2,3,4,5].map(v => `
            <label class="chip">
              <input type="radio" name="${axis}" value="${v}">
              <span>${v}</span>
            </label>
          `).join("")}
        </div>
      `;
      $("radarForm").appendChild(row);
    });

    const avg = s.radar.averages || {};
    $("radarSummary").innerHTML = (s.radar.axes || []).map(axis => {
      const val = avg[axis] ?? 0;
      return `<div class="avgRow"><div>${escapeHtml(axis)}</div><div class="avgVal">${val}</div></div>`;
    }).join("");
  }

  if ($("tweetBoard")) {
    $("tweetTeamFixed").textContent = myTeam ? `Tu equipo: ${myTeam} (auto)` : "Tu equipo se define al ingresar.";

    const teams = s.future_tweet.teams || {};
    $("tweetBoard").innerHTML = Object.keys(teams).map(team => {
      const t = teams[team] || {};
      return `
        <div class="tweetCard">
          <div class="tweetTeam">${escapeHtml(team)}</div>
          <div class="tweetText">${escapeHtml(t.text || "—")}</div>
          <div class="tweetHash">${escapeHtml(t.hashtag || "—")}</div>
          <div class="tweetVotes">Votos: ${(s.future_tweet.votes||{})[team] || 0}</div>
        </div>
      `;
    }).join("");

    $("tweetVotePanel").innerHTML = Object.keys(teams).map(team => `
      <label class="chip big">
        <input type="radio" name="tweetVote" value="${team}">
        <span>${escapeHtml(team)}</span>
      </label>
    `).join("");

    const w = s.future_tweet.winner;
    $("tweetWinner").textContent = w ? `Ganador: ${w}` : "";
  }

  if ($("wordCloud")) {
    const words = s.menti_year.words || {};
    const entries = Object.entries(words).sort((a,b)=>b[1]-a[1]).slice(0, 70);

    if (entries.length === 0) {
      $("wordCloud").innerHTML = `<div class="muted">Todavía no hay palabras. Empezá escribiendo una ✨</div>`;
    } else {
      const max = entries[0][1];
      $("wordCloud").innerHTML = entries.map(([w, n]) => {
        const size = 12 + (30 * (n / max));
        const opacity = 0.55 + 0.45 * (n / max);
        return `<span class="cloudWord" style="font-size:${size}px;opacity:${opacity}">${escapeHtml(w)}</span>`;
      }).join(" ");
    }
  }
}

if (!isPresenterPage) {
  $("nameInput").value = myName;
  $("cohortSelect").value = myCohort;
  $("teamSelect").value = myTeam;

  $("joinBtn").onclick = () => {
    const v = $("nameInput").value.trim();
    const c = $("cohortSelect").value;
    const t = $("teamSelect").value;

    if (!v) { $("joinHint").textContent = "Ingresá un alias."; return; }
    if (!c) { $("joinHint").textContent = "Elegí antigüedad."; return; }
    if (!t) { $("joinHint").textContent = "Elegí tu equipo."; return; }

    myName = v;
    myCohort = c;
    myTeam = t;

    localStorage.setItem("retro_name", myName);
    localStorage.setItem("retro_cohort", myCohort);
    localStorage.setItem("retro_team", myTeam);

    identified = true;
    $("joinHint").textContent = "";
    updateJoinUI();

    send("identify", { cohort: myCohort, team: myTeam });
  };
}

updateJoinUI();
connectWS();

if (isPresenterPage) {
  setPresenter(true);
} else {
  setPresenter(presenterMode);
}

if ($("timelineSubmitBtn")) {
  $("timelineSubmitBtn").onclick = () => {
    if (myCohort !== "in_2025") return;
    if (sentTimeline) { $("timelineStatus").textContent = "Ya enviaste tu Post-it."; return; }

    const month = parseInt($("timelineMonth").value || "0", 10);
    const green = $("timelineGreen").value.trim();
    const red = $("timelineRed").value.trim();

    if (!month) { $("timelineStatus").textContent = "Elegí un mes."; return; }
    if (!green && !red) { $("timelineStatus").textContent = "Escribí al menos 🟢 o 🔴."; return; }

    send("timeline_submit", { month, green, red });
    sentTimeline = true;
    $("timelineStatus").textContent = "Enviado ✅ (anónimo).";
  };
}

if ($("veteransSubmitBtn")) {
  $("veteransSubmitBtn").onclick = () => {
    if (sentVeterans) { $("veteransStatus").textContent = "Ya enviaste tu respuesta."; return; }
    const text = ($("veteransText").value || "").trim();
    if (!text) { $("veteransStatus").textContent = "Escribí una respuesta."; return; }

    send("veterans_submit", { text });
    sentVeterans = true;
    $("veteransStatus").textContent = "Enviado ✅ (anónimo).";
  };
}

if ($("radarVoteBtn")) {
  $("radarVoteBtn").onclick = () => {
    if (sentRadar) { $("radarStatus").textContent = "Ya votaste."; return; }
    if (!state) return;

    const payload = {};
    let ok = true;
    (state.radar.axes || []).forEach(axis => {
      const el = document.querySelector(`input[name="${CSS.escape(axis)}"]:checked`);
      if (!el) ok = false;
      else payload[axis] = parseInt(el.value, 10);
    });

    if (!ok) { $("radarStatus").textContent = "Completá las 3 votaciones."; return; }

    send("radar_vote", payload);
    sentRadar = true;
    $("radarStatus").textContent = "Voto enviado ✅ (anónimo).";
  };
}

if ($("tweetSubmitBtn")) {
  $("tweetSubmitBtn").onclick = () => {
    const text = $("tweetText").value.trim();
    const hashtag = $("tweetHashtag").value.trim();

    if (!text) { $("tweetStatus").textContent = "Escribí el tweet."; return; }
    if (!hashtag || !hashtag.startsWith("#")) { $("tweetStatus").textContent = "Hashtag debe empezar con #."; return; }

    send("tweet_submit", { text, hashtag });
    $("tweetStatus").textContent = "Guardado ✅";
  };
}

if ($("tweetVoteBtn")) {
  $("tweetVoteBtn").onclick = () => {
    if (sentTweetVote) { $("tweetVoteStatus").textContent = "Ya votaste."; return; }
    const el = document.querySelector(`input[name="tweetVote"]:checked`);
    if (!el) { $("tweetVoteStatus").textContent = "Elegí un equipo."; return; }

    send("tweet_vote", { team: el.value });
    sentTweetVote = true;
    $("tweetVoteStatus").textContent = "Voto enviado ✅";
  };
}

if ($("yearSendBtn")) {
  $("yearSendBtn").onclick = () => {
    const word = ($("yearWord").value || "").trim();
    if (!word) return;
    send("year_word", { word });
    $("yearWord").value = "";
  };
}

$("downloadPdfBtn").onclick = () => window.open("/api/export/pdf", "_blank");

$("openFacilitatorBtn").onclick = () => $("facModal").classList.remove("hidden");
$("closeFacilitatorBtn").onclick = () => $("facModal").classList.add("hidden");

function setFacControls(enabled){
  $("prevBtn").disabled = !enabled;
  $("nextBtn").disabled = !enabled;
  $("resetBtn").disabled = !enabled;
}

setFacControls(false);

if ($("presenterToggle")) {
  $("presenterToggle").checked = presenterMode || isPresenterPage;
  $("presenterToggle").onchange = () => setPresenter($("presenterToggle").checked);
}

$("checkPinBtn").onclick = async () => {
  const pin = $("pinInput").value.trim();
  const res = await fetch("/api/facilitator/check", {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ pin })
  });
  const js = await res.json();
  if (js.ok) {
    $("facStatus").textContent = "PIN OK ✅";
    setFacControls(true);
  } else {
    $("facStatus").textContent = js.error || "PIN inválido";
    setFacControls(false);
  }
};

$("prevBtn").onclick = async () => {
  const pin = $("pinInput").value.trim();
  const res = await fetch("/api/facilitator/prev", {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ pin })
  });
  const js = await res.json();
  $("facStatus").textContent = js.ok ? "OK" : (js.error || "Error");
};

async function takeSnapshot(pin, phaseId) {
  const el = $("captureArea");
  const canvas = await html2canvas(el, { scale: 0.9, backgroundColor: "#061733" });
  const dataUrl = canvas.toDataURL("image/png", 0.92);
  await fetch("/api/snapshot", {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ pin, phase_id: phaseId, png_data_url: dataUrl })
  });
}

$("nextBtn").onclick = async () => {
  const pin = $("pinInput").value.trim();
  if (!state) return;

  try {
    $("facStatus").textContent = "Guardando foto…";
    await takeSnapshot(pin, state.phase.id);

    const res = await fetch("/api/facilitator/next", {
      method: "POST", headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ pin })
    });
    const js = await res.json();
    $("facStatus").textContent = js.ok ? "Listo ✅" : (js.error || "Error");
  } catch (e) {
    $("facStatus").textContent = "Error en snapshot o cambio de fase.";
  }
};

$("resetBtn").onclick = async () => {
  const pin = $("pinInput").value.trim();
  const ok = confirm("Esto borra TODO lo cargado. ¿Seguro?");
  if (!ok) return;

  const res = await fetch("/api/facilitator/reset", {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ pin })
  });
  const js = await res.json();
  $("facStatus").textContent = js.ok ? "Reseteado ✅" : (js.error || "Error");

  sentTimeline = false;
  sentVeterans = false;
  sentRadar = false;
  sentTweetVote = false;

  identified = false;
  updateJoinUI();
};
