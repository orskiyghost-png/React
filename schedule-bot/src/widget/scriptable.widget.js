// Schedule widget for Scriptable. Served by the Worker with a per-user token.
// Token and base URL are injected by the server.
const TOKEN = "__TOKEN__";
const BASE = "__BASE__";
const BOT_URL = "__BOT_URL__";

const REFRESH_TTL_MS = 30 * 60 * 1000;

const ACCENTS = {
  blue: { light: "#2F6BFF", dark: "#6D9BFF" },
  mint: { light: "#0FAE7E", dark: "#3ED9A4" },
  violet: { light: "#7C54E8", dark: "#A98BFF" },
  amber: { light: "#C77A0A", dark: "#FFB454" },
  rose: { light: "#D9426A", dark: "#FF7D99" },
};

const SUBJECT_COLORS = [
  { light: "#E5484D", dark: "#FF7B7B" },
  { light: "#D9730D", dark: "#FFA94D" },
  { light: "#1F9D55", dark: "#4ED98A" },
  { light: "#0E9F9F", dark: "#3CD4D4" },
  { light: "#2F6BFF", dark: "#6D9BFF" },
  { light: "#7C54E8", dark: "#A98BFF" },
  { light: "#D6409F", dark: "#F47CC8" },
];

const LIGHT = {
  bgTop: "#FFFFFF",
  bgBottom: "#F1F5FB",
  text: "#0D1117",
  muted: "#68717F",
  faint: "#98A1AE",
  card: "#FFFFFF",
  cardBorder: "#E7EBF2",
  track: "#E8ECF3",
};

const DARK = {
  bgTop: "#151A23",
  bgBottom: "#0B0F15",
  text: "#F4F7FB",
  muted: "#99A4B4",
  faint: "#6D7787",
  card: "#1A212C",
  cardBorder: "#28313F",
  track: "#252E3B",
};

const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WEEKDAYS_FULL = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const MONTHS = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

function pad2(n) {
  return (n < 10 ? "0" : "") + n;
}

function cacheFilePath() {
  return "schedule-widget-" + TOKEN.slice(0, 12) + ".json";
}

