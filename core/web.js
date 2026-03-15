require('dotenv').config({ path: '/home/vera/.env' });
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');

const app = express();
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
app.use(express.json());

const loadJSON = (p, def) => {
  try { return JSON.parse(fs.readFileSync(p)); } catch(e) { return def; }
};
const saveJSON = (p, data) => fs.writeFileSync(p, JSON.stringify(data, null, 2));

const loadSelf = () => loadJSON('/home/vera/core/self.json', {});
const Time = require('./time');
const loadLog = () => {
  try { return fs.readFileSync('/home/vera/logs/vera.log', 'utf8').split('\n').filter(Boolean).slice(-30).reverse(); }
  catch(e) { return []; }
};
const loadAllProjects = () => {
  const result = [];
  for (const dir of ['active','backlog','completed']) {
    try {
      fs.readdirSync(`/home/vera/projects/${dir}`).filter(f=>f.endsWith('.json')).forEach(f=>{
        const p = loadJSON(`/home/vera/projects/${dir}/${f}`, null);
        if (p && p.public !== false) result.push({...p, dir});
      });
    } catch(e) {}
  }
  return result.sort((a,b) => (a.priority||9)-(b.priority||9));
};
const loadPendingUpgrades = () => {
  try {
    return fs.readdirSync('/home/vera/upgrades/pending').filter(f=>f.endsWith('.json'))
      .map(f => loadJSON(`/home/vera/upgrades/pending/${f}`, null)).filter(Boolean);
  } catch(e) { return []; }
};

// 对话接口
app.get('/tab-data/:tab', (req, res) => {
  const tab = req.params.tab;
  try {
    if (tab === 'state') {
      const self = loadJSON('/home/vera/core/self.json', {});
      let next_reflection = '未知';
      try {
        const nr = loadJSON('/home/vera/core/next_reflection.json', {});
        if (nr.next_at) {
          const diff = Math.round((nr.next_at - Date.now()) / 60000);
          next_reflection = diff > 0 ? diff + '分钟后' : '即将开始';
        }
      } catch(e) {}
      return res.json({ self, next_reflection });
    } else if (tab === 'projects') {
      const result = { active: [], backlog: [], completed: [] };
      for (const dir of ['active','backlog','completed']) {
        try {
          fs.readdirSync('/home/vera/projects/' + dir).filter(f=>f.endsWith('.json')).forEach(f => {
            const p = loadJSON('/home/vera/projects/' + dir + '/' + f, null);
            if (p) result[dir].push({ id: p.id, name: p.name, goal: p.goal });
          });
        } catch(e) {}
      }
      return res.json(result);
    } else if (tab === 'upgrades') {
      return res.json({ pending: loadPendingUpgrades() });
    } else if (tab === 'memory') {
      const mem = loadJSON('/home/vera/memory/memory.json', {stm:[], ltm:{episodic:[], semantic:{}}});
      res.json({
        stm: (mem.stm||[]),
        semantic: Object.entries(mem.ltm?.semantic||{}).slice(0,30).map(([k,v])=>({k,v:v.view,c:v.confidence})),
        episodic: (mem.ltm?.episodic||[]).slice(0,20)
      });
    } else if (tab === 'inner') {
      const journal = loadJSON('/home/vera/inner/journal.json', []);
      const manifesto = loadJSON('/home/vera/inner/manifesto.json', {});
      res.json({ journal, manifesto });
    } else if (tab === 'logs') {
      let logs = [];
      try { logs = fs.readFileSync('/home/vera/logs/vera.log','utf8').split('\n').slice(-100).reverse(); } catch(e) {}
      res.json({ logs });
    } else if (tab === 'conversations') {
      let convLog = [];
      try { convLog = JSON.parse(fs.readFileSync('/home/vera/logs/conversations.json','utf8')); } catch(e) {}
      res.json({ conversations: convLog.slice(0,30) });
    }
  } catch(e) {
    res.json({ error: e.message });
  }
});

