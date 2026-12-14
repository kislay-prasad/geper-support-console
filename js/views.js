// Screens of the GEPER support console, as pure functions returning HTML, plus the queue's
// sorting and filtering. No DOM and no fetch here, so all of it can be tested with node --test.
import {
  esc, fmtDateTime, fmtBytes, label, qs,
  STATUS_LABELS, STATUS_TONES, CATEGORY_LABELS, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUSES, SOLVED_STATUSES,
} from "./util.js";
import { page, notice, badge, empty, table, dl, field, form, section, scoped } from "./ui.js";

export const PAGE_SIZE = 50;

// ---------- Queue logic ----------

function time(iso) {
  const t = Date.parse(iso || "");
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
}

// Urgent first, then high, normal, low; within a priority the ticket left longest without an update first.
export function sortTickets(tickets) {
  return [...(tickets || [])].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 9;
    const pb = PRIORITY_RANK[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    const ta = time(a.updated_at);
    const tb = time(b.updated_at);
    if (ta !== tb) return ta - tb;
    return String(a.reference || "").localeCompare(String(b.reference || ""));
  });
}

// The same filters the server applies, applied again to what came back.
// assigned: "me" | "unassigned" | "" (anyone).
export function filterTickets(tickets, { status = "", org_id = "", assigned = "", meId = "" } = {}) {
  return (tickets || []).filter((t) => {
    if (status && t.status !== status) return false;
    if (org_id && t.org_id !== org_id) return false;
    if (assigned === "me" && (!meId || t.assigned_operator_id !== meId)) return false;
    if (assigned === "unassigned" && t.assigned_operator_id) return false;
    return true;
  });
}

export const SLA_FILTERS = Object.freeze(["overdue", "due_soon", "at_risk"]);

// The query the queue sends for a set of filters. The list has no total, so ask for one more than a page.
export function queueQuery(filters, meId) {
  const f = filters || {};
  const offset = Math.max(0, parseInt(f.offset, 10) || 0);
  return qs({
    status: STATUSES.includes(f.status) ? f.status : "",
    org_id: f.org_id || "",
    assigned_to: f.assigned === "me" && meId ? meId : "",
    unassigned: f.assigned === "unassigned" ? "true" : "",
    q: f.q ? String(f.q).trim().slice(0, 200) : "",
    sla: SLA_FILTERS.includes(f.sla) ? f.sla : "",
    limit: PAGE_SIZE + 1,
    offset: offset || "",
  });
}

