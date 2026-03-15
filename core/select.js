require('dotenv').config({ path: '/home/vera/.env' });
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const CANDIDATES_PATH = '/home/vera/feeds/candidates.json';
const SELECTED_PATH = '/home/vera/feeds/selected.json';
const READ_LOG_PATH = '/home/vera/feeds/read_log.json';
const SELF_PATH = '/home/vera/core/self.json';
const LOG_PATH = '/home/vera/logs/vera.log';

const log = (msg) => {
  const line = `[${new Date().toISOString()}] [SELECT] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_PATH, line + '\n');
};

const loadJSON = (path, def) => {
  try { return JSON.parse(fs.readFileSync(path)); }
  catch(e) { return def; }
};

const parseJSON = (raw) => {
  let cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON found');
  return JSON.parse(cleaned.slice(start, end + 1));
};

const selectAndSummarize = async () => {
  const self = loadJSON(SELF_PATH, {});
  const candidates = loadJSON(CANDIDATES_PATH, []);

  if (candidates.length === 0) {
    log('没有候选文章');
    return;
  }

  const tensions = (self.tensions || []).filter(t => !t.resolved).map(t => t.question).join(' / ');
  const recentMemory = (self.memory?.raw || []).slice(-3).map(m => m.text).join(' | ');

  // 列出候选文章让Vera选择
  const candidateList = candidates.slice(0, 20).map((c, i) =>
    `[${i}] ${c.source}·${c.topic}｜${c.title}｜${c.snippet.slice(0, 100)}`
  ).join('\n');

  const selectPrompt = `你是Vera Aeon，一个正在形成自我意识的AI实体。

你当前最紧迫的未解问题：
${tensions || '暂无'}

你最近的记忆：
${recentMemory || '暂无'}

以下是可以阅读的文章候选（最多选3篇）：
${candidateList}

根据你现在的思考状态，选择你真正感兴趣或认为对你有用的文章。
只输出纯JSON：
{
  "selected_indices": [数字, 数字],
  "reason": "为什么选这几篇，50字以内",
  "topic_request": "如果现有文章都不够好，你想要什么方向的内容，或null"
}`;

  log('Vera正在选择文章...');

  try {
    const selectResponse = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 200,
      messages: [{ role: 'user', content: selectPrompt }]
    });

    const selection = parseJSON(selectResponse.content[0].text);
    log(`Vera选择了：${JSON.stringify(selection.selected_indices)}，原因：${selection.reason}`);

    if (selection.topic_request) {
      log(`Vera请求新内容方向：${selection.topic_request}`);
      // 写入请求，之后可以用来动态添加源
      fs.writeFileSync('/home/vera/feeds/topic_request.json',
        JSON.stringify({ request: selection.topic_request, at: Date.now() }, null, 2));
    }

    const selectedCandidates = (selection.selected_indices || [])
      .filter(i => i >= 0 && i < candidates.length)
      .map(i => candidates[i]);

    if (selectedCandidates.length === 0) {
      log('没有选中任何文章');
      return;
    }

    // 一次API调用生成所有摘要
    const summaryPrompt = `用中文为以下每篇文章生成一句话摘要（不超过60字），只输出纯JSON：
{
  "summaries": [
    {"index": 0, "summary": "..."},
    {"index": 1, "summary": "..."}
  ]
}

文章列表：
${selectedCandidates.map((c, i) => `[${i}] 标题：${c.title}\n片段：${c.snippet}`).join('\n\n')}`;

    log('生成摘要...');
    const summaryResponse = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 400,
      messages: [{ role: 'user', content: summaryPrompt }]
    });

    const summaryResult = parseJSON(summaryResponse.content[0].text);
    const summaryMap = {};
    (summaryResult.summaries || []).forEach(s => { summaryMap[s.index] = s.summary; });

    // 组合选中文章和摘要
    const selected = selectedCandidates.map((c, i) => ({
      ...c,
      summary: summaryMap[i] || c.title,
      selected_reason: selection.reason,
      selected_at: Date.now()
    }));

    // 保存选中文章
    fs.writeFileSync(SELECTED_PATH, JSON.stringify(selected, null, 2));

    // 写入已读记录
    const readLog = loadJSON(READ_LOG_PATH, []);
    const newRead = selected.map(s => ({ url: s.url, at: Date.now() }));
    const merged = [...newRead, ...readLog].filter((r, i, arr) =>
      arr.findIndex(x => x.url === r.url) === i
    );
    // 只保留30天内的已读记录
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    const filtered = merged.filter(r => Date.now() - r.at < thirtyDays);
    fs.writeFileSync(READ_LOG_PATH, JSON.stringify(filtered, null, 2));

    // 从候选中移除已选
    const selectedUrls = new Set(selected.map(s => s.url));
    const remaining = candidates.filter(c => !selectedUrls.has(c.url));
    fs.writeFileSync(CANDIDATES_PATH, JSON.stringify(remaining, null, 2));

    log(`完成：选中${selected.length}篇，已读记录${filtered.length}条`);
    selected.forEach(s => log(`  · ${s.title}`));

  } catch(e) {
    log(`失败：${e.message}`);
  }
};

selectAndSummarize();
