# Relay, GEPER's support console

Relay ("Hospitals ask. GEPER answers.") is the web app GEPER's own support staff use to work the support tickets that hospital administrators raise. Plain HTML, CSS and JavaScript modules: no build step and no dependencies.

The backend is not here. Every route this console calls is served by GEPER's platform plane (`clinical.platform_app:app`, the `clinical-platform` service in GEPER's `docker-compose.clinical.yml`, profile `platform`), in the GEPER repository. This repository holds only the console.

## Who uses it

GEPER platform operators only, never hospital staff. Operators sign in with their platform account: email, password and authenticator code. GEPER staff never see patient records here. Tickets are written by hospital administrators, who are told not to include patient data, and the reply form reminds operators never to ask for it. When a hospital allows support access on a ticket, the console shows that hospital's settings, staff accounts and recent errors only, read only, and every view is recorded in the hospital's audit log.

## Screens

Hash routes, so a link to a ticket can be shared between colleagues. A navy rail on the left holds the ticket lists; the list and the open ticket sit side by side. On a narrow screen the rail becomes a bar at the top and the list and the ticket take turns.

* `#/signin`: sign in.
* `#/` the ticket list. `view=mine|unassigned|waiting` picks one of the lists in the rail (none = all tickets); `status`, `org_id`, `assigned` and `offset` filter further. Urgent first, then the ticket waiting longest. Tickets that came in by offline file are marked.
* `#/tickets/{ticket_id}`: one ticket beside its list. Status and assignment at the top, Soma, the conversation, attachment, support access and details, and the reply box docked at the bottom. For an offline ticket, the signed reply file to email back. For a resolved or closed ticket, a draft help note for Soma.
* `#/access/{ticket_id}`: the hospital's settings, users and errors, while the hospital's grant is live.
* `#/?view=late`: tickets past, or close to, their response-time target. Every list has a search box (subject, description, replies, internal notes, hospital name or the GS- number) and a response-time filter.
* `#/metrics?days=7|30|90`: open tickets now (overdue, due soon, unassigned), and over the period tickets raised and solved, median times to first reply and to solve, how many met their target, and open tickets by hospital and by assignee.
* `#/help-notes`: every help note Soma answers from, draft or approved, to read before approving. Approving is a reviewed change to the note's `status:` line in GEPER's `soma-chatbot/knowledge/geper-help`, never a button here.
* `#/team`, `#/team/{operator_id}` (support admins): the support team. Propose a member (a second admin approves), make their one-time activation code, disable or enable an account, and replace a lost authenticator (two admins).
* `#/hospitals`, `#/hospitals/new`, `#/hospitals/{org_id}`: hospitals. Everyone reads them; support admins add one, edit its details, invite its first administrator (the token is shown once), revoke or resend the invitation, suspend it, and reactivate it (two people).
* `#/files`: offline hospitals. Import a ticket file a hospital emailed to support@geper.in (choose the file or paste it), and import the files waiting in the approved link inbox.

## Support roles

The console shows each person only what their role can do. GEPER checks every request again with the person's own session, so this is a convenience and never the authority.

| Role | Can |
| --- | --- |
| Support admin | Everything a lead can, run the team and set up hospitals. |
| Support lead | Work tickets, assign them to anyone, close them, make the safe fixes a hospital allowed. |
| Support agent | Reply, change status (not to Closed), take a free ticket or give back their own, import offline files, use Soma. |
| Viewer | Read tickets, the lists and Soma's summary and similar tickets. No replies, no changes. |

The role comes from `GET /platform/auth/me`: `role` is one of `support_admin`, `support_lead`, `support_agent` or `support_viewer`, and `permissions` lists what that role may do (`ticket_read`, `ticket_work`, `ticket_assign`, `ticket_close` and others). Where GEPER sends `permissions`, they decide which buttons show; otherwise the console falls back to the role name, and the older `operator_admin` and `operator` show as Support admin and Support agent. A role the console does not know is treated as a Viewer.

## Response-time targets, internal notes and safe fixes

Each ticket shows its response-time state: on track, due soon, overdue, paused while it waits on the hospital, and once solved whether it met its target. The targets per priority are GEPER's setting (`CLINICAL_SUPPORT_SLA_TARGETS`), shown on the metrics page.

Internal notes sit under the conversation. Only GEPER's support team reads them; they are never sent, emailed or put in an offline reply file. Viewers read them, agents and above add them.

When a hospital allowed "read and fix" on a ticket, the access screen says so and a support lead or admin can unlock an account, send a staff member a sign-in reset (they get the link at their own address; nobody at GEPER sees it, and administrators are never reset by support) or correct the postal address. Each fix needs a fresh authenticator code. A read-only grant says "Read only" and shows no fix.

## Soma

On each ticket Soma can summarise it, find similar solved tickets, and draft a reply from GEPER's approved help notes. The draft goes into the reply box for the person to check and send; Soma never sends anything. GEPER takes anything that looks like patient data out of the ticket before its model sees it. The routes are `POST /platform/support/tickets/{id}/soma/summary`, `GET .../soma/similar` and `POST .../soma/reply-draft` in GEPER.

## How it is served

Serve this folder on its own host name, for example `support.geper.in`, on GEPER's servers in India only, with `/platform/` on the same host proxied to the `clinical-platform` service. Same origin matters twice: the `__Host-platform_session` cookie is sent only to that host, and the platform refuses state-changing requests whose `Origin` does not match. `deploy/nginx-support.conf` is a complete example. Keep the host off the public internet (GEPER's VPN, a bastion or an IP allow-list): hospitals never need to reach it.

On the `clinical-platform` service set:

* `CLINICAL_PLATFORM_TRUSTED_PROXIES` and `CLINICAL_PLATFORM_FORWARDED_ALLOW_IPS` to the proxy's address.
* `CLINICAL_SUPPORT_CONSOLE_URL=https://support.geper.in/`, so the emails GEPER sends link to the console.

A release is a git tag of this repository. Deploy by copying the files of the tag (not `tests/`, `deploy/` or `.github/`) to `/srv/geper/support-console/`.

## Files

* `index.html`, `support.css`, `favicon.svg`, `img/geper-mark.png`: the page shell and the GEPER mark.
* `js/app.js`: router, data loading and form handling (the only module that touches the DOM).
* `js/api.js`: same-origin client for `/platform/`, and the plain sentence for each error code.
* `js/views.js`: every screen as a pure function, plus queue sorting and filtering.
* `js/util.js`, `js/ui.js`: escaping, labels and HTML helpers.
* `deploy/nginx-support.conf`: the host's nginx server block.

## Tests

```sh
node --test tests/*.test.mjs
```

The tests also check that every `/platform/` path the console calls is one GEPER serves. When GEPER adds or renames a platform route, update that list in `tests/support.test.mjs` together with the console.
