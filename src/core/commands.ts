/**
 * 命令系统
 *
 * 插件用一行声明命令，框架负责解析与分发。
 *
 * @example
 * ctx.command('ban', '拉黑一个用户')
 *    .usage('ban <QQ号>')
 *    .action(async (event, args) => {
 *      const qq = args[0]
 *      await event.reply(`已拉黑 ${qq}`)
 *    })
 */

import type { MessageEvent } from './events.js';

export type CommandHandler = (
  event: MessageEvent,
  args: string[],
  raw: string,
) => unknown | Promise<unknown>;

export interface CommandDefinition {
  name: string;
  aliases: string[];
  description: string;
  usage: string;
  /** 归属插件 */
  owner: string;
  handler: CommandHandler | null;
}

export interface MatchedCommand {
  def: CommandDefinition;
  args: string[];
  raw: string;
}

/** 命令构建器：链式 API，对 AI 生成友好 */
export class CommandBuilder {
  private def: CommandDefinition;
  private onRegister: ((def: CommandDefinition) => void) | undefined;

  constructor(
    name: string,
    description: string,
    owner: string,
    onRegister?: (def: CommandDefinition) => void,
  ) {
    this.def = {
      name: name.replace(/^[/!#.]/, '').trim(),
      aliases: [],
      description,
      usage: '',
      owner,
      handler: null,
    };
    this.onRegister = onRegister;
  }

  /** 别名（可传多个） */
  alias(...names: string[]): this {
    this.def.aliases.push(...names.map((n) => n.replace(/^[/!#.]/, '').trim()));
    return this;
  }

  /** 用法说明，用于帮助与 WebUI 展示 */
  usage(text: string): this {
    this.def.usage = text;
    return this;
  }

  /** 处理函数（注册即生效） */
  action(fn: CommandHandler): CommandDefinition {
    this.def.handler = fn;
    this.onRegister?.(this.def);
    return this.def;
  }

  get definition(): CommandDefinition {
    return this.def;
  }
}

export class CommandRegistry {
  private commands = new Map<string, CommandDefinition>();

  register(def: CommandDefinition): void {
    if (!def.handler) return;
    this.commands.set(def.name, def);
    for (const alias of def.aliases) this.commands.set(alias, def);
  }

  unregisterByOwner(owner: string): void {
    for (const [key, def] of this.commands) {
      if (def.owner === owner) this.commands.delete(key);
    }
  }

  /**
   * 尝试把一段文本解析成命令
   * @param text 纯文本内容
   * @param prefixes 允许的命令前缀，如 ['/', '.', '']
   */
  match(text: string, prefixes: readonly string[]): MatchedCommand | null {
    const trimmed = text.trim();
    if (!trimmed) return null;

    for (const prefix of prefixes) {
      if (prefix && !trimmed.startsWith(prefix)) continue;
      const body = prefix ? trimmed.slice(prefix.length).trim() : trimmed;
      if (!body) continue;

      const [head, ...rest] = body.split(/\s+/);
      if (!head) continue;

      const def = this.commands.get(head);
      if (def) {
        return { def, args: rest, raw: body };
      }
    }
    return null;
  }

  list(): CommandDefinition[] {
    // 去重（别名指向同一个定义）
    return [...new Set(this.commands.values())];
  }
}
