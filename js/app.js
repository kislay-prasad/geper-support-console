// GEPER support console: DOM mount, hash router, data loading and form handling.
// What to show is decided in views.js; this file only fetches, mounts HTML and turns
// form submits and button presses into API calls.
import { createClient, ApiError, signInMessage, LOGIN_PATH, ME_PATH, LOGOUT_PATH, MAX_TICKET_FILE_BYTES } from "./api.js";
import { notice } from "./ui.js";
import * as views from "./views.js";

const state = { me: null, flash: null, returnTo: null, hospitals: new Map(), assignees: null, lastTicket: null, soma: new Map() };
const api = createClient({ onUnauthorised: () => toSignIn() });

const $main = () => document.getElementById("main");
const $nav = () => document.getElementById("nav");
const $rail = () => document.getElementById("rail");

function mount(html) {
  const el = $main();
  el.innerHTML = (state.flash ? notice(state.flash.text, state.flash.tone) : "") + html;
  state.flash = null;
  const h = el.querySelector("h1");
  if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: false }); }
  document.title = `${h ? h.textContent : "Relay"} | Relay`;
}

function flash(text, tone = "ok") { state.flash = { text, tone }; }

function route() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(query)) };
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function toSignIn() {
  state.me = null;
  const r = location.hash;
  if (r && !r.startsWith("#/signin")) state.returnTo = r;
  renderNav();
  go("#/signin");
}

function msg(e) { return e instanceof ApiError ? e.message : "Something went wrong. Try again."; }

function values(formEl) {
  const out = {};
  for (const [k, v] of new FormData(formEl)) out[k] = typeof v === "string" ? v.trim() : v;
  return out;
}

function renderNav() {
  const nav = $nav();
  const rail = $rail();
  document.body.classList.toggle("signed-in", Boolean(state.me));
  if (!state.me) { nav.innerHTML = ""; nav.hidden = true; if (rail) rail.hidden = true; return; }
  nav.hidden = false;
  if (rail) rail.hidden = false;
  const { parts, query } = route();
  nav.innerHTML = views.navHtml(state.me, parts[0] || "", query);
}

async function loadMe() {
  try {
    state.me = await api.get(ME_PATH);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { state.me = null; return false; }
    throw e;
  }
}

async function assignees() {
  if (!views.can(state.me, "assign_any")) return [];
  if (state.assignees) return state.assignees;
  try {
    const r = await api.get("/platform/support/assignees");
    state.assignees = r && Array.isArray(r.assignees) ? r.assignees : [];
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    return [];
  }
  return state.assignees;
}

async function ticketList(filters) {
  let data;
  try {
    data = await api.get("/platform/support/tickets" + views.queueQuery(filters, state.me.operator_id));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    data = { tickets: [], error: msg(e) };
  }
  for (const t of (data && data.tickets) || []) if (t.org_id) state.hospitals.set(t.org_id, t.organisation_name || t.org_id);
  return data;
}

// ---------- Screens ----------

const screens = {
  async signin() { mount(views.signInHtml()); },

  async queue(_parts, query) {
    const filters = views.filtersFor(query);
    const data = await ticketList(filters);
    mount(views.queueHtml(state.me, data, filters, { hospitals: [...state.hospitals.entries()] }));
  },

  // One ticket, beside the list it was opened from (on a narrow screen the ticket alone).
  async tickets(parts, query) {
    if (!parts[1]) return go("#/");
    const id = encodeURIComponent(parts[1]);
    const filters = views.filtersFor(query);
    const [ticket, people, data] = await Promise.all([api.get(`/platform/support/tickets/${id}`), assignees(), ticketList(filters)]);
    const detail = views.ticketHtml(state.me, ticket, { assignees: people, soma: state.soma.get(String(ticket.ticket_id)) || {} });
    mount(views.queueHtml(state.me, data, filters, { hospitals: [...state.hospitals.entries()], selected: ticket.ticket_id, detail }));
  },

  async access(parts) {
    if (!parts[1]) return go("#/");
    const id = encodeURIComponent(parts[1]);
    const ticket = await api.get(`/platform/support/tickets/${id}`);
    if (!ticket.support_access) return mount(views.accessHtml(ticket));
    const base = `/platform/support/tickets/${id}/access`;
    const soft = (p) => api.get(p).catch((e) => { if (e instanceof ApiError && e.status === 401) throw e; return { failed: msg(e) }; });
    const [settings, users, errors] = await Promise.all([soft(`${base}/settings`), soft(`${base}/users`), soft(`${base}/errors?days=7&limit=100`)]);
    const failed = [settings, users, errors].find((r) => r && r.failed);
    mount(views.accessHtml(ticket, {
      settings: settings && !settings.failed ? settings : null,
      users: (users && users.users) || [],
      errors: (errors && errors.errors) || [],
      error: failed ? failed.failed : "",
    }));
  },

  async files() {
    let inbox = null;
    let inboxError = "";
    try {
      inbox = await api.get("/platform/support/inbox");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e;
      inboxError = msg(e);
    }
    const lastTicket = state.lastTicket; state.lastTicket = null;
    mount(views.filesHtml({ inbox, inboxError, lastTicket, canImport: views.can(state.me, "import") }));
  },
};

async function render() {
  const { parts, query } = route();
  const name = parts[0] || "queue";
  try {
    if (name === "signin") {
      if (state.me || (await loadMe())) { renderNav(); return go("#/"); }
      renderNav();
      return screens.signin();
    }
    if (!state.me && !(await loadMe())) return toSignIn();
    renderNav();
    const screen = screens[name];
    if (!screen) return mount(views.notFoundHtml());
    await screen(parts, query);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return;
    if (e instanceof ApiError && e.status === 404) return mount(views.notFoundHtml(e.message));
    mount(views.errorHtml(msg(e)));
  }
}