// Hospital choices: every organisation seen so far, by name.
export function hospitalOptions(tickets, known = []) {
  const map = new Map();
  for (const [id, name] of known) if (id) map.set(id, name);
  for (const t of tickets || []) if (t.org_id) map.set(t.org_id, t.organisation_name || t.org_id);
  return [...map.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
}

// ---------- Labels ----------

export const statusLabel = (s) => label(STATUS_LABELS, s);
export const categoryLabel = (c) => label(CATEGORY_LABELS, c);
export const priorityLabel = (p) => label(PRIORITY_LABELS, p);
export const PRIORITY_ORDER = Object.freeze(["urgent", "high", "normal", "low"]);
export const statusBadge = (s) => badge(statusLabel(s), STATUS_TONES[s] || "muted");

// ---------- Response-time targets (GEPER's migration 0057) ----------

export const SLA_LABELS = Object.freeze({
  on_track: "On track", due_soon: "Due soon", overdue: "Overdue", paused: "Paused, waiting on the hospital",
  met: "Solved within target", missed: "Solved after target", none: "No target",
});
const SLA_TONES = Object.freeze({ on_track: "ok", due_soon: "warn", overdue: "danger", paused: "muted", met: "ok", missed: "warn", none: "muted" });
export const SLA_FILTER_LABELS = Object.freeze({ at_risk: "Overdue or due soon", overdue: "Overdue", due_soon: "Due soon" });

export function slaBadge(sla) {
  if (!sla || !sla.state) return "";
  return badge(SLA_LABELS[sla.state] || sla.state, SLA_TONES[sla.state] || "muted");
}

// What the clock is waiting for, in words: "First reply due 14 Dec, 10:00 IST".
export function slaText(sla) {
  if (!sla || !sla.state || sla.state === "none") return "No response-time target for this priority.";
  if (sla.stage === "done") return `${SLA_LABELS[sla.state]}. Target was ${fmtDateTime(sla.resolution_due_at)}.`;
  const what = sla.stage === "first_response" ? "First reply" : "Solve";
  const lead = sla.state === "overdue" ? `${what} was due ${fmtDateTime(sla.due_at)}` : `${what} due ${fmtDateTime(sla.due_at)}`;
  return sla.state === "paused" ? `${lead}. The clock does not count against GEPER while the ticket waits on the hospital.` : `${lead}.`;
}
export const priorityBadge = (p) => badge(priorityLabel(p), PRIORITY_TONES[p] || "muted");

// ---------- Support roles ----------

// The four support roles GEPER's platform returns (migration 0054). The older "operator" and "operator_admin" still map onto them. The console only hides what a role cannot do: GEPER checks every request again with the person's
// own session, so hiding a button is a convenience, never the authority.
export const ROLE_LABELS = Object.freeze({
  support_admin: "Support admin",
  support_lead: "Support lead",
  support_agent: "Support agent",
  support_viewer: "Viewer",
});

const ROLE_ALIASES = Object.freeze({
  support_admin: "support_admin", admin: "support_admin", operator_admin: "support_admin",
  support_lead: "support_lead", lead: "support_lead",
  support_agent: "support_agent", agent: "support_agent", operator: "support_agent",
  support_viewer: "support_viewer", viewer: "support_viewer", read_only: "support_viewer",
});
const ROLE_ORDER = ["support_admin", "support_lead", "support_agent", "support_viewer"];

// The strongest support role the person holds. Someone with no role the console knows is treated as a viewer.
export function supportRole(me) {
  if (!me) return "support_viewer";
  const held = [me.role, ...(Array.isArray(me.roles) ? me.roles : [])]
    .map((r) => ROLE_ALIASES[String(r || "").toLowerCase()])
    .filter(Boolean);
  return ROLE_ORDER.find((r) => held.includes(r)) || "support_viewer";
}

// What each role may do in the console.
// reply, status, soma_draft, import: work a ticket. close: set a ticket to Closed. assign_any: assign to anyone.
// take: assign a ticket to yourself or give back your own. soma_read: Soma's summary and similar tickets.
// fix: the safe fixes a hospital allowed (unlock, reset sign-in, postal address). team: run the support team. hospitals: set up hospitals.
// note_add: write an internal note. note_read: read internal notes, metrics and help notes.
const CAN = Object.freeze({
  support_admin: ["reply", "status", "close", "assign_any", "take", "import", "soma_read", "soma_draft", "help_note", "access", "fix", "team", "hospitals", "note_add", "note_read"],
  support_lead: ["reply", "status", "close", "assign_any", "take", "import", "soma_read", "soma_draft", "help_note", "access", "fix", "note_add", "note_read"],
  support_agent: ["reply", "status", "take", "import", "soma_read", "soma_draft", "help_note", "access", "note_add", "note_read"],
  support_viewer: ["soma_read", "note_read"],
});

// GEPER's answer to "who am I" lists the person's permissions (migration 0054). Where it does, they decide; the role table above is
// only for a GEPER that does not send them yet.
const NEEDS = Object.freeze({
  reply: "ticket_work", status: "ticket_work", take: "ticket_work", import: "ticket_work", soma_draft: "ticket_work",
  help_note: "ticket_work", access: "ticket_work", close: "ticket_close", assign_any: "ticket_assign", soma_read: "ticket_read",
  fix: "support_fix", team: "staff_manage", hospitals: "hospital_manage", note_add: "ticket_work", note_read: "ticket_read",
});

export function can(me, what) {
  if (me && Array.isArray(me.permissions) && me.permissions.length) return me.permissions.includes(NEEDS[what]);
  return (CAN[supportRole(me)] || []).includes(what);
}

// ---------- Navigation ----------

// The queue's lists. Each is a set of filters on GEPER's ticket list.
export const VIEWS = Object.freeze({
  all: { label: "All tickets", filters: {} },
  mine: { label: "Mine", filters: { assigned: "me" } },
  unassigned: { label: "Unassigned", filters: { assigned: "unassigned" } },
  waiting: { label: "Waiting on the hospital", filters: { status: "waiting_on_hospital" } },
  late: { label: "Overdue or due soon", filters: { sla: "at_risk" } },
});

export function viewOf(query) {
  const v = query && query.view;
  return Object.prototype.hasOwnProperty.call(VIEWS, v) ? v : "all";
}

// The filters a queue request uses: the list's own, then any the person chose on top.
export function filtersFor(query) {
  const q = query || {};
  const own = VIEWS[viewOf(q)].filters;
  return {
    status: q.status || own.status || "",
    org_id: q.org_id || "",
    assigned: q.assigned || own.assigned || "",
    sla: SLA_FILTERS.includes(q.sla) ? q.sla : own.sla || "",
    q: typeof q.q === "string" ? q.q.slice(0, 200) : "",
    offset: q.offset || "",
    view: viewOf(q),
  };
}

export function navHtml(me, current, query = {}) {
  if (!me) return "";
  const onQueue = current === "" || current === "tickets" || current === "access";
  const view = viewOf(query);
  const item = (href, text, here) => `<li><a href="${href}"${here ? ' aria-current="page"' : ""}>${esc(text)}</a></li>`;
  const lists = Object.entries(VIEWS)
    .map(([key, v]) => item(key === "all" ? "#/" : `#/?view=${key}`, v.label, onQueue && view === key))
    .join("");
  return `<ul class="nav-lists" aria-label="Ticket lists">${lists}</ul>` +
    `<ul class="nav-other">${item("#/files", "Offline files", current === "files")}` +
    (can(me, "note_read") ? item("#/metrics", "Metrics", current === "metrics") + item("#/help-notes", "Help notes", current === "help-notes") : "") +
    item("#/hospitals", "Hospitals", current === "hospitals") +
    (can(me, "team") ? item("#/team", "Support team", current === "team") : "") + `</ul>` +
    `<div class="who"><p><strong>${esc(me.display_name || me.email)}</strong><span>${esc(ROLE_LABELS[supportRole(me)])}</span></p>` +
    `<button type="button" class="link-button" data-action="sign-out">Sign out</button></div>`;
}

// ---------- Sign-in ----------

export function signInHtml({ email = "", error = "" } = {}) {
  const inner =
    notice(error, "danger") +
    field("email", "Email", { type: "email", value: email, required: true, autocomplete: "username" }) +
    field("password", "Password", { type: "password", required: true, autocomplete: "current-password" }) +
    field("totp_code", "Authenticator code", { required: true, autocomplete: "one-time-code", inputmode: "numeric", maxlength: "32", hint: "The 6-digit code from your authenticator app, or one of your backup codes." });
  return `<div class="auth-card"><p class="auth-brand"><img src="img/geper-mark.png" alt="GEPER" width="48" height="30"><span>Relay</span></p>` +
    page("Sign in to Relay", form("signin", inner, { submit: "Sign in" }), { lede: "Hospitals ask. GEPER answers. For GEPER's support team only." }) + `</div>`;
}

// ---------- Queue ----------

function assignedText(t, meId) {
  if (!t.assigned_operator_id) return "Unassigned";
  if (meId && t.assigned_operator_id === meId) return "You";
  return t.assigned_name || "Another operator";
}

// How long ago, in a few words.
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || "");
  if (Number.isNaN(t)) return "";
  const min = Math.max(0, Math.round((now - t) / 60000));
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function itemHtml(t, meId, selected, view, now) {
  const id = String(t.ticket_id);
  const href = `#/tickets/${encodeURIComponent(id)}${view !== "all" ? `?view=${view}` : ""}`;
  const marks = (t.has_attachment ? ' <span class="small">(attachment)</span>' : "") + (t.imported_at ? ' <span class="small">(offline)</span>' : "");
  const pill = (t.priority === "urgent" || t.priority === "high" ? priorityBadge(t.priority) : statusBadge(t.status)) +
    (t.sla && (t.sla.state === "overdue" || t.sla.state === "due_soon") ? ` ${slaBadge(t.sla)}` : "") +
    (t.note_count ? ` <span class="small">(${esc(t.note_count)} ${Number(t.note_count) === 1 ? "note" : "notes"})</span>` : "");
  return `<li><a class="item item-${esc(t.priority)}" href="${esc(href)}"${selected ? ' aria-current="true"' : ""}>` +
    `<span class="item-org">${esc(t.organisation_name)}</span><span class="item-when">${esc(ago(t.updated_at, now))}</span>` +
    `<span class="item-subject">${esc(t.subject)}${marks}</span>` +
    `<span class="item-meta"><code>${esc(t.reference)}</code> ${esc(assignedText(t, meId))} ${pill}</span></a></li>`;
}

