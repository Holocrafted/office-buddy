/*
 * calendar.js — lokaler Kalender (UMD: Extension UND Node für Tests). Keine Abhängigkeiten.
 * Quellen (alles lokal im Storage-Key `calendar`): manuell eingetragene Termine,
 * importierte .ics-Datei, remote ICS-URL (z. B. Outlook "Kalender veröffentlichen" als ICS).
 * Nie gesendet: landet NICHT in der Sync-Whitelist.
 *
 * Storage-Form (KEYS.calendar): { manual: [...], imported: [...], remote: [...], notified: {uid: ts} }
 * Event: { uid, summary, start (ms), end (ms|null), allDay (bool), source: 'manual'|'ics'|'remote' }
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyCalendar = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const HORIZON_MS = 30 * 60 * 1000; // Benachrichtigung bis 30 Min vor Start
  const DAY_MS = 24 * 60 * 60 * 1000;

  /* ---------- ICS-Parsing (RFC 5545, Auszug) ---------- */

  // Zeilen entfalten (Fortsetzung = führendes Leerzeichen/Tab) und in KEY;PARAMS:VALUE splitten.
  function unfold(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const out = [];
    for (const line of lines) {
      if ((line.charAt(0) === ' ' || line.charAt(0) === '\t') && out.length > 0) {
        out[out.length - 1] += line.slice(1);
      } else if (line.length > 0) {
        out.push(line);
      }
    }
    return out;
  }

  function parseProp(line) {
    const idx = line.indexOf(':');
    if (idx === -1) return null;
    const head = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const semi = head.indexOf(';');
    const name = (semi === -1 ? head : head.slice(0, semi)).toUpperCase();
    const params = {};
    if (semi !== -1) {
      for (const p of head.slice(semi + 1).split(';')) {
        const eq = p.indexOf('=');
        if (eq !== -1) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
      }
    }
    return { name, params, value };
  }

  function unescapeText(v) {
    return String(v || '')
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  // DTSTART-Formate: 20260131T143000Z (UTC) | 20260131T143000 (lokal) | 20260131 (ganztägig)
  function parseIcsDate(value, params) {
    const v = String(value || '').trim();
    let m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
    if (m) {
      const utc = v.charAt(v.length - 1) === 'Z';
      const y = +m[1], mo = +m[2] - 1, d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
      return utc ? Date.UTC(y, mo, d, h, mi, s) : new Date(y, mo, d, h, mi, s).getTime();
    }
    m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) {
      return { allDay: true, ms: new Date(+m[1], +m[2] - 1, +m[3]).getTime() };
    }
    return null;
  }

  // parseICS(text, source) -> Event-Liste (nur VEVENTs mit gültigem DTSTART, STATUS:CANCELLED übersprungen)
  function parseICS(text, source) {
    const events = [];
    let inEvent = false;
    let cur = null;
    for (const line of unfold(text)) {
      const prop = parseProp(line);
      if (!prop) continue;
      if (prop.name === 'BEGIN' && prop.value.toUpperCase() === 'VEVENT') {
        inEvent = true;
        cur = { uid: '', summary: '', start: null, end: null, allDay: false };
      } else if (prop.name === 'END' && prop.value.toUpperCase() === 'VEVENT') {
        if (inEvent && cur && cur.start !== null && cur.status !== 'CANCELLED') {
          events.push({
            uid: cur.uid || 'ics-' + cur.start + '-' + events.length,
            summary: unescapeText(cur.summary) || '(ohne Titel)',
            start: cur.start,
            end: cur.end,
            allDay: !!cur.allDay,
            source: source || 'ics',
          });
        }
        inEvent = false;
        cur = null;
      } else if (inEvent && cur) {
        if (prop.name === 'UID') cur.uid = prop.value.trim();
        else if (prop.name === 'SUMMARY') cur.summary = prop.value;
        else if (prop.name === 'STATUS') cur.status = prop.value.toUpperCase();
        else if (prop.name === 'DTSTART') {
          const d = parseIcsDate(prop.value, prop.params);
          if (d && typeof d === 'object') { cur.start = d.ms; cur.allDay = true; }
          else if (typeof d === 'number') cur.start = d;
        } else if (prop.name === 'DTEND') {
          const d = parseIcsDate(prop.value, prop.params);
          if (d && typeof d === 'object') cur.end = d.ms + DAY_MS;
          else if (typeof d === 'number') cur.end = d;
        }
      }
    }
    return events;
  }

  /* ---------- Manuelle Termine ---------- */

  function addManual(list, ev, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const manual = Array.isArray(list) ? list.slice() : [];
    const entry = {
      uid: 'manual-' + t + '-' + Math.floor(Math.random() * 1e6),
      summary: String((ev && ev.summary) || '').trim() || '(ohne Titel)',
      start: Number(ev && ev.start),
      end: ev && ev.end ? Number(ev.end) : null,
      allDay: false,
      source: 'manual',
    };
    if (!isFinite(entry.start)) return manual;
    manual.push(entry);
    return manual;
  }

  function removeManual(list, uid) {
    return (Array.isArray(list) ? list : []).filter((e) => e.uid !== uid);
  }

  /* ---------- Abfragen ---------- */

  function mergeEvents() {
    const out = [];
    const seen = {};
    for (const list of arguments) {
      if (!Array.isArray(list)) continue;
      for (const ev of list) {
        if (!ev || !isFinite(ev.start)) continue;
        const key = ev.uid || (ev.start + '|' + ev.summary);
        if (seen[key]) continue;
        seen[key] = true;
        out.push(ev);
      }
    }
    out.sort((a, b) => a.start - b.start);
    return out;
  }

  // Termine, die gerade laufen oder innerhalb von horizonMs starten.
  function upcoming(events, now, horizonMs) {
    const t = typeof now === 'number' ? now : Date.now();
    const horizon = typeof horizonMs === 'number' ? horizonMs : HORIZON_MS;
    return (Array.isArray(events) ? events : [])
      .filter((ev) => isFinite(ev.start) && ev.start <= t + horizon && (ev.end || ev.start + 60 * 60 * 1000) >= t)
      .sort((a, b) => a.start - b.start);
  }

  // Termine des heutigen lokalen Tages (für Kalender-Ansicht).
  function todayEvents(events, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const d = new Date(t);
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayEnd = dayStart + DAY_MS;
    return (Array.isArray(events) ? events : [])
      .filter((ev) => isFinite(ev.start) && ev.start < dayEnd && (ev.end || ev.start + 60 * 60 * 1000) >= dayStart)
      .sort((a, b) => a.start - b.start);
  }

  function fmtTime(ms) {
    const d = new Date(ms);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  return { HORIZON_MS, DAY_MS, parseICS, addManual, removeManual, mergeEvents, upcoming, todayEvents, fmtTime };
});
