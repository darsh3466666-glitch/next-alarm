<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/2202ebb2-d800-4cfc-9928-50976c417b8a

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## NEXT ALARM — notes

نظام إدارة تنبيهات فريق العمل عبر تليجرام (React + Vite + Express + Firebase).

### التشغيل 24/7 (Keep-Alive)

الـ workflow في `.github/workflows/alarm-trigger.yml` يعمل ping كل دقيقة إلى
`/api/cron` لإبقاء السيرفر متيقظًا. لكي يعمل، اضبط **Repository secret** في
GitHub (Settings → Secrets and variables → Actions → New repository secret):

- الاسم: `APP_URL`
- القيمة: رابط التطبيق المنشور على Cloud Run (مثال: `https://<service>-<hash>.europe-west2.run.app`)
  — بدون `/` في النهاية، وبدون أي قيمة سرية أخرى.

لا تكتب أي توكن أو سر داخل الكود أو داخل الـ workflow.

### متغيرات البيئة

- `TELEGRAM_BOT_TOKEN`: توكن بوت تليجرام. يُضبط في AI Studio من لوحة Secrets،
  أو في ملف `.env` محلي (مستثنى من Git) للتشغيل على جهازك. الكود يقرؤه من
  متغير البيئة فقط ولا يحتوي أي توكن مكتوب.
- `GEMINI_API_KEY`: مفتاح Gemini (انظر `.env.example`).

### الأرشيف

التنبيهات المنتهية تُحفظ في مجموعة `alarms_history` في Firestore، و`GET /api/alarms`
يقرأ آخر 200 سجل منها ويدمجها مع التنبيهات النشطة، فالتاريخ يبقى ظاهرًا حتى بعد
إعادة النشر (ملف `local-data.json` على السيرفر مؤقت ويُمسح مع كل نشر).

### تذكير مرتبط بعميل

نموذج التنبيه الجديد فيه حقول اختيارية: العميل (مع اقتراحات من جهات الاتصال
وأسماء العملاء في الأرشيف)، والمبلغ (جنيه)، والسبب (تحصيل / مكالمة / موعد /
أخرى). تظهر على بطاقة التنبيه في الخط الزمني والقائمة. زر **غفوة** يؤجل
التنبيه النشط 15 دقيقة أو ساعة أو لبكره، وزر **تم** يرشف التنبيه فورًا.
