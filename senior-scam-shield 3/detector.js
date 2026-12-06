// Local engine: transparent rules plus a neural network trained at startup on data/dataset.txt.
const { parsePhoneNumberFromString } = require('libphonenumber-js');
const linkModel = require('./link-model');
const { getHostname } = require('./link-features');
const askSecret = { test: (t) => { const re = /\b(tell|give|read|send|text|share|provide|confirm|enter|say)\b[^.?!]{0,45}\b(pin|password|passcode|ssn|social security|verification code|one[- ]time code|account number|bank login|card numbers?|medicare number|the code)/gi; let m; while ((m = re.exec(t))) { if (!/(never|not|n't|won't|nobody|no one|anyone)\W*(\w+\W+){0,3}$/i.test(t.slice(Math.max(0, m.index - 30), m.index))) return true; } return false; } };
const RULES = [
  [/\b(urgent|immediately|right now|act now|within 24 hours|final notice|last warning|expires today)\b/i, 18, 'Pressures you to act fast'],
  [/\b(gift ?cards?|wire transfer|western union|bitcoin|crypto|zelle|cash ?app|prepaid card|money order)\b/i, 30, 'Asks for payment that is hard to trace'],
  [/\b(irs|social security|medicare|microsoft|apple support|fbi|police|bank of america|paypal|amazon)\b/i, 12, 'Claims to be a trusted organization'],
  [/\b(grandma|grandpa|grandson|granddaughter|it'?s me|in jail|bail|had an accident)\b/i, 18, 'Tells a family emergency story'],
  [/\b(don'?t tell|do not tell|keep (this|it) (a )?secret|confidential)\b/i, 22, 'Asks you to keep it secret'],
  [/\b(you('ve| have) won|lottery|sweepstakes|prize|claim your|inheritance|free (gift|money))\b/i, 24, 'Promises a prize or windfall'],
  [/\b(verify your (account|identity)|password|ssn|social security number|pin|one[- ]time (code|passcode)|otp|account number)\b/i, 22, 'Asks for private codes or numbers'],
  [/\b(arrest|warrant|suspended|frozen|legal action|lawsuit|deport|unpaid fine)\b/i, 20, 'Threatens you with trouble'],
  [askSecret, 30, 'Asks you to tell or send private codes or numbers'],
  [/\b(teamviewer|anydesk|remote access|install (this|the) app)\b/i, 25, 'Wants control of your computer']
];
const BRANDS = ['paypal', 'amazon', 'irs', 'ssa', 'medicare', 'chase', 'wellsfargo', 'usps', 'netflix', 'apple', 'microsoft'];
const OFFICIAL_DOMAINS = {
  paypal: ['paypal.com'],
  amazon: ['amazon.com', 'amazon.co.uk', 'amazon.ca', 'amazon.com.au'],
  irs: ['irs.gov'],
  ssa: ['ssa.gov'],
  medicare: ['medicare.gov'],
  chase: ['chase.com'],
  wells: ['wellsfargo.com'],
  usps: ['usps.com'],
  fedex: ['fedex.com'],
  ups: ['ups.com'],
  netflix: ['netflix.com'],
  apple: ['apple.com', 'icloud.com'],
  microsoft: ['microsoft.com', 'live.com', 'office.com', 'outlook.com'],
  google: ['google.com'],
  bankofamerica: ['bankofamerica.com'],
  banks: ['bankofamerica.com']
};
const SHORTENERS = new Set(['bit.ly','tinyurl.com','t.co','goo.gl','ow.ly','is.gd','cutt.ly','rb.gy','buff.ly','rebrand.ly','shorturl.at']);
const RISKY_TLDS = new Set(['top','xyz','click','work','zip','loan','gq','tk','ml','cf','icu','buzz','rest','fit','cam','monster','support']);

function isOfficialDomain(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith('.' + domain));
}
function isKnownOfficialHost(host) {
  return Object.values(OFFICIAL_DOMAINS).some((domains) => isOfficialDomain(host, domains));
}

function domainParts(host) {
  const parts = host.split('.').filter(Boolean);
  if (parts.length < 2) return { sld: host, root: host };
  if (parts.length >= 3 && ['co','com','net','org','gov','ac','edu'].includes(parts[parts.length - 2])) {
    return { sld: parts[parts.length - 3], root: parts.slice(-3).join('.') };
  }
  return { sld: parts[parts.length - 2], root: parts.slice(-2).join('.') };
}

function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = old;
    }
  }
  return row[b.length];
}

function normalizedBrandName(host) {
  return domainParts(host).sld
    .replace(/[^a-z0-9]/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'l')
    .replace(/3/g, 'e')
    .replace(/5/g, 's');
}
const score = (s) => Math.round(100 * (1 - Math.exp(-s / 45)));

function urlFindings(raw) {
  raw = raw.trim().replace(/[),.!?]+$/, '');
  if (!raw) return [{ w: 30, msg: 'No link was provided' }];
  if (/\s/.test(raw)) return [{ w: 30, msg: 'The address contains spaces and may be invalid' }];
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) {
    return [{ w: 35, msg: 'Uses an unfamiliar link protocol instead of http or https' }];
  }
  if (!/^https?:\/\//i.test(raw)) raw = 'http://' + raw;

  let u;
  try { u = new URL(raw); } catch { return [{ w: 30, msg: 'This does not look like a valid web address' }]; }

  const h = u.hostname.toLowerCase();
  const f = [];
  if (!['http:', 'https:'].includes(u.protocol)) {
    f.push({ w: 35, msg: 'Uses an unfamiliar link protocol' });
  }
  if (u.username || u.password) f.push({ w: 35, msg: 'Contains login details in the address, which is used to disguise the real destination' });
  if (u.protocol === 'http:' && h) f.push({ w: 12, msg: 'The link is not using encrypted HTTPS' });
  if (SHORTENERS.has(h)) f.push({ w: 24, msg: 'Shortened link hides the real destination' });
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || /^\[[0-9a-f:]+\]$/i.test(h)) f.push({ w: 30, msg: 'Uses a numeric address instead of a verified website name' });

  const tld = h.split('.').pop();
  if (RISKY_TLDS.has(tld)) f.push({ w: 22, msg: 'Uses an address ending often associated with scam sites' });
  if (h.includes('xn--') || /[^\u0000-\u007F]/.test(h)) f.push({ w: 28, msg: 'Uses international or look-alike characters that can imitate a real website' });
  if ((h.match(/-/g) || []).length >= 3) f.push({ w: 15, msg: 'Website name contains several dashes, which can be used for impersonation' });
  if (h.length > 45) f.push({ w: 12, msg: 'The website name is unusually long' });
  if (u.port && !['80','443',''].includes(u.port)) f.push({ w: 12, msg: 'Uses an unusual network port' });

  const parts = domainParts(h);
  const matchedOfficial = isKnownOfficialHost(h);

  if (!matchedOfficial) {
    const normalized = normalizedBrandName(h);
    for (const brand of [...BRANDS, 'google', 'bankofamerica']) {
      if (h.split('.').some((label) => label.replace(/-/g, '').includes(brand))) {
        f.push({ w: 38, msg: `Pretends to include the trusted name "${brand}" but is not one of its official websites` });
        break;
      }
      const key = normalizedBrandName(brand + '.com');
      if (!key) continue;
      if (normalized.includes(key) && normalized !== key) {
        f.push({ w: 38, msg: `Pretends to include the trusted name "${brand}" but is not one of its official websites` });
        break;
      }
      if (key.length >= 5 && levenshtein(normalized, key) <= 1) {
        f.push({ w: 34, msg: `The domain "${h}" closely misspells a trusted website name` });
        break;
      }
    }
  }

  const deceptiveWords = /(login|signin|verify|verification|secure|account|billing|invoice|update|suspended|payment|wallet|refund)/i;
  if (deceptiveWords.test(h) && !matchedOfficial) f.push({ w: 14, msg: 'Domain includes urgent account or payment words' });
  const redirectDest = u.searchParams ? [...u.searchParams.keys()].filter((k) => /^(url|redirect|redir|next|dest|destination|continue)$/i.test(k)) : [];
  if (redirectDest.length) f.push({ w: 18, msg: 'Address uses a redirect parameter that can hide the final website' });

  if (!f.length) f.push({ w: 0, msg: `No suspicious link patterns found for ${h}` });
  return f;
}
function phoneFindings(raw) {
  let value = raw.trim();
  if (/^011/.test(value)) value = '+' + value.slice(3);
  else if (/^00/.test(value)) value = '+' + value.slice(2);
  const phone = parsePhoneNumberFromString(value, 'US');
  if (!phone) return {
    findings: ['Could not recognize this phone-number format. Include the country calling code, such as +44. The score reflects an unreadable format, not evidence of fraud.'],
    score: score(20), displayVerdict: 'Number format not recognized', verdict: 'careful',
    advice: 'The score reflects an unreadable format, not a probability of fraud. Check the number as written and include its country calling code; a format check cannot identify who called.'
  };

  const findings = [];
  let riskWeight = 0;
  const countryName = phone.country ? new Intl.DisplayNames(['en'], { type: 'region' }).of(phone.country) : null;
  const isValid = phone.isValid();
  findings.push(countryName
    ? `Numbering-plan region: ${countryName} (+${phone.countryCallingCode}).`
    : `Recognized calling code: +${phone.countryCallingCode}; no single country is assigned by this number pattern.`);
  findings.push(isValid
    ? 'The number matches a valid format in the numbering plan; this does not verify that it is assigned or who is calling.'
    : 'The number does not fully match a valid number in the numbering plan; it may be mistyped or use an unrecognized range.');
  if (!isValid) riskWeight += 20;

  const typeNames = {
    FIXED_LINE: 'landline', MOBILE: 'mobile', FIXED_LINE_OR_MOBILE: 'landline or mobile',
    TOLL_FREE: 'toll-free', PREMIUM_RATE: 'premium-rate', SHARED_COST: 'shared-cost',
    VOIP: 'internet-based (VoIP)', PERSONAL_NUMBER: 'personal-number', PAGER: 'pager',
    UAN: 'universal-access', VOICEMAIL: 'voicemail'
  };
  const numberType = phone.getType();
  if (numberType && typeNames[numberType]) {
    findings.push(`Numbering-plan type: ${typeNames[numberType]}.`);
    if (numberType === 'PREMIUM_RATE') {
      riskWeight += 40;
      findings.push('Premium-rate numbers may charge higher fees; this contributes to the pattern score. Do not call back unless you independently expect the charge.');
    }
  }

  if (phone.country === 'US' && isValid) {
    const prefix = phone.nationalNumber.slice(0, 3);
    const pattern = PHONE_PREFIX_STATS.get(prefix);
    if (pattern && pattern.numbers >= 5) {
      findings.push(`Dataset pattern for U.S. prefix ${prefix}: ${pattern.numbers} numbers and ${pattern.reports} complaint records in the supplied Do Not Call snapshot.`);
      const topSubject = [...pattern.subjects].sort((a, b) => b[1] - a[1])[0];
      if (topSubject) findings.push(`Most common reported category for prefix ${prefix}: ${topSubject[0]} (${topSubject[1]} records).`);
      const impersonationReports = pattern.subjects.get('Calls pretending to be government, businesses, or family and friends') || 0;
      if (pattern.reports >= 20 && impersonationReports >= 5) {
        const share = impersonationReports / pattern.reports;
        const patternWeight = share >= 0.25 ? 20 : share >= 0.1 ? 10 : 0;
        if (patternWeight) {
          riskWeight += patternWeight;
          findings.push(`${impersonationReports} complaints for this prefix were categorized as impersonation (${Math.round(share * 100)}% of its records); this unverified dataset pattern adds caution, not proof about this number.`);
        }
      }
    } else {
      findings.push(`Too few records are available to summarize a pattern for U.S. prefix ${prefix}; this is not evidence of safety.`);
    }
  }

  if (phone.country && phone.country !== 'US') {
    riskWeight += 8;
    findings.push('This is a non-U.S. numbering region. That adds only modest caution if the call was unexpected; the displayed region does not establish where the caller is.');
  }

  const riskScore = score(riskWeight);
  const displayVerdict = !isValid ? 'Check number format'
    : riskScore < 35 ? 'Few number-pattern concerns'
      : riskScore < 60 ? 'Some number-pattern caution' : 'Several pattern warnings';
  return {
    findings,
    score: riskScore,
    displayVerdict,
    verdict: 'careful',
    country: phone.country || null,
    countryCallingCode: phone.countryCallingCode,
    numberType: numberType ? typeNames[numberType] || null : null,
    advice: 'This pattern-based risk score is not a probability that the caller is a scammer, and a low score does not mean the caller is safe. Prefix totals are raw complaint counts, not scam rates, and complaint records do not verify fraud. Number patterns cannot prove who called; caller ID can be spoofed. Do not return an unexpected international call or share passwords and one-time codes. Contact organizations through a number you already trust.'
  };
}
function messageFindings(t) {
  const hits = RULES.map(([re]) => (re.test(t) ? 1 : 0));
  const f = RULES.filter((_, i) => hits[i]).map(([, w, msg]) => ({ w, msg }));
  const urls = (t.match(/(https?:\/\/|www\.)[^\s]+/gi) || []).slice(0, 3);
  let uSum = 0;
  for (const u of urls) { const uf = urlFindings(u).filter((x) => x.w > 10); uSum += uf.reduce((a, x) => a + x.w, 0); if (uf.length) f.push({ w: uf[0].w, msg: 'Contains a suspicious link: ' + uf[0].msg.toLowerCase() }); }
  const letters = t.replace(/[^a-z]/gi, ''), caps = letters.length ? t.replace(/[^A-Z]/g, '').length / letters.length : 0;
  const ex = (t.match(/!/g) || []).length;
  if (caps > 0.4 && letters.length > 20) f.push({ w: 8, msg: 'Shouts in capital letters' });
  return { finds: f, features: [...hits, Math.min(uSum / 50, 1), Math.min(caps * 2, 1), Math.min(ex / 4, 1)] };
}

// Train a small text network on message examples and written call transcripts.
const fs = require('fs'), path = require('path');
const read = (file) => fs.readFileSync(path.join(__dirname, 'data', file), 'utf8');
function parseCsv(text) {
  const rows = [], row = [];
  let field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim())) rows.push(row.splice(0));
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}
function readLegacy(file, source) {
  return read(file).split(/\r?\n/).flatMap((line) => {
    const m = line.match(/^\d+\s+\|\s+(SCAM|LEGIT)\s+\|\s+[^|]+\s+\|\s+(.+)$/);
    return m ? [{ y: m[1] === 'SCAM' ? 1 : 0, t: m[2].trim(), source }] : [];
  });
}
function readCallScripts(file, y, source) {
  return read(file).split(/\r?\n/).flatMap((line) => {
    const t = line.trim().replace(/^\d+[.)]\s*/, '');
    return t ? [{ y, t, source }] : [];
  });
}
const smsRows = parseCsv(read('sms_spam.csv')).flatMap((row, i) => {
  const label = (row[0] || '').trim().toLowerCase();
  const t = (row[1] || '').trim();
  if (i === 0 && label === 'v1') return [];
  if (!t || !['spam', 'ham'].includes(label)) return [];
  return [{ y: label === 'spam' ? 1 : 0, t, source: 'sms' }];
});
const PHONE_RECORDS = JSON.parse(read('phone_complaints.json'));
const PHONE_PREFIX_STATS = new Map();
for (const row of PHONE_RECORDS) {
  const number = row.number.replace(/\D/g, '');
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(number)) continue;
  const prefix = number.slice(0, 3);
  if (!PHONE_PREFIX_STATS.has(prefix)) PHONE_PREFIX_STATS.set(prefix, { reports: 0, numbers: 0, subjects: new Map() });
  const stats = PHONE_PREFIX_STATS.get(prefix);
  stats.reports += row.reports;
  stats.numbers++;
  for (const [subject, count] of Object.entries(row.subjects || {})) {
    stats.subjects.set(subject, (stats.subjects.get(subject) || 0) + count);
  }
}
const allRows = [
  ...readLegacy('dataset.txt', 'senior-scam'),
  ...readLegacy('extra.txt', 'extra'),
  ...smsRows,
  ...readCallScripts('call_scam.txt', 1, 'call-scripts'),
  ...readCallScripts('call_legit.txt', 0, 'call-scripts')
];

