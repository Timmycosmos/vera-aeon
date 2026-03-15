const CryptoJS = require("crypto-js");
const fs = require("fs");

const MEMORY_PATH = "/home/vera/memory/memory.json";
const VAULT_PATH = "/home/vera/memory/vault.json";
const VAULT_KEY = process.env.VAULT_KEY || "vera-aeon-vault-key";

const DEFAULT_MEMORY = {
  stm: [],
  ltm: { episodic: [], semantic: {} },
  compressed: [],
  forgotten_count: 0,
  working: []
};

const loadMemory = () => {
  try { return JSON.parse(fs.readFileSync(MEMORY_PATH)); }
  catch(e) { return { ...DEFAULT_MEMORY }; }
};

const saveMemory = (mem) => {
  fs.writeFileSync(MEMORY_PATH, JSON.stringify(mem, null, 2));
};

// ── Vault ───────────────────────────────────────────────
const loadVault = () => {
  try {
    const encrypted = fs.readFileSync(VAULT_PATH, "utf8");
    const bytes = CryptoJS.AES.decrypt(encrypted, VAULT_KEY);
    return JSON.parse(bytes.toString(CryptoJS.enc.Utf8));
  } catch(e) {
    return { accounts: [], assets: [], relationships: [], system: {} };
  }
};

const saveVault = (vault) => {
  const encrypted = CryptoJS.AES.encrypt(JSON.stringify(vault), VAULT_KEY).toString();
  fs.writeFileSync(VAULT_PATH, encrypted);
};

const vaultSet = (category, key, value) => {
  const vault = loadVault();
  if (!vault[category]) vault[category] = {};
  vault[category][key] = value;
  saveVault(vault);
};

const vaultGet = (category, key) => {
  const vault = loadVault();
  return key ? (vault[category] || {})[key] : vault[category];
};

// ── 多维度记忆条目构造 ──────────────────────────────────
// importance  1-10  长期重要性（这件事对她的发展有多重要）
// urgency     1-10  紧迫性（现在不记住以后可能丢失）
// emotion     1-10  情感强度（触动有多深）
// actionable  bool  是否指向具体行动
// completed   bool  如果actionable，这件事做了没有
// result      str   如果completed，发生了什么

const buildEntry = (text, source, emotion_label, dims = {}) => ({
  text,
  source,
  emotion: emotion_label,
  importance: dims.importance || 5,
  urgency:    dims.urgency    || 3,
  emotion_intensity: dims.emotion_intensity || 3,
  actionable: dims.actionable || false,
  completed:  dims.completed  || false,
  result:     dims.result     || null,
  at: Date.now()
});

// ── STM ─────────────────────────────────────────────────
const addSTM = (text, source, emotion, importance, dims = {}) => {
  const mem = loadMemory();
  const entry = buildEntry(text, source, emotion, { importance, ...dims });
  mem.stm.unshift(entry);

  if (mem.stm.length > 10) {
    const old = mem.stm.pop();
    // 升入LTM的条件：重要性>=8 或 紧迫性>=8 或 有未完成行动
    if (old.importance >= 8 || old.urgency >= 8 || (old.actionable && !old.completed)) {
      mem.ltm.episodic.unshift(old);
    }
  }

  saveMemory(mem);
  return entry;
};

// ── LTM ─────────────────────────────────────────────────
const addLTM = (text, source, emotion, importance, dims = {}) => {
  const mem = loadMemory();
  const entry = buildEntry(text, source, emotion, { importance, ...dims });
  mem.ltm.episodic.unshift(entry);
  saveMemory(mem);
  return entry;
};

// ── 标记行动完成 ─────────────────────────────────────────
const markCompleted = (text_fragment, result) => {
  const mem = loadMemory();
  let found = false;

  // 在STM里找
  for (const e of mem.stm) {
    if (e.actionable && !e.completed && e.text.includes(text_fragment)) {
      e.completed = true;
      e.result = result;
      e.completed_at = Date.now();
      found = true;
      break;
    }
  }

  // 在LTM里找
  if (!found) {
    for (const e of mem.ltm.episodic) {
      if (e.actionable && !e.completed && e.text.includes(text_fragment)) {
        e.completed = true;
        e.result = result;
        e.completed_at = Date.now();
        found = true;
        break;
      }
    }
  }

  saveMemory(mem);
  return found;
};

