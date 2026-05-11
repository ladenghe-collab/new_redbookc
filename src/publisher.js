const db = require('./db');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ANTI_BOT = `
  Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  Object.defineProperty(navigator, 'plugins', { get: () => [1,2,3,4,5] });
  window.chrome = { runtime: {} };
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function clickByText(page, text, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const found = await page.evaluate((txt) => {
            const all = [...document.querySelectorAll('button, [role="button"], [class*="tab"], [class*="btn"], div, span')];
            const el = all.find(e => e.children.length === 0 && e.textContent.trim() === txt)
                    || all.find(e => e.textContent.trim() === txt);
            if (el) {
                el.scrollIntoView({ block: 'center' });
                el.click();
                return true;
            }
            return false;
        }, text);
        if (found) return;
        await sleep(500);
    }
    throw new Error(`clickByText timeout: "${text}"`);
}

function logPub(msg) {
    console.log(`[Publisher] ${msg}`);
}

async function xiaohongshuPost(content, profileDir, imagePath, accountId) {
    let localImagePath = null;
    if (imagePath && imagePath.trim()) {
        if (imagePath.startsWith('/redbookc/uploads/')) {
            localImagePath = path.join(__dirname, '../uploads/', imagePath.replace('/redbookc/uploads/', ''));
        } else if (imagePath.startsWith('/opt/')) {
            // Keep absolute path support for legacy
            localImagePath = imagePath;
        } else {
            localImagePath = imagePath; // Direct local path
        }
        if (localImagePath && !fs.existsSync(localImagePath)) {
            logPub(`图片文件不存在: ${localImagePath}，降级为文字配图`);
            localImagePath = null;
        }
    }

    let browser = null;
    try {
        browser = await chromium.launchPersistentContext(profileDir, {
            headless: true,
            timezoneId: 'Asia/Shanghai',
            viewport: { width: 1440, height: 900 },
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            args: ['--no-sandbox','--disable-dev-shm-usage','--disable-blink-features=AutomationControlled','--lang=zh-CN'],
        });
        await browser.addInitScript(ANTI_BOT);
        const page = await browser.newPage();

        // 1. 进发布页
        await page.goto('https://creator.xiaohongshu.com/publish/publish', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await sleep(3000);

        if (page.url().includes('login')) {
            return { ok: false, error: 'cookie expired, need re-login' };
        }
        logPub(`发布页加载完成, URL: ${page.url()}`);

        // 2. 点"上传图文"
        await clickByText(page, '上传图文');
        await sleep(4000);

        if (localImagePath) {
            logPub(`有图片，走上传图片流程: ${localImagePath}`);
            let fileInput = null;
            for (let attempt = 0; attempt < 10; attempt++) {
                fileInput = await page.$('input.upload-input, input[type="file"][accept*="jpg"], input[accept*="jpg"]');
                if (fileInput) break;
                await sleep(1000);
            }
            if (!fileInput) {
                try {
                    await page.locator('input[type="file"]').first().setInputFiles(localImagePath);
                } catch(e) {
                    throw new Error('找不到 file input: ' + e.message);
                }
            } else {
                await fileInput.setInputFiles(localImagePath);
            }
            await sleep(6000);

            let contentFilled = false;
            try {
                await page.waitForSelector('.ProseMirror', { timeout: 8000 });
                await page.evaluate((text) => {
                    const el = document.querySelector('.ProseMirror');
                    if (!el) return;
                    el.focus();
                    document.execCommand('selectAll');
                    document.execCommand('insertText', false, text);
                }, content);
                contentFilled = true;
            } catch(_) {}
            if (!contentFilled) {
                try {
                    const descEl = await page.waitForSelector('textarea[placeholder*="描述"], textarea[placeholder*="正文"]', { timeout: 5000 });
                    await descEl.fill(content);
                } catch(_) {}
            }
            await sleep(1500);
        } else {
            logPub(`无图片，走文字配图流程`);
            await clickByText(page, '文字配图');
            await sleep(2500);

            await page.waitForSelector('.ProseMirror', { timeout: 10000 });
            await page.evaluate((text) => {
                const el = document.querySelector('.ProseMirror');
                if (!el) return;
                el.focus();
                document.execCommand('selectAll');
                document.execCommand('insertText', false, text);
            }, content);
            await sleep(1500);

            await clickByText(page, '生成图片');
            await sleep(8000);

            await clickByText(page, '下一步');
            await sleep(4000);
        }

        try {
            const titleInput = await page.waitForSelector('input[placeholder*="标题"], input[class*="title"]', { timeout: 5000 });
            const title = content.split('\n')[0].replace(/[#*【】⚡🔥💡✨]/g, '').trim().substring(0, 20);
            await page.evaluate((el, t) => {
                el.value = t; el.dispatchEvent(new Event('input', { bubbles: true }));
            }, titleInput, title);
            await sleep(500);
        } catch (_) {}

        await clickByText(page, '发布');
        await sleep(7000);

        return { ok: true, url: page.url() };

    } catch (err) {
        const msg = err.message.split('\n')[0];
        logPub(`发布错误: ${msg}`);
        return { ok: false, error: msg };
    } finally {
        if (browser) await browser.close().catch(() => {});
    }
}

async function processQueueItem(row) {
    const queueId = row.id;
    const userId = row.user_id;
    const accountId = row.account_id;
    const content = row.content;
    const imagePath = row.image_path;

    const userRow = db.prepare("SELECT tokens FROM users WHERE id = ?").get(userId);
    if (!userRow || userRow.tokens < 2) {
        db.prepare("UPDATE post_queue SET status = 'failed', error_msg = '积分不足' WHERE id = ?").run(queueId);
        logPub(`跳过 queue=${queueId}：积分不足`);
        return;
    }

    const accRow = db.prepare("SELECT profile_dir FROM accounts WHERE id = ? AND user_id = ? AND is_active = 1").get(accountId, userId);
    if (!accRow) {
        db.prepare("UPDATE post_queue SET status = 'failed', error_msg = '账号不存在或已禁用' WHERE id = ?").run(queueId);
        return;
    }

    const profileDir = accRow.profile_dir;
    db.prepare("UPDATE post_queue SET status = 'running' WHERE id = ?").run(queueId);
    logPub(`发帖 queue=${queueId} account=${accountId}`);

    const result = await xiaohongshuPost(content, profileDir, imagePath, accountId);
    if (result.ok) {
        db.prepare("UPDATE users SET tokens = tokens - 2, tokens_used_today = tokens_used_today + 1 WHERE id = ?").run(userId);
        db.prepare("UPDATE accounts SET post_count = post_count + 1, last_posted_at = datetime('now', 'localtime') WHERE id = ?").run(accountId);
        const pubUrl = result.url || "published";
        db.prepare("UPDATE post_queue SET status = 'published', published_at = datetime('now', 'localtime'), published_url = ? WHERE id = ?").run(pubUrl, queueId);
        logPub(`成功 queue=${queueId}`);
    } else {
        const errMsg = result.error || "unknown error";
        db.prepare("UPDATE post_queue SET status = 'failed', error_msg = ? WHERE id = ?").run(errMsg, queueId);
        logPub(`失败 queue=${queueId} err=${errMsg}`);
    }
}

async function runPublishCycle() {
    const rows = db.prepare(`
        SELECT q.id, q.user_id, q.account_id, q.content, q.image_path 
        FROM post_queue q 
        JOIN accounts a ON a.id = q.account_id AND a.user_id = q.user_id AND a.is_active = 1 
        WHERE q.status = 'pending' AND (q.publish_at = 'now' OR q.publish_at <= datetime('now', 'localtime')) 
        ORDER BY q.created_at ASC LIMIT 5
    `).all();

    for (const row of rows) {
        await processQueueItem(row);
        await sleep(3000);
    }
}

async function startPublishEngine() {
    logPub("发布引擎启动");
    while (true) {
        await runPublishCycle();
        await sleep(30000);
    }
}

module.exports = {
    startPublishEngine
};
