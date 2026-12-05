/**
 * 适配器接口
 *
 * 一个适配器 = 一个平台的连接 + 事件归一化 + 发送能力。
 * 新增平台（Telegram / Discord）只需实现这个接口，内核与插件完全不用改。
 */

import type { BotEvent, ChatType, Platform, Segment } from '../core/events.js';

/** 消息发送目标 */
export interface SendTarget {
  chatType: ChatType;
  /** 私聊用户 ID */
  userId?: string;
  /** 群 / 频道 ID */
  groupId?: string;
}

/** 连接状态 */
export interface AdapterStatus {
  connected: boolean;
  platform: Platform;
  detail?: string;
  error?: string;
}

/**
 * 平台适配器
 *
 * 内核只依赖这个接口：拿事件、发消息、调原生 API、起停连接。
 */
export interface Adapter {
  readonly platform: Platform;

  /** 是否已连接 */
  readonly connected: boolean;

  /** 启动连接（正向连接 / 启动监听） */
  start(): Promise<void>;

  /** 断开连接并释放资源 */
  stop(): Promise<void>;

  /** 发送消息，返回平台消息 ID（若平台支持） */
  send(target: SendTarget, segments: Segment[]): Promise<string | undefined>;

  /** 调用平台原生 API（如 OneBot action） */
  call(action: string, params: Record<string, unknown>): Promise<unknown>;

  /** 注册事件回调（由内核注入） */
  onEvent(fn: (event: BotEvent) => void): void;

  /** 注册连接状态回调（由内核注入） */
  onStatus(fn: (status: AdapterStatus) => void): void;
}

/** 适配器工厂：从配置创建适配器 */
export type AdapterFactory = (options: { logger: unknown }) => Adapter;
