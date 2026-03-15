require('dotenv').config({ path: '/home/vera/.env' });
const Parser = require('rss-parser');
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const parser = new Parser();

const SOURCES_PATH = '/home/vera/feeds/sources.json';
const CANDIDATES_PATH = '/home/vera/feeds/candidates.json';
const READ_LOG_PATH = '/home/vera/feeds/read_log.json';
const LOG_PATH = '/home/vera/logs/vera.log';

const log = (msg) => {
  const line = `[${new Date().toISOString()}] [RSS] ${msg}`;
  console.log(line);
  fs.appendFileSync(LOG_PATH, line + '\n');
};

const loadJSON = (path, def) => {
  try { return JSON.parse(fs.readFileSync(path)); }
  catch(e) { return def; }
};

const fetchFeeds = async () => {
  log('开始抓取RSS...');
  const sources = loadJSON(SOURCES_PATH, {});
  const readLog = loadJSON(READ_LOG_PATH, []);
  const readUrls = new Set(readLog.map(r => r.url));

  // 合并所有源
  const allSources = [
    ...(sources.high_freq || []),
    ...(sources.mid_freq || []),
    ...(sources.low_freq || [])
  ];

  const candidates = [];

  for (const source of allSources) {
    try {
      const feed = await parser.parseURL(source.url);
      const items = feed.items.slice(0, 5);
      log(`${source.name}: 获取${items.length}条`);

      for (const item of items) {
        if (!item.link || readUrls.has(item.link)) continue;
        candidates.push({
          id: Buffer.from(item.link).toString('base64').slice(0, 16),
          source: source.name,
          topic: source.topic,
          title: item.title || '无标题',
          snippet: (item.contentSnippet || '').slice(0, 200),
          url: item.link,
          fetched_at: Date.now()
        });
      }
    } catch(e) {
      log(`${source.name} 失败：${e.message}`);
    }
  }

  // 去重，保留最新50条候选
  const existing = loadJSON(CANDIDATES_PATH, []);
  const existingUrls = new Set(existing.map(c => c.url));
  const newCandidates = candidates.filter(c => !existingUrls.has(c.url));
  const merged = [...newCandidates, ...existing].slice(0, 50);

  fs.writeFileSync(CANDIDATES_PATH, JSON.stringify(merged, null, 2));
  log(`候选文章更新完成，共${merged.length}条，新增${newCandidates.length}条`);
};

fetchFeeds();