function readCache() {
  try {
    const fm = FileManager.local();
    const path = fm.joinPath(fm.documentsDirectory(), cacheFilePath());
    if (!fm.fileExists(path)) return null;
    const raw = fm.readString(path);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeCache(payload) {
  try {
    const fm = FileManager.local();
    const path = fm.joinPath(fm.documentsDirectory(), cacheFilePath());
    fm.writeString(path, JSON.stringify(payload));
  } catch (e) {
    // кэш не критичен.
  }
}

async function loadData() {
  const now = Date.now();
  const cache = readCache();
  const cacheAge = cache ? now - cache.savedAt : Infinity;
  const expired = cache && cache.data && cache.data.status === "expired";
  const ttl = expired ? 60 * 1000 : REFRESH_TTL_MS;
  if (cache && cacheAge < ttl) return cache.data;
  try {
    const req = new Request(BASE + "/w/" + TOKEN + ".json?m=" + Math.floor(now / 60000));
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (data && typeof data === "object" && data.status) {
      writeCache({ savedAt: now, data: data });
      return data;
    }
    throw new Error("bad payload");
  } catch (e) {
    if (cache && cache.data) {
      const copy = Object.assign({}, cache.data);
      copy.stale = true;
      return copy;
    }
    return { status: "error" };
  }
}

function parseKey(key) {
  const parts = key.split("-").map(Number);
  return { y: parts[0], m: parts[1], d: parts[2] };
}

function keyFromMs(ms, offMin) {
  const d = new Date(ms + offMin * 60000);
  return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
}

function addDaysKey(key, n) {
  const p = parseKey(key);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
}

function weekdayIndex(key) {
  const p = parseKey(key);
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

function minutesOf(hhmm) {
  const parts = hhmm.split(":").map(Number);
  return parts[0] * 60 + parts[1];
}

function msOf(key, hhmm, offMin) {
  const p = parseKey(key);
  const mins = minutesOf(hhmm);
  return Date.UTC(p.y, p.m - 1, p.d, Math.floor(mins / 60), mins % 60) - offMin * 60000;
}

function minutesNow(ms, offMin) {
  const d = new Date(ms + offMin * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function duration(mins) {
  if (mins < 1) return "меньше минуты";
  if (mins < 60) return mins + " мин";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h + " ч" + (m ? " " + m + " мин" : "");
}

function hashString(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function subjectColor(subject, dark) {
  const item = SUBJECT_COLORS[hashString(subject) % SUBJECT_COLORS.length];
  return new Color(dark ? item.dark : item.light);
}

function roundedFont(size) {
  try {
    if (Font.roundedSystemFont) return Font.roundedSystemFont(size);
  } catch (e) {}
  return Font.semiboldSystemFont(size);
}

function weightFont(size, weight) {
  if (weight === "bold") return Font.boldSystemFont(size);
  if (weight === "semibold") return Font.semiboldSystemFont(size);
  if (weight === "medium") return Font.mediumSystemFont(size);
  if (weight === "light") return Font.lightSystemFont(size);
  return Font.systemFont(size);
}

function digitFont(size, weight) {
  try {
    if (Font.monospacedDigitSystemFont) return Font.monospacedDigitSystemFont(size, weight || "semibold");
  } catch (e) {}
  return weightFont(size, weight || "semibold");
}

function addText(stack, value, font, color, options) {
  const t = stack.addText(value);
  t.font = font;
  t.textColor = color;
  if (options) {
    if (options.lines) t.lineLimit = options.lines;
    if (options.scale) t.minimumScaleFactor = options.scale;
    if (options.align === 1) {
      try {
        t.textAlign = TextAlign.center;
      } catch (e) {}
    }
  }
  return t;
}

function addSymbol(stack, name, size, color) {
  try {
    const symbol = SFSymbol.named(name);
    if (!symbol) return;
    const img = stack.addImage(symbol.image);
    img.tintColor = color;
    img.imageSize = new Size(size, size);
  } catch (e) {
    // символ не found — пропускаем.
  }
}

function addProgress(stack, width, height, progress, trackColor, fillColor) {
  const track = stack.addStack();
  track.size = new Size(width, height);
  track.cornerRadius = height / 2;
  track.backgroundColor = trackColor;
  track.layoutHorizontally();
  const clamped = Math.max(0, Math.min(1, progress));
  if (clamped > 0) {
    const fillWidth = Math.max(height, width * clamped);
    const fill = track.addStack();
    fill.size = new Size(Math.min(width, fillWidth), height);
    fill.cornerRadius = height / 2;
    fill.backgroundColor = fillColor;
  }
}

function buildContext(data) {
  const mode = data.theme || "auto";
  const dark = mode === "dark" || (mode === "auto" && Device.isUsingDarkAppearance());
  const base = dark ? DARK : LIGHT;
  const accentDef = ACCENTS[data.accent] || ACCENTS.blue;
  const accentHex = dark ? accentDef.dark : accentDef.light;
  const accent = new Color(accentHex);
  const offMin = typeof data.utcOffsetMinutes === "number" ? data.utcOffsetMinutes : 180;
  const nowMs = Date.now();
  const days = Array.isArray(data.days) ? data.days : [];
  const today = keyFromMs(nowMs, offMin);
  const nowMin = minutesNow(nowMs, offMin);

  function hasRemaining(day) {
    return day && day.lessons && day.lessons.some(function (l) {
      return msOf(day.date, l.end, offMin) > nowMs;
    });
  }

  let target = null;
  let isToday = false;
  const todayDay = days.find(function (d) { return d.date === today; });
  if (hasRemaining(todayDay)) {
    target = todayDay;
    isToday = true;
  } else {
    const upcoming = days.filter(function (d) { return d.date > today && d.lessons && d.lessons.length > 0; });
    upcoming.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    if (upcoming.length) {
      target = upcoming[0];
    } else if (todayDay) {
      target = todayDay;
      isToday = true;
    } else {
      target = { date: today, lessons: [] };
      isToday = true;
    }
  }

  const lessons = target.lessons || [];
  let currentIdx = -1;
  let nextIdx = -1;
  if (isToday) {
    const nowHHMM = formatNow(nowMs, offMin);
    for (let i = 0; i < lessons.length; i++) {
      const s = minutesOf(lessons[i].start);
      const e = minutesOf(lessons[i].end);
      if (nowMin >= s && nowMin < e) currentIdx = i;
    }
    for (let i = 0; i < lessons.length; i++) {
      if (lessons[i].start > nowHHMM && currentIdx !== i) {
        nextIdx = i;
        break;
      }
    }
  } else if (lessons.length) {
    nextIdx = 0;
  }

  let focusIdx = currentIdx >= 0 ? currentIdx : nextIdx;
  const focus = focusIdx >= 0 ? lessons[focusIdx] : null;
  const isCurrent = currentIdx >= 0 && focusIdx === currentIdx;

  let progress = 0;
  let remainingLabel = "";
  if (focus) {
    const startMs = msOf(target.date, focus.start, offMin);
    const endMs = msOf(target.date, focus.end, offMin);
    if (isCurrent) {
      progress = Math.max(0, Math.min(1, (nowMs - startMs) / Math.max(1, endMs - startMs)));
      remainingLabel = "ещё " + duration(Math.max(1, Math.round((endMs - nowMs) / 60000)));
    } else if (isToday) {
      remainingLabel = "через " + duration(Math.max(1, Math.round((startMs - nowMs) / 60000)));
    }
  }

  function formatNow(ms, off) {
    const d = new Date(ms + off * 60000);
    return pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes());
  }

  const nextAfter = [];
  if (focusIdx >= 0) {
    for (let i = focusIdx + 1; i < lessons.length; i++) nextAfter.push(lessons[i]);
  }

  const tomorrow = addDaysKey(today, 1);
  const tomorrowDay = days.find(function (d) { return d.date === tomorrow; });
  const isTomorrow = target.date === tomorrow;

  return {
    data: data,
    dark: dark,
    base: base,
    accent: accent,
    accentHex: accentHex,
    accentSoft: new Color(accentHex, dark ? 0.16 : 0.10),
    accentBorder: new Color(accentHex, dark ? 0.34 : 0.22),
    offMin: offMin,
    nowMs: nowMs,
    today: today,
    target: target,
    lessons: lessons,
    isToday: isToday,
    isTomorrow: isTomorrow,
    currentIdx: currentIdx,
    nextIdx: nextIdx,
    focusIdx: focusIdx,
    focus: focus,
    isCurrent: isCurrent,
    nextAfter: nextAfter,
    progress: progress,
    remainingLabel: remainingLabel,
    weekdayFull: WEEKDAYS_FULL[weekdayIndex(target.date)],
    tomorrowCount: tomorrowDay && tomorrowDay.lessons ? tomorrowDay.lessons.length : 0,
    tomorrowLessons: tomorrowDay && tomorrowDay.lessons ? tomorrowDay.lessons : [],
    stale: !!data.stale,
  };
}

function familyOf() {
  const reg = typeof config !== "undefined" ? config : {};
  const f = reg.widgetFamily;
  if (f) return f;
  return "large";
}

function setBackground(widget, ctx) {
  const gradient = new LinearGradient();
  gradient.colors = [new Color(ctx.base.bgTop), new Color(ctx.base.bgBottom)];
  gradient.locations = [0, 1];
  gradient.startPoint = new Point(0, 0);
  gradient.endPoint = new Point(1, 1);
  widget.backgroundGradient = gradient;
}

function addHeader(parent, ctx, compact) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const p = parseKey(ctx.target.date);
  const num = addText(row, String(p.d), roundedFont(compact ? 20 : 26), new Color(ctx.base.text), { lines: 1 });
  num.lineLimit = 1;

  row.addSpacer(compact ? 5 : 7);
  const col = row.addStack();
  col.layoutVertically();
  col.spacing = 0;

  let dayLabel = WEEKDAYS[weekdayIndex(ctx.target.date)];
  if (!compact) {
    if (ctx.isToday) dayLabel += " · сегодня";
    else if (ctx.isTomorrow) dayLabel += " · завтра";
  } else if (ctx.isTomorrow) {
    dayLabel = "завтра";
  }
  addText(col, dayLabel, weightFont(compact ? 10 : 12, "semibold"), ctx.accent, { lines: 1 });
  addText(col, MONTHS[p.m - 1], weightFont(compact ? 9 : 11, "medium"), new Color(ctx.base.muted), { lines: 1 });

  row.addSpacer();

  if (compact) {
    addSymbol(row, "calendar", 12, ctx.accent);
  } else if (ctx.data.group) {
    const pill = row.addStack();
    pill.setPadding(3, 7, 3, 7);
    pill.cornerRadius = 8;
    pill.backgroundColor = new Color(ctx.accentHex, ctx.dark ? 0.18 : 0.10);
    addText(pill, ctx.data.group, weightFont(10, "semibold"), ctx.accent, { lines: 1 });
  } else {
    addSymbol(row, "calendar", 14, ctx.accent);
  }
}

function addStaleBadge(parent, ctx, compact) {
  if (!ctx.stale) return;
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 3;
  addSymbol(row, "exclamationmark.triangle.fill", compact ? 8 : 9, new Color(ctx.base.faint));
  addText(row, "данные устарели", weightFont(compact ? 9 : 10, "medium"), new Color(ctx.base.faint), { lines: 1 });
}

function addHeroCard(parent, ctx, options) {
  const compact = !!options.compact;
  const dense = !!options.dense;
  const showProgress = options.progress !== false && ctx.isCurrent && ctx.focus;
  const card = parent.addStack();
  card.layoutVertically();
  card.spacing = compact ? 2 : dense ? 3 : 4;
  card.setPadding(
    compact ? 7 : dense ? 8 : 11,
    compact ? 9 : dense ? 11 : 13,
    compact ? 7 : dense ? 8 : 11,
    compact ? 9 : dense ? 11 : 13,
  );
  card.cornerRadius = compact ? 12 : 16;
  card.backgroundColor = ctx.accentSoft;
  card.borderColor = ctx.accentBorder;
  card.borderWidth = 1;

  const top = card.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  const dot = top.addStack();
  dot.size = new Size(compact ? 5 : 6, compact ? 5 : 6);
  dot.cornerRadius = 3;
  dot.backgroundColor = ctx.accent;
  top.addSpacer(compact ? 4 : 6);
  const label = ctx.focus
    ? ctx.isCurrent
      ? "Сейчас"
      : ctx.isToday
        ? "Следующая пара"
        : ctx.isTomorrow
          ? "Завтра"
          : "Ближайшая пара"
    : "Свободно";
  addText(top, label, weightFont(compact ? 9 : 11, "semibold"), ctx.accent, { lines: 1 });
  top.addSpacer();
  if (ctx.focus && ctx.remainingLabel) {
    addText(top, ctx.remainingLabel, weightFont(compact ? 9 : 10, "medium"), new Color(ctx.base.muted), { lines: 1 });
  }

  if (!ctx.focus) {
    addText(card, "Пар нет", roundedFont(compact ? 15 : 18), new Color(ctx.base.text), { lines: 1, scale: 0.8 });
    if (!compact) addText(card, "Отдыхай", weightFont(12, "medium"), new Color(ctx.base.muted), { lines: 1 });
    return;
  }

  const lesson = ctx.focus;
  addText(card, lesson.subject, weightFont(compact ? 13.5 : dense ? 15 : 16, "semibold"), new Color(ctx.base.text), {
    lines: compact ? 1 : 2,
    scale: 0.78,
  });

  if (!compact) {
    const meta = [];
    if (lesson.room) meta.push("ауд. " + lesson.room);
    if (lesson.teacher) meta.push(lesson.teacher);
    if (lesson.kind) meta.push(lesson.kind);
    if (meta.length) {
      addText(card, meta.join(" · "), weightFont(dense ? 10 : 10.5, "medium"), new Color(ctx.base.muted), { lines: 1, scale: 0.8 });
    }
  }

  if (showProgress) {
    addProgress(card, options.barWidth || (compact ? 88 : 268), compact ? 3.5 : dense ? 4 : 4.5, ctx.progress, new Color(ctx.base.track, 0.9), ctx.accent);
    const times = card.addStack();
    times.layoutHorizontally();
    times.centerAlignContent();
    addText(times, lesson.start, digitFont(compact ? 8.5 : dense ? 9 : 10, "medium"), new Color(ctx.base.muted), { lines: 1 });
    times.addSpacer();
    addText(times, lesson.end, digitFont(compact ? 8.5 : dense ? 9 : 10, "medium"), new Color(ctx.base.muted), { lines: 1 });
  } else if (!compact) {
    const times = card.addStack();
    times.layoutHorizontally();
    times.centerAlignContent();
    addSymbol(times, "clock", 10, new Color(ctx.base.muted));
    times.addSpacer(4);
    addText(times, lesson.start + "–" + lesson.end, digitFont(dense ? 10 : 10.5, "semibold"), new Color(ctx.base.text), { lines: 1 });
  }
}

function addNextRow(parent, ctx, lesson, label, hideRoom) {
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;

  if (label) {
    addText(row, label, weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
    row.addSpacer(8);
  }

  addText(row, lesson.start, digitFont(12, "semibold"), ctx.accent, { lines: 1 });
  const dot = row.addStack();
  dot.size = new Size(6, 6);
  dot.cornerRadius = 3;
  dot.backgroundColor = subjectColor(lesson.subject, ctx.dark);
  row.addSpacer(2);
  const subject = addText(row, lesson.subject, weightFont(12, "medium"), new Color(ctx.base.text), { lines: 1, scale: 0.82 });
  subject.lineLimit = 1;
  if (lesson.room && !hideRoom) {
    row.addSpacer(4);
    addText(row, "ауд. " + lesson.room, weightFont(10, "medium"), new Color(ctx.base.muted), { lines: 1 });
  }
}

function renderSmall(widget, ctx) {
  widget.setPadding(12, 14, 12, 14);
  addHeader(widget, ctx, true);
  widget.addSpacer(6);
  addHeroCard(widget, ctx, { compact: true, barWidth: 98 });
  widget.addSpacer();
  if (ctx.nextAfter.length) {
    addNextRow(widget, ctx, ctx.nextAfter[0], "", true);
  } else if (ctx.focus) {
    const row = widget.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.spacing = 4;
    addSymbol(row, "checkmark.circle.fill", 10, new Color(ctx.base.faint));
    addText(row, ctx.isToday ? "Последняя пара" : "Первая пара", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  } else {
    addText(widget, "Хорошего дня", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  }
  if (ctx.stale) {
    widget.addSpacer(1);
    addStaleBadge(widget, ctx, true);
  }
}

function renderMedium(widget, ctx) {
  widget.setPadding(11, 16, 10, 16);
  addHeader(widget, ctx, false);
  widget.addSpacer(6);
  addHeroCard(widget, ctx, { compact: false, dense: true, barWidth: 276 });
  widget.addSpacer();
  if (ctx.nextAfter.length) {
    addNextRow(widget, ctx, ctx.nextAfter[0], "Дальше");
  } else if (ctx.focus) {
    addText(widget, ctx.isToday ? "После этой пары занятий нет" : "Единственная пара на день", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  } else if (ctx.tomorrowCount) {
    const tomorrow = (ctx.data.days || []).find(function (d) { return d.date === addDaysKey(ctx.today, 1); });
    if (tomorrow && tomorrow.lessons && tomorrow.lessons.length) addNextRow(widget, ctx, tomorrow.lessons[0], "Завтра");
  }
  if (ctx.stale) {
    widget.addSpacer(3);
    addStaleBadge(widget, ctx, false);
  }
}

function renderLarge(widget, ctx) {
  widget.setPadding(15, 16, 12, 16);
  addHeader(widget, ctx, false);
  widget.addSpacer(8);
  addHeroCard(widget, ctx, { compact: false, barWidth: 264 });
  widget.addSpacer(10);

  const section = widget.addStack();
  section.layoutHorizontally();
  section.centerAlignContent();
  const sectionTitle = ctx.isToday ? "Сегодня" : ctx.isTomorrow ? "Завтра" : WEEKDAYS_FULL[weekdayIndex(ctx.target.date)];
  addText(section, sectionTitle, weightFont(11, "semibold"), new Color(ctx.base.muted), { lines: 1 });
  section.addSpacer();
  addText(section, ctx.lessons.length + " " + plural(ctx.lessons.length, "пара", "пары", "пар"), weightFont(11, "medium"), new Color(ctx.base.faint), { lines: 1 });
  widget.addSpacer(5);

  if (!ctx.lessons.length) {
    const empty = widget.addStack();
    empty.layoutVertically();
    empty.spacing = 2;
    addText(empty, "Занятий нет", weightFont(13, "semibold"), new Color(ctx.base.text), { lines: 1 });
    addText(empty, "Расписание на ближайшие дни пустое", weightFont(11, "medium"), new Color(ctx.base.muted), { lines: 1 });
  } else {
    const limit = 6;
    for (let i = 0; i < Math.min(ctx.lessons.length, limit); i++) {
      const lesson = ctx.lessons[i];
      const isCurrent = i === ctx.currentIdx;
      const isNext = i === ctx.nextIdx && i !== ctx.currentIdx;
      const row = widget.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 7;
      row.setPadding(3, 6, 3, 6);
      row.cornerRadius = 7;
      if (isCurrent) row.backgroundColor = ctx.accentSoft;

      const time = addText(row, lesson.start, digitFont(11, isCurrent || isNext ? "semibold" : "medium"), isCurrent || isNext ? ctx.accent : new Color(ctx.base.muted), { lines: 1 });
      time.lineLimit = 1;

      const dot = row.addStack();
      dot.size = new Size(5, 5);
      dot.cornerRadius = 3;
      dot.backgroundColor = subjectColor(lesson.subject, ctx.dark);

      const subject = addText(row, lesson.subject, weightFont(12, isCurrent ? "semibold" : "medium"), new Color(ctx.base.text), {
        lines: 1,
        scale: 0.82,
      });
      subject.lineLimit = 1;
      row.addSpacer();
      if (lesson.room) {
        addText(row, lesson.room, digitFont(10, "medium"), new Color(ctx.base.muted), { lines: 1 });
      }
      if (i < Math.min(ctx.lessons.length, limit) - 1) widget.addSpacer(2);
    }
    if (ctx.lessons.length > limit) {
      widget.addSpacer(2);
      addText(widget, "и ещё " + (ctx.lessons.length - limit) + " " + plural(ctx.lessons.length - limit, "пара", "пары", "пар"), weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
    }
  }

  if (ctx.isToday && ctx.lessons.length <= 5 && ctx.tomorrowLessons.length) {
    widget.addSpacer(10);
    const nextSection = widget.addStack();
    nextSection.layoutHorizontally();
    nextSection.centerAlignContent();
    addText(nextSection, "Завтра", weightFont(11, "semibold"), new Color(ctx.base.muted), { lines: 1 });
    nextSection.addSpacer();
    addText(nextSection, ctx.tomorrowLessons.length + " " + plural(ctx.tomorrowLessons.length, "пара", "пары", "пар"), weightFont(11, "medium"), new Color(ctx.base.faint), { lines: 1 });
    widget.addSpacer(5);
    const preview = ctx.tomorrowLessons.slice(0, 2);
    for (let j = 0; j < preview.length; j++) {
      const lesson = preview[j];
      const row = widget.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();
      row.spacing = 7;
      row.setPadding(3, 6, 3, 6);
      addText(row, lesson.start, digitFont(11, "medium"), new Color(ctx.base.muted), { lines: 1 });
      const dot = row.addStack();
      dot.size = new Size(5, 5);
      dot.cornerRadius = 3;
      dot.backgroundColor = subjectColor(lesson.subject, ctx.dark);
      const subject = addText(row, lesson.subject, weightFont(12, "medium"), new Color(ctx.base.text), { lines: 1, scale: 0.82 });
      subject.lineLimit = 1;
      row.addSpacer();
      if (lesson.room) addText(row, lesson.room, digitFont(10, "medium"), new Color(ctx.base.muted), { lines: 1 });
      if (j < preview.length - 1) widget.addSpacer(2);
    }
  }

  widget.addSpacer();

  const footer = widget.addStack();
  footer.layoutHorizontally();
  footer.centerAlignContent();
  if (ctx.stale) {
    addSymbol(footer, "exclamationmark.triangle.fill", 9, new Color(ctx.base.faint));
    footer.addSpacer(4);
    addText(footer, "Данные могли устареть", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  } else {
    const shown = new Date(ctx.nowMs + ctx.offMin * 60000);
    const updated = "обновлено " + pad2(shown.getUTCHours()) + ":" + pad2(shown.getUTCMinutes());
    addText(footer, updated, weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  }
  footer.addSpacer();
  if (ctx.data.canceled) {
    addText(footer, "продление отключено", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  } else if (ctx.isToday && ctx.tomorrowCount > 0) {
    addText(footer, "завтра " + ctx.tomorrowCount + " " + plural(ctx.tomorrowCount, "пара", "пары", "пар"), weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  } else if (ctx.data.subscriptionUntil) {
    addText(footer, "подписка активна", weightFont(10, "medium"), new Color(ctx.base.faint), { lines: 1 });
  }
}

function renderAccessoryInline(widget, ctx) {
  let value = "Пар нет";
  if (ctx.data.status === "expired") value = "Виджет приостановлен";
  else if (ctx.focus) {
    value = ctx.focus.start + " " + ctx.focus.subject;
    if (ctx.focus.room) value += " · " + ctx.focus.room;
  }
  addText(widget, value, weightFont(13, "semibold"), new Color(ctx.base.text), { lines: 1, scale: 0.7 });
}

function renderAccessoryCircular(widget, ctx) {
  widget.addAccessoryWidgetBackground = true;
  const col = widget.addStack();
  col.layoutVertically();
  col.centerAlignContent();
  if (ctx.data.status === "expired") {
    addText(col, "⭐", weightFont(18, "bold"), new Color(ctx.base.text), { lines: 1 });
    addText(col, "продли", weightFont(9, "semibold"), new Color(ctx.base.text), { lines: 1 });
    return;
  }
  if (ctx.focus) {
    addText(col, ctx.focus.start, roundedFont(17), new Color(ctx.base.text), { lines: 1, scale: 0.7, align: 1 });
    const sub = ctx.isCurrent ? "сейчас" : WEEKDAYS[weekdayIndex(ctx.target.date)];
    addText(col, sub, weightFont(9, "semibold"), new Color(ctx.base.text), { lines: 1, align: 1 });
  } else {
    addText(col, "—", roundedFont(18), new Color(ctx.base.text), { lines: 1, align: 1 });
    addText(col, "пар нет", weightFont(9, "semibold"), new Color(ctx.base.text), { lines: 1, align: 1 });
  }
}

function renderAccessoryRectangular(widget, ctx) {
  widget.addAccessoryWidgetBackground = true;
  const col = widget.addStack();
  col.layoutVertically();
  col.spacing = 1;
  if (ctx.data.status === "expired") {
    addText(col, "Подписка закончилась", weightFont(13, "semibold"), new Color(ctx.base.text), { lines: 1, scale: 0.8 });
    addText(col, "Открой бота, чтобы продлить", weightFont(11, "medium"), new Color(ctx.base.text), { lines: 1, scale: 0.8 });
    return;
  }
  if (ctx.focus) {
    const top = col.addStack();
    top.layoutHorizontally();
    top.centerAlignContent();
    top.spacing = 4;
    addSymbol(top, ctx.isCurrent ? "play.fill" : "clock", 10, new Color(ctx.base.text));
    addText(top, (ctx.isCurrent ? "Сейчас · " : ctx.isTomorrow ? "Завтра · " : "Дальше · ") + ctx.focus.start, weightFont(11, "semibold"), new Color(ctx.base.text), { lines: 1 });
    addText(col, ctx.focus.subject, weightFont(13, "semibold"), new Color(ctx.base.text), { lines: 1, scale: 0.75 });
    const meta = ctx.focus.start + "–" + ctx.focus.end + (ctx.focus.room ? " · ауд. " + ctx.focus.room : "");
    addText(col, meta, weightFont(11, "medium"), new Color(ctx.base.text), { lines: 1, scale: 0.8 });
  } else {
    addText(col, "Пар нет", weightFont(13, "semibold"), new Color(ctx.base.text), { lines: 1 });
    addText(col, weekdayIndex(ctx.target.date) === 0 || weekdayIndex(ctx.target.date) === 6 ? "Выходной" : "Свободный день", weightFont(11, "medium"), new Color(ctx.base.text), { lines: 1 });
  }
}

function renderExpired(widget, family, data) {
  const dark = (data.theme === "dark") || (data.theme !== "light" && Device.isUsingDarkAppearance());
  const base = dark ? DARK : LIGHT;
  const accentDef = ACCENTS[data.accent] || ACCENTS.blue;
  const accentHex = dark ? accentDef.dark : accentDef.light;
  const accent = new Color(accentHex);

  if (family === "accessoryInline") {
    addText(widget, "Подписка закончилась", weightFont(13, "semibold"), new Color(base.text), { lines: 1 });
    return;
  }
  if (family === "accessoryCircular") {
    widget.addAccessoryWidgetBackground = true;
    const col = widget.addStack();
    col.layoutVertically();
    col.centerAlignContent();
    addText(col, "⭐", weightFont(17, "bold"), new Color(base.text), { lines: 1 });
    addText(col, "продли", weightFont(9, "semibold"), new Color(base.text), { lines: 1 });
    return;
  }
  if (family === "accessoryRectangular") {
    widget.addAccessoryWidgetBackground = true;
    const col = widget.addStack();
    col.layoutVertically();
    addText(col, "Подписка закончилась", weightFont(13, "semibold"), new Color(base.text), { lines: 1, scale: 0.8 });
    addText(col, "Открой бота, чтобы продлить", weightFont(11, "medium"), new Color(base.text), { lines: 1, scale: 0.8 });
    return;
  }

  setBackground(widget, { base: base });
  widget.setPadding(family === "small" ? 14 : 16, family === "small" ? 15 : 16, 14, family === "small" ? 15 : 16);
  const col = widget.addStack();
  col.layoutVertically();
  col.spacing = 6;
  const iconWrap = col.addStack();
  iconWrap.layoutHorizontally();
  iconWrap.centerAlignContent();
  addSymbol(iconWrap, "calendar.badge.exclamationmark", family === "small" ? 18 : 20, accent);
  col.addSpacer(family === "small" ? 4 : 0);
  addText(col, "Подписка закончилась", weightFont(family === "small" ? 15 : 17, "semibold"), new Color(base.text), { lines: 2, scale: 0.8 });
  addText(col, "Виджет приостановлен. Продли доступ в боте" + (data.price ? " — " + data.price + " ⭐ в месяц." : "."), weightFont(family === "small" ? 11 : 12, "medium"), new Color(base.muted), { lines: 3, scale: 0.85 });
  widget.addSpacer();
  const btn = col.addStack();
  btn.layoutHorizontally();
  btn.centerAlignContent();
  btn.spacing = 4;
  addText(btn, "Открыть бота", weightFont(12, "semibold"), accent, { lines: 1 });
  addSymbol(btn, "chevron.right", 9, accent);
}

function renderError(widget, family) {
  if (family === "accessoryInline") {
    addText(widget, "Нет данных", weightFont(13, "semibold"), Color.white(), { lines: 1 });
    return;
  }
  if (family === "accessoryCircular" || family === "accessoryRectangular") {
    widget.addAccessoryWidgetBackground = true;
    addText(widget, "Нет данных", weightFont(12, "semibold"), Color.white(), { lines: 1 });
    return;
  }
  widget.backgroundColor = new Color("#11151C");
  widget.setPadding(16, 16, 16, 16);
  const col = widget.addStack();
  col.layoutVertically();
  col.spacing = 6;
  addSymbol(col, "exclamationmark.triangle.fill", 18, new Color("#FFB454"));
  addText(col, "Нет данных", weightFont(16, "semibold"), Color.white(), { lines: 1 });
  addText(col, "Проверь интернет или открой бота, чтобы обновить токен.", weightFont(11, "medium"), new Color("#99A4B4"), { lines: 3, scale: 0.85 });
}

function nextRefreshDate(data) {
  const offMin = typeof data.utcOffsetMinutes === "number" ? data.utcOffsetMinutes : 180;
  const nowMs = Date.now();
  const today = keyFromMs(nowMs, offMin);
  const p = parseKey(today);
  const candidates = [Date.UTC(p.y, p.m - 1, p.d + 1) - offMin * 60000];
  const day = (data.days || []).find(function (d) { return d.date === today; });
  if (day && day.lessons) {
    for (let i = 0; i < day.lessons.length; i++) {
      candidates.push(msOf(today, day.lessons[i].start, offMin));
      candidates.push(msOf(today, day.lessons[i].end, offMin));
    }
  }
  let best = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const t = candidates[i];
    if (t > nowMs + 5000 && t < best) best = t;
  }
  return new Date(best === Infinity ? nowMs + 60 * 60 * 1000 : best);
}

async function main() {
  const data = await loadData();
  const family = familyOf();
  const widget = new ListWidget();
  widget.url = data.botUrl || BOT_URL;

  try {
    if (data.status === "expired" || data.status === "invalid") {
      renderExpired(widget, family, data);
    } else if (data.status === "error" || data.status === "no_group" || data.status === "rate_limited") {
      renderError(widget, family);
    } else if (family === "accessoryInline" || family === "accessoryCircular" || family === "accessoryRectangular") {
      const ctx = buildContext(data);
      if (family === "accessoryInline") renderAccessoryInline(widget, ctx);
      else if (family === "accessoryCircular") renderAccessoryCircular(widget, ctx);
      else renderAccessoryRectangular(widget, ctx);
    } else {
      const ctx = buildContext(data);
      setBackground(widget, ctx);
      if (family === "small") renderSmall(widget, ctx);
      else if (family === "medium") renderMedium(widget, ctx);
      else renderLarge(widget, ctx);
    }
    widget.refreshAfterDate = nextRefreshDate(data);
  } catch (e) {
    renderError(widget, family);
  }

  Script.setWidget(widget);
  Script.end();
}

await main();
