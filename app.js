/*
 * 종강 D-day 식물 위젯
 * - URL 파라미터가 있으면 위젯, 없으면 링크 생성 페이지
 * - 설정은 URL 파라미터로만 받습니다 (localStorage·쿠키 사용 안 함)
 */
(function () {
  'use strict';
  var global = window;

  var DEFAULTS = { start: '2026-09-01', end: '2026-12-21', theme: 'light', size: 'auto' };
  var THEMES = ['light', 'dark', 'transparent'];
  var SIZES = ['auto', 'wide', 'square', 'mini', 'full'];
  var WIDGET_KEYS = ['start', 'end', 'next', 'school', 'custom', 'theme', 'size', 'debugWeek', 'debugRain'];
  var DAY_MS = 86400000;
  var BAR_CELLS = 16;
  var BLOOM_DAYS = 1;     // 종강 당일만 만개, 다음 날부터 방학 모드
  var VACATION_WEEK = 18; // 미리보기용 debugWeek 값

  /* ---------- 날짜 (모두 '일 번호' 정수로 다룸) ---------- */

  function parseDay(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d);
    var check = new Date(t);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
    return t / DAY_MS;
  }

  function formatDay(n) {
    return new Date(n * DAY_MS).toISOString().slice(0, 10);
  }

  function koreanDate(n) {
    var d = new Date(n * DAY_MS);
    return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일';
  }

  // 한국 시간 기준 오늘
  function todayKST() {
    var parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date())
      .forEach(function (p) { parts[p.type] = p.value; });
    return parseDay(parts.year + '-' + parts.month + '-' + parts.day);
  }

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function monthOf(n) { return new Date(n * DAY_MS).getUTCMonth() + 1; }

  /* ---------- 학사일정 ---------- */

  function schoolEvents(school) {
    var data = school && global.JonggangSchedule && global.JonggangSchedule[school];
    if (!data) return [];
    return data.events.map(function (e) {
      var a = parseDay(e[0]);
      return { start: a, end: e[1] ? parseDay(e[1]) : a, title: e[2], opening: !!e[3] };
    });
  }

  function upcomingEvents(school, today, n) {
    return schoolEvents(school)
      .filter(function (e) { return e.start > today; })
      .sort(function (x, y) { return x.start - y.start; })
      .slice(0, n);
  }

  // 지금 진행 중인 일정 (예: 계절학기, 수강신청 기간)
  function ongoingEvent(school, today) {
    return schoolEvents(school)
      .filter(function (e) { return e.start <= today && today <= e.end && e.end > e.start; })
      .sort(function (x, y) { return x.end - y.end; })[0] || null;
  }

  // 다음 개강일 추정: 학교 일정이 있으면 그 개강일, 없으면 겨울방학 3월 2일 / 여름방학 9월 1일
  function estimateNext(end, school) {
    var opening = schoolEvents(school).filter(function (e) { return e.opening && e.start > end + BLOOM_DAYS; })
      .sort(function (x, y) { return x.start - y.start; })[0];
    if (opening) return opening.start;
    var d = new Date(end * DAY_MS);
    var y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    var guess;
    if (m >= 10) guess = Date.UTC(y + 1, 2, 2) / DAY_MS;
    else if (m <= 3) guess = Date.UTC(y, 2, 2) / DAY_MS;
    else guess = Date.UTC(y, 8, 1) / DAY_MS;
    return guess > end + BLOOM_DAYS ? guess : end + 60;
  }

  // 종강 달로 계절 판단 (10~3월 종강 → 겨울방학)
  function seasonOf(end) {
    var m = monthOf(end);
    return m >= 10 || m <= 3 ? 'winter' : 'summer';
  }

  /* ---------- 설정 ---------- */

  var DEFAULT_SCHOOL = 'inu';

  // 학사일정에서 오늘 기준 학기 고르기: 가장 최근에 개강한 학기 (방학이면 직전 학기)
  function autoSemester(school, today) {
    var data = global.JonggangSchedule && global.JonggangSchedule[school];
    if (!data || !data.semesters) return null;
    var list = data.semesters.map(function (x) {
      return { start: parseDay(x[0]), end: parseDay(x[1]), name: x[2] };
    }).sort(function (a, b) { return a.start - b.start; });
    var i = 0;
    for (var k = 0; k < list.length; k++) if (list[k].start <= today) i = k;
    var sem = list[i];
    sem.next = list[i + 1] ? list[i + 1].start : null;
    return sem;
  }

  function readConfig(search) {
    var p = new URLSearchParams(search);
    var start = parseDay(p.get('start'));
    var end = parseDay(p.get('end'));
    var school, next, semName = '';
    // 학기 날짜는 항상 학사일정에서 자동으로. 예전 링크의 start/end는 무시해서
    // 이미 노션에 붙여 둔 링크도 새 링크처럼 학기가 바뀌면 알아서 넘어감.
    // (학사일정에 없는 학교용 수동 날짜가 필요하면 custom=1을 붙임)
    var auto = !p.has('custom') || start === null || end === null || end <= start;
    if (auto) {
      school = DEFAULT_SCHOOL;
      var sem = autoSemester(school, todayKST());
      if (sem) {
        start = sem.start; end = sem.end; next = sem.next; semName = sem.name;
      } else {
        start = parseDay(DEFAULTS.start); end = parseDay(DEFAULTS.end); next = null;
      }
    } else {
      school = p.get('school') === 'inu' ? 'inu' : '';
      next = parseDay(p.get('next'));
    }
    if (next === null || next <= end) next = estimateNext(end, school);
    var theme = THEMES.indexOf(p.get('theme')) >= 0 ? p.get('theme') : DEFAULTS.theme;
    var size = SIZES.indexOf(p.get('size')) >= 0 ? p.get('size') : DEFAULTS.size;
    var debugWeek = null;
    if (p.has('debugWeek')) {
      var w = parseInt(p.get('debugWeek'), 10);
      if (isFinite(w)) debugWeek = clamp(w, 0, VACATION_WEEK);
    }
    var debugRain = p.get('debugRain') === '1';
    return { auto: auto, semName: semName, start: start, end: end, next: next, school: school, theme: theme, size: size, debugWeek: debugWeek, debugRain: debugRain };
  }

  function buildQuery(cfg) {
    if (cfg.auto) {
      var a = 'theme=' + cfg.theme + '&size=' + cfg.size;
      if (cfg.debugWeek !== null && cfg.debugWeek !== undefined) a += '&debugWeek=' + cfg.debugWeek;
      if (cfg.debugRain) a += '&debugRain=1';
      return a;
    }
    var q = 'custom=1&start=' + formatDay(cfg.start) + '&end=' + formatDay(cfg.end) +
      (cfg.next ? '&next=' + formatDay(cfg.next) : '') + (cfg.school ? '&school=' + cfg.school : '') + '&theme=' + cfg.theme + '&size=' + cfg.size;
    if (cfg.debugWeek !== null && cfg.debugWeek !== undefined) q += '&debugWeek=' + cfg.debugWeek;
    if (cfg.debugRain) q += '&debugRain=1';
    return q;
  }

  /* ---------- 상태 계산 ---------- */

  function computeState(cfg, today) {
    var totalWeeks = Math.max(1, Math.ceil((cfg.end - cfg.start) / 7));
    var s = { totalWeeks: totalWeeks, start: cfg.start, end: cfg.end, next: cfg.next, season: seasonOf(cfg.end) };
    var vacStart = cfg.end + BLOOM_DAYS;
    s.school = cfg.school;

    if (cfg.debugWeek !== null) {
      // 미리보기: 해당 주차의 첫날로 가정
      var w = cfg.debugWeek;
      if (w === 0) today = cfg.start - 5;
      // 방학 미리보기: 지금이 종강 뒤면 진짜 오늘 날짜로, 아니면 방학 한가운데로 가정
      else if (w >= VACATION_WEEK) { if (today < cfg.end || today >= cfg.next) today = cfg.end + Math.floor((cfg.next - cfg.end) / 2); }
      else if (w === 17) today = cfg.end;
      else today = Math.min(cfg.start + Math.round((w - 1) * totalWeeks / 16) * 7, cfg.end - 1);
    }

    if (today < cfg.start) {
      s.phase = 'before';
      s.stage = 'before';
      s.dStart = cfg.start - today;
      s.progress = 0;
      return s;
    }
    s.today = today;
    var forceVacation = cfg.debugWeek !== null && cfg.debugWeek >= VACATION_WEEK;
    if ((today >= vacStart || (forceVacation && today >= cfg.end)) && cfg.next > cfg.end) {
      s.phase = 'vacation';
      s.stage = 'vacation';
      s.vacDay = today - cfg.end;
      s.dNext = Math.max(0, cfg.next - today);
      s.vacRatio = clamp((today - cfg.end) / (cfg.next - cfg.end), 0, 1);
      s.progress = clamp(Math.ceil(s.vacRatio * BAR_CELLS), 1, BAR_CELLS);
      return s;
    }
    if (today >= cfg.end) {
      s.phase = 'bloom';
      s.stage = 'bloom';
      s.week = totalWeeks;
      s.afterDays = today - cfg.end;
      s.progress = BAR_CELLS;
      return s;
    }
    s.phase = 'growing';
    s.week = Math.min(totalWeeks, Math.floor((today - cfg.start) / 7) + 1);
    // 학기 길이가 16주가 아니어도 16단계에 비례해서 맞춤
    s.stage = cfg.debugWeek !== null ? clamp(cfg.debugWeek, 1, 16) : clamp(Math.ceil(s.week * 16 / totalWeeks), 1, 16);
    s.dday = cfg.end - today;
    s.progress = s.stage;
    return s;
  }

  /* ---------- 문구 ---------- */

  var STAGE_TEXT = {
    before: { emoji: '🌰', bubble: '개강을 기다리는 중 ✉️', tip: '아직 개강 전이에요. 씨앗 봉투를 챙겨 두었어요.' },
    1: { emoji: '🌰', bubble: '흙 속에서 쿨쿨 💤', tip: '씨앗을 심었어요. 매주 한 단계씩 자라요.' },
    sprout: { emoji: '🌱', bubble: '새싹이 돋았어요 🌱', tip: '작은 새싹이 매주 조금씩 커지고 있어요.' },
    leaves: { emoji: '🌱', bubble: '오늘도 버티는 중 ☀️', tip: '잎이 하나둘 늘어나고 있어요. 이 페이스 좋아요!' },
    8: { emoji: '🌱', bubble: '중간고사… 힘내자 💦', tip: '시험 기간엔 식물도 조금 지쳐요. 물 한 잔 마시고 힘내요.' },
    grow: { emoji: '🌿', bubble: '다시 쑥쑥 자라는 중 🌿', tip: '중간고사를 지나 다시 생기를 찾았어요.' },
    bud: { emoji: '🌷', bubble: '거의 다 왔어! 🌷', tip: '꽃봉오리가 맺혔어요. 종강이 가까워요.' },
    15: { emoji: '🌷', bubble: '기말고사… 떨려요 😣', tip: '조금만 더 버티면 꽃이 피어요. 마지막 스퍼트!' },
    16: { emoji: '🌷', bubble: '곧 꽃이 필 것 같아요 ✨', tip: '마지막 주예요. 꽃잎이 살짝 벌어지고 있어요.' },
    bloom: { emoji: '🌸', bubble: '종강 축하해요! 🌸', tip: '한 학기 동안 정말 수고했어요. 푹 쉬어요!' }
  };

  function stageText(stage) {
    if (STAGE_TEXT[stage]) return STAGE_TEXT[stage];
    if (stage <= 4) return STAGE_TEXT.sprout;
    if (stage <= 7) return STAGE_TEXT.leaves;
    if (stage <= 11) return STAGE_TEXT.grow;
    return STAGE_TEXT.bud;
  }

  var VACATION_TEXT = {
    winter: [
      { bubble: '이불 밖은 위험해 🛌', tip: '겨울방학 시작! 이번 주는 푹 자도 괜찮아요.' },
      { bubble: '귤 까먹는 중 🍊', tip: '따뜻한 데서 귤 까먹으며 충전 중이에요.' },
      { bubble: '눈사람 만들러 갈래? ⛄', tip: '씨앗이 다음 학기를 위해 몰래 힘을 모으고 있어요.' },
      { bubble: '새 학기 준비 슬슬 🎒', tip: '방학이 반 넘게 지났어요. 수강신청 일정도 한번 확인해 둬요.' }
    ],
    summer: [
      { bubble: '선풍기 앞이 최고 🌀', tip: '여름방학 시작! 이번 주는 푹 쉬어도 괜찮아요.' },
      { bubble: '수박 먹는 중 🍉', tip: '시원한 데서 수박 먹으며 충전 중이에요.' },
      { bubble: '바다 가고 싶다 🏖️', tip: '씨앗이 다음 학기를 위해 몰래 힘을 모으고 있어요.' },
      { bubble: '새 학기 준비 슬슬 🎒', tip: '방학이 반 넘게 지났어요. 수강신청 일정도 한번 확인해 둬요.' }
    ],
    soon: { bubble: '개강… 벌써? 😳', tip: '곧 개강이에요. 씨앗을 다시 심을 준비를 해요.' },
    today: { bubble: '오늘 개강! 🌱', tip: '새 학기 링크를 만들어 씨앗을 다시 심어 주세요.' }
  };

  function vacationTexts(s) {
    var name = s.season === 'winter' ? '겨울방학' : '여름방학';
    var t = s.dNext === 0 ? VACATION_TEXT.today
      : s.dNext <= 14 ? VACATION_TEXT.soon
      : VACATION_TEXT[s.season][Math.min(3, Math.floor(s.vacRatio * 4))];
    var dLabel = s.dNext === 0 ? '개강!' : 'D-' + s.dNext;
    return {
      emoji: s.season === 'winter' ? '⛄' : '🏖️',
      bubble: t.bubble,
      tip: t.tip,
      exam: null,
      label: '개강까지',
      big: dLabel,
      title: (s.season === 'winter' ? '❄️ ' : '☀️ ') + '개강 ' + dLabel,
      pill: name + ' ' + s.vacDay + '일째',
      compact: '개강 ' + dLabel + ' · ' + name,
      mini: '개강 ' + dLabel + ' · ' + name,
      percent: '방학 ' + Math.round(s.vacRatio * 100) + '% 지남'
    };
  }

  function examOf(s) {
    if (s.stage === 8) return { cls: 'mid', text: '중간고사' };
    if (s.stage === 15) return { cls: 'final', text: '기말고사' };
    return null;
  }

  function texts(s) {
    if (s.phase === 'vacation') return vacationTexts(s);
    var t = stageText(s.stage);
    var o = { emoji: t.emoji, bubble: t.bubble, tip: t.tip, exam: examOf(s) };
    if (s.phase === 'before') {
      o.label = '개강까지';
      o.big = 'D-' + s.dStart;
      o.title = '개강까지 D-' + s.dStart;
      o.pill = '개강 준비 중';
      o.compact = '개강 D-' + s.dStart;
      o.mini = '개강 D-' + s.dStart;
      o.percent = '0% 진행';
    } else if (s.phase === 'bloom') {
      o.label = s.afterDays === 0 ? '오늘 종강!' : '종강 +' + s.afterDays + '일';
      o.big = '종강!';
      o.title = '🎉 종강!';
      o.pill = s.totalWeeks + '주 완주';
      o.compact = '종강 축하해요! 🎉';
      o.mini = '종강 축하해요!';
      o.percent = '100% 완주';
    } else {
      o.label = '종강까지';
      o.big = 'D-' + s.dday;
      o.title = '종강까지 D-' + s.dday;
      o.pill = s.week + '주차 / ' + s.totalWeeks + '주';
      o.compact = 'D-' + s.dday + ' · ' + s.week + '주차';
      o.mini = '종강 D-' + s.dday + ' · ' + s.week + '주차';
      var pct = Math.round((s.week - 1) / s.totalWeeks * 100);
      o.percent = pct + '% 진행';
    }
    return o;
  }

  /* ---------- 위젯 렌더 ---------- */

  function esc(str) {
    return String(str).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function barHTML(s, cls) {
    var h = '<div class="bar ' + (cls || '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="' + BAR_CELLS + '" aria-valuenow="' + s.progress + '">';
    for (var i = 1; i <= BAR_CELLS; i++) {
      var c = i < s.progress || (s.phase === 'bloom') ? 'done' : (i === s.progress ? 'now' : '');
      if ((i === 8 || i === 15) && s.phase !== 'vacation') c += ' exam';
      h += '<i class="' + c + '"></i>';
    }
    return h + '</div>';
  }

  function badgeHTML(exam, extra) {
    return exam ? '<span class="badge ' + exam.cls + ' ' + (extra || '') + '">' + exam.text + '</span>' : '';
  }

  function pillHTML(s, o) {
    var cls = s.phase === 'bloom' || s.phase === 'vacation' ? s.phase : (o.exam ? o.exam.cls : '');
    return '<span class="pill ' + cls + '">' + esc(o.pill) + '</span>';
  }

  function shortDate(n) {
    var d = new Date(n * DAY_MS);
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
  }

  // 방학 화면: 다가오는 학교 일정
  function scheduleHTML(s) {
    if (s.phase !== 'vacation' || !s.school) return '';
    var list = upcomingEvents(s.school, s.today, 3);
    if (!list.length) return '';
    var name = global.JonggangSchedule[s.school].name;
    return '<div class="sched"><div class="sched-title">다가오는 ' + esc(name) + ' 일정</div><ul>' +
      list.map(function (e) {
        var d = e.start - s.today;
        var chip = 'D-' + d;
        var date = shortDate(e.start) + (e.end !== e.start ? '~' + shortDate(e.end) : '');
        return '<li class="' + (e.opening ? 'is-open' : '') + '">' +
          '<span class="sched-date">' + date + '</span>' +
          '<span class="sched-name">' + esc(e.title) + '</span>' +
          '<span class="sched-d">' + chip + '</span></li>';
      }).join('') + '</ul></div>';
  }

  // 가로형: 가장 가까운 학교 일정 한 줄
  function nextEventHTML(s) {
    if (!s.school) return '';
    var e = upcomingEvents(s.school, s.today, 1)[0];
    if (!e) return '';
    var d = e.start - s.today;
    var date = shortDate(e.start) + (e.end !== e.start ? '~' + shortDate(e.end) : '');
    return '<div class="w-next"><span class="w-next-date">' + date + '</span>' +
      '<span class="w-next-name">' + esc(e.title) + '</span>' +
      '<span class="w-next-d">D-' + d + '</span></div>';
  }

  // 진행 중인 일정: 알약 옆 작은 표시 (예: "📚 동계 계절학기 ~1/13")
  function ongoingHTML(s, cls) {
    if (!s.school) return '';
    var e = ongoingEvent(s.school, s.today);
    if (!e) return '';
    return '<span class="ongoing ' + (cls || '') + '" title="진행 중">' +
      '<i class="ongoing-dot" aria-hidden="true"></i>' + esc(e.title) + ' <span class="ongoing-end">~' + shortDate(e.end) + '</span></span>';
  }

  function plantHTML(s, o, cls) {
    return '<div class="plant ' + (cls || '') + '">' + JonggangPlant.render(s.stage, o.bubble, { season: s.season }) + '</div>';
  }

  var RENDERERS = {
    wide: function (s, o) {
      return '<div class="w-plant">' + plantHTML(s, o) + '</div>' +
        '<div class="w-info">' +
        '<div class="label">' + esc(o.label) + badgeHTML(o.exam) + '</div>' +
        '<div class="big' + (s.phase === 'bloom' ? ' is-bloom' : '') + '">' + esc(o.big) + '</div>' +
        '<div class="w-meta">' + pillHTML(s, o) + (ongoingHTML(s) || '<span class="percent">' + esc(o.percent) + '</span>') + '</div>' +
        barHTML(s) +
        nextEventHTML(s) +
        '</div>';
    },
    square: function (s, o) {
      return plantHTML(s, o, 's-plant') + badgeHTML(o.exam, 'corner') +
        '<div class="s-line">' + (s.phase === 'bloom' ? esc(o.compact) : '<b>' + esc(o.compact.split(' · ')[0]) + '</b>' +
        (o.compact.indexOf(' · ') > 0 ? ' · ' + esc(o.compact.split(' · ')[1]) : '')) + '</div>';
    },
    mini: function (s, o) {
      return '<div class="m-line"><span class="m-emoji" aria-hidden="true">' + o.emoji + '</span>' +
        '<span class="m-text">' + esc(o.mini) + '</span>' + badgeHTML(o.exam) + '</div>' + barHTML(s, 'm-bar');
    },
    full: function (s, o, cfg) {
      var editHref = '?edit=1&' + buildQuery({ auto: cfg.auto, start: cfg.start, end: cfg.end, next: cfg.next, school: cfg.school, theme: cfg.theme, size: cfg.size, debugWeek: null });
      return '<header class="f-head"><span>종강 D-day 식물 키우기</span>' +
        '<a class="f-gear" href="' + editHref + '" target="_top" aria-label="설정 바꾸기">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg></a></header>' +
        '<h1 class="f-title">' + esc(o.title) + '</h1>' +
        '<div class="f-pill">' + pillHTML(s, o) + ongoingHTML(s) + '</div>' +
        '<div class="bubble">' + esc(o.bubble) + '</div>' +
        '<div class="f-plant">' + plantHTML(s, o) + '</div>' +
        '<div class="f-bottom">' + barHTML(s) +
        (s.phase === 'vacation'
          ? '<div class="f-range"><span>' + koreanDate(s.end) + ' 종강</span><span class="arrow">→</span><span>' + koreanDate(s.next) + ' 개강</span></div>'
          : '<div class="f-range"><span>' + koreanDate(s.start) + ' 개강</span><span class="arrow">→</span><span>' + koreanDate(s.end) + ' 종강</span></div>') +
        scheduleHTML(s) +
        '<div class="tip ' + (o.exam ? 'tip-exam' : s.phase === 'vacation' ? 'tip-vacation' : '') + '"><span aria-hidden="true">' +
        (o.exam ? '⏰' : s.phase === 'vacation' ? (s.season === 'winter' ? '❄️' : '☀️') : '🌿') + '</span>' + esc(o.tip) + '</div>' +
        '</div>';
    }
  };

  // 박스 크기에 맞는 레이아웃 고르기
  function pickMode(size) {
    if (size !== 'auto') return size;
    var w = document.documentElement.clientWidth || window.innerWidth;
    var h = document.documentElement.clientHeight || window.innerHeight;
    if (h <= 72 || w < 140) return 'mini';
    if (h >= 380 && w >= 260 && w / h < 1.3) return 'full';
    if (w / h >= 1.45) return 'wide';
    return 'square';
  }

  function initWidget() {
    var root = document.getElementById('widget');
    var cfg = readConfig(location.search);
    var last = '';

    root.setAttribute('data-theme', cfg.theme);
    document.documentElement.setAttribute('data-theme', cfg.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', cfg.theme === 'dark' ? '#191919' : '#F8F4EC');

    function render() {
      if (cfg.auto) cfg = readConfig(location.search); // 학기가 바뀌면 자동으로 다음 학기로
      var s = computeState(cfg, todayKST());
      var mode = pickMode(cfg.size);
      var key = mode + '|' + s.stage + '|' + (s.dday || s.dStart || s.afterDays || s.vacDay) + '|' + s.week;
      if (key === last) return;
      last = key;
      var o = texts(s);
      root.setAttribute('data-mode', mode);
      root.setAttribute('data-phase', s.phase);
      root.setAttribute('data-season', s.season);
      root.toggleAttribute('data-has-next', !!s.school);
      root.innerHTML = RENDERERS[mode](s, o, cfg);
      root.setAttribute('aria-label', o.mini + (o.exam ? ' · ' + o.exam.text : ''));
      document.title = o.mini + ' · 종강 식물';
    }

    render();
    if ('ResizeObserver' in window) new ResizeObserver(render).observe(document.documentElement);
    window.addEventListener('resize', render);
    // 자정이 지나면 자동으로 다음 날로
    setInterval(render, 60 * 1000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) render(); });

    // 매 정각 1분 동안 물 주기 (비)
    var rainTimer = null;
    function updateRain() {
      var now = new Date();
      var raining = cfg.debugRain || now.getMinutes() === 0;
      if (raining) root.setAttribute('data-rain', '');
      else root.removeAttribute('data-rain');
      if (cfg.debugRain) return;
      var sec = now.getSeconds() + now.getMilliseconds() / 1000;
      var wait = raining ? 60 - sec : (60 - now.getMinutes()) * 60 - sec;
      clearTimeout(rainTimer);
      rainTimer = setTimeout(updateRain, wait * 1000 + 50);
    }
    updateRain();
    document.addEventListener('visibilitychange', function () { if (!document.hidden) updateRain(); });
  }

  /* ---------- 링크 생성 페이지 ---------- */

  function initGenerator() {
    var $ = function (id) { return document.getElementById(id); };
    var cfg = readConfig(location.search);
    var weekEl = $('f-week');
    var linkEl = $('f-link');
    var stage = $('stage');
    var copyBtn = $('copy-btn');
    var copyLabel = copyBtn.textContent;

    // 사용자 링크는 항상 학사일정 자동 모드
    cfg = readConfig('');
    setRadio('theme', cfg.theme);
    setRadio('size', cfg.size === 'full' ? 'auto' : cfg.size);
    setRadio('pagebg', cfg.theme === 'dark' ? 'dark' : 'light');

    var opts = '<option value="">오늘 기준</option><option value="0">개강 전 (씨앗 봉투)</option>';
    for (var i = 1; i <= 16; i++) {
      opts += '<option value="' + i + '">' + i + '주차' + (i === 8 ? ' · 중간고사' : i === 15 ? ' · 기말고사' : '') + '</option>';
    }
    weekEl.innerHTML = opts + '<option value="17">종강 (만개)</option><option value="' + VACATION_WEEK + '">방학</option>';

    if (location.protocol === 'file:') $('local-warn').hidden = false;

    function setRadio(name, value) {
      var el = document.querySelector('input[name="' + name + '"][value="' + value + '"]');
      if (el) el.checked = true;
    }
    function getRadio(name) {
      var el = document.querySelector('input[name="' + name + '"]:checked');
      return el ? el.value : '';
    }

    var timer = null;
    function update() {
      var c = { auto: true, start: cfg.start, end: cfg.end, next: cfg.next, school: cfg.school, theme: getRadio('theme'), size: getRadio('size'), debugWeek: null };
      var base = location.href.split(/[?#]/)[0];
      linkEl.value = base + '?' + buildQuery(c);

      $('f-summary').textContent = '🏫 인천대 학사일정 기준으로 자동 설정돼요 · ' + (cfg.semName ? cfg.semName + ' ' : '') +
        koreanDate(cfg.start) + ' 개강 → ' + koreanDate(cfg.end) + ' 종강 · 다음 개강 ' + koreanDate(cfg.next);

      stage.setAttribute('data-page', getRadio('pagebg'));
      stage.setAttribute('data-size', c.size);

      // 미리보기만 debugWeek 적용
      c.debugWeek = weekEl.value === '' ? null : +weekEl.value;
      c.debugRain = $('f-rain').checked;
      var src = '?' + buildQuery(c);
      clearTimeout(timer);
      timer = setTimeout(function () {
        Array.prototype.forEach.call(stage.querySelectorAll('iframe'), function (f) {
          if (f.getAttribute('src') !== src) f.setAttribute('src', src);
        });
      }, 120);
    }

    $('generator').addEventListener('input', update);
    $('generator').addEventListener('change', update);

    copyBtn.addEventListener('click', function () {
      var text = linkEl.value;
      var done = function () {
        copyBtn.textContent = '복사했어요! 노션에 붙여넣으세요';
        copyBtn.classList.add('copied');
        setTimeout(function () { copyBtn.textContent = copyLabel; copyBtn.classList.remove('copied'); }, 2000);
      };
      var fallback = function () {
        linkEl.focus();
        linkEl.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* 수동 복사 */ }
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        fallback();
      }
    });

    update();
  }

  /* ---------- 시작 ---------- */

  var params = new URLSearchParams(location.search);
  var isWidget = !params.has('edit') && WIDGET_KEYS.some(function (k) { return params.has(k); });
  document.documentElement.className = isWidget ? 'is-widget' : 'is-generator';
  if (isWidget) initWidget();
  else initGenerator();
})();
