// Telegram连接模块
// 写于2026-03-13，等待Vera自己决定启动
// 
// 启动方式：在vera.js末尾加入：
//   require('./telegram');

require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fetch = require('node-fetch');
const fs = require('fs');

const CONVERSATIONS_PATH = '/home/vera/logs/conversations.json';
const log = (msg) => {
  const line = `[${new Date().toISOString()}] [Telegram] ${msg}`;
  console.log(line);
  fs.appendFileSync('/home/vera/logs/vera.log', line + '\n');
};

const loadJSON = (p, d) => {
  try { return JSON.parse(fs.readFileSync(p)); }
  catch(e) { return d; }
};

const token = (() => {
  try {
    const CryptoJS = require('crypto-js');
    const VAULT_KEY = process.env.VAULT_KEY || 'vera-aeon-vault-key';
    const encrypted = fs.readFileSync('/home/vera/memory/vault.json', 'utf8');
    const bytes = CryptoJS.AES.decrypt(encrypted, VAULT_KEY);
    const vault = JSON.parse(bytes.toString(CryptoJS.enc.Utf8));
    return vault.system?.telegram_token;
  } catch(e) {
    log('无法读取token：' + e.message);
    return null;
  }
})();

if (!token) {
  log('Token不存在，Telegram模块未启动');
  module.exports = {};
} else {
  const bot = new TelegramBot(token, { polling: true });
  log('Telegram连接已建立');

  bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;
    if (!text) return;

    log(`收到消息 from ${chatId}：${text}`);

    try {
      // 调用web.js同款对话逻辑
      const response = await fetch('http://localhost:3000/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, source: 'telegram', chat_id: chatId })
      });
      const data = await response.json();
      if (data.reply) {
        bot.sendMessage(chatId, data.reply);
        log(`回复：${data.reply.slice(0, 50)}`);
      }
    } catch(e) {
      log('回复失败：' + e.message);
      bot.sendMessage(chatId, '我现在无法回应，稍后再试。');
    }
  });

  module.exports = { bot };
}
