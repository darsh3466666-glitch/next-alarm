export const GOOGLE_APPS_SCRIPT_CODE = `/**
 * سكربت تشغيل تنبيهات تليجرام 24/7 سحابياً (Google Apps Script)
 * مزود بـ 3 طبقات حماية لمنع تكرار الرسائل نهائياً (Triple Anti-Duplicate Lock):
 * 1. LockService لمنع تشغيل دالتين في نفس اللحظة (إذا كان هناك مشغلان أو cron-job).
 * 2. PropertiesService لحفظ معرف التنبيه الذي تم إرساله داخل ذاكرة جوجل الفورية.
 * 3. currentDocument.updateTime لقفل التنبيه ذرياً (Atomic Lock) في Firestore قبل الإرسال.
 */
const CONFIG = {
  PROJECT_ID: "gen-lang-client-0018644299",
  DATABASE_ID: "ai-studio-2202ebb2-d800-4cfc-9928-50976c417b8a",
  API_KEY: "YOUR_FIREBASE_API_KEY",
  TELEGRAM_BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
};

function checkAndSendAlarms() {
  // الطبقة 1: قفل فوري يمنع تشغيل نسختين من السكربت في نفس اللحظة
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) {
    return;
  }

  try {
    const props = PropertiesService.getScriptProperties();
    const url = "https://firestore.googleapis.com/v1/projects/" + CONFIG.PROJECT_ID + "/databases/" + CONFIG.DATABASE_ID + "/documents:runQuery?key=" + CONFIG.API_KEY;
    const payload = {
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

    const response = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    if (response.getResponseCode() !== 200) return;
    const results = JSON.parse(response.getContentText());
    const now = new Date().getTime();

    for (const item of results) {
      if (!item.document || !item.document.fields) continue;
      const docPath = item.document.name;
      const docUpdateTime = item.document.updateTime;
      const docId = docPath.split("/").pop();
      const fields = item.document.fields;
      const timeStr = fields.time ? fields.time.stringValue : null;
      const message = fields.message ? fields.message.stringValue : "";
      const active = fields.active ? fields.active.booleanValue : false;
      const repeat = fields.repeat ? fields.repeat.stringValue : "none";
      const lastExecutedStr = fields.lastExecuted ? fields.lastExecuted.stringValue : null;

      if (!active || !timeStr || !message) continue;

      // الطبقة 2: التحقق من ذاكرة السكربت الداخلية لمنع إرسال نفس الموعد مرتين أبداً
      const dedupKey = "SENT_" + docId + "_" + timeStr;
      if (props.getProperty(dedupKey)) {
        continue;
      }

      // منع التكرار إذا تم إرساله خلال آخر 5 دقائق
      if (lastExecutedStr && (now - new Date(lastExecutedStr).getTime() < 300000)) {
        continue;
      }

      let chatIds = [];
      if (fields.chatIds && fields.chatIds.arrayValue && fields.chatIds.arrayValue.values) {
        chatIds = fields.chatIds.arrayValue.values.map(v => v.stringValue).filter(Boolean);
      }
      if (chatIds.length === 0) continue;

      const alarmTime = new Date(timeStr).getTime();

      if (alarmTime <= now && (now - alarmTime) < 86400000) {
        const nowIso = new Date().toISOString();
        const precondition = docUpdateTime ? "&currentDocument.updateTime=" + encodeURIComponent(docUpdateTime) : "";

        // الطبقة 3: قفل ذري (Atomic Lock) في قاعدة البيانات أولاً والتحقق من نجاحه (كود 200) قبل إرسال تليجرام
        if (repeat === 'daily' || repeat === 'weekly' || repeat === 'monthly') {
          const nextTime = new Date(alarmTime);
          while (nextTime.getTime() <= now) {
            if (repeat === 'daily') nextTime.setDate(nextTime.getDate() + 1);
            else if (repeat === 'weekly') nextTime.setDate(nextTime.getDate() + 7);
            else if (repeat === 'monthly') nextTime.setMonth(nextTime.getMonth() + 1);
          }
          const patchRes = UrlFetchApp.fetch("https://firestore.googleapis.com/v1/" + docPath + "?updateMask.fieldPaths=time&updateMask.fieldPaths=lastExecuted" + precondition + "&key=" + CONFIG.API_KEY, {
            method: "patch",
            contentType: "application/json",
            payload: JSON.stringify({
              fields: {
                time: { stringValue: nextTime.toISOString() },
                lastExecuted: { stringValue: nowIso }
              }
            }),
            muteHttpExceptions: true
          });
          if (patchRes.getResponseCode() !== 200) {
            continue;
          }
        } else {
          // حذف ذري مشروط من جدول النشط أولاً: ينجح لطلب واحد فقط!
          const delRes = UrlFetchApp.fetch("https://firestore.googleapis.com/v1/" + docPath + "?key=" + CONFIG.API_KEY + precondition, {
            method: "delete",
            muteHttpExceptions: true
          });
          if (delRes.getResponseCode() !== 200) {
            continue;
          }

          fields.active = { booleanValue: false };
          fields.lastExecuted = { stringValue: nowIso };
          const historyUrl = "https://firestore.googleapis.com/v1/projects/" + CONFIG.PROJECT_ID + "/databases/" + CONFIG.DATABASE_ID + "/documents/alarms_history/" + docId + "?key=" + CONFIG.API_KEY;
          UrlFetchApp.fetch(historyUrl, {
            method: "patch",
            contentType: "application/json",
            payload: JSON.stringify({ fields: fields }),
            muteHttpExceptions: true
          });
        }

        // تسجيل الإرسال في ذاكرة جوجل الداخلية
        props.setProperty(dedupKey, nowIso);

        // إرسال رسالة تليجرام مرة واحدة فقط
        const text = "⏰ تنبيه من فريق العمل:\\n" + message;
        for (const chatId of chatIds) {
          try {
            UrlFetchApp.fetch("https://api.telegram.org/bot" + CONFIG.TELEGRAM_BOT_TOKEN + "/sendMessage", {
              method: "post",
              contentType: "application/json",
              payload: JSON.stringify({ chat_id: chatId, text: text }),
              muteHttpExceptions: true
            });
          } catch (e) {}
        }
      }
    }
  } finally {
    lock.releaseLock();
  }
}

// دعم موقع cron-job.org كـ Web App عام بدون حظر
function doGet(e) {
  checkAndSendAlarms();
  return ContentService.createTextOutput(JSON.stringify({ status: "success", timestamp: new Date().toISOString() }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

export const CLOUDFLARE_WORKER_CODE = `/**
 * Cloudflare Worker - إرسال تنبيهات تليجرام 24/7 كل دقيقة (Cron Trigger)
 * مجاني: 100,000 استدعاء يومياً
 */
