// Relay screens for running the desk: metrics, the help notes Soma answers from, the support team and hospital setup.
// Pure functions returning HTML, like views.js. GEPER checks every act again with the person's own session; hiding a
// button here is a convenience, never the authority.
import { esc, fmtDateTime, qs } from "./util.js";
import { page, notice, badge, empty, table, dl, field, form, section, scoped } from "./ui.js";
import { can, ROLE_LABELS, PRIORITY_ORDER, priorityLabel, statusLabel } from "./views.js";

const code = (hint = "A fresh code from your authenticator app.") =>
  field("totp_code", "Authenticator code", { required: true, autocomplete: "one-time-code", inputmode: "numeric", maxlength: "32", hint });

// ---------- Metrics ----------

export function minutesText(m) {
  const n = Number(m);
  if (m === null || m === undefined || !Number.isFinite(n)) return "No data yet";
  if (n < 60) return `${Math.round(n)} min`;
  if (n < 48 * 60) return `${(n / 60).toFixed(1)} h`;
  return `${(n / 1440).toFixed(1)} days`;
}

export function percent(met, missed) {
  const a = Number(met) || 0;
  const b = Number(missed) || 0;
  return a + b ? `${Math.round((100 * a) / (a + b))}%` : "No data yet";
}

export const METRIC_DAYS = Object.freeze([7, 30, 90]);

function tile(label, value, hint = "") {
  return `<div class="tile"><p class="tile-label">${esc(label)}</p><p class="tile-value">${esc(value)}</p>${hint ? `<p class="small">${esc(hint)}</p>` : ""}</div>`;
}

export function metricsHtml(m, { days = 30, error = "" } = {}) {
  const picker = `<nav class="pager" aria-label="Period">${METRIC_DAYS.map((d) =>
    `<a class="btn" href="#/metrics${qs({ days: d })}"${Number(days) === d ? ' aria-current="page"' : ""}>Last ${d} days</a>`).join("")}</nav>`;
  if (!m) return page("Metrics", picker + notice(error || "The numbers could not be loaded.", "warn"));
  const now = `<div class="tiles">` +
    tile("Open now", m.open_total) +
    tile("Overdue now", m.overdue_now, "Past their response-time target") +
    tile("Due soon", m.due_soon_now) +
    tile("Unassigned", m.unassigned_open) + `</div>`;
  const period = `<div class="tiles">` +
    tile("Raised", m.raised) +
    tile("Solved", m.solved) +
    tile("Median first reply", minutesText(m.median_first_response_minutes)) +
    tile("Median time to solve", minutesText(m.median_resolution_minutes)) +
    tile("First reply on time", percent(m.first_response_met, m.first_response_missed), `${m.first_response_met} on time, ${m.first_response_missed} late`) +
    tile("Solved on time", percent(m.resolution_met, m.resolution_missed), `${m.resolution_met} on time, ${m.resolution_missed} late`) + `</div>`;
  const byStatus = Object.entries(m.open_by_status || {}).map(([k, n]) => ({ k: statusLabel(k), n }));
  const byPriority = PRIORITY_ORDER.map((p) => ({ k: priorityLabel(p), n: (m.open_by_priority || {})[p] || 0 }));
  const countCols = [{ label: "", render: (r) => esc(r.k) }, { label: "Open", render: (r) => esc(r.n) }];
  const hospitals = table([
    { label: "Hospital", render: (r) => esc(r.organisation_name) },
    { label: "Open tickets", render: (r) => esc(r.open) },
  ], m.open_by_hospital || [], { caption: "Open tickets by hospital", emptyText: "No open tickets." });
  const people = table([
    { label: "Assigned to", render: (r) => esc(r.operator_id ? r.name || "Team member" : "Nobody") },
    { label: "Open tickets", render: (r) => esc(r.open) },
  ], m.open_by_assignee || [], { caption: "Open tickets by assignee", emptyText: "No open tickets." });
  const replies = table([
    { label: "Team member", render: (r) => esc(r.name || "Team member") },
    { label: "Replies sent", render: (r) => esc(r.replies) },
  ], m.replies_by_operator || [], { caption: "Replies by team member", emptyText: "No replies in this period." });
  const targets = table([
    { label: "Priority", render: (r) => esc(priorityLabel(r.p)) },
    { label: "First reply within", render: (r) => esc(minutesText(r.first_response_minutes)) },
    { label: "Solved within", render: (r) => esc(minutesText(r.resolution_minutes)) },
  ], PRIORITY_ORDER.filter((p) => (m.targets || {})[p]).map((p) => ({ p, ...m.targets[p] })), { caption: "Response-time targets" });
  return page("Metrics",
    picker + notice(error, "danger") +
    section("Right now", now) +
    section(`Last ${m.days} days`, period) +
    `<div class="two-col">${section("Open by status", table(countCols, byStatus, { emptyText: "No open tickets." }))}${section("Open by priority", table(countCols, byPriority))}</div>` +
    `<div class="two-col">${section("Open by hospital", hospitals)}${section("Open by assignee", people)}</div>` +
    section("Replies sent in the period", replies) +
    section("Response-time targets", targets + `<p class="small">Counted on the clock, every day, from when a ticket is raised. A ticket waiting on the hospital does not count as late. GEPER sets these with CLINICAL_SUPPORT_SLA_TARGETS.</p>`),
    { lede: `Updated ${fmtDateTime(m.generated_at)}. Counts and times only, no ticket text.` });
}

