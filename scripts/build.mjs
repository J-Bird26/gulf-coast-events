// Builds site/events.json from the hand-kept list and any allowed calendar feeds.
// Run: node scripts/build.mjs   (no packages needed, Node 20+)
import { readFile, writeFile } from 'node:fs/promises';

const ROOT = new URL('..', import.meta.url);
const TZ = 'America/Chicago';
const DAYS_AHEAD = 90;
const UA = 'GulfCoastEventsBot/1.0 (community events calendar; links back to every listing)';
const TOWNS = ['Slidell', 'Waveland', 'Bay St. Louis', 'Hancock County', 'Pass Christian', 'Long Beach', 'Gulfport', 'Biloxi'];
const HANCOCK = ['Kiln', 'Pearlington', 'Diamondhead', 'Hancock'];
const ALIASES = { 'Margaret Sherry': 'Biloxi', 'West Biloxi': 'Biloxi', 'Woolmarket': 'Biloxi', 'Orange Grove': 'Gulfport', 'Saucier': '', 'D\'Iberville': '', 'Pass Christian': 'Pass Christian', 'Long Beach': 'Long Beach' };

const pad = n => String(n).padStart(2, '0');
// today's date on the Coast, as YYYY-MM-DD
const localDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };

const today = localDay();
const last = addDays(today, DAYS_AHEAD);

// ---- hand-kept events ----
function expand(e) {
  if (e.days) return e.days;
  if (e.from) { const out = []; for (let d = e.from; d <= (e.to || e.from); d = addDays(d, 1)) out.push(d); return out; }
  if (e.repeat?.weekly) { // e.g. {weekly:[2,4]} = every Tuesday and Thursday
    const out = []; const stop = e.to && e.to < last ? e.to : last;
    for (let d = today; d <= stop; d = addDays(d, 1)) if (e.repeat.weekly.includes(parse(d).getUTCDay())) out.push(d);
    return out;
  }
  if (e.repeat) { // e.g. {nth:2, weekday:6} = second Saturday of each month
    const out = []; let d = parse(today); d.setUTCDate(1);
    for (let i = 0; i < 5; i++) {
      const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
      const shift = (e.repeat.weekday - first.getUTCDay() + 7) % 7;
      first.setUTCDate(1 + shift + 7 * (e.repeat.nth - 1));
      out.push(fmt(first));
    }
    return out;
  }
  return [];
}

// ---- calendar feeds (iCal) ----
async function allowedByRobots(url) {
  try {
    const u = new URL(url);
    const r = await fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': UA } });
    if (!r.ok) return true;
    let applies = false; const rules = [];
    for (const raw of (await r.text()).split(/\r?\n/)) {
      const line = raw.split('#')[0].trim(); if (!line) continue;
      const [k, ...v] = line.split(':'); const val = v.join(':').trim(); const key = k.toLowerCase();
      if (key === 'user-agent') applies = val === '*' || UA.toLowerCase().includes(val.toLowerCase());
      else if (applies && (key === 'disallow' || key === 'allow') && val) rules.push([key, val]);
    }
    const path = u.pathname + u.search; let best = null;
    for (const [k, p] of rules) { const re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')); if (re.test(path) && (!best || p.length > best[1].length)) best = [k, p]; }
    return !best || best[0] === 'allow';
  } catch { return false; }
}

function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') { if (ev) out.push(ev); ev = null; }
    else if (ev) {
      const i = line.indexOf(':'); if (i < 0) continue;
      const [name, ...params] = line.slice(0, i).split(';');
      ev[name] = { value: line.slice(i + 1).replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1'), params: params.join(';') };
    }
  }
  return out;
}

function icsWhen(p) { // returns {day, time}
  const v = p.value;
  if (/^\d{8}$/.test(v)) return { day: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, time: 'All day' };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/); if (!m) return null;
  let d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]));
  if (!v.endsWith('Z')) return { day: `${m[1]}-${m[2]}-${m[3]}`, time: clock(+m[4], +m[5]) }; // already local
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: clock(+parts.hour, +parts.minute) };
}
const clock = (h, m) => `${h % 12 || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'am' : 'pm'}`;

function guessTown(text, fallback) {
  for (const t of TOWNS) if (text.toLowerCase().includes(t.toLowerCase())) return t;
  for (const [k, v] of Object.entries(ALIASES)) if (text.includes(k)) return v;
  if (HANCOCK.some(h => text.includes(h))) return 'Hancock County';
  return fallback || '';
}

async function readFeed(f) {
  if (!(await allowedByRobots(f.url))) { console.log(`skip ${f.name}: robots.txt disallows`); return []; }
  const r = await fetch(f.url, { headers: { 'User-Agent': UA } });
  if (!r.ok) { console.log(`skip ${f.name}: HTTP ${r.status}`); return []; }
  const events = [];
  for (const e of parseIcs(await r.text())) {
    const s = e.DTSTART && icsWhen(e.DTSTART); if (!s || !e.SUMMARY) continue;
    if (f.skip && new RegExp(f.skip, 'i').test(e.SUMMARY.value)) continue;
    const end = e.DTEND && icsWhen(e.DTEND);
    const days = [s.day]; if (end && end.day > s.day) { for (let d = addDays(s.day, 1); d < end.day || (d === end.day && end.time !== 'All day'); d = addDays(d, 1)) days.push(d); }
    const place = (e.LOCATION?.value || '').replace(/, United States$/, '');
    events.push({ title: e.SUMMARY.value, town: guessTown(place + ' ' + e.SUMMARY.value, f.town), place, days, time: s.time, category: e.CATEGORIES?.value.split(',')[0] || 'Community', url: e.URL?.value || f.page, source: f.name });
  }
  console.log(`${f.name}: ${events.length} events`);
  return events;
}

