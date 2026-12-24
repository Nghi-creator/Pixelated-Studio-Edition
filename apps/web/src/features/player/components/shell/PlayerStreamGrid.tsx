import type { ReactNode } from "react";

export function PlayerStreamGrid({
  children,
  layoutClassName,
  showStreamTelemetry,
  telemetryPanel,
}: {
  children: ReactNode;
  layoutClassName: string;
  showStreamTelemetry: boolean;
  telemetryPanel: ReactNode;
}) {
  return (
    <div
      className={`grid w-full items-start gap-4 transition-[max-width,grid-template-columns] duration-300 ${
        showStreamTelemetry
          ? `${layoutClassName} xl:grid-cols-[minmax(0,1fr)_18rem]`
          : layoutClassName
      }`}
    >
      {children}
      {showStreamTelemetry && telemetryPanel}
    </div>
  );
}
