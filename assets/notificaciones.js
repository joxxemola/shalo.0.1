/* =====================================================================
   Centro de Notificaciones + Web Push real (PWA) — Shalo
   Edita MANUAL_NOTIFICATIONS para añadir notas fijas cuando quieras.
   ===================================================================== */
(() => {
  const READ_KEY = "shalo_notif_read_v1";
  const GROUPS_KEY = "shalo_notif_groups_v1";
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
      id: "nota-feliz-2027",
      group: "mensajes",
      icon: "🎆",
      time: "Año Nuevo 2027",
      title: "¡Feliz 2027, mi Shalo!",
      body: "Que este año nos traiga salud, calma, risas y muchísimos sueños cumplidos juntos. Siempre a tu lado, Tu Spider-Man.",
      url: "/cartas/Feliz_Ano_2027.html",
      cta: "Volver a leer carta →"
    }
  ];

  // Estado
  let readSet = loadReadSet();
  let groupOpenState = loadGroupState();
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

  function loadGroupState() {
    const defaults = { desbloqueos: true, mensajes: true };
    try {
      const raw = localStorage.getItem(GROUPS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          desbloqueos: parsed.desbloqueos !== false,
          mensajes: parsed.mensajes !== false
        };
      }
    } catch (_) {}
    return defaults;
  }

  function saveGroupState() {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(groupOpenState));
    } catch (_) {}
  }

  function sortUnreadFirst(items) {
    const unread = [];
    const read = [];
    for (const item of items) {
      if (readSet.has(item.id)) read.push(item);
      else unread.push(item);
    }
    return [...unread, ...read];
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

    // Sorpresas 2027 (solo se muestran cuando llega la fecha exacta, sin spoilers)
    const valentinMs = new Date("2027-02-14T08:00:00-05:00").getTime();
    if (nowMs >= valentinMs) {
      list.unshift(
        {
          id: "unlock-san-valentin-carta-2027",
          group: "desbloqueos",
          icon: "💘",
          time: "San Valentín 2027",
          title: "Carta Feliz San Valentín",
          body: "Tienes un sobre lacrado esperando ser abierto, mi Shalo.",
          url: "/cartas/San_Valentin_2027.html",
          cta: "Abrir sobre →"
        },
        {
          id: "unlock-corazon-3d-2027",
          group: "desbloqueos",
          icon: "💓",
          time: "San Valentín 2027",
          title: "Corazón de Rosas 3D",
          body: "Un corazón latiendo hecho con «salo» y «love» ya está abierto para ti.",
          url: "/proyectos-3d/corazon-2027/index.html",
          cta: "Abrir experiencia →"
        }
      );
    }

    const mujerMs = new Date("2027-03-08T08:00:00-05:00").getTime();
    if (nowMs >= mujerMs) {
      list.unshift({
        id: "unlock-mujer-2027",
        group: "desbloqueos",
        icon: "🌸",
        time: "8 de marzo · 2027",
        title: "Invernadero del Día de la Mujer",
        body: "7 flores que iluminan el cielo hasta armar tu ramo ya florecieron.",
        url: "/flores/Dia_de_la_Mujer_2027.html",
        cta: "Abrir invernadero →"
      });
    }

    const cumple18Ms = new Date("2027-05-03T00:00:00-05:00").getTime();
    if (nowMs >= cumple18Ms) {
      list.unshift(
        { id: "unlock-cumple18-carta", group: "desbloqueos", icon: "🎂", time: "¡Tus 18 años!", title: "¡Felices 18, mi Shalo!", body: "Tu carta especial de mayoría de edad ya está abierta.", url: "/cartas/Cumpleanos_Salo_18.html", cta: "Abrir carta →" },
        { id: "unlock-cumple18-pastel", group: "desbloqueos", icon: "🕯️", time: "Cumple #18 · 3D", title: "Pastel 3D #18", body: "Apaga tus velas y pide tu deseo de tus 18.", url: "/proyectos-3d/cumple-18-salo/index.html", cta: "Soplar velas →" }
      );
    }

    const noviaMs = new Date("2027-08-01T08:00:00-05:00").getTime();
    if (nowMs >= noviaMs) {
      list.unshift(
        { id: "unlock-novia-2027", group: "desbloqueos", icon: "💐", time: "Día de la Novia", title: "Carta Día de la Novia 2027", body: "Un mensaje especial para mi persona favorita.", url: "/cartas/Dia_de_la_Novia_2027.html", cta: "Leer carta →" },
        { id: "unlock-trivia-2027", group: "desbloqueos", icon: "🎮", time: "Juego nuevo", title: "Trivia: ¿Cuánto sabes de nosotros?", body: "10 preguntas dulces para celebrar hoy.", url: "/juegos/Trivia_Shalo_2027.html", cta: "Jugar ahora →" }
      );
    }

    const anivMs = new Date("2027-08-15T08:00:00-05:00").getTime();
    if (nowMs >= anivMs) {
      list.unshift(
        { id: "unlock-aniv-2027", group: "desbloqueos", icon: "🥂", time: "Aniversario 2027", title: "Carta Aniversario 2027", body: "Nuestra línea del tiempo orbitando juntos.", url: "/cartas/Aniversario_2027.html", cta: "Leer carta →" },
        { id: "unlock-aniv-3d-2027", group: "desbloqueos", icon: "🌌", time: "Aniversario · 3D", title: "Universo de Recuerdos 3D", body: "Una galaxia hecha con «salo» y «love».", url: "/proyectos-3d/aniversario-2027/index.html", cta: "Entrar →" }
      );
    }

    const aymMs = new Date("2027-09-18T08:00:00-05:00").getTime();
    if (nowMs >= aymMs) {
      list.unshift({ id: "unlock-aym-2027", group: "desbloqueos", icon: "🎙️", time: "Amor y Amistad", title: "Sobres «Ábrela cuando…»", body: "4 sobres sellados con notas y audios de voz esperando por ti.", url: "/cartas/Amor_y_Amistad_2027.html", cta: "Abrir sobres →" });
    }

    const amarillasMs = new Date("2027-09-21T08:00:00-05:00").getTime();
    if (nowMs >= amarillasMs) {
      list.unshift({ id: "unlock-amarillas-2027", group: "desbloqueos", icon: "🌻", time: "21 de septiembre", title: "Girasoles Dorados 2027", body: "7 girasoles que siguen tu mano hoy.", url: "/flores/Flores_Amarillas_2027.html", cta: "Abrir girasoles →" });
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
    const uName = window.SHALO_USER && window.SHALO_USER.name
      ? String(window.SHALO_USER.name).trim().split(/\s+/)[0]
      : "";
    const manuals = MANUAL_NOTIFICATIONS.map(m => {
      if (m.id === "nota-bienvenida-2026" && uName) {
        return {
          ...m,
          title: `Bienvenida, ${uName}`,
          body: `Cada carta, flor y escena la hice pensando en ti, ${uName}. Activa los avisos para no perderte ninguna sorpresa.`
        };
      }
      return m;
    });
    return [...remote, ...autos, ...manuals];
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

  function renderGroupHtml(key, label, items) {
    if (!items.length) return "";
    const sorted = sortUnreadFirst(items);
    const unreadCount = sorted.filter(i => !readSet.has(i.id)).length;
    const isOpen = groupOpenState[key] !== false;
    const countLabel = unreadCount > 0
      ? (unreadCount === 1 ? "1 nueva" : `${unreadCount} nuevas`)
      : String(sorted.length);
    const bodyId = `notif-group-${key}`;

    return `
      <div class="notif-group${isOpen ? " is-open" : ""}" data-group="${escapeHtml(key)}">
        <button class="notif-group-toggle" type="button" aria-expanded="${isOpen}" aria-controls="${escapeHtml(bodyId)}">
          <span class="notif-group-left">
            <span class="notif-group-label">${escapeHtml(label)}</span>
            <span class="notif-group-count${unreadCount > 0 ? " has-unread" : ""}">${escapeHtml(countLabel)}</span>
          </span>
          <svg class="notif-group-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <div class="notif-group-body" id="${escapeHtml(bodyId)}">
          <div class="notif-group-inner">
            ${sorted.map(renderItemHtml).join("")}
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    const all = getAllNotifications();
    const groups = [
      { key: "desbloqueos", label: "Sorpresas y desbloqueos", items: all.filter(i => i.group === "desbloqueos") },
      { key: "mensajes", label: "Mensajes y notas", items: all.filter(i => i.group === "mensajes") }
    ].filter(g => g.items.length > 0);

    // Pone primero el grupo que tenga notificaciones sin leer
    groups.sort((a, b) => {
      const aUnread = a.items.some(i => !readSet.has(i.id)) ? 0 : 1;
      const bUnread = b.items.some(i => !readSet.has(i.id)) ? 0 : 1;
      return aUnread - bUnread;
    });

    let html = renderPushCardHtml();
    if (groups.length) {
      html += groups.map(g => renderGroupHtml(g.key, g.label, g.items)).join("");
    } else {
      html += `<div class="notif-empty">Todo está al día ✨</div>`;
    }

    const prevScrollTop = scrollEl.scrollTop;
    scrollEl.innerHTML = html;
    scrollEl.scrollTop = prevScrollTop;

    const subBtn = scrollEl.querySelector("#notif-sub-btn");
    if (subBtn) subBtn.addEventListener("click", subscribeToPush);

    const unsubBtn = scrollEl.querySelector("#notif-unsub-btn");
    if (unsubBtn) unsubBtn.addEventListener("click", unsubscribeFromPush);

    scrollEl.querySelectorAll(".notif-group-toggle").forEach(btn => {
      btn.addEventListener("click", () => {
        const groupEl = btn.closest(".notif-group");
        if (!groupEl) return;
        const key = groupEl.dataset.group;
        const nextOpen = !groupEl.classList.contains("is-open");
        groupEl.classList.toggle("is-open", nextOpen);
        btn.setAttribute("aria-expanded", String(nextOpen));
        groupOpenState[key] = nextOpen;
        saveGroupState();
      });
    });

    scrollEl.querySelectorAll(".notif-item").forEach(el => {
      el.addEventListener("click", (e) => {
        const id = el.dataset.id;
        const clickedLink = Boolean(e.target.closest("a.notif-item-cta"));
        if (id && !readSet.has(id)) {
          readSet.add(id);
          saveReadSet();
          if (clickedLink) {
            el.classList.remove("is-unread");
            updateBadge();
            return;
          }
          render();
          return;
        }
        if (clickedLink) return;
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
  window.addEventListener("shalo-user-ready", () => render());
  render();
  initPush();
  loadRemoteFeed();
  setInterval(updateBadge, 60000);
})();
