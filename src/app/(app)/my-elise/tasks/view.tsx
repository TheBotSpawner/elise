"use client";

import { MY_ELISE_ICONS } from "@/components/elise/navigation/nav-items";
import { PageHeader } from "@/components/shared/page";
import { TaskWorkspace } from "@/features/tasks/task-workspace";
import { useI18n } from "@/lib/i18n/client";

import type { TasksProps } from "./load";

export function View({ overview, selection, workspaceId, timezone }: TasksProps) {
  const { t } = useI18n();
  return (
    // Wide: Tasks uses the whole screen — the sidebar on the left edge, the list centered (ADR-050).
    <TaskWorkspace
      heading={
        <PageHeader title={t.tasks.title} icon={MY_ELISE_ICONS.tasks} info={[t.tasks.subtitle]} />
      }
      overview={overview}
      selection={selection}
      workspaceId={workspaceId}
      timezone={timezone}
    />
  );
}
