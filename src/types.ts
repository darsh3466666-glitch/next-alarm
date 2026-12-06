export interface Attachment {
  fileName: string;
  fileSize: number;
  fileType: string;
  fileData: string; // Base64 data URL
}

export type AlarmReason = 'collection' | 'call' | 'appointment' | 'other';

export interface Alarm {
  id: string;
  time: string; // ISO string
  message: string;
  chatIds: string[];
  active: boolean;
  repeat?: 'none' | 'daily' | 'weekly' | 'monthly';
  attachment?: Attachment | null;
  error?: string | null;
  archived?: boolean;
  // Set by the Cloudflare Worker when an alarm is sent (ISO string).
  lastExecuted?: string | null;
  // Customer-linked reminder (optional): which customer this reminder is about,
  // the expected amount in EGP, and why (collection / call / appointment / other).
  customerName?: string;
  amount?: number;
  reason?: AlarmReason;
}

export interface Contact {
  id: string;
  name: string;
  chatId: string;
}

export interface Group {
  id: string;
  name: string;
  color?: string;
  memberChatIds: string[];
}

