/* =====================================================================
   Shalo Live — Confirmaciones de lectura, reacciones ❤️ y deseos 3D
   Se desactiva silenciosamente si Upstash Redis aún no está conectado.
   ===================================================================== */
(() => {
  const REACT_KEY = "shalo_reacted_v1";
  const page = document.body.dataset.shaloPage || window.location.pathname || "/";
  const label = document.body.dataset.shaloLabel || document.title || page;
  const wantReaction = document.body.dataset.shaloReaction === "true";
  const isPreview = new URLSearchParams(window.location.search).get("preview") === "1";

  function loadReacted() {
    try {
      const raw = localStorage.getItem(REACT_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveReacted(obj) {
    try {
      localStorage.setItem(REACT_KEY, JSON.stringify(obj));
    } catch (_) {}
  }

  async function postActivity(payload) {
    if (isPreview) return null;
    try {
      const res = await fetch("/api/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  function logOpen(targetPage, targetLabel) {
    const key = `shalo_seen_${targetPage}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch (_) {}
    postActivity({ type: "open", page: targetPage, label: targetLabel || targetPage });
  }

  function injectStyles() {
    if (document.getElementById("shalo-live-styles")) return;
    const style = document.createElement("style");
    style.id = "shalo-live-styles";
    style.textContent = `
      .shalo-react-fab {
        position: fixed;
        right: max(14px, env(safe-area-inset-right));
        top: max(14px, env(safe-area-inset-top));
        z-index: 60;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 8px 13px;
        border-radius: 999px;
        border: 1px solid rgba(255, 240, 232, 0.22);
        background: rgba(24, 9, 16, 0.68);
        backdrop-filter: blur(18px) saturate(170%);
        -webkit-backdrop-filter: blur(18px) saturate(170%);
        color: #f8eee6;
        font-family: 'Tenor Sans', sans-serif;
        font-size: 0.6rem;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        cursor: pointer;
        box-shadow: 0 10px 26px -10px rgba(0, 0, 0, 0.72);
        transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.2s ease, background 0.2s ease;
      }
      .shalo-react-inline {
        position: static;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 7px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 240, 232, 0.22);
        background: rgba(24, 9, 16, 0.64);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f8eee6;
        font-family: inherit;
        font-size: 11px;
        white-space: nowrap;
        cursor: pointer;
        transition: transform 0.22s ease, border-color 0.2s ease, background 0.2s ease;
      }
      .shalo-react-inline:hover,
      .shalo-react-fab:hover {
        transform: translateY(-1px);
        border-color: rgba(232, 201, 142, 0.6);
      }
      .shalo-react-inline:active,
      .shalo-react-fab:active { transform: scale(0.93); }
      .shalo-react-inline.is-active,
      .shalo-react-fab.is-active {
        border-color: rgba(227, 118, 148, 0.72);
        background: rgba(88, 24, 48, 0.8);
        color: #ffe8ee;
      }
      .shalo-wish-overlay {
        position: fixed;
        inset: 0;
        z-index: 98;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(8, 2, 5, 0.56);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.28s ease;
      }
      .shalo-wish-overlay.open { opacity: 1; pointer-events: auto; }
      .shalo-wish-card {
        width: min(380px, 100%);
        border-radius: 24px;
        border: 1px solid rgba(232, 201, 142, 0.34);
        background: rgba(24, 9, 16, 0.92);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.85);
        padding: 22px 20px 18px;
        color: #f8eee6;
        font-family: 'Cormorant Garamond', Georgia, serif;
        text-align: center;
      }
      .shalo-wish-card h3 {
        font-family: 'Playfair Display', Georgia, serif;
        font-size: 1.32rem;
        font-weight: 500;
        margin: 0 0 6px;
        color: #ffe8b8;
      }
      .shalo-wish-card p {
        margin: 0 0 14px;
        font-size: 1.02rem;
        color: rgba(248, 238, 230, 0.78);
        line-height: 1.38;
      }
      .shalo-wish-card textarea {
        width: 100%;
        min-height: 78px;
        border-radius: 14px;
        border: 1px solid rgba(255, 240, 232, 0.18);
        background: rgba(12, 4, 8, 0.7);
        color: #f8eee6;
        font-family: 'Cormorant Garamond', Georgia, serif;
        font-size: 1.05rem;
        padding: 10px 12px;
        resize: none;
        outline: none;
        margin-bottom: 12px;
      }
      .shalo-wish-card textarea:focus { border-color: rgba(232, 201, 142, 0.65); }
      .shalo-wish-actions {
        display: flex;
        gap: 8px;
        justify-content: center;
      }
      .shalo-wish-btn {
        border-radius: 999px;
        padding: 9px 16px;
        font-family: 'Tenor Sans', sans-serif;
        font-size: 0.58rem;
        letter-spacing: 0.15em;
        text-transform: uppercase;
        cursor: pointer;
        border: 1px solid rgba(232, 201, 142, 0.58);
        background: linear-gradient(135deg, rgba(232, 201, 142, 0.34), rgba(227, 166, 180, 0.24));
        color: #fffaf6;
      }
      .shalo-wish-btn.ghost {
        background: rgba(255, 255, 255, 0.05);
        border-color: rgba(255, 240, 232, 0.18);
        color: rgba(248, 238, 230, 0.76);
      }
    `;
    document.head.appendChild(style);
  }

  let redisAvailable = false;
  let canInteract = isPreview;
  let reactBtnMounted = false;

  async function resolveCanInteract() {
    if (isPreview) { canInteract = true; return true; }
    if (window.SHALO_USER && typeof window.SHALO_USER.canInteract === "boolean") {
      canInteract = window.SHALO_USER.canInteract;
      return canInteract;
    }
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      if (!res.ok) return false;
      const d = await res.json();
      canInteract = Boolean(d && d.canInteract);
      window.SHALO_CAN_INTERACT = canInteract;
      if (d && d.user) window.SHALO_USER = d.user;
      window.dispatchEvent(new CustomEvent("shalo-interact-ready", { detail: { canInteract, user: d && d.user } }));
      return canInteract;
    } catch (_) {
      return false;
    }
  }

  async function mountReactionPill() {
    if (!wantReaction || reactBtnMounted) return;
    const allowed = await resolveCanInteract();
    if (!allowed) return;
    try {
      const res = await fetch(`/api/activity?scope=public&page=${encodeURIComponent(page)}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.redisConfigured && !isPreview) return;
      redisAvailable = Boolean(data.redisConfigured);
      reactBtnMounted = true;

      injectStyles();
      const reactedMap = loadReacted();
      let isActive = Boolean(reactedMap[page]);
      let count = Number(data.reactionCount || 0);

      const slot = document.getElementById("shalo-react-slot");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = (slot ? "shalo-react-inline" : "shalo-react-fab") + (isActive ? " is-active" : "");
      btn.setAttribute("aria-pressed", String(isActive));
      btn.setAttribute("aria-label", "Marcar que te encantó");

      const updateBtn = () => {
        btn.classList.toggle("is-active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
        btn.textContent = count > 0 ? `${isActive ? "❤️" : "🤍"} ${count}` : (isActive ? "❤️" : "🤍 Me encantó");
      };
      updateBtn();

      btn.addEventListener("click", async () => {
        isActive = !isActive;
        count = Math.max(0, count + (isActive ? 1 : -1));
        reactedMap[page] = isActive;
        saveReacted(reactedMap);
        updateBtn();

        const resp = await postActivity({ type: "reaction", page, label, active: isActive });
        if (resp && typeof resp.reactionCount === "number") {
          count = resp.reactionCount;
          updateBtn();
        }
      });

      if (slot) slot.appendChild(btn);
      else document.body.appendChild(btn);
    } catch (_) {}
  }

  function openWishModal() {
    injectStyles();
    const existing = document.getElementById("shalo-wish-overlay");
    if (existing) existing.remove();

    const overlay = document.createElement("div");
    overlay.className = "shalo-wish-overlay";
    overlay.id = "shalo-wish-overlay";
    overlay.innerHTML = `
      <div class="shalo-wish-card" role="dialog" aria-modal="true">
        <h3>✨ Guarda tu deseo</h3>
        <p>Las dos linternas ya suben al cielo. Si quieres, escribe tu deseo aquí para guardarlo junto a Jose.</p>
        <textarea id="shalo-wish-text" maxlength="200" placeholder="Escribe tu deseo para el 2027… (opcional)"></textarea>
        <div class="shalo-wish-actions">
          <button class="shalo-wish-btn ghost" id="shalo-wish-skip" type="button">Solo mirar</button>
          <button class="shalo-wish-btn" id="shalo-wish-save" type="button">Guardar deseo</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add("open"));

    const close = () => {
      overlay.classList.remove("open");
      setTimeout(() => overlay.remove(), 260);
    };

    overlay.querySelector("#shalo-wish-skip").addEventListener("click", close);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector("#shalo-wish-save").addEventListener("click", async () => {
      const val = overlay.querySelector("#shalo-wish-text").value.trim();
      close();
      if (val) {
        await postActivity({
          type: "wish",
          page: "/proyectos-3d/linternas-salo/index.html",
          label: "Deseo 3D",
          text: val
        });
      }
    });
  }

  async function onWishLaunched() {
    const allowed = await resolveCanInteract();
    if (!allowed) return;
    // Registra inmediatamente el lanzamiento del deseo (sin bloquear la animación)
    const res = await postActivity({
      type: "wish",
      page: "/proyectos-3d/linternas-salo/index.html",
      label: "Lanzó un deseo en Noche de Linternas 3D"
    });
    if (res && res.redisConfigured) {
      redisAvailable = true;
      // Espera un momento para dejar disfrutar las linternas subiendo antes de ofrecer guardar el texto
      setTimeout(() => {
        if (!document.getElementById("shalo-wish-overlay")) openWishModal();
      }, 4200);
    }
  }

  window.ShaloLive = {
    logOpen,
    onWishLaunched,
    resolveCanInteract,
    canInteract: () => canInteract,
    isRedisAvailable: () => redisAvailable
  };

  function getTabSessionId() {
    const k = "shalo_presence_id";
    try {
      let id = sessionStorage.getItem(k);
      if (!id) {
        id = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        sessionStorage.setItem(k, id);
      }
      return id;
    } catch (_) {
      return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
  }

  function sendHeartbeat() {
    if (document.visibilityState === "hidden") return;
    postActivity({
      type: "heartbeat",
      sessionId: getTabSessionId(),
      page,
      label
    });
  }

  if (!isPreview) {
    logOpen(page, label);
    sendHeartbeat();
    setInterval(sendHeartbeat, 45000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") sendHeartbeat();
    });
  }
  resolveCanInteract();
  mountReactionPill();
})();
