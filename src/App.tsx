import React, { useState, useEffect, useRef } from 'react';
import { Alarm, AlarmReason, Contact, Attachment, Group } from './types';
import { Bell, Plus, Trash2, Clock, Users, MessageCircle, AlertCircle, CheckCircle2, Phone, Save, ExternalLink, Edit, X, Search, Filter, Moon, Sun , BellRing, ServerCrash, AlertTriangle, Calendar, RefreshCw, Download, Printer, FileText, FileDown, Loader2, Paperclip, SendHorizontal, FileCheck, HardDrive, Layers, UserCheck, FolderPlus, Sparkles, List, GitCommit, CalendarDays, Activity, Zap, Archive, ArchiveRestore, RotateCcw, FolderArchive, Inbox, Copy, Check, Code, ShieldCheck } from 'lucide-react';
import { format, isToday, isTomorrow, addDays, isBefore } from 'date-fns';
import { ar } from 'date-fns/locale';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { GOOGLE_APPS_SCRIPT_CODE, CLOUDFLARE_WORKER_CODE } from './automationScripts';
import {
  fetchAlarms as fetchAlarmsFromCloud,
  fetchContacts as fetchContactsFromCloud,
  fetchGroups as fetchGroupsFromCloud,
  createAlarm as createAlarmInCloud,
  updateAlarm as updateAlarmInCloud,
  deleteAlarm as deleteAlarmFromCloud,
  setAlarmArchived,
  snoozeAlarm as snoozeAlarmInCloud,
  retryAlarm as retryAlarmInCloud,
  addContact as addContactInCloud,
  deleteContact as deleteContactFromCloud,
  saveGroup as saveGroupInCloud,
  deleteGroup as deleteGroupFromCloud,
  testContactViaWorker,
  getWorkerUrl,
  setWorkerUrl,
  isQuotaError,
  cacheAlarms,
} from './firestore';

// Labels for the customer-linked reminder reason
const REASON_LABELS: Record<AlarmReason, string> = {
  collection: 'تحصيل',
  call: 'مكالمة',
  appointment: 'موعد',
  other: 'أخرى',
};

// Customer names seen in archived alarm messages (names only — no Chat IDs).
// Used as autocomplete suggestions together with the saved contacts.
// The field itself stays free text: any name can be typed.
const ARCHIVED_CUSTOMER_NAMES: string[] = [
  'عدلي عبد الهادي', 'مفرح', 'حمادة ابو خضرا', 'حماده عبد الخالق',
  'محمد حمدين الغنام', 'عويس سيف', 'عيد ادريس', 'محمد احمد الوسطى',
  'محمد خالد', 'عيد احمد عبد الفتاح', 'أيمن منصور', 'هاني مبروك',
  'محمد الدعيكي', 'عمرو حسن عابد', 'علي حجازي', 'حجاج قصر شانة',
  'ابراهيم ابو سريع', 'جمال علام', 'جاب الله', 'روبي سيد عبد الواحد',
  'محمد سيد مصطفى الصعيدي', 'احمد نصر', 'عارف صلاح', 'محمود مسعود',
  'فرج محمد مسلم (السحابه)', 'بادية فارم', 'خليفة عامر', 'ربيع قرني',
  'ابراهيم عيد (الخواجات)', 'سيد محمود سيد (السحابه)', 'حسام عبد القادر',
  'سيد رشيد', 'الحاج شريف الديب', 'جمال مختار', 'الخيرات',
  'ممدوح عبدالقادر', 'احمد سيد طاميه', 'مصطفى مناشوي', 'معوض صابر',
  'أحمد سلامة', 'محمد فتحي مرعب', 'محمود سامي', 'محمد خالد قرني',
  'حماصة محمد', 'محمود محمد دريس', 'علاء عدلي', 'حازم برغوت',
  'الحاج أيمن محمود يوسف', 'حامد ابراهيم', 'نور حميده', 'محمد ابو فهد',
  'محمد عدلي الوسطى', 'احمد سلامه (حلوان)', 'رمضان جابر', 'عمرو نصر',
  'اسامه علي عبدالكريم', 'حسام عدلي عبود', 'محمد حماد قرني',
  'محيسن ابو حمره', 'د.محمد العسكري', 'شعبان فتحي', 'يوسف شعبان',
  'حسين عبدالفتاح',
];

