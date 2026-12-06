// Client-side data layer for the GitHub Pages model.
//
// The app is a static site now: there is no Express server. The browser talks
// to Firestore directly with the Firebase web SDK (firebase-applet-config.json
// is the public web config, already in the repo), and sending is done by the
// Cloudflare Worker on a cron trigger. No Telegram token ever reaches the
// browser — the only Telegram call from here is the Worker's test endpoint,
// and the Worker URL is stored in localStorage (set in the 24/7 modal).
//
// Collection layout (same as the old server used):
//   alarms         — active / not-yet-archived alarms
//   alarms_history — finished alarms (last 200 read, marked archived)
//   contacts, groups
// A finished one-time alarm lives in alarms_history with archived=true;
// a failed send keeps its error and stays un-archived so it stays retryable.

import { initializeApp, getApps, getApp, type FirebaseOptions } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
} from 'firebase/firestore/lite';
import firebaseConfig from '../firebase-applet-config.json';
import type { Alarm, Contact, Group } from './types';

const firebaseOptions = firebaseConfig as unknown as FirebaseOptions & {
  firestoreDatabaseId?: string;
};
const app = getApps().length
  ? getApp()
  : initializeApp(firebaseOptions);
const db = getFirestore(app, firebaseOptions.firestoreDatabaseId);

export const HISTORY_LIMIT = 200;

export class QuotaError extends Error {
  constructor() {
    super('resource-exhausted');
    this.name = 'QuotaError';
  }
}

export function isQuotaError(error: unknown): boolean {
  const code = (error as { code?: string })?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code === 'resource-exhausted' || message.includes('Quota exceeded');
}

// Firestore rejects `undefined` field values, so strip them before any write.
function stripUndefined<T extends object>(obj: T): T {
  const out = { ...obj };
  for (const key of Object.keys(out)) {
    if ((out as Record<string, unknown>)[key] === undefined) {
      delete (out as Record<string, unknown>)[key];
    }
  }
  return out;
}

function toAlarm(id: string, data: Record<string, unknown>): Alarm {
  return { id, ...(data as Omit<Alarm, 'id'>) };
}

function validAlarm(a: Alarm): boolean {
  return !!a && !(a as unknown as { tombstone?: boolean }).tombstone &&
    typeof a.message === 'string' && !!a.time;
}

function isRecurring(a: Alarm): boolean {
  return a.repeat === 'daily' || a.repeat === 'weekly' || a.repeat === 'monthly';
}

function readCachedAlarms(): Alarm[] {
  try {
    const cached = localStorage.getItem('cached_alarms');
    return cached ? (JSON.parse(cached) as Alarm[]) : [];
  } catch {
    return [];
  }
}

function cacheAlarms(alarms: Alarm[]): void {
  try {
    localStorage.setItem('cached_alarms', JSON.stringify(alarms));
  } catch {
    // Storage full/blocked: the in-memory list still works for this session.
  }
}

function sortByTime(alarms: Alarm[]): Alarm[] {
  return [...alarms].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
}

// --- Alarms ---

// Merge order mirrors the old server GET /api/alarms:
//   1. cached inactive/archived/local-only alarms (offline fallback)
//   2. history from Firestore (marked archived, unless it carries an error —
//      a failed send stays visible and retryable instead of hiding in Archive)
//   3. active alarms from Firestore win over everything with the same id.
// A one-time alarm sent before auto-archive existed is healed here: if the
// cached copy is inactive with no error, it is marked archived so the old
// pile-up leaves the current view.
export async function fetchAlarms(): Promise<Alarm[]> {
  const cached = readCachedAlarms();
  const merged = new Map<string, Alarm>();
  for (const existing of cached) {
    if (
      validAlarm(existing) &&
      (!existing.active || existing.archived || existing.id.startsWith('local_'))
    ) {
      // Failed sends never auto-archive, even if an older fetch cached them so.
      if (existing.error) existing.archived = false;
      merged.set(existing.id, existing);
    }
  }

  const [activeSnap, historySnap] = await Promise.all([
    getDocs(collection(db, 'alarms')),
    getDocs(query(collection(db, 'alarms_history'), orderBy('time', 'desc'), limit(HISTORY_LIMIT))),
  ]);

  historySnap.forEach((docSnap) => {
    const data = docSnap.data();
    if (!data.tombstone && typeof data.message === 'string' && data.time) {
      const historyAlarm = toAlarm(docSnap.id, data);
      historyAlarm.active = false;
      // A history record with an error is a failed send: keep it visible.
      historyAlarm.archived = !historyAlarm.error;
      const existing = merged.get(historyAlarm.id);
      if (
        existing &&
        !existing.active &&
        !existing.error &&
        !isRecurring(existing)
      ) {
        existing.archived = true;
      }
      if (!merged.has(historyAlarm.id)) {
        merged.set(historyAlarm.id, historyAlarm);
      }
    }
  });

  activeSnap.forEach((docSnap) => {
    const data = docSnap.data();
    if (!data.tombstone && typeof data.message === 'string' && data.time) {
      merged.set(docSnap.id, toAlarm(docSnap.id, data));
    }
  });

  return sortByTime(Array.from(merged.values()).filter(validAlarm));
}