// ---------- Help notes ----------

export function helpNotesHtml(data, { error = "" } = {}) {
  const notes = (data && Array.isArray(data.notes)) ? data.notes : [];
  const approved = notes.filter((n) => n.approved).length;
  const where = (data && data.directory) || "soma-chatbot/knowledge/geper-help";
  const intro = notice(
    `Soma drafts replies only from approved notes. ${approved} of ${notes.length} ${notes.length === 1 ? "note is" : "notes are"} approved. ` +
    `To approve one, read it here, then change its status line to "status: approved" in ${where} in the GEPER repository, as a reviewed change. Nothing on this page changes a note.`,
    approved ? "info" : "warn");
  const list = notes.length
    ? notes.map((n) => `<details class="panel note-review"><summary><strong>${esc(n.title)}</strong> ${badge(n.approved ? "Approved" : "Draft", n.approved ? "ok" : "warn")} <span class="small"><code>${esc(n.file)}</code></span></summary>` +
      `<p class="body-text">${esc(n.text)}</p></details>`).join("")
    : empty("No help notes were found on the server.");
  return page("Help notes", notice(error, "danger") + intro + list, { lede: "What Soma answers hospital administrators and support staff from." });
}

// ---------- Support team ----------

export const OPERATOR_ROLES = Object.freeze(["support_admin", "support_lead", "support_agent", "support_viewer"]);

export function operatorState(o) {
  if (!o) return "";
  if (o.status === "disabled") return "Disabled";
  if (o.status === "active") return o.locked_until && Date.parse(o.locked_until) > Date.now() ? "Active, locked" : "Active";
  if (!o.approved_by && !o.bootstrap_origin) return "Waiting for a second admin to approve";
  return o.activation_code_open ? "Activation code issued, not activated yet" : "Approved, needs an activation code";
}

export function teamHtml(me, operators, { error = "" } = {}) {
  const cols = [
    { label: "Name", render: (o) => `<a href="#/team/${encodeURIComponent(String(o.operator_id))}">${esc(o.display_name)}</a>` },
    { label: "Email", key: "email" },
    { label: "Role", render: (o) => esc(ROLE_LABELS[o.role] || o.role) },
    { label: "State", render: (o) => esc(operatorState(o)) },
    { label: "Authenticator", render: (o) => esc(o.second_factor_enrolled ? "Set up" : "Not set up") },
  ];
  const propose = form("operator-propose",
    notice("A second support admin has to approve a new member before they can get an activation code. You cannot approve your own proposal.", "info") +
    field("display_name", "Name", { required: true, maxlength: "200" }) +
    field("email", "Email", { type: "email", required: true, maxlength: "320", autocomplete: "off" }) +
    field("role", "Role", { options: OPERATOR_ROLES.map((r) => [r, ROLE_LABELS[r]]), value: "support_agent", required: true }) +
    code(),
    { submit: "Propose team member" });
  return page("Support team", notice(error, "danger") +
    section("Team members", table(cols, operators || [], { caption: "Support team members", emptyText: "Nobody yet." })) +
    (can(me, "team") ? section("Add a team member", propose) : ""),
    { lede: "GEPER's own support staff. Admins run the team, leads assign and close, agents work tickets, viewers read." });
}

