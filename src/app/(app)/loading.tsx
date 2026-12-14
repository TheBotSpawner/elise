import { EliseLoader } from "@/components/shared/elise-loader";
import { getT } from "@/lib/i18n/server";

export default async function Loading() {
  const { t } = await getT();
  return <EliseLoader label={t.common.loading} />;
}