const CONFIG = {
  PROJECT_ID: "gen-lang-client-0018644299",
  DATABASE_ID: "ai-studio-2202ebb2-d800-4cfc-9928-50976c417b8a",
  API_KEY: "YOUR_FIREBASE_API_KEY",
  TELEGRAM_BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
};

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleAlarms());
  },
  async fetch(request, env, ctx) {
    const result = await handleAlarms();
    return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
  }
};

async function handleAlarms() {
  const url = "https://firestore.googleapis.com/v1/projects/" + CONFIG.PROJECT_ID + "/databases/" + CONFIG.DATABASE_ID + "/documents:runQuery?key=" + CONFIG.API_KEY;
  const payload = {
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
      body: JSON.stringify(payload)
    });
    if (!res.ok) return { success: false, error: await res.text() };

    const results = await res.json();
    const now = Date.now();
    let sentCount = 0;

    for (const item of results) {
      if (!item.document || !item.document.fields) continue;
      const docPath = item.document.name;
      const docUpdateTime = item.document.updateTime;
      const docId = docPath.split("/").pop();
      const fields = item.document.fields;
      const timeStr = fields.time?.stringValue;
      const message = fields.message?.stringValue || "";
      const active = fields.active?.booleanValue || false;
      const repeat = fields.repeat?.stringValue || "none";
      const lastExecutedStr = fields.lastExecuted?.stringValue;

      if (!active || !timeStr || !message) continue;
      if (lastExecutedStr && (now - new Date(lastExecutedStr).getTime() < 300000)) continue;

      let chatIds = [];
      if (fields.chatIds?.arrayValue?.values) {
        chatIds = fields.chatIds.arrayValue.values.map(v => v.stringValue).filter(Boolean);
      }
      if (chatIds.length === 0) continue;

      const alarmTime = new Date(timeStr).getTime();

      if (alarmTime <= now && (now - alarmTime) < 86400000) {
        const nowIso = new Date().toISOString();
        const precondition = docUpdateTime ? "&currentDocument.updateTime=" + encodeURIComponent(docUpdateTime) : "";

        if (repeat === 'daily' || repeat === 'weekly' || repeat === 'monthly') {
          const nextTime = new Date(alarmTime);
          while (nextTime.getTime() <= now) {
            if (repeat === 'daily') nextTime.setDate(nextTime.getDate() + 1);
            else if (repeat === 'weekly') nextTime.setDate(nextTime.getDate() + 7);
            else if (repeat === 'monthly') nextTime.setMonth(nextTime.getMonth() + 1);
          }
          const patchRes = await fetch("https://firestore.googleapis.com/v1/" + docPath + "?updateMask.fieldPaths=time&updateMask.fieldPaths=lastExecuted" + precondition + "&key=" + CONFIG.API_KEY, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fields: {
                time: { stringValue: nextTime.toISOString() },
                lastExecuted: { stringValue: nowIso }
              }
            })
          });
          if (!patchRes.ok) continue;
        } else {
          const delRes = await fetch("https://firestore.googleapis.com/v1/" + docPath + "?key=" + CONFIG.API_KEY + precondition, {
            method: "DELETE"
          });
          if (!delRes.ok) continue;

          fields.active = { booleanValue: false };
          fields.lastExecuted = { stringValue: nowIso };
          const historyUrl = "https://firestore.googleapis.com/v1/projects/" + CONFIG.PROJECT_ID + "/databases/" + CONFIG.DATABASE_ID + "/documents/alarms_history/" + docId + "?key=" + CONFIG.API_KEY;
          await fetch(historyUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields })
          });
        }

        const text = "⏰ تنبيه من فريق العمل:\\n" + message;
        for (const chatId of chatIds) {
          try {
            await fetch("https://api.telegram.org/bot" + CONFIG.TELEGRAM_BOT_TOKEN + "/sendMessage", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ chat_id: chatId, text })
            });
          } catch (e) {}
        }
        sentCount++;
      }
    }
    return { success: true, sentCount, timestamp: new Date().toISOString() };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}`;
