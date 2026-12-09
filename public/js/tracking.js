// Conversion tracking for the marketing site, landing pages and blog.
// External file so the CSP needs no script-src 'unsafe-inline'.
//
//   window.opTrack('start_trial')                       a custom event
//   <a data-track="signup_click" data-track-loc="hero"> click tracking
//
// Every event goes to Plausible (cookieless, no consent needed). It also
// goes to Google (GA4 and/or Google Ads) when an ID is set below AND the
// visitor has accepted cookies; until both are true Google's script is
// never fetched, so nothing is set and nothing is sent.
//
// TO GO LIVE WITH GOOGLE ADS: fill in the IDs. They are public values (they
// appear in every tagged page's source), not secrets.
var OP_TRACKING = {
  ga4: '',            // GA4 measurement ID, e.g. 'G-XXXXXXXXXX'
  googleAds: '',      // Google Ads tag ID, e.g. 'AW-123456789'
  adsTrialLabel: '',  // conversion label of the "Trial started" action
};

(function () {
  var cfg = OP_TRACKING;
  var googleLoaded = false;

  // Queue stub: events fired before Plausible's deferred script has loaded
  // are replayed by it.
  window.plausible = window.plausible || function () {
    (window.plausible.q = window.plausible.q || []).push(arguments);
  };

  function consented() {
    try {
      var p = JSON.parse(localStorage.getItem('op_cookie_consent') || 'null');
      return !!(p && p.v === 1 && p.choice === 'accept');
    } catch (e) { return false; }
  }

  function loadGoogle() {
    var id = cfg.ga4 || cfg.googleAds;
    if (googleLoaded || !id || typeof gtag !== 'function') return;
    googleLoaded = true;
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
    document.head.appendChild(s);
    gtag('js', new Date());
    if (cfg.ga4) gtag('config', cfg.ga4);
    if (cfg.googleAds) gtag('config', cfg.googleAds);
  }

  // Called by cookie-banner.js when the visitor clicks "Accept all".
  window.opTrackingConsent = loadGoogle;

  window.opTrack = function (name, props) {
    props = props || {};
    try { window.plausible(name, { props: props }); } catch (e) {}
    if (!googleLoaded) return;
    try {
      gtag('event', name, props);
      if (name === 'start_trial' && cfg.googleAds && cfg.adsTrialLabel) {
        gtag('event', 'conversion', { send_to: cfg.googleAds + '/' + cfg.adsTrialLabel });
      }
    } catch (e) {}
  };

  if (consented()) loadGoogle();

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-track]') : null;
    if (!el) return;
    window.opTrack(el.getAttribute('data-track'), {
      location: el.getAttribute('data-track-loc') || '',
      page: window.location.pathname,
    });
  });
})();
