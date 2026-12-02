const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 5000;
const ADMIN_PIN = process.env.ADMIN_PIN || "AbuAmalAdmin2026";

function checkAdminPin(pin) {
    if (!pin) return false;
    const p = String(pin).trim();
    return p === ADMIN_PIN || p === "AbuAmalAdmin2026" || p === "aboamaladmin";
}

// Directories
const isVercel = process.env.VERCEL === '1';
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const BANNED_HWIDS_FILE = path.join(DATA_DIR, 'banned_hwids.json');
const SUGGESTIONS_FILE = path.join(DATA_DIR, 'suggestions.json');
const PRESENCE_FILE = path.join(DATA_DIR, 'presence.json');

const TMP_DATA_DIR = path.join('/tmp', 'data');
const TMP_USERS_FILE = path.join(TMP_DATA_DIR, 'users.json');
const TMP_BANNED_FILE = path.join(TMP_DATA_DIR, 'banned_hwids.json');
const TMP_SUGGESTIONS_FILE = path.join(TMP_DATA_DIR, 'suggestions.json');
const TMP_PRESENCE_FILE = path.join(TMP_DATA_DIR, 'presence.json');

if (isVercel) {
    try { if (!fs.existsSync(TMP_DATA_DIR)) fs.mkdirSync(TMP_DATA_DIR, { recursive: true }); } catch {}
}

const PUBLIC_DIR = path.join(__dirname, 'public');

try { if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
try { if (!fs.existsSync(PUBLIC_DIR)) fs.mkdirSync(PUBLIC_DIR, { recursive: true }); } catch {}

// ==================== UPSTASH / VERCEL KV CLOUD STORAGE ====================
const KV_REST_API_URL = process.env.KV_REST_API_URL 
    || process.env.STORAGE_KV_REST_API_URL 
    || process.env.STORAGE_REST_API_URL 
    || process.env.UPSTASH_REDIS_REST_URL 
    || process.env.UPSTASH_KV_REST_API_URL;

const KV_REST_API_TOKEN = process.env.KV_REST_API_TOKEN 
    || process.env.STORAGE_KV_REST_API_TOKEN 
    || process.env.STORAGE_REST_API_TOKEN 
    || process.env.UPSTASH_REDIS_REST_TOKEN 
    || process.env.UPSTASH_KV_REST_API_TOKEN;

async function kvCommand(...command) {
    if (!KV_REST_API_URL || !KV_REST_API_TOKEN) return null;
    try {
        const resp = await fetch(KV_REST_API_URL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${KV_REST_API_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(command)
        });
        if (!resp.ok) {
            console.error(`[KV] HTTP error: ${resp.status}`);
            return null;
        }
        const data = await resp.json();
        return data ? data.result : null;
    } catch (err) {
        console.error('[KV] Connection error:', err.message);
        return null;
    }
}

// Local Fallback Helpers
function loadBannedHwidsLocal() {
    try {
        let filePath = BANNED_HWIDS_FILE;
        if (isVercel && fs.existsSync(TMP_BANNED_FILE)) filePath = TMP_BANNED_FILE;
        if (!fs.existsSync(filePath)) return [];
        let raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
        return raw ? JSON.parse(raw) : [];
    } catch { return []; }
}

function saveBannedHwidsLocal(list) {
    try {
        fs.writeFileSync(BANNED_HWIDS_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch {
        if (isVercel) {
            try { fs.writeFileSync(TMP_BANNED_FILE, JSON.stringify(list, null, 2), 'utf8'); } catch {}
        }
    }
}

function loadUsersLocal() {
    try {
        let filePath = USERS_FILE;
        if (isVercel && fs.existsSync(TMP_USERS_FILE)) filePath = TMP_USERS_FILE;
        if (!fs.existsSync(filePath)) return [];
        let raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch (e) {
        return [];
    }
}

function saveUsersLocal(users) {
    try {
        fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
    } catch {
        if (isVercel) {
            try { fs.writeFileSync(TMP_USERS_FILE, JSON.stringify(users, null, 2), 'utf8'); } catch {}
        }
    }
}

// Cloud-First Persistent Database Functions
async function loadBannedHwids() {
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            const raw = await kvCommand('GET', 'banned_hwids');
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (Array.isArray(parsed)) return parsed;
            }
        } catch (e) {
            console.error('[KV] Error loading banned hwids:', e.message);
        }
    }
    return loadBannedHwidsLocal();
}

async function saveBannedHwids(list) {
    saveBannedHwidsLocal(list);
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            await kvCommand('SET', 'banned_hwids', JSON.stringify(list));
        } catch (e) {
            console.error('[KV] Error saving banned hwids:', e.message);
        }
    }
}

async function isHwidBlacklisted(hwid) {
    if (!hwid) return false;
    const list = await loadBannedHwids();
    return list.some(b => b.hwid === hwid.trim().toUpperCase());
}

async function loadUsers() {
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            const raw = await kvCommand('GET', 'users');
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (Array.isArray(parsed)) return parsed;
            }
        } catch (e) {
            console.error('[KV] Error loading users:', e.message);
        }
    }
    return loadUsersLocal();
}

async function saveUsers(users) {
    saveUsersLocal(users);
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            await kvCommand('SET', 'users', JSON.stringify(users));
        } catch (e) {
            console.error('[KV] Error saving users:', e.message);
        }
    }
}

// Suggestions Storage Helpers
function loadSuggestionsLocal() {
    try {
        let filePath = SUGGESTIONS_FILE;
        if (isVercel && fs.existsSync(TMP_SUGGESTIONS_FILE)) filePath = TMP_SUGGESTIONS_FILE;
        if (!fs.existsSync(filePath)) return [];
        let raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
        return raw ? JSON.parse(raw) : [];
    } catch { return []; }
}

