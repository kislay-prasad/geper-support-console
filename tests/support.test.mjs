// Support console tests: plain `node --test`, no DOM. Data here is made up for the test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as views from "../js/views.js";
import { esc, qs, STATUS_LABELS, CATEGORY_LABELS, PRIORITY_LABELS } from "../js/util.js";
import { ApiError, parseError, friendlyMessage, signInMessage, createClient, CODE_MESSAGES } from "../js/api.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const h1s = (html) => (html.match(/<h1[\s>]/g) || []).length;
const me = { operator_id: "op-1", email: "a@geper.test", display_name: "Asha", role: "operator" };
const lead = { ...me, role: "support_lead" };
const viewer = { ...me, role: "support_viewer" };

function ticket(extra = {}) {
  return {
    ticket_id: "11111111-2222-3333-4444-555555555555", reference: "GS-11111111", org_id: "org-a", organisation_name: "City Hospital",
    subject: "Cannot sign in", category: "sign_in_or_access", priority: "normal", status: "open", created_by_name: "Admin One",
    created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-02T10:00:00Z", status_changed_at: "2026-12-01T10:00:00Z",
    assigned_operator_id: null, assigned_name: null, has_attachment: false, reply_count: 0, ...extra,
  };
}
function detail(extra = {}) {
  return { ...ticket(), description: "Staff cannot sign in since this morning.", attachment: null, messages: [], ...extra };
}

