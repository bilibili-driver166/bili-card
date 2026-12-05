'use strict';

/* ============================================================
   BILI CARD · 前端逻辑
   原生 JS，无依赖
   ============================================================ */

const STORAGE_KEY = 'bili-card-state-v1';
const API_BASE = String(window.BILI_API_BASE || '').replace(/\/+$/, '');

const RARITY = {
  N: { name: '普通', color: '#8b93a7', rank: 0, label: '路人甲' },
  R: { name: '稀有', color: '#5eead4', rank: 1, label: '有点东西' },
  SR: { name: '超稀有', color: '#a78bfa', rank: 2, label: '小有名气' },
  SSR: { name: '传说', color: '#ffd166', rank: 3, label: '万里挑一' },
  UR: { name: '神话', color: '#ff7ab6', rank: 4, label: '命运级相遇' },
};

const STAT_LABELS = {
  fans: '粉丝',
  posts: '投稿',
  following: '关注',
  likes: '获赞',
  views: '总播放',
  max: '最高播放',
};

const STAT_KEYS = ['fans', 'posts', 'following', 'likes', 'views', 'max'];

const PACKS = {
  standard: {
    name: '标准卡包',
    desc: '全站随机，实时抓取',
    limit: 0,
  },
  newbie: {
    name: '萌新卡包',
    desc: '粉丝 < 1000、投稿 ≤ 5',
    limit: 0,
  },
  famous: {
    name: '知名 UP 主卡包',
    desc: '粉丝 ≥ 10 万 · 1 次/小时',
    limit: 1,
    unlockLevel: 3,
    unlockAchievements: ['ten', 'collect10'],
    unlockText: 'Lv.3 / 十人图鉴',
  },
  legend: {
    name: '传说卡包',
    desc: '只出 SSR / UR · 1 次/小时',
    limit: 1,
    unlockLevel: 5,
    unlockAchievements: ['ssr', 'ur'],
    unlockText: 'Lv.5 / 金色传说',
  },
};
const PACK_IDS = Object.keys(PACKS);

const ACHIEVEMENTS = [
  { id: 'first', icon: '✦', name: '第一次相遇', desc: '完成第一次抽卡', test: (s) => s.draws >= 1, progress: (s) => `${Math.min(s.draws, 1)}/1` },
  { id: 'ten', icon: '✧', name: '十连的勇气', desc: '完成一次十连', test: (s) => s.tenPulls >= 1, progress: (s) => `${Math.min(s.tenPulls, 1)}/1` },
  { id: 'collect10', icon: '▦', name: '十人图鉴', desc: '收集 10 位不同用户', test: (s) => s.collection.length >= 10, progress: (s) => `${Math.min(s.collection.length, 10)}/10` },
  { id: 'collect30', icon: '▩', name: '三十种人生', desc: '收集 30 位不同用户', test: (s) => s.collection.length >= 30, progress: (s) => `${Math.min(s.collection.length, 30)}/30` },
  { id: 'r', icon: '◇', name: '初见锋芒', desc: '抽到一张 R 卡', test: (s) => (s.rarityCounts.R || 0) >= 1, progress: (s) => `${Math.min(s.rarityCounts.R || 0, 1)}/1` },
  { id: 'sr', icon: '◈', name: '紫色闪电', desc: '抽到一张 SR 卡', test: (s) => (s.rarityCounts.SR || 0) >= 1, progress: (s) => `${Math.min(s.rarityCounts.SR || 0, 1)}/1` },
  { id: 'ssr', icon: '✺', name: '金色传说', desc: '抽到一张 SSR 卡', test: (s) => (s.rarityCounts.SSR || 0) >= 1, progress: (s) => `${Math.min(s.rarityCounts.SSR || 0, 1)}/1` },
  { id: 'ur', icon: '✵', name: '十四亿分之一', desc: '抽到一张 UR 卡', test: (s) => (s.rarityCounts.UR || 0) >= 1, progress: (s) => `${Math.min(s.rarityCounts.UR || 0, 1)}/1` },
  { id: 'sixteen', icon: '⬡', name: '新世界来客', desc: '抽到一位 16 位 UID 用户', test: (s) => s.pulled16 >= 1, progress: (s) => `${Math.min(s.pulled16, 1)}/1` },
  { id: 'draw50', icon: '∞', name: '停不下来', desc: '累计抽卡 50 次', test: (s) => s.draws >= 50, progress: (s) => `${Math.min(s.draws, 50)}/50` },
];

const QUOTES = [
  ['每一个 UID，都是一个人。', '在十几亿分之一的坐标里，遇见一个陌生人。'],
  ['数据是冷的，人不是。', '粉丝、播放、获赞，只是他留在互联网上的影子。'],
  ['有的人有 1000 万粉丝。', '有的人只有 1 个粉丝，和 0 个投稿。'],
  ['你抽到的不是卡。', '是某个人在 2026 年的一个切面。'],
];

const state = {
  busy: false,
  collection: [],
  stats: {
    draws: 0,
    tenPulls: 0,
    pulled16: 0,
    rarityCounts: { N: 0, R: 0, SR: 0, SSR: 0, UR: 0 },
    best: 'N',
    achievements: [],
  },
  player: {
    level: 1,
    xp: 0,
    points: 0,
    totalDraws: 0,
    pity: 0,
  },
  filter: 'ALL',
  sound: true,
  autoFlip: false,
  pack: 'standard',
  packUsage: { hour: '', counts: {} },
  packTickets: { famous: 0, legend: 0 },
  packHour: { key: '', grants: {} },
  currentCards: [],
};

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ */
/* 工具                                                               */
/* ------------------------------------------------------------------ */

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fmt(value) {
  const n = Number(value) || 0;
  if (n >= 100_000_000) {
    const v = n / 100_000_000;
    return `${v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, '')}亿`;
  }
  if (n >= 10_000) {
    const v = n / 10_000;
    return `${v >= 10 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, '')}万`;
  }
  return n.toLocaleString('zh-CN');
}

function fmtExact(value) {
  return (Number(value) || 0).toLocaleString('zh-CN');
}

function safeFace(url) {
  const text = String(url || '').trim();
  if (!text) return '';
  const https = text.startsWith('//') ? `https:${text}` : text.replace(/^http:/, 'https:');
  if (!https.startsWith('https://')) return '';
  if (!/hdslb\.com|bilibili\.com/.test(https)) return '';
  return https;
}

function initialOf(card) {
  const name = String(card.name || '?').trim();
  if (!name || name.startsWith('UID ')) return '?';
  return name.slice(0, 1).toUpperCase();
}

function rarityOf(card) {
  return RARITY[card.rarity] ? card.rarity : 'N';
}

const POINTS_BY_RARITY = { N: 1, R: 2, SR: 3, SSR: 4, UR: 5 };

function playerNeed(level) {
  return 20 + (Math.max(1, Number(level) || 1) - 1) * 10;
}

function addPlayerProgress(cards) {
  const player = state.player;
  let gained = 0;
  for (const card of cards) {
    gained += POINTS_BY_RARITY[rarityOf(card)] || 1;
  }

  player.points = (Number(player.points) || 0) + gained;
  player.totalDraws = (Number(player.totalDraws) || 0) + cards.length;
  player.xp = (Number(player.xp) || 0) + gained;

  let levelUps = 0;
  while (player.xp >= playerNeed(player.level) && levelUps < 100) {
    player.xp -= playerNeed(player.level);
    player.level += 1;
    levelUps += 1;
  }

  return { gained, levelUps };
}

