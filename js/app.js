// GEPER support console: DOM mount, hash router, data loading and form handling.
// What to show is decided in views.js; this file only fetches, mounts HTML and turns
// form submits and button presses into API calls.
import { createClient, ApiError, signInMessage, LOGIN_PATH, ME_PATH, LOGOUT_PATH, MAX_TICKET_FILE_BYTES } from "./api.js";
import { notice } from "./ui.js";
import * as views from "./views.js";
import * as desk from "./desk.js";

// `issued` holds a one-time secret (an activation code or an invitation token) for the next render only, then it is dropped.
const state = { me: null, flash: null, returnTo: null, hospitals: new Map(), assignees: null, lastTicket: null, soma: new Map(), issued: null };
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

function qsOf(params) {
  const parts = Object.entries(params).filter(([, v]) => v !== "" && v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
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
    const notesP = views.can(state.me, "note_read")
      ? api.get(`/platform/support/tickets/${id}/notes`).then((r) => ({ notes: (r && r.notes) || [] }))
        .catch((e) => { if (e instanceof ApiError && e.status === 401) throw e; return { notes: null, error: msg(e) }; })
      : Promise.resolve({ notes: null });
    const [ticket, people, data, notes] = await Promise.all([api.get(`/platform/support/tickets/${id}`), assignees(), ticketList(filters), notesP]);
    // the queue's row carries the response-time state; the ticket view does not
    const row = ((data && data.tickets) || []).find((r) => String(r.ticket_id) === String(ticket.ticket_id));
    if (row && row.sla && !ticket.sla) ticket.sla = row.sla;
    const detail = views.ticketHtml(state.me, ticket, { assignees: people, soma: state.soma.get(String(ticket.ticket_id)) || {}, notes: notes.notes, notesError: notes.error || "" });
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
      me: state.me,
      settings: settings && !settings.failed ? settings : null,
      users: (users && users.users) || [],
      errors: (errors && errors.errors) || [],
      error: failed ? failed.failed : "",
    }));
  },

  async metrics(_parts, query) {
    const days = desk.METRIC_DAYS.includes(Number(query.days)) ? Number(query.days) : 30;
    try {
      mount(desk.metricsHtml(await api.get(`/platform/support/metrics?days=${days}`), { days }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e;
      mount(desk.metricsHtml(null, { days, error: msg(e) }));
    }
  },

  async "help-notes"() {
    mount(desk.helpNotesHtml(await api.get("/platform/support/help-notes")));
  },

  async team(parts) {
    const people = await api.get("/platform/operators");
    if (!parts[1]) return mount(desk.teamHtml(state.me, people));
    const o = (people || []).find((x) => String(x.operator_id) === parts[1]);
    if (!o) return mount(views.notFoundHtml("That team member was not found."));
    const issued = state.issued && state.issued.operator_id === o.operator_id ? state.issued : null;
    state.issued = null;
    mount(desk.operatorHtml(state.me, o, { issued }));
  },

  async hospitals(parts, query) {
    if (!parts[1]) {
      const q = (query.q || "").slice(0, 100);
      const status = ["pending", "active", "suspended"].includes(query.status) ? query.status : "";
      const data = await api.get("/platform/organisations" + qsOf({ q, status, limit: 200 }));
      return mount(desk.hospitalsHtml(state.me, data, { q, status }));
    }
    if (parts[1] === "new") return mount(desk.newHospitalHtml());
    const org = encodeURIComponent(parts[1]);
    const [o, invitations] = await Promise.all([api.get(`/platform/organisations/${org}`), api.get(`/platform/organisations/${org}/initial-administrator-invitations`)]);
    const issued = state.issued && state.issued.org_id === o.org_id ? state.issued : null;
    state.issued = null;
    mount(desk.hospitalHtml(state.me, o, { invitations: invitations || [], issued }));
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
    for (const k of ["status", "org_id", "assigned", "sla", "q"]) if (v[k]) q.set(k, v[k]);
    const s = q.toString();
    go("#/" + (s ? `?${s}` : ""));
  },
  "queue-search"(v, d) {
    const { query } = route();
    const q = new URLSearchParams();
    if (d.view && d.view !== "all") q.set("view", d.view);
    for (const k of ["status", "org_id", "assigned", "sla"]) if (query[k]) q.set(k, query[k]);
    if (v.q) q.set("q", String(v.q).slice(0, 200));
    const s = q.toString();
    go("#/" + (s ? `?${s}` : ""));
  },
  async note(v, d) {
    if (!v.body) throw new ApiError(422, "invalid_support_note", "Write a note before you add it.");
    await api.post(`/platform/support/tickets/${encodeURIComponent(d.id)}/notes`, { body: v.body });
    flash("Note added. Only GEPER's support team sees it.");
    render();
  },
  async "fix-unlock"(v, d) { return fix(d.id, "unlock", { staff_account_id: v.staff_account_id, totp_code: v.totp_code }); },
  async "fix-reset"(v, d) { return fix(d.id, "reset-sign-in", { staff_account_id: v.staff_account_id, totp_code: v.totp_code }); },
  async "fix-setting"(v, d) { return fix(d.id, "setting", { setting: v.setting, value: v.value || null, totp_code: v.totp_code }); },

  async "operator-propose"(v) {
    const r = await api.post("/platform/operators", { email: v.email, display_name: v.display_name, role: v.role, totp_code: v.totp_code });
    flash(`Proposed ${v.display_name}. A different support admin approves them next.`);
    go(`#/team/${encodeURIComponent(String(r.operator_id))}`);
  },
  async "operator-approve"(v, d) {
    await api.post(`/platform/operators/${encodeURIComponent(d.id)}/approval`, { totp_code: v.totp_code });
    flash("Approved. Make their activation code next.");
    render();
  },
  async "operator-code"(v, d) {
    state.issued = await api.post(`/platform/operators/${encodeURIComponent(d.id)}/activation-code`, { totp_code: v.totp_code });
    render();
  },
  async "operator-disabled"(v, d) {
    const off = v.disabled === "true";
    const r = await api.post(`/platform/operators/${encodeURIComponent(d.id)}/disabled`, { disabled: off, reason: v.reason, totp_code: v.totp_code });
    flash(off ? `Disabled. ${Number(r && r.sessions_terminated) || 0} sessions ended.` : "Enabled again.");
    render();
  },
  async "mfa-request"(v, d) {
    await api.post(`/platform/operators/${encodeURIComponent(d.id)}/mfa-recovery/request`, { method: v.method, reference: v.reference, verified_by: v.verified_by, totp_code: v.totp_code });
    flash("Identity check recorded. A different support admin approves it next.");
    render();
  },
  async "mfa-approve"(v, d) {
    state.issued = await api.post(`/platform/operators/${encodeURIComponent(d.id)}/mfa-recovery/approval`, { method: v.method, reference: v.reference, verified_by: v.verified_by, totp_code: v.totp_code });
    render();
  },

  "hospital-filter"(v) { go("#/hospitals" + qsOf({ q: v.q || "", status: v.status || "" })); },
  async "hospital-new"(v) {
    const body = { name: v.name, ...desk.profileBody(v) };
    if (v.org_code) body.org_code = v.org_code;
    const o = await api.post("/platform/organisations", body);
    flash(`Added ${o.name}. Invite its first administrator next.`);
    go(`#/hospitals/${encodeURIComponent(String(o.org_id))}`);
  },
  async "hospital-edit"(v, d) {
    await api.patch(`/platform/organisations/${encodeURIComponent(d.org)}`, { name: v.name, ...desk.profileBody(v, { editing: true }), expected_updated_at: v.expected_updated_at });
    flash("Details saved.");
    render();
  },
  async invite(v, d) {
    const hours = parseInt(v.expires_in_hours, 10);
    const r = await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/initial-administrator-invitations`,
      { email: v.email, totp_code: v.totp_code, ...(hours ? { expires_in_hours: hours } : {}) });
    state.issued = { ...r, org_id: d.org, email: v.email };
    render();
  },
  async "invite-resend"(v, d) {
    const hours = parseInt(v.expires_in_hours, 10);
    const r = await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/initial-administrator-invitations/${encodeURIComponent(d.id)}/resend`,
      { totp_code: v.totp_code, ...(hours ? { expires_in_hours: hours } : {}) });
    state.issued = { ...r, org_id: d.org };
    render();
  },
  async "hospital-suspend"(v, d) {
    const r = await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/suspension`, { reason: v.reason, totp_code: v.totp_code });
    flash(`Suspended. ${Number(r && r.sessions_terminated) || 0} sessions ended.`, "warn");
    render();
  },
  async "hospital-reactivation-request"(v, d) {
    await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/reactivation-requests`, { reason: v.reason, totp_code: v.totp_code });
    flash("Reactivation requested. A different team member reactivates within 72 hours.");
    render();
  },
  async "hospital-reactivate"(v, d) {
    await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/reactivation`, { reason: v.reason, totp_code: v.totp_code });
    flash("Reactivated.");
    render();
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
  async "invite-revoke"(d) {
    await api.post(`/platform/organisations/${encodeURIComponent(d.org)}/initial-administrator-invitations/${encodeURIComponent(d.id)}/revocation`);
    flash("Invitation revoked. Its token no longer works.");
    render();
  },
  async "import-inbox"() {
    const result = await api.post("/platform/support/inbox/import");
    flash(views.inboxSummary(result), result && result.refused ? "warn" : "ok");
    render();
  },
};

// One safe fix under the hospital's "read and fix" grant. GEPER checks the grant, the role and the fresh code again.
async function fix(id, kind, body) {
  if (!body.totp_code) throw new ApiError(422, "step_up_failed", "Enter a fresh authenticator code.");
  const r = await api.post(`/platform/support/tickets/${encodeURIComponent(id)}/actions/${kind}`, body);
  flash(views.fixSummary(r));
  render();
}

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
