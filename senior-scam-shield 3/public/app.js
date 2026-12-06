const $ = (s) => document.querySelector(s);
const MODES = {
  message: ['Paste a message or what the caller said', 'Include everything they said, even links, amounts, or requests for private codes.', 'Paste the message or call transcript here'],
  url: ['Type or paste the link', 'Paste it without opening. A local neural network and URL checks estimate its danger.', 'https://example.com/page'],
  phone: ['Check a phone number pattern', 'For international numbers, include the country code (for example, +44). Codes do not prove where the caller is.', '+44 20 7946 0958']
};
const LABEL = { safe: 'Looks safe', careful: 'Be careful', scam: 'Likely a scam' };
const URL_LABEL = { safe: 'Looks low risk', careful: 'Be careful', scam: 'Likely dangerous' };
const ICON = { safe: '✓', careful: '!', scam: '✕' };
let type = 'message', last = null;

const themeToggle = $('#theme-toggle');
const themeIcon = $('#theme-icon');
const themeLabel = $('#theme-label');
const storedTheme = localStorage.getItem('theme');
let theme = storedTheme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
function applyTheme(value) {
  theme = value;
  document.documentElement.dataset.theme = value;
  document.querySelector('meta[name="theme-color"]').content = value === 'dark' ? '#101a15' : '#ffffff';
  themeToggle.setAttribute('aria-pressed', String(value === 'dark'));
  themeIcon.textContent = value === 'dark' ? '☀' : '☾';
  themeLabel.textContent = value === 'dark' ? 'Light mode' : 'Dark mode';
}
themeToggle.addEventListener('click', () => {
  const next = theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', next);
  applyTheme(next);
});
applyTheme(theme);

function setMode(t) {
  type = t;
  document.querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.type === t));
  const [l, h, p] = MODES[t];
  $('#label').textContent = l; $('#hint').textContent = h; $('#input').placeholder = p; $('#input').value = '';
  showError('');
}
const showError = (m) => { $('#error').textContent = m; $('#error').classList.toggle('hidden', !m); };
document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.type)));
$('#clear').addEventListener('click', () => {
  setMode(type);
  $('#result').classList.add('hidden');
  $('#input').focus();
});
async function api(url, opts) {
  const r = await fetch(url, opts), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}