test("esc escapes the five HTML characters and blanks null", () => {
  assert.equal(esc(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  assert.equal(esc(null), "");
  assert.equal(esc(undefined), "");
  assert.equal(esc(0), "0");
});

test("every screen escapes server text", () => {
  const evil = `<img src=x onerror=alert(1)>`;
  const t = ticket({ subject: evil, organisation_name: evil, reference: evil, assigned_operator_id: "op-2", assigned_name: evil, created_by_name: evil, org_id: evil });
  const q = views.queueHtml(me, { tickets: [t] }, {}, { hospitals: [[evil, evil]] });
  assert.ok(!q.includes("<img"), "queue must escape");
  const d = views.ticketHtml(me, detail({
    subject: evil, organisation_name: evil, reference: evil, description: evil, created_by_name: evil, assigned_operator_id: "op-2", assigned_name: evil,
    attachment: { file_name: evil, content_type: evil, size_bytes: 10, uploaded_at: "2026-12-01T10:00:00Z" },
    messages: [
      { message_id: "m1", kind: "reply", body: evil, author_kind: "hospital", author_name: evil, created_at: "2026-12-01T11:00:00Z" },
      { message_id: "m2", kind: "status_change", from_status: evil, to_status: evil, author_kind: "geper", author_name: evil, created_at: "2026-12-01T12:00:00Z" },
    ],
  }), { assignees: [{ operator_id: evil, display_name: evil }], error: evil, soma: {
    summary: { summary: evil, used_model: false },
    similar: { tickets: [{ ticket_id: evil, reference: evil, subject: evil, status: evil, same_hospital: true }] },
    draft: { draft: evil, sources: [{ title: evil, heading: evil, file: evil }], used_model: true },
  } });
  assert.ok(!d.includes("<img"), "ticket must escape");
  const dl = views.ticketHtml(lead, detail({ subject: evil, assigned_operator_id: "op-2", assigned_name: evil }), { assignees: [{ operator_id: evil, display_name: evil }] });
  assert.ok(!dl.includes("<img"), "ticket controls must escape");
  assert.ok(!views.signInHtml({ email: evil, error: evil }).includes("<img src=x"));
  assert.ok(!views.errorHtml(evil).includes("<img"));
  assert.ok(!views.notFoundHtml(evil).includes("<img"));
  const files = views.filesHtml({ inbox: { files: [{ name: evil, org_id: evil, organisation_name: evil, reference: evil, subject: evil, issued_at: evil }] }, lastTicket: { ticket_id: evil, reference: evil } });
  assert.ok(!files.includes("<img"), "offline files must escape");
  assert.ok(!views.filesHtml({ inboxError: evil }).includes("<img"));
  assert.ok(!views.navHtml({ display_name: evil }, "").includes("<img"));
});

test("each screen function renders exactly one h1", () => {
  const pages = [
    views.signInHtml(),
    views.signInHtml({ error: "x" }),
    views.queueHtml(me, { tickets: [] }, {}),
    views.queueHtml(me, { tickets: [ticket()] }, { status: "open" }),
    views.ticketHtml(me, detail(), { assignees: [] }),
    views.ticketHtml(me, detail({ status: "closed", imported_at: "2026-12-01T09:00:00Z" }), { assignees: [] }),
    views.filesHtml({ inbox: { files: [] } }),
    views.filesHtml({ inboxError: "Not set up." }),
    views.notFoundHtml(),
    views.errorHtml("Broken."),
  ];
  for (const p of pages) assert.equal(h1s(p), 1, p.slice(0, 120));
});

test("labels are plain words for every status, category and priority", () => {
  assert.equal(views.statusLabel("waiting_on_hospital"), "Waiting on the hospital");
  assert.equal(views.statusLabel("in_progress"), "In progress");
  assert.equal(views.categoryLabel("sign_in_or_access"), "Sign-in or access");
  assert.equal(views.categoryLabel("lab_or_samples"), "Lab or samples");
  assert.equal(views.priorityLabel("urgent"), "Urgent");
  assert.equal(views.statusLabel(""), "Not recorded");
  assert.equal(views.statusLabel("something_new"), "something_new");
  assert.deepEqual(Object.keys(STATUS_LABELS), ["open", "in_progress", "waiting_on_hospital", "resolved", "closed"]);
  assert.deepEqual(Object.keys(CATEGORY_LABELS), ["sign_in_or_access", "reports", "lab_or_samples", "analysis", "integration", "performance", "other"]);
  assert.deepEqual(Object.keys(PRIORITY_LABELS), ["low", "normal", "high", "urgent"]);
  for (const m of [STATUS_LABELS, CATEGORY_LABELS, PRIORITY_LABELS]) for (const v of Object.values(m)) assert.doesNotMatch(v, /_/);
  const html = views.ticketHtml(me, detail({ status: "waiting_on_hospital" }));
  assert.match(html, /Waiting on the hospital/);
});

test("the queue sorts urgent first, then the oldest update", () => {
  const list = [
    ticket({ reference: "A", priority: "normal", updated_at: "2026-12-01T00:00:00Z" }),
    ticket({ reference: "B", priority: "urgent", updated_at: "2026-12-05T00:00:00Z" }),
    ticket({ reference: "C", priority: "urgent", updated_at: "2026-12-02T00:00:00Z" }),
    ticket({ reference: "D", priority: "low", updated_at: "2026-11-01T00:00:00Z" }),
    ticket({ reference: "E", priority: "high", updated_at: "2026-12-09T00:00:00Z" }),
    ticket({ reference: "F", priority: "normal", updated_at: "2026-11-20T00:00:00Z" }),
  ];
  assert.deepEqual(views.sortTickets(list).map((t) => t.reference), ["C", "B", "E", "F", "A", "D"]);
  assert.equal(list[0].reference, "A", "sorting does not change the input");
  const html = views.queueHtml(me, { tickets: list }, {});
  assert.ok(html.indexOf(">C<") < html.indexOf(">B<") && html.indexOf(">B<") < html.indexOf(">D<"));
});

test("the queue filters by status, hospital and assignment", () => {
  const list = [
    ticket({ reference: "A", status: "open", org_id: "org-a", assigned_operator_id: "op-1" }),
    ticket({ reference: "B", status: "resolved", org_id: "org-b", assigned_operator_id: null }),
    ticket({ reference: "C", status: "open", org_id: "org-b", assigned_operator_id: "op-2" }),
  ];
  const refs = (f) => views.filterTickets(list, { meId: "op-1", ...f }).map((t) => t.reference);
  assert.deepEqual(refs({}), ["A", "B", "C"]);
  assert.deepEqual(refs({ status: "open" }), ["A", "C"]);
  assert.deepEqual(refs({ org_id: "org-b" }), ["B", "C"]);
  assert.deepEqual(refs({ assigned: "me" }), ["A"]);
  assert.deepEqual(refs({ assigned: "unassigned" }), ["B"]);
  assert.deepEqual(refs({ status: "open", org_id: "org-b", assigned: "me" }), []);
  assert.deepEqual(views.filterTickets(list, { assigned: "me" }), [], "no operator id, nothing is mine");
});

test("the queue asks the server for the chosen filters and one row more than a page", () => {
  const q = (f) => new URLSearchParams(views.queueQuery(f, "op-1").slice(1));
  assert.equal(q({}).get("limit"), String(views.PAGE_SIZE + 1));
  assert.equal(q({}).has("offset"), false);
  assert.equal(q({ assigned: "me" }).get("assigned_to"), "op-1");
  assert.equal(q({ assigned: "unassigned" }).get("unassigned"), "true");
  assert.equal(q({ assigned: "unassigned" }).has("assigned_to"), false);
  assert.equal(q({ status: "waiting_on_hospital", org_id: "org-a", offset: "50" }).toString(), "status=waiting_on_hospital&org_id=org-a&limit=51&offset=50");
  assert.equal(q({ status: "bogus" }).has("status"), false);
  assert.equal(qs({ a: "", b: null, c: 0 }), "?c=0");
});

test("the hospital filter lists every organisation seen, by name", () => {
  const opts = views.hospitalOptions([ticket({ org_id: "b", organisation_name: "Beta" }), ticket({ org_id: "a", organisation_name: "Alpha" })], [["c", "Gamma"], ["a", "Alpha"]]);
  assert.deepEqual(opts, [["a", "Alpha"], ["b", "Beta"], ["c", "Gamma"]]);
  const html = views.queueHtml(me, { tickets: [ticket()] }, { org_id: "org-a" });
  assert.match(html, /<option value="org-a" selected>City Hospital<\/option>/);
});

test("the pager shows Next only when the server returned more than a page", () => {
  const many = Array.from({ length: views.PAGE_SIZE + 1 }, (_, i) => ticket({ ticket_id: `t${i}`, reference: `R${i}` }));
  const html = views.queueHtml(me, { tickets: many }, { status: "open" });
  assert.match(html, />Next</);
  assert.doesNotMatch(html, />Previous</);
  assert.equal((html.match(/class="item item-/g) || []).length, views.PAGE_SIZE, "one page of tickets");
  const second = views.queueHtml(me, { tickets: many.slice(0, 3) }, { offset: "50" });
  assert.match(second, />Previous</);
  assert.doesNotMatch(second, />Next</);
  assert.equal(views.queueHtml(me, { tickets: [ticket()] }, {}).includes('class="pager"'), false);
});

test("the queue lists each ticket with its hospital, subject, reference and who has it", () => {
  const html = views.queueHtml(me, { tickets: [ticket({ assigned_operator_id: "op-1", assigned_name: "Asha" }), ticket({ ticket_id: "t2", reference: "GS-2", assigned_operator_id: "op-9", assigned_name: "Ravi", priority: "urgent" })] }, {}, { now: Date.parse("2026-12-02T12:00:00Z") });
  assert.match(html, /<span class="item-org">City Hospital<\/span>/);
  assert.match(html, /<span class="item-subject">Cannot sign in/);
  assert.match(html, /<code>GS-11111111<\/code> You /);
  assert.match(html, /<code>GS-2<\/code> Ravi /);
  assert.match(html, /class="item item-urgent"/);
  assert.match(html, /2 h ago/);
  assert.match(html, /<h1 class="list-title"/);
  assert.match(views.queueHtml(me, { tickets: [] }, {}), /No tickets match these filters/);
});

test("with a ticket open, the list sits beside it, marks it, and gives the page's h1 to the ticket", () => {
  const detailHtml = views.ticketHtml(me, detail());
  const html = views.queueHtml(me, { tickets: [ticket()] }, { view: "mine" }, { selected: "11111111-2222-3333-4444-555555555555", detail: detailHtml });
  assert.equal(h1s(html), 1);
  assert.match(html, /<h2 class="list-title">Mine<\/h2>/);
  assert.match(html, /class="split has-detail"/);
  assert.match(html, /href="#\/tickets\/11111111-2222-3333-4444-555555555555\?view=mine" aria-current="true"/);
});

test("each list is a set of filters, and chosen filters add to it", () => {
  assert.deepEqual(views.filtersFor({}), { status: "", org_id: "", assigned: "", sla: "", q: "", offset: "", view: "all" });
  assert.equal(views.filtersFor({ view: "late" }).sla, "at_risk");
  assert.equal(views.filtersFor({ sla: "sideways" }).sla, "");
  assert.equal(views.filtersFor({ view: "mine" }).assigned, "me");
  assert.equal(views.filtersFor({ view: "unassigned" }).assigned, "unassigned");
  assert.equal(views.filtersFor({ view: "waiting" }).status, "waiting_on_hospital");
  assert.equal(views.filtersFor({ view: "mine", org_id: "org-a" }).org_id, "org-a");
  assert.equal(views.filtersFor({ view: "nonsense" }).view, "all");
  assert.match(views.queueQuery(views.filtersFor({ view: "mine" }), "op-1"), /assigned_to=op-1/);
});

test("the queue marks tickets that came in by offline file", () => {
  const html = views.queueHtml(me, { tickets: [ticket({ imported_at: "2026-12-01T09:00:00Z" })] }, {});
  assert.match(html, /\(offline\)/);
  assert.doesNotMatch(views.queueHtml(me, { tickets: [ticket()] }, {}), /\(offline\)/);
});

test("the ticket screen has the reply warning, assignment and status controls", () => {
  const html = views.ticketHtml(lead, detail({ assigned_operator_id: "op-2", assigned_name: "Ravi" }), { assignees: [{ operator_id: "op-1", display_name: "Asha" }, { operator_id: "op-2", display_name: "Ravi" }] });
  assert.match(html, /goes to the hospital administrator/);
  assert.match(html, /Never ask for patient names/);
  assert.match(html, /data-form="reply"/);
  assert.match(html, /data-action="assign-me"/);
  assert.match(html, /data-action="unassign"/);
  assert.match(html, /<option value="op-2" selected>Ravi<\/option>/);
  assert.match(html, /<option value="waiting_on_hospital">Waiting on the hospital<\/option>/);
  assert.match(html, /<option value="open" selected>Open<\/option>/);
  assert.match(html, /<option value="closed">Closed<\/option>/);
  const mine = views.ticketHtml(lead, detail({ assigned_operator_id: "op-1", assigned_name: "Asha" }), { assignees: [] });
  assert.doesNotMatch(mine, /data-action="assign-me"/);
  const none = views.ticketHtml(lead, detail(), { assignees: [] });
  assert.doesNotMatch(none, /data-action="unassign"/);
});

test("the four support roles: what each one sees on a ticket", () => {
  assert.equal(views.supportRole({ role: "operator_admin" }), "support_admin");
  assert.equal(views.supportRole({ role: "operator" }), "support_agent");
  assert.equal(views.supportRole({ role: "support_lead" }), "support_lead");
  assert.equal(views.supportRole({ roles: ["support_viewer"] }), "support_viewer");
  assert.equal(views.supportRole({ roles: ["support_agent", "support_lead"] }), "support_lead");
  assert.equal(views.supportRole({ role: "something_new" }), "support_viewer", "an unknown role is read only");
  assert.equal(views.supportRole(null), "support_viewer");

  // An agent works tickets: reply, status but not Closed, take a free ticket or give back their own; no assigning others.
  const agentFree = views.ticketHtml(me, detail(), { assignees: [{ operator_id: "op-2", display_name: "Ravi" }] });
  assert.match(agentFree, /data-form="reply"/);
  assert.match(agentFree, /data-form="status"/);
  assert.doesNotMatch(agentFree, /<option value="closed">/);
  assert.match(agentFree, /data-action="assign-me"[^>]*>Take this ticket/);
  assert.doesNotMatch(agentFree, /data-form="assign"/);
  assert.match(views.ticketHtml(me, detail({ assigned_operator_id: "op-1" })), />Give it back</);
  const othersTicket = views.ticketHtml(me, detail({ assigned_operator_id: "op-2", assigned_name: "Ravi" }));
  assert.doesNotMatch(othersTicket, /data-action="(assign-me|unassign)"/);

  // A viewer reads only: no reply, no status, no assignment, no draft reply, no help note.
  const v = views.ticketHtml(viewer, detail({ status: "resolved" }), { assignees: [] });
  assert.doesNotMatch(v, /data-form="(reply|status|assign)"/);
  assert.doesNotMatch(v, /data-action="(assign-me|unassign|soma-draft)"/);
  assert.match(v, /read-only access/);
  assert.match(v, /data-action="soma-summary"/);
  assert.doesNotMatch(v, /help-note-draft/);
  assert.match(views.navHtml(viewer, ""), /Viewer/);
  assert.match(views.navHtml(lead, ""), /Support lead/);

  // Offline files: a viewer sees the inbox but cannot import.
  const files = views.filesHtml({ inbox: { files: [{ name: "a.json", org_id: "o", reference: "GS-1" }] }, canImport: false });
  assert.doesNotMatch(files, /data-form="import-file"|data-action="import-inbox"/);
  assert.match(files, /read-only access/);
});

test("GEPER's permissions decide what the console shows, when GEPER sends them", () => {
  const agent = { ...me, role: "support_agent", permissions: ["hospital_manage", "ticket_read", "ticket_work"] };
  const leadP = { ...me, role: "support_lead", permissions: ["hospital_manage", "support_fix", "ticket_assign", "ticket_close", "ticket_read", "ticket_work"] };
  const viewerP = { ...me, role: "support_viewer", permissions: ["ticket_read"] };
  assert.ok(views.can(agent, "reply") && !views.can(agent, "close") && !views.can(agent, "assign_any"));
  assert.ok(views.can(leadP, "close") && views.can(leadP, "assign_any"));
  assert.ok(views.can(viewerP, "soma_read") && !views.can(viewerP, "reply") && !views.can(viewerP, "access"));
  // permissions win over the role name
  assert.equal(views.can({ role: "support_admin", permissions: ["ticket_read"] }, "reply"), false);
  const g = { grant_id: "g1", granted_by_name: "Admin", granted_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-01T14:00:00Z" };
  assert.doesNotMatch(views.ticketHtml(viewerP, detail({ support_access: g })), /#\/access\//);
  assert.match(views.ticketHtml(agent, detail({ support_access: g })), /#\/access\//);
});

test("Soma on a ticket: summary, similar tickets and a draft that is never sent", () => {
  const html = views.ticketHtml(me, detail());
  for (const a of ["soma-summary", "soma-similar", "soma-draft"]) assert.match(html, new RegExp(`data-action="${a}"`));
  assert.match(html, /It never sends anything/);
  assert.doesNotMatch(views.ticketHtml(me, detail({ status: "closed" })), /data-action="soma-draft"/);
  const r = views.somaResultsHtml({
    summary: { summary: "The hospital needs two accounts unlocked.", used_model: false },
    similar: { tickets: [{ ticket_id: "t7", reference: "GS-7", subject: "Locked out", status: "resolved", same_hospital: true }] },
    draft: { draft: "Unlock them from Staff.", sources: [{ title: "Password resets", heading: "Locked out", file: "p.md" }], used_model: true },
  });
  assert.match(r, /two accounts unlocked/);
  assert.match(r, /model is off/);
  assert.match(r, /href="#\/tickets\/t7"><code>GS-7<\/code> Locked out<\/a> <span class="small">Resolved, same hospital/);
  assert.match(r, /from the help notes: Password resets/);
  assert.match(r, /Nothing has been sent/);
  assert.match(views.somaResultsHtml({ draft: { draft: null, sources: [], used_model: false, reason: "no_approved_help_note" } }), /No approved help note fits/);
  assert.match(views.somaResultsHtml({ similar: { tickets: [] } }), /No solved ticket looks like this one/);
  assert.equal(views.somaResultsHtml({}), "");
});

test("a closed ticket offers no reply form", () => {
  const html = views.ticketHtml(me, detail({ status: "closed" }));
  assert.doesNotMatch(html, /data-form="reply"/);
  assert.match(html, /This ticket is closed/);
});

test("the attachment is a plain download link to the platform route", () => {
  const html = views.ticketHtml(me, detail({ attachment: { file_name: "screen.png", content_type: "image/png", size_bytes: 2048, uploaded_at: "2026-12-01T10:00:00Z" } }));
  assert.match(html, /<a href="\/platform\/support\/tickets\/11111111-2222-3333-4444-555555555555\/attachment" download>screen\.png<\/a>/);
  assert.match(html, /2\.0 KB/);
  assert.match(views.ticketHtml(me, detail()), /No attachment/);
});

test("the thread names who wrote each message and shows status changes in words", () => {
  const html = views.ticketHtml(me, detail({ messages: [
    { message_id: "m1", kind: "reply", body: "Hello", author_kind: "hospital", author_name: "Admin One", created_at: "2026-12-01T11:00:00Z" },
    { message_id: "m2", kind: "reply", body: "Looking", author_kind: "geper", author_name: "Asha", created_at: "2026-12-01T12:00:00Z" },
    { message_id: "m3", kind: "status_change", from_status: "open", to_status: "waiting_on_hospital", author_kind: "geper", author_name: "Asha", created_at: "2026-12-01T13:00:00Z" },
  ] }));
  assert.match(html, /Admin One, hospital administrator/);
  assert.match(html, /GEPER support \(Asha\)/);
  assert.match(html, /changed the status from Open to Waiting on the hospital\./);
});

test("an offline ticket offers the signed reply file, an online one does not", () => {
  const off = views.ticketHtml(me, detail({ imported_at: "2026-12-01T09:00:00Z" }));
  assert.match(off, /<a class="btn" href="\/platform\/support\/tickets\/11111111-2222-3333-4444-555555555555\/reply-file" download>Download reply file<\/a>/);
  assert.match(off, /does not see your replies directly/);
  assert.match(off, /Offline, by signed file/);
  const on = views.ticketHtml(me, detail());
  assert.doesNotMatch(on, /reply-file/);
  assert.match(on, /<dd>Online<\/dd>/);
});

test("only a resolved or closed ticket offers a draft help note", () => {
  for (const s of ["resolved", "closed"]) {
    assert.match(views.ticketHtml(me, detail({ status: s })), /\/platform\/support\/tickets\/11111111-2222-3333-4444-555555555555\/help-note-draft" download>Download draft help note/);
  }
  for (const s of ["open", "in_progress", "waiting_on_hospital"]) {
    assert.doesNotMatch(views.ticketHtml(me, detail({ status: s })), /help-note-draft/);
  }
});

test("the offline files screen has the import form and lists the link inbox", () => {
  const html = views.filesHtml({ inbox: { files: [
    { name: "a.json", org_id: "org-a", organisation_name: "City Hospital", ticket_id: "t1", reference: "GS-AAAA", subject: "Printer", issued_at: "2026-12-01T09:00:00Z" },
    { name: "b.json", org_id: "org-b", organisation_name: null, ticket_id: null, reference: null, subject: null, issued_at: null },
  ] } });
  assert.match(html, /data-form="import-file"/);
  assert.match(html, /type="file"/);
  assert.match(html, /<textarea id="f-text" name="text"/);
  assert.match(html, /City Hospital/);
  assert.match(html, /GS-AAAA/);
  assert.match(html, /<td>org-b<\/td>/, "an unnamed hospital falls back to its id");
  assert.match(html, /data-action="import-inbox">Import all 2 files</);
  const none = views.filesHtml({ inbox: { files: [] } });
  assert.match(none, /No files are waiting/);
  assert.doesNotMatch(none, /import-inbox/);
  const broken = views.filesHtml({ inboxError: "Offline ticket files are not set up on this server yet." });
  assert.match(broken, /not set up/);
  assert.doesNotMatch(broken, /import-inbox/);
  const after = views.filesHtml({ inbox: { files: [] }, lastTicket: { ticket_id: "t9", reference: "GS-9" } });
  assert.match(after, /href="#\/tickets\/t9">Open GS-9</);
});

test("import results read as plain sentences", () => {
  const t = { ticket_id: "t1", reference: "GS-1", organisation_name: "City Hospital" };
  assert.equal(views.importSummary({ ticket: t, created: true, messages_added: 0 }), "Imported a new ticket, GS-1, from City Hospital.");
  assert.equal(views.importSummary({ ticket: t, created: false, messages_added: 0 }), "GS-1 was already up to date. Nothing new in the file.");
  assert.equal(views.importSummary({ ticket: t, created: false, messages_added: 1 }), "Added 1 new message from the hospital to GS-1.");
  assert.equal(views.importSummary({ ticket: t, created: false, messages_added: 3 }), "Added 3 new messages from the hospital to GS-1.");
  assert.equal(views.inboxSummary({ imported: 0, refused: 0 }), "The inbox was empty. Nothing to import.");
  assert.equal(views.inboxSummary({ imported: 2, refused: 0 }), "Imported 2 files.");
  assert.equal(views.inboxSummary({ imported: 1, refused: 1 }), "Imported 1 file. 1 file was refused and set aside on the server.");
});

test("the navigation marks the current screen", () => {
  assert.match(views.navHtml(me, "files"), /href="#\/files" aria-current="page"/);
  assert.match(views.navHtml(me, "tickets"), /href="#\/" aria-current="page"/);
  assert.doesNotMatch(views.navHtml(me, "tickets"), /href="#\/files" aria-current/);
  assert.equal(views.navHtml(null, ""), "");
});

test("error codes map to plain sentences", () => {
  const cases = {
    support_ticket_closed: [409, /closed/],
    support_status_unchanged: [409, /already has that status/],
    support_assignment_unchanged: [409, /already assigned/],
    invalid_support_status: [422, /statuses/],
    invalid_support_reply: [422, /reply/],
    invalid_assignee: [422, /can't be assigned/],
    support_ticket_not_solved: [409, /resolved or closed/],
    support_ticket_not_imported: [409, /no reply file/],
    support_exchange_not_set_up: [409, /not set up/],
    support_file_conflict: [409, /does not match/],
    invalid_support_file: [422, /not a GEPER ticket file/],
    support_file_signature_invalid: [422, /signature/],
    support_file_wrong_direction: [422, /reply file from GEPER/],
    support_file_unknown_hospital: [422, /not on record/],
    support_access_not_granted: [403, /not allowed support access/],
  };
  for (const [code, [status, re]] of Object.entries(cases)) {
    const e = parseError(status, { detail: code });
    assert.ok(e instanceof ApiError);
    assert.equal(e.code, code);
    assert.match(e.message, re);
    assert.doesNotMatch(e.message, /_/);
  }
  assert.equal(parseError(403, { detail: "support_access_not_granted: the hospital has not allowed it" }).code, "support_access_not_granted");
  assert.equal(parseError(401, { detail: "Authentication failed." }).message, "Your session has ended. Sign in again.");
  assert.equal(parseError(422, { detail: [{ loc: ["body", "x"], msg: "bad" }] }).code, "validation_failed");
  assert.match(friendlyMessage(404, null), /not found/);
  assert.match(friendlyMessage(503, null), /server/);
  for (const m of Object.values(CODE_MESSAGES)) assert.doesNotMatch(m, /!/);
});

test("a failed sign-in never says which value was wrong", () => {
  const a = signInMessage(parseError(401, { detail: "Authentication failed." }));
  const b = signInMessage(parseError(422, { detail: [{ loc: ["body", "totp_code"], msg: "too short" }] }));
  assert.equal(a, b);
  assert.doesNotMatch(a, /not found|no account|unknown|does not exist/i);
  assert.match(signInMessage(parseError(429, { detail: "Too many attempts. Try again shortly." })), /Too many attempts/);
});

test("the client sends same-origin credentials and JSON, and a 401 on a ticket sends the page to sign-in", async () => {
  const calls = [];
  let unauth = 0;
  const fetchImpl = async (url, init) => {
    calls.push([url, init]);
    if (url.includes("/tickets")) return { status: 401, ok: false, text: async () => JSON.stringify({ detail: "Authentication failed." }) };
    if (url.endsWith("/auth/me")) return { status: 401, ok: false, text: async () => "{}" };
    return { status: 204, ok: true, text: async () => "" };
  };
  const api = createClient({ fetchImpl, onUnauthorised: () => unauth++ });
  assert.equal(await api.post("/platform/auth/login", { email: "e", password: "p", totp_code: "1" }), null);
  assert.equal(calls[0][1].credentials, "same-origin");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(calls[0][1].headers["Content-Type"], "application/json");
  await assert.rejects(api.get("/platform/auth/me"), (e) => e.status === 401);
  assert.equal(unauth, 0, "a 401 from /auth/me is an answer, not a lapsed session");
  await assert.rejects(api.get("/platform/support/tickets"), (e) => e.status === 401);
  assert.equal(unauth, 1);
  const down = createClient({ fetchImpl: async () => { throw new Error("offline"); } });
  await assert.rejects(down.get("/x"), (e) => e.code === "network_error");
});

test("the console only calls platform routes that GEPER serves", () => {
  // The /platform/support routes in GEPER's clinical/platform_endpoints.py, plus the operator sign-in routes.
  const served = [
    /^\/platform\/auth\/(login|me|logout)$/,
    /^\/platform\/support\/(tickets|assignees|import|inbox|inbox\/import|metrics|help-notes)$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}\/notes$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}\/actions\/\$\{kind\}$/,
    /^\/platform\/operators$/,
    /^\/platform\/operators\/\$\{[^}]+\}\/(approval|activation-code|disabled|mfa-recovery\/request|mfa-recovery\/approval)$/,
    /^\/platform\/organisations$/,
    /^\/platform\/organisations\/\$\{[^}]+\}$/,
    /^\/platform\/organisations\/\$\{[^}]+\}\/(suspension|reactivation-requests|reactivation|initial-administrator-invitations)$/,
    /^\/platform\/organisations\/\$\{[^}]+\}\/initial-administrator-invitations\/\$\{[^}]+\}\/(revocation|resend)$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}\/(attachment|assignment|replies|status|reply-file|help-note-draft)$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}\/soma\/(summary|similar|reply-draft)$/,
    /^\/platform\/support\/tickets\/\$\{[^}]+\}\/access$/,
  ];
  const source = ["js/app.js", "js/api.js"].map((f) => readFileSync(join(root, f), "utf8")).join("\n");
  const used = [...source.matchAll(/["`](\/platform\/[^"`?]*)/g)].map((m) => m[1]);
  assert.ok(used.length >= 10);
  for (const p of used) assert.ok(served.some((re) => re.test(p)), `not a GEPER platform route: ${p}`);
});

test("index.html meets the house standards", () => {
  const html = readFileSync(join(root, "index.html"), "utf8");
  assert.match(html, /<html lang="en">/);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, /<meta name="description" content="[^"]{20,}">/);
  assert.match(html, /<meta name="robots" content="noindex, ?nofollow">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.match(html, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(csp, "CSP meta present");
  assert.equal(csp[1], "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, "no inline scripts");
  assert.doesNotMatch(html, /\sstyle=/, "no inline styles");
  assert.ok(statSync(join(root, "favicon.svg")).size > 0);
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).type, "module");
});

test("the nginx example sends the same CSP and keeps the console off search engines", () => {
  const conf = readFileSync(join(root, "deploy", "nginx-support.conf"), "utf8");
  const html = readFileSync(join(root, "index.html"), "utf8");
  const meta = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.ok(conf.includes(`${meta}; frame-ancestors 'none'`), "nginx CSP is the page's CSP plus frame-ancestors");
  assert.match(conf, /X-Robots-Tag "noindex, nofollow"/);
  assert.match(conf, /Strict-Transport-Security/);
  assert.match(conf, /location \/platform\//);
  assert.doesNotMatch(conf, /location \/(staff|admin|soma)\b/, "the support host serves no hospital routes");
});

test("support.css has no unclosed comment, so the hidden rule and the colours apply", () => {
  const css = readFileSync(join(root, "support.css"), "utf8");
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(stripped, /\/\*|\*\//, "every /* has its */");
  // the signed-out page relies on this rule: without it the hidden rail covers the sign-in form
  assert.match(stripped, /\[hidden\]\s*\{\s*display:\s*none !important;\s*\}/);
  assert.match(stripped, /:root\s*\{[^}]*--rail:/);
});

test("support.css stays flat: no gradients, no pill shapes", () => {
  const css = readFileSync(join(root, "support.css"), "utf8");
  assert.doesNotMatch(css, /gradient/i);
  for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
    assert.doesNotMatch(m[1], /999|50%|[1-9]\d+px|rem|em\b/, `radius ${m[1]}`);
  }
  assert.match(css, /--radius:\s*4px/);
});

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test("no file in the folder has an em dash or en dash", () => {
  const files = walk(root);
  assert.ok(files.length >= 9);
  const em = String.fromCharCode(0x2014);
  const en = String.fromCharCode(0x2013);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    assert.ok(!text.includes(em), `em dash in ${f}`);
    assert.ok(!text.includes(en), `en dash in ${f}`);
  }
});

test("screen copy has no exclamation marks", () => {
  const html = [
    views.signInHtml(), views.queueHtml(me, { tickets: [ticket()] }, {}), views.ticketHtml(me, detail({ status: "resolved", imported_at: "2026-12-01T09:00:00Z" })),
    views.filesHtml({ inbox: { files: [] } }), views.notFoundHtml(), views.errorHtml("x"),
  ].join("");
  const text = html.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /!/);
});

test("support access: none allowed says so, allowed shows the end time and the link", () => {
  const none = views.supportAccessHtml(detail());
  assert.match(none, /has not allowed support access/);
  const g = { grant_id: "g1", granted_by_name: "Admin <One>", granted_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-01T14:00:00Z" };
  const yes = views.supportAccessHtml(detail({ support_access: g }));
  assert.match(yes, /Admin &lt;One&gt; allowed access until/);
  assert.match(yes, /#\/access\/11111111-2222-3333-4444-555555555555/);
  assert.match(views.ticketHtml(me, detail({ support_access: g })), /Support access/);
});

test("support access screen lists settings, users and errors, and ends cleanly without a grant", () => {
  const g = { grant_id: "g1", granted_by_name: "Admin", granted_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-01T14:00:00Z" };
  const html = views.accessHtml(detail({ support_access: g }), {
    settings: { name: "City Hospital", status: "active", city: "Pune" },
    users: [{ email: "a@h.test", full_name: "Asha", roles: ["administrator"], disabled: false, locked: true, mfa_enrolled: false, password_reset_required: false }],
    errors: [{ timestamp: "2026-12-01T11:00:00Z", action: "login", outcome: "failure" }],
  });
  assert.equal(h1s(html), 1);
  assert.match(html, /Pune/);
  assert.match(html, /Locked/);
  assert.match(html, /failure/);
  assert.match(views.accessHtml(detail()), /Access has ended/);
});