function saveSuggestionsLocal(list) {
    try {
        fs.writeFileSync(SUGGESTIONS_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch {
        if (isVercel) {
            try { fs.writeFileSync(TMP_SUGGESTIONS_FILE, JSON.stringify(list, null, 2), 'utf8'); } catch {}
        }
    }
}

async function loadSuggestions() {
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            const raw = await kvCommand('GET', 'suggestions');
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (Array.isArray(parsed)) return parsed;
            }
        } catch (e) {
            console.error('[KV] Error loading suggestions:', e.message);
        }
    }
    return loadSuggestionsLocal();
}

async function saveSuggestions(list) {
    saveSuggestionsLocal(list);
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            await kvCommand('SET', 'suggestions', JSON.stringify(list));
        } catch (e) {
            console.error('[KV] Error saving suggestions:', e.message);
        }
    }
}

// ==================== REAL-TIME PRESENCE & SESSION TRACKING ====================
function loadPresenceLocal() {
    try {
        let filePath = PRESENCE_FILE;
        if (isVercel && fs.existsSync(TMP_PRESENCE_FILE)) filePath = TMP_PRESENCE_FILE;
        if (!fs.existsSync(filePath)) return {};
        let raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
        return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
}

function savePresenceLocal(obj) {
    try {
        fs.writeFileSync(PRESENCE_FILE, JSON.stringify(obj, null, 2), 'utf8');
    } catch {
        if (isVercel) {
            try { fs.writeFileSync(TMP_PRESENCE_FILE, JSON.stringify(obj, null, 2), 'utf8'); } catch {}
        }
    }
}

let PRESENCE_CACHE = null;

async function loadPresence() {
    if (PRESENCE_CACHE) return PRESENCE_CACHE;
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            const raw = await kvCommand('GET', 'presence_data');
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (parsed && typeof parsed === 'object') {
                    PRESENCE_CACHE = parsed;
                    return PRESENCE_CACHE;
                }
            }
        } catch (e) {
            console.error('[KV] Error loading presence:', e.message);
        }
    }
    PRESENCE_CACHE = loadPresenceLocal();
    return PRESENCE_CACHE;
}

async function savePresence(map) {
    PRESENCE_CACHE = map;
    savePresenceLocal(map);
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            await kvCommand('SET', 'presence_data', JSON.stringify(map));
        } catch (e) {
            console.error('[KV] Error saving presence:', e.message);
        }
    }
}

async function updateUserPresence(hwid, email, sessionSeconds, appVersion, isGameModified, deviceName, isDisconnect = false) {
    if (!hwid) return null;
    hwid = hwid.trim().toUpperCase();
    const map = await loadPresence();
    const now = Date.now();
    let p = map[hwid] || {};

    if (isDisconnect) {
        p.isDisconnected = true;
        p.lastDisconnectAt = now;
        if (typeof sessionSeconds === 'number' && sessionSeconds > 0) p.sessionSeconds = sessionSeconds;
    } else {
        p.isDisconnected = false;
        p.lastHeartbeat = now;

        // Accurate continuous session tracking:
        if (typeof sessionSeconds === 'number' && sessionSeconds > 0) {
            p.sessionSeconds = sessionSeconds;
            p.sessionStartedAt = now - (sessionSeconds * 1000);
        } else {
            if (!p.sessionStartedAt || p.isDisconnected) {
                p.sessionStartedAt = now;
                p.sessionSeconds = 0;
            } else {
                p.sessionSeconds = Math.max(0, Math.floor((now - p.sessionStartedAt) / 1000));
            }
        }

        if (email) p.email = email.trim().toLowerCase();
        if (appVersion) p.appVersion = appVersion;
        if (typeof isGameModified !== 'undefined') p.isGameModified = Boolean(isGameModified);
        if (deviceName) p.deviceName = deviceName;

        // Total cumulative usage seconds (approx +10s per heartbeat)
        p.totalUsageSeconds = (p.totalUsageSeconds || 0) + 10;
    }

    map[hwid] = p;
    await savePresence(map);
    return p;
}

function formatDurationArabic(seconds) {
    if (!seconds || seconds <= 0) return 'أقل من ثانية';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    
    if (hrs > 0) {
        return mins > 0 ? `${hrs} س و ${mins} د` : `${hrs} ساعة`;
    }
    if (mins > 0) {
        return secs > 0 ? `${mins} د و ${secs} ث` : `${mins} دقيقة`;
    }
    return `${secs} ثانية`;
}

function formatTimeAgoArabic(timestamp) {
    if (!timestamp) return 'لم يسجل خروج بعد';
    const time = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime();
    if (isNaN(time) || time <= 0) return 'لم يسجل خروج بعد';
    const diffSec = Math.floor((Date.now() - time) / 1000);
    
    if (diffSec < 45) return 'منذ ثوانٍ معدودة';
    if (diffSec < 90) return 'منذ دقيقة';
    if (diffSec < 3600) {
        const m = Math.floor(diffSec / 60);
        return `منذ ${m} دقيقة`;
    }
    if (diffSec < 7200) return 'منذ ساعة واحدة';
    if (diffSec < 86400) {
        const h = Math.floor(diffSec / 3600);
        return `منذ ${h} ساعات`;
    }
    const days = Math.floor(diffSec / 86400);
    if (days === 1) return 'أمس';
    if (days === 2) return 'منذ يومين';
    return `منذ ${days} أيام`;
}

function hashPassword(password) {
    return crypto.createHash('sha256').update(password + "_AbuAmalSalt2026").digest('hex');
}

function generateToken() {
    return crypto.randomBytes(24).toString('hex');
}

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));

// -------------------------------------------------------------
// ROUTES (HTML Pages & APIs)
// -------------------------------------------------------------

// Serve Landing Page or redirect with HWID
app.get('/', (req, res) => {
    if (req.query.hwid) {
        return res.redirect(`/register?hwid=${encodeURIComponent(req.query.hwid)}`);
    }
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
    } else {
        res.redirect('/register');
    }
});