// The ticket list. With `detail` (a ticket's HTML) the list sits beside it and the ticket holds the page's one h1.
export function queueHtml(me, data, filters = {}, { hospitals = [], selected = "", detail = "", now = Date.now() } = {}) {
  const meId = me && me.operator_id;
  const raw = (data && Array.isArray(data.tickets) ? data.tickets : []);
  const offset = Math.max(0, parseInt(filters.offset, 10) || 0);
  const hasMore = raw.length > PAGE_SIZE;
  const rows = sortTickets(filterTickets(raw.slice(0, PAGE_SIZE), { ...filters, meId }));
  const view = Object.prototype.hasOwnProperty.call(VIEWS, filters.view) ? filters.view : "all";

  const statusOpts = [["", "Any status"], ...STATUSES.map((s) => [s, STATUS_LABELS[s]])];
  const orgOpts = [["", "Any hospital"], ...hospitalOptions(raw, hospitals)];
  const assignOpts = [["", "Anyone"], ["me", "Assigned to me"], ["unassigned", "Unassigned"]];
  const slaOpts = [["", "Any"], ...Object.entries(SLA_FILTER_LABELS)];
  const filterForm = form("queue-filter",
    `<input type="hidden" name="q" value="${esc(filters.q || "")}">` +
    field("status", "Status", { options: statusOpts, value: filters.status || "" }) +
    field("org_id", "Hospital", { options: orgOpts, value: filters.org_id || "" }) +
    field("assigned", "Assigned to", { options: assignOpts, value: filters.assigned || "" }) +
    field("sla", "Response time", { options: slaOpts, value: filters.sla || "" }),
    { submit: "Show tickets", className: "filters", data: { view } });
  const chosen = [filters.status && !VIEWS[view].filters.status, filters.org_id, filters.assigned && !VIEWS[view].filters.assigned,
    filters.sla && !VIEWS[view].filters.sla].some(Boolean);
  const searchForm = `<form data-form="queue-search" data-view="${esc(view)}" class="search" role="search" novalidate>` +
    `<label for="f-q" class="visually-hidden">Search tickets</label>` +
    `<input id="f-q" name="q" type="search" maxlength="200" value="${esc(filters.q || "")}" placeholder="Search subject, replies, notes, hospital or GS- number">` +
    `<button type="submit" class="btn">Search</button>` +
    (filters.q ? `<a class="btn" href="${esc("#/" + qs({ view: view === "all" ? "" : view }))}">Clear</a>` : "") + `</form>`;

  const base = { view: view === "all" ? "" : view, status: filters.status, org_id: filters.org_id, assigned: filters.assigned, sla: filters.sla, q: filters.q };
  const hrefFor = (o) => "#/" + qs({ ...base, offset: o || "" });
  const prev = offset > 0 ? `<a class="btn" href="${esc(hrefFor(Math.max(0, offset - PAGE_SIZE)))}">Previous</a>` : "";
  const next = hasMore ? `<a class="btn" href="${esc(hrefFor(offset + PAGE_SIZE))}">Next</a>` : "";
  const pager = prev || next
    ? `<nav class="pager" aria-label="Pages"><span>Tickets ${offset + 1} to ${offset + Math.min(raw.length, PAGE_SIZE)}</span>${prev}${next}</nav>`
    : "";

  const title = VIEWS[view].label;
  const heading = detail ? `<h2 class="list-title">${esc(title)}</h2>` : `<h1 class="list-title" id="page-title" tabindex="-1">${esc(title)}</h1>`;
  const list = rows.length
    ? `<ol class="items" aria-label="Tickets">${rows.map((t) => itemHtml(t, meId, String(t.ticket_id) === String(selected), view, now)).join("")}</ol>`
    : empty("No tickets match these filters.");
  const side = `<section class="list" aria-label="Ticket list"><header class="list-head">${heading}` +
    `<p class="lede">${rows.length} ${rows.length === 1 ? "ticket" : "tickets"}${filters.q ? ` matching "${esc(filters.q)}"` : ""}, urgent first</p>` + searchForm +
    `<details class="filter-box"${chosen ? " open" : ""}><summary>Filter</summary>${filterForm}</details></header>` +
    (data && data.error ? notice(data.error, "danger") : "") + list + pager + `</section>`;
  const right = detail || `<section class="detail detail-empty" aria-label="Ticket"><p>Choose a ticket to read and answer it.</p></section>`;
  return `<div class="split${detail ? " has-detail" : ""}">${side}${right}</div>`;
}