function addPackTicket(packId, count = 1) {
  state.packTickets = normalizePackTickets(state.packTickets);
  state.packTickets[packId] = (Number(state.packTickets[packId]) || 0) + count;
}

function rollLevelPackTickets(levelUps) {
  const messages = [];
  for (let i = 0; i < levelUps; i++) {
    if (state.player.level >= 3 && Math.random() < 0.4) {
      addPackTicket('famous');
      messages.push('知名 UP 券 +1');
    }
    if (state.player.level >= 5 && Math.random() < 0.15) {
      addPackTicket('legend');
      messages.push('传说券 +1');
    }
  }
  return messages;
}

function rollAchievementPackTickets(newly) {
  const messages = [];
  for (const item of newly) {
    if (['ten', 'collect10', 'collect30'].includes(item.id) && Math.random() < 0.6) {
      addPackTicket('famous');
      messages.push('知名 UP 券 +1');
    }
    if (['ssr', 'ur'].includes(item.id) && Math.random() < 0.35) {
      addPackTicket('legend');
      messages.push('传说券 +1');
    }
  }
  return messages;
}

function renderPlayer() {
  const player = state.player;
  const need = playerNeed(player.level);
  const levelEl = $('playerLevel');
  if (!levelEl) return;
  levelEl.textContent = String(player.level);
  const mobileLevel = $('playerLevelMobile');
  if (mobileLevel) mobileLevel.textContent = String(player.level);
  $('playerXpFill').style.width = `${clamp((player.xp / need) * 100, 0, 100)}%`;
  $('playerXpText').textContent = `${player.xp} / ${need} XP`;
  $('playerPoints').textContent = `${fmtExact(player.points)} 点`;
  if ($('playerPity')) {
    const pity = Math.max(0, Math.min(99, Number(player.pity) || 0));
    $('playerPity').textContent = `${pity} / 100`;
    $('playerPity').classList.toggle('is-near', pity >= 90);
  }
  $('playerLevelNote').textContent = player.level >= 2
    ? `已升 ${player.level - 1} 级 · 概率暂未变化`
    : '每张卡按稀有度给经验';
}

function hourKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}`;
}

function normalizePackUsage(raw) {
  const key = hourKey();
  if (!raw || raw.hour !== key || !raw.counts || typeof raw.counts !== 'object') {
    return { hour: key, counts: {} };
  }
  return { hour: key, counts: { ...raw.counts } };
}

function normalizePackTickets(raw) {
  return {
    famous: Math.max(0, Math.floor(Number(raw && raw.famous) || 0)),
    legend: Math.max(0, Math.floor(Number(raw && raw.legend) || 0)),
  };
}

function normalizePackHour(raw) {
  if (!raw || raw.key !== hourKey() || !raw.grants || typeof raw.grants !== 'object') {
    return { key: hourKey(), grants: {} };
  }
  return { key: raw.key, grants: { ...raw.grants } };
}

function packLimit(packId) {
  return (PACKS[packId] && PACKS[packId].limit) || 0;
}

function isPackUnlocked(packId) {
  const pack = PACKS[packId];
  if (!pack) return false;
  if (!pack.unlockLevel && !(pack.unlockAchievements || []).length) return true;
  if (state.player.level >= (pack.unlockLevel || 999)) return true;
  const achievements = state.stats.achievements || [];
  return (pack.unlockAchievements || []).some((id) => achievements.includes(id));
}

function packUnlockText(packId) {
  return (PACKS[packId] && PACKS[packId].unlockText) || '未解锁';
}

function packTickets(packId) {
  state.packTickets = normalizePackTickets(state.packTickets);
  return Number(state.packTickets[packId]) || 0;
}

function packRemaining(packId) {
  const limit = packLimit(packId);
  if (!limit) return Infinity;
  state.packUsage = normalizePackUsage(state.packUsage);
  return Math.max(0, limit - (Number(state.packUsage.counts[packId]) || 0));
}

function bumpPackUsage(packId, count) {
  const limit = packLimit(packId);
  if (!limit) return;
  state.packUsage = normalizePackUsage(state.packUsage);
  state.packUsage.counts[packId] = (Number(state.packUsage.counts[packId]) || 0) + count;
  saveState();
}

function refreshHourlyPacks() {
  const key = hourKey();
  if (state.packHour && state.packHour.key === key) return;

  state.packHour = { key, grants: {} };
  state.packUsage = { hour: key, counts: {} };
  state.packTickets = normalizePackTickets(state.packTickets);

  const gained = [];
  if (Math.random() < 0.32) {
    state.packTickets.famous += 1;
    gained.push('知名 UP 券 +1');
  }
  if (Math.random() < 0.1) {
    state.packTickets.legend += 1;
    gained.push('传说券 +1');
  }

  saveState();
  if (gained.length) {
    setTimeout(() => toast(`本小时卡包补给：${gained.join(' / ')}`), 1200);
  }
}

function packRefreshWait() {
  return `${60 - new Date().getMinutes()} 分钟`;
}

function renderPackRefresh() {
  const el = $('packRefreshNote');
  if (!el) return;
  const now = new Date();
  const mins = 60 - now.getMinutes();
  const ticketTotal = packTickets('famous') + packTickets('legend');
  el.textContent = ticketTotal > 0
    ? `本小时免费次数 · ${mins} 分钟后刷新 · 另有 ${ticketTotal} 张券`
    : `本小时免费次数 · ${mins} 分钟后刷新`;
}

function renderPacks() {
  refreshHourlyPacks();
  for (const btn of document.querySelectorAll('.pack-option')) {
    const packId = btn.dataset.pack;
    if (!PACKS[packId]) continue;
    const pack = PACKS[packId];
    const unlocked = isPackUnlocked(packId);
    const left = packRemaining(packId);
    const tickets = packTickets(packId);
    const limited = packLimit(packId) > 0;
    btn.classList.toggle('is-active', packId === state.pack);
    btn.classList.toggle('is-empty', unlocked && limited && left <= 0 && tickets <= 0);
    btn.classList.toggle('is-locked', !unlocked);
    btn.setAttribute('aria-selected', String(packId === state.pack));
    btn.setAttribute('aria-disabled', String(!unlocked));
    const badge = btn.querySelector('em');
    const small = btn.querySelector('small');
    if (small) small.textContent = unlocked ? pack.desc : pack.unlockText;
    if (badge) {
      if (!unlocked) badge.textContent = packId === 'famous' ? 'Lv.3 锁' : 'Lv.5 锁';
      else if (tickets > 0) badge.textContent = `券 ${tickets}`;
      else if (limited) badge.textContent = left > 0 ? `剩 ${left}` : '已用完';
      else badge.textContent = '无限';
    }
  }

  const one = $('drawOne');
  const ten = $('drawTen');
  if (one) {
    const unlocked = isPackUnlocked(state.pack);
    const left = packRemaining(state.pack);
    one.disabled = !unlocked || (packLimit(state.pack) > 0 && left <= 0 && packTickets(state.pack) <= 0);
    one.title = !unlocked ? `解锁条件：${packUnlockText(state.pack)}` : (one.disabled ? '这个卡包本小时次数用完了' : '');
  }
  if (ten) {
    const unlocked = isPackUnlocked(state.pack);
    const left = packRemaining(state.pack);
    ten.disabled = !unlocked || (packLimit(state.pack) > 0 && left < 10);
    ten.title = !unlocked ? `解锁条件：${packUnlockText(state.pack)}` : (ten.disabled ? '这个卡包每小时次数不足 10 次，只能单抽' : '');
  }
  renderPackRefresh();
}

function selectPack(packId) {
  if (!PACKS[packId] || state.busy) return;
  if (!isPackUnlocked(packId)) {
    toast(`${PACKS[packId].name} 未解锁：${packUnlockText(packId)}`);
    return;
  }
  state.pack = packId;
  saveState();
  renderPacks();
  tone(520, 0.06, 'sine', 0.015);
}

function bestRarity(cards) {
  return cards.reduce((best, card) => {
    const rarity = rarityOf(card);
    return RARITY[rarity].rank > RARITY[best].rank ? rarity : best;
  }, 'N');
}

function rarityFromPower(power) {
  if (power >= 88) return 'UR';
  if (power >= 74) return 'SSR';
  if (power >= 55) return 'SR';
  if (power >= 34) return 'R';
  return 'N';
}

// 兼容旧存档：旧版本的 power 里包含 UID 位数加成，迁移时扣掉
function migrateCard(card) {
  if (!card || card.scoringVersion === 2) return card;
  const len = String(card.uid || '').length;
  const legacyBonus = len <= 4 ? 35 : len === 5 ? 26 : len === 6 ? 16 : len === 7 ? 8 : len === 8 ? 3 : len >= 16 ? 4 : 0;
  const power = Math.max(0, (Number(card.power) || 0) - legacyBonus);
  return {
    ...card,
    power: Math.round(power * 10) / 10,
    rarity: rarityFromPower(power),
    scoringVersion: 2,
  };
}

/* ------------------------------------------------------------------ */
/* 雷达图                                                             */
/* ------------------------------------------------------------------ */

function radarSvg(scores, size = 220, labels = false) {
  const keys = STAT_KEYS;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * (labels ? 0.31 : 0.34);
  const pointsFor = (ratioByKey) => keys.map((key, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    const ratio = clamp(ratioByKey(key), 0, 100) / 100;
    const x = cx + Math.cos(angle) * radius * ratio;
    const y = cy + Math.sin(angle) * radius * ratio;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');

  const grid = [0.25, 0.5, 0.75, 1].map((ratio) => {
    const points = keys.map((_, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI) / 3;
      return `${(cx + Math.cos(angle) * radius * ratio).toFixed(2)},${(cy + Math.sin(angle) * radius * ratio).toFixed(2)}`;
    }).join(' ');
    return `<polygon class="radar-grid-line" points="${points}" />`;
  }).join('');

  const axes = keys.map((_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    return `<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}" />`;
  }).join('');

  const shape = pointsFor((key) => scores[key] || 0);

  const dots = keys.map((key, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    const ratio = clamp(scores[key] || 0, 0, 100) / 100;
    const x = cx + Math.cos(angle) * radius * ratio;
    const y = cy + Math.sin(angle) * radius * ratio;
    return `<circle class="radar-dot" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${labels ? 2 : 1.5}" />`;
  }).join('');

  const text = labels ? keys.map((key, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 3;
    const x = cx + Math.cos(angle) * (radius + 18);
    const y = cy + Math.sin(angle) * (radius + 18);
    const anchor = Math.cos(angle) > 0.25 ? 'start' : Math.cos(angle) < -0.25 ? 'end' : 'middle';
    const dy = Math.sin(angle) > 0.5 ? 7 : Math.sin(angle) < -0.5 ? -3 : 3;
    return `<text class="radar-label" x="${x.toFixed(2)}" y="${(y + dy).toFixed(2)}" text-anchor="${anchor}">${STAT_LABELS[key]}</text>`;
  }).join('') : '';

  return `<svg class="radar" viewBox="0 0 ${size} ${size}" role="img" aria-label="六维雷达图">
    ${grid}${axes}
    <polygon class="radar-fill" points="${shape}" />
    <polyline class="radar-fill" points="${shape}" fill="none" />
    ${dots}${text}
  </svg>`;
}