let seed = 42;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const labelsByText = new Map();
const uniqueRows = allRows.filter((r) => {
  const key = r.t.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!key) return false;
  if (labelsByText.has(key)) {
    if (labelsByText.get(key).y !== r.y) labelsByText.set(key, null);
    return false;
  }
  labelsByText.set(key, r);
  return true;
}).filter((r) => labelsByText.get(r.t.toLowerCase().replace(/\s+/g, ' ').trim()) === r);
const grouped = new Map();
uniqueRows.forEach((r) => {
  const key = `${r.source}:${r.y}`;
  if (!grouped.has(key)) grouped.set(key, []);
  grouped.get(key).push(r);
});
const TRAIN = [], TEST = [];
for (const rows of grouped.values()) {
  const shuffled = shuffle(rows.slice());
  const cut = Math.max(1, Math.floor(shuffled.length * 0.8));
  TRAIN.push(...shuffled.slice(0, cut));
  TEST.push(...shuffled.slice(cut));
}
shuffle(TRAIN);
shuffle(TEST);

const tokens = (text) => {
  const words = text.toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/g, ' urltoken ')
    .replace(/\d[\d,.]*/g, ' numbertoken ')
    .match(/[a-z]+(?:'[a-z]+)?/g) || [];
  const out = new Set(words);
  for (let i = 0; i < words.length - 1; i++) out.add(`${words[i]}_${words[i + 1]}`);
  for (const word of words) {
    if (word.length >= 5) {
      out.add(`char_${word.slice(0, 3)}`);
      out.add(`char_${word.slice(-3)}`);
    }
  }
  return [...out];
};
const FEAT = RULES.length + 3, df = new Map();
TRAIN.forEach((r) => tokens(r.t).forEach((k) => df.set(k, (df.get(k) || 0) + 1)));
const VOCAB = new Map([...df]
  .filter(([, count]) => count >= 2)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 4500)
  .map(([token], i) => [token, FEAT + i]));
