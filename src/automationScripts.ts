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
 * ============================================================================
 * Cloudflare Worker — المُرسِل الرسمي لـ NEXT ALARM (نموذج GitHub Pages)
 * ============================================================================
 * هذا الـ Worker هو الذي يرسل التنبيهات إلى تليجرام كل دقيقة، حتى لو كان
 * جهازك مغلقاً. الواجهة (GitHub Pages) لا تستطيع الإرسال بنفسها لأنها
 * صفحة ثابتة، والتوكن يعيش هنا فقط ولا يظهر في الكود أو المتصفح أبداً.
 *
 * الإعداد (مرة واحدة):
 *   الطريقة الأسهل — من لوحة Cloudflare:
 *     1. افتح https://workers.cloudflare.com وأنشئ Worker جديداً.
 *     2. الصق هذا الملف كاملاً واضغط Deploy.
 *     3. من Settings ← Variables أضف متغيرين (Encrypt):
 *          TELEGRAM_BOT_TOKEN = توكن البوت من BotFather
 *          FIREBASE_API_KEY   = مفتاح Firebase من firebase-applet-config.json
 *     4. من Triggers أضف Cron Trigger بقيمة: * * * * * (كل دقيقة)
 *
 *   أو من سطر الأوامر (بعد \`npm i -g wrangler\` و \`wrangler login\`):
 *     wrangler secret put TELEGRAM_BOT_TOKEN
 *     wrangler secret put FIREBASE_API_KEY
 *     wrangler deploy
 *
 *   لاختبار الاتصال من الواجهة: الصق رابط الـ Worker في نافذة "تشغيل 24/7"
 *   داخل التطبيق، ثم استخدم زر "اختبار" بجانب أي جهة اتصال.
 *
 * الملخص الصباحي: كل يوم الساعة 08:00 بتوقيت القاهرة يرسل الـ Worker
 * رسالة واحدة إلى جهة اتصال "مكتب النور" فقط، بقائمة كل التنبيهات
 * المجدولة لذلك اليوم (مرتبة حسب الوقت، مع اسم المستلم والعميل والمبلغ
 * والسبب) وإجمالي المبالغ. مرة واحدة في اليوم (تُسجَّل في
 * meta/morning_summary). للتجربة فوراً: افتح رابط الـ Worker مع
 * ?summary=1 (يرسل ملخص اليوم مرة واحدة فقط، ويستهلك إرسال اليوم).
 *
 * الخطة المجانية: 100,000 استدعاء يومياً (يكفي لفحص كل دقيقة).
 * ============================================================================
 */

const CONFIG = {
  PROJECT_ID: "gen-lang-client-0018644299",
  DATABASE_ID: "ai-studio-2202ebb2-d800-4cfc-9928-50976c417b8a",
  // Placeholders only — the real values come from Worker secrets (env).
  // Never write a real token or key in this file.
  API_KEY: "YOUR_FIREBASE_API_KEY",
  TELEGRAM_BOT_TOKEN: "YOUR_TELEGRAM_BOT_TOKEN",
};

// Alarms up to 24h late are still sent (matches Google Apps Script).
const SEND_WINDOW_MS = 24 * 60 * 60 * 1000;
// Skip an alarm sent less than 10 minutes ago (duplicate-send guard).
const DEDUP_WINDOW_MS = 10 * 60 * 1000;

// Morning summary: one Telegram message per recipient each day at 08:00
// Cairo time, listing that recipient's alarms scheduled for today plus the
// total of their amounts. Sent once per chat ID per day (logged in the
// Firestore document meta/morning_summary). Manual test: GET ?summary=1.
// The summary goes ONLY to the "مكتب النور" contact (looked up by name in
// the contacts collection at send time — no chat ID is hardcoded here).
const SUMMARY_HOUR_CAIRO = 8;
const SUMMARY_LOG_DOC = "meta/morning_summary";
const SUMMARY_OFFICE_NAME = "مكتب النور";

function getSecrets(env) {
  const token = (env && env.TELEGRAM_BOT_TOKEN) || CONFIG.TELEGRAM_BOT_TOKEN;
  const apiKey = (env && env.FIREBASE_API_KEY) || CONFIG.API_KEY;
  return { token, apiKey };
}

function secretsConfigured(secrets) {
  return (
    secrets.token &&
    secrets.token !== "YOUR_TELEGRAM_BOT_TOKEN" &&
    secrets.apiKey &&
    secrets.apiKey !== "YOUR_FIREBASE_API_KEY"
  );
}

function firestoreBase(secrets) {
  return \`https://firestore.googleapis.com/v1/projects/\${CONFIG.PROJECT_ID}/databases/\${CONFIG.DATABASE_ID}\`;
}

// --- Firestore REST value converters (plain JS <-> REST format) ---
function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === "object") {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = toValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

function fromValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  if ("mapValue" in v) {
    const out = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromValue(val);
    return out;
  }
  return null;
}

function fieldsToDoc(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromValue(v);
  return out;
}

function docToFields(doc) {
  const fields = {};
  for (const [k, v] of Object.entries(doc)) {
    if (v !== undefined) fields[k] = toValue(v);
  }
  return { fields };
}

function isRecurring(repeat) {
  return repeat === "daily" || repeat === "weekly" || repeat === "monthly";
}

function nextRecurringTime(alarmTime, repeat, now) {
  const nextTime = new Date(alarmTime);
  while (nextTime.getTime() <= now) {
    if (repeat === "daily") nextTime.setDate(nextTime.getDate() + 1);
    else if (repeat === "weekly") nextTime.setDate(nextTime.getDate() + 7);
    else if (repeat === "monthly") nextTime.setMonth(nextTime.getMonth() + 1);
  }
  return nextTime.toISOString();
}

// --- Cairo time helpers (Africa/Cairo, DST-safe via Intl) ---
function cairoParts(date) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value;
  return {
    date: \`\${parts.year}-\${parts.month}-\${parts.day}\`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    time: \`\${parts.hour}:\${parts.minute}\`,
  };
}

function cairoDateLabel(date) {
  return new Intl.DateTimeFormat("ar-u-nu-latn", {
    timeZone: "Africa/Cairo",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

const REASON_LABELS = {
  collection: "تحصيل",
  call: "مكالمة",
  appointment: "موعد",
  other: "أخرى",
};

function formatAmount(n) {
  return Number(n).toLocaleString("en-US");
}

function summaryLine(alarm, timeStr, recipientNames) {
  const bits = [];
  if (recipientNames) bits.push(recipientNames);
  if (alarm.customerName) bits.push(alarm.customerName);
  if (alarm.reason && REASON_LABELS[alarm.reason]) bits.push(REASON_LABELS[alarm.reason]);
  if (typeof alarm.amount === "number" && alarm.amount > 0) bits.push(\`\${formatAmount(alarm.amount)} جنيه\`);
  const head = bits.length ? bits.join(" — ") : null;
  if (head) return \`• \${timeStr} — \${head}\\n  \${alarm.message}\`;
  return \`• \${timeStr} — \${alarm.message}\`;
}

// All of today's active alarms (from a Firestore runQuery snapshot),
// sorted by time. The send loop may mutate the snapshot's alarms, so this
// runs before it.
function collectTodaysAlarms(items, todayStr) {
  const list = [];
  for (const item of items) {
    if (!item.document || !item.document.fields) continue;
    const alarm = fieldsToDoc(item.document.fields);
    if (alarm.tombstone || !alarm.active || !alarm.time || !alarm.message) continue;
    const chatIds = Array.isArray(alarm.chatIds) ? alarm.chatIds.filter(Boolean) : [];
    if (chatIds.length === 0) continue;
    const parts = cairoParts(new Date(alarm.time));
    if (parts.date !== todayStr) continue;
    list.push({ alarm, timeStr: parts.time });
  }
  list.sort((a, b) => a.alarm.time.localeCompare(b.alarm.time));
  return list;
}

// chatId -> contact name, for labeling who each alarm is assigned to.
async function fetchContactsMap(secrets) {
  const map = new Map();
  try {
    const res = await fetch(\`\${firestoreBase(secrets)}/documents:runQuery?key=\${secrets.apiKey}\`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "contacts" }] } }),
    });
    if (!res.ok) return map;
    const results = await res.json();
    for (const item of results || []) {
      if (!item.document || !item.document.fields) continue;
      const contact = fieldsToDoc(item.document.fields);
      if (contact.chatId && contact.name) map.set(String(contact.chatId), String(contact.name));
    }
  } catch (e) {
    // Contacts are only labels — a failed lookup must not block the summary.
  }
  return map;
}

function findOfficeChatId(contactsMap) {
  for (const [chatId, name] of contactsMap) {
    if (name.trim() === SUMMARY_OFFICE_NAME) return chatId;
  }
  for (const [chatId, name] of contactsMap) {
    if (name.includes(SUMMARY_OFFICE_NAME)) return chatId;
  }
  return null;
}

function buildSummaryText(list, todayLabel, contactsMap) {
  const lines = list.map(({ alarm, timeStr }) => {
    const names = [...new Set((alarm.chatIds || []).map((id) => contactsMap.get(String(id))).filter(Boolean))].join("، ");
    return summaryLine(alarm, timeStr, names || null);
  });
  const total = list.reduce((s, { alarm }) => s + (typeof alarm.amount === "number" ? alarm.amount : 0), 0);
  const hasAmount = list.some(({ alarm }) => typeof alarm.amount === "number" && alarm.amount > 0);
  const countText = list.length === 1 ? "تنبيه واحد" : \`\${list.length} تنبيهات\`;
  let text = \`📋 ملخص تنبيهات اليوم — \${todayLabel}\\nلديك \${countText} اليوم:\\n\\n\${lines.join("\\n")}\`;
  if (hasAmount) text += \`\\n\\n💰 إجمالي المبالغ المستحقة اليوم: \${formatAmount(total)} جنيه\`;
  return text;
}

async function readSummaryLog(secrets) {
  const res = await fetch(\`\${firestoreBase(secrets)}/documents/\${SUMMARY_LOG_DOC}?key=\${secrets.apiKey}\`);
  if (!res.ok) return { log: null, updateTime: null };
  const doc = await res.json();
  return { log: fieldsToDoc(doc.fields || {}), updateTime: doc.updateTime || null };
}

async function writeSummaryLog(secrets, log, updateTime) {
  const precondition = updateTime ? \`&currentDocument.updateTime=\${encodeURIComponent(updateTime)}\` : "";
  const res = await fetch(
    \`\${firestoreBase(secrets)}/documents/\${SUMMARY_LOG_DOC}?updateMask.fieldPaths=date&updateMask.fieldPaths=sent\${precondition}&key=\${secrets.apiKey}\`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(docToFields(log)),
    }
  );
  return res.ok;
}

// Sends today's summary to the office only, once per day. Runs inside the
// 08:00 Cairo hour, or immediately when force is true (?summary=1).
async function sendMorningSummary(secrets, alarms, todayStr, todayLabel, force) {
  if (!force && cairoParts(new Date()).hour !== SUMMARY_HOUR_CAIRO) {
    return { sent: 0, failed: 0, skipped: "not-summary-hour" };
  }
  if (alarms.length === 0) {
    return { sent: 0, failed: 0, skipped: "no-alarms-today" };
  }
  const contactsMap = await fetchContactsMap(secrets);
  const officeChatId = findOfficeChatId(contactsMap);
  if (!officeChatId) {
    return { sent: 0, failed: 0, skipped: "office-not-found" };
  }
  const { log, updateTime } = await readSummaryLog(secrets);
  const sentMap =
    log && log.date === todayStr && log.sent && typeof log.sent === "object" ? { ...log.sent } : {};
  if (sentMap[officeChatId] === "sent") {
    return { sent: 0, failed: 0, skipped: "already-sent" };
  }
  // Claim the slot first (same lock-before-send pattern as alarms).
  const claim = { date: todayStr, sent: { ...sentMap, [officeChatId]: "sent" } };
  const claimed = await writeSummaryLog(secrets, claim, log && log.date === todayStr ? updateTime : null);
  if (!claimed) {
    return { sent: 0, failed: 0, skipped: "claim-failed" };
  }
  const text = buildSummaryText(alarms, todayLabel, contactsMap);
  const res = await sendToTelegram(secrets, officeChatId, text, null);
  if (res.ok) {
    return { sent: 1, failed: 0, skipped: null };
  }
  // Mark failed so the next minute inside the window retries it.
  const fresh = await readSummaryLog(secrets);
  if (fresh.log && fresh.log.date === todayStr) {
    const next = { date: todayStr, sent: { ...(fresh.log.sent || {}) } };
    next.sent[officeChatId] = "failed";
    await writeSummaryLog(secrets, next, fresh.updateTime);
  }
  return { sent: 0, failed: 1, skipped: null };
}

function telegramErrorMessage(errText, chatId) {
  if (errText.includes("chat not found")) {
    return \`المعرف (\${chatId}) غير موجود أو لم يقم المستلم ببدء محادثة مع البوت (/start) أولاً.\`;
  }
  if (errText.includes("bot was blocked")) {
    return \`قام المستلم صاحب المعرف (\${chatId}) بحظر البوت.\`;
  }
  return \`فشل الإرسال إلى المعرف (\${chatId}): \${errText}\`;
}

function dataUrlToBlob(dataUrl, fileName) {
  const comma = dataUrl.indexOf(",");
  const meta = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mime = (meta.match(/data:(.*?);base64/) || [])[1] || "application/octet-stream";
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return { blob: new Blob([bytes], { type: mime }), fileName: fileName || "document" };
}

async function sendToTelegram(secrets, chatId, text, attachment) {
  const base = \`https://api.telegram.org/bot\${secrets.token}\`;
  if (attachment && attachment.fileData) {
    try {
      const { blob, fileName } = dataUrlToBlob(attachment.fileData, attachment.fileName);
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", text);
      form.append("document", blob, fileName);
      const res = await fetch(\`\${base}/sendDocument\`, { method: "POST", body: form });
      if (res.ok) return { ok: true };
      // Fall back to a plain message so the reminder itself is never lost
      // just because the attachment could not be delivered.
      const fallback = await fetch(\`\${base}/sendMessage\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: text + "\\n(تعذر إرسال المرفق)" }),
      });
      if (fallback.ok) return { ok: true, attachmentFailed: true };
      return { ok: false, error: await fallback.text() };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }
  try {
    const res = await fetch(\`\${base}/sendMessage\`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (res.ok) return { ok: true };
    return { ok: false, error: await res.text() };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  // Runs automatically every minute via Cron Trigger.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleAlarms(env));
  },

  // Manual trigger (browser or cron service), test endpoint (?test=<chatId>),
  // or morning-summary test (?summary=1 — sends today's summary now).
  async fetch(request, env, ctx) {
    // The app runs on GitHub Pages (a different origin), so the browser
    // blocks reading any response without CORS headers — the test message
    // still arrives, but the app reports "Failed to fetch".
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.searchParams.get("summary")) {
      const result = await handleAlarms(env, { forceSummary: true });
      return new Response(JSON.stringify(result), {
        status: result.success ? 200 : 400,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }
    const testChatId = url.searchParams.get("test");
    if (testChatId) {
      const result = await handleTest(testChatId, env);
      return new Response(JSON.stringify(result), {
        status: result.success ? 200 : 400,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }
    const result = await handleAlarms(env);
    return new Response(JSON.stringify(result), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  },
};

// Test endpoint used by the app's "اختبار" button.
// Only chat IDs that exist in the saved contacts can be tested.
async function handleTest(chatId, env) {
  const secrets = getSecrets(env);
  if (!secretsConfigured(secrets)) {
    return { success: false, error: "توكن تليجرام غير مهيأ في الـ Worker." };
  }
  try {
    const url = \`\${firestoreBase(secrets)}/documents:runQuery?key=\${secrets.apiKey}\`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "contacts" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "chatId" },
              op: "EQUAL",
              value: { stringValue: chatId },
            },
          },
          limit: 1,
        },
      }),
    });
    if (!res.ok) return { success: false, error: "تعذر الوصول إلى قاعدة البيانات." };
    const results = await res.json();
    const doc = (results || []).find((r) => r.document && r.document.fields);
    if (!doc) {
      return { success: false, error: \`المعرف (\${chatId}) غير موجود في جهات الاتصال.\` };
    }
    const name = doc.document.fields.name?.stringValue || chatId;
    const text = \`🔔 تجربة اتصال من نظام التنبيهات:\\nتم التحقق من الاتصال بنجاح مع (\${name})! 🎉\`;
    const sent = await sendToTelegram(secrets, chatId, text, null);
    if (sent.ok) {
      return { success: true, message: \`تم إرسال رسالة الاختبار بنجاح إلى \${name}!\` };
    }
    return { success: false, error: telegramErrorMessage(sent.error || "", chatId) };
  } catch (err) {
    return { success: false, error: "فشل الاتصال بخدمة تليجرام." };
  }
}

async function handleAlarms(env, opts) {
  const forceSummary = !!(opts && opts.forceSummary);
  const secrets = getSecrets(env);
  if (!secretsConfigured(secrets)) {
    return { success: false, error: "TELEGRAM_BOT_TOKEN / FIREBASE_API_KEY are not configured in the Worker." };
  }

  const url = \`\${firestoreBase(secrets)}/documents:runQuery?key=\${secrets.apiKey}\`;
  const queryPayload = {
    structuredQuery: {
      from: [{ collectionId: "alarms" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "active" },
          op: "EQUAL",
          value: { booleanValue: true },
        },
      },
    },
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(queryPayload),
    });
    if (!res.ok) {
      return { success: false, error: await res.text() };
    }

    const results = await res.json();
    const now = Date.now();
    const nowIso = new Date().toISOString();
    let sentCount = 0;
    let failedCount = 0;

    // Morning summary: collect today's alarms before the send loop mutates
    // them (one-time alarms leave the active collection).
    const todayParts = cairoParts(new Date());
    const todaysAlarms = collectTodaysAlarms(results, todayParts.date);
    const todayLabel = cairoDateLabel(new Date());

    for (const item of results) {
      if (!item.document || !item.document.fields) continue;
      const docPath = item.document.name; // projects/.../databases/.../documents/alarms/<id>
      const docUpdateTime = item.document.updateTime;
      const docId = docPath.split("/").pop();
      const alarm = fieldsToDoc(item.document.fields);

      if (alarm.tombstone || !alarm.active || !alarm.time || !alarm.message) continue;
      const lastExecutedStr = alarm.lastExecuted || null;
      if (lastExecutedStr && now - new Date(lastExecutedStr).getTime() < DEDUP_WINDOW_MS) continue;

      let chatIds = Array.isArray(alarm.chatIds) ? alarm.chatIds.filter(Boolean) : [];
      if (chatIds.length === 0) continue;

      const alarmTime = new Date(alarm.time).getTime();
      if (alarmTime > now || now - alarmTime >= SEND_WINDOW_MS) continue;

      const recurring = isRecurring(alarm.repeat);
      const precondition = docUpdateTime
        ? \`&currentDocument.updateTime=\${encodeURIComponent(docUpdateTime)}\`
        : "";

      // 1. Lock BEFORE sending so no other sender can send the same alarm.
      if (recurring) {
        const nextTime = nextRecurringTime(alarmTime, alarm.repeat, now);
        const patchRes = await fetch(
          \`https://firestore.googleapis.com/v1/\${docPath}?updateMask.fieldPaths=time&updateMask.fieldPaths=lastExecuted&updateMask.fieldPaths=error\${precondition}&key=\${secrets.apiKey}\`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fields: {
                time: { stringValue: nextTime },
                lastExecuted: { stringValue: nowIso },
                error: { nullValue: null },
              },
            }),
          }
        );
        if (!patchRes.ok) continue; // Another sender won the lock.
        alarm.time = nextTime;
      } else {
        // One-time: move to history first (archived=false until the send succeeds),
        // then delete from the active collection. The delete is the atomic lock:
        // if it fails, another sender already took this alarm.
        const finished = {
          ...alarm,
          active: false,
          lastExecuted: nowIso,
          archived: false,
          error: null,
        };
        delete finished.id;
        const historyUrl = \`\${firestoreBase(secrets)}/documents/alarms_history/\${docId}?key=\${secrets.apiKey}\`;
        const historyRes = await fetch(historyUrl, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(docToFields(finished)),
        });
        if (!historyRes.ok) continue;
        const delRes = await fetch(
          \`https://firestore.googleapis.com/v1/\${docPath}?key=\${secrets.apiKey}\${precondition}\`,
          { method: "DELETE" }
        );
        if (!delRes.ok) continue; // Another sender won the lock.
      }

      // 2. Send to Telegram.
      const text = \`⏰ تنبيه من فريق العمل:\\n\${alarm.message}\`;
      let hasError = false;
      let errorMessage = "";
      let anySent = false;
      for (const chatId of chatIds) {
        const sent = await sendToTelegram(secrets, chatId, text, alarm.attachment || null);
        if (sent.ok) {
          anySent = true;
        } else {
          hasError = true;
          errorMessage = telegramErrorMessage(sent.error || "", chatId);
          console.error(\`Failed to send alarm \${docId} to \${chatId}:\`, sent.error);
        }
      }

      // 3. Record the outcome.
      if (!recurring) {
        const historyUrl = \`\${firestoreBase(secrets)}/documents/alarms_history/\${docId}?key=\${secrets.apiKey}\`;
        if (!hasError && anySent) {
          // Auto-archive: a successfully sent one-time alarm moves straight
          // to the Archive tab with no manual press.
          await fetch(historyUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { archived: { booleanValue: true } } }),
          });
          sentCount++;
        } else {
          // Failed send: keep the error visible and un-archived so it stays
          // retryable from the app instead of disappearing into the archive.
          await fetch(historyUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { error: { stringValue: errorMessage || "فشل الإرسال" } } }),
          });
          failedCount++;
        }
      } else if (hasError) {
        await fetch(
          \`https://firestore.googleapis.com/v1/\${docPath}?updateMask.fieldPaths=error&key=\${secrets.apiKey}\`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { error: { stringValue: errorMessage } } }),
          }
        );
        failedCount++;
      } else if (anySent) {
        sentCount++;
      }
    }

    const summary = await sendMorningSummary(secrets, todaysAlarms, todayParts.date, todayLabel, forceSummary);

    return { success: true, sentCount, failedCount, summary, timestamp: new Date().toISOString() };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}
`;