/* ------------------------------------------------------------------ */
/* 卡片渲染                                                           */
/* ------------------------------------------------------------------ */

function cardHTML(card, options = {}) {
  const { compact = false, index = 0 } = options;
  const rarity = rarityOf(card);
  const face = safeFace(card.face);
  const name = esc(card.name || `UID ${card.uid}`);
  const sign = card.sign ? esc(card.sign) : '这个人很神秘，什么都没写。';
  const source = card.pity ? 'SSR/UR保底' : card.pack && PACKS[card.pack] ? `${PACKS[card.pack].name}` : card.fromPool ? '保底池' : card.cached ? '缓存' : '';
  const scores = card.scores || {};
  const metrics = [
    ['粉丝', fmt(card.fans)],
    ['投稿', fmt(card.posts)],
    ['获赞', fmt(card.likes)],
    ['总播放', `${card.viewsEstimated ? '≈' : ''}${fmt(card.views)}`],
  ];

  return `<article class="card rarity-${rarity} ${compact ? 'compact' : ''}" data-uid="${esc(card.uid)}" style="--rarity: var(--${rarity.toLowerCase()}); --i: ${index}" tabindex="0" role="button" aria-label="${name} · ${rarity}">
    <div class="card-inner">
      <span class="card-holo" aria-hidden="true"></span>
      <div class="card-top">
        <span class="card-serial">NO.${esc(card.serial || '000000')}</span>
        <span class="rarity-badge">${rarity}</span>
      </div>
      <div class="card-portrait">
        <span class="avatar-fallback">${esc(initialOf(card))}</span>
        ${face ? `<img src="${esc(face)}" alt="${name}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />` : ''}
        <span class="level-chip">LV ${Number(card.level) || 0}</span>
        <span class="card-scan" aria-hidden="true"></span>
      </div>
      <div class="card-name-row">
        <h3>${name}</h3>
        ${card.vip ? '<span class="vip-star">大会员</span>' : ''}
      </div>
      <p class="card-sign">${sign}</p>
      <div class="card-data">
        <div class="mini-radar">${radarSvg(scores, 92, false)}</div>
        <div class="card-metrics">
          ${metrics.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('')}
        </div>
      </div>
      <div class="card-footer">
        <span>UID ${esc(card.uid)}</span>
        ${source ? `<span class="card-source">${source}</span>` : ''}
        <b>战力 ${Number(card.power) || 0}</b>
      </div>
    </div>
  </article>`;
}

function avatarSmall(card) {
  const face = safeFace(card.face);
  return `<div class="recent-avatar">
    <span>${esc(initialOf(card))}</span>
    ${face ? `<img src="${esc(face)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />` : ''}
  </div>`;
}

/* ------------------------------------------------------------------ */
/* 存档                                                               */
/* ------------------------------------------------------------------ */

function defaultStats() {
  return {
    draws: 0,
    tenPulls: 0,
    pulled16: 0,
    rarityCounts: { N: 0, R: 0, SR: 0, SSR: 0, UR: 0 },
    best: 'N',
    achievements: [],
  };
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return;
    if (Array.isArray(raw.collection)) {
      state.collection = raw.collection.filter((card) => card && card.uid).map(migrateCard);
    }
    if (raw.stats && typeof raw.stats === 'object') {
      const defaults = defaultStats();
      state.stats = {
        ...defaults,
        ...raw.stats,
        rarityCounts: { ...defaults.rarityCounts, ...(raw.stats.rarityCounts || {}) },
        achievements: Array.isArray(raw.stats.achievements) ? raw.stats.achievements : [],
      };
    }
    if (raw.player && typeof raw.player === 'object') {
      state.player = {
        ...state.player,
        ...raw.player,
        level: Math.max(1, Number(raw.player.level) || 1),
        xp: Math.max(0, Number(raw.player.xp) || 0),
        points: Math.max(0, Number(raw.player.points) || 0),
        totalDraws: Math.max(0, Number(raw.player.totalDraws) || 0),
        pity: Math.max(0, Math.min(99, Number(raw.player.pity) || 0)),
      };
    }

    // 旧存档里的稀有度可能来自 UID 位数保底，载入时按当前卡面重算
    const counts = { N: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
    state.collection.forEach((card) => {
      counts[rarityOf(card)] += 1;
    });
    state.stats.rarityCounts = counts;
    state.stats.best = bestRarity(state.collection);
    if (typeof raw.sound === 'boolean') state.sound = raw.sound;
    if (typeof raw.autoFlip === 'boolean') state.autoFlip = raw.autoFlip;
    if (PACKS[raw.pack]) state.pack = raw.pack;
    state.packUsage = normalizePackUsage(raw.packUsage);
    if (raw.packTickets) state.packTickets = normalizePackTickets(raw.packTickets);
    if (raw.packHour) state.packHour = normalizePackHour(raw.packHour);
    saveState();
  } catch {
    // 存档坏了就从零开始，不阻塞页面
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      collection: state.collection,
      stats: state.stats,
      player: state.player,
      sound: state.sound,
      autoFlip: state.autoFlip,
      pack: state.pack,
      packUsage: state.packUsage,
      packTickets: state.packTickets,
      packHour: state.packHour,
    }));
  } catch {
    // 浏览器禁用 localStorage 时静默失败
  }
}

/* ------------------------------------------------------------------ */
/* UI 更新                                                            */
/* ------------------------------------------------------------------ */

function updateStatsUI() {
  const collection = state.collection;
  const best = collection.length ? bestRarity(collection) : null;
  state.stats.best = best || 'N';

  $('statDraws').textContent = fmtExact(state.stats.draws);
  $('statUnique').textContent = fmtExact(collection.length);
  $('navCollectionCount').textContent = fmtExact(collection.length);

  const bestEl = $('statBest');
  bestEl.className = `rarity-text ${best || 'N'}`;
  bestEl.textContent = best || '—';

  const fill = $('statLineFill');
  fill.style.width = `${Math.min(100, collection.length * 3.2)}%`;

  const left = Math.max(0, 10 - collection.length);
  $('statFoot').textContent = collection.length === 0
    ? '下一张卡，会是谁？'
    : left > 0
      ? `再收集 ${left} 位，解锁「十人图鉴」`
      : `图鉴里已经有 ${collection.length} 种人生`;

  $('collectionCount').textContent = fmtExact(collection.length);
  $('collectionSub').textContent = collection.length
    ? `每一次相遇，都值得被记住。最高稀有度：${best || '—'}`
    : '每一次相遇，都值得被记住。';
  renderPlayer();
  renderPacks();
}

function renderRecent() {
  const list = [...state.collection]
    .sort((a, b) => Number(b.pulledAt || 0) - Number(a.pulledAt || 0))
    .slice(0, 4);

  const box = $('recentList');
  if (!list.length) {
    box.innerHTML = '<p class="empty">还没有抽过卡<br />去撕开一个卡包吧。</p>';
    return;
  }

  box.innerHTML = list.map((card) => {
    const rarity = rarityOf(card);
    return `<button type="button" class="recent-item" data-recent="${esc(card.uid)}">
      ${avatarSmall(card)}
      <span class="recent-meta">
        <b>${esc(card.name || `UID ${card.uid}`)}</b>
        <span>UID ${esc(card.uid)} · 战力 ${Number(card.power) || 0}</span>
      </span>
      <span class="recent-rarity ${rarity}">${rarity}</span>
    </button>`;
  }).join('');
}

function renderCollection() {
  const grid = $('collectionGrid');
  const filtered = state.collection
    .filter((card) => state.filter === 'ALL' || rarityOf(card) === state.filter)
    .sort((a, b) => Number(b.pulledAt || 0) - Number(a.pulledAt || 0));

  if (!filtered.length) {
    grid.innerHTML = `<div class="collection-empty">${state.collection.length
      ? '这个稀有度还没有卡片。<br />换个筛选条件看看。'
      : '图鉴还是空的。<br />去抽一张卡，认识一个陌生人。'}</div>`;
    return;
  }

  grid.innerHTML = filtered.map((card) => `<div class="collection-item">
    ${cardHTML(card, { compact: true })}
    ${Number(card.dupes) > 1 ? `<span class="dupe-badge">×${Number(card.dupes)}</span>` : ''}
  </div>`).join('');
}

function renderAchievements() {
  const unlocked = new Set(state.stats.achievements || []);
  const snapshot = achievementSnapshot();
  $('achievementCount').textContent = `${unlocked.size}/${ACHIEVEMENTS.length}`;

  $('achievementList').innerHTML = ACHIEVEMENTS.map((item) => {
    const isUnlocked = unlocked.has(item.id);
    return `<div class="achievement ${isUnlocked ? 'unlocked' : ''}">
      <div class="achievement-icon">${item.icon}</div>
      <div class="achievement-body">
        <b>${esc(item.name)}</b>
        <p>${esc(item.desc)}</p>
        <span>${isUnlocked ? '已解锁' : item.progress ? item.progress(snapshot) : '未解锁'}</span>
      </div>
    </div>`;
  }).join('');
}

function updateSoundButton() {
  const button = $('soundBtn');
  button.classList.toggle('on', state.sound);
  button.setAttribute('aria-pressed', String(state.sound));
  button.textContent = state.sound ? '♪' : '×';
  button.title = state.sound ? '关闭音效' : '开启音效';
}

/* ------------------------------------------------------------------ */
/* 成就                                                               */
/* ------------------------------------------------------------------ */

function achievementSnapshot() {
  return { ...state.stats, collection: state.collection };
}

function checkAchievements() {
  const unlocked = new Set(state.stats.achievements || []);
  const newly = [];
  const snapshot = achievementSnapshot();

  for (const item of ACHIEVEMENTS) {
    if (!unlocked.has(item.id) && item.test(snapshot)) {
      unlocked.add(item.id);
      newly.push(item);
    }
  }

  state.stats.achievements = [...unlocked];
  return newly;
}

function recordDraws(cards) {
  const stats = state.stats;
  stats.draws += cards.length;
  if (cards.length >= 10) stats.tenPulls += 1;

  for (const card of cards) {
    const rarity = rarityOf(card);
    stats.rarityCounts[rarity] = (stats.rarityCounts[rarity] || 0) + 1;
    if (card.is16) stats.pulled16 += 1;

    const existing = state.collection.find((item) => String(item.uid) === String(card.uid));
    if (existing) {
      const dupes = (Number(existing.dupes) || 1) + 1;
      if (Number(card.power) >= Number(existing.power)) {
        Object.assign(existing, card);
      }
      existing.dupes = dupes;
      existing.pulledAt = card.pulledAt || Date.now();
    } else {
      state.collection.push({ ...card, dupes: 1 });
    }
  }

  state.stats.best = bestRarity(state.collection);
  const progress = addPlayerProgress(cards);
  const newly = checkAchievements();
  const packRewards = [
    ...rollLevelPackTickets(progress.levelUps),
    ...rollAchievementPackTickets(newly),
  ];
  saveState();
  updateStatsUI();
  renderRecent();

  const messages = [];
  if (newly.length) messages.push(`成就解锁：${newly.map((item) => item.name).join(' / ')}`);
  if (progress.levelUps) messages.push(`玩家等级提升至 Lv.${state.player.level}（+${progress.gained} 点）`);
  if (packRewards.length) messages.push(packRewards.join(' / '));
  if (messages.length) {
    setTimeout(() => toast(messages.join(' · ')), 1100);
  }
}

/* ------------------------------------------------------------------ */
/* 页面切换                                                           */
/* ------------------------------------------------------------------ */

function setView(view) {
  for (const name of ['idle', 'opening', 'reveal']) {
    const el = $(`${name}View`);
    el.classList.toggle('active', name === view);
  }
}

function showIdle() {
  $('openingPack').classList.remove('is-burst');
  $('progressBar').style.width = '0';
  setView('idle');
}

function showOpening(count) {
  setView('opening');
  const pack = $('openingPack');
  pack.classList.remove('is-burst');
  $('openingLabel').innerHTML = count > 1
    ? `正在寻找 ${count} 个 UID<span class="dots">...</span>`
    : '正在连接 B 站<span class="dots">...</span>';
  $('openingSub').textContent = count > 1
    ? '十个陌生人，十种不同的人生'
    : '在十几亿个 UID 里，找一个人';
  $('progressBar').style.width = '6%';
  setTimeout(() => {
    if ($('openingView').classList.contains('active')) {
      $('progressBar').style.width = '52%';
      $('openingLabel').innerHTML = '正在读取公开资料<span class="dots">...</span>';
    }
  }, 420);
}

function finishOpening() {
  $('progressBar').style.width = '100%';
  $('openingPack').classList.add('is-burst');
  $('openingLabel').innerHTML = '找到了<span class="dots">.</span>';
}

function flipCardHTML(card, index) {
  const rarity = rarityOf(card);
  return `<div class="flip-card rarity-${rarity}" data-index="${index}" data-uid="${esc(card.uid)}" style="--rarity: var(--${rarity.toLowerCase()}); --i: ${index}" tabindex="0" role="button" aria-pressed="false" aria-label="第 ${index + 1} 张，点击翻开">
    <div class="flip-inner">
      <div class="flip-back">
        <span class="flip-back-top">BILIBILI USER CARD</span>
        <span class="flip-back-logo">BILI<em>CARD</em></span>
        <span class="flip-back-mark">✦</span>
        <span class="flip-back-foot"><span>NO.${String(index + 1).padStart(2, '0')}</span><span>点击翻开</span></span>
      </div>
      <div class="flip-front">${cardHTML(card, { compact: true, index })}</div>
    </div>
  </div>`;
}

function revealFlipCard(flip) {
  if (!flip || flip.classList.contains('is-flipped')) return;
  flip.classList.add('is-flipped');
  flip.setAttribute('aria-pressed', 'true');

  const card = state.currentCards.find((item) => String(item.uid) === String(flip.dataset.uid));
  if (card) {
    const rank = RARITY[rarityOf(card)].rank;
    tone(420 + rank * 90, 0.09, 'triangle', 0.02);
  }

  const stage = $('cardStage');
  const all = [...stage.querySelectorAll('.flip-card')];
  const done = all.filter((el) => el.classList.contains('is-flipped')).length;

  if (done < all.length) {
    $('revealTip').textContent = `点击卡背，一张一张翻开 · ${done} / ${all.length} · 空格跳过`;
    return;
  }

  finishFlipReveal();
}

function finishFlipReveal() {
  const best = bestRarity(state.currentCards);
  const info = RARITY[best];
  $('revealKicker').textContent = `${best} · ${info.label}`;
  $('revealKicker').style.color = info.color;
  $('revealTitle').textContent = `十连 · ${state.currentCards.length} 位`;
  $('revealTip').textContent = '全部翻开 · 点击任意卡面查看完整档案';

  const toolbar = $('flipToolbar');
  if (toolbar) toolbar.hidden = true;
  for (const id of ['revealAllBtn', 'autoFlipBtn', 'skipFlipBtn']) {
    const btn = $(id);
    if (!btn) continue;
    btn.hidden = true;
    btn.disabled = false;
    if (id === 'revealAllBtn') btn.textContent = '全部翻开';
  }
  stopAutoFlip();
  sfxReveal(best);
  toast(`十连全部翻开 · 最高 ${best}`);
}

function skipFlipAnimation() {
  const stage = $('cardStage');
  if (!stage) return;
  const cards = [...stage.querySelectorAll('.flip-card')];
  if (!cards.length || cards.every((card) => card.classList.contains('is-flipped'))) return;

  stopAutoFlip();
  stage.classList.add('no-flip-animation');
  cards.forEach((card) => {
    card.classList.add('is-flipped');
    card.setAttribute('aria-pressed', 'true');
  });
  finishFlipReveal();
}

function flipAllCards() {
  stopAutoFlip();
  const btn = $('revealAllBtn');
  if (!btn || btn.disabled) return;
  const pending = [...document.querySelectorAll('#cardStage .flip-card:not(.is-flipped)')];
  if (!pending.length) {
    btn.hidden = true;
    return;
  }
  btn.disabled = true;
  btn.textContent = '正在翻开...';
  pending.forEach((flip, index) => {
    setTimeout(() => revealFlipCard(flip), index * 110);
  });
}

let autoFlipTimer = null;
let autoStartTimer = null;
let autoFlipRunning = false;

function renderAutoFlipToggle() {
  const toggle = $('autoFlipToggle');
  if (toggle) toggle.checked = Boolean(state.autoFlip);
}

function updateAutoFlipButton() {
  const btn = $('autoFlipBtn');
  if (!btn) return;
  const revealActive = $('revealView').classList.contains('active');
  const toolbarVisible = $('flipToolbar') && !$('flipToolbar').hidden;
  const allBtn = $('revealAllBtn');
  const tenCards = document.querySelectorAll('#cardStage .flip-card').length > 1;
  const visible = autoFlipRunning || (state.autoFlip && revealActive && toolbarVisible && tenCards && allBtn && !allBtn.hidden);
  btn.hidden = !visible;
  btn.classList.toggle('is-running', autoFlipRunning);
  btn.setAttribute('aria-pressed', String(autoFlipRunning));
  btn.textContent = autoFlipRunning ? '暂停自动' : '继续自动';
}

function stopAutoFlip() {
  if (autoStartTimer) {
    clearTimeout(autoStartTimer);
    autoStartTimer = null;
  }
  if (autoFlipTimer) {
    clearTimeout(autoFlipTimer);
    autoFlipTimer = null;
  }
  autoFlipRunning = false;
  updateAutoFlipButton();
}

function startAutoFlip() {
  const stage = $('cardStage');
  if (!stage || !stage.querySelector('.flip-card')) return;
  if (!stage.querySelector('.flip-card:not(.is-flipped)')) return;

  stopAutoFlip();
  autoFlipRunning = true;
  updateAutoFlipButton();

  const step = () => {
    if (!autoFlipRunning) return;
    const next = stage.querySelector('.flip-card:not(.is-flipped)');
    if (!next) {
      stopAutoFlip();
      return;
    }
    revealFlipCard(next);
    if (autoFlipRunning) autoFlipTimer = setTimeout(step, 720);
  };
  step();
}

function toggleAutoFlip() {
  if (autoFlipRunning) {
    stopAutoFlip();
    return;
  }
  if (!state.autoFlip) return;
  startAutoFlip();
}

function syncAutoFlip() {
  renderAutoFlipToggle();

  const active = $('revealView').classList.contains('active');
  const cards = document.querySelectorAll('#cardStage .flip-card');
  if (!active || cards.length < 2) return;
  if (!document.querySelector('#cardStage .flip-card:not(.is-flipped)')) return;

  const toolbar = $('flipToolbar');
  const autoBtn = $('autoFlipBtn');
  if (toolbar) toolbar.hidden = false;

  if (state.autoFlip) {
    if (autoBtn) autoBtn.hidden = false;
    if (!autoFlipRunning && document.querySelector('#cardStage .flip-card:not(.is-flipped)')) {
      startAutoFlip();
    }
  } else {
    stopAutoFlip();
    if (autoBtn) autoBtn.hidden = true;
  }
}

function showReveal(cards, requestedCount = cards.length) {
  state.currentCards = cards;
  const best = bestRarity(cards);
  const info = RARITY[best];
  const requested = Math.max(1, Number(requestedCount) || cards.length);
  const isTen = requested > 1 && cards.length > 1;
  const allBtn = $('revealAllBtn');
  const autoBtn = $('autoFlipBtn');
  const skipBtn = $('skipFlipBtn');
  const toolbar = $('flipToolbar');
  stopAutoFlip();

  if (toolbar) toolbar.hidden = !isTen;

  if (allBtn) {
    allBtn.hidden = !isTen;
    allBtn.disabled = false;
    allBtn.textContent = '全部翻开';
  }
  if (autoBtn) {
    autoBtn.hidden = !isTen || !state.autoFlip;
    autoBtn.disabled = false;
    autoBtn.textContent = '自动翻开';
    autoBtn.classList.remove('is-running');
    autoBtn.setAttribute('aria-pressed', 'false');
  }
  if (skipBtn) {
    skipBtn.hidden = !isTen;
    skipBtn.disabled = false;
    skipBtn.textContent = '跳过动画';
  }

  if (isTen) {
    $('revealKicker').textContent = '— · 等待翻开';
    $('revealKicker').style.color = 'var(--muted-2)';
    $('revealTitle').textContent = `十连 · ${cards.length} 张待翻`;
  } else {
    $('revealKicker').textContent = `${best} · ${info.label}`;
    $('revealKicker').style.color = info.color;
    $('revealTitle').textContent = requested > 1 ? `十连 · ${cards.length} / ${requested} 位` : '你抽到了';
  }

  const stage = $('cardStage');
  if (cards.length === 1) {
    stage.className = 'card-stage single';
    stage.innerHTML = cardHTML(cards[0], { index: 0 });
    stage.dataset.revealed = '1';
    $('revealTip').textContent =
      requested > 1
        ? `十连只找到了 ${cards.length} 位，已保留这张卡`
        : '点击卡片查看完整档案';
  } else if (isTen) {
    stage.className = 'card-stage ten-grid flip-grid';
    stage.innerHTML = cards.map((card, index) => flipCardHTML(card, index)).join('');
    stage.dataset.revealed = '0';
    $('revealTip').textContent = `点击卡背，一张一张翻开 · 0 / ${cards.length} · 空格跳过`;
  } else {
    stage.className = 'card-stage ten-grid';
    stage.innerHTML = cards.map((card, index) => cardHTML(card, { compact: true, index })).join('');
    stage.dataset.revealed = String(cards.length);
    $('revealTip').textContent =
      requested > cards.length
        ? `十连只找到了 ${cards.length} 位，已保留已抽到的卡`
        : '点击任意一张卡，查看完整档案';
  }

  setView('reveal');

  if (isTen && state.autoFlip) {
    autoStartTimer = setTimeout(() => {
      autoStartTimer = null;
      if (state.autoFlip && $('revealView').classList.contains('active')) startAutoFlip();
    }, 700);
  }
}

/* ------------------------------------------------------------------ */
/* 抽卡                                                               */
/* ------------------------------------------------------------------ */

async function draw(count = 1) {
  if (state.busy) return;

  const packId = PACKS[state.pack] ? state.pack : 'standard';
  if (!isPackUnlocked(packId)) {
    toast(`${PACKS[packId].name} 未解锁：${packUnlockText(packId)}`);
    return;
  }

  refreshHourlyPacks();
  const limit = packLimit(packId);
  const remaining = packRemaining(packId);
  const tickets = packTickets(packId);
  const usingTicket = limit > 0 && remaining <= 0 && tickets > 0;

  if (limit && count > remaining + tickets) {
    const left = remaining + tickets;
    toast(left > 0
      ? `${PACKS[packId].name}只剩 ${left} 抽，先单抽吧`
      : `${PACKS[packId].name}本小时次数用完了，${packRefreshWait()}后再来`);
    return;
  }

  state.busy = true;
  closeModals();
  showOpening(count);
  sfxOpen();

  const started = performance.now();

  try {
    let response;
    try {
      response = await fetch(`${API_BASE}/api/draw?count=${count}&pity=${state.player.pity || 0}&pack=${encodeURIComponent(packId)}`, { cache: 'no-store' });
    } catch {
      throw new Error(
        API_BASE
          ? '无法连接抽卡服务，请检查 config.js 里的 BILI_API_BASE'
          : '无法连接本地服务，请先运行 python server.py'
      );
    }

    const pagesWithoutBackend =
      !API_BASE && /\.github\.io$/i.test(location.hostname);

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error(
        pagesWithoutBackend
          ? '前端已经上线，但后端还没连接：请在 config.js 里填入 Render 后端地址'
          : `服务返回异常（HTTP ${response.status}）`
      );
    }

    if (!response.ok || !data.ok || !Array.isArray(data.cards) || !data.cards.length) {
      throw new Error(data.error || '这次没有找到人，再试一次吧');
    }

    const elapsed = performance.now() - started;
    await wait(Math.max(0, 950 - elapsed));
    finishOpening();
    await wait(500);

    showReveal(data.cards, data.requested || count);
    if (typeof data.pityAfter === 'number') {
      state.player.pity = Math.max(0, Math.min(99, data.pityAfter));
    }
    if (usingTicket) {
      state.packTickets = normalizePackTickets(state.packTickets);
      state.packTickets[packId] = Math.max(0, (Number(state.packTickets[packId]) || 0) - 1);
      saveState();
    } else {
      bumpPackUsage(packId, data.cards.length);
    }
    renderPacks();
    try {
      recordDraws(data.cards);
    } catch (error) {
      console.error('存档失败', error);
      toast('卡片已经抽到，但本地收藏没有保存成功');
    }
    sfxReveal(bestRarity(data.cards));

    if (data.partial) {
      const missing = Math.max(0, count - data.cards.length);
      toast(`十连只成功 ${data.cards.length}/${count} 位（缺 ${missing} 位），已保留抽到的卡`);
    } else if (data.pityCount) {
      toast('SSR/UR 保底触发：这一抽至少是 SSR 或 UR');
    } else if (data.pack && data.pack !== 'standard') {
      const left = packRemaining(data.pack);
      if (packLimit(data.pack)) {
        const suffix = usingTicket ? '（用了 1 张券）' : `（本小时还剩 ${left} 抽）`;
        setTimeout(() => toast(`${data.packName || PACKS[data.pack].name}${suffix}`), 1100);
      }
    } else if (data.poolCount || data.cachedCount) {
      const bits = [];
      if (data.cachedCount) bits.push(`${data.cachedCount} 张来自缓存`);
      if (data.poolCount) bits.push(`${data.poolCount} 张来自保底池`);
      setTimeout(() => toast(`本次 ${bits.join('，')}；数据可能不是刚更新的`), 1300);
    }
  } catch (error) {
    showIdle();
    toast(error && error.message ? error.message : '抽卡失败了，请稍后再试', 'error');
  } finally {
    state.busy = false;
  }
}

/* ------------------------------------------------------------------ */
/* 详情                                                               */
/* ------------------------------------------------------------------ */

let detailUid = null;

function openDetail(card) {
  if (!card) return;
  detailUid = String(card.uid);
  const rarity = rarityOf(card);
  const scores = card.scores || {};
  const videos = Array.isArray(card.topVideos) ? card.topVideos.slice(0, 3) : [];
  const cardFace = safeFace(card.face);

  const tags = [
    `LV ${Number(card.level) || 0}`,
    card.is16 ? '16 位 UID' : `${String(card.uid).length} 位 UID`,
    card.vip ? (card.vipLabel || '大会员') : '',
    card.official || '',
    card.nameplate ? `铭牌：${card.nameplate}` : '',
    card.pity ? 'SSR/UR 保底' : '',
    card.pack && PACKS[card.pack] ? `来自${PACKS[card.pack].name}` : (card.fromPool ? '来自保底池' : (card.cached ? '来自缓存' : '')),
  ].filter(Boolean);

  const statBars = STAT_KEYS.map((key) => {
    const score = clamp(scores[key] || 0, 0, 100);
    return `<div class="stat-bar">
      <span>${STAT_LABELS[key]}</span>
      <div class="stat-bar-track"><i style="width:${score}%"></i></div>
      <b>${fmtExact(card[key === 'max' ? 'maxViews' : key])}</b>
    </div>`;
  }).join('');

  const videoHTML = videos.length
    ? `<div class="video-list">${videos.map((video) => {
        const cover = safeFace(video.cover);
        const href = video.bvid
          ? `https://www.bilibili.com/video/${encodeURIComponent(video.bvid)}`
          : `https://space.bilibili.com/${encodeURIComponent(card.uid)}/video`;
        return `<a class="video-item" href="${href}" target="_blank" rel="noopener noreferrer">
          <span class="video-cover">${cover ? `<img src="${esc(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />` : ''}</span>
          <span class="video-meta"><b>${esc(video.title || '未命名投稿')}</b><span>${esc(video.tname || '')} ${esc(video.publishText || '')}</span></span>
          <span class="video-play">${fmt(video.play)} 播放</span>
        </a>`;
      }).join('')}</div>`
    : '<p class="detail-empty">没有公开投稿，或者服务端这次没有读到。</p>';

  const estimate = card.viewsEstimated
    ? `总播放为估算值：读取了 ${fmtExact(card.fetchedVideos)} / ${fmtExact(card.videoCount)} 条投稿。`
    : `总播放为公开投稿播放量之和（${fmtExact(card.fetchedVideos)} 条）。`;

  $('detailBody').innerHTML = `<div class="detail-grid">
    <div class="detail-card-wrap">${cardHTML(card)}</div>
    <div class="detail-info" style="--rarity: var(--${rarity.toLowerCase()})">
      <div class="detail-heading">
        <span class="rarity-pill" style="--rarity: var(--${rarity.toLowerCase()})">${rarity}</span>
        <h2>${esc(card.name || `UID ${card.uid}`)}</h2>
        <span class="uid">UID ${esc(card.uid)} · NO.${esc(card.serial || '000000')} · 战力 ${Number(card.power) || 0}</span>
      </div>
      <p class="detail-sign">${esc(card.sign || '这个人很神秘，什么都没写。')}</p>
      <div class="detail-tags">${tags.map((tag) => `<span class="detail-tag ${tag === card.official ? 'hot' : ''}">${esc(tag)}</span>`).join('')}</div>
      <div class="detail-radar-wrap">
        <div class="detail-radar">${radarSvg(scores, 300, true)}</div>
        <div class="stat-bars">${statBars}</div>
      </div>
      <div class="detail-videos">
        <h3>代表作 / 最近投稿</h3>
        ${videoHTML}
      </div>
      <div class="detail-actions">
        <a class="primary" href="https://space.bilibili.com/${encodeURIComponent(card.uid)}" target="_blank" rel="noopener noreferrer">打开 B 站空间 ↗</a>
        <button type="button" id="copyUidBtn">复制 UID</button>
        ${cardFace ? `<a href="${esc(cardFace)}" target="_blank" rel="noopener noreferrer">查看头像原图</a>` : ''}
      </div>
      <p class="estimate-note">${estimate}<br />数据来自 B 站公开接口，可能随时间变化；不代表官方立场。</p>
    </div>
  </div>`;

  openModal('detailModal');
}

async function copyUid(uid) {
  try {
    await navigator.clipboard.writeText(String(uid));
    toast(`UID ${uid} 已复制`);
  } catch {
    toast(`UID：${uid}`, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 弹窗                                                               */
/* ------------------------------------------------------------------ */

function closeModals() {
  document.querySelectorAll('.modal.open').forEach((modal) => {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  });
  document.body.classList.remove('modal-open');
}

function openModal(id) {
  closeModals();
  const modal = $(id);
  if (!modal) return;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
}

function openFeature(name) {
  if (name === 'collection') {
    state.filter = 'ALL';
    document.querySelectorAll('#filterRow .chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.filter === 'ALL');
    });
    renderCollection();
    openModal('collectionModal');
    return;
  }

  if (name === 'achievements') {
    renderAchievements();
    openModal('achievementsModal');
    return;
  }

  if (name === 'odds') {
    openModal('oddsModal');
    return;
  }

  if (name === 'about') {
    openModal('aboutModal');
  }
}

/* ------------------------------------------------------------------ */
/* 音效                                                               */
/* ------------------------------------------------------------------ */

let audioCtx = null;

function audio() {
  if (!state.sound) return null;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(freq, duration = 0.12, type = 'sine', volume = 0.035, delay = 0) {
  const ctx = audio();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  } catch {
    // 音效失败不影响抽卡
  }
}

function sfxOpen() {
  tone(180, 0.18, 'triangle', 0.03);
  tone(280, 0.22, 'sine', 0.025, 0.08);
  tone(420, 0.3, 'sine', 0.02, 0.18);
}

function sfxReveal(rarity) {
  const notes = {
    N: [330, 392],
    R: [392, 494, 587],
    SR: [440, 554, 659, 880],
    SSR: [523, 659, 784, 1047, 1319],
    UR: [523, 659, 784, 1047, 1319, 1568],
  }[rarity] || [330, 392];

  notes.forEach((freq, index) => {
    tone(freq, 0.5, 'sine', 0.028, index * 0.075);
  });
}

/* ------------------------------------------------------------------ */
/* Toast                                                              */
/* ------------------------------------------------------------------ */

let toastTimer = null;

function toast(message, type = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast show${type === 'error' ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, 3400);
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                           */
/* ------------------------------------------------------------------ */

function bindEvents() {
  $('pack').addEventListener('click', () => draw(1));
  $('drawOne').addEventListener('click', () => draw(1));
  $('drawTen').addEventListener('click', () => draw(10));
  const packSelector = $('packSelector');
  if (packSelector) {
    packSelector.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-pack]');
      if (btn) selectPack(btn.dataset.pack);
    });
  }
  $('againBtn').addEventListener('click', () => draw(1));
  $('tenAgainBtn').addEventListener('click', () => draw(10));
  $('homeBtn').addEventListener('click', showIdle);
  $('revealAllBtn').addEventListener('click', flipAllCards);
  $('autoFlipBtn').addEventListener('click', toggleAutoFlip);
  $('skipFlipBtn').addEventListener('click', skipFlipAnimation);
  $('autoFlipToggle').addEventListener('change', (event) => {
    state.autoFlip = Boolean(event.target.checked);
    saveState();
    syncAutoFlip();
  });
  $('brandHome').addEventListener('click', (event) => {
    event.preventDefault();
    closeModals();
    showIdle();
  });

  $('soundBtn').addEventListener('click', () => {
    state.sound = !state.sound;
    updateSoundButton();
    saveState();
    if (state.sound) tone(660, 0.1, 'sine', 0.025);
  });

  document.addEventListener('click', (event) => {
    const openButton = event.target.closest('[data-open]');
    if (openButton) {
      event.preventDefault();
      openFeature(openButton.dataset.open);
      return;
    }

    const closeButton = event.target.closest('[data-close]');
    if (closeButton) {
      closeModals();
    }
  });

  $('cardStage').addEventListener('click', (event) => {
    const flip = event.target.closest('.flip-card');
    if (flip && !flip.classList.contains('is-flipped')) {
      event.preventDefault();
      revealFlipCard(flip);
      return;
    }

    let cardEl = event.target.closest('.card');
    if (!cardEl && flip && flip.classList.contains('is-flipped')) cardEl = flip;
    if (!cardEl) return;
    const uid = cardEl.dataset.uid;
    const card = state.currentCards.find((item) => String(item.uid) === String(uid));
    if (card) openDetail(card);
  });

  $('cardStage').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const flip = event.target.closest('.flip-card');
    if (flip && !flip.classList.contains('is-flipped')) {
      event.preventDefault();
      revealFlipCard(flip);
      return;
    }

    let cardEl = event.target.closest('.card');
    if (!cardEl && flip && flip.classList.contains('is-flipped')) cardEl = flip;
    if (!cardEl) return;
    event.preventDefault();
    const uid = cardEl.dataset.uid;
    const card = state.currentCards.find((item) => String(item.uid) === String(uid));
    if (card) openDetail(card);
  });

  $('recentList').addEventListener('click', (event) => {
    const item = event.target.closest('[data-recent]');
    if (!item) return;
    const card = state.collection.find((entry) => String(entry.uid) === String(item.dataset.recent));
    if (card) openDetail(card);
  });

  $('collectionGrid').addEventListener('click', (event) => {
    const cardEl = event.target.closest('.card');
    if (!cardEl) return;
    const card = state.collection.find((entry) => String(entry.uid) === String(cardEl.dataset.uid));
    if (card) openDetail(card);
  });

  $('filterRow').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-filter]');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    document.querySelectorAll('#filterRow .chip').forEach((item) => {
      item.classList.toggle('active', item === chip);
    });
    renderCollection();
  });

  $('detailBody').addEventListener('click', (event) => {
    if (event.target.id === 'copyUidBtn') {
      const cardEl = $('detailBody').querySelector('.card');
      if (cardEl) copyUid(cardEl.dataset.uid);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeModals();
      return;
    }
    if (document.body.classList.contains('modal-open')) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if ((event.code === 'Space' || event.key === ' ') && !event.repeat) {
      const stage = $('cardStage');
      if ($('revealView').classList.contains('active') && stage && stage.querySelector('.flip-card:not(.is-flipped)')) {
        event.preventDefault();
        skipFlipAnimation();
        return;
      }
    }
    if (event.key === '1') draw(1);
    if (event.key === '0') draw(10);
  });
}

