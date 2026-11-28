/* burn.js — Sorgen loswerden + Burn-Animation. Text verlässt die Seite nie. */
(function () {
  'use strict';

  /* global OfficeBuddyBurn, OfficeBuddyApi */

  document.getElementById('burn').addEventListener('click', async () => {
    const ta = document.getElementById('text');
    const stage = document.getElementById('burn-stage');
    const session = OfficeBuddyBurn.createBurnSession(ta.value);
    await OfficeBuddyApi.recordMood(session.mood);

    stage.textContent = session.reaction.line + ' (' + session.reaction.anim + ')';

    // Burn-Animation: Textfeld wird visuell "verbrannt" und geleert.
    ta.style.transition = 'opacity 1.2s, filter 1.2s';
    ta.style.opacity = '0';
    ta.style.filter = 'blur(6px) brightness(1.6) sepia(1) hue-rotate(-30deg)';
    setTimeout(() => {
      ta.value = ''; // Text sofort gelöscht — nur im RAM, nie persistiert
      ta.style.opacity = '1';
      ta.style.filter = 'none';
    }, 1300);
  });
})();