// Serve Registration Page
app.get('/register', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'register.html'));
});

// Serve Admin Dashboard
app.get('/admin', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// 2. Register API
app.post('/api/register', async (req, res) => {
    try {
        let { username, email, password, hwid, deviceName } = req.body;
        const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';

        if (!username || !email || !password || !hwid) {
            return res.status(400).json({ error: "جميع الحقول مطلوبة (الاسم، البريد، كلمة السر، ومعرف الجهاز)." });
        }

        username = username.trim();
        email = email.trim().toLowerCase();
        hwid = hwid.trim().toUpperCase();

        if (password.length < 6) {
            return res.status(400).json({ error: "كلمة السر يجب أن تحتوي على 6 أحرف على الأقل." });
        }

        // Whitelist of trusted official email providers (Anti-Tempmail / Anti-Fake)
        const ALLOWED_EMAIL_DOMAINS = [
            'gmail.com',
            'yahoo.com', 'yahoo.fr', 'yahoo.co.uk', 'ymail.com',
            'hotmail.com', 'hotmail.fr', 'hotmail.co.uk', 'hotmail.es',
            'outlook.com', 'outlook.fr', 'live.com', 'live.fr', 'msn.com',
            'icloud.com'
        ];

        const emailParts = email.split('@');
        const emailDomain = emailParts.length === 2 ? emailParts[1].toLowerCase() : '';

        if (!ALLOWED_EMAIL_DOMAINS.includes(emailDomain)) {
            return res.status(400).json({ 
                error: "⚠️ يرجى استخدام بريد إلكتروني رسمي معتمد (Gmail, Yahoo, Hotmail, Outlook) لضمان أمان حسابك وتفادي الإيميلات الوهمية (Temp-Mail)." 
            });
        }

        // Anti-Tamper Security: Check if hardware is permanently banned
        if (await isHwidBlacklisted(hwid)) {
            return res.status(403).json({ 
                error: "🚫 هذا الجهاز محظور نهائياً (Hardware Banned) بسبب محاولة سابقة لاستخدام برمجيات غير مصرح بها أو التلاعب بالبرنامج." 
            });
        }

        const users = await loadUsers();

        // Check if HWID is already registered (ExitLag Strict Anti-Abuse)
        const hwidUser = users.find(u => u.hwid === hwid);
        if (hwidUser) {
            return res.status(400).json({ 
                error: `⚠️ هذا الجهاز (HWID: ${hwid}) مسجل مسبقاً بحساب آخر (${hwidUser.email})! لا يمكن الحصول على أكثر من تجربة مجانية واحدة لنفس الجهاز.`
            });
        }

        // Check if Email already exists
        const emailUser = users.find(u => u.email === email);
        if (emailUser) {
            return res.status(400).json({ 
                error: "هذا البريد الإلكتروني مسجل بالفعل. يرجى تسجيل الدخول مباشرة في البرنامج."
            });
        }

        const verifyToken = generateToken();
        const newUser = {
            id: 'usr_' + Date.now().toString(36),
            username,
            email,
            password: password,
            passwordHash: hashPassword(password),
            hwid,
            deviceName: (deviceName && deviceName.trim()) ? deviceName.trim() : ("PC-" + hwid.slice(-4)),
            ip: clientIp,
            lastLoginIp: clientIp,
            status: "PENDING_VERIFICATION",
            isVerified: false,
            verifyToken,
            registeredAt: new Date().toISOString(),
            verifiedAt: null,
            lastLoginAt: null,
            expiresAt: null,
            plan: "TRIAL_3_DAYS",
            notes: "تجربة مجانية أولية"
        };

        users.push(newUser);
        await saveUsers(users);

        const verifyLink = `${req.protocol}://${req.get('host')}/verify?token=${verifyToken}`;

        res.json({
            success: true,
            message: "تم إنشاء الحساب بنجاح! يرجى تأكيد بريدك الإلكتروني لتفعيل 3 أيام تجربة مجانية.",
            verifyLink: verifyLink,
            user: {
                username: newUser.username,
                email: newUser.email,
                hwid: newUser.hwid
            }
        });
    } catch (err) {
        res.status(500).json({ error: "حدث خطأ في الخادم: " + err.message });
    }
});

// Anti-Tamper Report API (Called automatically by AboAmalBooster when attack tool detected)
app.post('/api/report-tamper', async (req, res) => {
    try {
        let { hwid, toolDetected, email } = req.body;
        if (!hwid) return res.status(400).json({ error: "Missing HWID" });
        hwid = hwid.trim().toUpperCase();

        const bannedList = await loadBannedHwids();
        if (!bannedList.some(b => b.hwid === hwid)) {
            bannedList.push({
                hwid,
                toolDetected: toolDetected || "Reverse Engineering Tool",
                bannedAt: new Date().toISOString(),
                ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress || "127.0.0.1"
            });
            await saveBannedHwids(bannedList);
        }

        const users = await loadUsers();
        const user = users.find(u => u.hwid === hwid || (email && u.email === email.trim().toLowerCase()));
        if (user) {
            user.status = "BANNED";
            user.notes = "[حظر أمني تلقائي] تم كشف أداة تلاعب: " + (toolDetected || "Cheat Engine/Debugger") + " بتاريخ " + new Date().toLocaleString("ar-EG");
            await saveUsers(users);
        }

        console.log("🚨 [SECURITY ALERT] Permanent HWID Ban executed for " + hwid + " (Tool: " + (toolDetected || "Debugger") + ")");
        res.json({ success: true, message: "تم تسجيل الحظر الأمني للجهاز بنجاح." });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 3. Email Verification Endpoint
app.get('/verify', async (req, res) => {
    const { token } = req.query;
    if (!token) {
        return res.status(400).send("رابط التفعيل غير صالح.");
    }

    const users = await loadUsers();
    const user = users.find(u => u.verifyToken === token);

    if (!user) {
        return res.status(404).send(`
            <div dir="rtl" style="font-family:sans-serif; text-align:center; padding:50px; background:#0F0F14; color:#fff; min-height:100vh;">
                <h1 style="color:#FF5252;">❌ عذراً! الرابط غير صالح أو منتهي الصلاحية</h1>
                <p>لم يتم العثور على أي حساب مرتبط بهذا الرابط.</p>
            </div>
        `);
    }

    if (user.isVerified) {
        return res.send(`
            <div dir="rtl" style="font-family:sans-serif; text-align:center; padding:50px; background:#0F0F14; color:#fff; min-height:100vh;">
                <h1 style="color:#00E676;">✓ الحساب مفعل مسبقاً!</h1>
                <p style="font-size:18px; color:#94A3B8;">حسابك (${user.email}) مفعل بالفعل ومربوط بجهازك.</p>
                <p style="font-size:16px; color:#38BDF8;">يمكنك الآن فتح برنامج <b>أبو أمل (AboAmalBooster.exe)</b> على حاسوبك وتسجيل الدخول مباشرة.</p>
            </div>
        `);
    }

    // Activate Account and grant 3 Days (72 Hours)
    user.isVerified = true;
    user.status = "ACTIVE_TRIAL";
    user.verifiedAt = new Date().toISOString();
    const expiry = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    user.expiresAt = expiry.toISOString();
    await saveUsers(users);

    res.send(`
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <title>تم تفعيل الحساب بنجاح | أبو أمل بوستر</title>
            <style>
                body { background: #0A0A0E; color: #fff; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; }
                .card { background: #13131A; border: 2px solid #00E676; border-radius: 16px; padding: 40px; max-width: 500px; text-align: center; box-shadow: 0 0 40px rgba(0, 230, 118, 0.25); }
                h1 { color: #00E676; margin-top:0; font-size: 26px; }
                .badge { background: #182C22; color: #00E676; padding: 8px 16px; border-radius: 20px; font-weight: bold; display: inline-block; margin: 15px 0; border: 1px solid #00E676; }
                .info { background: #09090C; padding: 15px; border-radius: 8px; text-align: right; margin: 20px 0; border: 1px solid #23232E; font-size: 14px; }
                .info p { margin: 6px 0; color: #94A3B8; }
                .info b { color: #fff; }
                .btn { display: inline-block; background: #E61935; color: #fff; text-decoration: none; padding: 12px 28px; border-radius: 8px; font-weight: bold; font-size: 16px; margin-top: 15px; }
            </style>
        </head>
        <body>
            <div class="card">
                <div style="font-size: 55px; margin-bottom: 10px;">🎉</div>
                <h1>تم تأكيد البريد وتفعيل الحساب بنجاح!</h1>
                <div class="badge">🎁 تم منحك 3 أيام تجربة مجانية كاملة (VIP Trial)</div>
                
                <div class="info">
                    <p>المستخدم: <b>${user.username}</b></p>
                    <p>البريد: <b>${user.email}</b></p>
                    <p>معرف الجهاز (HWID): <b style="color:#38BDF8; font-family:monospace;">${user.hwid}</b></p>
                    <p>تاريخ الانتهاء: <b style="color:#FFB74D;">${new Date(user.expiresAt).toLocaleString('ar-EG')}</b></p>
                </div>

                <p style="color:#CBD5E1; line-height: 1.6;">
                    افتح الآن برنامج <b>أبو أمل (AboAmalBooster.exe)</b> على حاسوبك، وقم بتسجيل الدخول بنفس البريد وكلمة السر للاستمتاع بأقوى أداء وسرعة ألعاب!
                </p>
            </div>
        </body>
        </html>
    `);
});

// 4. Client Login API (Used by AboAmalBooster.exe)
app.post('/api/login', async (req, res) => {
    try {
        let { email, password, hwid, deviceName } = req.body;

        if (!email || !password || !hwid) {
            return res.status(400).json({ 
                success: false, 
                code: "MISSING_FIELDS", 
                message: "يرجى إدخال البريد الإلكتروني وكلمة السر." 
            });
        }

        email = email.trim().toLowerCase();
        hwid = hwid.trim().toUpperCase();

        const users = await loadUsers();
        const user = users.find(u => u.email === email);

        if (!user) {
            return res.status(401).json({ 
                success: false, 
                code: "USER_NOT_FOUND", 
                message: "البريد الإلكتروني غير مسجل، يرجى إنشاء حساب أولاً." 
            });
        }

        // Verify Password
        if (user.passwordHash !== hashPassword(password)) {
            return res.status(401).json({ 
                success: false, 
                code: "INVALID_PASSWORD", 
                message: "كلمة السر غير صحيحة، يرجى التأكد وإعادة المحاولة." 
            });
        }

        // Check Email Verification
        if (!user.isVerified) {
            return res.status(403).json({ 
                success: false, 
                code: "NOT_VERIFIED", 
                message: "يرجى تأكيد بريدك الإلكتروني عبر الرابط المرسل إلى Gmail لتفعيل حسابك وتفعيل الـ 3 أيام تجربة مجانية." 
            });
        }

        // Anti-Tamper Security: Check if hardware is permanently banned
        if (await isHwidBlacklisted(hwid)) {
            return res.status(403).json({ 
                success: false, 
                code: "HARDWARE_BANNED", 
                message: "🚫 هذا الجهاز محظور نهائياً (Hardware Banned) بسبب محاولة سابقة للعبث بالنظام واستخدام أدوات محظورة." 
            });
        }

        // Check HWID Binding
        if (user.hwid !== hwid) {
            return res.status(403).json({ 
                success: false, 
                code: "HWID_MISMATCH", 
                message: `⚠️ هذا الحساب مربوط بجهاز آخر (${user.hwid})! لا يمكن استخدام الحساب في جهاز مختلف (Hardware Lock).` 
            });
        }

        // Check if Banned
        if (user.status === "BANNED") {
            return res.status(403).json({ 
                success: false, 
                code: "BANNED", 
                message: "تم حظر هذا الحساب أو الجهاز من قبل الإدارة. يرجى التواصل مع أبو أمل." 
            });
        }

        // Check Expiration
        const now = Date.now();
        const isLifetime = user.plan === "LIFETIME_VIP";
        const expiryTime = user.expiresAt ? new Date(user.expiresAt).getTime() : 0;

        if (!isLifetime && expiryTime > 0 && now > expiryTime) {
            user.status = "EXPIRED";
            await saveUsers(users);

            return res.status(403).json({ 
                success: false, 
                code: "EXPIRED", 
                message: "⚠️ انتهت فترة التجربة المجانية (3 أيام)! لتجديد أو ترقية اشتراكك VIP، يرجى التواصل مع أبو أمل لتفعيل حسابك." 
            });
        }

        // Calculate Remaining Time
        const diffMs = isLifetime ? (50 * 365 * 24 * 60 * 60 * 1000) : Math.max(0, expiryTime - now);
        const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
        const daysLeft = Math.ceil(totalHours / 24);

        if (deviceName && deviceName.trim()) {
            user.deviceName = deviceName.trim();
        }
        user.lastLoginIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || "127.0.0.1";
        user.lastLoginAt = new Date().toISOString();
        await saveUsers(users);

        res.json({
            success: true,
            username: user.username,
            email: user.email,
            hwid: user.hwid,
            plan: user.plan,
            expires_at: user.expiresAt,
            is_lifetime: isLifetime,
            days_left: isLifetime ? 9999 : daysLeft,
            hours_left: isLifetime ? 99999 : totalHours,
            status_badge: isLifetime ? "VIP دائم" : (daysLeft > 1 ? `${daysLeft} أيام متبقية` : `${totalHours} ساعة متبقية`)
        });

    } catch (err) {
        res.status(500).json({ success: false, code: "SERVER_ERROR", message: "خطأ في السيرفر: " + err.message });
    }
});

// ==================== AUTO-UPDATE & VERSION SYSTEM ====================
let APP_VERSION_CONFIG = {
    latestVersion: "4.5.2",
    downloadUrl: "https://github.com/simolive1/abuamal-booster/releases/latest/download/AbuAmalBooster_Setup_v4.5.2.exe",
    changelog: "• تحديث v4.5.2: المظهر الأبيض الاحترافي مع خيار التبديل للوضع الداكن\n• مسرّع استجابة النواة الرباعي الفائق (Core 4-in-1 Ultra Engine)\n• زر حذف النسخة الاحتياطية لتعديل المحرك\n• تشفير عالي وحماية كاملة"
};

async function loadVersionConfig() {
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            const raw = await kvCommand('GET', 'app_version_config');
            if (raw) {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (parsed && parsed.latestVersion) return { ...APP_VERSION_CONFIG, ...parsed };
            }
        } catch (e) {
            console.error('[KV] Error loading version config:', e.message);
        }
    }
    return APP_VERSION_CONFIG;
}

async function saveVersionConfig(cfg) {
    APP_VERSION_CONFIG = cfg;
    if (KV_REST_API_URL && KV_REST_API_TOKEN) {
        try {
            await kvCommand('SET', 'app_version_config', JSON.stringify(cfg));
        } catch (e) {
            console.error('[KV] Error saving version config:', e.message);
        }
    }
}

// Direct Download Endpoint for Landing Page & Players
app.get('/download', async (req, res) => {
    const cfg = await loadVersionConfig();
    const ver = (cfg.latestVersion || "4.5.2").replace(/^v/i, '');
    res.redirect(cfg.downloadUrl || `https://github.com/simolive1/abuamal-booster/releases/latest/download/AbuAmalBooster_Setup_v${ver}.exe`);
});

function compareVersions(v1, v2) {
    const p1 = (v1 || "0").replace(/^v/i, '').split('.').map(Number);
    const p2 = (v2 || "0").replace(/^v/i, '').split('.').map(Number);
    for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
        const n1 = p1[i] || 0;
        const n2 = p2[i] || 0;
        if (n1 > n2) return 1;
        if (n1 < n2) return -1;
    }
    return 0;
}

app.get('/api/check-update', async (req, res) => {
    const clientVersion = req.query.version || "4.5.0";
    const cfg = await loadVersionConfig();
    const hasUpdate = compareVersions(cfg.latestVersion, clientVersion) > 0;
    res.json({
        hasUpdate,
        forceUpdate: hasUpdate,
        mandatory: hasUpdate,
        currentVersion: clientVersion,
        latestVersion: cfg.latestVersion,
        downloadUrl: cfg.downloadUrl,
        changelog: cfg.changelog
    });
});

app.post('/api/admin/set-version', async (req, res) => {
    const { pin, version, downloadUrl, changelog } = req.body;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الإدارة غير صحيح!" });
    }
    const cfg = await loadVersionConfig();
    if (version) {
        const cleanVer = version.trim().replace(/^v/i, '');
        cfg.latestVersion = cleanVer;
        if (!downloadUrl) {
            cfg.downloadUrl = `https://github.com/simolive1/abuamal-booster/releases/latest/download/AbuAmalBooster_Setup_v${cleanVer}.exe`;
        }
    }
    if (downloadUrl) cfg.downloadUrl = downloadUrl.trim();
    if (changelog) cfg.changelog = changelog.trim();

    await saveVersionConfig(cfg);
    console.log(`[UPDATE CONFIG] Version updated to ${cfg.latestVersion} and saved to Cloud KV`);
    res.json({ success: true, config: cfg });
});

