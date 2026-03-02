import { translate } from "../i18n/translate";
import type { AppLocale } from "../i18n/types";
import { buildSlashCommands } from "./slash-commands";

export function buildSlashHelpText(locale?: AppLocale): string {
  const slashCommands = buildSlashCommands(locale);
  return [
    translate("slash.help.title", undefined, locale),
    ...slashCommands.map((command) => `- ${command.name}${command.args ? ` ${command.args}` : ""}: ${command.description}`),
    "",
    translate("slash.help.escapeSlash", undefined, locale),
    translate("slash.help.escapeDollar", undefined, locale),
  ].join("\n");
}

export function parseReviewTarget(args: string): Record<string, unknown> {
  const parts = args.split(/\s+/).filter(Boolean);
  if (parts[0] === "base" && parts[1]) return { type: "baseBranch", branch: parts[1] };
  if (parts[0] === "commit" && parts[1]) return { type: "commit", sha: parts[1] };
  if (parts[0] === "custom") {
    const instructions = args.trim().slice("custom".length).trim();
    if (instructions) return { type: "custom", instructions };
  }
  return { type: "uncommittedChanges" };
}
