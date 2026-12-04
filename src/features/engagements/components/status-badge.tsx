import type { EngagementStatus } from "@/generated/prisma/enums";
import { Badge } from "@/components/ui/badge";
import { STATUS_LABEL } from "../workflow";

const VARIANT: Record<EngagementStatus, "default" | "secondary" | "outline"> = {
  AWAITING_DOCUMENTS: "outline",
  IN_PREPARATION: "secondary",
  IN_REVIEW: "secondary",
  READY_TO_SIGN: "default",
  FILED: "default",
  CLOSED: "outline",
};

export function StatusBadge({ status }: { status: EngagementStatus }) {
  return <Badge variant={VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}
