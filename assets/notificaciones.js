/* =====================================================================
   Centro de Notificaciones + Web Push real (PWA) — Shalo
   Edita MANUAL_NOTIFICATIONS para añadir notas fijas cuando quieras.
   ===================================================================== */
(() => {
  const READ_KEY = "shalo_notif_read_v1";
  const DEC31_UNLOCK = new Date("2026-12-31T22:00:00-05:00");
  const isAboveDock = document.body.dataset.notifDock === "true";

  // Notas fijas editables desde un solo lugar
  const MANUAL_NOTIFICATIONS = [
    {
      id: "nota-bienvenida-2026",
      group: "mensajes",
      icon: "🌹",
      time: "De Jose",
      title: "Bienvenida a tu rincón",
      body: "Cada carta, flor y escena la hice pensando en ti, mi Shalo. Activa los avisos para no perderte ninguna sorpresa.",
      url: "/index.html",
      cta: "Explorar inicio →"
    },
    {
      id: "nota-dia-31-especial",
      group: "mensajes",
      icon: "📸",
      time: "Especial del 31",
      title: "Una sorpresa muy bonita te espera",
      body: "El 31 de diciembre a las 10:00 PM se abre el Día 31 del calendario con una foto muy especial, tu carta y Noche de Linternas 3D.",
      url: null,
      cta: null
    }
  ];

  // Estado
  let readSet = loadReadSet();
  let remoteMessages = [];
  let pushState = {
    supported: false,
    isIOS: false,
    isStandalone: false,
    configured: false,
    storageConfigured: false,
    publicKey: null,
    permission: "default",
    subscribed: false,
    busy: false,
    error: ""
  };
  let swRegistration = null;

  function loadReadSet() {
    try {
      const raw = localStorage.getItem(READ_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveReadSet() {
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...readSet].slice(-200)));
    } catch (_) {}
  }

  function formatCountdown(ms) {
    const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    parts.push(`${mins}m`);
    return parts.join(" ");
  }

  function formatRelativeDate(iso) {
    if (!iso) return "Reciente";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "Reciente";
    const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return "Ahora mismo";
    if (diffMin < 60) return `Hace ${diffMin} min`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `Hace ${diffH} h`;
    return d.toLocaleDateString("es-CO", { day: "numeric", month: "short" });
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) {
      out[i] = rawData.charCodeAt(i);
    }
    return out;
  }

  function detectDevice() {
    const ua = navigator.userAgent || "";
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    pushState.isIOS = isIOS;
    pushState.isStandalone = isStandalone;
    pushState.supported = supported;
    pushState.permission = "Notification" in window ? Notification.permission : "unsupported";
  }

  function buildAutomaticNotifications() {
    const list = [];
    const nowMs = Date.now();
    const unlockMs = DEC31_UNLOCK.getTime();
    const dec31Open = nowMs >= unlockMs;

    if (dec31Open) {
      list.push(
        {
          id: "unlock-linternas-2026-open",
          group: "desbloqueos",
          icon: "🏮",
          time: "¡Ya disponible!",
          title: "Noche de Linternas 3D abierta",
          body: "Ya puedes entrar y lanzar tus dos deseos para el 2027.",
          url: "/proyectos-3d/linternas-salo/index.html",
          cta: "Abrir experiencia →"
        },
        {
          id: "unlock-carta-2027-open",
          group: "desbloqueos",
          icon: "🎆",
          time: "¡Ya disponible!",
          title: "Feliz Año Nuevo 2027",
          body: "Tu carta especial de fin de año ya está lista para leer.",
          url: "/cartas/Feliz_Ano_2027.html",
          cta: "Leer carta →"
        },
        {
          id: "unlock-dia-31-open",
          group: "desbloqueos",
          icon: "🎄",
          time: "Día 31 abierto",
          title: "Última casilla del calendario",
          body: "Ya se desbloqueó el Día 31 con tu foto collage y tu mensaje final.",
          url: "/calendario-adviento/index.html",
          cta: "Abrir calendario →"
        }
      );
    } else {
      const remaining = formatCountdown(unlockMs - nowMs);
      list.push(
        {
          id: "countdown-linternas-2026",
          group: "desbloqueos",
          icon: "🔒",
          time: `Faltan ${remaining}`,
          title: "Noche de Linternas 3D",
          body: "Se desbloquea el 31 de diciembre a las 10:00 PM (hora Colombia).",
          url: null,
          cta: null
        },
        {
          id: "countdown-carta-2027",
          group: "desbloqueos",
          icon: "💌",
          time: "31 dic · 10:00 PM",
          title: "Carta Feliz Año Nuevo 2027",
          body: "Tu carta especial de fin de año se abrirá automáticamente el 31 de diciembre a las 10:00 PM.",
          url: null,
          cta: null
        },
        {
          id: "countdown-dia-31",
          group: "desbloqueos",
          icon: "🎄",
          time: "31 dic · 10:00 PM",
          title: "Día 31 · Calendario de Adviento",
          body: "La última casilla con foto y sorpresa doble se desbloquea el 31 dic a las 10:00 PM.",
          url: null,
          cta: null
        }
      );
    }

    // Día actual del Calendario de Adviento en diciembre (1–30)
    const now = new Date();
    if (now.getFullYear() === 2026 && now.getMonth() === 11) {
      const d = now.getDate();
      if (d >= 1 && d <= 30) {
        list.unshift({
          id: `cal-hoy-2026-12-${String(d).padStart(2, "0")}`,
          group: "desbloqueos",
          icon: "✨",
          time: "Hoy",
          title: `Día ${d} disponible en tu calendario`,
          body: "Ya puedes abrir la sorpresa de hoy y seguir sumando recuerdos.",
          url: "/calendario-adviento/index.html",
          cta: "Abrir calendario →"
        });
      }
    }

    return list;
  }

  function getAllNotifications() {
    const remote = remoteMessages.map(m => ({
      id: m.id,
      group: "mensajes",
      icon: m.icon || "💌",
      time: formatRelativeDate(m.createdAt),
      title: m.title,
      body: m.body,
      url: m.url && m.url.startsWith("/") ? m.url : null,
      cta: m.cta || (m.url && m.url !== "/" ? "Abrir →" : null)
    }));
    const autos = buildAutomaticNotifications();
    return [...remote, ...autos, ...MANUAL_NOTIFICATIONS];
  }

  // Construcción del DOM (reemplaza el antiguo botón de Brisa)
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "notif-fab" + (isAboveDock ? " above-dock" : "");
  fab.id = "notif-btn";
  fab.setAttribute("aria-label", "Abrir notificaciones");
  fab.setAttribute("aria-expanded", "false");
  fab.setAttribute("aria-controls", "notif-panel");
  fab.innerHTML = `
    <svg class="notif-bell-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
      <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
    </svg>
    <span class="notif-fab-label">Avisos</span>
    <span class="notif-badge" id="notif-badge" hidden>0</span>
  `;

  const backdrop = document.createElement("div");
  backdrop.className = "notif-backdrop";
  backdrop.id = "notif-backdrop";

  const panel = document.createElement("aside");
  panel.className = "notif-panel";
  panel.id = "notif-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-label", "Centro de notificaciones");
  panel.innerHTML = `
    <div class="notif-header">
      <h2 class="notif-header-title">Notificaciones</h2>
      <div class="notif-header-actions">
        <button class="notif-mark-read" id="notif-mark-read" type="button">Marcar todo</button>
        <button class="notif-close" id="notif-close" type="button" aria-label="Cerrar notificaciones">×</button>
      </div>
    </div>
    <div class="notif-scroll" id="notif-scroll"></div>
  `;

  document.body.appendChild(fab);
  document.body.appendChild(backdrop);
  document.body.appendChild(panel);

  const badgeEl = fab.querySelector("#notif-badge");
  const markReadBtn = panel.querySelector("#notif-mark-read");
  const closeBtn = panel.querySelector("#notif-close");
  const scrollEl = panel.querySelector("#notif-scroll");

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderPushCardHtml() {
    if (pushState.isIOS && !pushState.isStandalone) {
      return `
        <div class="notif-push-card">
          <div class="notif-push-top">
            <div class="notif-push-icon" aria-hidden="true">📲</div>
            <div>
              <div class="notif-push-title">Activa avisos en tu iPhone</div>
              <div class="notif-push-desc">
                Toca <strong>Compartir</strong> y elige <strong>«Agregar a pantalla de inicio»</strong>. Luego ábrela desde el ícono <strong>Shalo</strong> para recibir notificaciones reales.
              </div>
            </div>
          </div>
        </div>
      `;
    }

    if (!pushState.supported) {
      return `
        <div class="notif-push-card">
          <div class="notif-push-top">
            <div class="notif-push-icon" aria-hidden="true">🔔</div>
            <div>
              <div class="notif-push-title">Avisos en la página</div>
              <div class="notif-push-desc">Este navegador no soporta alertas push en segundo plano, pero aquí siempre verás tus sorpresas y mensajes.</div>
            </div>
          </div>
        </div>
      `;
    }

    if (pushState.subscribed) {
      return `
        <div class="notif-push-card">
          <div class="notif-push-top">
            <div class="notif-push-icon" aria-hidden="true">✨</div>
            <div>
              <div class="notif-push-title">Notificaciones activas</div>
              <div class="notif-push-desc">Recibirás avisos reales en este dispositivo cuando haya nuevas sorpresas o mensajes de Jose.</div>
            </div>
          </div>
          <div class="notif-push-actions">
            <span class="notif-push-status">● Conectado</span>
            <button class="notif-push-link" id="notif-unsub-btn" type="button" ${pushState.busy ? "disabled" : ""}>Desactivar</button>
          </div>
        </div>
      `;
    }

    if (pushState.permission === "denied") {
      return `
        <div class="notif-push-card">
          <div class="notif-push-top">
            <div class="notif-push-icon" aria-hidden="true">🔕</div>
            <div>
              <div class="notif-push-title">Avisos bloqueados</div>
              <div class="notif-push-desc">Para recibir notificaciones reales, permítelas en los ajustes de tu navegador o del celular.</div>
            </div>
          </div>
        </div>
      `;
    }

    if (!pushState.configured || !pushState.storageConfigured) {
      return `
        <div class="notif-push-card">
          <div class="notif-push-top">
            <div class="notif-push-icon" aria-hidden="true">🔔</div>
            <div>
              <div class="notif-push-title">Avisos en segundo plano</div>
              <div class="notif-push-desc">El envío push real se está terminando de activar. Mientras tanto, aquí tienes todos tus avisos y cuentas regresivas.</div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="notif-push-card">
        <div class="notif-push-top">
          <div class="notif-push-icon" aria-hidden="true">🔔</div>
          <div>
            <div class="notif-push-title">Recibe avisos en tu celular</div>
            <div class="notif-push-desc">Te avisaremos cuando se desbloqueen sorpresas o Jose te deje un mensaje nuevo.${pushState.error ? `<br/><strong>${escapeHtml(pushState.error)}</strong>` : ""}</div>
          </div>
        </div>
        <div class="notif-push-actions">
          <button class="notif-push-btn" id="notif-sub-btn" type="button" ${pushState.busy ? "disabled" : ""}>
            ${pushState.busy ? "Activando…" : "Activar notificaciones"}
          </button>
        </div>
      </div>
    `;
  }

  function renderItemHtml(item) {
    const unread = !readSet.has(item.id);
    const ctaHtml = item.url && item.cta
      ? `<a class="notif-item-cta" href="${escapeHtml(item.url)}" data-read-id="${escapeHtml(item.id)}">${escapeHtml(item.cta)}</a>`
      : "";
    return `
      <div class="notif-item${unread ? " is-unread" : ""}" data-id="${escapeHtml(item.id)}">
        <span class="notif-item-dot" aria-hidden="true"></span>
        <div class="notif-item-icon" aria-hidden="true">${escapeHtml(item.icon)}</div>
        <div class="notif-item-body">
          <div class="notif-item-meta">
            <span class="notif-item-time">${escapeHtml(item.time)}</span>
          </div>
          <div class="notif-item-title">${escapeHtml(item.title)}</div>
          <div class="notif-item-text">${escapeHtml(item.body)}</div>
          ${ctaHtml}
        </div>
      </div>
    `;
  }

  function updateBadge() {
    const all = getAllNotifications();
    const unreadCount = all.filter(item => !readSet.has(item.id)).length;
    if (unreadCount > 0) {
      badgeEl.textContent = unreadCount > 9 ? "9+" : String(unreadCount);
      badgeEl.hidden = false;
      fab.classList.add("has-unread");
    } else {
      badgeEl.hidden = true;
      fab.classList.remove("has-unread");
    }
    markReadBtn.hidden = unreadCount === 0;
  }

  function render() {
    const all = getAllNotifications();
    const mensajes = all.filter(i => i.group === "mensajes");
    const desbloqueos = all.filter(i => i.group === "desbloqueos");

    let html = renderPushCardHtml();
    if (desbloqueos.length) {
      html += `<div class="notif-group-label">Sorpresas y desbloqueos</div>`;
      html += desbloqueos.map(renderItemHtml).join("");
    }
    if (mensajes.length) {
      html += `<div class="notif-group-label">Mensajes y notas</div>`;
      html += mensajes.map(renderItemHtml).join("");
    }
    if (!desbloqueos.length && !mensajes.length) {
      html += `<div class="notif-empty">Todo está al día ✨</div>`;
    }

    scrollEl.innerHTML = html;

    const subBtn = scrollEl.querySelector("#notif-sub-btn");
    if (subBtn) subBtn.addEventListener("click", subscribeToPush);

    const unsubBtn = scrollEl.querySelector("#notif-unsub-btn");
    if (unsubBtn) unsubBtn.addEventListener("click", unsubscribeFromPush);

    scrollEl.querySelectorAll(".notif-item").forEach(el => {
      el.addEventListener("click", (e) => {
        const id = el.dataset.id;
        if (id && !readSet.has(id)) {
          readSet.add(id);
          saveReadSet();
          el.classList.remove("is-unread");
          updateBadge();
        }
        if (e.target.closest("a.notif-item-cta")) {
          // Deja navegar normalmente
          return;
        }
      });
    });

    updateBadge();
  }

  function openPanel() {
    panel.classList.add("open");
    backdrop.classList.add("open");
    fab.setAttribute("aria-expanded", "true");
    render();
    loadRemoteFeed();
  }

  function closePanel() {
    panel.classList.remove("open");
    backdrop.classList.remove("open");
    fab.setAttribute("aria-expanded", "false");
  }

  fab.addEventListener("click", () => {
    if (panel.classList.contains("open")) closePanel();
    else openPanel();
  });

  closeBtn.addEventListener("click", closePanel);
  backdrop.addEventListener("click", closePanel);

  markReadBtn.addEventListener("click", () => {
    getAllNotifications().forEach(item => readSet.add(item.id));
    saveReadSet();
    render();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("open")) {
      closePanel();
    }
  });

  async function initPush() {
    detectDevice();
    try {
      const cfgRes = await fetch("/api/push-config", { cache: "no-store" });
      if (cfgRes.ok) {
        const cfg = await cfgRes.json();
        pushState.configured = Boolean(cfg.configured);
        pushState.storageConfigured = Boolean(cfg.storageConfigured);
        pushState.publicKey = cfg.publicKey || null;
      }
    } catch (_) {}

    if (pushState.supported) {
      try {
        swRegistration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        const existingSub = await swRegistration.pushManager.getSubscription();
        pushState.subscribed = Boolean(existingSub);
      } catch (_) {}
    }

    render();
  }

  async function loadRemoteFeed() {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.messages)) {
        remoteMessages = data.messages;
        render();
      }
    } catch (_) {}
  }

  async function subscribeToPush() {
    pushState.busy = true;
    pushState.error = "";
    render();

    try {
      const perm = await Notification.requestPermission();
      pushState.permission = perm;
      if (perm !== "granted") {
        pushState.busy = false;
        render();
        return;
      }

      if (!swRegistration) {
        swRegistration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      }
      await navigator.serviceWorker.ready;

      const subscription = await swRegistration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushState.publicKey)
      });

      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription })
      });

      if (!res.ok) {
        throw new Error("No se pudo guardar la suscripción.");
      }

      pushState.subscribed = true;
    } catch (err) {
      pushState.error = "Intenta de nuevo en un momento.";
    } finally {
      pushState.busy = false;
      render();
    }
  }

  async function unsubscribeFromPush() {
    pushState.busy = true;
    render();
    try {
      if (swRegistration) {
        const sub = await swRegistration.pushManager.getSubscription();
        if (sub) {
          const endpoint = sub.endpoint;
          await sub.unsubscribe();
          await fetch("/api/subscribe", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint })
          }).catch(() => {});
        }
      }
      pushState.subscribed = false;
    } catch (_) {
    } finally {
      pushState.busy = false;
      render();
    }
  }

  // Inicializa al cargar
  render();
  initPush();
  loadRemoteFeed();
  setInterval(updateBadge, 60000);
})();
