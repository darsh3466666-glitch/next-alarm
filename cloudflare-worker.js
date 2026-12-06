/**
 * ============================================================================
 * Cloudflare Worker - إرسال تنبيهات تليجرام 24/7 كل دقيقة (Cron Trigger)
 * ============================================================================
 * الخطة المجانية: 100,000 استدعاء يومياً مجاناً (يعمل 24/7 دون توقف).
 * 
 * طريقة الإعداد:
 * 1. أنشئ حساباً مجانياً على https://workers.cloudflare.com
 * 2. اضغط Create Application -> Create Worker
 * 3. الصق هذا الكود واضغط Deploy
 * 4. في تبويب Triggers، اضغط Add Cron Trigger وأدخل: * * * * * (كل دقيقة)
 * ============================================================================
 */

const CONFIG = {
  PROJECT_ID: "gen-lang-client-0018644299",
  DATABASE_ID: "ai-studio-2202ebb2-d800-4cfc-9928-50976c417b8a",
  API_KEY: "YOUR_FIREBASE_API_KEY",
  TELEGRAM_BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
};

export default {
  // يشتغل تلقائياً كل دقيقة عبر Cron Trigger
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleAlarms());
  },

  // يشتغل عند استدعائه عبر رابط HTTP (مثلاً من cron-job.org أو المتصفح)
  async fetch(request, env, ctx) {
    const result = await handleAlarms();
    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json" }
    });
  }
};

async function handleAlarms() {
  const url = `https://firestore.googleapis.com/v1/projects/${CONFIG.PROJECT_ID}/databases/${CONFIG.DATABASE_ID}/documents:runQuery?key=${CONFIG.API_KEY}`;
  
  const queryPayload = {
    structuredQuery: {
      from: [{ collectionId: "alarms" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "active" },
          op: "EQUAL",
          value: { booleanValue: true }
        }
      }
    }
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(queryPayload)
    });

    if (!res.ok) {
      return { success: false, error: await res.text() };
    }

    const results = await res.json();
    const now = Date.now();
    let sentCount = 0;

    for (const item of results) {
      if (!item.document || !item.document.fields) continue;
      
      const docPath = item.document.name;
      const fields = item.document.fields;
      
      const timeStr = fields.time?.stringValue;
      const message = fields.message?.stringValue || "";
      const active = fields.active?.booleanValue || false;
      const repeat = fields.repeat?.stringValue || "none";
      
      let chatIds = [];
      if (fields.chatIds?.arrayValue?.values) {
        chatIds = fields.chatIds.arrayValue.values.map(v => v.stringValue).filter(Boolean);
      }

      if (!active || !timeStr || chatIds.length === 0) continue;

      const alarmTime = new Date(timeStr).getTime();
      
      if (alarmTime <= now && (now - alarmTime) < 86400000) {
        const text = `⏰ تنبيه من فريق العمل:\n${message}`;

        // 1. إرسال تليجرام
        for (const chatId of chatIds) {
          try {
            await fetch(`https://api.telegram.org/bot${CONFIG.TELEGRAM_BOT_TOKEN}/sendMessage`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: chatId, text })
            });
          } catch (e) {
            console.error(`Error sending to ${chatId}:`, e);
          }
        }
        sentCount++;

        // 2. تحديث التنبيه
        if (repeat === 'daily' || repeat === 'weekly' || repeat === 'monthly') {
          const nextTime = new Date(alarmTime);
          while (nextTime.getTime() <= now) {
            if (repeat === 'daily') nextTime.setDate(nextTime.getDate() + 1);
            else if (repeat === 'weekly') nextTime.setDate(nextTime.getDate() + 7);
            else if (repeat === 'monthly') nextTime.setMonth(nextTime.getMonth() + 1);
          }
          
          const patchUrl = `https://firestore.googleapis.com/v1/${docPath}?updateMask.fieldPaths=time&updateMask.fieldPaths=lastExecuted&key=${CONFIG.API_KEY}`;
          await fetch(patchUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fields: {
                time: { stringValue: nextTime.toISOString() },
                lastExecuted: { stringValue: new Date().toISOString() }
              }
            })
          });
        } else {
          const patchUrl = `https://firestore.googleapis.com/v1/${docPath}?updateMask.fieldPaths=active&updateMask.fieldPaths=lastExecuted&key=${CONFIG.API_KEY}`;
          await fetch(patchUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fields: {
                active: { booleanValue: false },
                lastExecuted: { stringValue: new Date().toISOString() }
              }
            })
          });
        }
      }
    }

    return { success: true, sentCount, timestamp: new Date().toISOString() };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}