export function operatorHtml(me, o, { issued = null, error = "" } = {}) {
  const back = `<a class="btn" href="#/team">Back to the team</a>`;
  const self = me && String(me.operator_id) === String(o.operator_id);
  const id = String(o.operator_id);
  const facts = dl([
    ["Email", esc(o.email)],
    ["Role", esc(ROLE_LABELS[o.role] || o.role)],
    ["State", esc(operatorState(o))],
    ["Authenticator", esc(o.second_factor_enrolled ? "Set up" : "Not set up")],
    ["Added", esc(fmtDateTime(o.created_at))],
    o.approved_at ? ["Approved", esc(fmtDateTime(o.approved_at))] : null,
    o.disabled_at ? ["Disabled", `${esc(fmtDateTime(o.disabled_at))}${o.disabled_reason ? `<br><span class="small">${esc(o.disabled_reason)}</span>` : ""}`] : null,
  ]);
  const shown = issued
    ? notice(`Activation code for ${o.email}: ${issued.activation_code}. It works until ${fmtDateTime(issued.expires_at)} and is shown only this once. Give it to them by a route you trust, never by email alone.`, "warn")
    : "";
  const acts = [];
  if (can(me, "team") && !self) {
    if (o.status === "pending_activation" && !o.approved_by && !o.bootstrap_origin) {
      acts.push(section("Approve", form("operator-approve", `<p>Approve ${esc(o.display_name)} as ${esc(ROLE_LABELS[o.role] || o.role)}. GEPER refuses if you proposed them.</p>` + code(),
        { submit: "Approve", data: { id } })));
    }
    if (o.status === "pending_activation" && (o.approved_by || o.bootstrap_origin)) {
      acts.push(section("Activation code", form("operator-code", `<p>Make a one-time code ${esc(o.display_name)} uses to set a password and an authenticator. A new code replaces any earlier one.</p>` + code(),
        { submit: "Make activation code", data: { id } })));
    }
    if (o.status === "active" || o.status === "disabled") {
      const off = o.status === "active";
      acts.push(section(off ? "Disable" : "Enable again", form("operator-disabled",
        `<input type="hidden" name="disabled" value="${off ? "true" : "false"}">` +
        (off ? `<p>Disabling ends their sessions at once.</p>` : "") +
        field("reason", "Reason", { required: true, maxlength: "500" }) + code(),
        { submit: off ? "Disable account" : "Enable account", data: { id } })));
    }
    if (o.status === "active") {
      const methods = [["in_person_id_check", "In-person ID check"], ["video_id_check", "Video ID check"], ["hospital_hr_confirmation", "HR confirmation"]];
      const verify = field("method", "How you checked who they are", { options: methods, required: true }) +
        field("reference", "Reference", { required: true, maxlength: "200", hint: "For example the ID document type and last digits, or the HR ticket." }) +
        field("verified_by", "Checked by", { required: true, maxlength: "120" }) + code();
      acts.push(section("Replace a lost authenticator",
        `<p>Two different support admins are needed. The first records how the person's identity was checked; the second approves, which clears the authenticator and makes an activation code.</p>` +
        form("mfa-request", verify, { submit: "Record identity check", data: { id } }) +
        scoped(form("mfa-approve", verify, { submit: "Approve and make activation code", data: { id } }), "g")));
    }
  }
  if (self) acts.push(notice("This is your own account. Another support admin changes it.", "info"));
  return page(o.display_name || o.email, notice(error, "danger") + shown + section("Details", facts) + acts.map((a, i) => scoped(a, `a${i}`)).join(""), { actions: back, lede: "Support team member" });
}

// ---------- Hospitals ----------

export const ORG_STATUS_LABELS = Object.freeze({ pending: "Being set up", active: "Active", suspended: "Suspended" });
const ORG_STATUS_TONES = Object.freeze({ pending: "warn", active: "ok", suspended: "danger" });
export const orgStatusBadge = (s) => badge(ORG_STATUS_LABELS[s] || s, ORG_STATUS_TONES[s] || "muted");

export const PROFILE_FIELDS = Object.freeze([
  ["address_line1", "Address line 1", 200], ["address_line2", "Address line 2", 200], ["city", "City", 100], ["region", "State", 100],
  ["postal_code", "PIN code", 20], ["country", "Country (2 capital letters, IN for India)", 2], ["phone", "Phone", 40],
  ["general_email", "General email", 320], ["external_reference", "Your reference", 200],
]);

