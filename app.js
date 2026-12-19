/*
 * MoneyWise - UI layer.
 * Reads and writes the browser's localStorage, draws the dashboard and wires up
 * the forms. All calculations come from js/logic.js (window.MoneyLogic).
 */
(function () {
  'use strict';

  var L = window.MoneyLogic;
  if (!L) {
    document.body.insertAdjacentHTML('afterbegin', '<p style="padding:16px">Could not load js/logic.js.</p>');
    return;
  }

  var KEYS = { tx: 'moneywise.tx.v1', goal: 'moneywise.goal.v1', budget: 'moneywise.budget.v1', theme: 'moneywise.theme' };
  var CAT_COLORS = { 'Food and snacks': '#f59e0b', 'Travel': '#0ea5e9', 'Books': '#10b981', 'Entertainment': '#ec4899', 'Other': '#8b8fa8' };
  var FALLBACK_COLORS = ['#8b5cf6', '#14b8a6', '#f97316', '#84cc16'];
  var ALERT_ICONS = { info: '\u2139\uFE0F', good: '\u2705', warn: '\u26A0\uFE0F', bad: '\u26D4' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return L.formatINR(n); }

  /* ---------------- Storage (all data stays in this browser) ---------------- */
  function storageGet(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { toast('Could not save: browser storage is blocked or full.'); return false; }
  }
  function storageRemove(key) { try { localStorage.removeItem(key); } catch (e) { /* ignore */ } }

  /* ---------------- State ---------------- */
  var tx = [];
  var goal = null;
  var budget = 0;
  var editId = null;

  function loadState() {
    var raw = storageGet(KEYS.tx, []);
    tx = (Array.isArray(raw) ? raw : []).filter(L.isValidRecord).map(function (t) {
      return { id: t.id, createdAt: t.createdAt || 0, date: t.date, type: t.type, category: t.category,
        amount: t.amount, note: typeof t.note === 'string' ? t.note : '' };
    });
    var g = storageGet(KEYS.goal, null);
    goal = L.isValidGoal(g) ? { name: typeof g.name === 'string' ? g.name : '', amount: g.amount, date: g.date } : null;
    var b = Number(storageGet(KEYS.budget, 0));
    budget = isFinite(b) && b > 0 ? b : 0;
  }
  function saveTx() { return storageSet(KEYS.tx, tx); }

  /* ---------------- Toast (with optional action such as Undo) ---------------- */
  var toastTimer = null;
  function hideToast() { $('toast').classList.remove('show'); }
  function toast(msg, action, ms) {
    var t = $('toast');
    clearTimeout(toastTimer);
    t.textContent = '';
    t.appendChild(document.createTextNode(msg));
    if (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-btn';
      b.textContent = action.label;
      b.addEventListener('click', function () { hideToast(); action.fn(); });
      t.appendChild(b);
    }
    t.classList.add('show');
    toastTimer = setTimeout(hideToast, ms || 2600);
  }

  /* ---------------- Theme ---------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var b = $('themeBtn');
    b.textContent = theme === 'dark' ? '\u2600\uFE0F' : '\uD83C\uDF19';
    b.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', theme === 'dark' ? '#0c0f1f' : '#5b4bdb');
  }

  /* ---------------- Selects ---------------- */
  function fillSelect(sel, list, firstLabel) {
    var cur = sel.value;
    var html = '<option value="">' + esc(firstLabel) + '</option>';
    list.forEach(function (c) { html += '<option value="' + esc(c) + '">' + esc(c) + '</option>'; });
    sel.innerHTML = html;
    if (list.indexOf(cur) >= 0) sel.value = cur;
  }
  function currentType() {
    var r = document.querySelector('input[name="type"]:checked');
    return r ? r.value : '';
  }
  function allCategories() {
    var out = [];
    L.CATEGORIES['in'].concat(L.CATEGORIES.out).forEach(function (c) { if (out.indexOf(c) < 0) out.push(c); });
    return out;
  }

  /* ---------------- Errors ---------------- */
  function showErrors(prefix, fields, errors) {
    var first = null;
    fields.forEach(function (k) {
      var msg = errors[k] || '';
      var errEl = $('err-' + prefix + k);
      if (errEl) errEl.textContent = msg;
      var input = $(prefix + k);
      if (input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (msg && !first && input) first = input;
    });
    if (first) first.focus();
  }
  function clearEntryErrors() { showErrors('', ['date', 'amount', 'category', 'note'], {}); $('err-type').textContent = ''; }

  /* ---------------- F1 / F3: add, edit, delete ---------------- */
  function resetEntryForm() {
    editId = null;
    $('entryForm').reset();
    document.querySelector('input[name="type"][value="out"]').checked = true;
    fillSelect($('category'), L.CATEGORIES.out, 'Choose...');
    var today = L.todayString();
    $('date').value = today;
    $('date').max = today;
    $('formH').textContent = 'Add an entry';
    $('saveBtn').textContent = 'Add entry';
    $('cancelEdit').hidden = true;
    $('addCard').classList.remove('editing');
    clearEntryErrors();
  }

  function findTx(id) {
    for (var i = 0; i < tx.length; i++) if (tx[i].id === id) return tx[i];
    return null;
  }

  function onEntrySubmit(e) {
    e.preventDefault();
    var res = L.validateEntry({
      date: $('date').value, type: currentType(), category: $('category').value,
      amount: $('amount').value, note: $('note').value
    }, L.todayString());
    showErrors('', ['date', 'amount', 'category', 'note'], res.errors);
    $('err-type').textContent = res.errors.type || '';
    if (!res.record) return;

    if (editId) {
      var r = findTx(editId);
      if (r) { r.date = res.record.date; r.type = res.record.type; r.category = res.record.category; r.amount = res.record.amount; r.note = res.record.note; }
      toast('Entry updated');
    } else {
      res.record.id = L.makeId();
      res.record.createdAt = Date.now();
      tx.push(res.record);
      toast('Entry added');
    }
    saveTx();
    resetEntryForm();
    renderAll();
  }

  function startEdit(rec) {
    editId = rec.id;
    document.querySelector('input[name="type"][value="' + rec.type + '"]').checked = true;
    fillSelect($('category'), L.CATEGORIES[rec.type], 'Choose...');
    if (L.CATEGORIES[rec.type].indexOf(rec.category) < 0) {
      var o = document.createElement('option');
      o.value = rec.category; o.textContent = rec.category;
      $('category').appendChild(o);
    }
    $('category').value = rec.category;
    $('date').value = rec.date;
    $('amount').value = String(rec.amount);
    $('note').value = rec.note || '';
    $('formH').textContent = 'Edit entry';
    $('saveBtn').textContent = 'Save changes';
    $('cancelEdit').hidden = false;
    $('addCard').classList.add('editing');
    clearEntryErrors();
    $('addCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function deleteRecord(rec) {
    tx = tx.filter(function (t) { return t.id !== rec.id; });
    if (editId === rec.id) resetEntryForm();
    saveTx();
    renderAll();
    toast('Entry deleted', {
      label: 'Undo',
      fn: function () { tx.push(rec); saveTx(); renderAll(); toast('Entry restored'); }
    }, 6000);
  }

  function onListClick(e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var rec = findTx(b.getAttribute('data-id'));
    if (!rec) return;
    if (b.getAttribute('data-act') === 'del') deleteRecord(rec); else startEdit(rec);
  }

  /* ---------------- Goal and budget forms ---------------- */
  function fillGoalForm() {
    $('gName').value = goal ? goal.name : '';
    $('gAmount').value = goal ? String(goal.amount) : '';
    $('gDate').value = goal ? goal.date : '';
    $('gDate').min = L.todayString();
    showErrors('g', ['Name', 'Amount', 'Date'], {});
  }

  function onGoalSubmit(e) {
    e.preventDefault();
    var res = L.validateGoal({ name: $('gName').value, amount: $('gAmount').value, date: $('gDate').value }, L.todayString());
    showErrors('g', ['Name', 'Amount', 'Date'], { Name: res.errors.name, Amount: res.errors.amount, Date: res.errors.date });
    if (!res.goal) return;
    goal = res.goal;
    storageSet(KEYS.goal, goal);
    $('goalDetails').open = false;
    renderAll();
    toast('Goal saved');
  }

  function onGoalRemove() {
    if (!goal) { toast('There is no goal to remove.'); return; }
    if (!confirm('Remove your savings goal?')) return;
    goal = null;
    storageRemove(KEYS.goal);
    fillGoalForm();
    renderAll();
    toast('Goal removed');
  }

  function onBudgetSubmit(e) {
    e.preventDefault();
    var raw = $('bAmount').value.trim();
    var errEl = $('err-bAmount');
    errEl.textContent = '';
    $('bAmount').setAttribute('aria-invalid', 'false');
    if (/^0+(\.0+)?$/.test(raw)) {
      budget = 0; storageRemove(KEYS.budget); $('bAmount').value = '';
      renderAll(); toast('Budget removed'); return;
    }
    var r = L.parseAmount(raw, { max: L.LIMITS.goal });
    if (r.error) { errEl.textContent = r.error; $('bAmount').setAttribute('aria-invalid', 'true'); $('bAmount').focus(); return; }
    budget = r.value;
    storageSet(KEYS.budget, budget);
    $('bAmount').value = '';
    renderAll();
    toast('Budget set');
  }

  /* ---------------- Rendering ---------------- */
  function renderStats() {
    var t = L.totals(tx), today = L.todayString(), wk = L.weekRange(today);
    $('sIn').textContent = money(t.received);
    $('sOut').textContent = money(t.spent);
    var bal = $('sBal');
    bal.textContent = money(t.balance);
    bal.className = 'stat-value ' + (t.balance < 0 ? 'neg' : '');
    $('sWeek').textContent = money(L.spentBetween(tx, wk.from, wk.to));
  }

  function renderGoal() {
    var box = $('goalView');
    if (!goal) {
      box.innerHTML = '<p class="empty">No goal yet. Set one below and MoneyWise will tell you how much to save each day.</p>';
      return;
    }
    var t = L.totals(tx), st = L.goalStatus(goal, t.balance, L.todayString());
    var when;
    if (st.state === 'reached') when = 'Goal reached \uD83C\uDF89';
    else if (st.state === 'overdue') when = 'Date passed (' + L.prettyDate(goal.date) + ')';
    else if (st.state === 'due-today') when = 'Due today';
    else when = L.plural(st.days, 'day') + ' left \u00B7 by ' + L.prettyDate(goal.date);
    box.innerHTML =
      '<div class="goal-head"><span class="goal-name">' + esc(goal.name || 'My goal') + '</span><span class="goal-target">' + esc(money(goal.amount)) + '</span></div>' +
      '<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.floor(st.pct) + '" aria-label="Progress towards savings goal">' +
      '<div class="bar-fill" style="width:' + st.pct + '%"></div><i class="tick" style="left:25%"></i><i class="tick" style="left:50%"></i><i class="tick" style="left:75%"></i></div>' +
      '<div class="bar-meta"><span><b>' + esc(money(Math.max(0, t.balance))) + '</b> saved of ' + esc(money(goal.amount)) + ' (' + Math.floor(st.pct) + '%)</span><span>' + esc(when) + '</span></div>';
  }

  function renderAlerts() {
    var ul = $('alerts');
    ul.textContent = '';
    L.buildAlerts(tx, goal, budget, L.todayString()).forEach(function (a) {
      var li = document.createElement('li');
      li.className = a.tone === 'info' ? '' : a.tone;
      var ic = document.createElement('span');
      ic.className = 'ic'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = ALERT_ICONS[a.tone] || '';
      var tx2 = document.createElement('span');
      tx2.textContent = a.text;
      li.appendChild(ic); li.appendChild(tx2);
      ul.appendChild(li);
    });
  }

  function colorFor(cat, i) { return CAT_COLORS[cat] || FALLBACK_COLORS[i % FALLBACK_COLORS.length]; }

  function renderCategoryChart() {
    var rows = L.categoryTotals(tx), box = $('chart');
    var total = rows.reduce(function (s, r) { return s + r.total; }, 0);
    if (!rows.length) { box.innerHTML = '<p class="empty">Add an expense to see where your money goes.</p>'; return; }
    var off = 25, segs = '', legend = '';
    rows.forEach(function (r, i) {
      var p = r.share, col = colorFor(r.category, i);
      segs += '<circle cx="21" cy="21" r="15.9155" fill="none" stroke="' + col + '" stroke-width="6" stroke-dasharray="' + p + ' ' + (100 - p) +
        '" stroke-dashoffset="' + off + '"><title>' + esc(r.category) + ': ' + esc(money(r.total)) + ' (' + Math.round(p) + '%)</title></circle>';
      off -= p;
      legend += '<li><span class="dot" style="background:' + col + '"></span><span class="nm">' + esc(r.category) + '</span><b>' + esc(money(r.total)) +
        '</b><span class="pc">' + Math.round(p) + '%</span></li>';
    });
    box.innerHTML = '<div class="donut-wrap"><svg class="donut" viewBox="0 0 42 42" role="img" aria-label="Donut chart of spending by category">' +
      '<circle class="svg-track" cx="21" cy="21" r="15.9155" stroke-width="6"></circle>' + segs +
      '<text class="svg-muted" x="21" y="20" text-anchor="middle" font-size="3.2">Spent</text>' +
      '<text class="svg-ink" x="21" y="25.2" text-anchor="middle" font-size="4" font-weight="700">' + esc(money(L.round2(total))) + '</text></svg>' +
      '<ul class="legend">' + legend + '</ul></div>';
  }

  function compact(n) { return n >= 1000 ? (Math.round(n / 100) / 10) + 'k' : String(Math.round(n)); }

  function renderWeekChart() {
    var today = L.todayString(), days = L.dailySpending(tx, today, 7), box = $('weekChart');
    var sum = days.reduce(function (s, d) { return s + d.total; }, 0);
    if (!tx.length) { box.innerHTML = '<p class="empty">Your last 7 days of spending will show here.</p>'; return; }
    var W = 320, H = 168, base = 134, top = 24, bw = 32, gap = (W - 7 * bw) / 8;
    var max = Math.max.apply(null, days.map(function (d) { return d.total; }).concat([1]));
    var bars = '', best = days[0];
    days.forEach(function (d, i) {
      if (d.total > best.total) best = d;
      var h = d.total / max * (base - top), x = gap + i * (bw + gap), y = base - h, isToday = i === 6;
      bars += '<rect x="' + x + '" y="' + (d.total > 0 ? y : base - 2) + '" width="' + bw + '" height="' + (d.total > 0 ? h : 2) + '" rx="6" fill="' + (isToday ? '#5b4bdb' : '#9a8ff5') +
        '"><title>' + esc(L.prettyDate(d.date)) + ': ' + esc(money(d.total)) + '</title></rect>';
      if (d.total > 0) bars += '<text class="svg-ink" x="' + (x + bw / 2) + '" y="' + (y - 5) + '" text-anchor="middle" font-size="10.5" font-weight="700">' + esc(compact(d.total)) + '</text>';
      bars += '<text class="svg-muted" x="' + (x + bw / 2) + '" y="' + (base + 17) + '" text-anchor="middle" font-size="11"' + (isToday ? ' font-weight="700"' : '') + '>' + (isToday ? 'Today' : L.weekdayShort(d.date)) + '</text>';
    });
    box.innerHTML = '<svg class="weekchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Bar chart of spending for each of the last 7 days">' +
      '<line class="svg-line" x1="6" y1="' + base + '" x2="' + (W - 6) + '" y2="' + base + '" stroke-width="1.5"></line>' + bars + '</svg>' +
      '<p class="chart-sum">Total ' + esc(money(L.round2(sum))) + ' \u00B7 average ' + esc(money(Math.round(sum / 7))) + ' a day' +
      (best.total > 0 ? ' \u00B7 highest on ' + esc(L.weekdayShort(best.date)) : '') + '</p>';
  }

  function renderBudget() {
    var box = $('budView'), today = L.todayString(), spent = L.monthSpent(tx, today);
    if (!budget) {
      box.innerHTML = '<p class="empty" style="padding-top:0">No monthly budget set yet.</p>';
    } else {
      var pct = Math.min(100, spent / budget * 100), over = spent > budget;
      box.innerHTML = '<div class="bar budget' + (over ? ' over' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(pct) + '" aria-label="Monthly budget used">' +
        '<div class="bar-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="bar-meta"><span>' + esc(money(spent)) + ' spent of ' + esc(money(budget)) + ' this month</span><span>' +
        (over ? esc(money(L.round2(spent - budget))) + ' over' : esc(money(L.round2(budget - spent))) + ' left') + '</span></div>';
    }
    var s = L.noSpendStreak(tx, today);
    $('streak').textContent = tx.length
      ? (s > 0 ? '\uD83D\uDD25 No-spend streak: ' + L.plural(s, 'day') + ' in a row' : 'No-spend streak: 0 days (you spent something today)')
      : '';
  }

  function renderBadges() {
    var ul = $('badges');
    ul.innerHTML = L.badges(tx, goal, budget, L.todayString()).map(function (b) {
      return '<li class="badge ' + (b.earned ? 'earned' : 'locked') + '" title="' + esc(b.desc) + '"><span class="bi" aria-hidden="true">' + b.icon + '</span><b>' + esc(b.title) +
        '</b><span class="d">' + (b.earned ? 'Earned' : esc(b.desc)) + '</span></li>';
    }).join('');
  }

  function renderCoach() {
    var ul = $('tips');
    ul.textContent = '';
    L.coachTips(tx, goal, budget, L.todayString()).forEach(function (t) {
      var li = document.createElement('li');
      li.textContent = t;
      ul.appendChild(li);
    });
  }

  /* ---------------- F2 / F4: history with filters ---------------- */
  function currentFilters() {
    return { q: $('fSearch').value, type: $('fType').value, category: $('fCat').value, from: $('fFrom').value, to: $('fTo').value };
  }

  function renderHistory() {
    var f = currentFilters(), list = $('list');
    var bad = f.from && f.to && f.from > f.to;
    $('fErr').textContent = bad ? 'The "From" date is after the "To" date, so nothing can match.' : '';
    var rows = L.sortNewestFirst(L.filterTx(tx, f));
    $('fCount').textContent = 'Showing ' + rows.length + ' of ' + tx.length + ' records';
    if (rows.length) {
      var t = L.totals(rows);
      $('fSums').textContent = 'In +' + money(t.received) + ' \u00B7 Out \u2212' + money(t.spent);
    } else { $('fSums').textContent = ''; }

    if (!tx.length) { list.innerHTML = '<li class="empty">No records yet. Add your first entry above, or load sample data at the bottom of the page.</li>'; return; }
    if (!rows.length) { list.innerHTML = '<li class="empty">No records match your filters.</li>'; return; }
    list.innerHTML = rows.map(function (t) {
      var isIn = t.type === 'in';
      return '<li class="item">' +
        '<div class="avatar ' + t.type + '" aria-hidden="true">' + (isIn ? '+' : '\u2212') + '</div>' +
        '<div class="main"><div class="cat">' + esc(t.category) + '</div><div class="meta">' + esc(L.prettyDate(t.date)) + (t.note ? ' \u00B7 ' + esc(t.note) : '') + '</div></div>' +
        '<div class="amt ' + (isIn ? 'pos' : 'neg') + '">' + (isIn ? '+' : '\u2212') + esc(money(t.amount)) + '</div>' +
        '<div class="acts"><button type="button" class="btn btn-soft btn-sm" data-act="edit" data-id="' + esc(t.id) + '">Edit</button>' +
        '<button type="button" class="btn btn-danger btn-sm" data-act="del" data-id="' + esc(t.id) + '">Delete</button></div></li>';
    }).join('');
  }

  function applyPreset(name) {
    var today = L.todayString();
    if (name === 'week') { $('fFrom').value = L.weekRange(today).from; $('fTo').value = today; }
    else if (name === 'month') { $('fFrom').value = today.slice(0, 8) + '01'; $('fTo').value = today; }
    else { $('fFrom').value = ''; $('fTo').value = ''; }
    renderHistory();
  }

  /* ---------------- Data tools ---------------- */
  function onLoadSample() {
    if (tx.length && !confirm('This replaces your current data with fictional sample data. Continue?')) return;
    var s = L.sampleData(L.todayString());
    tx = s.tx; goal = s.goal; budget = s.budget;
    saveTx(); storageSet(KEYS.goal, goal); storageSet(KEYS.budget, budget);
    fillGoalForm();
    $('goalDetails').open = false;
    resetEntryForm();
    renderAll();
    toast('Sample data loaded');
  }

  function onReset() {
    if (!confirm('Delete ALL entries, your goal and your budget? This cannot be undone.')) return;
    tx = []; goal = null; budget = 0;
    storageRemove(KEYS.tx); storageRemove(KEYS.goal); storageRemove(KEYS.budget);
    fillGoalForm();
    $('goalDetails').open = true;
    resetEntryForm();
    renderAll();
    toast('All data deleted');
  }

  function onExport() {
    if (!tx.length) { toast('Nothing to export yet.'); return; }
    var blob = new Blob(['\uFEFF' + L.toCSV(tx)], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = 'moneywise-' + L.todayString() + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('CSV downloaded');
  }

  /* ---------------- Render everything ---------------- */
  function renderAll() {
    renderStats();
    renderGoal();
    renderAlerts();
    renderCategoryChart();
    renderWeekChart();
    renderBudget();
    renderBadges();
    renderCoach();
    renderHistory();
  }

  /* ---------------- Init ---------------- */
  function init() {
    loadState();

    var savedTheme = storageGet(KEYS.theme, null);
    applyTheme(savedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    $('themeBtn').addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      storageSet(KEYS.theme, next);
    });

    fillSelect($('fCat'), allCategories(), 'All');
    resetEntryForm();
    fillGoalForm();
    $('goalDetails').open = !goal;

    Array.prototype.forEach.call(document.querySelectorAll('input[name="type"]'), function (r) {
      r.addEventListener('change', function () { fillSelect($('category'), L.CATEGORIES[currentType()], 'Choose...'); });
    });
    $('entryForm').addEventListener('submit', onEntrySubmit);
    $('cancelEdit').addEventListener('click', resetEntryForm);
    $('goalForm').addEventListener('submit', onGoalSubmit);
    $('gRemove').addEventListener('click', onGoalRemove);
    $('budForm').addEventListener('submit', onBudgetSubmit);
    $('list').addEventListener('click', onListClick);

    ['fSearch', 'fType', 'fCat', 'fFrom', 'fTo'].forEach(function (id) {
      $(id).addEventListener('input', renderHistory);
      $(id).addEventListener('change', renderHistory);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-preset]'), function (b) {
      b.addEventListener('click', function () { applyPreset(b.getAttribute('data-preset')); });
    });
    $('fClear').addEventListener('click', function () { $('filters').reset(); renderHistory(); });

    $('loadSample').addEventListener('click', onLoadSample);
    $('resetAll').addEventListener('click', onReset);
    $('exportCsv').addEventListener('click', onExport);

    function goToForm() {
      $('addCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(function () { $('amount').focus({ preventScroll: true }); }, 350);
    }
    $('jumpAdd').addEventListener('click', goToForm);
    $('fab').addEventListener('click', goToForm);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        $('fab').classList.toggle('hide', entries[0].isIntersecting);
      }, { threshold: 0.25 }).observe($('addCard'));
    }

    // Keep several open tabs in sync
    window.addEventListener('storage', function (e) {
      if (e.key && e.key.indexOf('moneywise.') === 0) { loadState(); renderAll(); }
    });

    // Date-based alerts must stay correct after midnight or after the phone wakes up
    var lastDay = L.todayString();
    function checkNewDay() {
      var d = L.todayString();
      if (d !== lastDay) {
        lastDay = d;
        $('date').max = d;
        $('gDate').min = d;
        renderAll();
      }
    }
    setInterval(checkNewDay, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkNewDay(); });

    renderAll();
  }

  init();
})();