// ---------- Ticket detail ----------

function authorText(m) {
  const name = m.author_name || m.author || "";
  if (m.author_kind === "geper") return name ? `GEPER support (${name})` : "GEPER support";
  return name ? `${name}, hospital administrator` : "Hospital administrator";
}

export function messageHtml(m) {
  const when = `<span class="small">${esc(fmtDateTime(m.created_at))}</span>`;
  if (m.kind === "status_change") {
    return `<li class="msg-event"><p class="msg-head">${when}</p><p class="body-text">${esc(authorText(m))} changed the status from ${esc(statusLabel(m.from_status))} to ${esc(statusLabel(m.to_status))}.</p></li>`;
  }
  return `<li class="${m.author_kind === "geper" ? "msg-geper" : "msg-hospital"}"><p class="msg-head"><strong>${esc(authorText(m))}</strong>${when}</p><p class="body-text">${esc(m.body)}</p></li>`;
}

function ticketPath(t, tail) {
  return `/platform/support/tickets/${encodeURIComponent(String(t.ticket_id))}/${tail}`;
}

export function attachmentHtml(t) {
  const a = t && t.attachment;
  if (!a) return empty("No attachment.");
  const size = fmtBytes(a.size_bytes);
  return `<p><a href="${esc(ticketPath(t, "attachment"))}" download>${esc(a.file_name || "Attachment")}</a> <span class="small">${esc(a.content_type)}${size ? `, ${esc(size)}` : ""}</span></p>`;
}

// A ticket copied in from an offline hospital's file. Replies reach that hospital only as a signed reply
// file: GEPER downloads it and emails it, or, for a hospital on the approved link, the server leaves it for
// the hospital to fetch.
export function offlineHtml(t) {
  if (!t || !t.imported_at) return "";
  return section("Offline hospital",
    notice(`This ticket came from a signed file, first imported ${fmtDateTime(t.imported_at)}. The hospital does not see your replies directly.`, "info") +
    `<p>After you reply or change the status, download the reply file and email it to the hospital administrator. A hospital on the approved link fetches it by itself.</p>` +
    `<p><a class="btn" href="${esc(ticketPath(t, "reply-file"))}" download>Download reply file</a></p>`);
}

// A solved ticket can become a draft help note for Soma. The draft is a file for GEPER to edit and
// approve in the Soma repository; nothing here publishes it.
export function helpNoteHtml(t) {
  if (!t || !SOLVED_STATUSES.includes(t.status)) return "";
  return section("Help note for Soma",
    `<p>Turn this solved ticket into a draft help note so Soma can answer the same problem next time. Check it for anything that names a person or a hospital, then mark it approved in the Soma help notes.</p>` +
    `<p><a class="btn" href="${esc(ticketPath(t, "help-note-draft"))}" download>Download draft help note</a></p>`);
}

// What a hospital has let support see on this ticket. Settings, users and error logs only;
// the server refuses everything else, and patient records are never reachable this way.
export function supportAccessHtml(t) {
  const g = t && t.support_access;
  if (!g) {
    return empty("The hospital has not allowed support access on this ticket. Ask the administrator in a reply if you need to see their settings, users or error logs.");
  }
  const id = encodeURIComponent(String(t.ticket_id));
  const kind = g.allows_actions
    ? "Read and fix: support may also unlock an account, send a sign-in reset or correct the postal address."
    : "Read only.";
  return notice(`${g.granted_by_name || "A hospital administrator"} allowed access until ${fmtDateTime(g.expires_at)}. ${kind} Everything you open is recorded in the hospital's audit log.`, "info") +
    `<p><a class="btn" href="#/access/${id}">${g.allows_actions ? "View and fix settings, users and error logs" : "View settings, users and error logs"}</a></p>`;
}

