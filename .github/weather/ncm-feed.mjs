// Copies the National Center for Meteorology's weather warnings (CC BY 4.0) that touch the
// Eastern Province or the road to Riyadh into one small JSON file, because the NCM feed can't be
// read by a web page. Run by tools/ncm-feed.yml, planned every 30 minutes and really started by
// GitHub 3 to 10 hours apart:
//   node tools/ncm-feed.mjs out/warnings.json
// tools/publish.mjs puts both in the public repo, where such jobs are free. So this file is
// readable by anyone, and needs nothing from the app.
// The XML is read with plain patterns, never an XML parser, so nothing in it is ever expanded or
// fetched; only links to ncm.gov.sa/cap/<lang>/alerts/<id>.xml are followed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What is copied: [south, west, north, east]. The same as in js/warnings.js. */
export const REGION = [22.5, 45.5, 28.6, 51.0];
const RSS = 'https://www.ncm.gov.sa/ar/cap-alerts';
const CAP = (lang, id) => `https://www.ncm.gov.sa/cap/${lang}/alerts/${id}.xml`;
const LINK = /^https:\/\/www\.ncm\.gov\.sa\/cap\/ar\/alerts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.xml$/;
// The two provinces by the name the list gives them, each as a box: for a warning whose own file
// cannot be read, so its exact place is not known.
const PROVINCES = [[/الشرقية/, [22.5, 48.0, 28.6, 51.0]], [/الرياض/, [22.5, 45.5, 27.5, 48.0]]];
const TIME = '([A-Z][a-z]{2}, \\d{1,2} [A-Z][a-z]{2} \\d{4} [\\d:]{8} GMT)';
const FROM_TO = new RegExp(`${TIME}\\s*To:\\s*${TIME}`);
const MAX_BYTES = 1024 * 1024;
const MAX_ITEMS = 300;
const MAX_POINTS = 400;

const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]*>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&')
  .trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

/** 1 yellow, 2 orange, 3 red: the colour in the headline, else the CAP severity. */
export function levelOf(headline, severity) {
  const h = String(headline || '');
  if (/أحمر|\bred\b/i.test(h)) return 3;
  if (/برتقالي|\borange\b/i.test(h)) return 2;
  if (/أصفر|\byellow\b/i.test(h)) return 1;
  return { Extreme: 3, Severe: 2 }[severity] || 1;
}

/** Every warning in the official list: its id, or null when the list gives no usable link, and its line. */
export function listed(rssXml) {
  if (!/<rss[\s>]/.test(rssXml)) throw new Error('not the list');
  const items = [];
  for (const m of String(rssXml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const id = (tag(m[1], 'link').match(LINK) || [])[1] || null;
    if (id && items.some((i) => i.id === id)) continue;
    items.push({ id, title: tag(m[1], 'title'), description: tag(m[1], 'description') });
    if (items.length >= MAX_ITEMS) break;
  }
  return items;
}

/** The alert ids the RSS links to (only well-formed ncm.gov.sa alert links). */
export const capLinks = (rssXml) => listed(rssXml).map((i) => i.id).filter(Boolean);

/** A warning read from its line in the list ("event, province" and its times), or null if it is not for here. */
export function standIn({ title, description }) {
  const cut = title.search(/[,،]/);
  const times = description.match(FROM_TO);
  if (cut < 1 || !times) return null;
  const onset = Date.parse(times[1]), expires = Date.parse(times[2]);
  const polygons = PROVINCES.filter(([name]) => name.test(title.slice(cut)))
    .map(([, [s, w, n, e]]) => [[s, w], [s, e], [n, e], [n, w]]);
  if (!Number.isFinite(onset) || !Number.isFinite(expires) || !polygons.length) return null;
  return { event: title.slice(0, cut).trim().slice(0, 60), level: levelOf(title, ''),
    onset: new Date(onset).toISOString(), expires: new Date(expires).toISOString(), polygons };
}

function polygon(text) {
  let pts = text.trim().split(/\s+/).map((pair) => pair.split(',').map(Number));
  if (pts.some((p) => p.length !== 2 || !p.every(Number.isFinite))) return null;
  if (pts.length > MAX_POINTS) { const step = Math.ceil(pts.length / MAX_POINTS); pts = pts.filter((_, i) => i % step === 0); }
  return pts.length >= 3 ? pts : null;
}

/** One CAP 1.2 alert: {event, level, onset, expires, polygons} or null. */
export function parseCap(xml) {
  const s = String(xml);
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) return null;
  // only real alerts: no tests, exercises, cancellations or all-clears
  const msgType = tag(s, 'msgType');
  if (tag(s, 'status') !== 'Actual' || !(msgType === 'Alert' || msgType === 'Update')) return null;
  const info = (s.match(/<info>([\s\S]*?)<\/info>/) || [])[1];
  if (!info || tag(info, 'responseType') === 'AllClear') return null;
  const onset = Date.parse(tag(info, 'onset') || tag(info, 'effective'));
  const expires = Date.parse(tag(info, 'expires'));
  const polygons = [...info.matchAll(/<polygon>([^<]*)<\/polygon>/g)].map((m) => polygon(m[1])).filter(Boolean);
  const event = tag(info, 'event').slice(0, 60);
  if (!event || !Number.isFinite(onset) || !Number.isFinite(expires) || !polygons.length) return null;
  return {
    event, level: levelOf(tag(info, 'headline'), tag(info, 'severity')),
    onset: new Date(onset).toISOString(), expires: new Date(expires).toISOString(), polygons,
  };
}

/** True if any polygon's box overlaps the region box. */
export function inRegion(alert) {
  const [s, w, n, e] = REGION;
  return !!alert && alert.polygons.some((p) => {
    const lats = p.map((x) => x[0]), lons = p.map((x) => x[1]);
    return Math.min(...lats) <= n && Math.max(...lats) >= s && Math.min(...lons) <= e && Math.max(...lons) >= w;
  });
}

const r3 = (x) => Math.round(x * 1000) / 1000;

/** entries: [{id, ar, en}] where en may be null. */
export function buildFeed(entries, now) {
  return {
    at: now.toISOString(),
    source: 'National Center for Meteorology, Saudi Arabia (ncm.gov.sa)',
    licence: 'CC BY 4.0',
    alerts: entries.map(({ id, ar, en }) => ({
      id, event: { ar: ar.event, en: en ? en.event : null }, level: ar.level,
      onset: ar.onset, expires: ar.expires, polygons: ar.polygons.map((p) => p.map(([a, b]) => [r3(a), r3(b)])),
    })),
  };
}

/** The warnings for the region: each from its own file, asked for twice, else from its line in the list. */
export async function readAll(items, get) {
  const twice = (url) => get(url).catch(() => get(url)).catch(() => null);
  const entries = [];
  for (const item of items) {
    const file = item.id ? await twice(CAP('ar', item.id)) : null;
    const ar = file === null ? standIn(item) : parseCap(file);
    if (!inRegion(ar)) continue;
    const en = file === null ? null : parseCap(await twice(CAP('en', item.id)) || '');
    entries.push({ id: item.id || '', ar, en });
  }
  return entries;
}

async function get(url) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  const body = await res.text();
  if (body.length > MAX_BYTES) throw new Error(`${url} too big`);
  return body;
}

async function main(out) {
  const items = listed(await get(RSS));
  const entries = await readAll(items, get);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(buildFeed(entries, new Date())));
  console.log(`${items.length} warnings in the list, ${entries.length} for the region`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2] || 'warnings.json').catch((e) => { console.error(e.message); process.exit(1); });
}
