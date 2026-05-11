const db = require('./db');
const { v4: uuidv4 } = require('uuid');

function jsonOk(res, data, cookieHdr = null) {
    if (cookieHdr) {
        res.setHeader('Set-Cookie', cookieHdr);
    }
    return res.status(200).json(data);
}

function jsonErr(res, msg, status = 400) {
    return res.status(status).json({ ok: false, error: msg });
}

function generateToken() {
    return uuidv4();
}

function getSessionUid(req) {
    const token = req.cookies['session'];
    if (!token) return null;

    const session = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token);
    if (!session) return null;

    if (Date.now() / 1000 > session.expires_at) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
        return null;
    }
    return session.user_id;
}

function authMiddleware(req, res, next) {
    const uid = getSessionUid(req);
    if (!uid) {
        return jsonErr(res, 'unauthorized', 401);
    }
    req.uid = uid;
    next();
}

module.exports = {
    jsonOk,
    jsonErr,
    generateToken,
    getSessionUid,
    authMiddleware
};