// ---- public Google Calendars, through Google's official Calendar API (needs GOOGLE_API_KEY) ----
async function readGoogle(f) {
  const key = process.env.GOOGLE_API_KEY;
  if (!key) { console.log(`skip ${f.name}: no GOOGLE_API_KEY yet`); return []; }
  const q = new URLSearchParams({ key, singleEvents: 'true', orderBy: 'startTime', maxResults: '2500', timeZone: TZ,
    timeMin: parse(today).toISOString(), timeMax: parse(addDays(last, 1)).toISOString() });
  const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(f.calendarId)}/events?${q}`);
  if (!r.ok) { console.log(`skip ${f.name}: HTTP ${r.status}`); return []; }
  const events = [];
  for (const e of (await r.json()).items || []) {
    if (!e.summary || e.status === 'cancelled') continue;
    const s = e.start.dateTime ? { day: e.start.dateTime.slice(0, 10), time: clock(+e.start.dateTime.slice(11, 13), +e.start.dateTime.slice(14, 16)) } : { day: e.start.date, time: 'All day' };
    const days = [s.day];
    if (e.end?.date) for (let d = addDays(s.day, 1); d < e.end.date; d = addDays(d, 1)) days.push(d);
    let title = e.summary; const m = title.match(/^([^-–]{2,30})\s+[-–]\s+(.+)$/); // "Gulfport - Storytime" -> branch, title
    let place = e.location || '';
    if (m) { title = m[2]; if (!place) place = `${m[1]} library`; }
    events.push({ title, town: guessTown(`${m ? m[1] : ''} ${place} ${e.summary}`, f.town), place, days, time: s.time, category: f.category || 'Library', url: e.htmlLink || f.page, source: f.name });
  }
  console.log(`${f.name}: ${events.length} events`);
  return events;
}

// ---- Ticketmaster Discovery API: concerts, shows and sports at coast venues (needs TICKETMASTER_KEY) ----
async function readTicketmaster(f) {
  const key = process.env.TICKETMASTER_KEY;
  if (!key) { console.log(`skip ${f.name}: no TICKETMASTER_KEY yet`); return []; }
  const events = [];
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ apikey: key, latlong: f.latlong, radius: String(f.radius), unit: 'miles', size: '200', page: String(page), sort: 'date,asc',
      startDateTime: parse(today).toISOString().slice(0, 19) + 'Z', endDateTime: parse(addDays(last, 1)).toISOString().slice(0, 19) + 'Z' });
    const r = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${q}`);
    if (!r.ok) { console.log(`skip ${f.name}: HTTP ${r.status}`); break; }
    const j = await r.json();
    for (const e of j._embedded?.events || []) {
      const v = e._embedded?.venues?.[0] || {}; const day = e.dates?.start?.localDate; if (!day) continue;
      const lt = e.dates.start.localTime; const time = lt ? clock(+lt.slice(0, 2), +lt.slice(3, 5)) : 'Time TBA';
      const town = guessTown(`${v.city?.name || ''} ${v.name || ''}`, '');
      const seg = e.classifications?.[0]?.segment?.name;
      events.push({ title: e.name, town, place: [v.name, v.address?.line1].filter(Boolean).join(', '), days: [day], time,
        category: seg === 'Music' ? 'Music' : seg === 'Sports' ? 'Sports' : 'Shows', url: e.url, source: 'Ticketmaster' });
    }
    if (page + 1 >= (j.page?.totalPages || 0)) break;
    await new Promise(res => setTimeout(res, 300)); // stay well under the rate limit
  }
  console.log(`${f.name}: ${events.length} events`);
  return events;
}

// ---- put it together ----
const manual = JSON.parse(await readFile(new URL('data/manual-events.json', ROOT), 'utf8'));
const { feeds } = JSON.parse(await readFile(new URL('data/sources.json', ROOT), 'utf8'));
let all = manual.map(e => ({ ...e, days: expand(e) }));
for (const f of feeds.filter(f => f.enabled && (f.url || f.calendarId || f.type === 'ticketmaster'))) {
  try { all.push(...await (f.type === 'google' ? readGoogle(f) : f.type === 'ticketmaster' ? readTicketmaster(f) : readFeed(f))); } catch (err) { console.log(`skip ${f.name}: ${err.message}`); }
}
const seen = new Set();
const events = all
  .map(({ from, to, repeat, ...e }) => ({ ...e, days: e.days.filter(d => d >= today && d <= last) }))
  .filter(e => e.days.length && TOWNS.includes(e.town))
  .filter(e => { const k = e.title.toLowerCase().replace(/\W/g, '') + e.days[0]; if (seen.has(k)) return false; seen.add(k); return true; });

const meetings = JSON.parse(await readFile(new URL('data/meetings.json', ROOT), 'utf8')).filter(m => TOWNS.includes(m.town));
await writeFile(new URL('site/events.json', ROOT), JSON.stringify({ updated: new Date().toISOString(), events, meetings }, null, 1));
console.log(`wrote ${events.length} events, ${meetings.length} meetings (${today} to ${last})`);
