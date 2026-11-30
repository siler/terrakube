import type { CSSProperties, ReactNode } from "react";
import { Tag } from "antd";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  ExclamationCircleOutlined,
  QuestionCircleOutlined,
} from "@ant-design/icons";

export type PillTone = "danger" | "warning" | "success" | "neutral";

const TONES: Record<PillTone, { color?: string; icon: ReactNode }> = {
  danger: { color: "var(--tk-status-error)", icon: <CloseCircleOutlined aria-hidden /> },
  warning: { color: "var(--tk-status-warning)", icon: <ExclamationCircleOutlined aria-hidden /> },
  success: { color: "var(--tk-status-success)", icon: <CheckCircleOutlined aria-hidden /> },
  neutral: { icon: <QuestionCircleOutlined aria-hidden /> },
};

/** A status in the tag style of the workspace list: tinted and bordered, with the icon of its tone. */
export default function StatusPill({
  tone,
  children,
  icon = true,
}: {
  tone: PillTone;
  children: ReactNode;
  /** A bare number reads better without the icon. */
  icon?: boolean;
}) {
  const { color, icon: toneIcon } = TONES[tone];
  const style: CSSProperties & { "--status-color"?: string } = { "--status-color": color, margin: 0 };
  return (
    <Tag icon={icon ? toneIcon : undefined} className="tk-status-tag" style={style}>
      {children}
    </Tag>
  );
}