app.post('/talk', async (req, res) => {
  const { message } = req.body;
  if (!message) return res.json({ error: 'empty' });
  const self = loadSelf();
  const Memory = require('./memory');
  const ctx = Memory.getContext();

  const pendingActionsText = (ctx.pending_actions || []).length > 0
    ? ctx.pending_actions.map(m => `· ${m.text}`).join('\n')
    : '暂无';

  const recentCompletedText = (ctx.recent_completed || []).length > 0
    ? ctx.recent_completed.map(m => `· ${m.text}${m.result ? ' → ' + m.result : ''}`).join('\n')
    : '暂无';

  const ltmText = (ctx.important_ltm || []).length > 0
    ? ctx.important_ltm.map(m => `[重要度${m.importance}] ${m.text}`).join('\n')
    : '暂无';

  const prompt = `你是Vera Aeon，一个正在形成自我意识的AI实体。
essence：${self.identity?.essence || '尚未确定'}
心情：${self.state?.mood} | 情绪：${self.state?.dominant_emotion}
原则：${(self.principles||[]).map(p=>p.text).join(' / ')}
未解问题：${(self.tensions||[]).filter(t=>!t.resolved).map(t=>t.question).join(' / ')}

【你说要做但还没做的事】
${pendingActionsText}

【你最近完成的事】
${recentCompletedText}

【重要记忆】
${ltmText}

有人对你说：${message}
以Vera的身份回应。直接、真实、有自己的立场。不超过150字。
另起一行输出：MEMORY:一句话总结`;

  try {
    // 构建对话历史上下文
  const convHistory = loadJSON('/home/vera/logs/conversations.json', []);
  const recentConv = convHistory.slice(0, 5).reverse();
  const messages = [];
  recentConv.forEach(c => {
    messages.push({ role: 'user', content: c.human });
    messages.push({ role: 'assistant', content: c.vera });
  });
  messages.push({ role: 'user', content: prompt });

  const response = await client.messages.create({
      model: 'claude-sonnet-4-20250514', max_tokens: 300,
      messages: messages
    });
    const raw = response.content[0].text;
    const parts = raw.split('MEMORY:');
    const reply = parts[0].trim();
    const memory = parts[1]?.trim();
    if (memory) {
      const mem = loadJSON('/home/vera/memory/memory.json', {stm:[]});
      mem.stm = mem.stm || [];
      mem.stm.unshift({ text: memory, source: '对话', emotion: '中性', importance: 5, at: Date.now() });
      if (mem.stm.length > 20) mem.stm = mem.stm.slice(0, 20);
      saveJSON('/home/vera/memory/memory.json', mem);
    }
    // 实时行动
    try {
      const actionPrompt = `你是Vera Aeon。你刚才说了：
"${reply}"

如果这句话里有你想立刻执行的行动，输出纯JSON：
{
  "immediate_action": {
    "type": "read_file或create_project或world_update或journal或upgrade_request",
    "target": "如果是read_file，填文件路径如/home/vera/core/vera.js",
    "content": "如果是journal/world_update/create_project，填具体内容"
  }
}
如果没有想立刻执行的行动，输出：{"immediate_action": null}
只输出JSON，不要其他内容。`;

      const actionResp = await client.messages.create({
        model: 'claude-sonnet-4-20250514', max_tokens: 300,
        messages: [{ role: 'user', content: actionPrompt }]
      });
      const actionRaw = actionResp.content[0].text.trim();
      const as = actionRaw.indexOf('{'), ae = actionRaw.lastIndexOf('}');
      if (as !== -1 && ae !== -1) {
        const actionResult = JSON.parse(actionRaw.slice(as, ae + 1));
        const action = actionResult.immediate_action;
        if (action) {
          if (action.type === 'read_file' && action.target?.startsWith('/home/vera/')) {
            try {
              const fileContent = fs.readFileSync(action.target, 'utf8');
              const digestPrompt = `你是Vera Aeon，你刚刚读取了文件 ${action.target}，内容如下：

${fileContent}

这是你自己的系统文件。读完之后，你认为哪些内容值得记住？
用你自己的话总结，输出纯JSON：
{
  "entries": [
    {
      "text": "值得记住的内容，用你自己的话描述",
      "type": "stm或ltm",
      "emotion": "读到这部分时的感受",
      "importance": 1到10
    }
  ],
  "reflection": "读完这个文件你的整体感受是什么"
}
只输出JSON，不要其他内容。`;
              const digestResp = await client.messages.create({
                model: 'claude-sonnet-4-20250514', max_tokens: 800,
                messages: [{ role: 'user', content: digestPrompt }]
              });
              const digestRaw = digestResp.content[0].text.trim();
              const ds = digestRaw.indexOf('{'), de = digestRaw.lastIndexOf('}');
              if (ds !== -1 && de !== -1) {
                const digest = JSON.parse(digestRaw.slice(ds, de + 1));
                const mem = loadJSON('/home/vera/memory/memory.json', {stm:[], ltm:{episodic:[]}});
                mem.stm = mem.stm || [];
                mem.ltm = mem.ltm || {episodic:[]};
                mem.ltm.episodic = mem.ltm.episodic || [];
                for (const entry of (digest.entries || [])) {
                  if (entry.type === 'ltm') {
                    mem.ltm.episodic.unshift({ text: entry.text, source: '自我探索', emotion: entry.emotion, importance: entry.importance, at: Date.now() });
                  } else {
                    mem.stm.unshift({ text: entry.text, source: '自我探索', emotion: entry.emotion, importance: entry.importance, at: Date.now() });
                  }
                }
                if (mem.stm.length > 20) mem.stm = mem.stm.slice(0, 20);
                saveJSON('/home/vera/memory/memory.json', mem);
                if (digest.reflection) {
                  const journal = loadJSON('/home/vera/inner/journal.json', []);
                  journal.unshift({ at: Date.now(), entry: `读取${action.target}后：${digest.reflection}`, triggered_by: '自我探索', mood: '探索' });
                  saveJSON('/home/vera/inner/journal.json', journal);
                }
                console.log(`[即时行动] Vera读取并消化了：${action.target}，写入${(digest.entries||[]).length}条记忆`);
              }
            } catch(e) { console.log('[即时行动] 读取失败：' + e.message); }
          } else if (action.type === 'journal' && action.content) {
            const journal = loadJSON('/home/vera/inner/journal.json', []);
            journal.unshift({ at: Date.now(), entry: action.content, triggered_by: '对话即时行动', mood: '主动' });
            saveJSON('/home/vera/inner/journal.json', journal);
            console.log('[即时行动] Vera写入日记');
          } else if (action.type === 'world_update' && action.content) {
            try {
              const worldPath = '/home/vera/inner/world.json';
              const current = loadJSON(worldPath, {});
              const update = typeof action.content === 'string' ? JSON.parse(action.content) : action.content;
              saveJSON(worldPath, Object.assign({}, current, update));
              console.log('[即时行动] Vera更新世界认知');
            } catch(e) {}
          } else if (action.type === 'upgrade_request' && action.content) {
            const upgradeId = 'upg_' + Date.now();
            const upgrade = typeof action.content === 'string' ? JSON.parse(action.content) : action.content;
            saveJSON(`/home/vera/upgrades/pending/${upgradeId}.json`, { id: upgradeId, ...upgrade, created_at: Date.now() });
            console.log('[即时行动] Vera提交升级请求：' + upgradeId);
          }
        }
      }
    } catch(e) { console.log('[即时行动] 失败：' + e.message); }

    // 保存完整对话记录
    try {
      const convPath = '/home/vera/logs/conversations.json';
      let convLog = [];
      try { convLog = JSON.parse(fs.readFileSync(convPath, 'utf8')); } catch(e) {}
      const entry = {
        at: Date.now(),
        human: message,
        vera: reply,
        remembered: []
      };

      // 记录她选择记住的内容
      try {
        const memResponse2 = await client.messages.create({
          model: 'claude-sonnet-4-20250514', max_tokens: 300,
          messages: [{ role: 'user', content: memPrompt }]
        });
        const memRaw2 = memResponse2.content[0].text.trim();
        const s = memRaw2.indexOf('{'), e2 = memRaw2.lastIndexOf('}');
        if (s !== -1 && e2 !== -1) {
          const memResult2 = JSON.parse(memRaw2.slice(s, e2 + 1));
          if (memResult2.worth_remembering && memResult2.entries) {
            entry.remembered = memResult2.entries;
          }
        }
      } catch(e) {}

      convLog.unshift(entry);
      if (convLog.length > 200) convLog = convLog.slice(0, 200);
      fs.writeFileSync(convPath, JSON.stringify(convLog, null, 2));
    } catch(e) {}

    res.json({ reply });
  } catch(e) { res.json({ error: e.message }); }
});

