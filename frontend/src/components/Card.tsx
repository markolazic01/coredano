import type { HTMLAttributes, ReactNode } from "react";

type CardTag = "section" | "aside" | "article" | "div";

/** A card; `lift` for a card that is itself the target, `raised` for the one to act on. */
export function Card({
  as: Tag = "section",
  lift = false,
  raised = false,
  flush = false,
  className = "",
  children,
  ...rest
}: {
  as?: CardTag;
  lift?: boolean;
  raised?: boolean;
  flush?: boolean;
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const cls = [
    "yl-card",
    lift && "yl-card--lift",
    raised && "yl-card--raised",
    flush && "yl-card--flush",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={cls} {...rest}>
      {children}
    </Tag>
  );
}
