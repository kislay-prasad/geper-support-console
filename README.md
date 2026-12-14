# GEPER support console

The web app GEPER's own support staff use to work the support tickets that hospital administrators raise. Plain HTML, CSS and JavaScript modules: no build step and no dependencies.

The backend is not here. Every route this console calls is served by GEPER's platform plane (`clinical.platform_app:app`, the `clinical-platform` service in GEPER's `docker-compose.clinical.yml`, profile `platform`), in the GEPER repository. This repository holds only the console.

## Who uses it

GEPER platform operators only, never hospital staff. Operators sign in with their platform account: email, password and authenticator code. GEPER staff never see patient records here. Tickets are written by hospital administrators, who are told not to include patient data, and the reply form reminds operators never to ask for it. When a hospital allows support access on a ticket, the console shows that hospital's settings, staff accounts and recent errors only, read only, and every view is recorded in the hospital's audit log.

## Screens

Hash routes, so a link to a ticket can be shared between operators:

* `#/signin`: sign in.
* `#/` the queue, with `status`, `org_id`, `assigned` and `offset` in the query. Urgent first, then the ticket waiting longest. Tickets that came in by offline file are marked.
* `#/tickets/{ticket_id}`: one ticket. Description, attachment, thread, reply, assignment, status. For an offline ticket, the signed reply file to email back. For a resolved or closed ticket, a draft help note for Soma.
* `#/access/{ticket_id}`: the hospital's settings, users and errors, while the hospital's grant is live.
* `#/files`: offline hospitals. Import a ticket file a hospital emailed to support@geper.in (choose the file or paste it), and import the files waiting in the approved link inbox.

## How it is served

Serve this folder on its own host name, for example `support.geper.in`, on GEPER's servers in India only, with `/platform/` on the same host proxied to the `clinical-platform` service. Same origin matters twice: the `__Host-platform_session` cookie is sent only to that host, and the platform refuses state-changing requests whose `Origin` does not match. `deploy/nginx-support.conf` is a complete example. Keep the host off the public internet (GEPER's VPN, a bastion or an IP allow-list): hospitals never need to reach it.

On the `clinical-platform` service set:

* `CLINICAL_PLATFORM_TRUSTED_PROXIES` and `CLINICAL_PLATFORM_FORWARDED_ALLOW_IPS` to the proxy's address.
* `CLINICAL_SUPPORT_CONSOLE_URL=https://support.geper.in/`, so the emails GEPER sends link to the console.

A release is a git tag of this repository. Deploy by copying the files of the tag (not `tests/`, `deploy/` or `.github/`) to `/srv/geper/support-console/`.

## Files

* `index.html`, `support.css`, `favicon.svg`: the page shell.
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
