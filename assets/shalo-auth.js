/* =====================================================================
   Inicio de sesión opcional / activable con código por correo (Gmail SMTP)
   + Personalización de bienvenida con el nombre del usuario
   ===================================================================== */
(() => {
  const previewMode = new URLSearchParams(window.location.search).get("login") === "1";
  let pendingEmail = "";
  let pendingName = "";

  function firstName(full) {
    return String(full || "").trim().split(/\s+/)[0] || "";
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function personalizePage(user) {
    if (!user || !user.name) return;
    window.SHALO_USER = user;
    window.SHALO_CAN_INTERACT = Boolean(user.canInteract);
    const fname = firstName(user.name);

    const eyebrow = document.querySelector("header .eyebrow");
    if (eyebrow) {
      eyebrow.textContent = `✦ Bienvenida, ${fname}`;
    }

    const subtitle = document.querySelector("header .subtitle");
    if (subtitle) {
      subtitle.textContent = `Cada carta, cada flor y cada escena hecha con cariño para que la abras cuando quieras, ${fname}.`;
    }

    // Discreet profile pill at top-left
    const existing = document.getElementById("shalo-user-pill");
    if (existing) existing.remove();

    const pill = document.createElement("div");
    pill.className = "shalo-user-pill";
    pill.id = "shalo-user-pill";
    pill.innerHTML = `<span class="u-name">✦ ${escapeHtml(fname)}</span><button type="button" id="shalo-logout-btn">Salir</button>`;
    document.body.appendChild(pill);
    document.body.classList.add("has-user-pill");

    pill.querySelector("#shalo-logout-btn").addEventListener("click", async () => {
      try {
        await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "logout" })
        });
      } catch (_) {}
      window.location.href = "/index.html";
    });

    // Notify notifications widget if already mounted
    window.dispatchEvent(new CustomEvent("shalo-user-ready", { detail: user }));
  }

  function openLoginOverlay({ dismissible = false, mailConfigured = true } = {}) {
    if (document.getElementById("shalo-auth-overlay")) return;

    const overlay = document.createElement("div");
    overlay.className = "shalo-auth-overlay";
    overlay.id = "shalo-auth-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Iniciar sesión en Shalo");
    overlay.innerHTML = `
      <div class="shalo-auth-card">
        <button class="shalo-auth-close" id="auth-close" type="button" aria-label="Cerrar" ${dismissible ? "" : "hidden"}>×</button>
        <span class="shalo-auth-eyebrow">✦ Acceso personal</span>
        <h2 class="shalo-auth-title">Shalo</h2>
        <p class="shalo-auth-sub" id="auth-sub">Ingresa tu nombre y correo para recibir un código de acceso y personalizar tu bienvenida.</p>

        <form class="shalo-auth-form" id="auth-step-1">
          <label class="shalo-auth-label" for="auth-name">Tu nombre</label>
          <input class="shalo-auth-input" id="auth-name" type="text" maxlength="50" placeholder="Ej: Salomé" required autocomplete="name" />

          <label class="shalo-auth-label" for="auth-email">Tu correo electrónico</label>
          <input class="shalo-auth-input" id="auth-email" type="email" maxlength="160" placeholder="tucorreo@ejemplo.com" required autocomplete="email" />

          <button class="shalo-auth-btn" id="auth-send-btn" type="submit">Enviar código</button>
        </form>

        <form class="shalo-auth-form" id="auth-step-2" hidden>
          <label class="shalo-auth-label" for="auth-code">Código de 6 dígitos</label>
          <input class="shalo-auth-input code-input" id="auth-code" type="text" inputmode="numeric" maxlength="6" placeholder="000000" required autocomplete="one-time-code" />

          <button class="shalo-auth-btn" id="auth-verify-btn" type="submit">Verificar y entrar</button>
          <button class="shalo-auth-link" id="auth-back-btn" type="button">← Cambiar correo o reenviar</button>
        </form>

        <div class="shalo-auth-msg" id="auth-msg" role="status" aria-live="polite">
          ${mailConfigured ? "" : "El correo de verificación aún se está terminando de configurar."}
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    if (!dismissible) document.body.style.overflow = "hidden";
    requestAnimationFrame(() => overlay.classList.add("open"));

    const closeBtn = overlay.querySelector("#auth-close");
    const step1 = overlay.querySelector("#auth-step-1");
    const step2 = overlay.querySelector("#auth-step-2");
    const nameInput = overlay.querySelector("#auth-name");
    const emailInput = overlay.querySelector("#auth-email");
    const codeInput = overlay.querySelector("#auth-code");
    const sendBtn = overlay.querySelector("#auth-send-btn");
    const verifyBtn = overlay.querySelector("#auth-verify-btn");
    const backBtn = overlay.querySelector("#auth-back-btn");
    const msgEl = overlay.querySelector("#auth-msg");
    const subEl = overlay.querySelector("#auth-sub");

    const closeOverlay = () => {
      overlay.classList.remove("open");
      document.body.style.overflow = "";
      setTimeout(() => overlay.remove(), 320);
    };

    if (dismissible) {
      closeBtn.addEventListener("click", closeOverlay);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeOverlay();
      });
    }

    const setMsg = (txt, kind = "") => {
      msgEl.textContent = txt;
      msgEl.className = "shalo-auth-msg" + (kind ? ` ${kind}` : "");
    };

    step1.addEventListener("submit", async (e) => {
      e.preventDefault();
      pendingName = nameInput.value.trim();
      pendingEmail = emailInput.value.trim().toLowerCase();
      sendBtn.disabled = true;
      setMsg("Enviando código a tu correo…");

      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "request-code", name: pendingName, email: pendingEmail })
        });
        const data = await res.json();
        if (!res.ok) {
          setMsg(data.message || "No se pudo enviar el código.", "err");
          return;
        }
        step1.hidden = true;
        step2.hidden = false;
        subEl.textContent = `Enviamos un código de 6 dígitos a ${pendingEmail}.`;
        setMsg("Revisa tu bandeja de entrada o spam ✨", "ok");
        setTimeout(() => codeInput.focus(), 120);
      } catch (_) {
        setMsg("Error de conexión. Intenta de nuevo.", "err");
      } finally {
        sendBtn.disabled = false;
      }
    });

    backBtn.addEventListener("click", () => {
      step2.hidden = true;
      step1.hidden = false;
      codeInput.value = "";
      subEl.textContent = "Ingresa tu nombre y correo para recibir un código de acceso y personalizar tu bienvenida.";
      setMsg("");
    });

    step2.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = codeInput.value.replace(/\D/g, "").slice(0, 6);
      if (code.length !== 6) {
        setMsg("Escribe los 6 dígitos del código.", "err");
        return;
      }
      verifyBtn.disabled = true;
      setMsg("Verificando…");

      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verify-code", email: pendingEmail, code })
        });
        const data = await res.json();
        if (!res.ok) {
          setMsg(data.message || "Código incorrecto.", "err");
          return;
        }
        setMsg(`¡Bienvenida, ${firstName(data.user.name)}! ✨`, "ok");
        personalizePage(data.user);
        setTimeout(closeOverlay, 480);
      } catch (_) {
        setMsg("Error de conexión al verificar.", "err");
      } finally {
        verifyBtn.disabled = false;
      }
    });
  }

  async function init() {
    try {
      const res = await fetch("/api/auth", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();

      if (data.authenticated && data.user) {
        personalizePage(data.user);
        if (previewMode) {
          // Si probó ?login=1 ya conectado, deja verlo igualmente o salir
        }
        return;
      }
      window.SHALO_CAN_INTERACT = false;
      window.dispatchEvent(new CustomEvent("shalo-user-ready", { detail: null }));

      if (data.gateEnabled) {
        openLoginOverlay({ dismissible: false, mailConfigured: Boolean(data.mailConfigured) });
      } else if (previewMode) {
        openLoginOverlay({ dismissible: true, mailConfigured: Boolean(data.mailConfigured) });
      }
    } catch (_) {}
  }

  init();
})();
