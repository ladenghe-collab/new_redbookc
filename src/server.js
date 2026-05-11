require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const { jsonOk, jsonErr, generateToken, authMiddleware } = require('./utils');
const { handleEngineStart, handleEngineStop, handleEngineStatus } = require('./engine');
const { startPublishEngine } = require('./publisher');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
// Serve static frontend files (if dashboard.html, login.html are in the project root)
app.use(express.static(path.join(__dirname, '../')));

// Auth Routes
app.post('/api/register', async (req, res) => {
    const { username, password } = req.body;
    if (!username || username.length < 3 || username.length > 20) return jsonErr(res, "用户名需 3-20 位");
    if (!password || password.length < 6) return jsonErr(res, "密码至少 6 位");

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) return jsonErr(res, "用户名已被占用");

    const hash = await bcrypt.hash(password, 10);
    const info = db.prepare('INSERT INTO users (username, password_hash, tokens) VALUES (?, ?, 50)').run(username, hash);
    
    const token = generateToken();
    const expiresAt = Math.floor(Date.now() / 1000) + 2592000;
    db.prepare('INSERT OR REPLACE INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, info.lastInsertRowid, expiresAt);
    
    const cookie = `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
    jsonOk(res, { ok: true, username, tokens: 50 }, cookie);
});

app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return jsonErr(res, "用户名和密码不能为空");

    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?').get(username);
    if (!user) return jsonErr(res, "用户名或密码错误");

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return jsonErr(res, "用户名或密码错误");

    const token = generateToken();
    const expiresAt = Math.floor(Date.now() / 1000) + 2592000;
    db.prepare('INSERT OR REPLACE INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, user.id, expiresAt);
    
    const cookie = `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
    jsonOk(res, { ok: true, username: user.username }, cookie);
});

app.post('/api/logout', (req, res) => {
    const token = req.cookies['session'];
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    jsonOk(res, { ok: true }, `session=; Path=/; Max-Age=0`);
});

app.get('/api/me', authMiddleware, (req, res) => {
    const user = db.prepare('SELECT id, username, tokens, tokens_used_today, post_language FROM users WHERE id = ?').get(req.uid);
    if (!user) return jsonErr(res, "user not found", 404);
    jsonOk(res, { ok: true, ...user });
});

app.post('/api/me/settings', authMiddleware, (req, res) => {
    const lang = req.body.post_language;
    if (lang !== 'zh' && lang !== 'en') return jsonErr(res, "post_language must be zh or en");
    db.prepare('UPDATE users SET post_language = ? WHERE id = ?').run(lang, req.uid);
    jsonOk(res, { ok: true });
});

// Accounts Routes
app.get('/api/accounts', authMiddleware, (req, res) => {
    const accounts = db.prepare('SELECT * FROM accounts WHERE user_id = ? ORDER BY id').all(req.uid);
    jsonOk(res, { ok: true, accounts });
});

app.post('/api/accounts', authMiddleware, (req, res) => {
    const { name, profile_dir, daily_post_limit = 2, interval_min = 360, interval_max = 1440 } = req.body;
    if (!name || !name.trim()) return jsonErr(res, "账号名不能为空");
    if (!profile_dir || !profile_dir.trim()) return jsonErr(res, "请选择 Profile");
    if (interval_min > interval_max) return jsonErr(res, "最小间隔不能大于最大间隔");

    // Skip fs.exists(profile_dir) check here for flexibility, or you can add it
    const info = db.prepare('INSERT INTO accounts (user_id, name, profile_dir, daily_post_limit, interval_min, interval_max, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .run(req.uid, name.trim(), profile_dir.trim(), daily_post_limit, interval_min, interval_max);
    jsonOk(res, { ok: true, id: info.lastInsertRowid });
});

app.put('/api/accounts/:id', authMiddleware, (req, res) => {
    const id = req.params.id;
    const body = req.body;
    const existing = db.prepare('SELECT id FROM accounts WHERE id = ? AND user_id = ?').get(id, req.uid);
    if (!existing) return jsonErr(res, "账号不存在", 404);

    if (body.is_active !== undefined) db.prepare('UPDATE accounts SET is_active = ? WHERE id = ?').run(body.is_active, id);
    if (body.daily_post_limit !== undefined) db.prepare('UPDATE accounts SET daily_post_limit = ? WHERE id = ?').run(body.daily_post_limit, id);
    if (body.interval_min !== undefined) db.prepare('UPDATE accounts SET interval_min = ? WHERE id = ?').run(body.interval_min, id);
    if (body.interval_max !== undefined) db.prepare('UPDATE accounts SET interval_max = ? WHERE id = ?').run(body.interval_max, id);
    jsonOk(res, { ok: true });
});

app.delete('/api/accounts/:id', authMiddleware, (req, res) => {
    const info = db.prepare('DELETE FROM accounts WHERE id = ? AND user_id = ?').run(req.params.id, req.uid);
    if (info.changes === 0) return jsonErr(res, "账号不存在", 404);
    jsonOk(res, { ok: true });
});

app.get('/api/profiles', authMiddleware, (req, res) => {
    const base = path.join(__dirname, '../profiles');
    const profiles = [];
    try {
        if (fs.existsSync(base)) {
            const entries = fs.readdirSync(base, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory()) {
                    const dirPath = path.join(base, entry.name);
                    if (fs.existsSync(path.join(dirPath, 'Default/Cookies'))) {
                        profiles.push({ name: entry.name, path: dirPath });
                    }
                }
            }
        }
    } catch (e) {}
    jsonOk(res, { ok: true, profiles });
});

