import type { HTMLAttributes, ReactNode } from "react";

type CardTag = "section" | "aside" | "article" | "div";

/**
 * A porcelain card: 22px radius, a light rim, a contact shadow and a wide soft penumbra.
 * `lift` raises it on hover and presses it on click (for a card that is itself the target);
 * `raised` is the brought-forward card of a screen (the one to act on).
 */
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
  /** no inner padding (a table that runs to the card's edge) */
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