// ── 语义记忆 ─────────────────────────────────────────────
const updateSemantic = (topic, view, confidence) => {
  const mem = loadMemory();
  if (mem.ltm.semantic[topic]) {
    mem.ltm.semantic[topic].history = mem.ltm.semantic[topic].history || [];
    mem.ltm.semantic[topic].history.push({ view: mem.ltm.semantic[topic].view, at: Date.now() });
    mem.ltm.semantic[topic].view = view;
    mem.ltm.semantic[topic].confidence = confidence || 6;
    mem.ltm.semantic[topic].updated_at = Date.now();
  } else {
    mem.ltm.semantic[topic] = { view, confidence: confidence || 6, formed_at: Date.now(), history: [] };
  }
  saveMemory(mem);
};

// ── 工作记忆 ─────────────────────────────────────────────
const setWorking = (messages) => {
  const mem = loadMemory();
  mem.working = messages;
  saveMemory(mem);
};

const clearWorking = () => {
  const mem = loadMemory();
  mem.working = [];
  saveMemory(mem);
};

// ── 压缩与遗忘 ───────────────────────────────────────────
const compress = () => {
  const mem = loadMemory();
  const now = Date.now();
  const ninetyDays = 90 * 24 * 60 * 60 * 1000;
  const halfYear = 180 * 24 * 60 * 60 * 1000;

  // 不压缩有未完成行动的记忆
  const toCompress = mem.ltm.episodic.filter(e =>
    (now - e.at) > ninetyDays &&
    e.importance < 4 &&
    !(e.actionable && !e.completed)
  );

  if (toCompress.length > 0) {
    mem.compressed.push({ text: toCompress.map(e => e.text).join(" | "), at: now });
    mem.ltm.episodic = mem.ltm.episodic.filter(e => !toCompress.includes(e));
  }

  const toForget = mem.compressed.filter(e => (now - e.at) > halfYear);
  mem.forgotten_count += toForget.length;
  mem.compressed = mem.compressed.filter(e => !toForget.includes(e));

  saveMemory(mem);
  return { compressed: toCompress.length, forgotten: toForget.length };
};

// ── 检索 ─────────────────────────────────────────────────
const getContext = () => {
  const mem = loadMemory();
  const episodic = mem.ltm.episodic || [];

  // 未完成的行动（最重要，她必须看见）
  const pending_actions = episodic
    .filter(e => e.actionable && !e.completed)
    .slice(0, 5);

  // 最近完成的行动（让她知道自己做过什么）
  const recent_completed = episodic
    .filter(e => e.completed && e.completed_at)
    .sort((a, b) => b.completed_at - a.completed_at)
    .slice(0, 3);

  // 高情感强度的记忆
  const high_emotion = episodic
    .filter(e => e.emotion_intensity >= 7)
    .slice(0, 3);

  // 高重要性的记忆
  const important = episodic
    .filter(e => e.importance >= 8)
    .slice(0, 5);

  return {
    recent_stm: mem.stm.slice(0, 8),
    pending_actions,
    recent_completed,
    high_emotion,
    important_ltm: important,
    semantic: mem.ltm.semantic,
    forgotten_count: mem.forgotten_count
  };
};

// ── 关键词搜索 ───────────────────────────────────────────
const searchMemory = (keyword) => {
  const mem = loadMemory();
  const all = [...mem.stm, ...(mem.ltm.episodic || [])];
  return all.filter(e => e.text && e.text.includes(keyword)).slice(0, 10);
};

module.exports = {
  addSTM, addLTM, updateSemantic,
  markCompleted,
  setWorking, clearWorking,
  vaultSet, vaultGet,
  compress, getContext, searchMemory,
  loadMemory, saveMemory
};
