/* Neocloud Illustrative Credit Structuring Model (Tenants page). */
(() => {
const $ = id => document.getElementById(id);
const val = id => Math.max(0, Number($(id).value) || 0);
const mm = n => '$' + n.toLocaleString('en-US', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + 'MM';
const pct = n => n.toFixed(0) + '%';
const ESCALATION = 0.03;
const LIQUIDITY_MONTHS = 18;
const LC_WEIGHT = 0.95;
const GPU_WEIGHT = 0.40;
const MAX_CAPITAL_CREDIT = 0.70;
const MAX_COMBINED_CREDIT = 0.90;
const OFF_SUPPORT = ['No IG support', 'Indirect IG support', 'IG lease co-sign', 'IG lease guarantee'];

function ratio(amount, total) {
  return total > 0 ? Math.min(1, amount / total) : 0;
}

function bar(id, portion, label) {
  const percent = 100 * portion;
  $(id).style.width = percent + '%';
  $(id).textContent = percent >= 17 ? label : '';
  $(id).setAttribute('aria-label', label);
}

function calculateLease(monthly, months, prepaidMonths, leaseLC, gpuCollateral) {
  let totalRent = 0;
  let prepaidRent = 0;
  let lcMonths = 0;
  let lcApplied = 0;
  let remainingLC = leaseLC;
  let remainingGPU = gpuCollateral;
  let gpuMonths = 0;
  let gpuApplied = 0;
  let firstYearRent = 0;
  let firstYearLiquidity = 0;

  for (let month = 0; month < months; month++) {
    const rent = monthly * (1 + ESCALATION) ** Math.floor(month / 12);
    const prepaid = month < prepaidMonths ? rent : 0;
    const unpaid = rent - prepaid;
    const fromLC = Math.min(remainingLC, unpaid);
    const fromGPU = Math.min(remainingGPU, unpaid - fromLC);

    totalRent += rent;
    prepaidRent += prepaid;
    lcApplied += fromLC;
    gpuApplied += fromGPU;
    remainingLC -= fromLC;
    remainingGPU -= fromGPU;

    if (rent > 0) {
      lcMonths += fromLC / rent;
      gpuMonths += fromGPU / rent;
    }
    if (month < LIQUIDITY_MONTHS) {
      firstYearRent += rent;
      firstYearLiquidity += prepaid + LC_WEIGHT * fromLC;
    }
  }

  return { totalRent, prepaidRent, lcMonths, lcApplied, gpuMonths, gpuApplied, firstYearRent, firstYearLiquidity };
}

function scoreMix(lease, capitalShare, recognition, off, prepaidMonths, fullPrepayment) {
  const fundedShare = ratio(lease.prepaidRent + LC_WEIGHT * lease.lcApplied + GPU_WEIGHT * lease.gpuApplied, lease.totalRent);
  const offStrength = [0, Math.min(0.10, recognition), 0.90 * recognition, 0.90 * recognition][off];
  const termProtection = fundedShare + (1 - fundedShare) * offStrength;
  const liquidity = ratio(lease.firstYearLiquidity, lease.firstYearRent);
  const rentStrength = 0.80 * termProtection + 0.20 * liquidity;
  const baseStrength = rentStrength + (1 - rentStrength) * MAX_CAPITAL_CREDIT * capitalShare;
  const prepaymentCredit = 0.80 * ratio(prepaidMonths, 12) +
    0.20 * ratio(Math.max(0, prepaidMonths - 12), 12);
  const combinedCredit = MAX_COMBINED_CREDIT * capitalShare ** 2 * prepaymentCredit * ratio(lease.lcMonths, 12);
  const strength = baseStrength + (1 - baseStrength) * combinedCredit;
  const score = fullPrepayment ? 10 : Math.min(9.9, Number((1 + 9 * strength).toFixed(1)));
  return { termProtection, liquidity, baseStrength, combinedCredit, strength, score };
}

const CR_GPU_WEIGHT = 0.70;
const CR_RESIDUAL_HAIRCUT = 0.50;
const CR_RELEASE_YEARS = 1;
const CR_CUSHION = 1.50;
const CR_TERM_FLOOR = 0.50;
const CR_W_CAPITAL = 0.55;
const CR_W_TERM = 0.30;
const CR_W_LIQUIDITY = 0.15;
const CR_GUARANTEE_LIQUIDITY = 0.80;
const CREDIT_FACTOR = [1.00, 0.80, 0.50];
const CREDIT_LABEL = ['Unrated tenant', 'Sub-IG tenant', 'IG tenant'];

function capitalAtRisk(ctx, lease, recognition, off, liquidity, termProtection, fullPrepayment) {
  const atRisk = Math.max(0, ctx.capex - ctx.capital);
  const atRiskShare = ctx.capex > 0 ? atRisk / ctx.capex : 0;
  const rate = Math.min(val('disc'), 100) / 100;
  const monthlyRate = (1 + rate) ** (1 / 12) - 1;
  const guaranteeShare = off >= 2 ? 0.90 * recognition : 0;
  let remainingLC = ctx.manualLC;
  let remainingGPU = ctx.gpuCollateral;
  let pvUnprotected = 0;
  for (let month = 0; month < ctx.leaseMonths; month++) {
    const rent = ctx.monthly * (1 + ESCALATION) ** Math.floor(month / 12);
    const prepaid = month < ctx.prepaidMonths ? rent : 0;
    const fromLC = Math.min(remainingLC, rent - prepaid);
    const fromGPU = Math.min(remainingGPU, rent - prepaid - fromLC);
    remainingLC -= fromLC;
    remainingGPU -= fromGPU;
    pvUnprotected += (rent - prepaid - fromLC - fromGPU) / (1 + monthlyRate) ** (month + 1);
  }
  const sources = {
    prepaid: lease.prepaidRent,
    lc: LC_WEIGHT * lease.lcApplied,
    gpu: CR_GPU_WEIGHT * lease.gpuApplied,
    guarantee: guaranteeShare * pvUnprotected,
    residual: Math.min(val('residual'), 150) / 100 * ctx.capex * CR_RESIDUAL_HAIRCUT / (1 + rate) ** CR_RELEASE_YEARS * (1 - guaranteeShare)
  };
  const recovered = Object.values(sources).reduce((a, b) => a + b, 0);
  const coverage = atRisk > 0 ? recovered / atRisk : Infinity;
  const capitalCredit = atRisk > 0 ? Math.min(1, coverage / CR_CUSHION) : 1;
  const termCredit = 1 - (CR_TERM_FLOOR + (1 - CR_TERM_FLOOR) * atRiskShare) * (1 - Math.min(1, termProtection));
  const liquidityCredit = liquidity + (1 - liquidity) * guaranteeShare * CR_GUARANTEE_LIQUIDITY;
  const raw = CR_W_CAPITAL * capitalCredit + CR_W_TERM * termCredit + CR_W_LIQUIDITY * liquidityCredit;
  const credit = Number($('credit').value) || 0;
  const strength = 1 - CREDIT_FACTOR[credit] * (1 - raw);
  const score = fullPrepayment ? 10 : Math.min(9.9, Number((1 + 9 * strength).toFixed(1)));
  return { atRisk, sources, recovered, coverage, credit, score, strength, raw, capitalCredit, termCredit, liquidityCredit };
}

function updateCreditMix(lease, capitalShare, recognition, off, prepaidMonths, fullPrepayment, ctx) {
  const { termProtection, liquidity } = scoreMix(lease, capitalShare, recognition, off, prepaidMonths, fullPrepayment);
  const ready = lease.totalRent > 0;
  const cr = ready ? capitalAtRisk(ctx, lease, recognition, off, liquidity, termProtection, fullPrepayment) : null;
  const score = ready ? cr.score : 0;
  const band = score >= 8 ? 'Strong' : score >= 5 ? 'Moderate' : 'Limited';
  const shownText = score.toFixed(1);
  $('mixScore').textContent = ready ? shownText + '/10 · ' + band : '— / 10';

  const parts = [['compCap', ready ? cr.capitalCredit : 0], ['compRent', ready ? cr.termCredit : 0], ['compLiq', ready ? cr.liquidityCredit : 0]];
  for (const [id, credit] of parts) {
    const value = 10 * credit;
    $(id).querySelector('.cval').textContent = ready ? (value >= 9.95 ? '10' : value.toFixed(1)) : '—';
  }

  const facts = [];
  if (ready) {
    facts.push(cr.atRisk > 0 ? mm(cr.atRisk) + ' capital at risk' : 'CapEx fully funded by NRC');
    if (cr.atRisk > 0) facts.push(cr.coverage.toFixed(2) + 'x stress recovery (1.50x target)');
    facts.push(pct(termProtection * 100) + ' of lease value protected');
    const lift = 9 * (cr.strength - cr.raw);
    facts.push(CREDIT_LABEL[cr.credit] + (lift >= 0.05 ? ' (+' + lift.toFixed(1) + ' pts)' : ''));
  } else {
    facts.push('Enter a positive lease term, project size and rent to score the structure.');
  }
  $('mixDrivers').textContent = facts.join(' · ');

  const src = ready ? cr.sources : null;
  $('mixDetail').textContent = !ready ? ''
    : cr.atRisk > 0
      ? 'Stress recovery: prepaid ' + mm(src.prepaid) + ' · LC ' + mm(src.lc) + ' · GPU ' + mm(src.gpu) +
        ' · guarantee ' + mm(src.guarantee) + ' · residual ' + mm(src.residual) + ' = ' + mm(cr.recovered) + ' vs ' + mm(cr.atRisk) + ' at risk'
      : 'Tenant NRC funds the full build; the investor holds the asset with no capital at risk.';

  $('mixFill').dataset.band = band.toLowerCase();
  const fillWidth = score < 5 ? score / 25
    : score < 8 ? 0.20 + 0.40 * (score - 5) / 3
    : 0.60 + 0.40 * (score - 8) / 2;
  bar('mixFill', ready ? fillWidth : 0, ready ? shownText + '/10 · ' + band : 'Score unavailable');
  if (ready && fillWidth >= 0.17) $('mixFill').textContent = shownText + '/10';
}

function rentSourceSummary(label, available, applied, months) {
  return label + ' ' + mm(available) + ' · ' + months.toFixed(1) + ' mo' +
    (available - applied > 1e-9 ? ' (' + mm(applied) + ' applied)' : '');
}

function updateLeaseLimits() {
  const leaseMonths = Math.floor(Math.min(val('term'), Number($('term').max)) * 12);
  for (const id of ['prepaid', 'lc']) {
    const selected = val(id);
    $(id).max = leaseMonths;
    $(id).value = Math.min(selected, leaseMonths);
  }
  return leaseMonths;
}

const RECOGNITION_DEFAULTS = [0, 10, 75, 100];

function updateTimeline(leaseMonths, prepaidMonths, lcMonths, gpuMonths) {
  const share = m => leaseMonths > 0 ? Math.min(100, 100 * m / leaseMonths) : 0;
  const [p, l, g] = $('rentTimeline').children;
  p.style.width = share(prepaidMonths) + '%';
  l.style.width = share(lcMonths) + '%';
  g.style.width = share(gpuMonths) + '%';
  p.title = 'Prepaid: months 1–' + prepaidMonths.toFixed(0);
  l.title = 'Bank LC: ' + lcMonths.toFixed(1) + ' mo';
  g.title = 'GPU collateral: ' + gpuMonths.toFixed(1) + ' mo';
  $('rentTimeline').style.backgroundSize = leaseMonths > 0 ? (100 * 12 / leaseMonths) + '% 100%' : '100% 100%';
  $('tlEnd').textContent = 'Yr ' + Math.max(1, Math.ceil(leaseMonths / 12));
}

const STATE_FIELDS = {mw: 'mw', capex: 'capex', rate: 'rate', term: 'term', res: 'residual', disc: 'disc', nrc: 'nrc', prepaid: 'prepaid', lc: 'lc', gpu: 'gpuCollateral', rec: 'offCredit'};

let stateReady = false;
function writeState(force) {
  if (!stateReady && !force) return;
  try {
    const q = new URLSearchParams();
    for (const [key, id] of Object.entries(STATE_FIELDS)) q.set(key, String(Number(Number($(id).value).toFixed(2))));
    q.set('off', document.querySelector('input[name=off]:checked')?.value || '0');
    q.set('credit', $('credit').value);
    history.replaceState(null, '', '#' + q.toString());
  } catch (e) { /* URL updates unavailable in this context */ }
}

function readState() {
  let q;
  try { q = new URLSearchParams(location.hash.slice(1)); } catch (e) { return false; }
  if (![...q.keys()].length) return false;
  const num = key => { const n = Number(q.get(key)); return q.has(key) && Number.isFinite(n) && n >= 0 ? n : null; };
  for (const key of ['mw', 'capex', 'rate', 'term', 'res', 'disc']) if (num(key) !== null) $(STATE_FIELDS[key]).value = num(key);
  if (num('credit') !== null && num('credit') <= 2) $('credit').value = String(Math.floor(num('credit')));
  const off = num('off');
  if (off !== null && off <= 3) document.querySelector('input[name=off][value="' + Math.floor(off) + '"]').checked = true;
  const selectedOff = Number(document.querySelector('input[name=off]:checked')?.value || 0);
  $('offCredit').value = RECOGNITION_DEFAULTS[selectedOff];
  update();
  for (const key of ['nrc', 'prepaid', 'lc', 'gpu', 'rec']) if (num(key) !== null) $(STATE_FIELDS[key]).value = num(key);
  $('offCredit').classList.toggle('touched', Number($('offCredit').value) !== RECOGNITION_DEFAULTS[selectedOff]);
  update();
  return true;
}

function update() {
  const leaseMonths = updateLeaseLimits();
  const mw = val('mw');
  const capex = mw * val('capex');
  const monthly = mw * 1000 * val('rate') / 1e6;
  const nrc = $('nrc');
  const capital = Math.min(val('nrc'), capex);
  nrc.max = capex;
  nrc.value = capital;
  nrc.disabled = capex === 0;
  const manualLC = monthly * val('lc');
  const prepaidMonths = monthly > 0 ? val('prepaid') : 0;
  const scheduledRent = calculateLease(monthly, leaseMonths, 0, 0, 0).totalRent;
  const gpuSlider = $('gpuCollateral');
  const selectedGPU = val('gpuCollateral');
  const gpuLimit = Math.ceil(scheduledRent * 10) / 10;
  gpuSlider.max = gpuLimit;
  gpuSlider.value = Math.min(selectedGPU, gpuLimit);
  gpuSlider.disabled = gpuLimit === 0;
  const gpuCollateral = val('gpuCollateral');
  const lease = calculateLease(monthly, leaseMonths, prepaidMonths, manualLC, gpuCollateral);
  const { totalRent, prepaidRent, lcMonths, lcApplied, gpuMonths, gpuApplied } = lease;
  const rentMonths = Math.min(leaseMonths, prepaidMonths + lcMonths + gpuMonths);
  const coveredRent = Math.min(totalRent, prepaidRent + lcApplied + gpuApplied);
  const off = Number(document.querySelector('input[name=off]:checked')?.value || 0);
  $('offCredit').disabled = off === 0;
  const factor = off ? Math.min(100, val('offCredit')) : 0;
  const capitalShare = ratio(capital, capex);
  const rentShare = ratio(rentMonths, leaseMonths);

  $('nrcOut').textContent = mm(capital);
  nrc.setAttribute('aria-valuetext', mm(capital));
  $('lcOut').textContent = val('lc') + ' mo';
  $('prepaidOut').textContent = val('prepaid') + ' mo';
  $('prepaidBreakdown').textContent = 'Prepaid ' + mm(prepaidRent) + ' · ' + prepaidMonths + ' mo';
  $('lcBreakdown').textContent = rentSourceSummary('Bank LC', manualLC, lcApplied, lcMonths);
  $('gpuOut').textContent = mm(gpuCollateral);
  $('gpuBreakdown').textContent = rentSourceSummary('GPU collateral', gpuCollateral, gpuApplied, gpuMonths);

  $('capPercent').textContent = capex > 0 ? pct(capital / capex * 100) + ' of CapEx' : 'CapEx required';
  $('capProvided').textContent = mm(capital);
  $('capTotal').textContent = 'of ' + mm(capex) + ' CapEx';
  $('capGap').textContent = capex > 0 ? mm(Math.max(0, capex - capital)) + ' remaining' : '';
  bar('capFill', capitalShare, pct(capitalShare * 100));

  $('rentPercent').textContent = pct(rentShare * 100) + ' of lease term';
  $('rentProvided').textContent = rentMonths.toFixed(1) + ' of ' + leaseMonths + ' mo';
  $('rentTotal').textContent = '(' + mm(coveredRent) + ') covered';
  const remainingMonths = leaseMonths - rentMonths;
  $('rentGap').textContent = totalRent <= 0 ? 'Lease rent required'
    : remainingMonths < 1e-8 ? 'Full term covered' : remainingMonths.toFixed(1) + ' mo remaining';
  bar('rentFill', rentShare, pct(rentShare * 100));
  const weightedRent = ratio(prepaidRent + LC_WEIGHT * lcApplied + GPU_WEIGHT * gpuApplied, totalRent);
  $('rentPercent').textContent = pct(rentShare * 100) + ' of term' + (totalRent > 0 ? ' · ' + pct(weightedRent * 100) + ' weighted' : '');
  $('rentPercent').title = 'Weighted: share of scheduled rent value the index credits (prepaid 100%, bank LC 95%, GPU 40%).';

  $('offOut').textContent = pct(factor);
  $('igPct').textContent = pct(factor) + ' recognition';
  if (off === 1) {
    $('igProvided').textContent = 'Demand signal only';
    $('igTotal').textContent = '';
  } else {
    $('igProvided').textContent = mm(totalRent * factor / 100);
    $('igTotal').textContent = 'of ' + mm(totalRent) + ' lease TCV';
  }
  $('igType').textContent = ['No support', 'No payment coverage', 'Direct lease obligation', 'Payment guarantee'][off];
  bar('igFill', factor / 100, pct(factor));
  $('leaseTCV').textContent = mm(totalRent);
  updateCreditMix(lease, capitalShare, factor / 100, off, prepaidMonths, totalRent > 0 && prepaidMonths === leaseMonths,
    {capex, capital, monthly, leaseMonths, prepaidMonths, manualLC, gpuCollateral});
  updateTimeline(leaseMonths, prepaidMonths, lcMonths, gpuMonths);
  writeState();
}

// Custom tooltips: appear instantly on hover, keyboard focus or tap, in any browser.
(() => {
  const bubble = document.createElement('div');
  bubble.className = 'tipbox';
  bubble.setAttribute('role', 'tooltip');
  bubble.hidden = true;
  document.querySelector('.cm').append(bubble);
  let current = null;
  const adopt = el => {
    if (el.hasAttribute('title')) {
      const text = el.getAttribute('title');
      if (text) el.dataset.tip = text;
      el.removeAttribute('title');
    }
    return el.dataset.tip;
  };
  const show = el => {
    const text = adopt(el);
    if (!text) return;
    current = el;
    bubble.textContent = text;
    bubble.hidden = false;
    const r = el.getBoundingClientRect();
    const b = bubble.getBoundingClientRect();
    let left = r.left + r.width / 2 - b.width / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - b.width - 8));
    let top = r.top - b.height - 8;
    if (top < 8) top = r.bottom + 8;
    bubble.style.left = left + 'px';
    bubble.style.top = top + 'px';
  };
  const hide = () => { current = null; bubble.hidden = true; };
  const target = e => e.target instanceof Element ? e.target.closest('.cm [title],.cm [data-tip]') : null;
  document.addEventListener('mouseover', e => { const el = target(e); if (el && el !== current) show(el); else if (!el && current) hide(); });
  document.addEventListener('focusin', e => { const el = target(e); if (el) show(el); });
  document.addEventListener('focusout', hide);
  document.addEventListener('click', e => {
    const el = target(e);
    if (el && el.classList.contains('tip')) { e.preventDefault(); current === el && !bubble.hidden ? hide() : show(el); }
    else if (!el) hide();
  });
  window.addEventListener('scroll', hide, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
})();

// Sliders respond only to dragging, clicking or the keyboard, never to scroll or trackpad swipes.
(() => {
  const ranges = [...document.querySelectorAll('.cm input[type=range]')];
  let pointerTarget = null;
  let keyTarget = null;
  let keyTimer = 0;
  ranges.forEach(el => {
    el.addEventListener('pointerdown', () => { pointerTarget = el; });
    el.addEventListener('keydown', () => { keyTarget = el; clearTimeout(keyTimer); keyTimer = setTimeout(() => { keyTarget = null; }, 600); });
    el.addEventListener('wheel', e => {
      if (pointerTarget !== el) el.dataset.wheelValue = el.value;
      el.dataset.wheelAt = String(performance.now());
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) e.preventDefault();
    }, {passive: false});
  });
  const release = () => { pointerTarget = null; };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  document.addEventListener('input', e => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || el.type !== 'range') return;
    if (pointerTarget === el || keyTarget === el) return;
    const sinceWheel = performance.now() - Number(el.dataset.wheelAt || -1e9);
    if (sinceWheel < 500 && el.dataset.wheelValue !== undefined) {
      el.value = el.dataset.wheelValue;
      e.stopImmediatePropagation();
    }
  }, true);
})();
document.querySelectorAll('.cm input:not([name=off])').forEach(el => el.addEventListener('input', update));
$('offCredit').addEventListener('input', () => $('offCredit').classList.add('touched'));
document.querySelectorAll('input[name=off]').forEach(el => el.addEventListener('change', () => {
  $('offCredit').classList.remove('touched');
  $('offCredit').value = [0, 10, 75, 100][Number(el.value)];
  update();
}));
$('credit').addEventListener('change', update);
$('reset').onclick = () => {
  const defaults = {mw: 30, capex: 12, rate: 160, residual: 35, disc: 8, nrc: 45, lc: 7.5, prepaid: 6, gpuCollateral: 0, offCredit: 10};
  $('credit').value = '0';
  $('term').value = 10;
  updateLeaseLimits();
  $('nrc').max = defaults.mw * defaults.capex;
  Object.entries(defaults).forEach(([id, value]) => $(id).value = value);
  document.querySelector('input[name=off][value="1"]').checked = true;
  $('offCredit').classList.remove('touched');
  update();
};
$('copyLink').onclick = () => {
  writeState(true);
  const done = msg => { $('copyLink').textContent = msg; setTimeout(() => { $('copyLink').textContent = 'Copy scenario link'; }, 1800); };
  if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(() => done('Link copied'), () => done('Copy from address bar'));
  else done('Copy from address bar');
};
if (!readState()) update();
stateReady = true;
})();