/* ------------------------------------------------------------------ */
/* 初始化                                                             */
/* ------------------------------------------------------------------ */

function initStars() {
  const box = $('stars');
  const count = 56;
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    const star = document.createElement('i');
    star.style.left = `${Math.random() * 100}%`;
    star.style.top = `${Math.random() * 100}%`;
    const size = Math.random() > 0.85 ? 3 : 1 + Math.random() * 1.5;
    star.style.width = `${size}px`;
    star.style.height = `${size}px`;
    star.style.setProperty('--dur', `${2.5 + Math.random() * 4}s`);
    star.style.setProperty('--delay', `${Math.random() * 4}s`);
    fragment.appendChild(star);
  }
  box.appendChild(fragment);
}

function initQuote() {
  const quote = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  $('quoteText').textContent = quote[0];
  $('quoteSub').textContent = quote[1];
}

function init() {
  loadState();
  initStars();
  initQuote();
  updateStatsUI();
  renderRecent();
  updateSoundButton();
  renderAutoFlipToggle();
  bindEvents();

  if (state.collection.length) {
    // 打开页面时检查一次历史成就，兼容旧存档
    const newly = checkAchievements();
    if (newly.length) saveState();
    updateStatsUI();
  }

  showIdle();
  setTimeout(autoRefreshStaleCards, 1600);
}