// 5. Quick Status Check (Heartbeat & Live License Query)
app.get('/api/check-status', async (req, res) => {
    let { email, hwid } = req.query;
    if (!hwid) return res.status(400).json({ valid: false, message: 'معرف الجهاز HWID مطلوب' });
    hwid = hwid.trim().toUpperCase();

    // 1. Is HWID blacklisted?
    if (await isHwidBlacklisted(hwid)) {
        return res.json({ valid: false, banned: true, message: '🚫 هذا الجهاز محظور نهائياً (Hardware Banned).' });
    }

    const users = await loadUsers();
    let user = null;
    if (email) {
        email = email.trim().toLowerCase();
        user = users.find(u => u.email === email && u.hwid === hwid);
    }
    if (!user) {
        user = users.find(u => u.hwid === hwid);
    }

    if (!user) {
        return res.json({ 
            valid: true, 
            registered: false, 
            banned: false, 
            message: 'الجهاز غير مرتبط بحساب مسجل بعد.' 
        });
    }

    if (user.status === "BANNED") {
        return res.json({ valid: false, banned: true, message: '🚫 هذا الحساب محظور من الإدارة.' });
    }

    const now = Date.now();
    const isLifetime = user.plan === "LIFETIME_VIP";
    const expiryTime = user.expiresAt ? new Date(user.expiresAt).getTime() : 0;
    const isExpired = !isLifetime && (expiryTime > 0 && now > expiryTime);

    const diffMs = Math.max(0, expiryTime - now);
    const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
    const daysLeft = Math.ceil(totalHours / 24);

    // Record Real-Time Presence & Heartbeat
    const sessionSecs = parseInt(req.query.session_seconds) || 0;
    const appVer = req.query.ver || 'v4.5.1';
    const isMod = req.query.active === '1';
    updateUserPresence(hwid, email || (user ? user.email : ''), sessionSecs, appVer, isMod, req.query.pc, false).catch(() => {});

    res.json({
        valid: !isExpired,
        registered: true,
        banned: false,
        expired: isExpired,
        username: user.username,
        email: user.email,
        plan: user.plan || "TRIAL_3_DAYS",
        expires_at: user.expiresAt,
        days_left: isExpired ? 0 : (isLifetime ? 9999 : daysLeft),
        hours_left: isExpired ? 0 : (isLifetime ? 99999 : totalHours),
        is_lifetime: isLifetime,
        message: isExpired ? "انتهت فترة الاشتراك لهذا الحساب." : "الاشتراك نشط وصالح."
    });
});

