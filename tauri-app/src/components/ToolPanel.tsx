import type { ReactNode } from "react";
import type { IconType } from "react-icons";

interface Props {
  icon: IconType;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

// Keep the toolbar outside the scrolling content, including in short dock splits.
export default function ToolPanel({ icon: Icon, title, actions, children, className = "" }: Props) {
  return (
    <section className={"tool-panel " + className} aria-label={title}>
      <header className="tool-head">
        <h2>
          <Icon size={17} aria-hidden />
          {title}
        </h2>
        {actions}
      </header>
      {children}
    </section>
  );
}
