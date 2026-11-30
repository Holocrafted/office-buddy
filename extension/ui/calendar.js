/* calendar.js — Kalender-Seite: manuelle Termine + lokaler .ics-Import (alles lokal, nie gesendet). */
(function () {
  'use strict';

  /* global OfficeBuddyStorage, OfficeBuddyCalendar, chrome */

  const msg = document.getElementById('msg');
  const list = document.getElementById('cal-list');

  async function getCal() {
    const cal = await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.calendar);
    return cal && typeof cal === 'object' ? cal : { manual: [], imported: [], remote: [], notified: {} };
  }

  async function saveCal(cal) {
    await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.calendar, cal);
  }

  function fmtRange(ev) {
    const d = new Date(ev.start);
    const date = d.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: '2-digit' });
    if (ev.allDay) return date + ' · ganztägig';
    return date + ' · ' + OfficeBuddyCalendar.fmtTime(ev.start) + (ev.end ? '–' + OfficeBuddyCalendar.fmtTime(ev.end) : '');
  }

  async function render() {
    const cal = await getCal();
    const events = OfficeBuddyCalendar.mergeEvents(cal.manual, cal.imported, cal.remote);
    const now = Date.now();
    const horizon = 7 * 24 * 60 * 60 * 1000;
    const upcoming = OfficeBuddyCalendar.upcoming(events, now, horizon);
    list.innerHTML = '';
    if (upcoming.length === 0) {
      list.innerHTML = '<p class="muted">Nichts anstehend.</p>';
      return;
    }
    for (const ev of upcoming) {
      const row = document.createElement('div');
      row.className = 'cal-item';
      const left = document.createElement('span');
      left.innerHTML = '<span class="cal-time">' + fmtRange(ev) + '</span> ' + ev.summary +
        ' <span class="muted">(' + (ev.source === 'manual' ? 'manuell' : ev.source === 'remote' ? 'ICS-URL' : 'ICS-Import') + ')</span>';
      row.appendChild(left);
      if (ev.source === 'manual') {
        const del = document.createElement('button');
        del.className = 'secondary';
        del.textContent = '✕';
        del.addEventListener('click', async () => {
          const c = await getCal();
          c.manual = OfficeBuddyCalendar.removeManual(c.manual, ev.uid);
          await saveCal(c);
          render();
        });
        row.appendChild(del);
      }
      list.appendChild(row);
    }
  }

  document.getElementById('ev-add').addEventListener('click', async () => {
    const summary = document.getElementById('ev-summary').value;
    const startVal = document.getElementById('ev-start').value;
    const endVal = document.getElementById('ev-end').value;
    if (!startVal) {
      msg.textContent = 'Bitte Start-Zeit angeben.';
      return;
    }
    const cal = await getCal();
    cal.manual = OfficeBuddyCalendar.addManual(cal.manual, {
      summary,
      start: new Date(startVal).getTime(),
      end: endVal ? new Date(endVal).getTime() : null,
    });
    await saveCal(cal);
    document.getElementById('ev-summary').value = '';
    document.getElementById('ev-start').value = '';
    document.getElementById('ev-end').value = '';
    msg.textContent = '✓ Termin gespeichert (lokal).';
    render();
  });

  document.getElementById('ics-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const events = OfficeBuddyCalendar.parseICS(text, 'ics');
    const cal = await getCal();
    const known = {};
    for (const ex of cal.imported) known[ex.uid] = true;
    let added = 0;
    for (const ev of events) {
      if (!known[ev.uid]) {
        cal.imported.push(ev);
        known[ev.uid] = true;
        added++;
      }
    }
    await saveCal(cal);
    msg.textContent = '✓ ' + added + ' Termin(e) importiert (' + events.length + ' in der Datei).';
    render();
  });

  document.getElementById('back').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/popup.html') });
  });

  render();
})();