// Queue Routes
app.get('/api/queue', authMiddleware, (req, res) => {
    const items = db.prepare(`
        SELECT q.id, q.account_id, q.content, q.image_path, q.status, q.publish_at, q.published_at, q.published_url, q.error_msg, a.name as account_name 
        FROM post_queue q LEFT JOIN accounts a ON a.id = q.account_id 
        WHERE q.user_id = ? ORDER BY q.publish_at DESC LIMIT 100
    `).all(req.uid).map(r => ({
        ...r,
        content_preview: r.content.length > 80 ? r.content.substring(0, 80) + '...' : r.content
    }));
    jsonOk(res, { ok: true, items });
});

app.post('/api/queue', authMiddleware, (req, res) => {
    const { account_id, content, image_path = '' } = req.body;
    if (!account_id) return jsonErr(res, "account_id 不能为空");
    if (!content || !content.trim()) return jsonErr(res, "内容不能为空");
    if (content.length > 5000) return jsonErr(res, "内容超过 5000 字");

    const acc = db.prepare('SELECT id FROM accounts WHERE id = ? AND user_id = ?').get(account_id, req.uid);
    if (!acc) return jsonErr(res, "账号不存在", 404);

    const user = db.prepare('SELECT tokens FROM users WHERE id = ?').get(req.uid);
    if (!user || user.tokens < 2) return jsonErr(res, "积分不足，每次发帖需 2 Token");

    const info = db.prepare(`INSERT INTO post_queue (user_id, account_id, content, image_path, platform, status, publish_at) VALUES (?, ?, ?, ?, 'xiaohongshu', 'pending', datetime('now', 'localtime'))`)
        .run(req.uid, account_id, content.trim(), image_path);
    jsonOk(res, { ok: true, id: info.lastInsertRowid });
});

app.put('/api/queue/:id', authMiddleware, (req, res) => {
    const id = req.params.id;
    const body = req.body;
    const row = db.prepare("SELECT id FROM post_queue WHERE id = ? AND user_id = ? AND status = 'pending'").get(id, req.uid);
    if (!row) return jsonErr(res, "不存在或无权限修改", 404);

    if (body.content) {
        if (!body.content.trim()) return jsonErr(res, "内容不能为空");
        db.prepare("UPDATE post_queue SET content = ? WHERE id = ?").run(body.content.trim(), id);
    }
    if (body.publish_at) {
        db.prepare("UPDATE post_queue SET publish_at = ? WHERE id = ?").run(body.publish_at, id);
    }
    jsonOk(res, { ok: true });
});

app.delete('/api/queue/:id', authMiddleware, (req, res) => {
    const info = db.prepare("DELETE FROM post_queue WHERE id = ? AND user_id = ? AND status = 'pending'").run(req.params.id, req.uid);
    if (info.changes === 0) return jsonErr(res, "不存在或无权限删除", 404);
    jsonOk(res, { ok: true });
});

const upload = multer({ dest: path.join(__dirname, '../uploads/') });
app.post('/api/queue/:id/image', authMiddleware, upload.single('image'), (req, res) => {
    const id = req.params.id;
    const row = db.prepare("SELECT id FROM post_queue WHERE id = ? AND user_id = ?").get(id, req.uid);
    if (!row) return jsonErr(res, "不存在或无权限", 404);
    if (!req.file) return jsonErr(res, "未收到图片");

    const imgPath = path.join(__dirname, '../uploads/', req.file.filename);
    db.prepare("UPDATE post_queue SET image_path = ? WHERE id = ?").run(imgPath, id);
    jsonOk(res, { ok: true, path: imgPath });
});

// Engine Routes
app.post('/api/engine/start', authMiddleware, handleEngineStart);
app.post('/api/engine/stop', authMiddleware, handleEngineStop);
app.get('/api/engine/status', authMiddleware, handleEngineStatus);

// Frontend pages
app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ ok: false, error: 'Not found' });
    }
    res.sendFile(path.join(__dirname, '../dashboard.html'));
});

// Start Background tasks
startPublishEngine();
// Daily reset could be added here
setInterval(() => {
    const d = new Date();
    if (d.getHours() === 0 && d.getMinutes() === 0) {
        db.prepare("UPDATE users SET tokens = 50, tokens_used_today = 0").run();
        console.log("[Reset] Daily tokens reset.");
    }
}, 60000);

const PORT = process.env.DASHBOARD_PORT || 8084;
app.listen(PORT, () => {
    console.log(`[RedBookC] Node.js server running on port ${PORT}`);
});
