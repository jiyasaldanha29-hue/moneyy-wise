/*
 * MoneyWise - pure logic (no DOM access).
 *
 * Everything that calculates, validates or decides lives here so it can be
 * tested on its own (see tests/logic.test.js) and reused by the UI (js/app.js).
 * Dates are plain "YYYY-MM-DD" strings. They are compared as strings and turned
 * into UTC day numbers for arithmetic, so time zones and daylight saving never
 * shift a day.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.MoneyLogic = factory(); }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_MS = 86400000;

  var CATEGORIES = {
    'in': ['Pocket money', 'Gift', 'Other income'],
    'out': ['Food and snacks', 'Travel', 'Books', 'Entertainment', 'Other']
  };

  var LIMITS = {
    amount: 1000000,      // max single entry (rupees)
    goal: 10000000,       // max goal / budget
    note: 80,
    goalName: 40,
    minDate: '2000-01-01',
    maxGoalDate: '2100-12-31'
  };

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Grammar helper so alerts read naturally: "Travel is 30%..." / "Books are 12%..."
  var SHARE_PHRASE = {
    'Food and snacks': 'Food and snacks are',
    'Travel': 'Travel is',
    'Books': 'Books are',
    'Entertainment': 'Entertainment is',
    'Other': 'Other expenses are'
  };

  /* ------------------------------------------------------------------ */
  /* Dates                                                               */
  /* ------------------------------------------------------------------ */

  function pad(n) { return String(n).padStart(2, '0'); }

  function toDateString(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /** Today's date in the user's local time zone, as YYYY-MM-DD. */
  function todayString(now) { return toDateString(now || new Date()); }

  /** UTC milliseconds for a valid YYYY-MM-DD string, otherwise NaN (e.g. 2027-02-31). */
  function parseDate(s) {
    if (typeof s !== 'string') return NaN;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return NaN;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d);
    var dt = new Date(t);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return NaN;
    return t;
  }

  function isValidDate(s) { return !isNaN(parseDate(s)); }

  /** Whole days from a to b (b - a). */
  function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / DAY_MS); }

  function addDays(s, n) {
    var d = new Date(parseDate(s) + n * DAY_MS);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function weekdayShort(s) { return WEEKDAYS[new Date(parseDate(s)).getUTCDay()]; }

  function prettyDate(s) {
    var p = s.split('-');
    return (+p[2]) + ' ' + MONTHS[+p[1] - 1] + ' ' + p[0];
  }

  function daysInMonth(s) {
    var p = s.split('-');
    return new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate();
  }

  /** "This week" = the last 7 days including today and the 6 days before it. */
  function weekRange(today) { return { from: addDays(today, -6), to: today }; }

  /* ------------------------------------------------------------------ */
  /* Numbers & formatting                                                */
  /* ------------------------------------------------------------------ */

  function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

  function formatINR(n) {
    var neg = n < 0;
    var s = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    return (neg ? '-' : '') + '\u20B9' + s;
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Parse an amount typed by the user. Accepts "50", "49.50", "1,000", "1,00,000" and a
   * leading rupee sign. Rejects blank, negative, zero, text, more than 2 decimals, too large.
   */
  function parseAmount(raw, opts) {
    var max = (opts && opts.max) || LIMITS.amount;
    var s = String(raw == null ? '' : raw).trim().replace(/^\u20B9\s*/, '');
    if (!s) return { error: 'Enter an amount.' };
    if (/^-/.test(s)) return { error: 'Amount cannot be negative.' };
    if (/^\d{1,3}(,\d{2,3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return { error: 'Enter a number like 50 or 49.50.' };
    var v = parseFloat(s);
    if (v <= 0) return { error: 'Amount must be more than \u20B90.' };
    if (v > max) return { error: 'Amount is too large (max ' + formatINR(max) + ').' };
    return { value: round2(v) };
  }

  /* ------------------------------------------------------------------ */
  /* Validation                                                          */
  /* ------------------------------------------------------------------ */

  function cleanNote(n) { return String(n == null ? '' : n).replace(/\s+/g, ' ').trim(); }

  /**
   * Validate the "add / edit entry" form.
   * input: { date, type, category, amount (raw text), note }
   * Returns { errors: {field: message}, record: {...}|null }
   */
  function validateEntry(input, today) {
    var errors = {};
    var type = input.type;
    var date = String(input.date == null ? '' : input.date).trim();
    var category = input.category;
    var note = cleanNote(input.note);

    if (type !== 'in' && type !== 'out') errors.type = 'Choose money in or out.';

    if (!date) errors.date = 'Pick a date.';
    else if (!isValidDate(date)) errors.date = 'That date does not exist.';
    else if (date > today) errors.date = 'The date cannot be in the future.';
    else if (date < LIMITS.minDate) errors.date = 'That date is too old.';

    if (!category || (CATEGORIES[type] || []).indexOf(category) < 0) errors.category = 'Choose a category.';

    var amt = parseAmount(input.amount);
    if (amt.error) errors.amount = amt.error;

    if (note.length > LIMITS.note) errors.note = 'Keep the note under ' + LIMITS.note + ' characters.';

    var ok = Object.keys(errors).length === 0;
    return {
      errors: errors,
      record: ok ? { date: date, type: type, category: category, amount: amt.value, note: note } : null
    };
  }

  /** Validate the goal form. input: { name, amount (raw), date } */
  function validateGoal(input, today) {
    var errors = {};
    var name = cleanNote(input.name);
    var date = String(input.date == null ? '' : input.date).trim();
    var amt = parseAmount(input.amount, { max: LIMITS.goal });

    if (amt.error) errors.amount = amt.error;
    if (name.length > LIMITS.goalName) errors.name = 'Keep the name under ' + LIMITS.goalName + ' characters.';
    if (!date) errors.date = 'Pick a target date.';
    else if (!isValidDate(date)) errors.date = 'That date does not exist.';
    else if (date < today) errors.date = 'The target date cannot be in the past.';
    else if (date > LIMITS.maxGoalDate) errors.date = 'That date is too far away.';

    var ok = Object.keys(errors).length === 0;
    return { errors: errors, goal: ok ? { name: name, amount: amt.value, date: date } : null };
  }

  /** Shape checks used when reading saved data back from the browser. */
  function isValidRecord(t) {
    return !!t && typeof t === 'object' && typeof t.id === 'string' &&
      (t.type === 'in' || t.type === 'out') && typeof t.category === 'string' &&
      typeof t.amount === 'number' && isFinite(t.amount) && t.amount > 0 && isValidDate(t.date);
  }

  function isValidGoal(g) {
    return !!g && typeof g === 'object' && typeof g.amount === 'number' && isFinite(g.amount) &&
      g.amount > 0 && isValidDate(g.date);
  }

  /* ------------------------------------------------------------------ */
  /* Totals & aggregates                                                 */
  /* ------------------------------------------------------------------ */

  function totals(tx) {
    var received = 0, spent = 0;
    tx.forEach(function (t) { if (t.type === 'in') received += t.amount; else spent += t.amount; });
    received = round2(received); spent = round2(spent);
    return { received: received, spent: spent, balance: round2(received - spent) };
  }

  function spentBetween(tx, from, to) {
    var s = 0;
    tx.forEach(function (t) { if (t.type === 'out' && t.date >= from && t.date <= to) s += t.amount; });
    return round2(s);
  }

  function monthSpent(tx, today) {
    var ym = today.slice(0, 7), s = 0;
    tx.forEach(function (t) { if (t.type === 'out' && t.date.slice(0, 7) === ym) s += t.amount; });
    return round2(s);
  }

  /** Expense totals per category, biggest first: [{category, total, share (0-100)}] */
  function categoryTotals(tx) {
    var by = {}, sum = 0;
    tx.forEach(function (t) {
      if (t.type !== 'out') return;
      by[t.category] = (by[t.category] || 0) + t.amount;
      sum += t.amount;
    });
    return Object.keys(by).map(function (c) {
      return { category: c, total: round2(by[c]), share: sum ? by[c] / sum * 100 : 0 };
    }).sort(function (a, b) { return b.total - a.total; });
  }

  /** Spending for each of the last n days (oldest first, today last). */
  function dailySpending(tx, today, n) {
    var out = [], i;
    for (i = n - 1; i >= 0; i--) {
      var d = addDays(today, -i);
      out.push({ date: d, total: spentBetween(tx, d, d) });
    }
    return out;
  }

  /** Consecutive days up to and including today with no expense. */
  function noSpendStreak(tx, today) {
    if (!tx.length) return 0;
    var first = tx.reduce(function (m, t) { return t.date < m ? t.date : m; }, tx[0].date);
    var spentOn = {};
    tx.forEach(function (t) { if (t.type === 'out') spentOn[t.date] = true; });
    var n = 0, d = today;
    while (n < 365 && d >= first && !spentOn[d]) { n++; d = addDays(d, -1); }
    return n;
  }

  /* ------------------------------------------------------------------ */
  /* Goal                                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Where the goal stands. Balance is treated as "saved so far".
   * state: none | reached | overdue | due-today | active
   * For "active": remaining rupees, days left and perDay = ceil(remaining / days).
   */
  function goalStatus(goal, balance, today) {
    if (!goal) return { state: 'none', pct: 0 };
    var remaining = round2(goal.amount - balance);
    var pct = Math.max(0, Math.min(100, balance / goal.amount * 100));
    if (remaining <= 0) return { state: 'reached', remaining: 0, pct: 100 };
    if (goal.date < today) return { state: 'overdue', remaining: remaining, pct: pct, daysLate: daysBetween(goal.date, today) };
    var days = daysBetween(today, goal.date);
    if (days === 0) return { state: 'due-today', remaining: remaining, days: 0, pct: pct };
    return { state: 'active', remaining: remaining, days: days, perDay: Math.ceil(remaining / days), pct: pct };
  }

  /* ------------------------------------------------------------------ */
  /* Filtering & export                                                  */
  /* ------------------------------------------------------------------ */

  function filterTx(tx, f) {
    f = f || {};
    var q = String(f.q || '').trim().toLowerCase();
    return tx.filter(function (t) {
      if (f.type && t.type !== f.type) return false;
      if (f.category && t.category !== f.category) return false;
      if (f.from && t.date < f.from) return false;
      if (f.to && t.date > f.to) return false;
      if (q && (t.note || '').toLowerCase().indexOf(q) < 0 &&
          t.category.toLowerCase().indexOf(q) < 0 &&
          String(t.amount).indexOf(q) < 0) return false;
      return true;
    });
  }

  /** Newest date first; same-day entries newest-created first. */
  function sortNewestFirst(tx) {
    return tx.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(tx) {
    var rows = [['Date', 'Type', 'Category', 'Amount (INR)', 'Note']];
    sortNewestFirst(tx).forEach(function (t) {
      rows.push([t.date, t.type === 'in' ? 'Money in' : 'Money out', t.category, t.amount, t.note || '']);
    });
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }

  /* ------------------------------------------------------------------ */
  /* Smart alerts                                                        */
  /* ------------------------------------------------------------------ */

  /**
   * Build the alert list. Each alert: { tone: info|good|warn|bad, text }.
   * Everything is recalculated from the current records, goal, budget and date.
   */
  function buildAlerts(tx, goal, budget, today) {
    var out = [];
    var t = totals(tx);
    var st = goalStatus(goal, t.balance, today);

    // 1. Goal: daily amount needed (uses dates)
    if (st.state === 'none') {
      out.push({ tone: 'info', text: 'Set a savings goal to see how much to save each day.' });
    } else if (st.state === 'reached') {
      out.push({ tone: 'good', text: 'Goal reached' + (goal.name ? ': ' + goal.name : '') + '! You have ' +
        formatINR(t.balance) + ' against a target of ' + formatINR(goal.amount) + '.' });
    } else if (st.state === 'overdue') {
      out.push({ tone: 'bad', text: 'Your goal date passed ' + plural(st.daysLate, 'day') + ' ago and you still need ' +
        formatINR(st.remaining) + '. Set a new date to get a daily target.' });
    } else if (st.state === 'due-today') {
      out.push({ tone: 'warn', text: 'Your goal date is today and you still need ' + formatINR(st.remaining) + '.' });
    } else {
      out.push({ tone: t.balance < 0 ? 'warn' : 'info',
        text: 'Save ' + formatINR(st.perDay) + ' a day to reach your goal in ' + plural(st.days, 'day') + '.' });
    }

    // 2. Biggest category share of spending
    var cats = categoryTotals(tx);
    if (cats.length) {
      var top = cats[0], pct = Math.round(top.share);
      var phrase = SHARE_PHRASE[top.category] || (top.category + ' is');
      out.push({ tone: pct >= 40 ? 'warn' : 'info',
        text: phrase + ' ' + pct + '% of your spending.' + (pct >= 40 ? ' Trimming this first would help most.' : '') });
    } else {
      out.push({ tone: 'info', text: 'Record some expenses to see which category takes most of your money.' });
    }

    // 3. Inactive period (uses dates)
    if (tx.length) {
      var last = tx.reduce(function (m, x) { return x.date > m ? x.date : m; }, tx[0].date);
      var gap = daysBetween(last, today);
      if (gap >= 3) {
        out.push({ tone: 'warn', text: 'You have not logged anything for ' + plural(gap, 'day') +
          '. Add your recent spending so the numbers stay accurate.' });
      } else {
        out.push({ tone: 'good', text: gap <= 0 ? 'Nice, you logged an entry today.' :
          'Your last entry was ' + plural(gap, 'day') + ' ago. Keep it up!' });
      }
    } else {
      out.push({ tone: 'info', text: 'Add your first entry to get started.' });
    }

    // 4. This week vs the week before
    if (tx.length) {
      var wk = weekRange(today);
      var thisWeek = spentBetween(tx, wk.from, wk.to);
      var prevWeek = spentBetween(tx, addDays(today, -13), addDays(today, -7));
      var msg = 'This week you spent ' + formatINR(thisWeek) + ' (about ' + formatINR(Math.round(thisWeek / 7)) + ' a day).';
      var tone = 'info';
      if (prevWeek > 0 && thisWeek > prevWeek) { msg += ' That is ' + formatINR(round2(thisWeek - prevWeek)) + ' more than the week before.'; tone = 'warn'; }
      else if (prevWeek > 0 && thisWeek < prevWeek) { msg += ' That is ' + formatINR(round2(prevWeek - thisWeek)) + ' less than the week before.'; tone = 'good'; }
      out.push({ tone: tone, text: msg });
    }

    // 5. Spending more than received
    if (t.balance < 0) {
      out.push({ tone: 'bad', text: 'You have spent ' + formatINR(-t.balance) + ' more than you received. Check your entries.' });
    }

    // 6. Monthly budget
    if (budget > 0) {
      var ms = monthSpent(tx, today);
      if (ms > budget) out.push({ tone: 'bad', text: 'You are ' + formatINR(round2(ms - budget)) + ' over your monthly budget.' });
      else if (ms >= budget * 0.8) out.push({ tone: 'warn', text: 'You have used ' + Math.round(ms / budget * 100) + '% of this month\'s budget.' });
      else out.push({ tone: 'good', text: 'You are within budget: ' + Math.round(ms / budget * 100) + '% of this month\'s budget used.' });
    }

    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Badges (bonus) and rule-based coach tips (bonus)                    */
  /* ------------------------------------------------------------------ */

  function badges(tx, goal, budget, today) {
    var t = totals(tx);
    var st = goalStatus(goal, t.balance, today);
    var streak = noSpendStreak(tx, today);
    var ms = monthSpent(tx, today);
    var hasGoal = !!goal;
    return [
      { id: 'start', icon: '\uD83C\uDF31', title: 'First step', desc: 'Log your first entry', earned: tx.length >= 1 },
      { id: 'logger', icon: '\uD83D\uDCD2', title: 'Regular logger', desc: 'Log 10 entries', earned: tx.length >= 10 },
      { id: 'streak3', icon: '\uD83D\uDD25', title: '3-day no-spend', desc: 'Go 3 days without spending', earned: streak >= 3 },
      { id: 'streak7', icon: '\uD83D\uDCAA', title: '7-day no-spend', desc: 'Go 7 days without spending', earned: streak >= 7 },
      { id: 'budget', icon: '\uD83C\uDFAF', title: 'Budget keeper', desc: 'Stay within your monthly budget', earned: budget > 0 && ms > 0 && ms <= budget },
      { id: 'm25', icon: '\u2B50', title: '25% saved', desc: 'Reach 25% of your goal', earned: hasGoal && st.pct >= 25 },
      { id: 'm50', icon: '\uD83C\uDF1F', title: 'Halfway there', desc: 'Reach 50% of your goal', earned: hasGoal && st.pct >= 50 },
      { id: 'm75', icon: '\uD83D\uDE80', title: '75% saved', desc: 'Reach 75% of your goal', earned: hasGoal && st.pct >= 75 },
      { id: 'goal', icon: '\uD83C\uDFC6', title: 'Goal reached', desc: 'Hit your savings target', earned: hasGoal && st.state === 'reached' }
    ];
  }

  /**
   * Practical next steps computed from the student's own numbers. This is a
   * transparent rule-based coach (no AI service, no network).
   */
  function coachTips(tx, goal, budget, today) {
    if (!tx.length) return ['Add a few entries and practical tips based on your own spending will appear here.'];
    var tips = [];
    var t = totals(tx);
    var wk = weekRange(today);

    var weekOut = tx.filter(function (x) { return x.type === 'out' && x.date >= wk.from && x.date <= wk.to; });
    var weekCats = categoryTotals(weekOut);
    if (weekCats.length) {
      var top = weekCats[0], cut = round2(top.total * 0.2);
      if (cut >= 1) tips.push('Your biggest spend this week was ' + top.category + ' (' + formatINR(top.total) +
        '). Trimming it by 20% would free up about ' + formatINR(Math.round(cut)) + ' a week.');
    }

    var st = goalStatus(goal, t.balance, today);
    if (st.state === 'active') {
      var weekly = st.perDay * 7;
      tips.push('To hit your goal you need to put aside about ' + formatINR(weekly) + ' a week. You spent ' +
        formatINR(spentBetween(tx, wk.from, wk.to)) + ' in the last 7 days.');
    } else if (st.state === 'none') {
      tips.push('Set a goal with a date. A target makes it much easier to say no to small spends.');
    }

    if (budget > 0) {
      var left = round2(budget - monthSpent(tx, today));
      var daysLeft = daysInMonth(today) - (+today.slice(8)) + 1;
      if (left > 0) tips.push('You can spend about ' + formatINR(Math.floor(left / daysLeft)) +
        ' a day for the rest of this month and stay within budget.');
      else tips.push('You are over this month\'s budget. Try a no-spend day tomorrow to get back on track.');
    }

    var streak = noSpendStreak(tx, today);
    if (streak >= 2) tips.push('You are on a ' + streak + '-day no-spend streak. Keep it going!');
    else tips.push('Try a no-spend day: pick one day this week and spend nothing.');

    return tips.slice(0, 4);
  }

  /* ------------------------------------------------------------------ */
  /* Fictional sample data                                               */
  /* ------------------------------------------------------------------ */

  /** Fictional data for demos. Tuned so the example alerts from the brief appear. */
  function sampleData(today) {
    var rows = [
      [-19, 'in', 'Pocket money', 1500, 'Monthly pocket money'],
      [-18, 'out', 'Food and snacks', 60, 'Samosa and juice'],
      [-17, 'out', 'Travel', 40, 'Bus pass top-up'],
      [-15, 'out', 'Food and snacks', 90, 'Canteen lunch'],
      [-14, 'out', 'Books', 160, 'Maths guide'],
      [-12, 'out', 'Entertainment', 120, 'Movie with friends'],
      [-11, 'out', 'Food and snacks', 50, 'Chips and cold drink'],
      [-9, 'in', 'Gift', 300, 'Birthday gift'],
      [-8, 'out', 'Travel', 60, 'Auto fare'],
      [-6, 'out', 'Food and snacks', 70, 'Pizza slice'],
      [-5, 'out', 'Entertainment', 80, 'Game top-up'],
      [-4, 'out', 'Food and snacks', 35, 'Tea and biscuits'],
      [-3, 'out', 'Food and snacks', 45, 'Ice cream'],
      [-2, 'out', 'Travel', 30, 'Bus fare'],
      [-1, 'out', 'Food and snacks', 55, 'Snacks after school']
    ];
    var base = Date.now();
    return {
      tx: rows.map(function (r, i) {
        return { id: 'sample' + i, createdAt: base + i, date: addDays(today, r[0]), type: r[1], category: r[2], amount: r[3], note: r[4] };
      }),
      goal: { name: 'Headphones', amount: 2000, date: addDays(today, 20) },
      budget: 1000
    };
  }

  return {
    CATEGORIES: CATEGORIES, LIMITS: LIMITS,
    todayString: todayString, parseDate: parseDate, isValidDate: isValidDate, daysBetween: daysBetween,
    addDays: addDays, weekdayShort: weekdayShort, prettyDate: prettyDate, daysInMonth: daysInMonth, weekRange: weekRange,
    round2: round2, formatINR: formatINR, plural: plural, makeId: makeId, parseAmount: parseAmount,
    validateEntry: validateEntry, validateGoal: validateGoal, isValidRecord: isValidRecord, isValidGoal: isValidGoal,
    totals: totals, spentBetween: spentBetween, monthSpent: monthSpent, categoryTotals: categoryTotals,
    dailySpending: dailySpending, noSpendStreak: noSpendStreak, goalStatus: goalStatus,
    filterTx: filterTx, sortNewestFirst: sortNewestFirst, toCSV: toCSV,
    buildAlerts: buildAlerts, badges: badges, coachTips: coachTips, sampleData: sampleData
  };
}));
