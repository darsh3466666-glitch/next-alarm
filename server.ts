import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import schedule from "node-schedule";
import dotenv from "dotenv";
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, addDoc, updateDoc, setDoc, doc, deleteDoc, query, where, orderBy, limit } from 'firebase/firestore/lite';

dotenv.config();

const app = express();
app.use(express.json({ limit: '10mb' }));

const PORT = 3000;

// Type definitions
interface Attachment {
  fileName: string;
  fileSize: number;
  fileType: string;
  fileData: string; // Base64 data URL
}

interface Alarm {
  id: string;
  time: string; // ISO string
  message: string;
  chatIds: string[];
  active: boolean;
  repeat?: 'none' | 'daily' | 'weekly' | 'monthly';
  attachment?: Attachment | null;
  error?: string | null;
  archived?: boolean;
  lastExecuted?: string;
  // Customer-linked reminder (optional)
  customerName?: string;
  amount?: number;
  reason?: 'collection' | 'call' | 'appointment' | 'other';
}

interface Contact {
  id: string;
  name: string;
  chatId: string;
}

interface Group {
  id: string;
  name: string;
  color?: string;
  memberChatIds: string[];
}

interface LocalStorageData {
  alarms: Alarm[];
  contacts: Contact[];
  groups: Group[];
}

// Local Persistent Cache
const LOCAL_STORAGE_PATH = path.join(process.cwd(), "local-data.json");

function loadLocalData(): LocalStorageData {
  try {
    if (fs.existsSync(LOCAL_STORAGE_PATH)) {
      const raw = fs.readFileSync(LOCAL_STORAGE_PATH, "utf8");
      const parsed = JSON.parse(raw);
      return {
        alarms: Array.isArray(parsed.alarms) ? parsed.alarms : [],
        contacts: Array.isArray(parsed.contacts) && parsed.contacts.length > 0 
          ? parsed.contacts 
          : [{ id: "contact_noor_office", name: "مكتب النور", chatId: "8848820529" }],
        groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      };
    }
  } catch (err) {
    console.error("Error reading local-data.json:", err);
  }
  return {
    alarms: [],
    contacts: [{ id: "contact_noor_office", name: "مكتب النور", chatId: "8848820529" }],
    groups: []
  };
}

let localData: LocalStorageData = loadLocalData();

function saveLocalData() {
  try {
    fs.writeFileSync(LOCAL_STORAGE_PATH, JSON.stringify(localData, null, 2), "utf8");
  } catch (err) {
    console.error("Error writing to local-data.json:", err);
  }
}

// Firebase Setup
const firebaseConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
let config: any = {};
if (fs.existsSync(firebaseConfigPath)) {
  config = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf8"));
}

const appFirebase = initializeApp(config);
const db = getFirestore(appFirebase, config.firestoreDatabaseId);

// Telegram Setup
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || "YOUR_TELEGRAM_BOT_TOKEN";

// Quota and Cache State
let isQuotaExceeded = false;
let lastQuotaErrorTime = 0;
let lastAlarmsFetch = 0;
let lastContactsFetch = 0;
let lastGroupsFetch = 0;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15m memory cache for active alarms
const STATIC_CACHE_TTL_MS = 60 * 60 * 1000; // 60m memory cache for contacts & groups
const QUOTA_RETRY_MS = 5 * 60 * 1000; // Automatically retry Firestore 5m after quota error

function checkQuotaError(error: unknown): boolean {
  const errStr = error instanceof Error ? error.message : String(error);
  const exceeded = errStr.includes("Quota exceeded") || (error as any)?.code === 'resource-exhausted';
  if (exceeded) {
    isQuotaExceeded = true;
    lastQuotaErrorTime = Date.now();
  }
  return exceeded;
}

function shouldSkipDueToQuota(now: number): boolean {
  if (!isQuotaExceeded) return false;
  if (now - lastQuotaErrorTime >= QUOTA_RETRY_MS) {
    // Allow retry after cooldown to automatically clear banner once quota resets
    return false;
  }
  return true;
}

// Firestore rejects `undefined` field values, so strip them before any write.
function stripUndefined<T extends object>(obj: T): T {
  for (const key of Object.keys(obj)) {
    if ((obj as any)[key] === undefined) delete (obj as any)[key];
  }
  return obj;
}

const HISTORY_LIMIT = 200;

// Read the last HISTORY_LIMIT finished alarms from Firestore so history
// survives redeploys (the local-data.json file on Cloud Run is wiped on
// every deploy). Returns them marked archived/inactive; throws on error
// so callers can fall back to the local cache.
async function fetchHistoryFromFirestore(): Promise<Alarm[]> {
  const historyQuery = query(collection(db, "alarms_history"), orderBy("time", "desc"), limit(HISTORY_LIMIT));
  const snapshot = await getDocs(historyQuery);
  const history: Alarm[] = [];
  snapshot.forEach((docSnapshot) => {
    const data = docSnapshot.data();
    if (!data.tombstone && typeof data.message === 'string' && data.time) {
      history.push({ id: docSnapshot.id, ...data, active: false, archived: true } as Alarm);
    }
  });
  return history;
}