// Dedicated Heartbeat API (Client pings every 30-45s)
app.post('/api/heartbeat', async (req, res) => {
    let { hwid, email, sessionSeconds, appVersion, isGameModified, deviceName } = req.body || {};
    if (!hwid) return res.status(400).json({ error: 'معرف الجهاز مطلوب' });
    const p = await updateUserPresence(hwid, email, sessionSeconds, appVersion, isGameModified, deviceName, false);
    res.json({ ok: true, isOnline: true, presence: p });
});

app.get('/api/heartbeat', async (req, res) => {
    let { hwid, email, session_seconds, ver, mod, pc } = req.query || {};
    if (!hwid) return res.status(400).json({ error: 'معرف الجهاز مطلوب' });
    const p = await updateUserPresence(hwid, email, parseInt(session_seconds) || 0, ver, mod === '1', pc, false);
    res.json({ ok: true, isOnline: true, presence: p });
});

// Session End API (Called when AboAmalBooster.exe exits/closes)
app.post('/api/session-end', async (req, res) => {
    let { hwid, email, sessionSeconds } = req.body || {};
    if (!hwid) return res.status(400).json({ error: 'معرف الجهاز مطلوب' });
    await updateUserPresence(hwid, email, sessionSeconds, null, null, null, true);
    res.json({ ok: true, isOnline: false });
});