export default function App() {
  const [alarms, setAlarms] = useState<Alarm[]>(() => {
    try {
      const cached = localStorage.getItem('cached_alarms');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode');
    return saved === 'true';
  });

  useEffect(() => {
    localStorage.setItem('darkMode', isDarkMode.toString());
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);
  const [contacts, setContacts] = useState<Contact[]>(() => {
    try {
      const cached = localStorage.getItem('cached_contacts');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [groups, setGroups] = useState<Group[]>(() => {
    try {
      const cached = localStorage.getItem('cached_groups');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupColor, setGroupColor] = useState('emerald');
  const [groupMemberChatIds, setGroupMemberChatIds] = useState<string[]>([]);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [groupToDelete, setGroupToDelete] = useState<string | null>(null);
  const [groupToastMessage, setGroupToastMessage] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'timeline' | 'list'>('timeline');
  const [activeTab, setActiveTab] = useState<'active' | 'archive'>('active');
  const [archivingAlarmId, setArchivingAlarmId] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !localStorage.getItem('cached_alarms'));
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(true);
  const [deletingAlarmId, setDeletingAlarmId] = useState<string | null>(null);
  const [retryingAlarmId, setRetryingAlarmId] = useState<string | null>(null);
  const [alarmToDelete, setAlarmToDelete] = useState<string | null>(null);
  const [deletingContactId, setDeletingContactId] = useState<string | null>(null);
  const [contactToDelete, setContactToDelete] = useState<string | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [isExportingPDF, setIsExportingPDF] = useState(false);
  const [isQuotaExceeded, setIsQuotaExceeded] = useState(false);
  const [dismissQuotaBanner, setDismissQuotaBanner] = useState(false);
  const [showAutomationModal, setShowAutomationModal] = useState(false);
  const [workerUrlInput, setWorkerUrlInput] = useState(() => getWorkerUrl());
  const [copiedScript, setCopiedScript] = useState<'gas' | 'cf' | null>(null);
  const [automationScriptType, setAutomationScriptType] = useState<'gas' | 'cf'>('gas');
  const [isSavingAlarm, setIsSavingAlarm] = useState(false);
  const [savingStatusText, setSavingStatusText] = useState('');
  const [isUpdatingAlarm, setIsUpdatingAlarm] = useState(false);
  const [appToast, setAppToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchRequestIdRef = useRef(0);
  const reportRef = useRef<HTMLDivElement>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'info', duration = 5000) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setAppToast({ type, text });
    toastTimerRef.current = setTimeout(() => setAppToast(null), duration);
  };

  // Download a script file directly from the embedded code (no server needed
  // on GitHub Pages: the old /api/script/* download links no longer exist).
  const downloadScript = (code: string, fileName: string) => {
    const blob = new Blob([code], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Attachments State
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [editAttachment, setEditAttachment] = useState<Attachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);

  // Test Contact Connection State
  const [testingContactId, setTestingContactId] = useState<string | null>(null);
  const [testContactResult, setTestContactResult] = useState<{ id: string; success: boolean; message: string } | null>(null);

  // The test message goes through the Cloudflare Worker (the browser never
  // holds the bot token). The Worker URL is set in the 24/7 modal.
  const handleTestContact = async (chatId: string, name?: string) => {
    if (!chatId) return;
    setTestingContactId(chatId);
    setTestContactResult(null);

    try {
      const data = await testContactViaWorker(chatId, name);
      setTestContactResult({ id: chatId, success: true, message: data.message });
    } catch (error) {
      console.error("Test contact error:", error);
      setTestContactResult({
        id: chatId,
        success: false,
        message: error instanceof Error ? error.message : "فشل التحقق من الاتصال.",
      });
    } finally {
      setTestingContactId(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 800 * 1024) {
      showToast("حجم الملف كبير جداً. يرجى اختيار ملف بحجم أقل من 800 كيلوبايت لضمان سرعة الإرسال دون تأخير.", "error");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const base64Data = reader.result as string;
      const attObj: Attachment = {
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || 'application/octet-stream',
        fileData: base64Data
      };
      if (isEdit) {
        setEditAttachment(attObj);
      } else {
        setAttachment(attObj);
      }
    };
    reader.readAsDataURL(file);
  };
  
  // Search and Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState('all');

  // Form State
  const [message, setMessage] = useState('');
  
  // Date State
  const [date, setDate] = useState('');
  
  // Time State
  const [time, setTime] = useState('');
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'weekly' | 'monthly'>('none');
  
  const [selectedContacts, setSelectedContacts] = useState<string[]>(() => {
    try {
      const cached = localStorage.getItem('cached_contacts');
      const parsed: Contact[] = cached ? JSON.parse(cached) : [];
      return parsed.length === 1 ? [parsed[0].id] : [];
    } catch {
      return [];
    }
  });
  const [manualChatIds, setManualChatIds] = useState('');

  // Customer-linked reminder (optional): which customer, expected amount, reason
  const [customerName, setCustomerName] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<AlarmReason>('collection');
  // Snooze menu: id of the alarm whose snooze menu is open (null = none)
  const [snoozeMenuFor, setSnoozeMenuFor] = useState<string | null>(null);
  const [snoozingAlarmId, setSnoozingAlarmId] = useState<string | null>(null);

  // Autocomplete suggestions for the customer field: saved contacts first,
  // then names seen in archived alarm messages (deduped, max 8).
  const customerSuggestions = React.useMemo(() => {
    const query = customerName.trim();
    const all = [...contacts.map(c => c.name), ...ARCHIVED_CUSTOMER_NAMES];
    const seen = new Set<string>();
    return all.filter(name => {
      if (!name || seen.has(name)) return false;
      seen.add(name);
      if (name === query) return false;
      return query === '' || name.includes(query);
    }).slice(0, 8);
  }, [customerName, contacts]);

  // Auto-select the contact if there is only one contact in the system and none selected yet
  useEffect(() => {
    if (contacts.length === 1 && selectedContacts.length === 0) {
      setSelectedContacts([contacts[0].id]);
    }
  }, [contacts]);

  // Contact Form State
  const [contactName, setContactName] = useState('');
  const [contactChatId, setContactChatId] = useState('');

  // Edit Alarm State
  const [editingAlarm, setEditingAlarm] = useState<Alarm | null>(null);
  const [editMessage, setEditMessage] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editRepeat, setEditRepeat] = useState<'none' | 'daily' | 'weekly' | 'monthly'>('none');
  const [editSelectedContacts, setEditSelectedContacts] = useState<string[]>([]);
  const [editManualChatIds, setEditManualChatIds] = useState('');

  
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>('default');

  useEffect(() => {
    if ('Notification' in window) {
      setNotificationPermission(Notification.permission);
    } else {
      setNotificationPermission('unsupported');
    }
  }, []);

  const requestNotificationPermission = async () => {
    if (!('Notification' in window)) {
      showToast('متصفحك لا يدعم الإشعارات', 'error');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
  };

  useEffect(() => {
    if (notificationPermission !== 'granted') return;

    const timeouts: NodeJS.Timeout[] = [];
    const now = Date.now();

    alarms.forEach(alarm => {
      if (!alarm.active) return;
      const alarmTime = new Date(alarm.time).getTime();
      const timeUntilAlarm = alarmTime - now;

      // Only schedule local notifications for alarms in the future, up to 24 hours
      if (timeUntilAlarm > 0 && timeUntilAlarm <= 86400000) {
        const timeout = setTimeout(() => {
          new Notification('تنبيه من فريق العمل', {
            body: alarm.message
          });
          // Also try to play a sound if possible (optional)
          fetchAlarms(); // refresh to update active status
        }, timeUntilAlarm);
        timeouts.push(timeout);
      }
    });

    return () => {
      timeouts.forEach(t => clearTimeout(t));
    };
  }, [alarms, notificationPermission]);

  const openEditModal = (alarm: Alarm) => {
    setEditingAlarm(alarm);
    setEditMessage(alarm.message);
    setEditRepeat(alarm.repeat || 'none');
    setEditAttachment(alarm.attachment || null);
    
    const d = new Date(alarm.time);
    const formattedDate = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
    setEditDate(formattedDate);
    const formattedTime = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
    setEditTime(formattedTime);

    // Map chatIds to selectedContacts and manualChatIds
    // ChatIds that match a contact are selected contacts, others are manual
    const knownContactChatIds = contacts.map(c => c.chatId);
    const selectedIds = alarm.chatIds
      .filter(chatId => knownContactChatIds.includes(chatId))
      .map(chatId => contacts.find(c => c.chatId === chatId)?.id)
      .filter(id => id !== undefined) as string[];
    
    const manualIds = alarm.chatIds.filter(chatId => !knownContactChatIds.includes(chatId));
    
    setEditSelectedContacts(selectedIds);
    setEditManualChatIds(manualIds.join(', '));
  };

  const handleUpdateAlarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUpdatingAlarm || !editingAlarm) return;
    if (!editMessage.trim()) {
      showToast("يرجى كتابة نص الرسالة أولاً", "error");
      return;
    }
    if (!editDate || !editTime) {
      showToast("يرجى اختيار التاريخ والوقت أولاً", "error");
      return;
    }
    if (editSelectedContacts.length === 0 && !editManualChatIds.trim()) {
      showToast("يرجى اختيار مستلم واحد على الأقل من فريق العمل أو إدخال Chat ID", "error");
      return;
    }

    const dateTimeStr = `${editDate}T${editTime}:00`;
    const dateTime = new Date(dateTimeStr);
    
    const manualIds = editManualChatIds.split(',')
      .map(p => p.trim())
      .filter(p => p.length > 0);
      
    const invalidIds = manualIds.filter(id => id.startsWith('+') || id.startsWith('00') || (id.startsWith('0') && id.length > 9));
    if (invalidIds.length > 0) {
      showToast("بعض معرفات تليجرام الإضافية التي أدخلتها تبدو كأرقام هواتف. يرجى إدخال Chat ID صحيح لتليجرام.", "error");
      return;
    }

    const selectedContactChatIds = editSelectedContacts
      .map(id => contacts.find(c => c.id === id)?.chatId)
      .filter(p => p !== undefined) as string[];

    const allChatIds = Array.from(new Set([...manualIds, ...selectedContactChatIds]));
    if (allChatIds.length === 0) {
      showToast("تعذر العثور على معرّف المستلم المحدد. يرجى إعادة اختيار المستلم.", "error");
      return;
    }

    setIsUpdatingAlarm(true);
    try {
      const updatedAlarm = await updateAlarmInCloud({
        ...editingAlarm,
        time: dateTime.toISOString(),
        message: editMessage,
        chatIds: allChatIds,
        repeat: editRepeat,
        attachment: editAttachment,
        active: true, // Reactivate it on update
        // Keep the customer-linked reminder fields (edit form doesn't change them)
        customerName: editingAlarm.customerName,
        amount: editingAlarm.amount,
        reason: editingAlarm.reason,
      });
      fetchRequestIdRef.current++;
      setAlarms(prev => {
        const next = prev.map(a => a.id === updatedAlarm.id ? updatedAlarm : a);
        try { localStorage.setItem('cached_alarms', JSON.stringify(next)); } catch {}
        return next;
      });
      setEditingAlarm(null);
      setEditAttachment(null);
      showToast("تم تحديث التنبيه بنجاح!", "success");
      fetchAlarms(true);
    } catch (error) {
      console.warn("Update alarm failed:", error);
      showToast(
        isQuotaError(error)
          ? "تم الوصول للحد اليومي المجاني لقاعدة البيانات. أُبقي التنبيه القديم كما هو."
          : "حدث خطأ أثناء الاتصال بقاعدة البيانات. يرجى المحاولة مرة أخرى.",
        "error"
      );
    } finally {
      setIsUpdatingAlarm(false);
    }
  };

  useEffect(() => {
    fetchAlarms();
    fetchContacts();
    fetchGroups();
    
    // Poll for updates every 2 minutes to stay well within Firestore read limits
    const interval = setInterval(() => {
      fetchAlarms(true);
    }, 120000);
    
    return () => clearInterval(interval);
  }, []);

  const fetchGroups = async (retries = 2) => {
    try {
      const data = await fetchGroupsFromCloud();
      setIsQuotaExceeded(false);
      setGroups(data);
      try { localStorage.setItem('cached_groups', JSON.stringify(data)); } catch {}
    } catch (error) {
      if (isQuotaError(error)) {
        setIsQuotaExceeded(true);
        return;
      }
      if (retries > 0) {
        setTimeout(() => fetchGroups(retries - 1), 3000);
      } else {
        console.warn('Could not refresh groups from Firestore:', error);
      }
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) {
      showToast("يرجى إدخال اسم المجموعة", "error");
      return;
    }
    if (groupMemberChatIds.length === 0) {
      showToast("يرجى اختيار عضو واحد على الأقل للمجموعة", "error");
      return;
    }

    try {
      const payload = {
        name: groupName,
        color: groupColor,
        memberChatIds: groupMemberChatIds
      };

      await saveGroupInCloud(editingGroup ? { ...payload, id: editingGroup.id } : payload);
      setShowGroupModal(false);
      setEditingGroup(null);
      setGroupName('');
      setGroupMemberChatIds([]);
      setGroupColor('emerald');
      showToast("تم حفظ المجموعة بنجاح!", "success");
      fetchGroups();
    } catch (err) {
      console.error("Error saving group:", err);
      showToast("حدث خطأ أثناء حفظ المجموعة", "error");
    }
  };

  const handleDeleteGroup = async (id: string) => {
    setDeletingGroupId(id);
    try {
      await deleteGroupFromCloud(id);
      fetchGroups();
      showToast("تم حذف المجموعة", "success");
    } catch (error) {
      console.error("Error deleting group:", error);
      showToast("حدث خطأ أثناء حذف المجموعة", "error");
    } finally {
      setDeletingGroupId(null);
      setGroupToDelete(null);
    }
  };

  const handleSelectGroupForAlert = (group: Group) => {
    const matchingContactIds = contacts
      .filter(c => group.memberChatIds.includes(c.chatId))
      .map(c => c.id);

    setSelectedContacts(matchingContactIds);

    // Scroll to alarm form
    window.scrollTo({ top: 0, behavior: 'smooth' });

    setGroupToastMessage(`تم تحديد أعضاء مجموعة "${group.name}" (${matchingContactIds.length} عضو) لإرسال التنبيه الجماعي!`);
    setTimeout(() => setGroupToastMessage(null), 5000);
  };

  const openCreateGroupModal = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupColor('emerald');
    setGroupMemberChatIds([]);
    setShowGroupModal(true);
  };

  const openEditGroupModal = (group: Group) => {
    setEditingGroup(group);
    setGroupName(group.name);
    setGroupColor(group.color || 'emerald');
    setGroupMemberChatIds(group.memberChatIds || []);
    setShowGroupModal(true);
  };

  const fetchContacts = async (retries = 2) => {
    try {
      const data = await fetchContactsFromCloud();
      setIsQuotaExceeded(false);
      setContacts(data);
      try { localStorage.setItem('cached_contacts', JSON.stringify(data)); } catch {}
    } catch (error) {
      if (isQuotaError(error)) {
        setIsQuotaExceeded(true);
        return;
      }
      if (retries > 0) {
        setTimeout(() => fetchContacts(retries - 1), 3000);
      } else {
        console.warn('Could not refresh contacts from Firestore:', error);
      }
    }
  };

  const fetchAlarms = async (hideLoading = false, retries = 3, reqId?: number) => {
    const currentReqId = reqId ?? ++fetchRequestIdRef.current;
    try {
      const data = await fetchAlarmsFromCloud();
      if (currentReqId !== fetchRequestIdRef.current) return;
      setIsQuotaExceeded(false);
      setAlarms(data);
      cacheAlarms(data);
      setConnectionError(null);
      setIsConnected(true);
      if (!hideLoading) setLoading(false);
      return;
    } catch (error) {
      if (currentReqId !== fetchRequestIdRef.current) return;
      if (isQuotaError(error)) {
        setIsQuotaExceeded(true);
        if (!hideLoading) setLoading(false);
        return;
      }
      if (retries > 0) {
        setTimeout(() => fetchAlarms(hideLoading, retries - 1, currentReqId), 2500);
        return;
      }
      console.warn('Could not refresh alarms from Firestore:', error);
      setIsConnected(false);
      if (!hideLoading && alarms.length === 0) {
        setConnectionError('فشل الاتصال بقاعدة البيانات. يرجى التحقق من اتصالك بالإنترنت.');
      }
    } finally {
      if (!hideLoading && retries === 0) setLoading(false);
    }
  };

  const handleAddAlarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingAlarm) return;

    if (!message.trim()) {
      showToast("يرجى كتابة نص الرسالة أولاً", "error");
      return;
    }
    if (!date) {
      showToast("يرجى اختيار التاريخ أولاً (اليوم / غداً / أسبوع أو من التقويم)", "error");
      return;
    }
    if (!time) {
      showToast("يرجى تحديد الوقت أولاً", "error");
      return;
    }

    // If user didn't explicitly pick a contact but only 1 contact exists, auto-use it
    const effectiveSelectedContacts =
      selectedContacts.length === 0 && !manualChatIds.trim() && contacts.length === 1
        ? [contacts[0].id]
        : selectedContacts;

    if (effectiveSelectedContacts.length === 0 && !manualChatIds.trim()) {
      showToast("يرجى اختيار مستلم واحد على الأقل من فريق العمل أو إدخال Chat ID", "error");
      return;
    }

    const dateTimeStr = `${date}T${time}:00`;
    const dateTime = new Date(dateTimeStr);
    if (isNaN(dateTime.getTime())) {
      showToast("صيغة التاريخ أو الوقت غير صالحة. يرجى التحقق والمحاولة مرة أخرى.", "error");
      return;
    }
    
    // Split manual chat IDs and add to selected contacts
    const manualIds = manualChatIds.split(',')
      .map(p => p.trim())
      .filter(p => p.length > 0);
      
    const invalidIds = manualIds.filter(id => id.startsWith('+') || id.startsWith('00') || (id.startsWith('0') && id.length > 9));
    if (invalidIds.length > 0) {
      showToast("بعض معرفات تليجرام الإضافية التي أدخلتها تبدو كأرقام هواتف. يرجى إدخال Chat ID صحيح لتليجرام.", "error");
      return;
    }

    // Map selected contact IDs to their chat IDs
    const selectedContactChatIds = effectiveSelectedContacts
      .map(id => contacts.find(c => c.id === id)?.chatId)
      .filter(p => p !== undefined) as string[];

    const allChatIds = Array.from(new Set([...manualIds, ...selectedContactChatIds]));
    if (allChatIds.length === 0) {
      showToast("لم يتم العثور على معرّف تليجرام صالح للمستلم. يرجى إعادة اختيار المستلم.", "error");
      return;
    }

    setIsSavingAlarm(true);
    setSavingStatusText('جاري الحفظ والجدولة...');

    try {
      const createdAlarm = await createAlarmInCloud({
        time: dateTime.toISOString(),
        message: message.trim(),
        chatIds: allChatIds,
        repeat,
        attachment,
        customerName: customerName.trim() || undefined,
        amount: amount.trim() !== '' ? Number(amount) : undefined,
        reason,
      });
      // Invalidate any older in-flight fetch so it can never overwrite the newly added alarm
      fetchRequestIdRef.current++;
      setAlarms(prev => {
        const next = [...prev.filter(a => a.id !== createdAlarm.id), createdAlarm]
          .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
        try { localStorage.setItem('cached_alarms', JSON.stringify(next)); } catch {}
        return next;
      });

      // Reset form (keep single contact auto-selected for convenience)
      setMessage('');
      setDate('');
      setTime('');
      setRepeat('none');
      setManualChatIds('');
      setCustomerName('');
      setAmount('');
      setReason('collection');
      setSelectedContacts(contacts.length === 1 ? [contacts[0].id] : []);
      setAttachment(null);
      if (fileInputRef.current) fileInputRef.current.value = '';

      showToast("تم حفظ وجدولة التنبيه بنجاح وسيصلك في موعده!", "success");
    } catch (error) {
      if (isQuotaError(error)) {
        // Quota exhausted: keep the alarm locally only (same as the old
        // server did with a local_ id) so it is not lost. The Worker cannot
        // see it until it is saved to Firestore after the quota resets.
        setIsQuotaExceeded(true);
        const localAlarm: Alarm = {
          id: `local_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          time: dateTime.toISOString(),
          message: message.trim(),
          chatIds: allChatIds,
          active: true,
          repeat,
          attachment: attachment || null,
          customerName: customerName.trim() || undefined,
          amount: amount.trim() !== '' ? Number(amount) : undefined,
          reason,
        };
        fetchRequestIdRef.current++;
        setAlarms(prev => {
          const next = [...prev, localAlarm].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
          try { localStorage.setItem('cached_alarms', JSON.stringify(next)); } catch {}
          return next;
        });
        showToast("تم حفظ التنبيه محلياً (مؤقتاً) — تأكد من الاتصال بالسحابة.", "info");
      } else {
        console.warn("Save alarm failed:", error);
        showToast(
          error instanceof Error ? error.message : "فشل في حفظ التنبيه. يرجى المحاولة مرة أخرى.",
          "error",
          7000
        );
      }
    } finally {
      setIsSavingAlarm(false);
      setSavingStatusText('');
    }
  };

  const setDateShortcut = (type: 'today' | 'tomorrow' | 'nextWeek') => {
    const d = new Date();
    if (type === 'tomorrow') d.setDate(d.getDate() + 1);
    if (type === 'nextWeek') d.setDate(d.getDate() + 7);
    
    const formattedDate = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
    setDate(formattedDate);
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName || !contactChatId) return;

    if (contactChatId.trim().startsWith('+') || contactChatId.trim().startsWith('00') || (contactChatId.trim().startsWith('0') && contactChatId.trim().length > 9)) {
      showToast("Chat ID الذي أدخلته يبدو وكأنه رقم هاتف. يرجى إدخال Chat ID الصحيح الخاص بتليجرام (رقم داخلي).", "error");
      return;
    }

    try {
      await addContactInCloud(contactName, contactChatId);
      setContactName('');
      setContactChatId('');
      showToast("تمت إضافة جهة الاتصال بنجاح", "success");
      fetchContacts();
    } catch (error) {
      console.error('Error adding contact:', error);
      showToast("حدث خطأ أثناء الاتصال بقاعدة البيانات", "error");
    }
  };

  const confirmDeleteContact = async (id: string) => {
    if (deletingContactId) return;
    setDeletingContactId(id);
    try {
      await deleteContactFromCloud(id);
      fetchContacts();
      setSelectedContacts(prev => prev.filter(cId => cId !== id));
    } catch (error) {
      console.error('Error deleting contact:', error);
    } finally {
      setDeletingContactId(null);
    }
  };
  const confirmDeleteAlarm = async (id: string) => {
    if (deletingAlarmId) return;
    setDeletingAlarmId(id);
    try {
      await deleteAlarmFromCloud(id);
      fetchAlarms();
    } catch (error) {
      console.error('Error deleting alarm:', error);
    } finally {
      setDeletingAlarmId(null);
    }
  };

  const handleToggleArchive = async (id: string, archived: boolean) => {
    if (archivingAlarmId) return;
    setArchivingAlarmId(id);
    try {
      const alarm = alarms.find(a => a.id === id);
      if (!alarm) return;
      await setAlarmArchived(alarm, archived);
      fetchAlarms();
    } catch (error) {
      console.error('Error archiving alarm:', error);
      showToast("حدث خطأ أثناء الاتصال بقاعدة البيانات", "error");
    } finally {
      setArchivingAlarmId(null);
    }
  };

  const handleRetryAlarm = async (id: string) => {
    if (retryingAlarmId) return;
    setRetryingAlarmId(id);
    try {
      const alarm = alarms.find(a => a.id === id);
      if (!alarm) return;
      await retryAlarmInCloud(alarm);
      fetchAlarms();
      showToast("تمت إعادة جدولة التنبيه وسيُرسل خلال دقيقة", "success");
    } catch (error) {
      console.error('Error retrying alarm:', error);
      showToast("حدث خطأ أثناء الاتصال بقاعدة البيانات", "error");
    } finally {
      setRetryingAlarmId(null);
    }
  };

  const handleSnoozeAlarm = async (id: string, option: '15m' | '1h' | 'tomorrow') => {
    if (snoozingAlarmId) return;
    setSnoozingAlarmId(id);
    setSnoozeMenuFor(null);
    try {
      const alarm = alarms.find(a => a.id === id);
      if (!alarm) return;
      const updatedAlarm = await snoozeAlarmInCloud(alarm, option);
      fetchRequestIdRef.current++;
      setAlarms(prev => {
        const next = prev.map(a => a.id === updatedAlarm.id ? updatedAlarm : a);
        try { localStorage.setItem('cached_alarms', JSON.stringify(next)); } catch {}
        return next;
      });
      const label = option === '15m' ? '15 دقيقة' : option === '1h' ? 'ساعة' : 'بكره';
      showToast(`تم تأجيل التنبيه ${label}`, "success");
    } catch (error) {
      console.error('Error snoozing alarm:', error);
      showToast("حدث خطأ أثناء الاتصال بقاعدة البيانات", "error");
    } finally {
      setSnoozingAlarmId(null);
    }
  };

  const handleOpenReport = () => {
    setShowReportModal(true);
  };

  const handleDownloadPDF = async () => {
    try {
      setIsExportingPDF(true);

      const container = document.createElement('div');
      container.style.position = 'absolute';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.width = '800px';
      container.style.backgroundColor = '#ffffff';
      container.style.color = '#1e293b';
      container.style.fontFamily = "'Cairo', sans-serif, system-ui";
      container.style.padding = '30px';
      container.setAttribute('dir', 'rtl');

      const alarmsHtml = alarms.map(alarm => `
        <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 16px; margin-bottom: 12px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <span style="font-weight: bold; font-size: 14px; color: #4f46e5;">${format(new Date(alarm.time), 'EEEE، dd MMMM yyyy - HH:mm', { locale: ar })}</span>
            <div>
              <span style="font-size: 12px; padding: 3px 10px; border-radius: 9999px; font-weight: bold; background: ${alarm.active ? '#dcfce7' : '#e2e8f0'}; color: ${alarm.active ? '#15803d' : '#475569'};">
                ${alarm.active ? 'نشط' : 'غير نشط'}
              </span>
              ${alarm.repeat && alarm.repeat !== 'none' ? `
                <span style="font-size: 12px; padding: 3px 10px; border-radius: 9999px; background: #dbeafe; color: #1e40af; margin-right: 6px;">
                  ${alarm.repeat === 'daily' ? 'يومياً' : 'أسبوعياً'}
                </span>
              ` : ''}
            </div>
          </div>
          <div style="font-size: 14px; font-weight: 600; color: #0f172a; margin-bottom: 8px;">${alarm.message}</div>
          ${(alarm.chatIds && alarm.chatIds.length > 0) ? `
            <div style="font-size: 12px; color: #64748b;">
              <span>المستلمون: </span>
              <strong style="color: #334155;">${alarm.chatIds.map(id => contacts.find(c => c.chatId === id)?.name || id).join('، ')}</strong>
            </div>
          ` : ''}
          ${alarm.error ? `
            <div style="margin-top: 8px; background: #fef2f2; border: 1px solid #fecaca; color: #dc2626; padding: 8px 12px; border-radius: 8px; font-size: 12px;">
              <strong>خطأ: </strong>${alarm.error}
            </div>
          ` : ''}
        </div>
      `).join('');

      container.innerHTML = `
        <div style="text-align: center; border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px;">
          <h1 style="margin: 0; color: #4f46e5; font-size: 24px; font-weight: bold;">تقرير التنبيهات المجدولة</h1>
          <p style="margin: 6px 0 0 0; color: #64748b; font-size: 13px;">تاريخ التصدير: ${format(new Date(), 'dd MMMM yyyy - hh:mm a', { locale: ar })}</p>
        </div>
        
        <div style="display: flex; gap: 12px; margin-bottom: 24px; text-align: center;">
          <div style="flex: 1; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 12px; border-radius: 10px;">
            <div style="font-size: 12px; color: #64748b;">إجمالي التنبيهات</div>
            <div style="font-size: 18px; font-weight: bold; color: #0f172a;">${alarms.length}</div>
          </div>
          <div style="flex: 1; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 12px; border-radius: 10px;">
            <div style="font-size: 12px; color: #64748b;">التنبيهات النشطة</div>
            <div style="font-size: 18px; font-weight: bold; color: #16a34a;">${alarms.filter(a => a.active).length}</div>
          </div>
          <div style="flex: 1; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 12px; border-radius: 10px;">
            <div style="font-size: 12px; color: #64748b;">غير النشطة / المنتهية</div>
            <div style="font-size: 18px; font-weight: bold; color: #64748b;">${alarms.filter(a => !a.active).length}</div>
          </div>
        </div>

        <h2 style="font-size: 16px; font-weight: bold; color: #334155; margin-bottom: 12px;">قائمة التنبيهات المجدولة (${alarms.length})</h2>
        ${alarmsHtml || '<p style="color: #94a3b8; font-style: italic;">لا توجد تنبيهات مسجلة</p>'}
      `;

      document.body.appendChild(container);

      const canvas = await html2canvas(container, {
        scale: 2,
        useCORS: true,
        logging: false,
        backgroundColor: '#ffffff'
      });

      document.body.removeChild(container);

      const imgData = canvas.toDataURL('image/png');
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });

      const imgWidth = 210;
      const pageHeight = 297;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 0;

      pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;

      while (heightLeft > 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save(`next_alarm_report_${format(new Date(), 'yyyy-MM-dd')}.pdf`);
    } catch (err) {
      console.error("PDF Export error:", err);
      showToast("حدث خطأ أثناء إنشاء ملف PDF", "error");
    } finally {
      setIsExportingPDF(false);
    }
  };

  const handlePrintReport = () => {
    window.print();
  };

  const handleDownloadHTMLReport = () => {
    try {
      const alarmsHtml = alarms.map(alarm => `
        <div class="card">
          <div class="row"><strong>التاريخ والوقت:</strong> ${new Date(alarm.time).toLocaleString('ar-EG', { dateStyle: 'full', timeStyle: 'short' })}</div>
          <div class="row"><strong>الرسالة:</strong> ${alarm.message}</div>
          <div class="row"><strong>الحالة:</strong> ${alarm.active ? 'نشط' : 'غير نشط'}</div>
          <div class="row"><strong>التكرار:</strong> ${alarm.repeat === 'daily' ? 'يومياً' : alarm.repeat === 'weekly' ? 'أسبوعياً' : 'بدون تكرار'}</div>
          ${alarm.chatIds?.length ? `<div class="row"><strong>جهات الاتصال:</strong> ${alarm.chatIds.map(id => contacts.find(c => c.chatId === id)?.name || id).join('، ')}</div>` : ''}
          ${alarm.error ? `<div class="row error"><strong>خطأ:</strong> ${alarm.error}</div>` : ''}
        </div>
      `).join('');

      const htmlContent = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <title>تقرير التنبيهات المجدولة</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap');
    body { font-family: 'Cairo', sans-serif; padding: 24px; max-width: 900px; margin: 0 auto; color: #1e293b; background: #f8fafc; }
    .header { text-align: center; background: white; padding: 20px; border-radius: 16px; margin-bottom: 24px; border: 1px solid #e2e8f0; }
    h1 { margin: 0; color: #4f46e5; }
    p.date { color: #64748b; font-size: 14px; margin-top: 4px; }
    h2 { color: #334155; border-bottom: 2px solid #cbd5e1; padding-bottom: 8px; margin-top: 32px; }
    .card { background: white; border: 1px solid #cbd5e1; border-radius: 12px; padding: 16px; margin-bottom: 12px; }
    .row { margin-bottom: 6px; font-size: 14px; }
    .row strong { color: #475569; display: inline-block; width: 130px; }
    .error { color: #dc2626; background: #fef2f2; padding: 8px 12px; border-radius: 6px; border: 1px solid #fecaca; margin-top: 8px; font-size: 13px; }
    @media print { body { background: white; padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>تقرير التنبيهات المجدولة</h1>
    <p class="date">تاريخ التصدير: ${new Date().toLocaleString('ar-EG')}</p>
  </div>
  <h2>قائمة التنبيهات (${alarms.length})</h2>
  ${alarmsHtml || '<p>لا توجد تنبيهات مسجلة</p>'}
</body>
</html>`;

      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `next_alarm_report_${format(new Date(), 'yyyy-MM-dd')}.html`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("Download error:", err);
      showToast("حدث خطأ أثناء تحميل الملف", "error");
    }
  };


  const groupedAlarms = {
    today: [] as Alarm[],
    tomorrow: [] as Alarm[],
    next7Days: [] as Alarm[],
    later: [] as Alarm[],
    past: [] as Alarm[]
  };

  const now = new Date();
  const nextWeek = addDays(now, 7);

  const activeAlarmsCount = alarms.filter(a => !a.archived).length;
  const archivedAlarmsCount = alarms.filter(a => !!a.archived).length;

  const filteredAlarms = alarms.filter(alarm => {
    if (!alarm || typeof alarm.message !== 'string' || !alarm.time) return false;
    // Filter by Active vs Archive tab
    if (activeTab === 'archive') {
      if (!alarm.archived) return false;
    } else {
      if (alarm.archived) return false;
    }

    const searchText = ((alarm.message || '') + ' ' + (alarm.customerName || '')).toLowerCase();
    const matchesSearch = searchText.includes((searchQuery || '').toLowerCase());
    
    let matchesFilter = true;
    const alarmDate = new Date(alarm.time);
    const isPast = alarmDate.getTime() < now.getTime();
    
    if (filterType === 'active') {
      matchesFilter = alarm.active && !isPast;
    } else if (filterType === 'past') {
      matchesFilter = !alarm.active || isPast;
    } else if (filterType === 'daily') {
      matchesFilter = alarm.repeat === 'daily';
    } else if (filterType === 'weekly') {
      matchesFilter = alarm.repeat === 'weekly';
    }

    return matchesSearch && matchesFilter;
  });

  filteredAlarms.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

  filteredAlarms.forEach(alarm => {
    const d = new Date(alarm.time);
    const isPastAlarm = d.getTime() < now.getTime();
    
    if (isPastAlarm) {
      groupedAlarms.past.unshift(alarm); // Add to beginning so most recent past is first
    } else if (isToday(d)) {
      groupedAlarms.today.push(alarm);
    } else if (isTomorrow(d)) {
      groupedAlarms.tomorrow.push(alarm);
    } else if (isBefore(d, nextWeek)) {
      groupedAlarms.next7Days.push(alarm);
    } else {
      groupedAlarms.later.push(alarm);
    }
  });

  const getOverlappingAlarms = (alarm: Alarm, allAlarms: Alarm[]) => {
    if (!alarm.active) return [];
    const t = new Date(alarm.time).getTime();
    return allAlarms.filter(other => {
      if (other.id === alarm.id || !other.active) return false;
      const ot = new Date(other.time).getTime();
      return Math.abs(t - ot) <= 30 * 60 * 1000; // within 30 minutes
    });
  };

  const renderTimelineCard = (alarm: Alarm) => {
    const alarmDate = new Date(alarm.time);
    const isPast = alarmDate.getTime() < Date.now();
    const overlapping = getOverlappingAlarms(alarm, filteredAlarms);

    return (
      <div key={alarm.id} className="relative pr-8 pb-6 last:pb-0">
        {/* Connector line to next node */}
        <div className="absolute right-[11px] top-6 bottom-0 w-[2px] bg-slate-200 dark:bg-slate-700"></div>

        {/* Timeline Node Dot */}
        <div className={`absolute right-0 top-1 w-6 h-6 rounded-full border-2 flex items-center justify-center z-10 transition-all ${
          overlapping.length > 0
            ? 'bg-amber-500 border-amber-200 text-white shadow-lg shadow-amber-500/30 animate-pulse'
            : !alarm.active || isPast
            ? 'bg-slate-200 border-slate-300 text-slate-500 dark:bg-slate-700 dark:border-slate-600'
            : 'bg-emerald-500 border-emerald-200 text-white shadow-md shadow-emerald-500/20'
        }`}>
          {overlapping.length > 0 ? (
            <Zap size={12} />
          ) : alarm.repeat && alarm.repeat !== 'none' ? (
            <RefreshCw size={10} />
          ) : (
            <div className="w-1.5 h-1.5 rounded-full bg-white"></div>
          )}
        </div>

        {/* Timeline Card Body */}
        <div className={`p-4 rounded-2xl border transition-all ${
          overlapping.length > 0
            ? 'bg-amber-50/60 border-amber-200/90 dark:bg-amber-950/20 dark:border-amber-900/50 shadow-sm'
            : !alarm.active || isPast
            ? 'bg-slate-50/80 border-slate-200/80 opacity-70 dark:bg-slate-800/40 dark:border-slate-700/60'
            : 'bg-white border-slate-200/90 shadow-sm hover:border-emerald-300 dark:bg-slate-800 dark:border-slate-700'
        }`}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-lg font-black text-slate-800 dark:text-slate-100 font-mono">
                {format(alarmDate, 'HH:mm')}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                • {format(alarmDate, 'EEEE، dd MMMM yyyy', { locale: ar })}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {alarm.repeat === 'daily' && (
                <span className="text-[11px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-bold dark:bg-blue-900/40 dark:text-blue-300">
                  🔄 تكرار يومي
                </span>
              )}
              {alarm.repeat === 'weekly' && (
                <span className="text-[11px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-bold dark:bg-purple-900/40 dark:text-purple-300">
                  📅 تكرار أسبوعي
                </span>
              )}
              {alarm.repeat === 'monthly' && (
                <span className="text-[11px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-bold dark:bg-emerald-900/40 dark:text-emerald-300">
                  🗓️ تكرار شهري
                </span>
              )}

              <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                !alarm.active || isPast
                  ? 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
              }`}>
                {(!alarm.active || isPast) ? 'منتهي' : 'نشط'}
              </span>
            </div>
          </div>

          {/* Message */}
          <p className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-2">
            {alarm.message}
          </p>

          {/* Customer-linked reminder */}
          {(alarm.customerName || alarm.amount !== undefined || alarm.reason) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
              {alarm.customerName && (
                <span className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-700 border border-indigo-100 px-2 py-0.5 rounded-full font-bold dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-300">
                  <UserCheck size={12} />
                  {alarm.customerName}
                </span>
              )}
              {alarm.amount !== undefined && (
                <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 border border-emerald-100 px-2 py-0.5 rounded-full font-bold dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300">
                  {alarm.amount.toLocaleString('en-US')} جنيه
                </span>
              )}
              {alarm.reason && (
                <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full font-bold dark:bg-slate-700 dark:border-slate-600 dark:text-slate-300">
                  {REASON_LABELS[alarm.reason]}
                </span>
              )}
            </div>
          )}

          {/* Overlap Alert Badge */}
          {overlapping.length > 0 && (
            <div className="mb-3 p-2 bg-amber-100/90 border border-amber-300 text-amber-900 rounded-xl text-xs flex items-center gap-2 font-bold dark:bg-amber-900/40 dark:border-amber-800 dark:text-amber-200">
              <Zap size={14} className="text-amber-600 dark:text-amber-400 shrink-0 animate-bounce" />
              <span>تداخل زمني: يتصادف هذا التنبيه في نفس الفترة مع {overlapping.length} تنبيهات أخرى!</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60">
            <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1">
                <Users size={12} />
                <span>{alarm.chatIds?.length || 0} مستلم</span>
              </span>
              {alarm.attachment && (
                <span className="flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                  <Paperclip size={12} />
                  <span className="truncate max-w-[120px]">{alarm.attachment.fileName}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleToggleArchive(alarm.id, !alarm.archived)}
                disabled={archivingAlarmId === alarm.id}
                className={`p-1.5 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold ${
                  alarm.archived
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border dark:border-emerald-800'
                    : 'text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:text-slate-400 dark:hover:bg-slate-700'
                }`}
                title={alarm.archived ? "استعادة التنبيه من الأرشيف" : "أرشفة التنبيه"}
              >
                {archivingAlarmId === alarm.id ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : alarm.archived ? (
                  <>
                    <ArchiveRestore size={14} />
                    <span>استعادة</span>
                  </>
                ) : (
                  <Archive size={14} />
                )}
              </button>
              {!alarm.archived && (
                <button
                  onClick={() => openEditModal(alarm)}
                  className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors dark:text-slate-400 dark:hover:bg-slate-700"
                  title="تعديل التنبيه"
                >
                  <Edit size={14} />
                </button>
              )}
              {alarm.active && !alarm.archived && !isPast && (
                <>
                  <div className="relative">
                    <button
                      onClick={() => setSnoozeMenuFor(snoozeMenuFor === alarm.id ? null : alarm.id)}
                      disabled={snoozingAlarmId === alarm.id}
                      className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors dark:text-slate-400 dark:hover:bg-slate-700"
                      title="غفوة (تأجيل التنبيه)"
                    >
                      {snoozingAlarmId === alarm.id ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Clock size={14} />
                      )}
                    </button>
                    {snoozeMenuFor === alarm.id && (
                      <div className="absolute left-0 bottom-full mb-1 z-20 bg-white border border-slate-200 rounded-xl shadow-lg py-1 min-w-[140px] dark:bg-slate-800 dark:border-slate-700">
                        <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, '15m')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">+ 15 دقيقة</button>
                        <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, '1h')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">+ ساعة</button>
                        <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, 'tomorrow')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">بكره (نفس الوقت)</button>
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => handleToggleArchive(alarm.id, true)}
                    disabled={archivingAlarmId === alarm.id}
                    className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold dark:text-slate-400 dark:hover:bg-slate-700"
                    title="تم — أرشفة التنبيه"
                  >
                    <CheckCircle2 size={14} />
                    <span>تم</span>
                  </button>
                </>
              )}
              <button
                onClick={() => setAlarmToDelete(alarm.id)}
                disabled={deletingAlarmId === alarm.id}
                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors dark:text-slate-400 dark:hover:bg-slate-700"
                title="حذف التنبيه نهائياً"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {alarm.error && (
            <div className="mt-2 bg-red-50 border border-red-200 rounded-xl p-2.5 flex items-center justify-between text-xs text-red-700 dark:bg-red-950/40 dark:border-red-900 dark:text-red-300">
              <div className="flex items-center gap-1.5">
                <AlertCircle size={14} className="shrink-0" />
                <span>{alarm.error}</span>
              </div>
              <button
                onClick={() => handleRetryAlarm(alarm.id)}
                disabled={retryingAlarmId === alarm.id}
                className="px-2 py-1 bg-red-100 text-red-700 rounded-lg font-bold hover:bg-red-200 transition-colors dark:bg-red-900 dark:text-red-200"
              >
                إعادة
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderAlarmCard = (alarm: Alarm) => {
    const alarmDate = new Date(alarm.time);
    const isPast = alarmDate.getTime() < Date.now();
    return (
      <div 
        key={alarm.id} 
        className={`p-4 rounded-2xl border flex flex-col gap-4 transition-colors ${
          !alarm.active || isPast ? 'bg-slate-50 border-slate-100 opacity-70 dark:bg-slate-800/50 dark:border-slate-700/50' : 'bg-white border-slate-200 shadow-sm dark:bg-slate-800 dark:border-slate-700'
        }`}
      >
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 w-full">
          <div className="flex items-center gap-3 sm:gap-4 w-full sm:w-auto overflow-hidden">
          <div className="text-xl sm:text-2xl font-black text-slate-800 shrink-0 dark:text-slate-100">
            {format(alarmDate, 'HH:mm')}
          </div>
          <div className="w-[1px] h-8 bg-slate-200 shrink-0 dark:bg-slate-600"></div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-sm text-slate-700 truncate dark:text-slate-200 flex items-center gap-2 flex-wrap">
              <span>{alarm.message}</span>
              {alarm.repeat === 'daily' && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full inline-block shrink-0">يومياً</span>}
              {alarm.repeat === 'weekly' && <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded-full inline-block shrink-0">أسبوعياً</span>}
              {alarm.repeat === 'monthly' && <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full inline-block shrink-0">شهرياً</span>}
            </p>
            <p className="text-xs text-slate-500 truncate dark:text-slate-400">
              {format(alarmDate, 'EEEE، dd MMMM yyyy', { locale: ar })} • {alarm.chatIds?.length || 0} مستلم
            </p>
            {(alarm.customerName || alarm.amount !== undefined || alarm.reason) && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                {alarm.customerName && (
                  <span className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-700 border border-indigo-100 px-2 py-0.5 rounded-full font-bold dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-300">
                    <UserCheck size={12} />
                    {alarm.customerName}
                  </span>
                )}
                {alarm.amount !== undefined && (
                  <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 border border-emerald-100 px-2 py-0.5 rounded-full font-bold dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300">
                    {alarm.amount.toLocaleString('en-US')} جنيه
                  </span>
                )}
                {alarm.reason && (
                  <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full font-bold dark:bg-slate-700 dark:border-slate-600 dark:text-slate-300">
                    {REASON_LABELS[alarm.reason]}
                  </span>
                )}
              </div>
            )}
            {alarm.attachment && (
              <div className="mt-1 flex items-center gap-1.5 text-xs text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-lg w-fit dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-300">
                <Paperclip size={12} className="shrink-0" />
                <span className="font-semibold truncate max-w-[200px]">{alarm.attachment.fileName}</span>
                <span className="text-[10px] text-indigo-400 dark:text-indigo-400 font-mono">({Math.round(alarm.attachment.fileSize / 1024)} KB)</span>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 w-full sm:w-auto border-t sm:border-0 border-slate-100 pt-3 sm:pt-0 dark:border-slate-700">
          <span className={`text-xs px-2 py-1 rounded-md border ${
            alarm.archived ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300' : (!alarm.active || isPast) ? 'bg-white border-slate-200 text-slate-500 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-400' : 'bg-green-50 border-green-100 text-green-700 font-medium dark:bg-green-500/10 dark:border-green-500/20 dark:text-green-400'
          }`}>
            {alarm.archived ? 'مؤرشف' : (!alarm.active || isPast) ? 'منتهي' : 'نشط'}
          </span>
          <button
            onClick={() => handleToggleArchive(alarm.id, !alarm.archived)}
            disabled={archivingAlarmId === alarm.id}
            className={`p-1.5 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold ${
              alarm.archived
                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border dark:border-emerald-800'
                : 'text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:text-slate-500 dark:hover:bg-amber-900/20'
            }`}
            title={alarm.archived ? "استعادة التنبيه من الأرشيف" : "أرشفة التنبيه"}
          >
            {archivingAlarmId === alarm.id ? (
              <Loader2 size={16} className="animate-spin" />
            ) : alarm.archived ? (
              <>
                <ArchiveRestore size={16} />
                <span>استعادة</span>
              </>
            ) : (
              <Archive size={16} />
            )}
          </button>
          {!alarm.archived && (
            <button
              onClick={() => openEditModal(alarm)}
              className="p-1.5 text-slate-400 hover:text-blue-500 hover:bg-blue-50 rounded-lg transition-colors dark:text-slate-500"
              title="تعديل التنبيه"
            >
              <Edit size={16} />
            </button>
          )}
          {alarm.active && !alarm.archived && !isPast && (
            <>
              <div className="relative">
                <button
                  onClick={() => setSnoozeMenuFor(snoozeMenuFor === alarm.id ? null : alarm.id)}
                  disabled={snoozingAlarmId === alarm.id}
                  className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors dark:text-slate-500 dark:hover:bg-slate-700"
                  title="غفوة (تأجيل التنبيه)"
                >
                  {snoozingAlarmId === alarm.id ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Clock size={16} />
                  )}
                </button>
                {snoozeMenuFor === alarm.id && (
                  <div className="absolute left-0 bottom-full mb-1 z-20 bg-white border border-slate-200 rounded-xl shadow-lg py-1 min-w-[140px] dark:bg-slate-800 dark:border-slate-700">
                    <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, '15m')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">+ 15 دقيقة</button>
                    <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, '1h')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">+ ساعة</button>
                    <button type="button" onClick={() => handleSnoozeAlarm(alarm.id, 'tomorrow')} className="w-full text-right px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700">بكره (نفس الوقت)</button>
                  </div>
                )}
              </div>
              <button
                onClick={() => handleToggleArchive(alarm.id, true)}
                disabled={archivingAlarmId === alarm.id}
                className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors flex items-center gap-1 text-xs font-bold dark:text-slate-500 dark:hover:bg-slate-700"
                title="تم — أرشفة التنبيه"
              >
                <CheckCircle2 size={16} />
                <span>تم</span>
              </button>
            </>
          )}
          <button
            onClick={() => setAlarmToDelete(alarm.id)}
            disabled={deletingAlarmId === alarm.id}
            className={`p-1.5 rounded-lg transition-colors ${
              deletingAlarmId === alarm.id 
                ? 'text-slate-300 cursor-not-allowed dark:text-slate-600' 
                : 'text-slate-400 hover:text-red-500 hover:bg-red-50 dark:text-slate-500 dark:hover:bg-red-900/20'
            }`}
            title="حذف التنبيه نهائياً"
          >
            <Trash2 size={16} />
          </button>
        </div>
        </div>
        {alarm.error && (
          <div className="mt-3 bg-red-50 border border-red-100 rounded-lg p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 w-full dark:bg-red-900/10 dark:border-red-900/30 col-span-full">
            <div className="flex items-start gap-2">
              <AlertCircle size={16} className="text-red-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-red-700 dark:text-red-400">حدث خطأ أثناء الإرسال:</p>
                <p className="text-xs text-red-600 dark:text-red-300 mt-0.5">{alarm.error}</p>
              </div>
            </div>
            <button
              onClick={() => handleRetryAlarm(alarm.id)}
              disabled={retryingAlarmId === alarm.id}
              className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors w-full sm:w-auto ${
                retryingAlarmId === alarm.id
                  ? 'bg-red-100 text-red-400 cursor-not-allowed dark:bg-red-900/20 dark:text-red-500'
                  : 'bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-300 dark:hover:bg-red-900/50'
              }`}
            >
              <RefreshCw size={14} className={retryingAlarmId === alarm.id ? 'animate-spin' : ''} />
              {retryingAlarmId === alarm.id ? 'جاري...' : 'إعادة المحاولة'}
            </button>
          </div>
        )}
      </div>
    );
  };

return (
    <div className={`min-h-screen font-sans flex flex-col ${isDarkMode ? "dark bg-slate-900 text-slate-100" : "bg-[#f8fafc] text-[#1e293b]"}`} dir="rtl">
      <div className="max-w-6xl mx-auto w-full p-4 sm:p-6 lg:p-8 flex flex-col gap-6">
        
        
        {connectionError && (
          <div className="bg-red-50 border border-red-200 p-4 rounded-2xl flex items-start gap-3 shadow-sm dark:bg-red-900/20 dark:border-red-800/30">
            <div className="bg-red-100 p-2 rounded-lg text-red-600 shrink-0 dark:bg-red-900/50 dark:text-red-400">
              <ServerCrash size={20} />
            </div>
            <div>
              <h3 className="text-sm font-bold text-red-800 dark:text-red-400">فقدان الاتصال بقاعدة البيانات</h3>
              <p className="text-xs text-red-600 mt-1 dark:text-red-300">{connectionError}</p>
              <ul className="text-[11px] text-red-500 mt-2 list-disc list-inside dark:text-red-400/80">
                <li>تحقق من اتصالك بالإنترنت.</li>
                <li>إذا استمرت المشكلة، قم بتحديث الصفحة.</li>
              </ul>
            </div>
          </div>
        )}

        {isQuotaExceeded && !dismissQuotaBanner && (
          <div className="bg-amber-50 border border-amber-200 p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row items-start justify-between gap-4 shadow-sm dark:bg-amber-950/30 dark:border-amber-800/40">
            <div className="flex items-start gap-3.5">
              <div className="bg-amber-100 p-2.5 rounded-xl text-amber-700 shrink-0 dark:bg-amber-900/50 dark:text-amber-300">
                <AlertTriangle size={22} />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-bold text-amber-900 dark:text-amber-200">
                    تم الوصول للحد اليومي المجاني لقاعدة البيانات (Firestore Quota Limit)
                  </h3>
                  <span className="text-[11px] font-medium bg-amber-200/80 text-amber-800 px-2 py-0.5 rounded-full dark:bg-amber-900/60 dark:text-amber-300">
                    الوضع المحلي المستمر نشط
                  </span>
                </div>
                <p className="text-xs text-amber-800 leading-relaxed dark:text-amber-300/90">
                  تم استهلاك الحصة المجانية اليومية لعمليات القراءة (Quota exceeded). يعمل النظام حالياً بكامل طاقته عبر <strong>نظام التخزين المحلي الآمن</strong>، وتستمر جميع التنبيهات المجدولة وإرسال الرسائل عبر تليجرام في مواعيدها الدقيقة دون أي انقطاع. تتجدد الحصة المجانية تلقائياً كل 24 ساعة.
                </p>
                <div className="flex items-center gap-3 pt-1 flex-wrap text-xs">
                  <a
                    href="https://console.firebase.google.com/project/gen-lang-client-0018644299/firestore/databases/ai-studio-2202ebb2-d800-4cfc-9928-50976c417b8a/data?openUpgradeDialog=true"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-bold text-amber-900 hover:text-amber-950 underline underline-offset-2 dark:text-amber-200 dark:hover:text-amber-100"
                  >
                    لوحة تحكم قاعدة البيانات والترقية
                    <ExternalLink size={13} />
                  </a>
                  <span className="text-amber-300 dark:text-amber-700">•</span>
                  <a
                    href="https://firebase.google.com/pricing#cloud-firestore"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-amber-800 hover:underline dark:text-amber-400"
                  >
                    معلومات حصص Firebase Spark
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            </div>
            <button
              onClick={() => setDismissQuotaBanner(true)}
              className="text-amber-600 hover:text-amber-800 p-1.5 rounded-lg hover:bg-amber-100/60 transition-colors shrink-0 dark:text-amber-400 dark:hover:text-amber-200 dark:hover:bg-amber-900/40 self-start sm:self-center"
              title="إغلاق التنبيه"
            >
              <X size={18} />
            </button>
          </div>
        )}

        {/* Header */}
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-white p-4 rounded-2xl border border-slate-200 shadow-sm gap-4 dark:bg-slate-800 dark:border-slate-700">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 md:gap-8">
            <div className="flex items-center gap-4">
              <div className="bg-gradient-to-br from-indigo-500 to-blue-600 p-2.5 rounded-xl text-white shadow-lg shadow-blue-500/20">
                <Clock size={24} strokeWidth={2.5} />
              </div>
              <div>
                <h1 className="text-2xl font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-indigo-700 to-blue-600 dark:from-indigo-400 dark:to-blue-400 uppercase" dir="ltr">
                  Next Alarm
                </h1>
                <p className="text-xs text-slate-500 font-medium dark:text-slate-400 mt-0.5">نظام إدارة تنبيهات فريق العمل</p>
              </div>
            </div>
            
            {/* Status Indicators Group */}
            <div className="flex items-center gap-2 pt-2 sm:pt-0 sm:border-r border-slate-200 sm:pr-8 dark:border-slate-700">
              <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border ${isConnected ? 'bg-emerald-50 border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/50' : 'bg-red-50 border-red-200 dark:bg-red-950/40 dark:border-red-900/50'}`} title={isConnected ? 'متصل بقاعدة البيانات (Firestore)' : 'تعذر الاتصال بقاعدة البيانات'}>
                <div className="relative flex h-2 w-2">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isConnected ? 'bg-emerald-400' : 'bg-red-400'}`}></span>
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${isConnected ? 'bg-emerald-500' : 'bg-red-500'}`}></span>
                </div>
                <span className={`text-[11px] font-bold ${isConnected ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>{isConnected ? 'متصل بقاعدة البيانات' : 'غير متصل'}</span>
              </div>
              {notificationPermission === 'granted' && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 text-slate-600 rounded-lg border border-slate-100 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700/50" title="إشعارات المتصفح مفعلة">
                   <BellRing size={12} />
                   <span className="text-[11px] font-bold hidden sm:inline">الإشعارات مفعلة</span>
                </div>
              )}
            </div>
          </div>
          
          {/* Action Buttons Group */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => setShowAutomationModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white transition-all text-xs font-bold rounded-xl shadow-sm shadow-emerald-500/20"
              title="تشغيل التنبيهات 24/7 سحابياً عند إغلاق الجهاز"
            >
              <Zap size={14} className="fill-white" />
              <span>تشغيل 24/7 (عند إغلاق الجهاز)</span>
            </button>

            {notificationPermission !== 'granted' && notificationPermission !== 'unsupported' && (
              <button 
                onClick={requestNotificationPermission}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-600 rounded-lg border border-blue-200 hover:bg-blue-100 transition-colors text-xs font-bold dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800"
                title="تفعيل إشعارات المتصفح"
              >
                <BellRing size={14} />
                <span className="hidden md:inline">تفعيل الإشعارات</span>
              </button>
            )}

            <div className="flex items-center gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-200/60 dark:bg-slate-900/50 dark:border-slate-700">
              <button
                onClick={handleDownloadPDF}
                disabled={isExportingPDF}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 transition-colors text-xs font-bold rounded-lg shadow-sm border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700"
                title="تصدير تقرير التنبيهات (PDF)"
              >
                {isExportingPDF ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <>
                    <Download size={14} />
                    <span className="hidden md:inline">تصدير PDF</span>
                  </>
                )}
              </button>
              
              <button 
                onClick={() => window.open(window.location.href, '_blank')}
                className="flex items-center justify-center w-8 h-8 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-100 transition-colors dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                title="فتح في صفحة جديدة"
              >
                <ExternalLink size={14} />
              </button>

              <button 
                onClick={() => setIsDarkMode(!isDarkMode)}
                className="flex items-center justify-center w-8 h-8 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-100 transition-colors dark:bg-slate-800 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                title="تغيير المظهر"
              >
                {isDarkMode ? <Sun size={14} /> : <Moon size={14} />}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 grid grid-cols-1 lg:grid-cols-4 lg:grid-rows-[auto_1fr] gap-6">
          
          {/* Add Alarm Form */}
          <div className="lg:col-span-2 lg:row-span-2 bg-white rounded-3xl p-6 shadow-sm border border-slate-200 flex flex-col dark:bg-slate-800 dark:border-slate-700">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <span className="w-1 h-6 bg-[#25D366] rounded-full"></span>
                تنبيه جديد
              </h2>
            </div>
              
              {appToast && (
                <div
                  className={`mb-4 p-3 rounded-2xl text-xs flex items-center justify-between gap-2 shadow-sm border ${
                    appToast.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-200'
                      : appToast.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200'
                      : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {appToast.type === 'success' ? (
                      <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : appToast.type === 'error' ? (
                      <AlertCircle size={16} className="text-red-600 dark:text-red-400 shrink-0" />
                    ) : (
                      <Sparkles size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
                    )}
                    <span className="font-bold">{appToast.text}</span>
                  </div>
                  <button type="button" onClick={() => setAppToast(null)} className="opacity-70 hover:opacity-100">
                    <X size={14} />
                  </button>
                </div>
              )}

              {groupToastMessage && (
                <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs flex items-center justify-between gap-2 shadow-sm dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-300">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="font-medium">{groupToastMessage}</span>
                  </div>
                  <button type="button" onClick={() => setGroupToastMessage(null)} className="text-emerald-600 hover:text-emerald-800 dark:text-emerald-400">
                    <X size={14} />
                  </button>
                </div>
              )}

              <form onSubmit={handleAddAlarm} noValidate className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <MessageCircle size={16} className="text-slate-400 dark:text-slate-500" />
                    الرسالة
                  </label>
                  <input
                    type="text"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="مثال: تذكير باجتماع المبيعات..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                    required
                  />
                </div>

                {/* Customer-linked reminder (optional) */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <UserCheck size={16} className="text-slate-400 dark:text-slate-500" />
                    العميل (اختياري)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="اسم العميل — اكتب للبحث في جهات الاتصال والعملاء السابقين"
                    list="customer-suggestions"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                  />
                  <datalist id="customer-suggestions">
                    {customerSuggestions.map(name => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  <div className="grid grid-cols-2 gap-3 mt-3">
                    <div>
                      <label className="block text-sm font-medium text-slate-600 mb-1.5 dark:text-slate-300">
                        المبلغ (جنيه — اختياري)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="مثال: 50000"
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-600 mb-1.5 dark:text-slate-300">
                        السبب
                      </label>
                      <select
                        value={reason}
                        onChange={e => setReason(e.target.value as AlarmReason)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                      >
                        <option value="collection">تحصيل</option>
                        <option value="call">مكالمة</option>
                        <option value="appointment">موعد</option>
                        <option value="other">أخرى</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-sm font-medium text-slate-600 flex items-center gap-1.5 dark:text-slate-300">
                      <Users size={16} className="text-slate-400 dark:text-slate-500" />
                      المستلمون من فريق العمل
                    </label>
                    {contacts.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedContacts(contacts.map(c => c.id))}
                          className="text-[11px] text-emerald-600 hover:underline font-bold dark:text-emerald-400"
                        >
                          تحديد الكل
                        </button>
                        <span className="text-slate-300 dark:text-slate-600">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedContacts([])}
                          className="text-[11px] text-slate-400 hover:underline dark:text-slate-500"
                        >
                          مسح
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Group Quick Select Pills */}
                  {groups.length > 0 && (
                    <div className="mb-2.5 p-2 bg-slate-50 border border-slate-200/80 rounded-xl dark:bg-slate-800/60 dark:border-slate-700">
                      <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1">
                        <Layers size={12} className="text-emerald-600 dark:text-emerald-400" />
                        <span>اختيار سريع حسب المجموعة:</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {groups.map(group => {
                          const memberContactIds = contacts
                            .filter(c => group.memberChatIds.includes(c.chatId))
                            .map(c => c.id);
                          const isAllSelected = memberContactIds.length > 0 && memberContactIds.every(id => selectedContacts.includes(id));

                          return (
                            <button
                              key={group.id}
                              type="button"
                              onClick={() => {
                                if (isAllSelected) {
                                  setSelectedContacts(selectedContacts.filter(id => !memberContactIds.includes(id)));
                                } else {
                                  const newSet = new Set([...selectedContacts, ...memberContactIds]);
                                  setSelectedContacts(Array.from(newSet));
                                }
                              }}
                              className={`px-2.5 py-1 text-xs rounded-lg border transition-all flex items-center gap-1 font-medium ${
                                isAllSelected
                                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700'
                              }`}
                              title={`تحديد جميع أعضاء مجموعة ${group.name}`}
                            >
                              <Users size={12} />
                              <span>{group.name}</span>
                              <span className="opacity-80 text-[10px]">({memberContactIds.length})</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 mb-2">
                    {contacts.length === 0 ? (
                      <span className="text-xs text-slate-400 dark:text-slate-500">لا توجد حسابات مفضلة. أضفها من القائمة الجانبية.</span>
                    ) : (
                      contacts.map(contact => (
                        <button
                          key={contact.id}
                          type="button"
                          onClick={() => {
                            if (selectedContacts.includes(contact.id)) {
                              setSelectedContacts(selectedContacts.filter(id => id !== contact.id));
                            } else {
                              setSelectedContacts([...selectedContacts, contact.id]);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg text-sm transition-all border ${
                            selectedContacts.includes(contact.id) 
                              ? 'bg-green-50 border-green-200 text-green-700 font-medium dark:bg-green-500/10 dark:border-green-500/20 dark:text-green-400' 
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          {contact.name}
                        </button>
                      ))
                    )}
                  </div>
                  
                  <label className="block text-sm font-medium text-slate-600 mt-3 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    معرفات تليجرام إضافية (Chat IDs)
                  </label>
                  <input
                    type="text"
                    value={manualChatIds}
                    onChange={(e) => setManualChatIds(e.target.value)}
                    placeholder="مثال: 123456789 (اختياري)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center justify-between dark:text-slate-300">
                      <span>التاريخ</span>
                    </label>
                    <div className="flex gap-2 mb-2">
                      <button type="button" onClick={() => setDateShortcut('today')} className="flex-1 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition font-medium dark:bg-slate-700 dark:text-slate-200">اليوم</button>
                      <button type="button" onClick={() => setDateShortcut('tomorrow')} className="flex-1 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition font-medium dark:bg-slate-700 dark:text-slate-200">غداً</button>
                      <button type="button" onClick={() => setDateShortcut('nextWeek')} className="flex-1 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700 transition font-medium dark:bg-slate-700 dark:text-slate-200">أسبوع</button>
                    </div>
                    <div className="relative flex items-center w-full">
                      <div className="absolute inset-0 flex items-center justify-between px-4 bg-slate-50 border border-slate-200 rounded-xl pointer-events-none dark:bg-slate-800/50 dark:border-slate-700">
                        <span className="text-sm font-medium dark:text-white text-slate-700">
                          {date ? format(new Date(date), 'dd/MM/yyyy') : 'اختر التاريخ'}
                        </span>
                        <Calendar size={16} className="text-slate-400" />
                      </div>
                      <input
                        type="date"
                        value={date}
                        onChange={e => setDate(e.target.value)}
                        onClick={e => {
                          try {
                            if ('showPicker' in HTMLInputElement.prototype) {
                              e.currentTarget.showPicker();
                            }
                          } catch (err) {}
                        }}
                        className="w-full h-[42px] opacity-0 cursor-pointer"
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1.5 mt-8 md:mt-0 dark:text-slate-300">الوقت</label>
                    <div className="flex gap-2 items-center" dir="ltr">
                      <input
                        type="time"
                        value={time}
                        onChange={e => setTime(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm text-center focus:outline-none focus:border-[#25D366] dark:bg-slate-800/50 dark:border-slate-700 dark:text-white"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <Clock size={16} className="text-slate-400 dark:text-slate-500" />
                    التكرار
                  </label>
                  <select 
                    value={repeat} 
                    onChange={e => setRepeat(e.target.value as 'none'|'daily'|'weekly'|'monthly')} 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                  >
                    <option value="none">لمرة واحدة فقط</option>
                    <option value="daily">يومياً</option>
                    <option value="weekly">أسبوعياً</option>
                    <option value="monthly">شهرياً</option>
                  </select>
                </div>

                {/* File Attachment Upload */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <Paperclip size={16} className="text-slate-400 dark:text-slate-500" />
                    مرفق مستند أو ملف (PDF / Excel / Word / صورة)
                  </label>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={(e) => handleFileChange(e, false)}
                    className="hidden"
                    accept=".pdf,.xlsx,.xls,.doc,.docx,.txt,.jpg,.jpeg,.png"
                  />
                  {!attachment ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full border-2 border-dashed border-slate-200 hover:border-[#25D366] rounded-xl p-3 text-xs text-slate-500 hover:text-slate-700 transition-all flex items-center justify-center gap-2 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      <Paperclip size={16} className="text-slate-400" />
                      <span>اضغط لإرفاق ملف مع التنبيه (PDF, Excel, صور حتى 800KB)</span>
                    </button>
                  ) : (
                    <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 rounded-xl p-2.5 dark:bg-indigo-950/40 dark:border-indigo-800">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <FileCheck size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <div className="overflow-hidden">
                          <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200 truncate">{attachment.fileName}</p>
                          <p className="text-[10px] text-indigo-500 font-mono">{(attachment.fileSize / 1024).toFixed(1)} KB</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachment(null);
                          if (fileInputRef.current) fileInputRef.current.value = '';
                        }}
                        className="text-indigo-400 hover:text-red-500 transition-colors p-1"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSavingAlarm}
                  className="w-full bg-[#25D366] hover:bg-[#20bd5a] disabled:opacity-70 disabled:cursor-not-allowed text-white font-medium py-3 rounded-xl transition-colors shadow-sm shadow-emerald-500/20 mt-2 flex items-center justify-center gap-2"
                >
                  {isSavingAlarm ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      <span>{savingStatusText || 'جاري الحفظ والجدولة...'}</span>
                    </>
                  ) : (
                    <span>حفظ وجدولة</span>
                  )}
                </button>
              </form>
          </div>

          {/* Right Column Section: Stats & Contacts */}
          <div className="lg:col-span-2 flex flex-col gap-6">
            {/* 3 Stat Widgets Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {/* White Widget: Active Alarms */}
              <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 flex flex-col justify-between dark:bg-slate-800 dark:border-slate-700">
                <div className="flex justify-between items-start mb-3">
                  <div className="w-10 h-10 rounded-2xl bg-green-50 flex items-center justify-center text-green-600 dark:bg-green-900/30 dark:text-green-400">
                    <Clock size={20} />
                  </div>
                  <span className="text-xs font-bold text-slate-400 dark:text-slate-500">تنبيهات نشطة</span>
                </div>
                <div>
                  <p className="text-3xl font-black text-slate-800 dark:text-slate-100">
                    {alarms.filter(a => a.active && new Date(a.time).getTime() >= Date.now()).length}
                  </p>
                  <p className="text-xs text-green-600 font-medium mt-1 dark:text-green-400">تنتظر الإرسال</p>
                </div>
              </div>

              {/* Dark Widget: Total Contacts */}
              <div className="bg-[#1e293b] rounded-3xl p-5 shadow-sm text-white flex flex-col justify-between dark:bg-slate-800 dark:border-slate-700">
                <div className="flex justify-between items-start mb-3">
                  <div className="w-10 h-10 rounded-2xl bg-slate-700 flex items-center justify-center dark:bg-slate-700/80">
                    <Users size={20} className="text-slate-300" />
                  </div>
                  <span className="text-xs font-bold text-slate-400 dark:text-slate-500">أعضاء الفريق</span>
                </div>
                <div>
                  <p className="text-3xl font-black">{contacts.length}</p>
                  <p className="text-xs text-slate-400 mt-1 dark:text-slate-500">عضو مسجل في النظام</p>
                </div>
              </div>

              {/* White Widget: Completed Alarms */}
              <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 flex flex-col justify-between dark:bg-slate-800 dark:border-slate-700">
                <div className="flex justify-between items-start mb-3">
                  <div className="w-10 h-10 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-600 dark:bg-blue-900/30 dark:text-blue-400">
                    <CheckCircle2 size={20} />
                  </div>
                  <span className="text-xs font-bold text-slate-400 dark:text-slate-500">تنبيهات مكتملة</span>
                </div>
                <div>
                  <p className="text-3xl font-black text-slate-800 dark:text-slate-100">
                    {alarms.filter(a => !a.active || new Date(a.time).getTime() < Date.now()).length}
                  </p>
                  <p className="text-xs text-blue-600 font-medium mt-1 dark:text-blue-400">تمت المعالجة والإرسال</p>
                </div>
              </div>
            </div>

            {/* Contacts Management */}
            <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200 flex flex-col overflow-hidden dark:bg-slate-800 dark:border-slate-700">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Users size={18} className="text-[#25D366]" />
                  فريق العمل ومعرفات تليجرام
                </h3>
              </div>
              
              <form onSubmit={handleAddContact} className="flex flex-col gap-3 mb-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="الاسم"
                    value={contactName}
                    onChange={e => setContactName(e.target.value)}
                    className="w-1/3 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                    required
                  />
                  <input
                    type="text"
                    placeholder="Chat ID (ex: 123456789)"
                    value={contactChatId}
                    onChange={e => setContactChatId(e.target.value)}
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                    required
                  />
                  <button 
                    type="button" 
                    onClick={() => handleTestContact(contactChatId, contactName)}
                    disabled={!contactChatId || testingContactId === contactChatId}
                    className="bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 px-2.5 py-2 rounded-xl transition-colors shrink-0 flex items-center justify-center text-xs gap-1 disabled:opacity-50 dark:bg-indigo-900/30 dark:border-indigo-800 dark:text-indigo-300"
                    title="اختبار الاتصال بالمعرف قبل الإضافة"
                  >
                    {testingContactId === contactChatId ? <Loader2 size={14} className="animate-spin" /> : <SendHorizontal size={14} />}
                    <span className="hidden sm:inline">اختبار</span>
                  </button>
                  <button type="submit" className="bg-slate-800 hover:bg-slate-700 text-white px-3.5 py-2 rounded-xl transition-colors shrink-0 flex items-center justify-center" title="إضافة جهة الاتصال">
                    <Plus size={16} />
                  </button>
                </div>

                {testContactResult && (
                  <div className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    testContactResult.success 
                      ? 'bg-green-50 border-green-200 text-green-800 dark:bg-green-950/40 dark:border-green-800 dark:text-green-300'
                      : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300'
                  }`}>
                    <div className="flex items-center gap-1.5">
                      {testContactResult.success ? <CheckCircle2 size={16} className="text-green-600 shrink-0" /> : <AlertCircle size={16} className="text-red-500 shrink-0" />}
                      <span>{testContactResult.message}</span>
                    </div>
                    <button type="button" onClick={() => setTestContactResult(null)} className="text-slate-400 hover:text-slate-600">
                      <X size={14} />
                    </button>
                  </div>
                )}

                <div className="space-y-1.5 text-xs">
                  <p className="text-[11px] text-slate-500 leading-normal dark:text-slate-400">
                    * Chat ID هو رقم داخلي وليس رقم هاتف. لمعرفته، ابحث عن بوت <strong className="text-slate-700 dark:text-slate-300">@userinfobot</strong> في تليجرام وأرسل له رسالة.
                  </p>
                  <p className="text-[11px] text-red-500 font-semibold leading-normal bg-red-50 border border-red-100 p-2.5 rounded-xl dark:bg-red-900/20 dark:border-red-900/30 dark:text-red-300">
                    * هام جداً: لن يتمكن البوت من إرسال تنبيهات لأي شخص إلا إذا قام هذا الشخص بالبحث عن البوت الخاص بك وإرسال رسالة له أولاً.
                  </p>
                </div>
              </form>

              <div className="overflow-y-auto pr-1 max-h-[180px]">
                {contacts.length === 0 ? (
                  <div className="text-center text-xs text-slate-400 py-6 dark:text-slate-500">لم يتم إضافة معرفات تليجرام بعد.</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {contacts.map(contact => (
                      <div key={contact.id} className="flex justify-between items-center bg-slate-50 border border-slate-100 p-2.5 rounded-2xl dark:bg-slate-800/50 dark:border-slate-700">
                        <div className="flex items-center gap-2.5 overflow-hidden">
                          <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center text-xs font-bold shrink-0 dark:bg-slate-700 dark:text-slate-200">
                            {contact.name.charAt(0)}
                          </div>
                          <div className="overflow-hidden">
                            <p className="text-xs font-bold text-slate-800 truncate dark:text-slate-200">{contact.name}</p>
                            <p className="text-[10px] text-slate-500 truncate dark:text-slate-400" dir="ltr">{contact.chatId}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTestContact(contact.chatId, contact.name)}
                            disabled={testingContactId === contact.chatId}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors dark:text-indigo-400 dark:hover:bg-indigo-900/30"
                            title="اختبار الاتصال مع هذا العضو"
                          >
                            {testingContactId === contact.chatId ? <Loader2 size={14} className="animate-spin" /> : <SendHorizontal size={14} />}
                          </button>
                          <button 
                            onClick={() => setContactToDelete(contact.id)}
                            disabled={deletingContactId === contact.id}
                            className={`p-1.5 transition-colors ${
                              deletingContactId === contact.id
                                ? 'text-slate-300 cursor-not-allowed dark:text-slate-600'
                                : 'text-slate-400 hover:text-red-500 dark:text-slate-500 dark:hover:text-red-400'
                            }`}
                            title="حذف جهة الاتصال"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Work Groups Management */}
            <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200 flex flex-col dark:bg-slate-800 dark:border-slate-700">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h3 className="font-bold text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <Layers size={18} className="text-[#25D366]" />
                    مجموعات العمل (إرسال تنبيهات جماعية)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    تجميع جهات الاتصال في قوائم (مثل: فريق المبيعات، الإدارة) لإرسال تنبيهات بضغطة زر.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCreateGroupModal}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1 shrink-0 shadow-sm shadow-emerald-500/20"
                >
                  <Plus size={14} />
                  <span>مجموعة جديدة</span>
                </button>
              </div>

              {groups.length === 0 ? (
                <div className="flex items-center justify-between py-3 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 dark:bg-slate-800/40 dark:border-slate-700">
                  <div className="flex items-center gap-3">
                    <div className="bg-white p-2 rounded-lg border border-slate-200 dark:bg-slate-800 dark:border-slate-700 shrink-0 hidden sm:block">
                      <FolderPlus size={18} className="text-slate-400 dark:text-slate-500" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">لا توجد مجموعات عمل حالياً</p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">أنشئ مجموعة لتسهيل الإرسال الجماعي.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openCreateGroupModal}
                    className="inline-flex shrink-0 items-center gap-1 px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-xl text-xs font-bold transition-colors dark:bg-emerald-950/50 dark:text-emerald-300 dark:border dark:border-emerald-800"
                  >
                    <Plus size={14} />
                    <span className="hidden sm:inline">إنشاء مجموعة</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {groups.map(group => {
                    const memberContacts = contacts.filter(c => group.memberChatIds.includes(c.chatId));

                    return (
                      <div key={group.id} className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 flex flex-col justify-between hover:border-slate-300 transition-all dark:bg-slate-800/60 dark:border-slate-700">
                        <div>
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex items-center gap-2">
                              <span className="w-3 h-3 rounded-full bg-emerald-500 shrink-0"></span>
                              <h4 className="font-bold text-sm text-slate-800 dark:text-slate-100">{group.name}</h4>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditGroupModal(group)}
                                className="p-1 text-slate-400 hover:text-slate-600 transition-colors dark:hover:text-slate-200"
                                title="تعديل المجموعة"
                              >
                                <Edit size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setGroupToDelete(group.id)}
                                disabled={deletingGroupId === group.id}
                                className="p-1 text-slate-400 hover:text-red-500 transition-colors"
                                title="حذف المجموعة"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-3">
                            <span className="font-bold text-slate-700 dark:text-slate-300">{group.memberChatIds.length} أعضاء: </span>
                            {memberContacts.length > 0 ? (
                              <span>{memberContacts.map(c => c.name).join('، ')}</span>
                            ) : (
                              <span className="italic text-slate-400">معرفات مخصصة</span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSelectGroupForAlert(group)}
                          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white py-2 px-3 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5"
                        >
                          <SendHorizontal size={14} />
                          <span>إرسال تنبيه للمجموعة (1 ضغطة)</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Alarm List & Timeline View Container */}
          <div className="col-span-1 lg:col-span-4 bg-white rounded-3xl p-6 shadow-sm border border-slate-200 flex flex-col dark:bg-slate-800 dark:border-slate-700">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 pb-4 border-b border-slate-100 dark:border-slate-700">
              <div className="flex flex-wrap items-center gap-3">
                {/* Active / Archive Primary Tabs */}
                <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200/80 dark:bg-slate-900 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setActiveTab('active')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                      activeTab === 'active'
                        ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <Bell size={15} />
                    <span>التنبيهات الحالية</span>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                      activeTab === 'active'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}>
                      {activeAlarmsCount}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('archive')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                      activeTab === 'archive'
                        ? 'bg-amber-600 text-white shadow-sm shadow-amber-500/20'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <FolderArchive size={15} />
                    <span>الأرشيف</span>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                      activeTab === 'archive'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}>
                      {archivedAlarmsCount}
                    </span>
                  </button>
                </div>

                {/* View Switcher Toggle */}
                <div className="flex items-center bg-slate-100 p-1 rounded-2xl border border-slate-200/80 dark:bg-slate-900 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setViewMode('timeline')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                      viewMode === 'timeline'
                        ? 'bg-slate-800 text-white dark:bg-slate-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <GitCommit size={15} />
                    <span>الجدول الزمني (Timeline)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                      viewMode === 'list'
                        ? 'bg-slate-800 text-white dark:bg-slate-700 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <List size={15} />
                    <span>القائمة التقليدية</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 w-full md:w-auto">
                <div className="relative flex-1 md:w-56">
                  <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                  <input
                    type="text"
                    placeholder="ابحث في التنبيهات..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pr-9 pl-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700 dark:text-white"
                  />
                </div>
                <div className="relative shrink-0">
                  <Filter size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                  <select
                    value={filterType}
                    onChange={(e) => setFilterType(e.target.value)}
                    className="appearance-none bg-slate-50 border border-slate-200 rounded-xl pr-9 pl-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all cursor-pointer dark:bg-slate-800/50 dark:border-slate-700 dark:text-white"
                  >
                    <option value="all">الكل</option>
                    <option value="active">نشط</option>
                    <option value="past">منتهي</option>
                    <option value="daily">يومياً</option>
                    <option value="weekly">أسبوعياً</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Archive View Info Banner */}
            {activeTab === 'archive' && filteredAlarms.length > 0 && (
              <div className="mb-4 p-3.5 bg-amber-50 border border-amber-200/90 rounded-2xl text-xs text-amber-900 flex items-center justify-between gap-3 shadow-sm dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-2 font-bold">
                  <FolderArchive size={18} className="text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>أرشيف التنبيهات ({filteredAlarms.length}): كافة التنبيهات المؤرشفة محفوظة هنا بشكل آمن ويمكن استعادتها بضغطة زر.</span>
                </div>
              </div>
            )}

            {/* Timeline View Summary Banner */}
            {activeTab === 'active' && viewMode === 'timeline' && filteredAlarms.length > 0 && (
              <div className="mb-6 p-3.5 bg-slate-50 border border-slate-200/80 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs dark:bg-slate-800/60 dark:border-slate-700">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                    <Activity size={16} className="text-emerald-600 dark:text-emerald-400" />
                    <span>إجمالي الخط الزمني: {filteredAlarms.length} تنبيهات</span>
                  </div>
                  <span className="text-slate-300 dark:text-slate-600">|</span>
                  <div className="text-slate-500 dark:text-slate-400">
                    <span>التكرارات: </span>
                    <strong className="text-slate-700 dark:text-slate-200">
                      {filteredAlarms.filter(a => a.repeat && a.repeat !== 'none').length}
                    </strong>
                  </div>
                </div>

                {/* Conflict Overlap Indicator */}
                {(() => {
                  const totalConflicts = filteredAlarms.filter(a => a.active && getOverlappingAlarms(a, filteredAlarms).length > 0).length;
                  if (totalConflicts === 0) return null;
                  return (
                    <div className="px-3 py-1 bg-amber-100/90 border border-amber-300 text-amber-900 rounded-xl font-bold text-[11px] flex items-center gap-1.5 dark:bg-amber-950/50 dark:border-amber-900 dark:text-amber-300">
                      <Zap size={14} className="text-amber-600 dark:text-amber-400 shrink-0 animate-bounce" />
                      <span>رصد تداخل زمني ({totalConflicts} تنبيهات قريبة بنفس الفترة)</span>
                    </div>
                  );
                })()}
              </div>
            )}
            
            <div className="space-y-4 overflow-y-auto max-h-[600px] pr-2 pb-2">
              {loading ? (
                <div className="text-center text-slate-400 py-12 dark:text-slate-500 flex flex-col items-center gap-2">
                  <Loader2 size={24} className="animate-spin text-emerald-600" />
                  <span>جاري تحميل البيانات...</span>
                </div>
              ) : activeTab === 'archive' && filteredAlarms.length === 0 ? (
                <div className="bg-amber-50/40 rounded-2xl p-8 text-center border border-amber-200/80 border-dashed dark:bg-amber-950/20 dark:border-amber-900/50">
                  <FolderArchive size={36} className="mx-auto text-amber-600 mb-2 dark:text-amber-400" />
                  <h3 className="text-amber-900 font-bold mb-1 dark:text-amber-200">الأرشيف فارغ حالياً</h3>
                  <p className="text-amber-800/80 text-xs dark:text-amber-300/70 max-w-md mx-auto">
                    عند أرشفة أي تنبيه قديم من قائمة التنبيهات، سيتم نقله إلى هنا بدلاً من حذفه نهائياً، مع إمكانية استعادته إلى الجدول الزمني لاحقاً.
                  </p>
                </div>
              ) : activeTab === 'active' && alarms.length === 0 ? (
                <div className="bg-slate-50 rounded-2xl p-8 text-center border border-slate-100 border-dashed dark:bg-slate-800/50 dark:border-slate-700">
                  <CalendarDays size={32} className="mx-auto text-slate-400 mb-2 dark:text-slate-500" />
                  <h3 className="text-slate-600 font-bold mb-1 dark:text-slate-300">لا توجد تنبيهات مجدولة</h3>
                  <p className="text-slate-400 text-xs dark:text-slate-500">قم بإضافة تنبيه جديد من النموذج الجانبي لعرضه على الخط الزمني.</p>
                </div>
              ) : filteredAlarms.length === 0 ? (
                <div className="bg-slate-50 rounded-2xl p-8 text-center border border-slate-100 border-dashed dark:bg-slate-800/50 dark:border-slate-700">
                  <Search size={32} className="mx-auto text-slate-400 mb-2 dark:text-slate-500" />
                  <h3 className="text-slate-600 font-bold mb-1 dark:text-slate-300">لا توجد نتائج مطابقة</h3>
                  <p className="text-slate-400 text-xs dark:text-slate-500">لم يتم العثور على تنبيهات تطابق بحثك أو الفلتر المختار.</p>
                </div>
              ) : viewMode === 'timeline' ? (
                /* Interactive Timeline View Rendering */
                <div className="space-y-8 pr-2 pt-2">
                  {groupedAlarms.today.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-20 bg-emerald-50/90 border border-emerald-200 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-black text-emerald-800 mb-4 inline-flex items-center gap-2 shadow-sm dark:bg-emerald-950/70 dark:border-emerald-800 dark:text-emerald-200">
                        <Calendar size={14} className="text-emerald-600 dark:text-emerald-400" />
                        <span>تنبيهات اليوم ({groupedAlarms.today.length})</span>
                      </div>
                      <div>
                        {groupedAlarms.today.map(renderTimelineCard)}
                      </div>
                    </div>
                  )}

                  {groupedAlarms.tomorrow.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-20 bg-blue-50/90 border border-blue-200 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-black text-blue-800 mb-4 inline-flex items-center gap-2 shadow-sm dark:bg-blue-950/70 dark:border-blue-800 dark:text-blue-200">
                        <Calendar size={14} className="text-blue-600 dark:text-blue-400" />
                        <span>تنبيهات غداً ({groupedAlarms.tomorrow.length})</span>
                      </div>
                      <div>
                        {groupedAlarms.tomorrow.map(renderTimelineCard)}
                      </div>
                    </div>
                  )}

                  {groupedAlarms.next7Days.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-20 bg-purple-50/90 border border-purple-200 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-black text-purple-800 mb-4 inline-flex items-center gap-2 shadow-sm dark:bg-purple-950/70 dark:border-purple-800 dark:text-purple-200">
                        <Calendar size={14} className="text-purple-600 dark:text-purple-400" />
                        <span>الأيام السبعة القادمة ({groupedAlarms.next7Days.length})</span>
                      </div>
                      <div>
                        {groupedAlarms.next7Days.map(renderTimelineCard)}
                      </div>
                    </div>
                  )}

                  {groupedAlarms.later.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-20 bg-slate-100 border border-slate-200 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-black text-slate-800 mb-4 inline-flex items-center gap-2 shadow-sm dark:bg-slate-700/80 dark:border-slate-600 dark:text-slate-100">
                        <Calendar size={14} className="text-slate-500 dark:text-slate-400" />
                        <span>فيما بعد ({groupedAlarms.later.length})</span>
                      </div>
                      <div>
                        {groupedAlarms.later.map(renderTimelineCard)}
                      </div>
                    </div>
                  )}

                  {groupedAlarms.past.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-20 bg-slate-100 border border-slate-200 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs font-black text-slate-500 mb-4 inline-flex items-center gap-2 shadow-sm dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400">
                        <Clock size={14} className="text-slate-400" />
                        <span>تنبيهات سابقة منتهية ({groupedAlarms.past.length})</span>
                      </div>
                      <div className="opacity-80">
                        {groupedAlarms.past.map(renderTimelineCard)}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* Traditional List View Rendering */
                <div className="space-y-6">
                  {groupedAlarms.today.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-slate-500 border-b pb-2 dark:text-slate-400">اليوم</h3>
                      {groupedAlarms.today.map(renderAlarmCard)}
                    </div>
                  )}
                  {groupedAlarms.tomorrow.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-slate-500 border-b pb-2 dark:text-slate-400">غداً</h3>
                      {groupedAlarms.tomorrow.map(renderAlarmCard)}
                    </div>
                  )}
                  {groupedAlarms.next7Days.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-slate-500 border-b pb-2 dark:text-slate-400">الأيام السبعة القادمة</h3>
                      {groupedAlarms.next7Days.map(renderAlarmCard)}
                    </div>
                  )}
                  {groupedAlarms.later.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-slate-500 border-b pb-2 dark:text-slate-400">فيما بعد</h3>
                      {groupedAlarms.later.map(renderAlarmCard)}
                    </div>
                  )}
                  {groupedAlarms.past.length > 0 && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-slate-500 border-b pb-2 dark:text-slate-400">تنبيهات سابقة</h3>
                      {groupedAlarms.past.map(renderAlarmCard)}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

        </main>
      </div>

      {alarmToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-sm shadow-xl overflow-hidden flex flex-col dark:bg-slate-800">
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-red-100 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 dark:bg-red-900/20">
                <Trash2 size={32} />
              </div>
              <h2 className="text-xl font-bold mb-2 dark:text-white">تأكيد الحذف</h2>
              <p className="text-slate-500 dark:text-slate-400 mb-6">
                هل أنت متأكد من حذف هذا التنبيه؟ لا يمكن التراجع عن هذا الإجراء.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setAlarmToDelete(null)}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-3 rounded-xl transition-colors dark:bg-slate-700 dark:text-slate-200"
                >
                  إلغاء
                </button>
                <button
                  onClick={() => {
                    confirmDeleteAlarm(alarmToDelete);
                    setAlarmToDelete(null);
                  }}
                  className="flex-1 bg-red-500 hover:bg-red-600 text-white font-medium py-3 rounded-xl transition-colors"
                >
                  تأكيد الحذف
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {contactToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-sm shadow-xl overflow-hidden flex flex-col dark:bg-slate-800">
            <div className="p-6 text-center">
              <div className="w-16 h-16 bg-red-100 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 dark:bg-red-900/20">
                <Trash2 size={32} />
              </div>
              <h2 className="text-xl font-bold mb-2 dark:text-white">تأكيد الحذف</h2>
              <p className="text-slate-500 dark:text-slate-400 mb-6">
                هل أنت متأكد من حذف جهة الاتصال؟ لا يمكن التراجع عن هذا الإجراء.
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setContactToDelete(null)}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-3 rounded-xl transition-colors dark:bg-slate-700 dark:text-slate-200"
                >
                  إلغاء
                </button>
                <button
                  onClick={() => {
                    confirmDeleteContact(contactToDelete);
                    setContactToDelete(null);
                  }}
                  className="flex-1 bg-red-500 hover:bg-red-600 text-white font-medium py-3 rounded-xl transition-colors"
                >
                  تأكيد الحذف
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editingAlarm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-xl overflow-hidden flex flex-col max-h-[90vh] dark:bg-slate-800">
            <div className="flex justify-between items-center p-6 border-b border-slate-100 dark:border-slate-700">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Edit size={20} className="text-[#25D366]" />
                تعديل التنبيه
              </h2>
              <button onClick={() => setEditingAlarm(null)} className="text-slate-400 hover:text-slate-600 transition-colors dark:text-slate-500">
                <X size={24} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto">
              <form id="editAlarmForm" onSubmit={handleUpdateAlarm} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <MessageCircle size={16} className="text-slate-400 dark:text-slate-500" />
                    الرسالة
                  </label>
                  <input
                    type="text"
                    value={editMessage}
                    onChange={(e) => setEditMessage(e.target.value)}
                    placeholder="مثال: تذكير باجتماع المبيعات..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                    required
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <Users size={16} className="text-slate-400 dark:text-slate-500" />
                    المستلمون من فريق العمل
                  </label>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {contacts.length === 0 ? (
                      <span className="text-xs text-slate-400 dark:text-slate-500">لا توجد حسابات مفضلة. أضفها من القائمة الجانبية.</span>
                    ) : (
                      contacts.map(contact => (
                        <button
                          key={contact.id}
                          type="button"
                          onClick={() => {
                            setEditSelectedContacts(prev => 
                              prev.includes(contact.id) 
                                ? prev.filter(id => id !== contact.id)
                                : [...prev, contact.id]
                            )
                          }}
                          className={`px-3 py-1.5 text-xs rounded-full border transition-all ${
                            editSelectedContacts.includes(contact.id)
                              ? 'bg-[#25D366]/10 border-[#25D366] text-[#25D366] font-bold'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          {contact.name}
                        </button>
                      ))
                    )}
                  </div>
                  <input
                    type="text"
                    value={editManualChatIds}
                    onChange={(e) => setEditManualChatIds(e.target.value)}
                    placeholder="مثال: 123456789 (اختياري)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center justify-between dark:text-slate-300">
                      <span>التاريخ</span>
                    </label>
                    <div className="relative flex items-center w-full">
                      <div className="absolute inset-0 flex items-center justify-between px-4 bg-slate-50 border border-slate-200 rounded-xl pointer-events-none dark:bg-slate-800/50 dark:border-slate-700">
                        <span className="text-sm font-medium dark:text-white text-slate-700">
                          {editDate ? format(new Date(editDate), 'dd/MM/yyyy') : 'اختر التاريخ'}
                        </span>
                        <Calendar size={16} className="text-slate-400" />
                      </div>
                      <input
                        type="date"
                        value={editDate}
                        onChange={e => setEditDate(e.target.value)}
                        onClick={e => {
                          try {
                            if ('showPicker' in HTMLInputElement.prototype) {
                              e.currentTarget.showPicker();
                            }
                          } catch (err) {}
                        }}
                        className="w-full h-[42px] opacity-0 cursor-pointer"
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1.5 mt-8 md:mt-0 dark:text-slate-300">الوقت</label>
                    <div className="flex gap-2 items-center" dir="ltr">
                      <input
                        type="time"
                        value={editTime}
                        onChange={e => setEditTime(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm text-center focus:outline-none focus:border-[#25D366] dark:bg-slate-800/50 dark:border-slate-700 dark:text-white"
                        required
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <Clock size={16} className="text-slate-400 dark:text-slate-500" />
                    التكرار
                  </label>
                  <select 
                    value={editRepeat} 
                    onChange={e => setEditRepeat(e.target.value as 'none'|'daily'|'weekly'|'monthly')} 
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#25D366]/20 focus:border-[#25D366] transition-all dark:bg-slate-800/50 dark:border-slate-700"
                  >
                    <option value="none">لمرة واحدة فقط</option>
                    <option value="daily">يومياً</option>
                    <option value="weekly">أسبوعياً</option>
                    <option value="monthly">شهرياً</option>
                  </select>
                </div>

                {/* Edit File Attachment Upload */}
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5 flex items-center gap-1.5 dark:text-slate-300">
                    <Paperclip size={16} className="text-slate-400 dark:text-slate-500" />
                    مرفق مستند أو ملف (PDF / Excel / Word / صورة)
                  </label>
                  <input
                    type="file"
                    ref={editFileInputRef}
                    onChange={(e) => handleFileChange(e, true)}
                    className="hidden"
                    accept=".pdf,.xlsx,.xls,.doc,.docx,.txt,.jpg,.jpeg,.png"
                  />
                  {!editAttachment ? (
                    <button
                      type="button"
                      onClick={() => editFileInputRef.current?.click()}
                      className="w-full border-2 border-dashed border-slate-200 hover:border-[#25D366] rounded-xl p-3 text-xs text-slate-500 hover:text-slate-700 transition-all flex items-center justify-center gap-2 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      <Paperclip size={16} className="text-slate-400" />
                      <span>اضغط لإرفاق أو تغيير الملف (PDF, Excel, صور حتى 800KB)</span>
                    </button>
                  ) : (
                    <div className="flex items-center justify-between bg-indigo-50 border border-indigo-200 rounded-xl p-2.5 dark:bg-indigo-950/40 dark:border-indigo-800">
                      <div className="flex items-center gap-2 overflow-hidden">
                        <FileCheck size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <div className="overflow-hidden">
                          <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200 truncate">{editAttachment.fileName}</p>
                          <p className="text-[10px] text-indigo-500 font-mono">{(editAttachment.fileSize / 1024).toFixed(1)} KB</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditAttachment(null);
                          if (editFileInputRef.current) editFileInputRef.current.value = '';
                        }}
                        className="text-indigo-400 hover:text-red-500 transition-colors p-1"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </div>
              </form>
            </div>
            
            <div className="p-6 border-t border-slate-100 flex gap-3 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setEditingAlarm(null)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium py-3 rounded-xl transition-colors dark:bg-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="submit"
                form="editAlarmForm"
                disabled={isUpdatingAlarm}
                className="flex-1 bg-[#25D366] hover:bg-[#20bd5a] disabled:opacity-70 disabled:cursor-not-allowed text-white font-medium py-3 rounded-xl transition-colors shadow-sm shadow-emerald-500/20 flex items-center justify-center gap-2"
              >
                {isUpdatingAlarm ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>جاري الحفظ...</span>
                  </>
                ) : (
                  <span>حفظ التعديلات</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Report Preview Modal */}
      {showReportModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 overflow-y-auto no-print">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:bg-slate-800 dark:border-slate-700 overflow-hidden printable-report">
            
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/80 no-print">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-indigo-100 text-indigo-600 rounded-xl dark:bg-indigo-900/40 dark:text-indigo-400">
                  <FileText size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100">تقرير التنبيهات المجدولة</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">تنزيل مباشر للتقرير بصيغة PDF أو الطباعة</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleDownloadPDF}
                  disabled={isExportingPDF}
                  className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-500/20"
                >
                  {isExportingPDF ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>جاري إعداد PDF...</span>
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      <span>تنزيل PDF</span>
                    </>
                  )}
                </button>
                <button
                  onClick={handlePrintReport}
                  className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-medium transition-all dark:bg-slate-700 dark:text-slate-200"
                  title="طباعة عبر المتصفح"
                >
                  <Printer size={16} />
                  <span className="hidden sm:inline">طباعة</span>
                </button>
                <button
                  onClick={() => setShowReportModal(false)}
                  className="p-2 text-slate-400 hover:text-slate-600 rounded-xl transition-colors dark:hover:text-slate-200"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Modal Printable Content */}
            <div ref={reportRef} className="p-6 overflow-y-auto space-y-6 flex-1 text-slate-800 bg-white dark:bg-slate-800 dark:text-slate-100">
              
              {/* Printable Header */}
              <div className="border-b border-slate-200 pb-4 text-center sm:text-right flex flex-col sm:flex-row justify-between items-center gap-4 dark:border-slate-700">
                <div>
                  <h1 className="text-2xl font-black text-indigo-600 dark:text-indigo-400">تقرير التنبيهات المجدولة</h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    تاريخ الاستخراج: {format(new Date(), 'dd MMMM yyyy - hh:mm a', { locale: ar })}
                  </p>
                </div>
                <div className="flex gap-4 text-center">
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 dark:bg-slate-700/50 dark:border-slate-600">
                    <p className="text-xs text-slate-500 dark:text-slate-400">إجمالي التنبيهات</p>
                    <p className="text-lg font-bold text-slate-800 dark:text-slate-100">{alarms.length}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 dark:bg-slate-700/50 dark:border-slate-600">
                    <p className="text-xs text-slate-500 dark:text-slate-400">النشطة</p>
                    <p className="text-lg font-bold text-green-600 dark:text-green-400">{alarms.filter(a => a.active).length}</p>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 dark:bg-slate-700/50 dark:border-slate-600">
                    <p className="text-xs text-slate-500 dark:text-slate-400">غير النشطة</p>
                    <p className="text-lg font-bold text-slate-600 dark:text-slate-400">{alarms.filter(a => !a.active).length}</p>
                  </div>
                </div>
              </div>

              {/* Alarms Section */}
              <div>
                <h3 className="text-md font-bold mb-3 text-slate-700 flex items-center gap-2 dark:text-slate-200">
                  <Bell size={18} className="text-indigo-500" />
                  قائمة التنبيهات المجدولة ({alarms.length})
                </h3>
                {alarms.length === 0 ? (
                  <p className="text-sm text-slate-400 italic">لا توجد تنبيهات مسجلة</p>
                ) : (
                  <div className="space-y-3">
                    {alarms.map(alarm => {
                      const alarmDate = new Date(alarm.time);
                      return (
                        <div key={alarm.id} className="p-4 border border-slate-200 rounded-2xl bg-slate-50/50 space-y-2 dark:bg-slate-800/40 dark:border-slate-700">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-sm text-indigo-700 dark:text-indigo-300">
                              {format(alarmDate, 'EEEE، dd MMMM yyyy - HH:mm', { locale: ar })}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                                alarm.active ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400'
                              }`}>
                                {alarm.active ? 'نشط' : 'غير نشط / منتهي'}
                              </span>
                              {alarm.repeat && alarm.repeat !== 'none' && (
                                <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                                  {alarm.repeat === 'daily' ? 'يومياً' : 'أسبوعياً'}
                                </span>
                              )}
                            </div>
                          </div>
                          <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{alarm.message}</p>
                          {(alarm.chatIds && alarm.chatIds.length > 0) && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-2">
                              <span>المستلمون:</span>
                              <span className="font-semibold text-slate-700 dark:text-slate-300">
                                {alarm.chatIds.map(id => contacts.find(c => c.chatId === id)?.name || id).join('، ')}
                              </span>
                            </div>
                          )}
                          {alarm.error && (
                            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300">
                              <strong>خطأ الإرسال:</strong> {alarm.error}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-end dark:bg-slate-800/80 dark:border-slate-700 no-print">
              <button
                onClick={() => setShowReportModal(false)}
                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-medium transition-colors dark:bg-slate-700 dark:text-slate-200"
              >
                إغلاق
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Create / Edit Group Modal */}
      {showGroupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh] dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <div className="flex justify-between items-center p-5 border-b border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80">
              <h2 className="text-base font-bold flex items-center gap-2 text-slate-800 dark:text-slate-100">
                <Layers size={18} className="text-emerald-600 dark:text-emerald-400" />
                <span>{editingGroup ? 'تعديل مجموعة العمل' : 'إنشاء مجموعة عمل جديدة'}</span>
              </h2>
              <button onClick={() => setShowGroupModal(false)} className="p-1.5 text-slate-400 hover:text-slate-600 transition-colors dark:hover:text-slate-200">
                <X size={20} />
              </button>
            </div>

            <form id="groupForm" onSubmit={handleSaveGroup} className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  اسم المجموعة (مثل: فريق المبيعات، الإدارة، الدعم الفني)
                </label>
                <input
                  type="text"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="مثال: فريق المبيعات"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all dark:bg-slate-800/50 dark:border-slate-700 dark:text-white"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>أعضاء المجموعة من جهات الاتصال المسجلة</span>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-normal">
                    تم تحديد {groupMemberChatIds.length} أعضاء
                  </span>
                </label>

                {contacts.length === 0 ? (
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-300">
                    لا توجد جهات اتصال مسجلة حتى الآن. يرجى إضافة جهات اتصال من اللوحة الجانبية أولاً لاختيارها للمجموعة.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1 border border-slate-200 rounded-2xl p-3 bg-slate-50 dark:bg-slate-800/40 dark:border-slate-700">
                    {contacts.map(contact => {
                      const isChecked = groupMemberChatIds.includes(contact.chatId);

                      return (
                        <label
                          key={contact.id}
                          className={`flex items-center justify-between p-2.5 rounded-xl border cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-emerald-50/80 border-emerald-300 text-emerald-900 font-medium dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setGroupMemberChatIds([...groupMemberChatIds, contact.chatId]);
                                } else {
                                  setGroupMemberChatIds(groupMemberChatIds.filter(id => id !== contact.chatId));
                                }
                              }}
                              className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                            />
                            <div>
                              <p className="text-xs font-bold">{contact.name}</p>
                              <p className="text-[10px] text-slate-400 dark:text-slate-500" dir="ltr">{contact.chatId}</p>
                            </div>
                          </div>
                          {isChecked && <UserCheck size={16} className="text-emerald-600 dark:text-emerald-400" />}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </form>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-3 dark:bg-slate-800/80 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setShowGroupModal(false)}
                className="flex-1 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2.5 rounded-xl text-xs transition-colors dark:bg-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="submit"
                form="groupForm"
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-xs transition-colors shadow-sm shadow-emerald-500/20"
              >
                {editingGroup ? 'حفظ التعديلات' : 'إنشاء المجموعة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Group Confirmation Modal */}
      {groupToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center">
            <div className="w-14 h-14 bg-red-100 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 dark:bg-red-900/30 dark:text-red-400">
              <Trash2 size={28} />
            </div>
            <h2 className="text-lg font-bold mb-2 text-slate-800 dark:text-white">تأكيد حذف مجموعة العمل</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6 leading-relaxed">
              هل أنت متأكد من حذف هذه المجموعة؟ لن يتم حذف أعضاء جهات الاتصال، ولكن سيتم إزالة القائمة المجمعة فقط.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setGroupToDelete(null)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 rounded-xl text-xs transition-colors dark:bg-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                onClick={() => handleDeleteGroup(groupToDelete)}
                disabled={deletingGroupId === groupToDelete}
                className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold py-2.5 rounded-xl text-xs transition-colors shadow-sm disabled:opacity-50"
              >
                {deletingGroupId === groupToDelete ? 'جاري الحذف...' : 'تأكيد الحذف'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 24/7 Cloud Automation Modal */}
      {showAutomationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            {/* Modal Header */}
            <div className="p-5 sm:p-6 border-b border-slate-100 flex items-start justify-between bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 dark:from-slate-800 dark:via-slate-800 dark:to-slate-800 dark:border-slate-700">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0">
                  <Zap size={22} className="fill-white" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-800 dark:text-white flex items-center gap-2">
                    تشغيل التنبيهات 24/7 سحابياً (عند إغلاق الكمبيوتر)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    حل مجاني 100% يضمن إرسال كل تنبيه إلى تليجرام في موعده بدقة حتى لو كان جهازك مغلقاً
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAutomationModal(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-all dark:hover:bg-slate-700 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs text-slate-600 dark:text-slate-300">
              {/* Problem Explanation Box */}
              <div className="bg-amber-50 border border-amber-200/80 rounded-2xl p-4 dark:bg-amber-950/30 dark:border-amber-900/40">
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold text-amber-900 dark:text-amber-200">
                      لماذا ظهرت علامة الخطأ (Failed) في موقع cron-job.org؟
                    </p>
                    <p className="text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
                      رابط خادم المعاينة (<code className="font-mono px-1 py-0.5 bg-amber-100 rounded dark:bg-amber-900/50">run.app</code>) محمي بجدار تسجيل دخول جوجل (Google Auth & Cookies). عندما استدعى موقع cron-job.org الرابط، منعه نظام أمان جوجل وحوله لصفحة تسجيل الدخول (302 Redirect). لحل ذلك بشكل جذري وبدون دفع أي تكلفة، إليك الحل الأمثل:
                    </p>
                  </div>
                </div>
              </div>

              {/* Solution Selector Tabs */}
              <div className="flex items-center gap-2 border-b border-slate-200 pb-2 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setAutomationScriptType('gas')}
                  className={`px-3.5 py-2 rounded-xl font-bold text-xs transition-all flex items-center gap-2 ${
                    automationScriptType === 'gas'
                      ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Sparkles size={14} />
                  <span>الحل الأسهل والمثالي: Google Apps Script (مجاني للأبد)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAutomationScriptType('cf')}
                  className={`px-3.5 py-2 rounded-xl font-bold text-xs transition-all flex items-center gap-2 ${
                    automationScriptType === 'cf'
                      ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Code size={14} />
                  <span>الخيار 2: Cloudflare Worker</span>
                </button>
              </div>

              {automationScriptType === 'gas' ? (
                <div className="space-y-4">
                  <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-4 dark:bg-slate-800/60 dark:border-slate-700">
                    <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                      <CheckCircle2 size={16} className="text-emerald-500" />
                      3 خطوات بسيطة للتفعيل في أقل من دقيقة:
                    </h3>
                    <ol className="list-decimal list-inside space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300 pr-1">
                      <li>
                        افتح <a href="https://script.google.com/home/start" target="_blank" rel="noreferrer" className="text-emerald-600 dark:text-emerald-400 font-bold underline inline-flex items-center gap-1">منصة Google Apps Script <ExternalLink size={12} /></a> (بنفس بريد جوجل الخاص بك).
                      </li>
                      <li>
                        اضغط على <strong>"مشروع جديد" (New Project)</strong>، واحذف أي نص موجود والصق الكود الجاهز بالأسفل، ثم اضغط على زر الحفظ (أيقونة القرص 💾).
                      </li>
                      <li>
                        من القائمة الجانبية اليسرى اضغط على أيقونة الساعة ⏰ <strong>"المشغلات" (Triggers)</strong> ثم <strong>"إضافة مشغل" (Add Trigger)</strong>:
                        <div className="mt-1.5 mr-4 p-2 bg-emerald-50/70 rounded-xl border border-emerald-100 text-[11px] text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300 space-y-0.5">
                          <p>• اختر الدالة: <code className="font-bold font-mono">checkAndSendAlarms</code></p>
                          <p>• مصدر الحدث: <strong>مستند إلى الوقت (Time-driven)</strong></p>
                          <p>• نوع المشغل: <strong>مؤقت بالدقائق (Minutes timer)</strong> ⬅️ <strong>كل دقيقة (Every minute)</strong></p>
                          <p>• اضغط حفظ وامنح الإذن لحسابك.</p>
                        </div>
                      </li>
                    </ol>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                      💡 <strong>إذا كنت تفضل استخدام موقع cron-job.org:</strong> يمكنك الضغط على زر <strong>Deploy (نشر)</strong> أعلى الصفحة ⬅️ <strong>New Deployment</strong> ⬅️ اختر نوع <strong>Web App</strong> واجعل الوصول: <strong>Anyone</strong>. سيعطيك جوجل رابطاً عاماً تضعه في cron-job.org وسينجح فوراً بدون أي حظر!
                    </div>
                  </div>

                  {/* Code Box with Copy */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Code size={14} className="text-emerald-600" />
                        الكود البرمجي الجاهز (مع التوكن وقاعدة بياناتك):
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_CODE);
                            setCopiedScript('gas');
                            setTimeout(() => setCopiedScript(null), 2500);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm shadow-emerald-500/20"
                        >
                          {copiedScript === 'gas' ? (
                            <>
                              <Check size={14} />
                              <span>تم النسخ بنجاح!</span>
                            </>
                          ) : (
                            <>
                              <Copy size={14} />
                              <span>نسخ الكود كاملاً</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadScript(GOOGLE_APPS_SCRIPT_CODE, 'google-apps-script.js')}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all border border-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600"
                        >
                          <Download size={14} />
                          <span>تحميل الملف</span>
                        </button>
                      </div>
                    </div>
                    <pre className="p-3.5 bg-slate-900 text-slate-200 rounded-2xl text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed border border-slate-800" dir="ltr">
                      {GOOGLE_APPS_SCRIPT_CODE}
                    </pre>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-2xl p-4 dark:bg-slate-800/60 dark:border-slate-700">
                    <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                      <ShieldCheck size={16} className="text-teal-500" />
                      طريقة إعداد Cloudflare Worker المجاني:
                    </h3>
                    <ol className="list-decimal list-inside space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300 pr-1">
                      <li>
                        افتح <a href="https://workers.cloudflare.com" target="_blank" rel="noreferrer" className="text-teal-600 dark:text-teal-400 font-bold underline inline-flex items-center gap-1">Cloudflare Workers <ExternalLink size={12} /></a> (حساب مجاني تماماً 100,000 استدعاء يومياً).
                      </li>
                      <li>
                        اضغط <strong>Create Application</strong> ثم <strong>Create Worker</strong> والصق الكود بالأسفل واضغط <strong>Deploy</strong>.
                      </li>
                      <li>
                        من تبويب <strong>Settings</strong> ← <strong>Variables</strong> أضف متغيرين (فعّل Encrypt لكل منهما): <code className="font-mono font-bold">TELEGRAM_BOT_TOKEN</code> (توكن البوت من BotFather) و <code className="font-mono font-bold">FIREBASE_API_KEY</code> (مفتاح Firebase من ملف firebase-applet-config.json). من غيرهما لن يرسل الـ Worker شيئاً.
                      </li>
                      <li>
                        من تبويب <strong>Settings / Triggers</strong>، اضغط <strong>Add Cron Trigger</strong> واكتب: <code className="font-mono font-bold bg-slate-200 px-1 py-0.5 rounded dark:bg-slate-700">* * * * *</code> (كل دقيقة).
                      </li>
                    </ol>
                  </div>

                  {/* Worker URL setting (needed for the "اختبار" button) */}
                  <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-2xl p-4 dark:bg-slate-800/60 dark:border-slate-700">
                    <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-2">
                      <SendHorizontal size={16} className="text-teal-500" />
                      رابط الـ Worker (لزر "اختبار" بجانب جهات الاتصال)
                    </h3>
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      بعد نشر الـ Worker، الصق رابطه هنا (مثل https://next-alarm.&lt;...&gt;.workers.dev). يُحفظ في متصفحك فقط ولا يُرفع لأي مكان.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="url"
                        dir="ltr"
                        value={workerUrlInput}
                        onChange={(e) => setWorkerUrlInput(e.target.value)}
                        placeholder="https://next-alarm.<...>.workers.dev"
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono dark:bg-slate-900 dark:border-slate-600 dark:text-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setWorkerUrl(workerUrlInput);
                          showToast(workerUrlInput.trim() ? "تم حفظ رابط الـ Worker" : "تم مسح رابط الـ Worker", "success");
                        }}
                        className="px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shrink-0"
                      >
                        حفظ الرابط
                      </button>
                    </div>
                  </div>

                  {/* Code Box with Copy */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Code size={14} className="text-teal-600" />
                        كود Cloudflare Worker الجاهز:
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(CLOUDFLARE_WORKER_CODE);
                            setCopiedScript('cf');
                            setTimeout(() => setCopiedScript(null), 2500);
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm shadow-teal-500/20"
                        >
                          {copiedScript === 'cf' ? (
                            <>
                              <Check size={14} />
                              <span>تم النسخ بنجاح!</span>
                            </>
                          ) : (
                            <>
                              <Copy size={14} />
                              <span>نسخ الكود</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadScript(CLOUDFLARE_WORKER_CODE, 'cloudflare-worker.js')}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all border border-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600"
                        >
                          <Download size={14} />
                          <span>تحميل الملف</span>
                        </button>
                      </div>
                    </div>
                    <pre className="p-3.5 bg-slate-900 text-slate-200 rounded-2xl text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed border border-slate-800" dir="ltr">
                      {CLOUDFLARE_WORKER_CODE}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between dark:bg-slate-800/80 dark:border-slate-700">
              <a
                href="https://script.google.com/home/start"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm shadow-emerald-500/20"
              >
                <ExternalLink size={14} />
                <span>فتح Google Apps Script للبدء فوراً</span>
              </a>
              <button
                type="button"
                onClick={() => setShowAutomationModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-colors dark:bg-slate-700 dark:text-slate-200"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