export function hospitalsHtml(me, data, { q = "", status = "", error = "" } = {}) {
  const items = (data && Array.isArray(data.items)) ? data.items : [];
  const filter = form("hospital-filter",
    field("q", "Name or code", { value: q, maxlength: "100" }) +
    field("status", "Status", { options: [["", "Any"], ...Object.entries(ORG_STATUS_LABELS)], value: status }),
    { submit: "Show hospitals", className: "inline-form" });
  const cols = [
    { label: "Hospital", render: (o) => `<a href="#/hospitals/${encodeURIComponent(String(o.org_id))}">${esc(o.name)}</a>` },
    { label: "Code", render: (o) => `<code>${esc(o.org_code)}</code>` },
    { label: "Status", render: (o) => orgStatusBadge(o.status) },
    { label: "City", render: (o) => esc(o.city || "") },
    { label: "First administrator", render: (o) => esc(inviteState(o.initial_administrator_invitation)) },
  ];
  const actions = can(me, "hospitals") ? `<a class="btn btn-primary" href="#/hospitals/new">Add a hospital</a>` : "";
  return page("Hospitals", notice(error, "danger") + filter + table(cols, items, { caption: "Hospitals", emptyText: "No hospitals match." }) +
    (can(me, "hospitals") ? "" : notice("Only support admins set up hospitals. You can read them.", "info")),
    { lede: "Profile and status only. No staff, patients or reports.", actions });
}

export function inviteState(inv) {
  if (!inv) return "Not invited";
  const s = { pending: "Invited, not accepted yet", accepted: "Accepted", revoked: "Invitation revoked", expired: "Invitation expired" }[inv.status];
  return s || inv.status;
}

function profileFields(o = {}) {
  return PROFILE_FIELDS.map(([k, l, max]) => field(k, l, { value: o[k] || "", maxlength: String(max) })).join("") +
    field("contact_name", "Authorised contact name", { value: (o.authorised_contact || {}).name || "", maxlength: "200" }) +
    field("contact_email", "Authorised contact email", { type: "email", value: (o.authorised_contact || {}).email || "", maxlength: "320" }) +
    field("contact_phone", "Authorised contact phone", { value: (o.authorised_contact || {}).phone || "", maxlength: "40" }) +
    field("deployment_label", "Deployment", { value: (o.deployment || {}).label || "", maxlength: "100", hint: "For example GEPER shared servers, or on-site." }) +
    field("deployment_notes", "Deployment notes", { type: "textarea", rows: 3, value: (o.deployment || {}).notes || "", maxlength: "2000" });
}

// Form values -> the platform's profile body. An empty field is sent as null (cleared) only when editing.
export function profileBody(v, { editing = false } = {}) {
  const out = {};
  const put = (target, key, raw) => {
    const s = typeof raw === "string" ? raw.trim() : "";
    if (s) target[key] = key === "country" ? s.toUpperCase() : s;
    else if (editing) target[key] = null;
  };
  for (const [k] of PROFILE_FIELDS) put(out, k, v[k]);
  const contact = {};
  put(contact, "name", v.contact_name); put(contact, "email", v.contact_email); put(contact, "phone", v.contact_phone);
  if (Object.keys(contact).length) out.authorised_contact = contact;
  const dep = {};
  put(dep, "label", v.deployment_label); put(dep, "notes", v.deployment_notes);
  if (Object.keys(dep).length) out.deployment = dep;
  return out;
}

export function newHospitalHtml({ error = "", values = {} } = {}) {
  return page("Add a hospital", notice(error, "danger") + form("hospital-new",
    field("name", "Hospital name", { required: true, maxlength: "200", value: values.name || "" }) +
    field("org_code", "Short code", { maxlength: "64", value: values.org_code || "", hint: "Lower-case letters, digits and hyphens, for example city-hospital-chennai. Leave empty to have one made." }) +
    profileFields(values),
    { submit: "Add hospital" }), { lede: "The hospital starts as being set up, with no staff. Invite its first administrator next.", actions: `<a class="btn" href="#/hospitals">Back to hospitals</a>` });
}

