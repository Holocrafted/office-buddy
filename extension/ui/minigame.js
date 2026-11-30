/* minigame.js — 5 Runden "klick bei Grün"; der Companion spielt mit (idle/happy/pet-Animation). */
(function () {
  'use strict';

  /* global OfficeBuddyMinigame, OfficeBuddyApi, OfficeBuddyRender */

  const circle = document.getElementById('circle');
  const info = document.getElementById('info');
  const buddy = document.getElementById('buddy');
  const roundScores = [];
  let round = 0;
  let greenAt = 0;
  let waiting = false;
  let buddyAnim = 'idle';
  let buddyMood = 'happy';
  let companion = null;
  let frame = 0;

  async function loadBuddy() {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) {
        companion = res.companion;
        buddyMood = companion.mood || 'happy';
      }
    } catch (e) { /* ohne Companion trotzdem spielbar */ }
  }

  function tickBuddy() {
    if (companion) {
      OfficeBuddyRender.drawCompanion(buddy, {
        speciesId: companion.speciesId,
        color: companion.color,
        mood: buddyMood,
        frame: frame++,
        anim: buddyAnim,
      });
    }
    setTimeout(tickBuddy, 250);
  }

  function nextRound() {
    round++;
    if (round > OfficeBuddyMinigame.ROUNDS) return finish();
    info.textContent = 'Runde ' + round + ' / ' + OfficeBuddyMinigame.ROUNDS + ' — warte auf Grün, dann klicken!';
    circle.style.background = '#888';
    waiting = false;
    buddyAnim = 'sit';
    const delay = 500 + Math.random() * 1500;
    setTimeout(() => {
      circle.style.background = '#5fb85a';
      greenAt = performance.now();
      waiting = true;
      buddyAnim = 'happy';
    }, delay);
  }

  circle.addEventListener('click', () => {
    if (!waiting) return;
    waiting = false;
    const ms = performance.now() - greenAt;
    const score = OfficeBuddyMinigame.scoreRound(ms);
    roundScores.push(score);
    buddyAnim = score > 700 ? 'pet' : 'happy'; // gute Reaktion -> Herzchen
    setTimeout(() => { if (waiting === false && round < OfficeBuddyMinigame.ROUNDS) buddyAnim = 'idle'; }, 900);
    nextRound();
  });

  async function finish() {
    buddyAnim = 'happy';
    const res = await OfficeBuddyApi.minigameResult(roundScores);
    const r = res && res.result ? res.result : OfficeBuddyMinigame.finalize(roundScores);
    info.textContent = 'Fertig! Score ' + r.score + ' → +' + r.xp + ' XP' + (companion && companion.mood === 'happy' ? ' (inkl. +10% Buddy-Bonus)' : '');
    circle.style.background = '#7fc96b';
  }

  loadBuddy().then(() => {
    tickBuddy();
    nextRound();
  });
})();
