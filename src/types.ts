export interface Attachment {
  fileName: string;
  fileSize: number;
  fileType: string;
  fileData: string; // Base64 data URL
}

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

