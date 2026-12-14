// Same-origin JSON client for the GEPER platform API (/platform/...).
// The operator session lives in the httponly __Host-platform_session cookie, so nothing here touches
// credentials: fetch only sends same-origin cookies. The browser adds a matching Origin header to
// same-origin POSTs, which the server's origin guard requires.

export class ApiError extends Error {
  constructor(status, code, message, body) {
    super(message || code || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code || null;
    this.body = body === undefined ? null : body;
  }
}

// The platform answers {detail: "<code>"} for coded refusals, {detail: "<sentence>"} for the generic
// sign-in refusal and throttling, and {detail: [...]} for a malformed body.
export function parseError(status, body) {
  const detail = body && typeof body === "object" ? body.detail : undefined;
  let code = null;
  if (typeof detail === "string" && /^[a-z][a-z0-9_]*$/.test(detail)) code = detail;
  else if (typeof detail === "string" && /^[a-z][a-z0-9_]*:/.test(detail)) code = detail.split(":")[0];
  else if (detail && typeof detail === "object" && !Array.isArray(detail) && typeof detail.code === "string") code = detail.code;
  else if (Array.isArray(detail)) code = "validation_failed";
  if (body && typeof body === "object" && typeof body.code === "string") code = body.code;
  return new ApiError(status, code, friendlyMessage(status, code), body);
}

export const CODE_MESSAGES = Object.freeze({
  support_ticket_closed: "This ticket is closed, so it can't take a reply. Reopen it by changing its status first.",
  support_status_unchanged: "The ticket already has that status.",
  support_assignment_unchanged: "The ticket is already assigned that way.",
  invalid_support_status: "Choose one of the listed statuses.",
  invalid_support_reply: "Write a reply before you send it. A reply can be up to 10,000 characters.",
  invalid_assignee: "That person can't be assigned. Choose an active GEPER operator.",
  support_ticket_not_solved: "A help note can be drafted only from a resolved or closed ticket.",
  support_ticket_not_imported: "This ticket came in online, so it has no reply file. The hospital sees your replies directly.",
  support_exchange_not_set_up: "Offline ticket files are not set up on this server yet. The exchange key is missing.",
  support_file_conflict: "This file does not match the ticket already on record. Ask the hospital to export it again.",
  invalid_support_file: "That is not a GEPER ticket file. Choose the file the hospital exported.",
  support_file_signature_invalid: "The file's signature does not check out. It may have been changed after the hospital exported it.",
  support_file_wrong_direction: "That is a reply file from GEPER, not a ticket file from a hospital.",
  support_file_unknown_hospital: "The file names a hospital that is not on record here.",
  support_file_wrong_hospital: "The file was signed for a different hospital than the one it names.",
  support_access_not_granted: "The hospital has not allowed support access on this ticket, or the access has ended.",
  second_factor_enrolment_required: "Your account has no authenticator app yet. Finish activating your account first.",
  forbidden_origin: "This page is not on the same address as the platform API, so the request was refused.",
  service_unavailable: "The platform is not available right now. Try again shortly.",
  validation_failed: "Some of what you entered is not in the expected form. Check it and try again.",
  network_error: "Couldn't reach the server. Check the connection.",
  invalid_support_note: "Write a note before you add it. A note can be up to 5,000 characters.",
  invalid_support_query: "Search for at most 200 characters.",
  invalid_support_sla: "Choose one of the listed response-time filters.",
  support_actions_not_allowed: "The hospital allowed read-only access on this ticket, so support cannot make fixes. Ask the administrator.",
  support_action_target_not_allowed: "Support cannot change that account. Administrators, the administrator who allowed access and disabled accounts are left to the hospital.",
  support_action_unchanged: "Nothing to change: the account is already unlocked, or the field already has that value.",
  support_reset_needs_mail: "Sign-in resets are not set up on this server yet (mail or the staff portal's reset page). Ask the administrator to reset it.",
  organisation_not_active: "The hospital is not active, so this cannot be done now.",
  field_not_editable: "Only the postal address can be changed by support.",
  field_patch_invalid: "That value is not in the expected form for this field.",
  step_up_failed: "That authenticator code did not work. Wait for a new code and try again.",
  role_not_permitted: "Your support role does not allow this.",
  two_person_rule: "A different support admin has to do this step.",
  operator_email_in_use: "Someone on the team already uses that email.",
  operator_not_awaiting_approval: "This person is not waiting for approval.",
  operator_not_awaiting_activation: "This person has already activated their account.",
  operator_already_disabled: "This account is already disabled.",
  operator_not_disabled: "This account is not disabled.",
  operator_not_active: "This account is not active.",
  no_open_recovery_request: "No identity check is recorded yet. Another support admin records it first.",
  invalid_identity_verification: "Fill in how, by whom and with what reference the identity was checked.",
  organisation_name_in_use: "A hospital with that name is already registered.",
  organisation_code_in_use: "That short code is taken. Choose another, or leave it empty.",
  stale_organisation: "Someone changed this hospital while you were editing. Reload it and make your change again.",
  organisation_status_unchanged: "The hospital already has that status.",
  organisation_not_suspended: "The hospital is not suspended.",
  reactivation_needs_request: "Record a reactivation request first. A different person then reactivates.",
  invitation_already_pending: "An invitation for this hospital is already waiting. Send it again instead.",
  user_email_in_use: "That email already has an account at a hospital.",
  organisation_has_administrator: "This hospital already has an administrator.",
  organisation_suspended: "The hospital is suspended, so it cannot be invited now.",
  invitation_not_open: "That invitation was already accepted or revoked.",
  invalid_email: "Enter one email address.",
  invalid_expiry: "Choose from 1 to 336 hours.",
  invalid_name: "Enter the hospital's name.",
  invalid_request: "Some of what you entered is not in the expected form. Check it and try again.",
});

export function friendlyMessage(status, code) {
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (status === 401) return "Your session has ended. Sign in again.";
  if (status === 403) return "You are not allowed to do this.";
  if (status === 404) return "That ticket was not found.";
  if (status === 409) return "This conflicts with the ticket's current state. Reload it and try again.";
  if (status === 422) return CODE_MESSAGES.validation_failed;
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status >= 500) return "The server had a problem. Try again shortly.";
  return `Request failed (${status}).`;
}