export function accessHtml(t, { settings = null, users = [], errors = [], error = "", me = null } = {}) {
  const id = encodeURIComponent(String(t.ticket_id));
  const back = `<a class="btn" href="#/tickets/${id}">Back to ticket</a>`;
  if (!t.support_access) {
    return page("Support access", notice(error || "Access has ended or was never allowed on this ticket.", "warn"), { actions: back });
  }
  const s = settings || {};
  const address = [s.address_line1, s.address_line2, s.city, s.region, s.postal_code, s.country].filter(Boolean).join(", ");
  const settingsBlock = settings ? dl([
    ["Hospital", esc(s.name)],
    ["Code", esc(s.org_code || "Not set")],
    ["Status", esc(s.status)],
    ["Time zone", esc(s.timezone || "Not set")],
    ["Address", esc(address || "Not set")],
    ["General email", esc(s.general_email || "Not set")],
    ["Deployment", esc(s.deployment_label || "Not set")],
  ]) : empty("Settings could not be loaded.");
  const userCols = [
    { label: "Name", render: (u) => esc(u.full_name || u.email) },
    { label: "Email", key: "email" },
    { label: "Roles", render: (u) => esc((u.roles || []).join(", ") || "None") },
    { label: "State", render: (u) => esc(u.disabled ? "Disabled" : u.locked ? "Locked" : u.password_reset_required ? "Must reset password" : "Active") },
    { label: "Two-step", render: (u) => esc(u.mfa_enrolled ? "Set up" : "Not set up") },
  ];
  const errCols = [
    { label: "When", render: (e) => esc(fmtDateTime(e.timestamp)) },
    { label: "Action", key: "action" },
    { label: "Area", render: (e) => esc(e.resource_type || "") },
    { label: "Outcome", render: (e) => esc(e.outcome || "") },
    { label: "Role", render: (e) => esc(e.actor_role || "") },
  ];
  const fixes = Boolean(t.support_access.allows_actions);
  const mode = fixes
    ? "Read and fix. Each fix needs a fresh authenticator code, is recorded in the hospital's audit log and on the ticket, and the administrator is emailed."
    : "Read only. The hospital did not allow fixes, so ask the administrator in a reply to make any change.";
  return page("Support access", notice(error, "danger") +
    notice(`Allowed until ${fmtDateTime(t.support_access.expires_at)}. ${mode} Every view is recorded in the hospital's audit log.`, "info") +
    (fixes ? safeFixesHtml(me, t, { users, settings }) : "") +
    section("Settings", settingsBlock) +
    section("Users", table(userCols, users, { caption: "Hospital users", emptyText: "No users." })) +
    section("Errors in the last 7 days", table(errCols, errors, { caption: "Recent errors", emptyText: "No errors recorded." })) +
    actionsDoneHtml(t),
    { lede: `${t.reference || ""} from ${t.organisation_name || "a hospital"}`, actions: back });
}

// ---------- Internal notes (GEPER's migration 0057) ----------

// GEPER's own working notes on a ticket. Only the support team sees them: they are never sent to the hospital, emailed or put in a reply file.
export function notesHtml(me, t, notes, error = "") {
  const list = Array.isArray(notes) ? notes : [];
  const body = error
    ? notice(error, "warn")
    : list.length
      ? `<ol class="notes">${list.map((n) => `<li><p class="msg-head"><strong>${esc(n.author_name || "GEPER support")}</strong><span class="small">${esc(fmtDateTime(n.created_at))}</span></p><p class="body-text">${esc(n.body)}</p></li>`).join("")}</ol>`
      : empty("No internal notes yet.");
  const add = can(me, "note_add")
    ? scoped(form("note", field("body", "Add an internal note", { type: "textarea", rows: 3, maxlength: "5000", required: true, hint: "What you tried, who to ask, why it waits. Up to 5,000 characters." }),
      { submit: "Add note", data: { id: String(t.ticket_id) } }), "n")
    : "";
  return `<section class="panel panel-internal" aria-labelledby="notes-title"><h2 id="notes-title">Internal notes</h2>` +
    `<p class="small">Only GEPER's support team sees these. They are never sent to the hospital.</p>${body}${add}</section>`;
}

// ---------- Safe fixes (GEPER's migration 0053) ----------

export const FIX_SETTINGS = Object.freeze({
  address_line1: "Address line 1", address_line2: "Address line 2", city: "City", region: "State or region", postal_code: "PIN or postal code", country: "Country (2 letters)",
});

// A person support may unlock or reset: not a system account, not disabled. GEPER refuses the rest (administrators reset each other).
function fixable(u) { return u && !u.is_system_account && !u.disabled; }
function isAdministrator(u) { return (u.roles || []).some((r) => String(r).toLowerCase() === "administrator"); }

