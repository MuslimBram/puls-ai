(() => {
  "use strict";

  const script = document.currentScript || document.querySelector("script[data-channel-id][data-proxy-url]");
  if (!script) return;

  const channelId = (script.getAttribute("data-channel-id") || "").trim();
  const proxyUrl = (script.getAttribute("data-proxy-url") || "").trim();
  if (!channelId || !proxyUrl) {
    console.error("[Pulse AI Chat] data-channel-id and data-proxy-url are required");
    return;
  }

  if (document.getElementById("pulse-ai-chat-root")) return;

  const rawColor = (script.getAttribute("data-color") || "#3b82f6").trim();
  const color = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor : "#3b82f6";
  const welcome = (script.getAttribute("data-welcome") || "Hi! How can we help you today?").slice(0, 500);
  const businessName = (script.getAttribute("data-name") || "Pulse AI").slice(0, 120);
  // Visitor memory is off unless the site owner turns it on, and even then it
  // starts only after the visitor accepts the banner.
  const trackingEnabled = script.getAttribute("data-track") === "true";
  const text = (name, fallback) => (script.getAttribute(name) || fallback).slice(0, 400);
  const consentText = text("data-consent-text", "May we remember your visit so our replies fit what you were looking for?");
  const consentYes = text("data-consent-accept", "Yes");
  const consentNo = text("data-consent-decline", "No");
  const emailPlaceholder = text("data-email-placeholder", "Your email (optional)");
  const followUpLabel = text("data-followup-label", "You may email me later about this");
  const inputPlaceholder = text("data-placeholder", "Write a message…");
  const sendLabel = text("data-send-label", "Send");
  // Distance from the bottom edge, so the button clears a site's own bottom bar.
  const px = (name, fallback) => {
    const n = parseInt(script.getAttribute(name) || "", 10);
    return Number.isFinite(n) && n >= 0 && n <= 400 ? n : fallback;
  };
  const bottomDesktop = px("data-bottom", 20);
  const bottomMobile = px("data-bottom-mobile", 12);
  // Smaller button for pages with their own corner elements (min 40 for touch).
  const size = Math.max(40, px("data-size", 56));
  const consentTextMobile = text("data-consent-text-mobile", consentText);
  // Optional second, smaller line under the short phone text (e.g. what "Yes" means).
  const consentNoteMobile = text("data-consent-note-mobile", "");
  // Phones: left edge of the consent row, so it can sit beside a site's own left-hand button.
  const consentLeftMobile = Math.max(0, px("data-consent-left-mobile", 12));
  const rawDecline = (script.getAttribute("data-decline-color") || "").trim();
  const declineColor = /^#[0-9a-f]{6}$/i.test(rawDecline) ? rawDecline : "";
  const CONSENT_KEY = "pulse_ai_consent";
  const VISITOR_KEY = "pulse_ai_vk";
  const storage = (() => { try { return window.localStorage; } catch { return null; } })();
  const getConsent = () => (storage ? storage.getItem(CONSENT_KEY) : null);
  const getVisitorKey = () => {
    if (!trackingEnabled || getConsent() !== "yes" || !storage) return undefined;
    let key = storage.getItem(VISITOR_KEY);
    if (!key || !/^v:[A-Za-z0-9-]{8,64}$/.test(key)) {
      key = `v:${crypto.randomUUID()}`;
      storage.setItem(VISITOR_KEY, key);
    }
    return key;
  };
  const sendPageView = () => {
    const visitorKey = getVisitorKey();
    if (!visitorKey) return;
    fetch(proxyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      cache: "no-store",
      keepalive: true,
      body: JSON.stringify({
        kind: "page_view",
        channel_id: channelId,
        event_id: `pv:${crypto.randomUUID()}`,
        visitor_key: visitorKey,
        page_url: window.location.href,
        page_title: document.title,
      }),
    }).catch(() => {});
  };

  const host = document.createElement("div");
  host.id = "pulse-ai-chat-root";
  // Page translators (Google Translate, GTranslate) mangle short words such as
  // "Po"/"Jo"; the site owner sets these texts in the right language instead.
  host.setAttribute("translate", "no");
  host.className = "notranslate";
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    /* The wrapper spans the screen width on phones; only its children take clicks. */
    .pulse-wrap > * { pointer-events: auto; }
    .pulse-wrap { position: fixed; right: 20px; bottom: ${bottomDesktop}px; z-index: 2147483000; pointer-events: none; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; }
    .pulse-launcher { width: ${size}px; height: ${size}px; border: 0; border-radius: 999px; background: ${color}; color: white; cursor: pointer; box-shadow: 0 12px 30px rgba(0,0,0,.2); font-size: ${Math.round(size * 0.43)}px; display: grid; place-items: center; margin-left: auto; }
    .pulse-launcher:focus-visible, .pulse-close:focus-visible, .pulse-send:focus-visible, .pulse-input:focus-visible { outline: 3px solid rgba(59,130,246,.35); outline-offset: 2px; }
    .pulse-panel { width: min(360px, calc(100vw - 32px)); height: min(520px, calc(100vh - 104px)); background: #fff; border: 1px solid rgba(15,23,42,.12); border-radius: 18px; box-shadow: 0 22px 60px rgba(0,0,0,.22); overflow: hidden; margin-bottom: 12px; display: none; flex-direction: column; }
    .pulse-panel[data-open="true"] { display: flex; }
    .pulse-header { background: ${color}; color: white; min-height: 64px; padding: 12px 14px; display: flex; align-items: center; gap: 10px; }
    .pulse-title { flex: 1; min-width: 0; }
    .pulse-title strong { display: block; font-size: 15px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pulse-title span { display: block; font-size: 11px; opacity: .9; margin-top: 2px; }
    .pulse-close { width: 34px; height: 34px; border: 0; border-radius: 999px; background: rgba(255,255,255,.14); color: white; cursor: pointer; font-size: 20px; line-height: 1; }
    .pulse-messages { flex: 1; overflow-y: auto; padding: 14px; background: #f8fafc; }
    .pulse-bubble { max-width: 86%; padding: 10px 12px; border-radius: 14px; margin: 0 0 10px; font-size: 13px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
    .pulse-bubble.system { background: #fff; border: 1px solid rgba(15,23,42,.08); border-bottom-left-radius: 5px; }
    .pulse-bubble.user { background: ${color}; color: white; margin-left: auto; border-bottom-right-radius: 5px; }
    .pulse-status { min-height: 18px; padding: 0 14px 6px; font-size: 11px; color: #64748b; background: #fff; }
    .pulse-status.error { color: #b91c1c; }
    .pulse-form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid rgba(15,23,42,.08); background: #fff; }
    .pulse-input { flex: 1; min-width: 0; border: 1px solid #cbd5e1; border-radius: 12px; padding: 10px 11px; font: inherit; font-size: 13px; color: #111827; background: #fff; }
    .pulse-send { border: 0; border-radius: 999px; background: ${color}; color: white; width: 40px; height: 40px; padding: 0; flex-shrink: 0; display: grid; place-items: center; cursor: pointer; }
    .pulse-send svg { width: 18px; height: 18px; display: block; }
    .pulse-send:disabled, .pulse-input:disabled { opacity: .6; cursor: not-allowed; }
    .pulse-contact { padding: 8px 10px 0; border-top: 1px solid rgba(15,23,42,.08); background: #fff; }
    .pulse-contact-row { display: flex; align-items: center; gap: 6px; }
    .pulse-contact .pulse-input { flex: 1 1 auto; min-width: 0; width: 100%; padding: 8px 7px; font-size: 11px; }
    .pulse-check { display: flex; gap: 6px; align-items: flex-start; font-size: 11px; color: #475569; margin-top: 6px; }
    /* Consent: one small row at the bottom, beside the chat button. While the
       chat is open it is shown only inside the chat (.pulse-consent-in). */
    .pulse-consent { position: fixed; right: ${size + 28}px; bottom: ${bottomDesktop}px; z-index: 2147483000; width: auto; max-width: calc(100vw - ${size + 48}px); min-height: ${size}px; display: flex; align-items: center; gap: 10px; background: #fff; border: 1px solid rgba(15,23,42,.12); border-radius: 14px; box-shadow: 0 12px 30px rgba(0,0,0,.16); padding: 6px 8px 6px 12px; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; font-size: 12px; line-height: 1.45; }
    :host([data-open="true"]) .pulse-consent { display: none; }
    .pulse-consent-actions { display: flex; gap: 8px; justify-content: flex-end; flex-shrink: 0; }
    .pulse-consent button, .pulse-consent-in button { border: 0; border-radius: 10px; padding: 5px 12px; font: inherit; font-weight: 600; cursor: pointer; }
    .pulse-consent .yes, .pulse-consent-in .yes { background: ${color}; color: #fff; }
    .pulse-consent .no, .pulse-consent-in .no { background: ${declineColor || "#e2e8f0"}; color: ${declineColor ? "#fff" : "#111827"}; }
    .pulse-consent .short { display: none; }
    .pulse-consent-in { display: flex; align-items: center; gap: 5px; flex: 0 0 auto; font-size: 11px; line-height: 1.2; }
    .pulse-consent-in .txt { width: 82px; }
    .pulse-consent-in .pulse-consent-actions { gap: 4px; }
    .pulse-consent-in button { padding: 5px 7px; border-radius: 8px; font-size: 11px; }
    @media (max-width: 520px) {
      /* Phones: one small line next to the chat button. */
      .pulse-consent { top: auto; left: ${consentLeftMobile}px; right: ${size + 20}px; width: auto; bottom: calc(${bottomMobile}px + env(safe-area-inset-bottom, 0px)); min-height: ${size}px; padding: 5px 6px; border-radius: 12px; display: flex; align-items: center; gap: 5px; font-size: 11px; line-height: 1.3; }
      .pulse-consent .long { display: none; }
      .pulse-consent .short { display: block; flex: 1; min-width: 0; font-size: 10px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pulse-consent .short small { display: block; font-size: 9px; font-weight: 400; color: #6b7280; }
      .pulse-consent-actions { margin-top: 0; gap: 4px; flex-shrink: 0; }
      .pulse-consent button { padding: 4px 6px; border-radius: 7px; font-size: 10px; }
    }
    @media (max-width: 520px) {
      .pulse-wrap { right: 12px; bottom: calc(${bottomMobile}px + env(safe-area-inset-bottom, 0px)); left: 12px; }
      .pulse-panel { width: 100%; height: min(70vh, 560px); }
      .pulse-contact .pulse-input { font-size: 10.5px; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .pulse-panel[data-open="true"] { animation: pulse-in .16s ease-out; }
      @keyframes pulse-in { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    }
  `;
  root.appendChild(style);

  const wrap = document.createElement("div");
  wrap.className = "pulse-wrap";

  const panel = document.createElement("section");
  panel.className = "pulse-panel";
  panel.dataset.open = "false";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", `${businessName} chat`);

  const header = document.createElement("header");
  header.className = "pulse-header";
  const title = document.createElement("div");
  title.className = "pulse-title";
  const titleStrong = document.createElement("strong");
  titleStrong.textContent = businessName;
  const titleSub = document.createElement("span");
  titleSub.textContent = "Powered by Pulse AI";
  title.append(titleStrong, titleSub);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "pulse-close";
  close.setAttribute("aria-label", "Minimize chat");
  close.textContent = "−";
  header.append(title, close);

  const messages = document.createElement("div");
  messages.className = "pulse-messages";
  messages.setAttribute("aria-live", "polite");
  const welcomeBubble = document.createElement("div");
  welcomeBubble.className = "pulse-bubble system";
  welcomeBubble.textContent = welcome;
  messages.appendChild(welcomeBubble);

  const status = document.createElement("div");
  status.className = "pulse-status";

  const form = document.createElement("form");
  form.className = "pulse-form";
  const input = document.createElement("input");
  input.className = "pulse-input";
  input.type = "text";
  input.maxLength = 5000;
  input.autocomplete = "off";
  input.placeholder = inputPlaceholder;
  input.setAttribute("aria-label", "Chat message");
  const send = document.createElement("button");
  send.className = "pulse-send";
  send.type = "submit";
  // Icon only; the label stays for screen readers. Enter also sends (form submit).
  send.setAttribute("aria-label", sendLabel);
  send.title = sendLabel;
  send.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 21.6 12 3.4 3.6l.01 6.53L16 12 3.41 13.87z"/></svg>';
  form.append(input, send);

  // Optional email + permission to be written to after the 24-hour window.
  const contact = document.createElement("div");
  contact.className = "pulse-contact";
  const emailInput = document.createElement("input");
  emailInput.className = "pulse-input";
  emailInput.type = "email";
  emailInput.maxLength = 320;
  emailInput.autocomplete = "email";
  emailInput.placeholder = emailPlaceholder;
  emailInput.setAttribute("aria-label", emailPlaceholder);
  const checkLabel = document.createElement("label");
  checkLabel.className = "pulse-check";
  const followUp = document.createElement("input");
  followUp.type = "checkbox";
  followUp.disabled = true;
  const followUpText = document.createElement("span");
  followUpText.textContent = followUpLabel;
  checkLabel.append(followUp, followUpText);
  const contactRow = document.createElement("div");
  contactRow.className = "pulse-contact-row";
  contactRow.append(emailInput);
  contact.append(contactRow, checkLabel);
  emailInput.addEventListener("input", () => {
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.value.trim());
    followUp.disabled = !valid;
    if (!valid) followUp.checked = false;
  });

  panel.append(header, messages, status, contact, form);

  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "pulse-launcher";
  launcher.setAttribute("aria-label", "Open chat");
  launcher.setAttribute("aria-expanded", "false");
  launcher.textContent = "💬";
  wrap.append(panel, launcher);
  root.appendChild(wrap);

  if (trackingEnabled && storage && getConsent() === null) {
    const banner = document.createElement("div");
    banner.className = "pulse-consent";
    banner.setAttribute("role", "dialog");
    const bannerText = document.createElement("div");
    bannerText.className = "long";
    bannerText.textContent = consentText;
    const bannerShort = document.createElement("div");
    bannerShort.className = "short";
    bannerShort.textContent = consentTextMobile;
    if (consentNoteMobile) {
      const note = document.createElement("small");
      note.textContent = consentNoteMobile;
      bannerShort.appendChild(note);
    }
    const actions = document.createElement("div");
    actions.className = "pulse-consent-actions";
    const no = document.createElement("button");
    no.type = "button";
    no.className = "no";
    no.textContent = consentNo;
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = "yes";
    yes.textContent = consentYes;
    actions.append(no, yes);
    banner.append(bannerText, bannerShort, actions);
    root.appendChild(banner);

    // The same question inside the chat, in the email row; shown while the chat is open.
    const inside = document.createElement("div");
    inside.className = "pulse-consent-in";
    const insideText = document.createElement("div");
    insideText.className = "txt";
    insideText.textContent = consentText;
    const insideNo = no.cloneNode(true);
    const insideYes = yes.cloneNode(true);
    const insideActions = document.createElement("div");
    insideActions.className = "pulse-consent-actions";
    insideActions.append(insideNo, insideYes);
    inside.append(insideText, insideActions);
    contactRow.appendChild(inside);

    const decide = (answer) => {
      storage.setItem(CONSENT_KEY, answer);
      banner.remove();
      inside.remove();
      if (answer === "yes") sendPageView();
    };
    no.addEventListener("click", () => decide("no"));
    insideNo.addEventListener("click", () => decide("no"));
    yes.addEventListener("click", () => decide("yes"));
    insideYes.addEventListener("click", () => decide("yes"));
  } else {
    sendPageView();
  }

  let pendingEventId = "";
  let pendingMessage = "";

  const createEventId = () => `wc:${crypto.randomUUID()}`;
  const setOpen = (open) => {
    panel.dataset.open = open ? "true" : "false";
    host.dataset.open = open ? "true" : "false";
    launcher.setAttribute("aria-expanded", String(open));
    if (open) setTimeout(() => input.focus(), 0);
  };
  launcher.addEventListener("click", () => setOpen(panel.dataset.open !== "true"));
  close.addEventListener("click", () => setOpen(false));

  const appendUserMessage = (text) => {
    const bubble = document.createElement("div");
    bubble.className = "pulse-bubble user";
    bubble.textContent = text;
    messages.appendChild(bubble);
    messages.scrollTop = messages.scrollHeight;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || message.length > 5000) return;

    if (!pendingEventId || pendingMessage !== message) {
      pendingEventId = createEventId();
      pendingMessage = message;
    }

    send.disabled = true;
    input.disabled = true;
    status.className = "pulse-status";
    status.textContent = "Sending…";

    try {
      const response = await fetch(proxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        cache: "no-store",
        body: JSON.stringify({
          channel_id: channelId,
          event_id: pendingEventId,
          message,
          page_url: window.location.href,
          visitor_email: emailInput.value.trim() || undefined,
          contact_consent: followUp.checked,
          visitor_key: getVisitorKey(),
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok !== true) throw new Error("Message delivery failed");

      appendUserMessage(message);
      input.value = "";
      pendingEventId = "";
      pendingMessage = "";
      status.textContent = payload.duplicate ? "Message received." : "Sent.";
    } catch {
      status.className = "pulse-status error";
      status.textContent = "Could not send. Try again — the retry will reuse the same message ID.";
    } finally {
      send.disabled = false;
      input.disabled = false;
      input.focus();
    }
  });
})();