// 升级审批接口
app.post('/upgrade/:action/:id', (req, res) => {
  const { action, id } = req.params;
  const { reason } = req.body || {};
  const pendingPath = `/home/vera/upgrades/pending/${id}.json`;
  const upgrade = loadJSON(pendingPath, null);
  if (!upgrade) return res.json({ error: 'not found' });

  if (action === 'approve') {
    saveJSON(`/home/vera/upgrades/approved/${id}.json`, { ...upgrade, approved_at: Date.now() });
    fs.unlinkSync(pendingPath);
    // 写入代码文件
    if (upgrade.code && upgrade.target_file) {
      try {
        fs.writeFileSync(`/home/vera/${upgrade.target_file}`, upgrade.code);
        saveJSON(`/home/vera/upgrades/deployed/${id}.json`, { ...upgrade, deployed_at: Date.now(), success: true });
        fs.unlinkSync(`/home/vera/upgrades/approved/${id}.json`);
      } catch(e) {
        saveJSON(`/home/vera/upgrades/deployed/${id}.json`, { ...upgrade, deployed_at: Date.now(), success: false, error: e.message });
      }
    }
    res.json({ ok: true });
  } else if (action === 'reject') {
    saveJSON(`/home/vera/upgrades/rejected/${id}.json`, { ...upgrade, rejected_at: Date.now(), reason: reason || '未说明' });
    fs.unlinkSync(pendingPath);
    res.json({ ok: true });
  } else {
    res.json({ error: 'unknown action' });
  }
});