// Alarm Execution Logic
async function executeAlarm(alarm: Alarm) {
  console.log(`Executing alarm ${alarm.id}!`);

  // Check local memory first to prevent duplicate trigger
  const localAlarm = localData.alarms.find(a => a.id === alarm.id);
  if (localAlarm) {
    if (!localAlarm.active) {
      console.log(`Alarm ${alarm.id} is already inactive. Skipping.`);
      return;
    }
    if (localAlarm.lastExecuted && (Date.now() - new Date(localAlarm.lastExecuted).getTime() < 60000)) {
      console.log(`Alarm ${alarm.id} was already executed recently. Skipping.`);
      return;
    }
    localAlarm.lastExecuted = new Date().toISOString();
    saveLocalData();
  }

  const scheduledTime = new Date(alarm.time).getTime();
  const delayMinutes = Math.round((Date.now() - scheduledTime) / (60 * 1000));
  if (delayMinutes > 10) {
    console.log(`Alarm ${alarm.id} is ${delayMinutes} minutes in the past; skipping stale server wake-up send.`);
    return;
  }

  // Verify with Firestore AND immediately deactivate/reschedule BEFORE calling Telegram
  // so Google Apps Script (which runs every minute) never sees the alarm as still active while Telegram is sending
  const nowIso = new Date().toISOString();
  let newRecurringTimeStr: string | null = null;
  if (alarm.repeat === 'daily' || alarm.repeat === 'weekly' || alarm.repeat === 'monthly') {
    const current = new Date(alarm.time);
    const now = new Date();
    while (current.getTime() <= now.getTime()) {
      if (alarm.repeat === 'daily') {
        current.setDate(current.getDate() + 1);
      } else if (alarm.repeat === 'weekly') {
        current.setDate(current.getDate() + 7);
      } else if (alarm.repeat === 'monthly') {
        current.setMonth(current.getMonth() + 1);
      }
    }
    newRecurringTimeStr = current.toISOString();
  }

  try {
    const { getDoc } = await import("firebase/firestore/lite");
    const docSnap = await getDoc(doc(db, "alarms", alarm.id));
    if (!docSnap.exists()) {
      console.log(`Firestore check: alarm ${alarm.id} no longer exists. Skipping.`);
      if (localAlarm) {
        localAlarm.active = false;
        saveLocalData();
      }
      return;
    }
    const latest = docSnap.data();
    if (!latest.active || latest.tombstone) {
      console.log(`Firestore check: alarm ${alarm.id} already sent by Google Apps Script (active=false). Moving to history & skipping.`);
      // Auto-archive: a finished one-time alarm goes straight to the Archive
      // tab with no manual press. Never archive a failed send (error set).
      const failedSend = !!(latest as any).error;
      if (localAlarm) {
        localAlarm.active = false;
        if (latest.lastExecuted) localAlarm.lastExecuted = latest.lastExecuted;
        if (!failedSend) localAlarm.archived = true;
        saveLocalData();
      }
      // Clean up from active `alarms` collection into `alarms_history`
      const finishedDoc = localAlarm ? { ...localAlarm, active: false } : { ...alarm, ...latest, active: false };
      if (!failedSend) (finishedDoc as any).archived = true;
      delete (finishedDoc as any).id;
      await setDoc(doc(db, "alarms_history", alarm.id), finishedDoc).catch(() => {});
      await deleteDoc(doc(db, "alarms", alarm.id)).catch(() => {});
      return;
    }
    if (latest.time) {
      const latestTimeMs = new Date(latest.time).getTime();
      // If Firestore has a future time (e.g., already rescheduled by Google Apps Script), abort and reschedule!
      if (latestTimeMs > Date.now() + 5000) {
        console.log(`Firestore check: alarm ${alarm.id} is in the future (${latest.time}). Updating local cache and skipping.`);
        alarm.time = latest.time;
        if (localAlarm) {
          localAlarm.time = latest.time;
          saveLocalData();
        }
        scheduleAlarm(alarm);
        return;
      }
      alarm.time = latest.time;
    }
    if (latest.lastExecuted && (Date.now() - new Date(latest.lastExecuted).getTime() < 10 * 60 * 1000)) {
      console.log("Firestore check: already executed recently by Google Apps Script. Skipping.");
      return;
    }

    // IMMEDIATELY update/remove from `alarms` in Firestore BEFORE the slow Telegram API call!
    if (newRecurringTimeStr) {
      if (localAlarm) {
        localAlarm.time = newRecurringTimeStr;
        localAlarm.lastExecuted = nowIso;
        saveLocalData();
      }
      alarm.time = newRecurringTimeStr;
      scheduleAlarm(alarm);
      await updateDoc(doc(db, "alarms", alarm.id), {
        time: newRecurringTimeStr,
        lastExecuted: nowIso,
        error: null
      });
      console.log(`Locked & rescheduled recurring alarm ${alarm.id} to ${newRecurringTimeStr} before Telegram send.`);
    } else {
      if (localAlarm) {
        localAlarm.active = false;
        localAlarm.lastExecuted = nowIso;
        saveLocalData();
      }
      const finishedDoc = localAlarm ? { ...localAlarm } : { ...alarm, active: false, lastExecuted: nowIso };
      delete (finishedDoc as any).id;
      await setDoc(doc(db, "alarms_history", alarm.id), finishedDoc);
      await deleteDoc(doc(db, "alarms", alarm.id));
      console.log(`Locked & moved alarm ${alarm.id} to alarms_history before Telegram send.`);
    }
  } catch (e) {
    if (checkQuotaError(e)) {
      console.warn("[Firestore Quota Exceeded] Skipping duplicate server send for Firestore-synced alarm (handled by 24/7 cloud script).");
    } else {
      console.warn("Firestore pre-send lock warning:", e);
    }
    // If this alarm is stored in Firestore (not a local_* fallback ID) and has no local attachment,
    // abort sending from server when Firestore verification fails so we never duplicate Google Apps Script!
    if (!alarm.id.startsWith("local_") && !(alarm.attachment && alarm.attachment.fileData)) {
      return;
    }
  }

  if (!TELEGRAM_BOT_TOKEN) {
    console.warn("Telegram bot token not configured.");
    return;
  }

  let hasError = false;
  let errorMessage = "";
  const telegramMessageText = `⏰ تنبيه من فريق العمل:\n${alarm.message}`;

  for (const chatId of alarm.chatIds) {
    try {
      let response: Response;

      if (alarm.attachment && alarm.attachment.fileData) {
        const base64Str = alarm.attachment.fileData.includes(',') 
          ? alarm.attachment.fileData.split(',')[1] 
          : alarm.attachment.fileData;
        const buffer = Buffer.from(base64Str, 'base64');
        const blob = new Blob([buffer], { type: alarm.attachment.fileType || 'application/octet-stream' });

        const formData = new FormData();
        formData.append('chat_id', chatId);
        formData.append('caption', telegramMessageText);
        formData.append('document', blob, alarm.attachment.fileName || 'document');

        response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendDocument`, {
          method: 'POST',
          body: formData
        });
      } else {
        response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: telegramMessageText
          })
        });
      }
      
      if (!response.ok) {
         const errText = await response.text();
         console.error(`Failed to send Telegram message to ${chatId}:`, errText);
         hasError = true;
         if (errText.includes('chat not found')) {
           errorMessage = `المعرف (${chatId}) غير موجود أو لم يقم المستلم ببدء محادثة مع البوت (/start) أولاً.`;
         } else if (errText.includes('bot was blocked')) {
           errorMessage = `قام المستلم صاحب المعرف (${chatId}) بحظر البوت.`;
         } else {
           errorMessage = `فشل الإرسال إلى المعرف (${chatId}): ${errText}`;
         }
      } else {
         console.log(`Sent Telegram message to ${chatId}`);
      }
    } catch (err) {
      console.error(`Failed to send Telegram message to ${chatId}:`, err);
      hasError = true;
      errorMessage = "فشل الاتصال بخدمة تليجرام";
    }
  }
  
  // If an error occurred during Telegram send, record the error status
  if (hasError) {
    try {
      const item = localData.alarms.find(a => a.id === alarm.id);
      if (item) {
        item.error = errorMessage;
        saveLocalData();
      }
      const targetCollection = newRecurringTimeStr ? "alarms" : "alarms_history";
      await updateDoc(doc(db, targetCollection, alarm.id), { error: errorMessage });
    } catch (error) {
      console.error(`Failed to update alarm ${alarm.id} error status:`, error);
    }
  } else if (!newRecurringTimeStr) {
    // Auto-archive: a one-time alarm sent successfully moves straight to the
    // Archive tab with no manual press. Recurring alarms reschedule and stay
    // active; failed sends (above) keep their error visible and stay retryable.
    try {
      const item = localData.alarms.find(a => a.id === alarm.id);
      if (item) {
        item.archived = true;
        saveLocalData();
      }
      if (!alarm.id.startsWith("local_")) {
        await updateDoc(doc(db, "alarms_history", alarm.id), { archived: true });
      }
    } catch (error) {
      console.error(`Failed to auto-archive alarm ${alarm.id} after send:`, error);
    }
  }
}

// Scheduling Logic:
// Since Google Apps Script / cron-job.org runs every minute, we schedule the local server backup check
// 120 seconds AFTER `alarm.time` so Google Apps Script is always the sole sender (zero race condition!),
// and the local server only acts as a sync/backup if Google Apps Script hasn't sent it after 2 minutes.
const SERVER_BACKUP_DELAY_MS = 120 * 1000;

function scheduleAlarm(alarm: Alarm) {
  const date = new Date(alarm.time);
  const backupCheckDate = new Date(date.getTime() + SERVER_BACKUP_DELAY_MS);
  const existingJob = schedule.scheduledJobs[alarm.id]; 
  if (existingJob) { 
    existingJob.cancel(); 
  } 
  
  if (backupCheckDate.getTime() <= Date.now()) {
    // Only execute backup check if it was due within the last 3 minutes
    if (Date.now() - date.getTime() <= 3 * 60 * 1000) {
      console.log(`Alarm ${alarm.id} backup window reached. Checking Firestore status...`);
      executeAlarm(alarm);
    } else {
      console.log(`Alarm ${alarm.id} is in the past (${alarm.time}). Skipping stale startup execution.`);
    }
    return;
  }
  
  console.log(`Scheduling backup check for alarm ${alarm.id} at ${backupCheckDate.toISOString()} (90s after ${date.toISOString()})`);
  schedule.scheduleJob(alarm.id, backupCheckDate, async () => {
    await executeAlarm(alarm);
  });
}

// Cron API Endpoint (for pinging/external triggers)
app.get("/api/cron", async (req, res) => {
  let processed = 0;
  const now = Date.now();
  
  localData.alarms.forEach(alarm => {
    if (alarm.active && (now - new Date(alarm.time).getTime() >= SERVER_BACKUP_DELAY_MS)) {
      executeAlarm(alarm);
      processed++;
    }
  });

  res.json({ 
    status: "ok", 
    message: `Cron executed successfully. Processed ${processed} missed/due alarms.`,
    isQuotaExceeded 
  });
});

// App Status Endpoint
app.get("/api/status", (req, res) => {
  res.json({
    ok: true,
    isQuotaExceeded,
    projectId: config.projectId,
    firestoreDatabaseId: config.firestoreDatabaseId,
    cachedAlarmsCount: localData.alarms.length,
    cachedContactsCount: localData.contacts.length,
    cachedGroupsCount: localData.groups.length
  });
});

// Alarms API Routes
app.get("/api/alarms", async (req, res) => {
  const now = Date.now();
  const shouldSkipFirestore = shouldSkipDueToQuota(now) || (now - lastAlarmsFetch < CACHE_TTL_MS);

  if (!shouldSkipFirestore) {
    try {
      // Only fetch the active `alarms` collection (typically 1-5 documents -> 1 Read Unit!)
      const snapshot = await getDocs(collection(db, "alarms"));
      const activeFromDb = new Map<string, Alarm>();
      const newlyFinishedToMigrate: Alarm[] = [];

      snapshot.forEach((docSnapshot) => {
        const data = docSnapshot.data();
        if (!data.tombstone && typeof data.message === 'string' && data.time) {
          const alarmObj = { id: docSnapshot.id, ...data } as Alarm;
          activeFromDb.set(docSnapshot.id, alarmObj);
          if (!alarmObj.active || alarmObj.archived) {
            newlyFinishedToMigrate.push(alarmObj);
          }
        }
      });

      // Merge with existing inactive/archived history (and any unsynced local_ active alarms) in localData
      const mergedMap = new Map<string, Alarm>();
      for (const existing of localData.alarms) {
        if (existing && !(existing as any).tombstone && typeof existing.message === 'string' && existing.time && (!existing.active || existing.archived || existing.id.startsWith('local_'))) {
          mergedMap.set(existing.id, existing);
        }
      }
      // Archive rescue: also read finished alarms from Firestore so history
      // survives redeploys (local-data.json is wiped on Cloud Run redeploys).
      // Best-effort: a history failure must never lose the active alarms.
      // History entries go in first so an active alarm with the same id wins.
      try {
        const historyFromDb = await fetchHistoryFromFirestore();
        for (const historyAlarm of historyFromDb) {
          // One-time healing: alarms sent before auto-archive existed still
          // sit in the local cache un-archived and shadow the history record.
          // Mark them archived so they leave the current view. Failed sends
          // (error), recurring alarms, and restored alarms (active again)
          // are never auto-archived.
          const existing = mergedMap.get(historyAlarm.id);
          if (existing && !existing.active && !(existing as any).error && existing.repeat !== 'daily' && existing.repeat !== 'weekly' && existing.repeat !== 'monthly') {
            existing.archived = true;
          }
          if (!mergedMap.has(historyAlarm.id)) {
            mergedMap.set(historyAlarm.id, historyAlarm);
          }
        }
      } catch (historyError) {
        if (checkQuotaError(historyError)) {
          console.warn("[Firestore Quota Exceeded] Serving history from local cache.");
        } else {
          console.error("Error fetching alarms history from Firestore:", historyError);
        }
      }
      for (const [id, alarmObj] of activeFromDb.entries()) {
        mergedMap.set(id, alarmObj);
      }

      localData.alarms = Array.from(mergedMap.values());
      saveLocalData();
      lastAlarmsFetch = now;
      isQuotaExceeded = false;

      // Migrate any newly finished alarms (e.g. finished by Google Apps Script) to alarms_history in background.
      // Finished one-time alarms auto-archive so they land in the Archive tab
      // with no manual press. A failed send keeps its error visible instead.
      for (const finished of newlyFinishedToMigrate) {
        const isOneTime = finished.repeat !== 'daily' && finished.repeat !== 'weekly' && finished.repeat !== 'monthly';
        const copyData = { ...finished, archived: (finished as any).error || !isOneTime ? !!finished.archived : true };
        delete (copyData as any).id;
        setDoc(doc(db, "alarms_history", finished.id), copyData)
          .then(() => deleteDoc(doc(db, "alarms", finished.id)))
          .catch(() => {});
        const cached = localData.alarms.find(a => a.id === finished.id);
        if (cached && isOneTime && !(cached as any).error) {
          cached.archived = true;
        }
      }
      saveLocalData();
    } catch (error) {
      if (checkQuotaError(error)) {
        console.warn("[Firestore Quota Exceeded] Serving alarms from local persistent cache.");
      } else {
        console.error("Error fetching alarms from Firestore:", error);
      }
    }
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.json(localData.alarms.filter((a: any) => a && !a.tombstone && typeof a.message === 'string' && a.time).sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()));
});

app.post("/api/alarms", async (req, res) => {
  const { time, message, chatIds, repeat, attachment, customerName, amount, reason } = req.body;
  if (!time || !message || !chatIds || chatIds.length === 0) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  // Optional customer-linked reminder fields (validated, never required)
  const parsedAmount = typeof amount === 'number' ? amount : (typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : undefined);
  if (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
    return res.status(400).json({ error: "المبلغ غير صالح" });
  }
  const parsedReason = ['collection', 'call', 'appointment', 'other'].includes(reason) ? reason : undefined;

  let alarmId = `local_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const alarmData: Omit<Alarm, "id"> = stripUndefined({
    time,
    message,
    chatIds,
    active: true,
    repeat: repeat || 'none',
    attachment: attachment || null,
    customerName: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : undefined,
    amount: parsedAmount,
    reason: parsedReason,
  });

  let savedToFirestore = false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const docRef = await addDoc(collection(db, "alarms"), alarmData);
      alarmId = docRef.id;
      isQuotaExceeded = false;
      savedToFirestore = true;
      break;
    } catch (error) {
      if (checkQuotaError(error)) {
        console.warn(`[Firestore Quota Exceeded] Saved alarm locally with ID ${alarmId}`);
        break;
      } else if (attempt < 2) {
        console.warn(`Transient Firestore error saving alarm (attempt ${attempt}), retrying...`, error);
        await new Promise(resolve => setTimeout(resolve, 600));
      } else {
        console.error("Error saving alarm to Firestore:", error);
      }
    }
  }

  const newAlarm: Alarm = { id: alarmId, ...alarmData };
  localData.alarms.push(newAlarm);
  saveLocalData();
  if (savedToFirestore) {
    lastAlarmsFetch = Date.now();
  }
  scheduleAlarm(newAlarm);

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.set("X-Saved-To-Cloud", savedToFirestore ? "true" : "false");
  res.status(201).json(newAlarm);
});

