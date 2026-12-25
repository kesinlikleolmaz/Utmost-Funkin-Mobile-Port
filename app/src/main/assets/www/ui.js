/* Primo Team skin: splash intro + home screen */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const splash = $('#splash'), home = $('#home');
  const hasDoc = () => $('#fileName').textContent !== 'no file';
  const showHome = () => { $('#hContinue').style.display = hasDoc() ? '' : 'none'; home.classList.add('show'); };
  const hideHome = () => home.classList.remove('show');

  $('#hOpen').onclick = () => $('#fileIn').click();
  $('#hDemo').onclick = () => { S.names = { main: 'demo.sc', tex: '' }; setDoc(SC.demo(), S.names); setTab('timeline'); hideHome(); };
  $('#hContinue').onclick = hideHome;
  $('#hHelp').onclick = () => helpDialog();
  $('#title').onclick = showHome;
  // any document load hides the home screen
  new MutationObserver(() => { if (hasDoc()) hideHome(); }).observe($('#fileName'), { childList: true, characterData: true, subtree: true });

  let done = false;
  function endSplash() {
    if (done) return; done = true;
    splash.classList.add('out');
    setTimeout(() => splash.remove(), 520);
    if (!hasDoc()) showHome();
  }
  if (/[?&](nosplash|demo)/.test(location.search)) { splash.remove(); done = true; if (!hasDoc()) showHome(); }
  else { splash.addEventListener('click', endSplash); setTimeout(endSplash, 3300); }
})();