document.addEventListener('DOMContentLoaded', init);
async function autoRefreshStaleCards() {
  if (state.busy) return;
  const key = 'biliCardStatsRefreshAt';
  const last = Number(localStorage.getItem(key) || 0);
  if (Date.now() - last < 6 * 60 * 60 * 1000) return;

  const stale = [...state.collection]
    .filter((card) => card && card.uid && (card.viewsEstimated || Number(card.views) > 50_000_000))
    .sort((a, b) => Number(b.views || 0) - Number(a.views || 0))
    .slice(0, 5);

  localStorage.setItem(key, String(Date.now()));
  if (!stale.length) return;
  if (!API_BASE && !location.hostname) return;

  let updated = 0;
  for (const old of stale) {
    try {
      const res = await fetch(`${API_BASE}/api/card/${encodeURIComponent(old.uid)}`, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      if (!data || !data.card) continue;
      const fresh = data.card;
      if (Number(fresh.views) === Number(old.views) && Number(fresh.maxViews) === Number(old.maxViews)) continue;

      state.collection = state.collection.map((card) =>
        String(card.uid) === String(fresh.uid) ? fresh : card
      );
      if (Array.isArray(state.recent)) {
        state.recent = state.recent.map((card) =>
          String(card.uid) === String(fresh.uid) ? fresh : card
        );
      }
      state.currentCards = state.currentCards.map((card) =>
        String(card.uid) === String(fresh.uid) ? fresh : card
      );
      saveState();
      updateStatsUI();
      renderCollection();
      renderRecent();
      if (detailUid === String(fresh.uid) && $('detailModal').classList.contains('open')) {
        openDetail(fresh);
      }
      updated += 1;
    } catch {
      // 后端不可用时保持旧数据，不阻塞页面
    }
  }

  if (updated) toast(`已自动校准 ${updated} 张旧卡的数据`);
}


