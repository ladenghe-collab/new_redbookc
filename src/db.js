const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dbPath = process.env.DB_PATH || path.join(__dirname, '../redbookc.db');
const db = new Database(dbPath, { verbose: console.log });

// Initialize tables
db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        tokens INTEGER DEFAULT 50,
        tokens_used_today INTEGER DEFAULT 0,
        post_language TEXT DEFAULT 'zh',
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        profile_dir TEXT NOT NULL,
        daily_post_limit INTEGER DEFAULT 2,
        interval_min INTEGER DEFAULT 360,
        interval_max INTEGER DEFAULT 1440,
        is_active INTEGER DEFAULT 1,
        last_posted_at TEXT,
        post_count INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS post_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        account_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        image_path TEXT DEFAULT '',
        platform TEXT DEFAULT 'xiaohongshu',
        status TEXT DEFAULT 'pending',
        publish_at TEXT DEFAULT (datetime('now', 'localtime')),
        published_at TEXT,
        published_url TEXT,
        error_msg TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recharge_pending (
        user_id INTEGER PRIMARY KEY,
        amount REAL NOT NULL,
        balance_before REAL NOT NULL,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );
`);

console.log('[RedBookC] 数据库初始化完成');

module.exports = db;
