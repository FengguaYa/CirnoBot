/**
 * 统一事件模型
 *
 * 设计原则：事件对象 = 可序列化的数据 + 一个 reply 方法。
 *
 * 不同平台（OneBot 11 / Telegram / Discord）的原始事件由适配器归一化到这里，
 * 插件只面对这一套模型 —— 插件因此天然跨平台。
 *
 * 插件作者（或生成插件的 AI）只需要读这个文件的类型定义，就知道能拿到什么。
 */

/** 消息段：统一的消息内容单元 */
export type Segment =
  | { type: 'text'; text: string }
  | { type: 'image'; url?: string; file?: string; mime?: string }
  | { type: 'at'; userId: string; name?: string }
  | { type: 'face'; id: string | number }
  | { type: 'reply'; messageId: string }
  | { type: 'record'; url?: string }
  | { type: 'video'; url?: string }
  | { type: 'file'; url?: string; name?: string }
  | { type: 'json'; data: unknown }
  | { type: 'unknown'; raw: unknown };

/** 发送内容：字符串 / 单个段 / 段数组 */
export type ContentInput = string | Segment | Segment[];

/** 聊天类型 */
export type ChatType = 'group' | 'private' | 'channel';

/** 平台标识 */
export type Platform = 'onebot11' | 'telegram' | 'discord' | (string & {});

/** 发送者信息 */
export interface Sender {
  /** 显示名（群名片 / 昵称） */
  name?: string;
  /** 群内角色（部分平台提供） */
  role?: 'owner' | 'admin' | 'member';
  /** 原始发送者对象（平台相关） */
  raw?: unknown;
}

/** 消息事件 —— 插件最常处理的事件 */
export interface MessageEvent {
  readonly kind: 'message';
  readonly platform: Platform;
  readonly chatType: ChatType;
  /** 事件时间（毫秒） */
  readonly time: number;
  /** 机器人自身账号 */
  readonly selfId: string;
  /** 发送者账号 */
  readonly userId: string;
  /** 群号 / 频道号（私聊为 undefined） */
  readonly groupId?: string;
  /** 消息 ID */
  readonly messageId?: string;
  /** 统一消息段 */
  readonly segments: Segment[];
  /** 纯文本（图片/表情等非文本段被丢弃后的拼接结果，方便做关键词匹配） */
  readonly plainText: string;
  /** 发送者 */
  readonly sender: Sender;
  /** 平台原始事件，插件做平台特化时使用 */
  readonly raw: unknown;

  /**
   * 回复这条消息（自动带上引用/回复关系）
   * @returns 平台返回的消息 ID（部分平台不提供则为 undefined）
   * @example await event.reply('收到')
   */
  reply(content: ContentInput): Promise<string | undefined>;
  /**
   * 发到这条消息所在的会话（群或私聊），不带引用
   * @returns 平台返回的消息 ID（部分平台不提供则为 undefined）
   * @example await event.send('广播一下')
   */
  send(content: ContentInput): Promise<string | undefined>;
}

/** 通知事件：入群、退群、戳一戳、撤回等 */
export interface NoticeEvent {
  readonly kind: 'notice';
  readonly platform: Platform;
  readonly time: number;
  readonly selfId: string;
  /** 通知类型，如 'group_increase' | 'group_decrease' | 'friend_add' | 'poke' */
  readonly noticeType: string;
  readonly userId?: string;
  readonly groupId?: string;
  readonly raw: unknown;
}

/** 请求事件：加好友、加群 */
export interface RequestEvent {
  readonly kind: 'request';
  readonly platform: Platform;
  readonly time: number;
  readonly selfId: string;
  /** 'friend' | 'group' */
  readonly requestType: string;
  readonly userId?: string;
  readonly groupId?: string;
  readonly comment?: string;
  /** 批准/拒绝（由适配器实现） */
  approve(ok: boolean): Promise<void>;
  readonly raw: unknown;
}

/** 元事件：连接/断开/心跳 */
export interface MetaEvent {
  readonly kind: 'meta';
  readonly platform: Platform;
  readonly time: number;
  readonly metaType: 'connect' | 'disconnect' | 'heartbeat';
  readonly raw: unknown;
}

/** 所有事件的联合类型 */
export type BotEvent = MessageEvent | NoticeEvent | RequestEvent | MetaEvent;

// ---------- 工具函数 ----------

/** 把任意内容输入归一化成段数组 */
export function toSegments(input: ContentInput): Segment[] {
  if (typeof input === 'string') return [{ type: 'text', text: input }];
  if (Array.isArray(input)) return input;
  return [input];
}

/** 从段数组中提取纯文本 */
export function segmentsToPlainText(segments: readonly Segment[]): string {
  return segments
    .map((s) => (s.type === 'text' ? s.text : ''))
    .join('')
    .trim();
}

/** 判断事件是否来自指定群 */
export function isGroupEvent(
  ev: BotEvent,
  groupId?: string,
): ev is MessageEvent & { groupId: string } {
  if (ev.kind !== 'message' || ev.chatType !== 'group' || !ev.groupId) return false;
  return groupId === undefined || ev.groupId === groupId;
}
