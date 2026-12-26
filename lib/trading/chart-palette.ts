export type CandlePaletteId =
  | "mt5"
  | "ocean"
  | "carbon"
  | "violet"
  | "gold";

export type CandlePalette = {
  id: CandlePaletteId;
  name: string;
  dark: { up: string; down: string };
  light: { up: string; down: string };
};

export const CANDLE_PALETTES: CandlePalette[] = [
  {
    // MetaTrader 5 "Green on Black" defaults: clrLime / clrRed.
    id: "mt5",
    name: "MT5 Green / Red",
    dark: { up: "#00FF00", down: "#FF0000" },
    light: { up: "#00FF00", down: "#FF0000" },
  },
  {
    id: "ocean",
    name: "Blue / Orange",
    dark: { up: "#3B82F6", down: "#F97316" },
    light: { up: "#2563EB", down: "#EA580C" },
  },
  {
    id: "carbon",
    name: "Black / Red",
    dark: { up: "#E5E7EB", down: "#EF4444" },
    light: { up: "#111827", down: "#DC2626" },
  },
  {
    id: "violet",
    name: "Violet / Pink",
    dark: { up: "#A78BFA", down: "#F472B6" },
    light: { up: "#7C3AED", down: "#DB2777" },
  },
  {
    id: "gold",
    name: "Xelon Gold",
    dark: { up: "#FFCF01", down: "#FF5A5A" },
    light: { up: "#A67C00", down: "#D22B32" },
  },
];

export const CHART_PALETTE_STORAGE_KEY = "xelon:chart-palette";

export const DEFAULT_CANDLE_PALETTE_ID: CandlePaletteId = "mt5";

export function isCandlePaletteId(value: unknown): value is CandlePaletteId {
  return (
    typeof value === "string" &&
    CANDLE_PALETTES.some((palette) => palette.id === value)
  );
}

export function getCandlePalette(id: unknown): CandlePalette {
  return (
    CANDLE_PALETTES.find((palette) => palette.id === id) ?? CANDLE_PALETTES[0]
  );
}
