"use client";

import { MY_ELISE_ICONS } from "@/components/elise/navigation/nav-items";
import { PageContainer, PageHeader } from "@/components/shared/page";
import { NutritionView } from "@/features/native/nutrition-view";
import { useI18n } from "@/lib/i18n/client";

import type { NutritionProps } from "./load";

export function View({ data }: NutritionProps) {
  const { t } = useI18n();
  return (
    <PageContainer wide>
      <PageHeader
        title={t.native.nutrition.title}
        icon={MY_ELISE_ICONS.nutrition}
        info={[t.native.nutrition.subtitle]}
      />
      <NutritionView data={data} />
    </PageContainer>
  );
}