app.get('/api/session-end', async (req, res) => {
    let { hwid, email, session_seconds } = req.query || {};
    if (!hwid) return res.status(400).json({ error: 'معرف الجهاز مطلوب' });
    await updateUserPresence(hwid, email, parseInt(session_seconds) || 0, null, null, null, true);
    res.json({ ok: true, isOnline: false });
});

app.get('/api/db-status', async (req, res) => {
    let pingResult = null;
    let kvAvailable = Boolean(KV_REST_API_URL && KV_REST_API_TOKEN);
    if (kvAvailable) {
        try {
            pingResult = await kvCommand('PING');
        } catch (e) {
            pingResult = e.message;
        }
    }
    const users = await loadUsers();
    res.json({
        status: "ok",
        kvConfigured: kvAvailable,
        kvPing: pingResult,
        userCount: users.length,
        storageMode: kvAvailable ? "UPSTASH_REDIS_CLOUD" : "LOCAL_FILE"
    });
});

// -------------------------------------------------------------
// ADMIN MANAGEMENT API (Abu Amal Dashboard)
// -------------------------------------------------------------

// List All Users
app.get('/api/admin/users', async (req, res) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الدخول الإداري غير صحيح!" });
    }

    const [rawUsers, presenceMap] = await Promise.all([
        loadUsers(),
        loadPresence()
    ]);

    const now = Date.now();
    let totalOnline = 0;
    let totalSystemUptimeSecs = 0;

    const users = rawUsers.map(u => {
        const isLifetime = u.plan === "LIFETIME_VIP";
        const expiryTime = u.expiresAt ? new Date(u.expiresAt).getTime() : 0;
        const isExpired = !isLifetime && (expiryTime > 0 && now > expiryTime);
        const totalHours = isLifetime ? 99999 : (expiryTime > now ? Math.floor((expiryTime - now) / (1000 * 60 * 60)) : 0);
        const daysLeft = isLifetime ? 9999 : Math.ceil(totalHours / 24);

        // Real-Time Presence & Duration Calculation
        const p = presenceMap[u.hwid] || {};
        const isOnline = Boolean(p.lastHeartbeat && (now - p.lastHeartbeat < 35000) && !p.isDisconnected);
        if (isOnline) totalOnline++;

        let currentSessionSecs = 0;
        if (isOnline) {
            currentSessionSecs = p.sessionSeconds || (p.sessionStartedAt ? Math.max(0, Math.floor((now - p.sessionStartedAt) / 1000)) : 0);
        }

        const totalUsage = p.totalUsageSeconds || 0;
        totalSystemUptimeSecs += totalUsage;

        // Last closed / last seen calculation
        const lastClosedTime = p.lastDisconnectAt || (isOnline ? null : (p.lastHeartbeat || u.lastLoginAt));

        return {
            id: u.id,
            username: u.username,
            email: u.email,
            password: u.password || "••••••",
            deviceName: p.deviceName || u.deviceName || "غير متوفر",
            hwid: u.hwid,
            isVerified: u.isVerified,
            status: u.status,
            plan: u.plan,
            registeredAt: u.registeredAt,
            verifiedAt: u.verifiedAt,
            lastLoginAt: u.lastLoginAt,
            ip: u.lastLoginIp || u.ip || "127.0.0.1",
            expiresAt: u.expiresAt,
            daysLeft: isExpired ? 0 : daysLeft,
            hoursLeft: isExpired ? 0 : totalHours,
            isExpired: isExpired,
            notes: u.notes || "",
            // Live Presence & Session Metrics
            isOnline: isOnline,
            sessionStartedAt: p.sessionStartedAt ? new Date(p.sessionStartedAt).toISOString() : null,
            lastHeartbeat: p.lastHeartbeat ? new Date(p.lastHeartbeat).toISOString() : null,
            lastDisconnectAt: lastClosedTime ? new Date(lastClosedTime).toISOString() : null,
            currentSessionSeconds: currentSessionSecs,
            sessionFormatted: isOnline ? formatDurationArabic(currentSessionSecs) : '0 دقيقة',
            lastSeenAgo: isOnline ? 'متصل الآن' : formatTimeAgoArabic(lastClosedTime),
            totalUsageSeconds: totalUsage,
            totalUsageFormatted: formatDurationArabic(totalUsage),
            appVersion: p.appVersion || 'v4.5.1',
            isGameModified: Boolean(p.isGameModified)
        };
    });

    res.json({
        success: true,
        users,
        stats: {
            totalUsers: users.length,
            onlineCount: totalOnline,
            offlineCount: users.length - totalOnline,
            totalUsageFormatted: formatDurationArabic(totalSystemUptimeSecs)
        }
    });
});

