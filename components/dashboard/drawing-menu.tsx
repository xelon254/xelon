"use client";

import { useState } from "react";
import { useTheme } from "next-themes";
import {
  ArrowUpRight,
  Check,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Trash2,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DRAWING_COLORS,
  NOTE_SHAPES,
  getDrawingColor,
  type DrawingColorId,
  type DrawingTool,
  type NoteShape,
} from "@/lib/trading/drawings";
import { cn } from "@/lib/utils";

type ToolOption = {
  id: DrawingTool;
  label: string;
  description: string;
  icon: LucideIcon;
};

const TOOL_OPTIONS: ToolOption[] = [
  {
    id: "trend",
    label: "Trend line",
    description: "Line between two points",
    icon: TrendingUp,
  },
  {
    id: "ray",
    label: "Ray",
    description: "Extends past the second point",
    icon: ArrowUpRight,
  },
  {
    id: "horizontal",
    label: "Horizontal line",
    description: "Mark a price level",
    icon: Minus,
  },
  {
    id: "rectangle",
    label: "Rectangle",
    description: "Highlight a chart zone",
    icon: Square,
  },
  {
    id: "note",
    label: "Note",
    description: "Pin text to the chart",
    icon: StickyNote,
  },
];

export function DrawingMenu({
  tool,
  color,
  noteShape,
  drawingCount,
  onToolChange,
  onColorChange,
  onNoteShapeChange,
  onClear,
}: {
  tool: DrawingTool | null;
  color: DrawingColorId;
  noteShape: NoteShape;
  drawingCount: number;
  onToolChange: (tool: DrawingTool | null) => void;
  onColorChange: (color: DrawingColorId) => void;
  onNoteShapeChange: (shape: NoteShape) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === "light";
  const activeOption = TOOL_OPTIONS.find((option) => option.id === tool);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setConfirmClear(false);
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Chart drawing tools"
          title={
            activeOption
              ? `${activeOption.label} active`
              : "Chart drawing tools"
          }
          className={cn(
            "inline-flex h-[30px] items-center gap-1.5 rounded-lg border px-2 text-[10px] font-bold transition-colors",
            tool
              ? "border-primary/50 bg-primary/15 text-foreground hover:bg-primary/20"
              : "border-line bg-panel-soft text-muted-foreground hover:text-foreground",
          )}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">
            {activeOption ? activeOption.label : "Draw"}
          </span>
          {drawingCount > 0 ? (
            <span className="rounded-full bg-primary px-1.5 font-mono text-[9px] font-bold leading-4 text-primary-foreground">
              {drawingCount}
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64 p-1.5">
        <DropdownMenuLabel className="px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          Drawing tools
        </DropdownMenuLabel>

        <DropdownMenuItem
          onSelect={() => {
            onToolChange(null);
            setOpen(false);
          }}
          className="flex items-center gap-2"
        >
          <MousePointer2
            className="h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <span className="flex-1 text-[11px] font-bold">Select / pan</span>
          {tool === null ? (
            <Check className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
          ) : null}
        </DropdownMenuItem>

        {TOOL_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = tool === option.id;
          return (
            <DropdownMenuItem
              key={option.id}
              onSelect={() => {
                onToolChange(active ? null : option.id);
                setOpen(false);
              }}
              className="flex items-start gap-2"
            >
              <Icon
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[11px] font-bold">
                  {option.label}
                </span>
                <span className="block text-[9px] text-muted-foreground">
                  {option.description}
                </span>
              </span>
              {active ? (
                <Check className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              ) : null}
            </DropdownMenuItem>
          );
        })}

        <DropdownMenuSeparator />

        <div className="px-2 py-1.5">
          <p className="mb-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Colour
          </p>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Drawing colour"
          >
            {DRAWING_COLORS.map((item) => {
              const active = color === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={`${item.name} drawing colour`}
                  aria-pressed={active}
                  title={item.name}
                  onClick={() => onColorChange(item.id)}
                  className={cn(
                    "grid h-6 w-6 place-items-center rounded-full border transition-transform hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-foreground" : "border-line",
                  )}
                  style={{ backgroundColor: getDrawingColor(item.id, isLight) }}
                >
                  {active ? (
                    <Check
                      className="h-3 w-3 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.75)]"
                      strokeWidth={3}
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <DropdownMenuSeparator />

        <div className="px-2 py-1.5">
          <p className="mb-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Note shape
          </p>
          <div
            className="grid grid-cols-3 gap-1.5"
            role="group"
            aria-label="Note box shape"
          >
            {NOTE_SHAPES.map((shape) => {
              const active = noteShape === shape.id;
              return (
                <button
                  key={shape.id}
                  type="button"
                  aria-label={`${shape.name} note shape`}
                  aria-pressed={active}
                  onClick={() => onNoteShapeChange(shape.id)}
                  className={cn(
                    "flex h-10 flex-col items-center justify-center gap-1 rounded-md border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary/60 bg-primary/15 text-foreground"
                      : "border-line bg-panel-soft text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-3.5 w-6 border-[1.5px] border-current",
                      shape.id === "rectangle"
                        ? "rounded-none"
                        : shape.id === "pill"
                          ? "rounded-full"
                          : "rounded-[4px]",
                    )}
                  />
                  <span className="text-[9px] font-bold leading-none">
                    {shape.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled={drawingCount === 0}
          onSelect={(event) => {
            if (!confirmClear) {
              event.preventDefault();
              setConfirmClear(true);
              return;
            }
            onClear();
            setConfirmClear(false);
            setOpen(false);
          }}
          className={cn(
            confirmClear && "text-loss focus:text-loss",
            confirmClear && "focus:bg-loss/10",
          )}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          {confirmClear
            ? "Click again to clear all"
            : `Clear all drawings${drawingCount > 0 ? ` (${drawingCount})` : ""}`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
