"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  INDICATOR_DEFINITIONS,
  defaultIndicatorParams,
  normalizeIndicatorPrefs,
  withIndicatorEnabled,
  withIndicatorParam,
  type IndicatorDefinition,
  type IndicatorParamSpec,
  type IndicatorPrefs,
} from "@/lib/trading/indicators";
import { cn } from "@/lib/utils";

function ParamField({
  indicatorName,
  spec,
  value,
  onChange,
}: {
  indicatorName: string;
  spec: IndicatorParamSpec;
  value: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  function commit(raw: string): number | null {
    if (raw.trim() === "") {
      return null;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return (
    <label className="flex flex-col gap-1">
      <span className="whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        {spec.label}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={`${indicatorName} ${spec.label}`}
        onFocus={() => setFocused(true)}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          const parsed = commit(nextText);
          if (parsed !== null) {
            onChange(parsed);
          }
        }}
        onBlur={() => {
          setFocused(false);
          const parsed = commit(text);
          const next = parsed === null ? value : parsed;
          onChange(next);
          setText(String(next));
        }}
        className="h-7 w-16 rounded-md border border-line bg-panel px-2 text-center font-mono text-[11px] font-bold tabular-nums text-foreground outline-none transition-colors focus:border-primary/60 focus:ring-2 focus:ring-primary/20"
      />
    </label>
  );
}

function IndicatorRow({
  definition,
  params,
  enabled,
  onToggle,
  onParamChange,
}: {
  definition: IndicatorDefinition;
  params: Record<string, number>;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  onParamChange: (key: string, value: number) => void;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3 py-2.5 transition-colors",
        enabled
          ? "border-primary/35 bg-primary/[0.04]"
          : "border-line/70 bg-panel-soft/30",
      )}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`${enabled ? "Disable" : "Enable"} ${definition.name}`}
          onClick={() => onToggle(!enabled)}
          className={cn(
            "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:-inset-2 after:content-['']",
            enabled
              ? "border-primary/60 bg-primary"
              : "border-line bg-panel-soft hover:border-muted-foreground/40",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "block h-3.5 w-3.5 rounded-full transition-transform",
              enabled
                ? "translate-x-[18px] bg-primary-foreground"
                : "translate-x-[3px] bg-muted-foreground",
            )}
          />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[12px] font-bold leading-tight text-foreground">
              {definition.name}
            </span>
            <span className="rounded border border-line/70 px-1 py-px font-mono text-[8px] font-bold uppercase tracking-wide text-muted-foreground">
              {definition.shortName}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
            {definition.description}
          </p>

          {enabled ? (
            <div className="mt-2 flex flex-wrap items-end gap-2 border-l-2 border-primary/25 pl-2.5">
              {definition.params.map((spec) => (
                <ParamField
                  key={spec.key}
                  indicatorName={definition.name}
                  spec={spec}
                  value={params[spec.key]}
                  onChange={(value) => onParamChange(spec.key, value)}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function IndicatorMenu({
  prefs,
  onChange,
}: {
  prefs: IndicatorPrefs;
  onChange: (next: IndicatorPrefs) => void;
}) {
  const [open, setOpen] = useState(false);
  const normalized = useMemo(() => normalizeIndicatorPrefs(prefs), [prefs]);
  const activeCount = Object.keys(normalized).length;
  const overlayDefinitions = INDICATOR_DEFINITIONS.filter(
    (definition) => definition.placement === "overlay",
  );
  const paneDefinitions = INDICATOR_DEFINITIONS.filter(
    (definition) => definition.placement === "pane",
  );

  function renderRow(definition: IndicatorDefinition) {
    const params = normalized[definition.id] ?? defaultIndicatorParams(definition.id);
    const enabled = Boolean(normalized[definition.id]);
    return (
      <IndicatorRow
        key={definition.id}
        definition={definition}
        params={params}
        enabled={enabled}
        onToggle={(next) => onChange(withIndicatorEnabled(normalized, definition.id, next))}
        onParamChange={(key, value) =>
          onChange(withIndicatorParam(normalized, definition.id, key, value))
        }
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="Chart indicators"
          title="Chart indicators"
          className={cn(
            "inline-flex h-[30px] items-center gap-1.5 rounded-lg border px-2 text-[10px] font-bold transition-colors",
            activeCount > 0
              ? "border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15"
              : "border-line bg-panel-soft text-muted-foreground hover:text-foreground",
          )}
        >
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Indicators</span>
          {activeCount > 0 ? (
            <span className="rounded-full bg-primary px-1.5 font-mono text-[9px] font-bold leading-4 text-primary-foreground">
              {activeCount}
            </span>
          ) : null}
        </button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Chart indicators</DialogTitle>
          <DialogDescription>
            Overlays follow the price scale. Pane indicators open below the
            candles with their own scale.
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          <section className="space-y-2">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Overlays
            </h3>
            <div className="space-y-2">
              {overlayDefinitions.map(renderRow)}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
              Oscillator panes
            </h3>
            <div className="space-y-2">{paneDefinitions.map(renderRow)}</div>
          </section>
        </div>

        <DialogFooter className="mt-4 border-t border-line pt-4">
          <button
            type="button"
            disabled={activeCount === 0}
            onClick={() => onChange({})}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-line bg-panel-soft px-3 text-[11px] font-bold text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-primary/50 bg-primary px-4 text-[11px] font-bold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Done
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