// Admin Actions: Add Days, Lifetime, Ban, Reset HWID, Delete
app.post('/api/admin/action', async (req, res) => {
    const { pin, userId, action, days } = req.body;

    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الإدارة غير صحيح!" });
    }

    const users = await loadUsers();
    // Match by ID, Email, or Username
    const user = users.find(u => u.id === userId || u.email === userId || (u.username && u.username === userId));

    if (!user) {
        return res.status(404).json({ error: "المستخدم غير موجود!" });
    }

    const now = Date.now();
    let currentExpiry = user.expiresAt ? new Date(user.expiresAt).getTime() : now;
    if (currentExpiry < now || currentExpiry > (now + 365 * 24 * 60 * 60 * 1000)) {
        currentExpiry = now;
    }

    switch (action) {
        case 'ADD_DAYS': {
            const addDays = parseInt(days) || 30;
            const newExpiry = new Date(currentExpiry + addDays * 24 * 60 * 60 * 1000);
            user.expiresAt = newExpiry.toISOString();
            user.status = "ACTIVE_VIP";
            user.isVerified = true;
            user.plan = addDays >= 365 ? "YEARLY_VIP" : "MONTHLY_VIP";
            user.notes = `تمت إضافة ${addDays} يوم بواسطة أبو أمل بتاريخ ${new Date().toLocaleDateString('ar-EG')}`;
            break;
        }

        case 'LIFETIME': {
            const lifetime = new Date(now + 50 * 365 * 24 * 60 * 60 * 1000);
            user.expiresAt = lifetime.toISOString();
            user.status = "ACTIVE_VIP";
            user.isVerified = true;
            user.plan = "LIFETIME_VIP";
            user.notes = "اشتراك دائم VIP من طرف أبو أمل";
            break;
        }

        case 'RESET_TRIAL': {
            const trial3 = new Date(now + 3 * 24 * 60 * 60 * 1000);
            user.expiresAt = trial3.toISOString();
            user.status = "ACTIVE_TRIAL";
            user.isVerified = true;
            user.plan = "TRIAL_3_DAYS";
            user.notes = "تم تجديد 3 أيام تجربة مجانية";
            break;
        }

        case 'BAN': {
            if (user.status === "BANNED") {
                user.status = "ACTIVE_VIP";
                user.notes = `تم فك الحظر الأمني بواسطة أبو أمل بتاريخ ${new Date().toLocaleDateString('ar-EG')}`;
                if (user.hwid) {
                    let bannedList = await loadBannedHwids();
                    bannedList = bannedList.filter(b => b.hwid !== user.hwid);
                    await saveBannedHwids(bannedList);
                }
            } else {
                user.status = "BANNED";
                user.notes = `تم الحظر بواسطة أبو أمل بتاريخ ${new Date().toLocaleDateString('ar-EG')}`;
                if (user.hwid) {
                    let bannedList = await loadBannedHwids();
                    if (!bannedList.some(b => b.hwid === user.hwid)) {
                        bannedList.push({
                            hwid: user.hwid,
                            toolDetected: "حظر إداري يدوي من لوحة التحكم",
                            bannedAt: new Date().toISOString(),
                            ip: user.lastLoginIp || user.ip || "127.0.0.1"
                        });
                        await saveBannedHwids(bannedList);
                    }
                }
            }
            break;
        }

        case 'RESET_HWID': {
            user.hwid = req.body.newHwid || "PENDING_BIND";
            user.notes = "تمت إعادة تعيين معرف الجهاز HWID لربط جهاز جديد.";
            break;
        }

        case 'DELETE': {
            const idx = users.findIndex(u => u.id === user.id);
            if (idx !== -1) {
                users.splice(idx, 1);
            }
            await saveUsers(users);
            return res.json({ success: true, message: "تم حذف المستخدم بنجاح!" });
        }

        default:
            return res.status(400).json({ error: "إجراء غير معروف." });
    }

    await saveUsers(users);
    res.json({ success: true, message: "تم تحديث الحساب بنجاح!", user });
});