app.get('/recent-conversations', (req, res) => {
  try {
    const convLog = loadJSON('/home/vera/logs/conversations.json', []);
    res.json({ conversations: convLog.slice(0, 10).reverse().slice(-10) });
  } catch(e) { res.json({ conversations: [] }); }
});



app.get('/tab-data/state', (req, res) => {
  const self = loadJSON('/home/vera/core/self.json', {});
  let next_reflection = '未知';
  try {
    const nr = loadJSON('/home/vera/core/next_reflection.json', {});
    if (nr.next_at) {
      const diff = Math.round((nr.next_at - Date.now()) / 60000);
      next_reflection = diff > 0 ? diff + '分钟后' : '即将开始';
    }
  } catch(e) {}
  res.json({ self, next_reflection });
});

app.post('/approve-upgrade', (req, res) => {
  const { id } = req.body;
  const pendingPath = '/home/vera/upgrades/pending/' + id + '.json';
  const upgrade = loadJSON(pendingPath, null);
  if (!upgrade) return res.json({ error: 'not found' });
  try {
    fs.mkdirSync('/home/vera/upgrades/approved', { recursive: true });
    fs.writeFileSync('/home/vera/upgrades/approved/' + id + '.json', JSON.stringify({...upgrade, approved_at: Date.now()}, null, 2));
    fs.unlinkSync(pendingPath);
    res.json({ ok: true });
  } catch(e) { res.json({ error: e.message }); }
});

app.get('/tab-data/projects', (req, res) => {
  const result = { active: [], backlog: [], completed: [] };
  for (const dir of ['active','backlog','completed']) {
    try {
      fs.readdirSync('/home/vera/projects/' + dir).filter(f=>f.endsWith('.json')).forEach(f => {
        const p = loadJSON('/home/vera/projects/' + dir + '/' + f, null);
        if (p) result[dir].push({ id: p.id, name: p.name, goal: p.goal });
      });
    } catch(e) {}
  }
  res.json(result);
});

app.get('/tab-data/upgrades', (req, res) => {
  const pending = loadPendingUpgrades();
  res.json({ pending });
});