export interface NewAlarmInput {
  time: string;
  message: string;
  chatIds: string[];
  repeat: 'none' | 'daily' | 'weekly' | 'monthly';
  attachment?: Alarm['attachment'];
  customerName?: string;
  amount?: number;
  reason?: Alarm['reason'];
}

function validateAmount(amount: unknown): number | undefined {
  if (amount === undefined || amount === null || amount === '') return undefined;
  const parsed = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error('المبلغ غير صالح');
  }
  return parsed;
}

function validateReason(reason: unknown): Alarm['reason'] {
  return ['collection', 'call', 'appointment', 'other'].includes(reason as string)
    ? (reason as Alarm['reason'])
    : undefined;
}

export async function createAlarm(input: NewAlarmInput): Promise<Alarm> {
  const data = stripUndefined({
    time: input.time,
    message: input.message,
    chatIds: input.chatIds,
    active: true,
    repeat: input.repeat || 'none',
    attachment: input.attachment || null,
    customerName:
      typeof input.customerName === 'string' && input.customerName.trim()
        ? input.customerName.trim()
        : undefined,
    amount: validateAmount(input.amount),
    reason: validateReason(input.reason),
  });
  try {
    const docRef = await addDoc(collection(db, 'alarms'), data);
    return { id: docRef.id, ...data };
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

// Full overwrite, like the old PUT /api/alarms/:id. The document lives in
// `alarms` while active and not archived, otherwise in `alarms_history`.
export async function updateAlarm(updated: Alarm): Promise<Alarm> {
  const payload = stripUndefined({ ...updated });
  delete (payload as Record<string, unknown>).id;
  try {
    if (updated.active && !updated.archived) {
      await setDoc(doc(db, 'alarms', updated.id), payload);
      await deleteDoc(doc(db, 'alarms_history', updated.id)).catch(() => {});
    } else {
      await setDoc(doc(db, 'alarms_history', updated.id), payload);
      await deleteDoc(doc(db, 'alarms', updated.id)).catch(() => {});
    }
    return updated;
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

export async function deleteAlarm(id: string): Promise<void> {
  await Promise.allSettled([
    deleteDoc(doc(db, 'alarms', id)),
    deleteDoc(doc(db, 'alarms_history', id)),
  ]);
}

// Archive toggle: archived alarms live in alarms_history with active=false;
// restoring moves the alarm back to alarms with active=true.
export async function setAlarmArchived(alarm: Alarm, archived: boolean): Promise<Alarm> {
  const updated: Alarm = { ...alarm, archived, active: !archived };
  return updateAlarm(updated);
}

// Snooze an active alarm: move its time forward, keep it active, and clear
// error/lastExecuted so the Worker does not skip the rescheduled send.
export async function snoozeAlarm(
  alarm: Alarm,
  option: '15m' | '1h' | 'tomorrow'
): Promise<Alarm> {
  const now = new Date();
  let newTime: Date;
  if (option === '15m') {
    newTime = new Date(now.getTime() + 15 * 60 * 1000);
  } else if (option === '1h') {
    newTime = new Date(now.getTime() + 60 * 60 * 1000);
  } else {
    newTime = new Date(alarm.time);
    newTime.setDate(newTime.getDate() + 1);
    while (newTime.getTime() <= now.getTime()) {
      newTime.setDate(newTime.getDate() + 1);
    }
  }
  const updated: Alarm = {
    ...alarm,
    time: newTime.toISOString(),
    error: null,
    active: true,
    archived: false,
  };
  delete (updated as Partial<Alarm>).lastExecuted;
  const payload = stripUndefined({ ...updated });
  delete (payload as Record<string, unknown>).id;
  try {
    // The alarm lives in `alarms` while active; setDoc with merge covers the
    // edge case where it was moved already.
    await setDoc(doc(db, 'alarms', alarm.id), payload, { merge: true });
    await deleteDoc(doc(db, 'alarms_history', alarm.id)).catch(() => {});
    return updated;
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

// Retry: the browser cannot send Telegram itself (no token here), so retry
// clears the failure state and reactivates the alarm; the Worker picks it up
// on its next minute sweep. Note: the Worker only sends alarms whose time is
// at most 24h in the past, so a very old alarm needs its time moved forward
// (edit it) instead of a plain retry.
export async function retryAlarm(alarm: Alarm): Promise<Alarm> {
  const updated: Alarm = {
    ...alarm,
    active: true,
    archived: false,
    error: null,
  };
  delete (updated as Partial<Alarm>).lastExecuted;
  const payload = stripUndefined({ ...updated });
  delete (payload as Record<string, unknown>).id;
  try {
    await setDoc(doc(db, 'alarms', alarm.id), payload);
    await deleteDoc(doc(db, 'alarms_history', alarm.id)).catch(() => {});
    return updated;
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

// --- Contacts ---

export async function fetchContacts(): Promise<Contact[]> {
  const snapshot = await getDocs(collection(db, 'contacts'));
  const list: Contact[] = [];
  snapshot.forEach((docSnap) => {
    list.push({ id: docSnap.id, ...(docSnap.data() as Omit<Contact, 'id'>) });
  });
  return list;
}

export async function addContact(name: string, chatId: string): Promise<Contact> {
  try {
    const docRef = await addDoc(collection(db, 'contacts'), { name, chatId });
    return { id: docRef.id, name, chatId };
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

export async function deleteContact(id: string): Promise<void> {
  await deleteDoc(doc(db, 'contacts', id));
}

// --- Groups ---

export async function fetchGroups(): Promise<Group[]> {
  const snapshot = await getDocs(collection(db, 'groups'));
  const list: Group[] = [];
  snapshot.forEach((docSnap) => {
    list.push({ id: docSnap.id, ...(docSnap.data() as Omit<Group, 'id'>) });
  });
  return list;
}

export async function saveGroup(group: Omit<Group, 'id'> & { id?: string }): Promise<Group> {
  const data = {
    name: group.name,
    memberChatIds: group.memberChatIds,
    color: group.color || 'emerald',
  };
  try {
    if (group.id) {
      await updateDoc(doc(db, 'groups', group.id), data);
      return { id: group.id, ...data };
    }
    const docRef = await addDoc(collection(db, 'groups'), data);
    return { id: docRef.id, ...data };
  } catch (error) {
    if (isQuotaError(error)) throw new QuotaError();
    throw error;
  }
}

export async function deleteGroup(id: string): Promise<void> {
  await deleteDoc(doc(db, 'groups', id));
}

// --- Worker test endpoint (Telegram test message) ---

const WORKER_URL_KEY = 'worker_url';

export function getWorkerUrl(): string {
  try {
    return (localStorage.getItem(WORKER_URL_KEY) || '').replace(/\/$/, '');
  } catch {
    return '';
  }
}

export function setWorkerUrl(url: string): void {
  try {
    localStorage.setItem(WORKER_URL_KEY, url.trim().replace(/\/$/, ''));
  } catch {
    // Storage unavailable: the URL simply will not persist.
  }
}

// Sends a test message through the Worker (the browser never holds the bot
// token). The Worker only tests chat IDs that exist in the saved contacts.
export async function testContactViaWorker(
  chatId: string,
  name?: string
): Promise<{ success: boolean; message: string }> {
  const workerUrl = getWorkerUrl();
  if (!workerUrl) {
    throw new Error(
      'أضف رابط الـ Worker أولاً من نافذة "تشغيل 24/7" (بعد نشر الـ Worker على Cloudflare).'
    );
  }
  const res = await fetch(`${workerUrl}/?test=${encodeURIComponent(chatId)}`);
  const data = await res.json().catch(() => ({}));
  if (res.ok && data.success) {
    return { success: true, message: data.message || 'تم التحقق والاتصال بنجاح!' };
  }
  throw new Error(data.error || 'فشل التحقق من الاتصال.');
}

export { cacheAlarms };
