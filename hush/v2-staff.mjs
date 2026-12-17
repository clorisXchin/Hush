// Council-side requests on the shared site. There are no staff accounts: a write carries the staff access
// code (if the site uses one), typed once and kept in this browser. On a demo deployment no code is needed.
// The server decides; nothing here is a security check.
export const staffCodeKey = 'hush-staff-code';
const officerKey = 'hush-officer-name';

export const getStaffCode = () => { try { return localStorage.getItem(staffCodeKey) || ''; } catch { return ''; } };
export const setStaffCode = code => { try { code ? localStorage.setItem(staffCodeKey, code) : localStorage.removeItem(staffCodeKey); } catch { /* private mode */ } };
export const getOfficerName = () => { try { return localStorage.getItem(officerKey) || ''; } catch { return ''; } };
export const setOfficerName = name => { try { localStorage.setItem(officerKey, name); } catch { /* private mode */ } };

export class StaffCodeNeeded extends Error {}

// JSON request; throws with the server's message on failure, or StaffCodeNeeded on 401.
export async function staffRequest(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (method !== 'GET' && getStaffCode()) headers['x-staff-code'] = getStaffCode();
  let response;
  try {
    response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw Error('Something went wrong. Check your connection and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { setStaffCode(''); throw new StaffCodeNeeded(data.error || 'Staff access code needed.'); }
  if (!response.ok) throw Error(data.error || 'Something went wrong. Please try again.');
  return data;
}
