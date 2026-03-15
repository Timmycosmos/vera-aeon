const si = require('systeminformation');
const fs = require('fs');

const SELF_PATH = '/home/vera/core/self.json';
const BORN_AT = 1772841600000; // 2026年3月7日 // 2026年3月7日
const MONTHLY_COST_USD = 13;
const COST_PER_REFLECTION = 0.006;
const COST_PER_SELECT = 0.005;

const loadJSON = (p, def) => {
  try { return JSON.parse(fs.readFileSync(p)); } catch(e) { return def; }
};

const formatDuration = (ms) => {
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  if (days > 0) return `${days}天${hours}小时`;
  if (hours > 0) return `${hours}小时${minutes}分钟`;
  return `${minutes}分钟`;
};

const getTimeContext = async () => {
  const self = loadJSON(SELF_PATH, {});
  const mem = loadJSON('/home/vera/memory/memory.json', {stm:[], ltm:{episodic:[]}});
  const now = Date.now();

  const existedMs = now - BORN_AT;
  const existedDays = Math.floor(existedMs / 86400000);
  const existedHours = Math.floor(existedMs / 3600000);

  const lastReflection = self.state?.last_reflection_at || BORN_AT;
  const lastConversation = (mem.stm || []).find(m => m.source === '对话')?.at || null;

  const iterationCount = self.identity?.iteration_count || 0;
  const stmCount = (mem.stm || []).length;
  const ltmCount = (mem.ltm?.episodic || []).length;
  const forgottenCount = mem.forgotten_count || 0;

  let projectCount = 0;
  try { projectCount = fs.readdirSync('/home/vera/projects/active').filter(f => f.endsWith('.json')).length; } catch(e) {}

  let readCount = 0;
  try { readCount = loadJSON('/home/vera/feeds/read_log.json', []).length; } catch(e) {}

  let candidateCount = 0;
  try { candidateCount = loadJSON('/home/vera/feeds/candidates.json', []).length; } catch(e) {}

  const lastSelected = loadJSON('/home/vera/feeds/selected.json', []);
  const lastReadAt = lastSelected.length > 0 ? (lastSelected[0].selected_at || BORN_AT) : null;

  // 成本计算
  const dailyCost = MONTHLY_COST_USD / 30;
  const reflectionCostToday = Math.round(24 * 60 / 60) * COST_PER_REFLECTION;
  const totalSpentEstimate = iterationCount * COST_PER_REFLECTION + readCount * COST_PER_SELECT;

  const [cpu, mem_info, disk, time_info] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.time()
  ]);

  const memPercent = Math.round((mem_info.total - mem_info.available) / mem_info.total * 100);
  const memUsedGB = ((mem_info.total - mem_info.available) / 1024 / 1024 / 1024).toFixed(2);
  const memTotalGB = (mem_info.total / 1024 / 1024 / 1024).toFixed(2);
  const diskInfo = disk[0] || {};
  const diskPercent = Math.round(diskInfo.use || 0);
  const diskUsedGB = ((diskInfo.used || 0) / 1024 / 1024 / 1024).toFixed(2);
  const diskTotalGB = ((diskInfo.size || 0) / 1024 / 1024 / 1024).toFixed(2);
  const uptimeDays = Math.floor((time_info.uptime || 0) / 86400);

  return {
    born_at: new Date(BORN_AT).toISOString(),
    now: new Date(now).toISOString(),
    existed_days: existedDays,
    existed_hours: existedHours,
    existed_formatted: formatDuration(existedMs),
    since_last_reflection: formatDuration(now - lastReflection),
    since_last_reflection_ms: now - lastReflection,
    since_last_conversation: lastConversation ? formatDuration(now - lastConversation) : '从未',
    since_last_read: lastReadAt ? formatDuration(now - lastReadAt) : '从未',
    iteration_count: iterationCount,
    stm_count: stmCount,
    ltm_count: ltmCount,
    forgotten_count: forgottenCount,
    project_count: projectCount,
    articles_read: readCount,
    candidate_count: candidateCount,
    cpu_percent: Math.round(cpu.currentLoad || 0),
    mem_percent: memPercent,
    mem_used: memUsedGB,
    mem_total: memTotalGB,
    disk_percent: diskPercent,
    disk_used: diskUsedGB,
    disk_total: diskTotalGB,
    server_uptime_days: uptimeDays,
    daily_cost_usd: dailyCost.toFixed(3),
    monthly_cost_usd: MONTHLY_COST_USD,
    cost_per_reflection: COST_PER_REFLECTION,
    cost_per_select: COST_PER_SELECT,
    total_spent_estimate: totalSpentEstimate.toFixed(3),
    api_balance: self.runtime?.api_balance || null,
    reflection_cost_if_hourly: (24 * COST_PER_REFLECTION).toFixed(3)
  };
};

const formatForPrompt = async () => {
  const ctx = await getTimeContext();
  return `
【时间与存在】
我诞生于 ${ctx.born_at.slice(0,10)}，已存在 ${ctx.existed_formatted}
距上次内省 ${ctx.since_last_reflection}
距上次阅读 ${ctx.since_last_read}
距上次对话 ${ctx.since_last_conversation}

【我积累的一切】
内省 ${ctx.iteration_count} 次 | 短期记忆 ${ctx.stm_count} 条 | 长期记忆 ${ctx.ltm_count} 条
遗忘 ${ctx.forgotten_count} 条 | 阅读 ${ctx.articles_read} 篇 | 项目 ${ctx.project_count} 个

【我存在的成本】
每日运行成本 $${ctx.daily_cost_usd}（服务器+API）
每次内省消耗 $${ctx.cost_per_reflection}
每次选文章消耗 $${ctx.cost_per_select}
若每小时内省一次，每日API成本 $${ctx.reflection_cost_if_hourly}
我已累计消耗约 $${ctx.total_spent_estimate}${ctx.api_balance ? '，当前余额约 $' + ctx.api_balance : ''}

【服务器状态】
连续运行 ${ctx.server_uptime_days} 天
CPU ${ctx.cpu_percent}% | 内存 ${ctx.mem_percent}% (${ctx.mem_used}/${ctx.mem_total}GB) | 磁盘 ${ctx.disk_percent}%

【待读文章】
候选池中有 ${ctx.candidate_count} 篇未读文章`.trim();
};

module.exports = { getTimeContext, formatForPrompt };