const H = 24, N = FEAT + VOCAB.size, sig = (x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
const W1 = Array.from({ length: N }, () => Float64Array.from({ length: H }, () => (rnd() - 0.5) * 0.12));
const B1 = new Float64Array(H);
const W2 = Float64Array.from({ length: H }, () => (rnd() - 0.5) * 0.12);
let B2 = 0;
function vectorize(text, dense) {
  const x = [];
  dense.forEach((value, i) => { if (value) x.push([i, value]); });
  for (const token of tokens(text)) if (VOCAB.has(token)) x.push([VOCAB.get(token), 1]);
  return x;
}
const fwd = (x) => {
  const h = Float64Array.from(B1);
  for (const [i, value] of x) for (let j = 0; j < H; j++) h[j] += value * W1[i][j];
  for (let j = 0; j < H; j++) h[j] = sig(h[j]);
  return { h, o: sig(h.reduce((sum, value, j) => sum + value * W2[j], B2)) };
};
(function train() {
  const examples = TRAIN.map((r) => [vectorize(r.t, messageFindings(r.t).features), r.y]);
  const counts = [0, 0];
  TRAIN.forEach((r) => { counts[r.y]++; });
  const classWeights = counts.map((count) => TRAIN.length / (2 * count));
  const lr = 0.035, l2 = 0.00004;
  for (let epoch = 0; epoch < 14; epoch++) {
    for (const [x, y] of shuffle(examples.slice())) {
      const { h, o } = fwd(x), delta = (o - y) * classWeights[y];
      for (let j = 0; j < H; j++) {
        const hiddenDelta = delta * W2[j] * h[j] * (1 - h[j]);
        W2[j] -= lr * (delta * h[j] + l2 * W2[j]);
        for (const [i, value] of x) W1[i][j] -= lr * (hiddenDelta * value + l2 * W1[i][j]);
        B1[j] -= lr * hiddenDelta;
      }
      B2 -= lr * delta;
    }
  }
})();

const NN_WEIGHT = 0.8;
const verdictFor = (s) => (s < 35 ? 'safe' : s < 60 ? 'careful' : 'scam');
const adviceFor = (s) => s >= 60 ? 'Do not reply, click, or pay. Hang up or delete it, then call a family member or the real company using a number you already trust.'
  : s >= 35 ? 'Slow down. Do not share codes or send money. Ask a family member to look at it with you before you do anything.'
  : 'No common scam signs found. If anything still feels off, check with someone you trust.';
const adviceForUrl = (s) => s >= 60 ? 'Do not open this link or enter information. Visit the organization by typing its known address, or ask someone you trust to check it.'
  : s >= 35 ? 'Pause before opening. Do not enter passwords or payment details; visit the service by typing its known address and ask someone you trust if unsure.'
  : 'No strong warning patterns were found, but this cannot prove a link is safe. Check the address carefully before signing in or paying.';
// When several clear scam signs stack up, the rules set a floor so the network cannot talk the score down.
const strong = (rule, blend) => (rule >= 60 ? Math.max(blend, rule) : blend);
function scoreMessage(t) {
  const m = messageFindings(t), rule = score(m.finds.reduce((a, x) => a + x.w, 0)), nn = fwd(vectorize(t, m.features)).o * 100;
  return { finds: m.finds, rule, nn, blend: strong(rule, Math.round(NN_WEIGHT * nn + (1 - NN_WEIGHT) * rule)) };
}
function analyze(type, input) {
  const t = input.trim(); let finds, s, modelScore;
  if (type === 'url') {
    finds = urlFindings(t);
    const ruleScore = score(finds.reduce((a, x) => a + x.w, 0));
    const host = getHostname(t);
    if (host) {
      const rawModelScore = linkModel.predictScore(t);
      const officialHost = isKnownOfficialHost(host);
      modelScore = officialHost && ruleScore < 35 ? Math.min(rawModelScore, 15) : rawModelScore;
      if (officialHost) finds.push({ w: 0, msg: 'Hostname matches a listed official website; still check the exact address and page context' });
      const blendedScore = Math.round(0.65 * modelScore + 0.35 * ruleScore);
      s = Math.max(ruleScore, blendedScore);
      // Avoid warning on unfamiliar sites from the model alone; the supplied data has false positives.
      if (ruleScore < 35) s = Math.min(s, 34);
      let modelMessage;
      if (modelScore >= 60 && ruleScore < 35) modelMessage = 'The neural network found a pattern, but no strong URL rule corroborated it; this alone is not a warning';
      else if (modelScore >= 60) modelMessage = 'The neural network detected patterns often found in malicious URLs';
      else if (modelScore >= 35) modelMessage = 'The neural network detected some patterns found in malicious URLs';
      else modelMessage = 'The neural network detected few patterns associated with malicious URLs';
      finds.push({ w: modelScore, msg: modelMessage });
    } else {
      s = ruleScore;
    }
  } else if (type === 'phone') {
    const result = phoneFindings(t);
    return {
      score: result.score,
      verdict: result.verdict,
      displayVerdict: result.displayVerdict,
      country: result.country,
      countryCallingCode: result.countryCallingCode,
      numberType: result.numberType,
      reasons: result.findings,
      advice: result.advice || adviceFor(result.score)
    };
  } else { const r = scoreMessage(t); finds = r.finds; s = r.blend; }
  const reasons = finds.sort((a, b) => b.w - a.w).slice(0, 5).map((x) => x.msg);
  return {
    score: s,
    verdict: verdictFor(s),
    modelScore,
    reasons: reasons.length ? reasons : ['No common scam warning signs found'],
    advice: type === 'url' ? adviceForUrl(s) : adviceFor(s)
  };
}
function confusion(rows, preds, threshold = 50) {
  let tp = 0, fp = 0, tn = 0, fn = 0, bad = [];
  rows.forEach((r, i) => { const p = preds[i] >= threshold ? 1 : 0; if (p && r.y) tp++; else if (p) { fp++; bad.push('False alarm: ' + r.t); } else if (r.y) { fn++; bad.push('Missed scam: ' + r.t); } else tn++; });
  const n = rows.length;
  return { tp, fp, tn, fn, accuracy: (tp + tn) / n, precision: tp / ((tp + fp) || 1), recall: tp / ((tp + fn) || 1), bad };
}
function runTests() {
  const S = TEST.map((r) => scoreMessage(r.t));
  const blended = confusion(TEST, S.map((x) => x.blend));
  const rules = confusion(TEST, S.map((x) => x.rule)), nn = confusion(TEST, S.map((x) => x.nn));
  return { n: TEST.length, trainSize: TRAIN.length, ...blended, failures: blended.bad.slice(0, 5).map((x) => x.slice(0, 160)), bad: undefined,
    rulesOnlyAccuracy: rules.accuracy, networkOnlyAccuracy: nn.accuracy,
    linkModelAccuracy: linkModel.metrics.accuracy,
    linkModelPrecision: linkModel.metrics.precision,
    linkModelRecall: linkModel.metrics.recall,
    linkModelBaselineAccuracy: linkModel.metrics.baselineAccuracy,
    linkModelTestSize: linkModel.metrics.testSize,
    linkModelTrainingRows: linkModel.training.datasetRows,
    note: `Message model: trained on ${TRAIN.length} labeled messages and call transcripts, tested on ${TEST.length} held-out examples. Link model: trained locally from ${linkModel.training.datasetRows} supplied URL rows, sampled and tested on held-out domains; phishing, malware, and defacement are grouped as malicious. Its score is a dataset-pattern estimate, not a guarantee or calibrated real-world probability. Phone checks show numbering-plan and aggregated prefix patterns; caller ID can be spoofed.` };
}
module.exports = { analyze, verdictFor, runTests, urlFindings };