export function safeFixesHtml(me, t, { users = [], settings = null } = {}) {
  const id = String(t.ticket_id);
  if (!can(me, "fix")) {
    return section("Safe fixes", notice("The hospital allowed fixes on this ticket. A support lead or admin can make them.", "info"));
  }
  const code = field("totp_code", "Authenticator code", { required: true, autocomplete: "one-time-code", inputmode: "numeric", maxlength: "32", hint: "A fresh code from your authenticator app." });
  const people = (users || []).filter(fixable);
  const unlockable = people.filter((u) => u.locked);
  const resettable = people.filter((u) => !isAdministrator(u));
  const opt = (u) => [String(u.user_id), `${u.full_name || u.email} (${u.email})`];
  const unlock = unlockable.length
    ? form("fix-unlock", field("staff_account_id", "Locked account", { options: unlockable.map(opt), required: true }) + code,
      { submit: "Unlock account", data: { id } })
    : empty("No account is locked right now.");
  const reset = resettable.length
    ? form("fix-reset", notice("This ends the person's sessions and emails them a link to choose a new password. You never see the link or the password. Administrators cannot be reset by support.", "warn") +
      field("staff_account_id", "Staff member", { options: resettable.map(opt), required: true }) + code,
      { submit: "Send sign-in reset", data: { id } })
    : empty("No account here can be reset by support.");
  const s = settings || {};
  const setting = form("fix-setting",
    field("setting", "Address field", { options: Object.entries(FIX_SETTINGS).map(([k, l]) => [k, `${l}: ${s[k] || "not set"}`]), required: true }) +
    field("value", "New value", { maxlength: "500", hint: "Leave empty to clear the field. Only the postal address can be changed here." }) + code,
    { submit: "Change address field", data: { id } });
  return `<section class="panel" aria-labelledby="fixes-title"><h2 id="fixes-title">Safe fixes</h2>` +
    `<p>Each fix needs a fresh authenticator code. Patient records, reports, roles and security settings can never be changed here.</p>` +
    `<div class="fix-grid"><div><h3>Unlock an account</h3>${scoped(unlock, "u")}</div><div><h3>Reset a sign-in</h3>${scoped(reset, "r")}</div><div><h3>Correct the postal address</h3>${scoped(setting, "s")}</div></div></section>`;
}

const ACTION_LABELS = Object.freeze({ staff_unlocked: "Unlocked", staff_sign_in_reset: "Sign-in reset sent", setting_changed: "Address changed" });

export function actionsDoneHtml(t) {
  const done = Array.isArray(t && t.support_actions) ? t.support_actions : [];
  if (!done.length) return "";
  const cols = [
    { label: "When", render: (a) => esc(fmtDateTime(a.created_at)) },
    { label: "Fix", render: (a) => esc(ACTION_LABELS[a.action] || a.action) },
    { label: "On", render: (a) => esc(a.target_name || (a.setting ? `${FIX_SETTINGS[a.setting] || a.setting}: ${a.old_value || "empty"} to ${a.new_value || "empty"}` : "")) },
    { label: "By", render: (a) => esc(a.operator_name || "GEPER support") },
  ];
  return section("Fixes made on this ticket", table(cols, done, { caption: "Fixes made on this ticket" }));
}

// What one fix did, in words, for the notice after it.
export function fixSummary(result) {
  const r = result || {};
  if (r.action === "staff_unlocked") return `Unlocked ${r.target_name || "the account"}. The administrator has been emailed.`;
  if (r.action === "staff_sign_in_reset") {
    return `Sent a sign-in reset to ${r.sent_to || "the person's own address"}${r.link_expires_at ? `. The link works until ${fmtDateTime(r.link_expires_at)}` : ""}. ${Number(r.sessions_ended) || 0} sessions ended.`;
  }
  if (r.action === "setting_changed") return `Changed ${FIX_SETTINGS[r.setting] || r.setting} to "${r.new_value || "empty"}".`;
  return "Done.";
}

// ---------- Soma ----------

// Soma's help on a ticket: a summary, similar solved tickets and a draft reply from GEPER's approved help notes.
// `soma` holds what Soma has answered on this ticket so far: { summary, similar, draft } (each optional).
// Soma never sends anything: a draft goes into the reply box for the person to check and send.
export function somaResultsHtml(soma = {}) {
  const out = [];
  if (soma.summary) {
    out.push(`<div class="soma-block"><h3>Summary</h3><p class="body-text">${esc(soma.summary.summary)}</p>` +
      (soma.summary.used_model ? "" : `<p class="small">Soma's model is off, so this is put together from the ticket's own words.</p>`) + `</div>`);
  }
  if (soma.similar) {
    const list = Array.isArray(soma.similar.tickets) ? soma.similar.tickets : [];
    out.push(`<div class="soma-block"><h3>Similar solved tickets</h3>` + (list.length
      ? `<ul class="soma-similar">${list.map((s) => `<li><a href="#/tickets/${encodeURIComponent(String(s.ticket_id))}"><code>${esc(s.reference)}</code> ${esc(s.subject)}</a>` +
        ` <span class="small">${esc(statusLabel(s.status))}${s.same_hospital ? ", same hospital" : ""}</span></li>`).join("")}</ul>`
      : `<p>No solved ticket looks like this one yet.</p>`) + `</div>`);
  }
  if (soma.draft) {
    const d = soma.draft;
    if (!d.draft) {
      out.push(`<div class="soma-block"><h3>Draft reply</h3><p>No approved help note fits this ticket, so Soma drafted nothing. Write the reply yourself, or approve a help note that covers it.</p></div>`);
    } else {
      const from = (d.sources || []).map((s) => esc(s.title)).join(", ");
      out.push(`<div class="soma-block"><h3>Draft reply</h3><p>Soma put a draft in the reply box${from ? `, from the help notes: ${from}` : ""}. Check every line before you send it. Nothing has been sent.</p></div>`);
    }
  }
  return out.join("");
}