// One sentence for a failed sign-in. It never says which of the three values was wrong.
export function signInMessage(e) {
  if (e instanceof ApiError) {
    if (e.status === 401 || e.status === 422) return "Those details did not work. Check your email, password and authenticator code, then try again.";
    return e.message;
  }
  return "Something went wrong. Try again.";
}

export const LOGIN_PATH = "/platform/auth/login";
export const ME_PATH = "/platform/auth/me";
export const LOGOUT_PATH = "/platform/auth/logout";
// A 401 on these is an answer, not a lapsed session, so it does not send the page to sign-in.
export const QUIET_PATHS = Object.freeze([LOGIN_PATH, ME_PATH, LOGOUT_PATH]);

// Largest ticket file the console will read and send. A ticket with a 2 MB attachment, base64 encoded, fits.
export const MAX_TICKET_FILE_BYTES = 4 * 1024 * 1024;

export function createClient({ base = "", fetchImpl = globalThis.fetch, onUnauthorised } = {}) {
  async function request(method, path, { body } = {}) {
    const init = {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetchImpl(base + path, init);
    } catch {
      throw new ApiError(0, "network_error", CODE_MESSAGES.network_error);
    }
    if (res.status === 204) return null;
    let data = null;
    const text = await res.text();
    if (text) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    if (!res.ok) {
      const err = parseError(res.status, data);
      if (res.status === 401 && typeof onUnauthorised === "function" && !QUIET_PATHS.includes(path)) onUnauthorised(err);
      throw err;
    }
    return data;
  }
  return {
    request,
    get: (p) => request("GET", p),
    post: (p, body) => request("POST", p, { body: body === undefined ? {} : body }),
    patch: (p, body) => request("PATCH", p, { body: body === undefined ? {} : body }),
  };
}
