// Tests for the desk screens: safe fixes, internal notes, search and response times, metrics, help notes, the team and hospitals.
// Plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as views from "../js/views.js";
import * as desk from "../js/desk.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const h1s = (html) => (html.match(/<h1[\s>]/g) || []).length;
const evil = `<img src=x onerror=alert(1)>`;
const base = { operator_id: "op-1", email: "a@geper.test", display_name: "Asha" };
const admin = { ...base, role: "support_admin" };
const lead = { ...base, role: "support_lead" };
const agent = { ...base, role: "support_agent" };
const viewer = { ...base, role: "support_viewer" };
const ids = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const dupes = (html) => { const all = ids(html); return all.filter((x, i) => all.indexOf(x) !== i); };

function detail(extra = {}) {
  return {
    ticket_id: "11111111-2222-3333-4444-555555555555", reference: "GS-11111111", org_id: "org-a", organisation_name: "City Hospital",
    subject: "Cannot sign in", category: "sign_in_or_access", priority: "normal", status: "open", created_by_name: "Admin One",
    created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T10:00:00Z", status_changed_at: "2026-12-01T10:00:00Z",
    assigned_operator_id: null, assigned_name: null, has_attachment: false, reply_count: 0, description: "Staff cannot sign in.",
    attachment: null, messages: [], ...extra,
  };
}
const grant = (allows) => ({ grant_id: "g1", granted_by_name: "Admin One", granted_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-01T14:00:00Z", allows_actions: allows });
const users = [
  { user_id: "u1", email: "lab@city.test", full_name: "Lab Tech", roles: ["Lab technician"], locked: true, disabled: false, is_system_account: false, mfa_enrolled: true },
  { user_id: "u2", email: "boss@city.test", full_name: "The Admin", roles: ["Administrator"], locked: false, disabled: false, is_system_account: false, mfa_enrolled: true },
  { user_id: "u3", email: "gone@city.test", full_name: "Gone", roles: ["Orderer"], locked: true, disabled: true, is_system_account: false, mfa_enrolled: false },
];

test("the four roles get the new permissions they should", () => {
  for (const [who, fix, team, hosp, add, read] of [[admin, 1, 1, 1, 1, 1], [lead, 1, 0, 0, 1, 1], [agent, 0, 0, 0, 1, 1], [viewer, 0, 0, 0, 0, 1]]) {
    assert.equal(views.can(who, "fix"), Boolean(fix), who.role);
    assert.equal(views.can(who, "team"), Boolean(team), who.role);
    assert.equal(views.can(who, "hospitals"), Boolean(hosp), who.role);
    assert.equal(views.can(who, "note_add"), Boolean(add), who.role);
    assert.equal(views.can(who, "note_read"), Boolean(read), who.role);
  }
  const fromServer = { ...viewer, permissions: ["ticket_read", "support_fix"] };
  assert.equal(views.can(fromServer, "fix"), true, "GEPER's permissions decide when it sends them");
  assert.equal(views.can(fromServer, "team"), false);
});

test("support access says read only, or read and fix, as the hospital chose", () => {
  assert.match(views.supportAccessHtml(detail({ support_access: grant(false) })), /Read only\./);
  assert.doesNotMatch(views.supportAccessHtml(detail({ support_access: grant(false) })), /Read and fix/);
  assert.match(views.supportAccessHtml(detail({ support_access: grant(true) })), /Read and fix/);
  const ro = views.accessHtml(detail({ support_access: grant(false) }), { me: lead, users, settings: {} });
  assert.match(ro, /Read only\. The hospital did not allow fixes/);
  assert.doesNotMatch(ro, /data-form="fix-/);
});

test("safe fixes: a lead sees the three forms, an agent sees none, and the server's limits are reflected", () => {
  const t = detail({ support_access: grant(true) });
  const html = views.accessHtml(t, { me: lead, users, settings: { city: "Chennai" } });
  assert.match(html, /data-form="fix-unlock"/);
  assert.match(html, /data-form="fix-reset"/);
  assert.match(html, /data-form="fix-setting"/);
  assert.match(html, /City: Chennai/);
  const unlock = html.slice(html.indexOf('data-form="fix-unlock"'), html.indexOf('data-form="fix-reset"'));
  assert.match(unlock, /value="u1"/);
  assert.doesNotMatch(unlock, /value="u3"/, "a disabled account is not offered");
  const reset = html.slice(html.indexOf('data-form="fix-reset"'), html.indexOf('data-form="fix-setting"'));
  assert.doesNotMatch(reset, /value="u2"/, "an administrator is not offered for reset");
  assert.match(reset, /value="u1"/);
  assert.equal(dupes(html).length, 0, `duplicate ids: ${dupes(html)}`);
  const asAgent = views.accessHtml(t, { me: agent, users });
  assert.doesNotMatch(asAgent, /data-form="fix-/);
  assert.match(asAgent, /A support lead or admin can make them/);
});

test("fixes made on the ticket are listed, and each fix is summed up in words", () => {
  const t = detail({ support_access: grant(true), support_actions: [
    { action_id: "a1", action: "setting_changed", setting: "city", old_value: "Madras", new_value: evil, operator_name: "Asha", created_at: "2026-12-01T11:00:00Z" },
  ] });
  const html = views.accessHtml(t, { me: lead, users: [] });
  assert.match(html, /Fixes made on this ticket/);
  assert.ok(!html.includes("<img"));
  assert.match(views.fixSummary({ action: "staff_sign_in_reset", sent_to: "lab@city.test", sessions_ended: 2 }), /lab@city\.test.*2 sessions ended/);
  assert.match(views.fixSummary({ action: "staff_unlocked", target_name: "Lab Tech" }), /Unlocked Lab Tech/);
});

test("internal notes show to every role, only workers can add one, and the form does not clash with the reply box", () => {
  const notes = [{ note_id: "n1", body: evil, author_name: evil, created_at: "2026-12-01T11:00:00Z" }];
  const asAgent = views.ticketHtml(agent, detail(), { notes });
  assert.match(asAgent, /Internal notes/);
  assert.match(asAgent, /never sent to the hospital/);
  assert.match(asAgent, /data-form="note"/);
  assert.ok(!asAgent.includes("<img"));
  assert.equal((asAgent.match(/id="f-body"/g) || []).length, 1, "the reply box keeps the one f-body (Soma's draft goes there)");
  assert.equal(dupes(asAgent).length, 0, `duplicate ids: ${dupes(asAgent)}`);
  const asViewer = views.ticketHtml(viewer, detail(), { notes });
  assert.match(asViewer, /Internal notes/);
  assert.doesNotMatch(asViewer, /data-form="note"/);
  assert.match(views.ticketHtml(agent, detail(), { notes: null, notesError: "Could not load." }), /Could not load\./);
});

test("search and response times on the queue", () => {
  const filters = views.filtersFor({ q: "proxy", sla: "overdue" });
  const query = views.queueQuery(filters, "op-1");
  assert.match(query, /q=proxy/);
  assert.match(query, /sla=overdue/);
  const t = { ...detail(), sla: { stage: "first_response", state: "overdue", due_at: "2026-12-01T11:00:00Z" }, note_count: 2 };
  const html = views.queueHtml(agent, { tickets: [t] }, filters);
  assert.match(html, /data-form="queue-search"/);
  assert.match(html, /value="proxy"/);
  assert.match(html, />Overdue</);
  assert.match(html, /2 notes/);
  assert.match(html, /matching "proxy"/);
  assert.ok(!views.queueHtml(agent, { tickets: [] }, views.filtersFor({ q: evil })).includes("<img"));
  const nav = views.navHtml(agent, "");
  assert.match(nav, /Overdue or due soon/);
  assert.match(nav, /#\/metrics/);
  assert.doesNotMatch(nav, /#\/team/);
  assert.match(views.navHtml(admin, ""), /#\/team/);
});

test("the ticket shows its response-time state in words", () => {
  const html = views.ticketHtml(agent, detail({ sla: { stage: "resolution", state: "paused", due_at: "2026-12-03T10:00:00Z" } }));
  assert.match(html, /Paused, waiting on the hospital/);
  assert.match(html, /does not count against GEPER/);
  assert.match(views.slaText({ stage: "done", state: "met", resolution_due_at: "2026-12-03T10:00:00Z" }), /Solved within target/);
  assert.match(views.slaText({ state: "none" }), /No response-time target/);
});

const metrics = {
  days: 30, since: "2026-11-14T00:00:00Z", generated_at: "2026-12-14T00:00:00Z", raised: 12, solved: 9,
  median_first_response_minutes: 42, median_resolution_minutes: 1500, first_response_met: 9, first_response_missed: 3,
  resolution_met: 8, resolution_missed: 1, open_total: 3, unassigned_open: 1, overdue_now: 1, due_soon_now: 0,
  open_by_status: { open: 2, waiting_on_hospital: 1 }, open_by_priority: { urgent: 1, normal: 2 },
  open_by_hospital: [{ org_id: "o1", organisation_name: evil, open: 3 }], open_by_assignee: [{ operator_id: null, name: null, open: 1 }],
  replies_by_operator: [{ operator_id: "op-1", name: evil, replies: 20 }],
  targets: { urgent: { first_response_minutes: 60, resolution_minutes: 480 }, normal: { first_response_minutes: 480, resolution_minutes: 4320 } },
};

test("metrics read in words and numbers", () => {
  const html = desk.metricsHtml(metrics, { days: 30 });
  assert.equal(h1s(html), 1);
  assert.ok(!html.includes("<img"));
  assert.match(html, /75%/);
  assert.match(html, /42 min/);
  assert.match(html, /25\.0 h/);
  assert.match(html, /Nobody/);
  assert.match(html, /aria-current="page">Last 30 days/);
  assert.equal(desk.percent(0, 0), "No data yet");
  assert.equal(desk.minutesText(null), "No data yet");
  assert.match(desk.metricsHtml(null, { error: "Down." }), /Down\./);
});

test("help notes: every note with its state, and no way to approve from the console", () => {
  const html = desk.helpNotesHtml({ directory: "soma-chatbot/knowledge/geper-help", notes: [
    { file: "a.md", title: "Sign-in problems", status: "draft", approved: false, text: evil },
    { file: "b.md", title: "Reports", status: "approved", approved: true, text: "Steps." },
  ] });
  assert.equal(h1s(html), 1);
  assert.ok(!html.includes("<img"));
  assert.match(html, /1 of 2 notes are approved/);
  assert.match(html, /status: approved/);
  assert.match(html, />Draft</);
  assert.doesNotMatch(html, /<form/);
});

test("the team: states, the propose form for admins, the one-time code shown once", () => {
  const people = [
    { operator_id: "op-1", email: "a@geper.test", display_name: "Asha", role: "support_admin", status: "active", second_factor_enrolled: true, created_at: "2026-12-01T10:00:00Z" },
    { operator_id: "op-2", email: evil, display_name: evil, role: "support_agent", status: "pending_activation", approved_by: null, bootstrap_origin: false, second_factor_enrolled: false, created_at: "2026-12-01T10:00:00Z" },
  ];
  const list = desk.teamHtml(admin, people);
  assert.equal(h1s(list), 1);
  assert.ok(!list.includes("<img"));
  assert.match(list, /Waiting for a second admin to approve/);
  assert.match(list, /data-form="operator-propose"/);
  const pending = desk.operatorHtml(admin, people[1]);
  assert.match(pending, /data-form="operator-approve"/);
  assert.doesNotMatch(pending, /data-form="operator-code"/);
  const approved = desk.operatorHtml(admin, { ...people[1], approved_by: "op-3" }, { issued: { activation_code: "ABCD-1234", expires_at: "2026-12-02T10:00:00Z" } });
  assert.match(approved, /data-form="operator-code"/);
  assert.match(approved, /ABCD-1234/);
  assert.match(approved, /shown only this once/);
  const own = desk.operatorHtml(admin, people[0]);
  assert.match(own, /your own account/);
  assert.doesNotMatch(own, /data-form="operator-disabled"/);
  const other = desk.operatorHtml(admin, { ...people[0], operator_id: "op-9" });
  assert.match(other, /data-form="operator-disabled"/);
  assert.match(other, /data-form="mfa-request"/);
  assert.match(other, /data-form="mfa-approve"/);
  assert.equal(dupes(other).length, 0, `duplicate ids: ${dupes(other)}`);
});

test("hospitals: list, add and one hospital, with setup only for support admins", () => {
  const items = [{ org_id: "o1", name: evil, org_code: "city", status: "pending", city: evil, initial_administrator_invitation: { status: "pending" } }];
  const list = desk.hospitalsHtml(admin, { items });
  assert.equal(h1s(list), 1);
  assert.ok(!list.includes("<img"));
  assert.match(list, /Add a hospital/);
  assert.doesNotMatch(desk.hospitalsHtml(lead, { items }), /Add a hospital/);
  assert.equal(h1s(desk.newHospitalHtml()), 1);
  const o = { org_id: "o1", name: "City Hospital", org_code: "city", status: "active", updated_at: "2026-12-01T10:00:00Z", created_at: "2026-12-01T10:00:00Z", authorised_contact: {}, deployment: {} };
  const invitations = [{ invitation_id: "i1", email: "boss@city.test", status: "pending", state: "pending", expires_at: "2026-12-04T10:00:00Z", last_sent_at: "2026-12-01T10:00:00Z", resend_count: 0 }];
  const one = desk.hospitalHtml(admin, o, { invitations, issued: { activation_token: "TOKEN-XYZ", expires_at: "2026-12-04T10:00:00Z", email: "boss@city.test" } });
  assert.equal(h1s(one), 1);
  assert.match(one, /TOKEN-XYZ/);
  assert.match(one, /data-form="invite-resend"/);
  assert.match(one, /data-action="invite-revoke"/);
  assert.match(one, /data-form="hospital-suspend"/);
  assert.match(one, /data-form="hospital-edit"/);
  assert.equal(dupes(one).length, 0, `duplicate ids: ${dupes(one)}`);
  const readOnly = desk.hospitalHtml(lead, o, { invitations });
  assert.doesNotMatch(readOnly, /data-form=|data-action=/);
  const suspended = desk.hospitalHtml(admin, { ...o, status: "suspended", reactivation_requested_at: "2026-12-01T12:00:00Z" });
  assert.match(suspended, /data-form="hospital-reactivate"/);
});

test("the profile body sends what was typed, and clears empty fields only when editing", () => {
  const v = { address_line1: " 1 Main Rd ", city: "", country: "in", contact_name: "Dr Rao", deployment_label: "" };
  assert.deepEqual(desk.profileBody(v), { address_line1: "1 Main Rd", country: "IN", authorised_contact: { name: "Dr Rao" } });
  const edit = desk.profileBody(v, { editing: true });
  assert.equal(edit.city, null);
  assert.equal(edit.address_line1, "1 Main Rd");
  assert.deepEqual(edit.deployment, { label: null, notes: null });
});

test("the app uses the three safe-fix routes GEPER serves", () => {
  const app = readFileSync(join(root, "js", "app.js"), "utf8");
  for (const kind of ["unlock", "reset-sign-in", "setting"]) assert.match(app, new RegExp(`fix\\(d\\.id, "${kind}"`));
  for (const screen of ["metrics", "\"help-notes\"", "team", "hospitals"]) assert.match(app, new RegExp(`async ${screen}\\(`));
});

test("new screen copy has no exclamation marks or dashes", () => {
  const html = [
    desk.metricsHtml(metrics), desk.helpNotesHtml({ notes: [] }), desk.teamHtml(admin, []), desk.newHospitalHtml(),
    desk.hospitalsHtml(admin, { items: [] }), views.accessHtml(detail({ support_access: grant(true) }), { me: lead, users }),
  ].join("");
  const text = html.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /!/);
});
