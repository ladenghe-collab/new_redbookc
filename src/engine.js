const axios = require('axios');
const Parser = require('rss-parser');
const db = require('./db');

const parser = new Parser();
const engineSignalUsers = {};

function logEng(msg) {
    console.log(`[Engine] ${msg}`);
}

function isSafeContent(content) {
    const danger = ["投诉", "骗局", "维权", "踩雷", "差评", "避坑", "黑幕",
                    "诈骗", "虚假", "举报", "坑人", "后悔", "翻车",
                    "赔偿", "退款", "律师", "起诉", "比特币", "以太坊", "炒币", "加密货币"];
    for (const word of danger) {
        if (content.includes(word)) return false;
    }
    return true;
}

function fallbackNews() {
    return [
        "AI编程工具让普通人也能做出完整产品，Vibe Coding正在改变开发方式",
        "AI Agent 24小时自动帮你干活，解放双手的时代来了",
        "用AI写代码一天能做多少事？试了一下真的震惊了",
        "Cursor、Claude——2026年人人必备的AI工具",
        "不会编程也能做SaaS？Vibe Coding让这件事成为现实",
    ];
}

async function fetchRssNews() {
    const sources = [
        "https://feeds.feedburner.com/aisupremacy",
        "https://www.artificialintelligence-news.com/feed/",
        "https://techcrunch.com/feed/",
    ];
    const idx = Math.floor(Date.now() / 1000) % sources.length;
    const url = sources[idx];
    
    try {
        const feed = await parser.parseURL(url);
        const titles = feed.items.map(item => item.title).filter(t => t.length > 5 && t.length < 200);
        
        if (titles.length > 0) {
            const i = Math.floor(Date.now() / 1000) % titles.length;
            const j = (i + 3) % titles.length;
            return [titles[i], titles[j]];
        }
    } catch (e) {
        logEng(`RSS fetch error: ${e.message}`);
    }
    return fallbackNews();
}

async function generateSignal(trendSummary, lang) {
    const API_KEY = process.env.LLM_API_KEY || '';
    const BASE_URL = process.env.LLM_BASE_URL || 'https://api.openai.com/v1';
    const MODEL_NAME = process.env.LLM_MODEL_NAME || 'gpt-3.5-turbo';

    if (!API_KEY) {
        logEng('未配置 LLM_API_KEY，跳过生成');
        return null;
    }

    let prompt = "";
    if (lang === "en") {
        prompt = `You are a tech blogger on Xiaohongshu. Based on these headlines:\n${trendSummary}\n\nWrite a Chinese post about AI/Vibe Coding. STRICT rules:\n1. Main text: max 20 Chinese characters (excluding hashtags)\n2. Casual conversational tone\n3. End with 2-3 hashtags (not counted in limit)\n4. No title, just the text\n5. No crypto content\n\nOutput only the post text and hashtags, nothing else.`;
    } else {
        prompt = `你是小红书科技博主，专注AI工具、Vibe Coding。参考以下资讯：\n${trendSummary}\n\n写一条小红书短文案，严格要求：\n1. 正文汉字总数不超过20个字（不含标签）\n2. 语气口语化，像朋友说话\n3. 末尾加2-3个#话题标签（不计入字数）\n4. 不要标题，直接正文\n5. 绝对不提加密货币\n\n只输出正文和标签，不要任何解释。`;
    }

    try {
        const resp = await axios.post(
            `${BASE_URL.replace(/\/$/, '')}/chat/completions`,
            {
                model: MODEL_NAME,
                messages: [{ role: "user", content: prompt }],
                max_tokens: 1024,
                temperature: 0.7
            },
            {
                headers: {
                    "Authorization": `Bearer ${API_KEY}`,
                    "Content-Type": "application/json"
                }
            }
        );

        if (resp.data && resp.data.choices && resp.data.choices.length > 0) {
            return resp.data.choices[0].message.content.trim();
        }
    } catch (e) {
        logEng(`大模型调用失败: ${e.response?.data?.error?.message || e.message}`);
    }
    return null;
}

