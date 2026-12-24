const makeSegments = (values: (number | null)[], width = 240, height = 54) => {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (!finite.length) return [];
  const maximum = Math.max(...finite, 1);
  const minimum = Math.min(...finite, 0);
  const range = Math.max(maximum - minimum, 1);
  const segments: string[][] = [];
  let segment: string[] = [];
  values.forEach((value, index) => {
    if (value === null || !Number.isFinite(value)) {
      if (segment.length) segments.push(segment);
      segment = [];
      return;
    }
    const x = values.length === 1 ? width : index / (values.length - 1) * width;
    const y = height - ((value - minimum) / range) * height;
    segment.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (segment.length) segments.push(segment);
  return segments.map((points) => points.join(" "));
};

export function StreamTelemetryHistoryChart({
  label,
  primaryLabel,
  primaryValues,
  secondaryLabel,
  secondaryValues,
}: {
  label: string;
  primaryLabel: string;
  primaryValues: (number | null)[];
  secondaryLabel?: string;
  secondaryValues?: (number | null)[];
}) {
  return (
    <div className="rounded-md border border-synth-border bg-synth-bg/90 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase text-gray-500">
          {label}
        </span>
        <div className="flex items-center gap-3 text-[10px] font-semibold text-gray-500">
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-synth-action-hover" />
            {primaryLabel}
          </span>
          {secondaryLabel && (
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-synth-secondary" />
              {secondaryLabel}
            </span>
          )}
        </div>
      </div>
      <svg
        aria-label={`${label} history`}
        className="h-14 w-full overflow-visible"
        preserveAspectRatio="none"
        role="img"
        viewBox="0 0 240 54"
      >
        <path d="M0 18H240 M0 36H240" stroke="rgba(255,255,255,0.06)" />
        {[
          { values: primaryValues, color: "#B00052" },
          { values: secondaryValues ?? [], color: "#D8A4B5" },
        ].flatMap(({ values, color }) =>
          makeSegments(values).map((points, index) => (
            <polyline key={`${color}-${index}`} fill="none" points={points}
              stroke={color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
          ))
        )}
      </svg>
    </div>
  );
}