// ---------- Forms ----------

const handlers = {
  async signin(v) {
    if (!v.email || !v.password || !v.totp_code) {
      return mount(views.signInHtml({ email: v.email, error: "Enter your email, password and authenticator code." }));
    }
    try {
      await api.post(LOGIN_PATH, { email: v.email, password: v.password, totp_code: v.totp_code });
    } catch (e) {
      return mount(views.signInHtml({ email: v.email, error: signInMessage(e) }));
    }
    state.me = null; state.assignees = null;
    if (!(await loadMe())) return mount(views.signInHtml({ email: v.email, error: signInMessage(new ApiError(401)) }));
    renderNav();
    const back = state.returnTo; state.returnTo = null;
    go(back || "#/");
  },
  "queue-filter"(v, d) {
    const q = new URLSearchParams();
    if (d.view && d.view !== "all") q.set("view", d.view);
    for (const k of ["status", "org_id", "assigned"]) if (v[k]) q.set(k, v[k]);
    const s = q.toString();
    go("#/" + (s ? `?${s}` : ""));
  },
  async reply(v, d) {
    if (!v.body) throw new ApiError(422, "invalid_support_reply", "Write a reply before you send it.");
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/replies`, { body: v.body });
    flash("Reply sent to the hospital administrator.");
    render();
  },
  async assign(v, d) {
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/assignment`, { assignee_id: v.assignee_id || null });
    flash(v.assignee_id ? "Ticket assigned." : "Ticket unassigned.");
    render();
  },
  async status(v, d) {
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/status`, { status: v.status });
    flash("Status changed.");
    render();
  },
  async "import-file"(v) {
    let text = "";
    const file = v.file;
    if (file && typeof file === "object" && file.size > 0) {
      if (file.size > MAX_TICKET_FILE_BYTES) throw new ApiError(422, "invalid_support_file", "That file is too large to be a ticket file.");
      text = (await file.text()).trim();
    } else if (typeof v.text === "string") {
      text = v.text;
    }
    if (!text) throw new ApiError(422, "invalid_support_file", "Choose the ticket file, or paste its text.");
    const result = await api.post("/platform/support/import", { file: text });
    state.lastTicket = result && result.ticket ? result.ticket : null;
    flash(views.importSummary(result));
    render();
  },
};

const actions = {
  async "sign-out"() {
    try { await api.post(LOGOUT_PATH); } catch { /* the session may already be gone */ }
    state.me = null; state.assignees = null; state.hospitals = new Map(); state.soma = new Map();
    renderNav();
    flash("You are signed out.", "info");
    go("#/signin");
  },
  async "assign-me"(d) {
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/assignment`, { assignee_id: state.me.operator_id });
    flash("Ticket assigned to you.");
    render();
  },
  async unassign(d) {
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/assignment`, { assignee_id: null });
    flash("Ticket unassigned.");
    render();
  },
  "soma-summary"(d) { return soma(d.id, "summary", () => api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/soma/summary`)); },
  "soma-similar"(d) { return soma(d.id, "similar", () => api.get(`/platform/support/tickets/${encodeURIComponent(d.id)}/soma/similar`)); },
  async "soma-draft"(d) {
    const out = await soma(d.id, "draft", () => api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/soma/reply-draft`));
    const box = document.getElementById("f-body");
    if (box && out && out.draft) {
      box.value = box.value.trim() ? `${box.value.trim()}\n\n${out.draft}` : out.draft;
      box.focus();
    }
  },
  async "import-inbox"() {
    const result = await api.post("/platform/support/inbox/import");
    flash(views.inboxSummary(result), result && result.refused ? "warn" : "ok");
    render();
  },
};

// Ask Soma about one ticket and show the answer in the ticket's Soma panel. Nothing is sent to the hospital.
async function soma(id, key, ask) {
  const out = await ask();
  const kept = { ...(state.soma.get(String(id)) || {}), [key]: out };
  state.soma.set(String(id), kept);
  const box = document.getElementById("soma-results");
  if (box) box.innerHTML = views.somaResultsHtml(kept);
  return out;
}

function showError(target, e) {
  const html = notice(msg(e), "danger").replace('<p class="', '<p class="form-error ');
  const box = target.querySelector(".form-error");
  if (box) box.outerHTML = html;
  else target.insertAdjacentHTML("afterbegin", html);
}

function busy(el, on) {
  if (el.tagName === "BUTTON") { el.disabled = on; return; }
  for (const b of el.querySelectorAll("button")) b.disabled = on;
}

document.addEventListener("submit", async (ev) => {
  const f = ev.target.closest("form[data-form]");
  if (!f) return;
  ev.preventDefault();
  const h = handlers[f.dataset.form];
  if (!h) return;
  busy(f, true);
  try { await h(values(f), { ...f.dataset }, f); }
  catch (e) { if (!(e instanceof ApiError && e.status === 401)) showError(f, e); }
  finally { if (document.body.contains(f)) busy(f, false); }
});

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-action]");
  if (!b) return;
  const a = actions[b.dataset.action];
  if (!a) return;
  ev.preventDefault();
  busy(b, true);
  try { await a({ ...b.dataset }); }
  catch (e) {
    if (!(e instanceof ApiError && e.status === 401)) showError(b.closest("section") || $main(), e);
  }
  finally { if (document.body.contains(b)) busy(b, false); }
});

window.addEventListener("hashchange", render);
render();