export function somaHtml(me, t, soma = {}) {
  if (!can(me, "soma_read")) return "";
  const id = esc(String(t.ticket_id));
  const draftable = can(me, "soma_draft") && t.status !== "closed";
  const buttons =
    `<button type="button" class="btn" data-action="soma-summary" data-id="${id}">Summarise</button>` +
    `<button type="button" class="btn" data-action="soma-similar" data-id="${id}">Find similar solved tickets</button>` +
    (draftable ? `<button type="button" class="btn" data-action="soma-draft" data-id="${id}">Draft a reply</button>` : "");
  return `<section class="soma" aria-labelledby="soma-title"><div class="soma-head"><span class="soma-mark" aria-hidden="true"><i></i><i></i></span>` +
    `<h2 id="soma-title">Soma</h2><p class="small">Reads this ticket without patient details. It never sends anything.</p></div>` +
    `<div class="soma-actions">${buttons}</div><div id="soma-results" aria-live="polite">${somaResultsHtml(soma)}</div></section>`;
}

export function ticketHtml(me, t, { assignees = [], error = "", soma = {}, notes = null, notesError = "" } = {}) {
  const meId = me && me.operator_id;
  const id = String(t.ticket_id);
  const closed = t.status === "closed";
  const messages = Array.isArray(t.messages) ? t.messages : [];
  const mine = meId && t.assigned_operator_id === meId;

  // Status: a role that cannot close sees Closed only when the ticket already is.
  const statusChoices = STATUSES.filter((s) => s !== "closed" || can(me, "close") || t.status === "closed");
  const statusForm = can(me, "status")
    ? form("status", field("status", "Status", { options: statusChoices.map((s) => [s, STATUS_LABELS[s]]), value: t.status }),
      { submit: "Change status", data: { id }, className: "inline-form" })
    : "";

  let assign = "";
  if (can(me, "assign_any")) {
    const assigneeOpts = [["", "Nobody"], ...assignees.map((a) => [String(a.operator_id), a.display_name])];
    if (t.assigned_operator_id && !assignees.some((a) => String(a.operator_id) === String(t.assigned_operator_id))) {
      assigneeOpts.push([String(t.assigned_operator_id), t.assigned_name || "Current assignee"]);
    }
    const extra =
      (meId && !mine ? `<button type="button" class="btn" data-action="assign-me" data-id="${esc(id)}">Assign to me</button>` : "") +
      (t.assigned_operator_id ? `<button type="button" class="btn" data-action="unassign" data-id="${esc(id)}">Unassign</button>` : "");
    assign = form("assign", field("assignee_id", "Assign to", { options: assigneeOpts, value: t.assigned_operator_id || "" }),
      { submit: "Save assignment", data: { id }, extra, className: "inline-form" });
  } else if (can(me, "take")) {
    if (!t.assigned_operator_id) assign = `<button type="button" class="btn" data-action="assign-me" data-id="${esc(id)}">Take this ticket</button>`;
    else if (mine) assign = `<button type="button" class="btn" data-action="unassign" data-id="${esc(id)}">Give it back</button>`;
  }

  const facts = dl([
    ["Reference", `<code>${esc(t.reference)}</code>`],
    ["Hospital", esc(t.organisation_name)],
    ["Category", esc(categoryLabel(t.category))],
    ["Priority", priorityBadge(t.priority)],
    ["Status", statusBadge(t.status)],
    ["Raised by", esc(t.created_by_name || "Not recorded")],
    ["Raised", esc(fmtDateTime(t.created_at))],
    ["Last update", esc(fmtDateTime(t.updated_at))],
    ["Assigned to", esc(t.assigned_operator_id ? (mine ? "You" : t.assigned_name || "Another operator") : "Nobody")],
    ["Came in", esc(t.imported_at ? "Offline, by signed file" : "Online")],
    t.sla ? ["Response time", `${slaBadge(t.sla)}<br><span class="small">${esc(slaText(t.sla))}</span>`] : null,
  ]);

  const opening = `<li class="msg-hospital"><p class="msg-head"><strong>${esc(t.created_by_name ? `${t.created_by_name}, hospital administrator` : "Hospital administrator")}</strong>` +
    `<span class="small">${esc(fmtDateTime(t.created_at))}</span></p><p class="body-text">${esc(t.description)}</p></li>`;
  const thread = `<ol class="thread">${opening}${messages.map(messageHtml).join("")}</ol>` + (messages.length ? "" : `<p class="small thread-none">No replies yet.</p>`);

  let reply;
  if (!can(me, "reply")) {
    reply = notice("You have read-only access. A support agent, lead or admin can reply to this ticket and change it.", "info");
  } else if (closed) {
    reply = notice("This ticket is closed. Change its status to reopen it before you reply.", "info");
  } else {
    reply = form("reply",
      notice("Your reply goes to the hospital administrator who raised this ticket. Never ask for patient names, MRNs, dates of birth or report contents.", "warn") +
      field("body", "Reply", { type: "textarea", required: true, maxlength: "10000", rows: 5 }),
      { submit: "Send reply", data: { id } });
  }

  const back = `<a class="btn back-link" href="#/">Back to the list</a>`;
  return `<section class="detail" aria-labelledby="page-title">` +
    `<header class="detail-head">${back}<div class="detail-title"><p class="detail-ref"><code>${esc(t.reference)}</code> ${esc(categoryLabel(t.category))}, from ${esc(t.organisation_name || "a hospital")}</p>` +
    `<h1 id="page-title" tabindex="-1">${esc(t.subject || "Support ticket")}</h1></div>` +
    `<div class="detail-controls">${statusForm}${assign}</div></header>` +
    notice(error, "danger") +
    `<div class="detail-body"><div class="conversation">` +
    somaHtml(me, t, soma) +
    section("Conversation", thread) +
    (can(me, "note_read") ? notesHtml(me, t, notes, notesError) : "") +
    section("Attachment", attachmentHtml(t)) +
    offlineHtml(t) +
    (can(me, "access") ? section("Support access", supportAccessHtml(t)) : "") +
    (can(me, "help_note") ? helpNoteHtml(t) : "") +
    `</div><aside class="facts-panel" aria-label="Ticket details">${section("Details", facts)}</aside></div>` +
    `<div class="reply-dock">${reply}</div></section>`;
}

