const apiRoot = '/api/cardholder-split';

export async function request(path, options) {
  const response = await fetch(apiRoot + path, options);
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(data?.error ?? 'BudgetOS could not complete the request. Try again.');
  }
  return data;
}

export function save(path, method, body) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function sendCsv(path, file, mapping, signal) {
  const body = new FormData();
  body.append('file', file);
  if (mapping) body.append('mapping', JSON.stringify(mapping));
  return request(path, { method: 'POST', body, signal });
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const money = (cents) => usd.format(cents / 100);
export const calendarDate = (date, showYear = false) =>
  (showYear ? fullDate : shortDate).format(new Date(date + 'T00:00:00Z'));

export function currentMonth() {
  const today = new Date();
  return today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
}

export function moveMonth(month, steps) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + steps);
  return date.toISOString().slice(0, 7);
}

export function periodLabel(period) {
  if (period.month) return monthName.format(new Date(period.month + '-01T00:00:00Z'));
  if (period.from === period.to) return calendarDate(period.from, true);
  return calendarDate(period.from, true) + ' – ' + calendarDate(period.to, true);
}

export const kindLabels = { purchase: 'Purchase', credit: 'Credit', payment: 'Payment' };