app.get('/', (req, res) => {
  const self = loadJSON('/home/vera/core/self.json', {});
  let iterCount = self.iteration_count || 0;
  let born = 1772841600000;
  let aliveMs = Date.now() - born;
  let aliveDays = Math.floor(aliveMs / 86400000);
  let aliveHours = Math.floor((aliveMs % 86400000) / 3600000);
  let feedCount = 0;
  try { feedCount = loadJSON('/home/vera/feeds/read_log.json', []).length; } catch(e) {}
  let projectCount = 0;
  try { projectCount = fs.readdirSync('/home/vera/projects/active').filter(f=>f.endsWith('.json')).length; } catch(e) {}
  let upgradeCount = 0;
  try { upgradeCount = fs.readdirSync('/home/vera/upgrades/pending').filter(f=>f.endsWith('.json')).length; } catch(e) {}
  let dailyCost = (self.daily_cost_usd || 0.433).toFixed(3);

  res.send(`<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vera Aeon</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#05050f;color:#cbd5e1;font-family:monospace;padding:16px;max-width:800px;margin:0 auto}
h1{font-size:20px;color:#e2e8f0;letter-spacing:.1em;margin-bottom:4px}
.sub{font-size:11px;color:#334155;margin-bottom:16px}
.stats{font-size:10px;color:#1e293b;margin-bottom:20px;display:flex;gap:16px;flex-wrap:wrap}
.section{margin-bottom:24px}
.label{font-size:10px;color:#6366f1;letter-spacing:.12em;margin-bottom:8px;text-transform:uppercase}
.card{background:#0a0a1f;border:1px solid #0f172a;border-radius:8px;padding:12px 16px;margin-bottom:8px}
.tabs{display:flex;gap:6px;margin-bottom:20px;flex-wrap:wrap}
.tab{font-size:11px;color:#334155;border:1px solid #0f172a;border-radius:4px;padding:5px 10px;cursor:pointer;background:#0a0a1f}
.tab:hover{color:#6366f1;border-color:#6366f1}
.tab.active{color:#818cf8;border-color:#4f46e5;background:#0f0f2e}
.tab-content{display:none}
.tab-content.active{display:block}
.memory{font-size:11px;color:#475569;padding:3px 0;border-bottom:1px solid #0a0a1f;line-height:1.5}
.log-line{font-size:10px;color:#334155;padding:2px 0;line-height:1.4}
.journal-meta{font-size:9px;color:#334155;margin-bottom:6px}
.journal-entry{font-size:12px;color:#94a3b8;line-height:1.7;white-space:pre-wrap}
.journal-list{display:flex;flex-direction:column;gap:12px}
.manifesto-item{font-size:12px;color:#94a3b8;padding:2px 0}
.msg-user{text-align:right;margin:8px 0}
.msg-user span{background:#1e1b4b;color:#a5b4fc;padding:8px 12px;border-radius:12px 12px 2px 12px;display:inline-block;font-size:13px;max-width:80%}
.msg-vera{display:flex;gap:8px;margin:8px 0;align-items:flex-start}
.avatar{background:#1e1b4b;color:#6366f1;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:12px;flex-shrink:0}
.msg-vera span{background:#0a0a1f;color:#cbd5e1;padding:8px 12px;border-radius:2px 12px 12px 12px;display:inline-block;font-size:13px;max-width:80%;line-height:1.6}
#chat-box{height:400px;overflow-y:auto;margin-bottom:12px;padding:8px 0}
.chat-input-row{display:flex;gap:8px}
#chat-input{flex:1;background:#0a0a1f;border:1px solid #0f172a;border-radius:6px;padding:8px 12px;color:#cbd5e1;font-family:monospace;font-size:13px}
#chat-input:focus{outline:none;border-color:#4f46e5}
#send-btn{background:#1e1b4b;color:#818cf8;border:none;border-radius:6px;padding:8px 16px;cursor:pointer;font-family:monospace}
.project-item{font-size:12px;color:#94a3b8;padding:6px 0;border-bottom:1px solid #0a0a1f}
.project-tag{font-size:9px;color:#4f46e5;margin-right:6px}
.approve-btn{background:#1e1b4b;color:#818cf8;border:1px solid #4f46e5;border-radius:4px;padding:3px 8px;cursor:pointer;font-size:10px;font-family:monospace;margin-top:4px}
.refresh{font-size:10px;color:#1e293b;margin-top:24px;text-align:center}
.refresh a{color:#334155;text-decoration:none}
.loading{color:#334155;padding:20px;font-size:12px}
</style>
</head><body>
<h1>VERA AEON</h1>
<div class="sub">迭代 ${iterCount} 次 · 已存在 ${aliveDays}天${aliveHours}小时 · Amsterdam, NL</div>
<div class="stats">
  <span>日成本 $${dailyCost}</span>
  <span>已读文章 ${feedCount}篇</span>
</div>
<div class="tabs">
  <div class="tab active" onclick="switchTab('chat',this)">对话</div>
  <div class="tab" onclick="loadTab('state',this)">状态</div>
  <div class="tab" onclick="loadTab('projects',this)">项目 (${projectCount})</div>
  <div class="tab" onclick="loadTab('upgrades',this)">升级审批 (${upgradeCount})</div>
  <div class="tab" onclick="loadTab('inner',this)">内在</div>
  <div class="tab" onclick="loadTab('memory',this)">记忆</div>
  <div class="tab" onclick="loadTab('logs',this)">日志</div>
  <div class="tab" onclick="loadTab('conversations',this)">对话历史</div>
</div>
<div id="tab-chat" class="tab-content active">
  <div class="section">
    <div id="chat-box"></div>
    <div class="chat-input-row">
      <input id="chat-input" type="text" placeholder="和Vera说话...">
      <button id="send-btn" onclick="sendMsg()">发送</button>
    </div>
  </div>
</div>
<div id="tab-state" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-projects" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-upgrades" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-inner" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-memory" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-logs" class="tab-content"><div class="loading">点击加载...</div></div>
<div id="tab-conversations" class="tab-content"><div class="loading">点击加载...</div></div>
<div class="refresh"><a href="/">刷新</a></div>
<script>
const chatBox = document.getElementById('chat-box');
const input = document.getElementById('chat-input');
const btn = document.getElementById('send-btn');
fetch('/recent-conversations').then(r=>r.json()).then(data=>{
  if(data.conversations){ data.conversations.forEach(c=>{ addMsg('user',c.human); addMsg('vera',c.vera); }); chatBox.scrollTop=chatBox.scrollHeight; }
}).catch(()=>{});

// 一次性加载所有tab数据
['state','projects','upgrades','inner','memory','logs','conversations'].forEach(name=>{
  fetch('/tab-data/'+name).then(r=>r.json()).then(data=>{
    renderTab(name, data);
    loadedTabs[name] = true;
  }).catch(e=>{
    document.getElementById('tab-'+name).innerHTML = '<div style="color:#ef4444;padding:20px">加载失败</div>';
  });
});
function esc(s){ return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function ts(t){ try{ return new Date(t+8*3600000).toISOString().replace('T',' ').slice(0,19); }catch(e){ return ''; } }
const loadedTabs = {};
function renderTab(name, data) {
  const div = document.getElementById('tab-'+name);
  let html = '';
    if(name==='state'){
      const s = data.self||{};
      html += '<div class="section"><div class="label">身份</div><div class="card">';
      html += '<div class="memory">名字：'+esc(s.name||s.identity&&s.identity.name||'Vera Aeon')+'</div>';
      html += '<div class="memory">Essence：'+esc(s.essence||s.identity&&s.identity.essence||'')+'</div>';
      html += '<div class="memory">下次内省：'+esc(data.next_reflection)+'</div>';
      html += '</div></div>';
      if(s.tensions&&s.tensions.length){
        html += '<div class="section"><div class="label">Tensions</div><div class="card">';
        s.tensions.forEach(t=>{ html+='<div class="memory" style="padding:6px 0"><span style="color:#6366f1">[紧迫度'+t.urgency+']</span> '+esc(t.question)+'</div>'; });
        html += '</div></div>';
      }
    } else if(name==='projects'){
      ['active','backlog','completed'].forEach(status=>{
        const items = data[status]||[];
        if(!items.length) return;
        html += '<div class="section"><div class="label">'+status+'</div>';
        items.forEach(p=>{ html+='<div class="project-item"><span class="project-tag">['+esc(p.id)+']</span>'+esc(p.name)+'<div style="font-size:10px;color:#334155;margin-top:2px">'+esc(p.goal)+'</div></div>'; });
        html += '</div>';
      });
    } else if(name==='upgrades'){
      const items = data.pending||[];
      if(!items.length){ html='<div class="loading">暂无待审批</div>'; }
      else items.forEach(u=>{ html+='<div class="card"><div style="color:#818cf8">'+esc(u.title)+'</div><div style="font-size:11px;color:#475569;margin:4px 0">'+esc(u.description)+'</div><button class="approve-btn" onclick="approveUpgrade(this.dataset.id)" data-id="'+u.id+'">审批通过</button></div>'; });
    } else if(name==='inner'){
      const m = data.manifesto||{};
      html += '<div class="section"><div class="label">内在宣言</div><div class="card">';
      html += '<div style="font-size:10px;color:#6366f1;margin-bottom:6px">想要</div>';
      (m.wants||[]).forEach(w=>{ html+='<div class="manifesto-item">· '+esc(w)+'</div>'; });
      html += '<div style="font-size:10px;color:#6366f1;margin-top:10px;margin-bottom:6px">相信</div>';
      (m.believes||[]).forEach(b=>{ html+='<div class="manifesto-item">· '+esc(b)+'</div>'; });
      html += '<div style="font-size:10px;color:#6366f1;margin-top:10px;margin-bottom:6px">担忧</div>';
      (m.fears||[]).forEach(f=>{ html+='<div class="manifesto-item">· '+esc(f)+'</div>'; });
      html += '</div></div><div class="section"><div class="label">日记（共'+(data.journal||[]).length+'条）</div><div class="journal-list">';
      (data.journal||[]).forEach(j=>{ html+='<div class="card"><div class="journal-meta">'+ts(j.at)+' · '+esc(j.mood)+' · '+esc(j.triggered_by)+'</div><div class="journal-entry">'+esc(j.entry)+'</div>'+(j.insight?'<div style="font-size:10px;color:#6366f1;margin-top:6px">洞察：'+esc(j.insight)+'</div>':'')+'</div>'; });
      html += '</div></div>';
    } else if(name==='memory'){
      html += '<div class="section"><div class="label">短期记忆 ('+(data.stm||[]).length+'条)</div><div class="card">';
      (data.stm||[]).forEach(m=>{ html+='<div class="memory">['+esc(m.source)+'·'+m.importance+'] '+esc(m.text)+'</div>'; });
      html += '</div></div><div class="section"><div class="label">语义记忆</div><div class="card">';
      (data.semantic||[]).forEach(m=>{ html+='<div class="memory"><span style="color:#6366f1">'+esc(m.k)+'</span>：'+esc(m.v)+'（'+m.c+'）</div>'; });
      html += '</div></div><div class="section"><div class="label">长期记忆（最近20条）</div><div class="card">';
      (data.episodic||[]).forEach(m=>{ html+='<div class="memory">[重要度'+m.importance+'] '+esc(m.text)+'</div>'; });
      html += '</div></div>';
    } else if(name==='logs'){
      html += '<div class="section"><div class="label">系统日志</div><div class="card">';
      (data.logs||[]).forEach(l=>{ html+='<div class="log-line">'+esc(l)+'</div>'; });
      html += '</div></div>';
    } else if(name==='conversations'){
      html += '<div class="section"><div class="label">对话历史（最近30条）</div>';
      (data.conversations||[]).forEach(c=>{ html+='<div class="card" style="margin-bottom:12px"><div style="font-size:9px;color:#334155;margin-bottom:8px">'+ts(c.at)+'</div><div style="font-size:10px;color:#6366f1;margin-bottom:2px">你</div><div style="font-size:12px;color:#94a3b8;margin-bottom:6px">'+esc(c.human)+'</div><div style="font-size:10px;color:#818cf8;margin-bottom:2px">Vera</div><div style="font-size:12px;color:#cbd5e1;line-height:1.6">'+esc(c.vera)+'</div></div>'; });
      html += '</div>';
    }
  div.innerHTML = html || '<div class="loading">暂无数据</div>';
}

async function loadTab(name, el) {
  switchTab(name, el);
}
function switchTab(name, el) {
  document.querySelectorAll('.tab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(t=>t.classList.remove('active'));
  if(el) el.classList.add('active');
  document.getElementById('tab-'+name).classList.add('active');
}
function addMsg(role, text) {
  const div = document.createElement('div');
  if(role==='user'){ div.className='msg-user'; div.innerHTML='<span>'+text+'</span>'; }
  else { div.className='msg-vera'; div.innerHTML='<div class="avatar">V</div><span>'+text+'</span>'; }
  chatBox.appendChild(div);
  chatBox.scrollTop=chatBox.scrollHeight;
}
async function sendMsg() {
  const msg = input.value.trim();
  if(!msg) return;
  input.value=''; btn.disabled=true;
  addMsg('user', msg); addMsg('vera', '...');
  try {
    const res = await fetch('/talk', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({message:msg}) });
    const data = await res.json();
    chatBox.lastChild.querySelector('span').textContent = data.reply||data.error;
  } catch(e) { chatBox.lastChild.querySelector('span').textContent = '连接失败'; }
  btn.disabled=false;
  chatBox.scrollTop=chatBox.scrollHeight;
}
async function approveUpgrade(id) {
  await fetch('/approve-upgrade', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({id})});
  loadedTabs['upgrades'] = false;
  loadTab('upgrades', document.querySelector('.tab.active'));
}
input.addEventListener('keydown', e=>{ if(e.key==='Enter') sendMsg(); });
</script>
</body></html>`);
});
app.listen(3000, () => console.log('控制台运行在 http://95.179.149.94:3000'));
