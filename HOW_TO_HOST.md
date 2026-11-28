# دليل رفع موقع وسيرفر أبو أمل بوستر على استضافة سحابية (Cloud Hosting)

مجلد الموقع: `C:\Users\Administrator\.gemini\antigravity\scratch\AbuAmalWeb`

---

## 🚀 الطريقة الأسهل والأفضل: استضافة مجانية عبر Render.com (مع HTTPS مجاني)

1. **إنشاء حساب مجاني على [Render.com](https://render.com/) أو [Railway.app](https://railway.app/).**
2. **إنشاء مستودع (Repository) على GitHub:**
   - سمّيه مثلاً: `abuamal-booster-web`.
   - ارفع فيه ملفات مجلد `AbuAmalWeb` (الملفات: `server.js`, `package.json`, `Procfile`, مجلد `public`).
3. **الربط مع Render:**
   - في لوحة تحكم Render، اضغط **New +** ثم اختر **Web Service**.
   - اختر مستودع الـ GitHub الخاص بك.
   - الإعدادات:
     - **Build Command:** `npm install`
     - **Start Command:** `node server.js`
   - اضغط **Deploy Web Service**.
4. **مبروك!** سيعطيك موقع Render رابطاً عالمياً سريعاً ومحمياً بـ SSL مثل:
   `https://abuamal-booster.onrender.com`

---

## 🔗 كيف تربط برنامج `AboAmalBooster.exe` بالرابط الجديد بعد رفعه:
- بعد أن تحصل على رابط موقعك (مثلاً: `https://abuamal-booster.onrender.com`):
- قم بإنشاء ملف نصي بسيط بجانب البرنامج باسم:
  `server_url.txt`
- واكتب داخله الرابط:
  `https://abuamal-booster.onrender.com`
- وسيقوم البرنامج فوراً بالاتصال بموقعك السحابي تلقائياً!
