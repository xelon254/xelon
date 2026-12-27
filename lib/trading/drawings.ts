export type DrawingType =
  | "horizontal"
  | "trend"
  | "ray"
  | "rectangle"
  | "note";

export type DrawingTool = DrawingType;

export type NoteShape = "rounded" | "rectangle" | "pill";

export type DrawingColorId =
  | "gold"
  | "blue"
  | "green"
  | "red"
  | "violet"
  | "slate";

export type DrawingColor = {
  id: DrawingColorId;
  name: string;
  dark: string;
  light: string;
};

export type DrawingPoint = {
  time: number;
  price: number;
};

export type ChartDrawing = {
  id: string;
  type: DrawingType;
  points: DrawingPoint[];
  color: DrawingColorId;
  text?: string;
  noteShape?: NoteShape;
};

export type DrawingStore = Record<string, ChartDrawing[]>;

export const DRAWINGS_STORAGE_KEY = "xelon:chart-drawings";
export const DRAWING_COLOR_STORAGE_KEY = "xelon:chart-drawing-color";
export const DRAWING_NOTE_SHAPE_STORAGE_KEY = "xelon:chart-note-shape";
export const MAX_DRAWINGS_PER_SYMBOL = 200;
export const MAX_NOTE_LENGTH = 240;

export const NOTE_SHAPES: Array<{ id: NoteShape; name: string }> = [
  { id: "rounded", name: "Rounded" },
  { id: "rectangle", name: "Rectangle" },
  { id: "pill", name: "Pill" },
];

export const DEFAULT_NOTE_SHAPE: NoteShape = "rounded";

export const DRAWING_COLORS: DrawingColor[] = [
  { id: "gold", name: "Gold", dark: "#FFCF01", light: "#A67C00" },
  { id: "blue", name: "Blue", dark: "#60A5FA", light: "#2563EB" },
  { id: "green", name: "Green", dark: "#4ADE80", light: "#16A34A" },
  { id: "red", name: "Red", dark: "#F87171", light: "#DC2626" },
  { id: "violet", name: "Violet", dark: "#C084FC", light: "#7C3AED" },
  { id: "slate", name: "Slate", dark: "#E2E8F0", light: "#334155" },
];

export const DEFAULT_DRAWING_COLOR_ID: DrawingColorId = "gold";

const DRAWING_TYPES: DrawingType[] = [
  "horizontal",
  "trend",
  "ray",
  "rectangle",
  "note",
];

let fallbackIdCounter = 0;

export function makeDrawingId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `draw-${globalThis.crypto.randomUUID()}`;
  }
  fallbackIdCounter += 1;
  return `draw-${Date.now().toString(36)}-${fallbackIdCounter.toString(36)}`;
}

export function isDrawingColorId(value: unknown): value is DrawingColorId {
  return DRAWING_COLORS.some((color) => color.id === value);
}

export function isNoteShape(value: unknown): value is NoteShape {
  return NOTE_SHAPES.some((shape) => shape.id === value);
}

export function getNoteShape(value: unknown): NoteShape {
  return isNoteShape(value) ? value : DEFAULT_NOTE_SHAPE;
}

export function getDrawingColor(
  colorId: DrawingColorId,
  isLight: boolean,
): string {
  const color =
    DRAWING_COLORS.find((item) => item.id === colorId) ?? DRAWING_COLORS[0];
  return isLight ? color.light : color.dark;
}

export function drawingPointCount(type: DrawingType): 1 | 2 {
  return type === "horizontal" || type === "note" ? 1 : 2;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePoint(value: unknown): DrawingPoint | null {
  if (!isRecord(value)) {
    return null;
  }
  const time = value.time;
  const price = value.price;
  if (
    typeof time !== "number" ||
    !Number.isFinite(time) ||
    typeof price !== "number" ||
    !Number.isFinite(price) ||
    price <= 0
  ) {
    return null;
  }
  return { time, price };
}

function normalizeDrawing(
  value: unknown,
  usedIds: Set<string>,
): ChartDrawing | null {
  if (!isRecord(value)) {
    return null;
  }
  const type = value.type;
  if (
    typeof type !== "string" ||
    !DRAWING_TYPES.includes(type as DrawingType)
  ) {
    return null;
  }
  const drawingType = type as DrawingType;
  if (!Array.isArray(value.points)) {
    return null;
  }
  const needed = drawingPointCount(drawingType);
  const points: DrawingPoint[] = [];
  for (let index = 0; index < needed; index += 1) {
    const point = normalizePoint(value.points[index]);
    if (!point) {
      return null;
    }
    points.push(point);
  }

  const text =
    drawingType === "note" && typeof value.text === "string"
      ? value.text.trim().slice(0, MAX_NOTE_LENGTH)
      : drawingType === "note" && typeof value.text !== "string"
        ? ""
        : undefined;
  if (drawingType === "note" && !text) {
    return null;
  }

  const color = isDrawingColorId(value.color)
    ? value.color
    : DEFAULT_DRAWING_COLOR_ID;
  const noteShape =
    drawingType === "note" ? getNoteShape(value.noteShape) : undefined;

  let id =
    typeof value.id === "string" && value.id.trim().length > 0
      ? value.id.trim()
      : makeDrawingId();
  while (usedIds.has(id)) {
    id = makeDrawingId();
  }
  usedIds.add(id);

  return {
    id,
    type: drawingType,
    points,
    color,
    ...(text ? { text } : {}),
    ...(noteShape ? { noteShape } : {}),
  };
}

export function normalizeDrawings(value: unknown): ChartDrawing[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: ChartDrawing[] = [];
  const usedIds = new Set<string>();
  for (const item of value) {
    const drawing = normalizeDrawing(item, usedIds);
    if (!drawing) {
      continue;
    }
    result.push(drawing);
    if (result.length >= MAX_DRAWINGS_PER_SYMBOL) {
      break;
    }
  }
  return result;
}

export function normalizeDrawingStore(value: unknown): DrawingStore {
  if (!isRecord(value)) {
    return {};
  }
  const store: DrawingStore = {};
  for (const [symbol, drawingsValue] of Object.entries(value)) {
    if (!symbol) {
      continue;
    }
    const drawings = normalizeDrawings(drawingsValue);
    if (drawings.length > 0) {
      store[symbol] = drawings;
    }
  }
  return store;
}