export function hospitalHtml(me, o, { invitations = [], issued = null, error = "" } = {}) {
  const id = String(o.org_id);
  const manage = can(me, "hospitals");
  const address = [o.address_line1, o.address_line2, o.city, o.region, o.postal_code, o.country].filter(Boolean).join(", ");
  const facts = dl([
    ["Status", orgStatusBadge(o.status)],
    ["Code", `<code>${esc(o.org_code)}</code>`],
    ["Address", esc(address || "Not set")],
    ["Phone", esc(o.phone || "Not set")],
    ["General email", esc(o.general_email || "Not set")],
    ["Authorised contact", esc([(o.authorised_contact || {}).name, (o.authorised_contact || {}).email, (o.authorised_contact || {}).phone].filter(Boolean).join(", ") || "Not set")],
    ["Deployment", esc((o.deployment || {}).label || "Not set")],
    ["Registered", esc(fmtDateTime(o.created_at))],
    o.status_reason ? ["Last status change", `${esc(fmtDateTime(o.status_changed_at))}<br><span class="small">${esc(o.status_reason)}</span>`] : null,
    o.reactivation_requested_at ? ["Reactivation requested", `${esc(fmtDateTime(o.reactivation_requested_at))}<br><span class="small">${esc(o.reactivation_reason || "")}</span>`] : null,
  ]);
  const shown = issued
    ? notice(`Invitation token for ${issued.email || "the administrator"}: ${issued.activation_token}. It works until ${fmtDateTime(issued.expires_at)} and is shown only this once. Hand it over by a route the hospital trusts.`, "warn")
    : "";
  const invCols = [
    { label: "Email", key: "email" },
    { label: "State", render: (i) => esc(inviteState({ status: i.state || i.status })) },
    { label: "Expires", render: (i) => esc(fmtDateTime(i.expires_at)) },
    { label: "Sent", render: (i) => esc(`${fmtDateTime(i.last_sent_at)}${i.resend_count ? `, resent ${i.resend_count}` : ""}`) },
    { label: "", render: (i) => manage && (i.state || i.status) === "pending"
      ? `<button type="button" class="btn" data-action="invite-revoke" data-org="${esc(id)}" data-id="${esc(i.invitation_id)}">Revoke</button>` : "" },
  ];
  const parts = [section("Details", facts), section("First administrator", table(invCols, invitations, { caption: "Invitations", emptyText: "No invitation yet." }))];
  if (manage) {
    const open = invitations.find((i) => ["pending", "expired"].includes(i.state || i.status));
    parts.push(section(open ? "Send the invitation again" : "Invite the first administrator", open
      ? form("invite-resend", `<p>A new token replaces the old one for ${esc(open.email)}, which stops working at once.</p>` +
        field("expires_in_hours", "Valid for (hours)", { type: "number", value: "72", hint: "1 to 336 hours." }) + code(),
        { submit: "Make a new token", data: { org: id, id: String(open.invitation_id) } })
      : form("invite", field("email", "Administrator's email", { type: "email", required: true, maxlength: "320" }) +
        field("expires_in_hours", "Valid for (hours)", { type: "number", value: "72", hint: "1 to 336 hours." }) + code(),
        { submit: "Make invitation", data: { org: id } })));
    parts.push(`<details class="panel"><summary><strong>Edit details</strong></summary>` + form("hospital-edit",
      `<input type="hidden" name="expected_updated_at" value="${esc(o.updated_at)}">` +
      field("name", "Hospital name", { required: true, maxlength: "200", value: o.name }) + profileFields(o),
      { submit: "Save details", data: { org: id } }) + `</details>`);
    if (o.status !== "suspended") {
      parts.push(section("Suspend", form("hospital-suspend",
        notice("Suspending signs out every member of staff and every patient of this hospital at once.", "warn") +
        field("reason", "Reason", { required: true, maxlength: "500" }) + code(), { submit: "Suspend hospital", data: { org: id } })));
    } else {
      parts.push(section("Reactivate",
        `<p>Two different people are needed: one records the request, another reactivates within 72 hours.</p>` +
        (o.reactivation_requested_at
          ? form("hospital-reactivate", field("reason", "Reason", { required: true, maxlength: "500" }) + code(), { submit: "Reactivate hospital", data: { org: id } })
          : form("hospital-reactivation-request", field("reason", "Reason", { required: true, maxlength: "500" }) + code(), { submit: "Request reactivation", data: { org: id } }))));
    }
  }
  return page(o.name, notice(error, "danger") + shown + parts.map((x, i) => scoped(x, `h${i}`)).join(""), { actions: `<a class="btn" href="#/hospitals">Back to hospitals</a>`, lede: ORG_STATUS_LABELS[o.status] || o.status });
}
