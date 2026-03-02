import type { SlashCommandDef } from "../types/app";
import { translate } from "../i18n/translate";
import type { AppLocale } from "../i18n/types";

type SlashCommandMeta = {
  name: SlashCommandDef["name"];
  descriptionKey: string;
  args?: string;
};

const SLASH_COMMAND_META: SlashCommandMeta[] = [
  { name: "/help", descriptionKey: "slash.command.help" },
  { name: "/plan", descriptionKey: "slash.command.plan" },
  { name: "/default", descriptionKey: "slash.command.default" },
  { name: "/workspace", descriptionKey: "slash.command.workspace" },
  { name: "/model", descriptionKey: "slash.command.model" },
  { name: "/permissions", descriptionKey: "slash.command.permissions" },
  { name: "/experimental", descriptionKey: "slash.command.experimental" },
  { name: "/skills", descriptionKey: "slash.command.skills" },
  { name: "/mcp", descriptionKey: "slash.command.mcp" },
  { name: "/review", descriptionKey: "slash.command.review" },
  { name: "/rename", descriptionKey: "slash.command.rename", args: "<name>" },
  { name: "/new", descriptionKey: "slash.command.new" },
  { name: "/resume", descriptionKey: "slash.command.resume", args: "<threadId>" },
  { name: "/compact", descriptionKey: "slash.command.compact" },
  { name: "/fork", descriptionKey: "slash.command.fork" },
  { name: "/archive", descriptionKey: "slash.command.archive" },
  { name: "/unarchive", descriptionKey: "slash.command.unarchive" },
  { name: "/rollback", descriptionKey: "slash.command.rollback", args: "<numTurns?>" },
];

/**
 * 基于当前 locale 生成 slash 命令列表，确保补全/帮助文案可国际化。
 */
export function buildSlashCommands(locale?: AppLocale): SlashCommandDef[] {
  return SLASH_COMMAND_META.map((commandMeta) => {
    const slashCommand: SlashCommandDef = {
      name: commandMeta.name,
      description: translate(commandMeta.descriptionKey, undefined, locale),
    };
    if (commandMeta.args) slashCommand.args = commandMeta.args;
    return slashCommand;
  });
}

/**
 * 向后兼容的默认导出：使用当前 active locale 的快照。
 */
export const SLASH_COMMANDS: SlashCommandDef[] = buildSlashCommands();
