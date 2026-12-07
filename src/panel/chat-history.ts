export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'event' | 'method';
  text: string;
  sender?: string;
  truncated?: boolean;
}
export interface HistoryPage {
  messages: ChatMessage[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
}

export function historyPage(value: unknown): HistoryPage {
  const page = value as Partial<HistoryPage> | null;
  if (!Array.isArray(page?.messages) || typeof page.hasMoreBefore !== 'boolean' ||
      typeof page.hasMoreAfter !== 'boolean' || page.messages.some(message =>
        !message || typeof message.id !== 'string' || !message.id || typeof message.text !== 'string' ||
        !['assistant', 'user', 'event', 'method'].includes(message.role) ||
        (message.sender !== undefined && typeof message.sender !== 'string') ||
        (message.truncated !== undefined && typeof message.truncated !== 'boolean'))) {
    throw Error('The agent returned an invalid chat history page.');
  }
  return page as HistoryPage;
}

export class ChatHistory {
  messages: ChatMessage[] = [];
  pending = new Map<string, string>();
  hasOlder = false;
  initialized = false;
  generation = 0;

  apply(page: HistoryPage, direction: 'initial' | 'older' | 'newer') {
    if (direction === 'initial') {
      this.generation++;
      this.messages = [];
    }
    const seen = new Set(this.messages.map(item => item.id));
    const fresh = page.messages.filter(item => {
      this.pending.delete(item.id);
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
    if (direction !== 'newer') this.hasOlder = page.hasMoreBefore;
    this.initialized = true;
    this.messages = direction === 'older' ? [...fresh, ...this.messages] : [...this.messages, ...fresh];
    return fresh.length;
  }

  acknowledge(id: string, input: string) {
    if (!this.messages.some(message => message.id === id)) this.pending.set(id, input);
  }
}
