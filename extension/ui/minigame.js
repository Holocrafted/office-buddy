/* minigame.js — 5 Runden "klick bei Grün" im Tab. */
(function () {
  'use strict';

  /* global OfficeBuddyMinigame, OfficeBuddyApi */

  const circle = document.getElementById('circle');
  const info = document.getElementById('info');
  const roundScores = [];
  let round = 0;
  let greenAt = 0;
  let waiting = false;

  function nextRound() {
    round++;
    if (round > OfficeBuddyMinigame.ROUNDS) return finish();
    info.textContent = 'Runde ' + round + ' / ' + OfficeBuddyMinigame.ROUNDS + ' — warte auf Grün, dann klicken!';
    circle.style.background = '#888';
    waiting = false;
    const delay = 500 + Math.random() * 1500;
    setTimeout(() => {
      circle.style.background = '#5fb85a';
      greenAt = performance.now();
      waiting = true;
    }, delay);
  }

  circle.addEventListener('click', () => {
    if (!waiting) return;
    waiting = false;
    const ms = performance.now() - greenAt;
    roundScores.push(OfficeBuddyMinigame.scoreRound(ms));
    nextRound();
  });

  async function finish() {
    const res = await OfficeBuddyApi.minigameResult(roundScores);
    const r = res && res.result ? res.result : OfficeBuddyMinigame.finalize(roundScores);
    info.textContent = 'Fertig! Score ' + r.score + ' → +' + r.xp + ' XP';
    circle.style.background = '#7fc96b';
  }

  nextRound();
})();
