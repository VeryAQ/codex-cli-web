import type { CollaborationMode, CollaborationModeKind, CollaborationModeMask } from "../types/app";

export function stripReasoningEffortFromCollab(preset: CollaborationMode): CollaborationMode {
  // Plan mode should not override the user's reasoning effort; effort is controlled via msg.effort instead.
  return { ...preset, settings: { ...preset.settings, reasoning_effort: null } };
}

export async function resolveCollaborationModeAction(input: {
  kind: CollaborationModeKind;
  fallbackModel: string | undefined;
  collaborationList: CollaborationModeMask[] | null;
  loadCollaborationModes: () => Promise<CollaborationModeMask[]>;
}): Promise<CollaborationMode | null> {
  const items = input.collaborationList ?? (await input.loadCollaborationModes());
  const lowerKind = input.kind.toLowerCase();
  const match =
    items.find((m) => (m.mode ?? null) === input.kind) ?? items.find((m) => String(m.name ?? "").toLowerCase().includes(lowerKind)) ?? null;
  const model = String(match?.model ?? "").trim() || String(input.fallbackModel ?? "").trim();
  if (!model) return null;
  return {
    mode: input.kind,
    settings: {
      model,
      developer_instructions: match?.developer_instructions ?? null,
      reasoning_effort: match?.reasoning_effort ?? null,
    },
  };
}

