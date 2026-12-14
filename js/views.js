// Screens of the GEPER support console, as pure functions returning HTML, plus the queue's
// sorting and filtering. No DOM and no fetch here, so all of it can be tested with node --test.
import {
  esc, fmtDateTime, fmtBytes, label, qs,
  STATUS_LABELS, STATUS_TONES, CATEGORY_LABELS, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUSES, SOLVED_STATUSES,
} from "./util.js";
import { page, notice, badge, empty, table, dl, field, form, section } from "./ui.js";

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

// The query the queue sends for a set of filters. The list has no total, so ask for one more than a page.
export function queueQuery(filters, meId) {
  const f = filters || {};
  const offset = Math.max(0, parseInt(f.offset, 10) || 0);
  return qs({
    status: STATUSES.includes(f.status) ? f.status : "",
    org_id: f.org_id || "",
    assigned_to: f.assigned === "me" && meId ? meId : "",
    unassigned: f.assigned === "unassigned" ? "true" : "",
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
export const statusBadge = (s) => badge(statusLabel(s), STATUS_TONES[s] || "muted");
export const priorityBadge = (p) => badge(priorityLabel(p), PRIORITY_TONES[p] || "muted");

// ---------- Navigation ----------

export function navHtml(me, current) {
  if (!me) return "";
  const link = (href, text, here) => `<li><a href="${href}"${here ? ' aria-current="page"' : ""}>${esc(text)}</a></li>`;
  return `<ul>${link("#/", "Tickets", current === "" || current === "tickets" || current === "access")}${link("#/files", "Offline files", current === "files")}</ul>` +
    `<ul><li class="who">${esc(me.display_name || me.email)}</li><li><button type="button" class="link-button" data-action="sign-out">Sign out</button></li></ul>`;
}

// ---------- Sign-in ----------

export function signInHtml({ email = "", error = "" } = {}) {
  const inner =
    notice(error, "danger") +
    field("email", "Email", { type: "email", value: email, required: true, autocomplete: "username" }) +
    field("password", "Password", { type: "password", required: true, autocomplete: "current-password" }) +
    field("totp_code", "Authenticator code", { required: true, autocomplete: "one-time-code", inputmode: "numeric", maxlength: "32", hint: "The 6-digit code from your authenticator app, or one of your backup codes." });
  return `<div class="auth-card">${page("Sign in to GEPER support", form("signin", inner, { submit: "Sign in" }), { lede: "For GEPER platform operators only." })}</div>`;
}

// ---------- Queue ----------

function assignedText(t, meId) {
  if (!t.assigned_operator_id) return "Unassigned";
  if (meId && t.assigned_operator_id === meId) return "You";
  return t.assigned_name || "Another operator";
}

export function queueHtml(me, data, filters = {}, { hospitals = [] } = {}) {
  const meId = me && me.operator_id;
  const raw = (data && Array.isArray(data.tickets) ? data.tickets : []);
  const offset = Math.max(0, parseInt(filters.offset, 10) || 0);
  const hasMore = raw.length > PAGE_SIZE;
  const rows = sortTickets(filterTickets(raw.slice(0, PAGE_SIZE), { ...filters, meId }));

  const statusOpts = [["", "Any status"], ...STATUSES.map((s) => [s, STATUS_LABELS[s]])];
  const orgOpts = [["", "Any hospital"], ...hospitalOptions(raw, hospitals)];
  const assignOpts = [["", "Anyone"], ["me", "Assigned to me"], ["unassigned", "Unassigned"]];
  const filterForm = form("queue-filter",
    field("status", "Status", { options: statusOpts, value: filters.status || "" }) +
    field("org_id", "Hospital", { options: orgOpts, value: filters.org_id || "" }) +
    field("assigned", "Assigned to", { options: assignOpts, value: filters.assigned || "" }),
    { submit: "Show tickets", className: "filters" });

  const cols = [
    { label: "Reference", render: (t) => `<a href="#/tickets/${encodeURIComponent(String(t.ticket_id))}"><code>${esc(t.reference)}</code></a>` },
    { label: "Hospital", render: (t) => esc(t.organisation_name) },
    { label: "Subject", render: (t) => `${esc(t.subject)}${t.has_attachment ? ' <span class="small">(attachment)</span>' : ""}${t.imported_at ? ' <span class="small">(offline)</span>' : ""}` },
    { label: "Priority", render: (t) => priorityBadge(t.priority) },
    { label: "Status", render: (t) => statusBadge(t.status) },
    { label: "Assigned", render: (t) => esc(assignedText(t, meId)) },
    { label: "Updated", render: (t) => esc(fmtDateTime(t.updated_at)) },
  ];

  const base = { status: filters.status, org_id: filters.org_id, assigned: filters.assigned };
  const hrefFor = (o) => "#/" + qs({ ...base, offset: o || "" });
  const prev = offset > 0 ? `<a class="btn" href="${esc(hrefFor(Math.max(0, offset - PAGE_SIZE)))}">Previous</a>` : "";
  const next = hasMore ? `<a class="btn" href="${esc(hrefFor(offset + PAGE_SIZE))}">Next</a>` : "";
  const pager = prev || next
    ? `<nav class="pager" aria-label="Pages"><span>Tickets ${offset + 1} to ${offset + Math.min(raw.length, PAGE_SIZE)}</span>${prev}${next}</nav>`
    : "";

  const body = filterForm +
    (data && data.error ? notice(data.error, "danger") : "") +
    table(cols, rows, { caption: "Support tickets", emptyText: "No tickets match these filters." }) +
    pager;
  return page("Support tickets", body, { lede: "Tickets raised by hospital administrators. Urgent first, then the longest without an update." });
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
  return `<li${m.author_kind === "geper" ? ' class="msg-geper"' : ""}><p class="msg-head"><strong>${esc(authorText(m))}</strong>${when}</p><p class="body-text">${esc(m.body)}</p></li>`;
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
  return notice(`${g.granted_by_name || "A hospital administrator"} allowed access until ${fmtDateTime(g.expires_at)}. Everything you open is recorded in the hospital's audit log.`, "info") +
    `<p><a class="btn" href="#/access/${id}">View settings, users and error logs</a></p>`;
}

export function accessHtml(t, { settings = null, users = [], errors = [], error = "" } = {}) {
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
  return page("Support access", notice(error, "danger") +
    notice(`Allowed until ${fmtDateTime(t.support_access.expires_at)}. Read only. Every view is recorded in the hospital's audit log.`, "info") +
    section("Settings", settingsBlock) +
    section("Users", table(userCols, users, { caption: "Hospital users", emptyText: "No users." })) +
    section("Errors in the last 7 days", table(errCols, errors, { caption: "Recent errors", emptyText: "No errors recorded." })),
    { lede: `${t.reference || ""} from ${t.organisation_name || "a hospital"}`, actions: back });
}

export function ticketHtml(me, t, { assignees = [], error = "" } = {}) {
  const meId = me && me.operator_id;
  const id = String(t.ticket_id);
  const closed = t.status === "closed";
  const messages = Array.isArray(t.messages) ? t.messages : [];

  const facts = dl([
    ["Reference", `<code>${esc(t.reference)}</code>`],
    ["Hospital", esc(t.organisation_name)],
    ["Category", esc(categoryLabel(t.category))],
    ["Priority", priorityBadge(t.priority)],
    ["Status", statusBadge(t.status)],
    ["Raised by", esc(t.created_by_name || "Not recorded")],
    ["Raised", esc(fmtDateTime(t.created_at))],
    ["Last update", esc(fmtDateTime(t.updated_at))],
    ["Assigned to", esc(t.assigned_operator_id ? (t.assigned_operator_id === meId ? "You" : t.assigned_name || "Another operator") : "Nobody")],
    ["Came in", esc(t.imported_at ? "Offline, by signed file" : "Online")],
  ]);

  const thread = messages.length ? `<ol class="thread">${messages.map(messageHtml).join("")}</ol>` : empty("No replies yet.");

  const reply = closed
    ? notice("This ticket is closed. Change its status to reopen it before you reply.", "info")
    : form("reply",
      notice("Your reply goes to the hospital administrator who raised this ticket. Never ask for patient names, MRNs, dates of birth or report contents.", "warn") +
      field("body", "Reply", { type: "textarea", required: true, maxlength: "10000" }),
      { submit: "Send reply", data: { id } });

  const assigneeOpts = [["", "Nobody"], ...assignees.map((a) => [String(a.operator_id), a.display_name])];
  if (t.assigned_operator_id && !assignees.some((a) => String(a.operator_id) === String(t.assigned_operator_id))) {
    assigneeOpts.push([String(t.assigned_operator_id), t.assigned_name || "Current assignee"]);
  }
  const mine = meId && t.assigned_operator_id === meId;
  const assignExtra =
    (meId && !mine ? `<button type="button" class="btn" data-action="assign-me" data-id="${esc(id)}">Assign to me</button>` : "") +
    (t.assigned_operator_id ? `<button type="button" class="btn" data-action="unassign" data-id="${esc(id)}">Unassign</button>` : "");
  const assign = form("assign",
    field("assignee_id", "Assign to", { options: assigneeOpts, value: t.assigned_operator_id || "" }),
    { submit: "Save assignment", data: { id }, extra: assignExtra });

  const statusForm = form("status",
    field("status", "Status", { options: STATUSES.map((s) => [s, STATUS_LABELS[s]]), value: t.status }),
    { submit: "Change status", data: { id } });

  const main =
    section("Description", `<p class="body-text">${esc(t.description)}</p>`) +
    section("Attachment", attachmentHtml(t)) +
    offlineHtml(t) +
    section("Support access", supportAccessHtml(t)) +
    section("Thread", thread) +
    section("Reply to the hospital", reply);
  const side = section("Details", facts) + section("Assignment", assign) + section("Status", statusForm) + helpNoteHtml(t);

  const back = `<a class="btn" href="#/">Back to tickets</a>`;
  return page(t.subject || "Support ticket", notice(error, "danger") + `<div class="two-col"><div>${main}</div><div>${side}</div></div>`,
    { lede: `${t.reference || ""} from ${t.organisation_name || "a hospital"}`, actions: back });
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
export function filesHtml({ inbox = null, inboxError = "", lastTicket = null } = {}) {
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
      (files.length ? `<p><button type="button" class="btn btn-primary" data-action="import-inbox">Import all ${files.length} ${files.length === 1 ? "file" : "files"}</button></p>` : "");
  }

  return page("Offline files",
    opened +
    section("Import a ticket file", importForm) +
    section("Approved link inbox", `<p>Files that hospitals on the approved link sent by themselves. Each one is checked when you import it, and a refused file is set aside.</p>${inboxBody}`),
    { lede: "Tickets from hospitals that run GEPER on their own servers." });
}

export function notFoundHtml(text = "That page was not found.") {
  return page("Not found", `<p>${esc(text)}</p><p><a href="#/">Back to tickets</a></p>`);
}

export function errorHtml(text) {
  return page("Something went wrong", notice(text, "danger") + `<p><a href="#/">Back to tickets</a></p>`);
}