$('#check').addEventListener('click', async () => {
  const btn = $('#check'); showError('');
  if (!$('#input').value.trim()) return showError('Please add something to check first.');
  const btnText = btn.querySelector('span:first-child');
  btn.disabled = true; btnText.textContent = 'Checking...';
  try {
    last = { ...(await api('/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, input: $('#input').value }) })), type };
    render(last); loadHistory(); loadStats();
  } catch (e) { showError(e.message); }
  btn.disabled = false; btnText.textContent = 'Check now';
});
function render(r) {
  const isPhone = r.type === 'phone';
  const el = $('#result'); el.dataset.level = isPhone ? 'phone' : r.verdict; el.dataset.type = r.type; el.classList.remove('hidden');
  $('#result-kicker').textContent = isPhone ? 'NUMBER PATTERN' : 'SHIELD RESULT';
  $('#badge').textContent = isPhone ? 'i' : ICON[r.verdict];
  $('#verdict').textContent = isPhone ? r.displayVerdict : (r.type === 'url' ? URL_LABEL[r.verdict] : LABEL[r.verdict]);
  $('#score-ring').classList.remove('hidden');
  $('#score-number').textContent = r.score;
  $('#score-caption').textContent = 'risk';
  $('#score-ring').style.borderColor = isPhone
    ? r.score < 35 ? '#89c6a4' : r.score < 60 ? '#d9b351' : '#df817a'
    : r.verdict === 'safe' ? '#89c6a4' : r.verdict === 'careful' ? '#d9b351' : '#df817a';
  $('#reasons').replaceChildren(...r.reasons.map((x) => Object.assign(document.createElement('li'), { textContent: x })));
  $('#advice').textContent = r.advice;
  $('#engine').textContent = isPhone
    ? 'Pattern-based risk indicator, not a probability. Uses number format, region, premium-rate type, and selected U.S. prefix complaint categories; no exact-number lookup.'
    : r.type === 'url'
      ? 'Checked locally with a neural network trained on the supplied URL dataset and additional link checks. The score is an estimate, not a guarantee.'
    : 'Checked locally with a neural network and scam-pattern rules.';
  el.focus(); el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 2600);
}
$('#copy').addEventListener('click', async () => {
  if (!last) return;
  const note = last.type === 'phone'
    ? `I checked phone-number patterns with Senior Scam Shield.\nResult: ${last.displayVerdict}\nPattern risk: ${last.score}/100 (not a probability)\nCountry/region: ${last.country || 'not identified'} (+${last.countryCallingCode || 'unknown'})\nNumber type: ${last.numberType || 'not identified'}\nWhat we noticed: ${last.reasons.join('; ')}\nReminder: caller ID can be spoofed. ${last.advice}`
    : last.type === 'url'
      ? `I checked a link with Senior Scam Shield.\nResult: ${URL_LABEL[last.verdict]} (danger score ${last.score}/100)\nWhy: ${last.reasons.join('; ')}\nAdvice: ${last.advice}`
    : `I checked something suspicious with Senior Scam Shield.\nResult: ${LABEL[last.verdict]} (risk ${last.score}/100)\nWhy: ${last.reasons.join('; ')}\nAdvice: ${last.advice}`;
  try {
    await navigator.clipboard.writeText(note);
    $('#copy').textContent = 'Copied';
    showToast('Result copied for your family');
  } catch {
    $('#copy').textContent = 'Copy not available';
  }
});
$('#family-button').addEventListener('click', () => showToast('Call a family member or someone you trust before taking action'));
async function loadHistory() {
  try {
    const rows = await api('/api/history'); if (!rows.length) return;
    $('#history').replaceChildren(...rows.map((r) => {
      const li = document.createElement('li'), dot = document.createElement('span'), t = document.createElement('span'), label = document.createElement('span');
      dot.className = 'chip-dot ' + (r.type === 'phone' ? 'careful' : r.verdict);
      t.className = 'txt';
      t.textContent = r.input;
      label.className = 'chip-label';
      label.textContent = r.type === 'phone' ? 'Pattern check' : r.type === 'url' ? URL_LABEL[r.verdict] : LABEL[r.verdict];
      li.append(dot, t, label);
      return li;
    }));
    $('#check-count').textContent = `${rows.length} recent ${rows.length === 1 ? 'check' : 'checks'}`;
  } catch {}
}
async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#status').textContent = `Analysis runs locally. Checks saved: ${s.total}.`;
  } catch {}
}
$('#run-tests').addEventListener('click', async () => {
  try {
    const m = await api('/api/test', { method: 'POST' }), pct = (v) => Math.round(v * 100) + '%';
    $('#metrics').innerHTML = '';
    [['Message accuracy', pct(m.accuracy)], ['Message precision', pct(m.precision)], ['Message recall', pct(m.recall)], ['Message holdout', m.n], ['Link NN accuracy', pct(m.linkModelAccuracy)], ['Link NN precision', pct(m.linkModelPrecision)], ['Link NN recall', pct(m.linkModelRecall)], ['Link baseline accuracy', pct(m.linkModelBaselineAccuracy)], ['Link holdout', m.linkModelTestSize], ['Rules only', pct(m.rulesOnlyAccuracy)], ['Message NN only', pct(m.networkOnlyAccuracy)]].forEach(([k, v]) => {
      const d = document.createElement('div'), b = document.createElement('b'); b.textContent = v; d.append(b, k); $('#metrics').append(d);
    });
    const p = document.createElement('p'); p.className = 'muted'; p.style.gridColumn = '1 / -1'; p.textContent = m.note; $('#metrics').append(p);
  } catch (e) { $('#metrics').textContent = e.message; }
});
setMode('message'); loadHistory(); loadStats();