function calcNextPublishAt(accId, uid) {
    const row = db.prepare("SELECT daily_post_limit, interval_min, interval_max FROM accounts WHERE id = ? AND user_id = ?").get(accId, uid);
    let minInterval = 60;
    let maxInterval = 480;
    
    if (row) {
        if (row.interval_min > 0) minInterval = row.interval_min;
        if (row.interval_max > 0) maxInterval = row.interval_max;
        if (minInterval > maxInterval) minInterval = maxInterval;
    }
    
    let randRange = maxInterval - minInterval;
    if (randRange <= 0) randRange = 1;
    const randMinutes = minInterval + (Math.floor(Date.now() / 1000) % randRange);
    
    const d = new Date(Date.now() + randMinutes * 60000);
    // Return SQLite datetime string (YYYY-MM-DD HH:MM:SS)
    return d.toISOString().replace('T', ' ').substring(0, 19);
}

async function runSignalForUser(uid, isFirst) {
    const userRow = db.prepare("SELECT tokens, post_language FROM users WHERE id = ?").get(uid);
    if (!userRow || userRow.tokens < 2) {
        logEng(`用户 ${uid} 积分不足`);
        return;
    }

    const accRow = db.prepare("SELECT id FROM accounts WHERE user_id = ? AND is_active = 1").get(uid);
    if (!accRow) {
        logEng(`用户 ${uid} 没有活跃账号`);
        return;
    }

    const lang = userRow.post_language || "zh";
    const accId = accRow.id;

    const trends = await fetchRssNews();
    const trendSummary = `最新新闻：\n${trends.join("\n")}\n`;

    logEng(`用户 ${uid} 生成内容 lang=${lang}`);
    let content = null;
    let retries = 0;

    while ((!content || !isSafeContent(content)) && retries < 3) {
        if (retries > 0) logEng(`用户 ${uid} 重试生成 retry=${retries}`);
        content = await generateSignal(trendSummary, lang);
        retries++;
    }

    if (content && isSafeContent(content)) {
        let publishAt = calcNextPublishAt(accId, uid);
        if (isFirst) {
            const d = new Date(Date.now() + 60000);
            publishAt = d.toISOString().replace('T', ' ').substring(0, 19);
        }

        db.prepare(
            "INSERT INTO post_queue (user_id, account_id, content, platform, status, publish_at) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(uid, accId, content, "xiaohongshu", "pending", publishAt);
        logEng(`用户 ${uid} 入队 publish_at=${publishAt}`);
    } else {
        logEng(`用户 ${uid} 内容生成失败，放弃`);
    }
}

async function signalEngineLoop(uid) {
    logEng(`用户 ${uid} 引擎启动`);
    await runSignalForUser(uid, true);
    
    while (engineSignalUsers[uid]) {
        // Sleep 10 minutes
        await new Promise(r => setTimeout(r, 600000));
        if (engineSignalUsers[uid]) {
            await runSignalForUser(uid, false);
        }
    }
    logEng(`用户 ${uid} 引擎退出`);
}

function handleEngineStart(req, res) {
    const uid = req.uid;
    const already = !!engineSignalUsers[uid];
    engineSignalUsers[uid] = true;
    logEng(`用户 ${uid} 开启`);
    
    if (!already) {
        signalEngineLoop(uid); // run async
    }
    res.json({ ok: true });
}

function handleEngineStop(req, res) {
    const uid = req.uid;
    engineSignalUsers[uid] = false;
    logEng(`用户 ${uid} 停止`);
    res.json({ ok: true });
}

function handleEngineStatus(req, res) {
    const uid = req.uid;
    res.json({ ok: true, signal: !!engineSignalUsers[uid] });
}

module.exports = {
    handleEngineStart,
    handleEngineStop,
    handleEngineStatus
};