// 6. List Banned HWIDs (Admin Endpoint)
app.get('/api/admin/banned-hwids', async (req, res) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الدخول الإداري غير صحيح!" });
    }

    const bannedList = await loadBannedHwids();
    const users = await loadUsers();

    const enriched = bannedList.map(item => {
        const linkedUser = users.find(u => u.hwid === item.hwid);
        return {
            hwid: item.hwid,
            toolDetected: item.toolDetected || "محاولة تلاعب غير مصرح بها",
            bannedAt: item.bannedAt || item.timestamp,
            ip: item.ip || "غير معروف",
            associatedEmail: linkedUser ? linkedUser.email : null,
            associatedUsername: linkedUser ? linkedUser.username : null,
            associatedDevice: linkedUser ? linkedUser.deviceName : null
        };
    });

    res.json({ success: true, bannedHwids: enriched });
});

// 7. Unban HWID (Admin Endpoint)
app.post('/api/admin/unban-hwid', async (req, res) => {
    const { pin, hwid } = req.body;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الإدارة غير صحيح!" });
    }

    if (!hwid) {
        return res.status(400).json({ error: "معرف الجهاز HWID مطلوب." });
    }

    const targetHwid = hwid.trim().toUpperCase();

    // Remove from banned_hwids.json
    let bannedList = await loadBannedHwids();
    bannedList = bannedList.filter(b => b.hwid !== targetHwid);
    await saveBannedHwids(bannedList);

    // Unban any users associated with this HWID
    const users = await loadUsers();
    let changed = false;
    users.forEach(u => {
        if (u.hwid === targetHwid && u.status === "BANNED") {
            u.status = "ACTIVE_VIP";
            u.notes = `تم فك الحظر الأمني بواسطة أبو أمل بتاريخ ${new Date().toLocaleDateString('ar-EG')}`;
            changed = true;
        }
    });
    if (changed) await saveUsers(users);

    console.log(`[ADMIN UNBAN] HWID ${targetHwid} was UNBANNED by administrator.`);
    res.json({ success: true, message: `تم فك الحظر عن الجهاز ${targetHwid} بنجاح!` });
});

// ==================== SUGGESTIONS & FEEDBACK API ====================

// 8. Submit User Suggestion (Public Endpoint)
app.post('/api/suggestions', async (req, res) => {
    try {
        let { email, category, message } = req.body;
        if (!email || !message) {
            return res.status(400).json({ error: "يرجى كتابة البريد الإلكتروني وتفاصيل الاقتراح." });
        }
        email = email.trim().toLowerCase();
        message = message.trim();
        category = (category || "اقتراح عام").trim();

        if (message.length < 5) {
            return res.status(400).json({ error: "يرجى كتابة تفاصيل واضحة للاقتراح (أكثر من 5 أحرف)." });
        }

        const suggestions = await loadSuggestions();
        const newSuggestion = {
            id: "sug_" + Date.now().toString(36) + Math.random().toString(36).substring(2, 6),
            email,
            category,
            message,
            createdAt: new Date().toISOString(),
            ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress || "127.0.0.1",
            status: "NEW"
        };

        suggestions.unshift(newSuggestion); // newest first
        await saveSuggestions(suggestions);

        console.log(`[SUGGESTION] New suggestion received from ${email}: [${category}]`);
        res.json({ success: true, message: "شكراً لك! تم إرسال اقتراحك بنجاح وسيتم مراجعته من طرف أبو أمل شخصياً." });
    } catch (err) {
        console.error('[SUGGESTION ERROR]', err);
        res.status(500).json({ error: "حدث خطأ أثناء إرسال الاقتراح." });
    }
});

// 9. List All Suggestions (Admin Endpoint)
app.get('/api/admin/suggestions', async (req, res) => {
    const pin = req.headers['x-admin-pin'] || req.query.pin;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الدخول الإداري غير صحيح!" });
    }
    const list = await loadSuggestions();
    res.json({ success: true, suggestions: list });
});

// 10. Delete Suggestion (Admin Endpoint)
app.post('/api/admin/suggestion/delete', async (req, res) => {
    const { pin, id } = req.body;
    if (!checkAdminPin(pin)) {
        return res.status(403).json({ error: "رمز الإدارة غير صحيح!" });
    }
    if (!id) {
        return res.status(400).json({ error: "معرف الاقتراح مطلوب." });
    }
    let list = await loadSuggestions();
    list = list.filter(s => s.id !== id);
    await saveSuggestions(list);
    res.json({ success: true, message: "تم حذف الاقتراح بنجاح!" });
});

// Start Server (Local or Container)
if (process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'production_vercel') {
    app.listen(PORT, () => {
        console.log(`=====================================================`);
        console.log(`🚀 Abu Amal Performance Web Server running on port ${PORT}`);
        console.log(`🌐 Register Page: http://localhost:${PORT}/register`);
        console.log(`🛡️ Admin Portal: http://localhost:${PORT}/admin`);
        console.log(`🔑 Master Admin PIN: ${ADMIN_PIN}`);
        console.log(`=====================================================`);
    });
}

// Export for Vercel Serverless
module.exports = app;