// ---------- Offline files ----------

// What one import did, in words.
export function importSummary(result) {
  const t = result && result.ticket;
  if (!t) return "The file was imported.";
  const ref = t.reference || "the ticket";
  if (result.created) return `Imported a new ticket, ${ref}, from ${t.organisation_name || "the hospital"}.`;
  const n = Number(result.messages_added) || 0;
  if (n === 0) return `${ref} was already up to date. Nothing new in the file.`;
  return `Added ${n} new ${n === 1 ? "message" : "messages"} from the hospital to ${ref}.`;
}

export function inboxSummary(result) {
  const imported = Number(result && result.imported) || 0;
  const refused = Number(result && result.refused) || 0;
  if (!imported && !refused) return "The inbox was empty. Nothing to import.";
  const parts = [];
  if (imported) parts.push(`Imported ${imported} ${imported === 1 ? "file" : "files"}`);
  if (refused) parts.push(`${refused} ${refused === 1 ? "file was" : "files were"} refused and set aside on the server`);
  return parts.join(". ") + ".";
}

// Ticket files from hospitals on their own servers: one a hospital emailed to support@geper.in, and the
// files hospitals on the approved link delivered by themselves.
export function filesHtml({ inbox = null, inboxError = "", lastTicket = null, canImport = true } = {}) {
  const importForm = form("import-file",
    notice("Use this for a ticket file a hospital emailed to support@geper.in. The server checks the hospital's signature before anything is saved.", "info") +
    field("file", "Ticket file", { type: "file", accept: ".json,application/json", hint: "The .json file the hospital exported from its support page." }) +
    field("text", "Or paste the file's text", { type: "textarea", rows: 4 }),
    { submit: "Import ticket file" });
  const opened = lastTicket && lastTicket.ticket_id
    ? `<p><a class="btn" href="#/tickets/${encodeURIComponent(String(lastTicket.ticket_id))}">Open ${esc(lastTicket.reference || "the ticket")}</a></p>`
    : "";

  const inboxCols = [
    { label: "Hospital", render: (f) => esc(f.organisation_name || f.org_id) },
    { label: "Ticket", render: (f) => f.reference ? `<code>${esc(f.reference)}</code>` : "Unknown" },
    { label: "Subject", render: (f) => esc(f.subject || "") },
    { label: "Sent", render: (f) => esc(fmtDateTime(f.issued_at)) },
  ];
  let inboxBody;
  if (inboxError) inboxBody = notice(inboxError, "warn");
  else if (!inbox) inboxBody = empty("The inbox could not be loaded.");
  else {
    const files = Array.isArray(inbox.files) ? inbox.files : [];
    inboxBody = table(inboxCols, files, { caption: "Files waiting in the link inbox", emptyText: "No files are waiting." }) +
      (files.length && canImport ? `<p><button type="button" class="btn btn-primary" data-action="import-inbox">Import all ${files.length} ${files.length === 1 ? "file" : "files"}</button></p>` : "");
  }

  return page("Offline files",
    opened +
    (canImport ? section("Import a ticket file", importForm) : notice("You have read-only access, so you can see the inbox but not import files.", "info")) +
    section("Approved link inbox", `<p>Files that hospitals on the approved link sent by themselves. Each one is checked when you import it, and a refused file is set aside.</p>${inboxBody}`),
    { lede: "Tickets from hospitals that run GEPER on their own servers." });
}

export function notFoundHtml(text = "That page was not found.") {
  return page("Not found", `<p>${esc(text)}</p><p><a href="#/">Back to tickets</a></p>`);
}

export function errorHtml(text) {
  return page("Something went wrong", notice(text, "danger") + `<p><a href="#/">Back to tickets</a></p>`);
}