app.delete("/api/alarms/:id", async (req, res) => {
  const { id } = req.params;
  
  // Cancel the scheduled job if it exists
  const job = schedule.scheduledJobs[id];
  if (job) {
    job.cancel();
  }

  // Remove from local cache
  localData.alarms = localData.alarms.filter(a => a.id !== id);
  saveLocalData();

  try {
    await Promise.allSettled([
      deleteDoc(doc(db, "alarms", id)),
      deleteDoc(doc(db, "alarms_history", id))
    ]);
  } catch (error) {
    if (checkQuotaError(error)) {
      console.warn(`[Firestore Quota Exceeded] Deleted alarm ${id} locally.`);
    } else {
      console.error("Error deleting alarm from Firestore:", error);
    }
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json({ success: true });
});

app.put("/api/alarms/:id", async (req, res) => {
  const { id } = req.params;
  const { time, message, chatIds, repeat, active, attachment } = req.body;

  if (!time || !message || !chatIds || chatIds.length === 0) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  const updateData: any = stripUndefined({
    time,
    message,
    chatIds,
    repeat: repeat || 'none',
    attachment: attachment || null,
  });

  // Optional customer-linked reminder fields (only when sent by the client;
  // an empty/missing value leaves the stored value untouched)
  if (typeof req.body.customerName === 'string' && req.body.customerName.trim()) {
    updateData.customerName = req.body.customerName.trim();
  }
  if (req.body.amount !== undefined && req.body.amount !== null && req.body.amount !== '') {
    const parsedAmount = Number(req.body.amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      return res.status(400).json({ error: "المبلغ غير صالح" });
    }
    updateData.amount = parsedAmount;
  }
  if (typeof req.body.reason === 'string' && ['collection', 'call', 'appointment', 'other'].includes(req.body.reason)) {
    updateData.reason = req.body.reason;
  }

  if (typeof active === 'boolean') {
    updateData.active = active;
  }
  if (typeof req.body.archived === 'boolean') {
    updateData.archived = req.body.archived;
  }

  // Update in local data
  const existingIndex = localData.alarms.findIndex(a => a.id === id);
  let updatedAlarm: Alarm;
  if (existingIndex >= 0) {
    localData.alarms[existingIndex] = { ...localData.alarms[existingIndex], ...updateData };
    updatedAlarm = localData.alarms[existingIndex];
  } else {
    updatedAlarm = { id, active: updateData.active ?? true, ...updateData };
    localData.alarms.push(updatedAlarm);
  }
  saveLocalData();

  // Cancel existing scheduled job
  const job = schedule.scheduledJobs[id];
  if (job) {
    job.cancel();
  }

  // Reschedule if active and not archived
  if (updatedAlarm.active && !updatedAlarm.archived) {
    scheduleAlarm(updatedAlarm);
  }

  try {
    const docPayload = { ...updatedAlarm };
    delete (docPayload as any).id;
    if (updatedAlarm.active && !updatedAlarm.archived) {
      await setDoc(doc(db, "alarms", id), docPayload);
      await deleteDoc(doc(db, "alarms_history", id)).catch(() => {});
    } else {
      await setDoc(doc(db, "alarms_history", id), docPayload);
      await deleteDoc(doc(db, "alarms", id)).catch(() => {});
    }
    isQuotaExceeded = false;
  } catch (error) {
    if (checkQuotaError(error)) {
      console.warn(`[Firestore Quota Exceeded] Updated alarm ${id} locally.`);
    } else {
      console.error("Error updating alarm in Firestore:", error);
    }
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json(updatedAlarm);
});

app.put("/api/alarms/:id/archive", async (req, res) => {
  const { id } = req.params;
  const { archived } = req.body;

  if (typeof archived !== 'boolean') {
    return res.status(400).json({ error: "Archived boolean field is required" });
  }

  const alarm = localData.alarms.find(a => a.id === id);
  if (alarm) {
    alarm.archived = archived;
    alarm.active = !archived;
    saveLocalData();
  }

  const job = schedule.scheduledJobs[id];
  if (job) {
    job.cancel();
  }

  try {
    if (alarm) {
      const docPayload = { ...alarm };
      delete (docPayload as any).id;
      if (alarm.active && !alarm.archived) {
        await setDoc(doc(db, "alarms", id), docPayload);
        await deleteDoc(doc(db, "alarms_history", id)).catch(() => {});
        scheduleAlarm(alarm);
      } else {
        await setDoc(doc(db, "alarms_history", id), docPayload);
        await deleteDoc(doc(db, "alarms", id)).catch(() => {});
      }
    }
  } catch (error) {
    checkQuotaError(error);
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json({ id, archived, active: !archived });
});

// Snooze an active alarm: move its time forward and keep it active.
// option: '15m' (+15 minutes), '1h' (+1 hour), 'tomorrow' (same clock time tomorrow).
// Clears error/lastExecuted so the rescheduled send is not blocked by the
// duplicate-send guards in executeAlarm.
app.post("/api/alarms/:id/snooze", async (req, res) => {
  const { id } = req.params;
  const { option } = req.body;
  if (option !== '15m' && option !== '1h' && option !== 'tomorrow') {
    return res.status(400).json({ error: "Snooze option is required (15m, 1h, tomorrow)" });
  }

  const alarm = localData.alarms.find(a => a.id === id);
  if (!alarm) {
    return res.status(404).json({ error: "Alarm not found" });
  }
  if (!alarm.active || alarm.archived) {
    return res.status(400).json({ error: "Only active alarms can be snoozed" });
  }

  const now = new Date();
  let newTime: Date;
  if (option === '15m') {
    newTime = new Date(now.getTime() + 15 * 60 * 1000);
  } else if (option === '1h') {
    newTime = new Date(now.getTime() + 60 * 60 * 1000);
  } else {
    // Same clock time tomorrow (based on the alarm's current time)
    newTime = new Date(alarm.time);
    newTime.setDate(newTime.getDate() + 1);
    while (newTime.getTime() <= now.getTime()) {
      newTime.setDate(newTime.getDate() + 1);
    }
  }

  alarm.time = newTime.toISOString();
  alarm.error = null;
  delete (alarm as any).lastExecuted;
  saveLocalData();

  const job = schedule.scheduledJobs[id];
  if (job) {
    job.cancel();
  }
  scheduleAlarm(alarm);

  try {
    await updateDoc(doc(db, "alarms", id), stripUndefined({
      time: alarm.time,
      error: null,
      lastExecuted: null,
    }));
    isQuotaExceeded = false;
  } catch (error) {
    // Local-only alarms have no Firestore doc; the local cache + schedule above are enough.
    checkQuotaError(error);
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json(alarm);
});

app.post("/api/alarms/:id/retry", async (req, res) => {
  const { id } = req.params;
  const alarm = localData.alarms.find(a => a.id === id);
  if (!alarm) {
    return res.status(404).json({ error: "Alarm not found" });
  }

  await executeAlarm(alarm);
  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.json(alarm);
});

// Contacts API Routes
app.get("/api/contacts", async (req, res) => {
  const now = Date.now();
  const shouldSkipFirestore = shouldSkipDueToQuota(now) || (now - lastContactsFetch < STATIC_CACHE_TTL_MS);

  if (!shouldSkipFirestore) {
    try {
      const snapshot = await getDocs(collection(db, "contacts"));
      const contactsList: Contact[] = [];
      snapshot.forEach((docSnapshot) => {
        contactsList.push({ id: docSnapshot.id, ...docSnapshot.data() } as Contact);
      });
      if (contactsList.length > 0) {
        localData.contacts = contactsList;
        saveLocalData();
      }
      lastContactsFetch = now;
      isQuotaExceeded = false;
    } catch (error) {
      if (checkQuotaError(error)) {
        console.warn("[Firestore Quota Exceeded] Serving contacts from local cache.");
      } else {
        console.error("Error fetching contacts from Firestore:", error);
      }
    }
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.json(localData.contacts);
});

app.post("/api/contacts", async (req, res) => {
  const { name, chatId } = req.body;
  if (!name || !chatId) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  let contactId = `contact_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const contactData = { name, chatId };

  try {
    const docRef = await addDoc(collection(db, "contacts"), contactData);
    contactId = docRef.id;
    isQuotaExceeded = false;
  } catch (error) {
    if (checkQuotaError(error)) {
      console.warn(`[Firestore Quota Exceeded] Saved contact locally with ID ${contactId}`);
    } else {
      console.error("Error adding contact to Firestore:", error);
    }
  }

  const newContact: Contact = { id: contactId, ...contactData };
  localData.contacts.push(newContact);
  saveLocalData();

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(201).json(newContact);
});

app.post("/api/contacts/test", async (req, res) => {
  const { chatId, name } = req.body;
  if (!chatId) {
    return res.status(400).json({ error: "المعرف (Chat ID) مطلوب" });
  }

  if (!TELEGRAM_BOT_TOKEN) {
    return res.status(400).json({ error: "توكن تليجرام غير مهيأ في النظام." });
  }

  try {
    const testText = `🔔 تجربة اتصال من نظام التنبيهات:\nتم التحقق من الاتصال بنجاح مع ${name ? `(${name})` : chatId}! 🎉`;
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: testText
      })
    });

    if (response.ok) {
      return res.json({ success: true, message: `تم إرسال رسالة الاختبار بنجاح إلى ${name || chatId}!` });
    } else {
      const errText = await response.text();
      let msg = "";
      if (errText.includes('chat not found')) {
        msg = `المعرف (${chatId}) غير موجود أو لم يقم المستلم ببدء محادثة مع البوت (/start) أولاً.`;
      } else if (errText.includes('bot was blocked')) {
        msg = `قام المستلم صاحب المعرف (${chatId}) بحظر البوت.`;
      } else {
        msg = `فشل الإرسال إلى المعرف (${chatId}): ${errText}`;
      }
      return res.status(400).json({ success: false, error: msg });
    }
  } catch (error) {
    console.error("Test contact error:", error);
    return res.status(500).json({ success: false, error: "فشل الاتصال بخدمة تليجرام." });
  }
});

app.delete("/api/contacts/:id", async (req, res) => {
  const { id } = req.params;
  localData.contacts = localData.contacts.filter(c => c.id !== id);
  saveLocalData();

  try {
    await deleteDoc(doc(db, "contacts", id));
  } catch (error) {
    checkQuotaError(error);
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json({ success: true });
});

// Groups API Routes
app.get("/api/groups", async (req, res) => {
  const now = Date.now();
  const shouldSkipFirestore = shouldSkipDueToQuota(now) || (now - lastGroupsFetch < STATIC_CACHE_TTL_MS);

  if (!shouldSkipFirestore) {
    try {
      const snapshot = await getDocs(collection(db, "groups"));
      const groupsList: Group[] = [];
      snapshot.forEach((docSnapshot) => {
        groupsList.push({ id: docSnapshot.id, ...docSnapshot.data() } as Group);
      });
      if (groupsList.length > 0) {
        localData.groups = groupsList;
        saveLocalData();
      }
      lastGroupsFetch = now;
      isQuotaExceeded = false;
    } catch (error) {
      if (checkQuotaError(error)) {
        console.warn("[Firestore Quota Exceeded] Serving groups from local cache.");
      } else {
        console.error("Error fetching groups from Firestore:", error);
      }
    }
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.json(localData.groups);
});

app.post("/api/groups", async (req, res) => {
  const { name, memberChatIds, color } = req.body;
  if (!name || !memberChatIds || !Array.isArray(memberChatIds)) {
    return res.status(400).json({ error: "اسم المجموعة وأعضاؤها مطلوبون" });
  }

  let groupId = `group_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const groupData = { name, memberChatIds, color: color || 'emerald' };

  try {
    const docRef = await addDoc(collection(db, "groups"), groupData);
    groupId = docRef.id;
    isQuotaExceeded = false;
  } catch (error) {
    if (checkQuotaError(error)) {
      console.warn(`[Firestore Quota Exceeded] Saved group locally with ID ${groupId}`);
    } else {
      console.error("Error adding group to Firestore:", error);
    }
  }

  const newGroup: Group = { id: groupId, ...groupData };
  localData.groups.push(newGroup);
  saveLocalData();

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(201).json(newGroup);
});

app.put("/api/groups/:id", async (req, res) => {
  const { id } = req.params;
  const { name, memberChatIds, color } = req.body;

  if (!name || !memberChatIds || !Array.isArray(memberChatIds)) {
    return res.status(400).json({ error: "اسم المجموعة وأعضاؤها مطلوبون" });
  }

  const updateData = { name, memberChatIds, color: color || 'emerald' };
  const group = localData.groups.find(g => g.id === id);
  if (group) {
    Object.assign(group, updateData);
  } else {
    localData.groups.push({ id, ...updateData });
  }
  saveLocalData();

  try {
    await updateDoc(doc(db, "groups", id), updateData);
    isQuotaExceeded = false;
  } catch (error) {
    checkQuotaError(error);
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json({ id, ...updateData });
});

app.delete("/api/groups/:id", async (req, res) => {
  const { id } = req.params;
  localData.groups = localData.groups.filter(g => g.id !== id);
  saveLocalData();

  try {
    await deleteDoc(doc(db, "groups", id));
  } catch (error) {
    checkQuotaError(error);
  }

  res.set("X-Firestore-Quota-Exceeded", isQuotaExceeded ? "true" : "false");
  res.status(200).json({ success: true });
});

app.get("/api/script/google-apps-script", (_req, res) => {
  const filePath = path.join(process.cwd(), "google-apps-script.js");
  if (fs.existsSync(filePath)) {
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    return res.sendFile(filePath);
  }
  res.status(404).send("File not found");
});

app.get("/api/script/cloudflare-worker", (_req, res) => {
  const filePath = path.join(process.cwd(), "cloudflare-worker.js");
  if (fs.existsSync(filePath)) {
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    return res.sendFile(filePath);
  }
  res.status(404).send("File not found");
});

async function startServer() {
  // Only sync the active `alarms` collection on startup (historical alarms are already persisted in local-data.json)
  try {
    const activeSnap = await getDocs(collection(db, "alarms"));
    const combinedMap = new Map<string, Alarm>();
    for (const existing of localData.alarms) {
      if (existing && !(existing as any).tombstone && typeof existing.message === 'string' && existing.time && (!existing.active || existing.archived)) {
        combinedMap.set(existing.id, existing);
      }
    }
    // Archive rescue: read finished alarms from Firestore too, otherwise
    // history is empty after a redeploy until the next GET /api/alarms.
    try {
      const historyFromDb = await fetchHistoryFromFirestore();
      for (const historyAlarm of historyFromDb) {
        if (!combinedMap.has(historyAlarm.id)) {
          combinedMap.set(historyAlarm.id, historyAlarm);
        }
      }
    } catch (historyError) {
      console.warn("Failed to load alarms history from Firestore on startup:", historyError);
    }
    activeSnap.forEach(docSnapshot => {
      const data = docSnapshot.data();
      if (!data.tombstone && typeof data.message === 'string' && data.time) {
        combinedMap.set(docSnapshot.id, { id: docSnapshot.id, ...data } as Alarm);
      }
    });
    localData.alarms = Array.from(combinedMap.values());
    saveLocalData();
    lastAlarmsFetch = Date.now();
    isQuotaExceeded = false;
    console.log(`Synced ${activeSnap.size} active alarms (${localData.alarms.length} total with history) on startup.`);
  } catch (error) {
    if (checkQuotaError(error)) {
      console.warn("[Firestore Quota Exceeded on Startup] Operating seamlessly using persistent local cache.");
    } else {
      console.error("Failed to load alarms from Firestore on startup:", error);
    }
  }

  // Schedule active future alarms after syncing
  let scheduledCount = 0;
  localData.alarms.forEach(alarm => {
    if (alarm.active && !alarm.archived && !(alarm as any).tombstone) {
      scheduleAlarm(alarm);
      scheduledCount++;
    }
  });
  console.log(`Initialized and scheduled ${scheduledCount} active alarms.`);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
