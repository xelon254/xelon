import { describe, expect, it } from "vitest";

import {
  DEFAULT_DRAWING_COLOR_ID,
  DEFAULT_NOTE_SHAPE,
  DRAWING_COLORS,
  MAX_DRAWINGS_PER_SYMBOL,
  MAX_NOTE_LENGTH,
  NOTE_SHAPES,
  drawingPointCount,
  getDrawingColor,
  getNoteShape,
  isDrawingColorId,
  isNoteShape,
  makeDrawingId,
  normalizeDrawingStore,
  normalizeDrawings,
} from "../../lib/trading/drawings";

const basePoint = { time: 1_700_000_000, price: 2350.5 };
const secondPoint = { time: 1_700_003_600, price: 2360 };

describe("drawingPointCount", () => {
  it("requires one point for levels and notes, two for shapes", () => {
    expect(drawingPointCount("horizontal")).toBe(1);
    expect(drawingPointCount("note")).toBe(1);
    expect(drawingPointCount("trend")).toBe(2);
    expect(drawingPointCount("ray")).toBe(2);
    expect(drawingPointCount("rectangle")).toBe(2);
  });
});

describe("drawing colours", () => {
  it("recognises known colour ids only", () => {
    expect(isDrawingColorId("gold")).toBe(true);
    expect(isDrawingColorId("red")).toBe(true);
    expect(isDrawingColorId("pink")).toBe(false);
    expect(isDrawingColorId(undefined)).toBe(false);
  });

  it("returns the dark or light swatch for a colour", () => {
    const blue = DRAWING_COLORS.find((item) => item.id === "blue");
    expect(getDrawingColor("blue", false)).toBe(blue?.dark);
    expect(getDrawingColor("blue", true)).toBe(blue?.light);
  });
});

describe("note shapes", () => {
  it("exposes rounded, rectangle, and pill options", () => {
    expect(NOTE_SHAPES.map((shape) => shape.id)).toEqual([
      "rounded",
      "rectangle",
      "pill",
    ]);
  });

  it("validates and falls back to the default shape", () => {
    expect(isNoteShape("rectangle")).toBe(true);
    expect(isNoteShape("diamond")).toBe(false);
    expect(getNoteShape("pill")).toBe("pill");
    expect(getNoteShape("diamond")).toBe(DEFAULT_NOTE_SHAPE);
    expect(getNoteShape(undefined)).toBe(DEFAULT_NOTE_SHAPE);
  });
});

describe("makeDrawingId", () => {
  it("creates unique prefixed ids", () => {
    const first = makeDrawingId();
    const second = makeDrawingId();
    expect(first).toMatch(/^draw-/);
    expect(second).toMatch(/^draw-/);
    expect(first).not.toBe(second);
  });
});

describe("normalizeDrawings", () => {
  it("keeps valid drawings and defaults missing colours", () => {
    const result = normalizeDrawings([
      {
        id: "h1",
        type: "horizontal",
        points: [basePoint],
        color: "green",
      },
      {
        id: "t1",
        type: "trend",
        points: [basePoint, secondPoint],
        color: "unknown",
      },
    ]);
    expect(result).toEqual([
      {
        id: "h1",
        type: "horizontal",
        points: [basePoint],
        color: "green",
      },
      {
        id: "t1",
        type: "trend",
        points: [basePoint, secondPoint],
        color: DEFAULT_DRAWING_COLOR_ID,
      },
    ]);
  });

  it("drops malformed drawings, non-positive prices, and empty notes", () => {
    const result = normalizeDrawings([
      null,
      { type: "nope", points: [basePoint] },
      { type: "trend", points: [basePoint] },
      { type: "horizontal", points: [{ ...basePoint, price: 0 }] },
      { type: "horizontal", points: [{ ...basePoint, time: Number.NaN }] },
      { type: "note", points: [basePoint], text: "   " },
    ]);
    expect(result).toEqual([]);
  });

  it("trims and caps note text", () => {
    const longText = `  ${"x".repeat(MAX_NOTE_LENGTH + 50)}  `;
    const result = normalizeDrawings([
      { type: "note", points: [basePoint], text: longText, color: "gold" },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].text).toHaveLength(MAX_NOTE_LENGTH);
    expect(result[0].text).toBe("x".repeat(MAX_NOTE_LENGTH));
  });

  it("defaults legacy notes to the rounded shape", () => {
    const result = normalizeDrawings([
      { type: "note", points: [basePoint], text: "Legacy", color: "gold" },
    ]);
    expect(result).toEqual([
      {
        id: expect.any(String),
        type: "note",
        points: [basePoint],
        color: "gold",
        text: "Legacy",
        noteShape: DEFAULT_NOTE_SHAPE,
      },
    ]);
  });

  it("preserves valid note shapes and falls back on invalid ones", () => {
    const result = normalizeDrawings([
      {
        id: "n1",
        type: "note",
        points: [basePoint],
        text: "Rectangle",
        color: "blue",
        noteShape: "rectangle",
      },
      {
        id: "n2",
        type: "note",
        points: [basePoint],
        text: "Pill",
        color: "green",
        noteShape: "pill",
      },
      {
        id: "n3",
        type: "note",
        points: [basePoint],
        text: "Invalid",
        color: "red",
        noteShape: "diamond",
      },
    ]);
    expect(result[0]?.noteShape).toBe("rectangle");
    expect(result[1]?.noteShape).toBe("pill");
    expect(result[2]?.noteShape).toBe(DEFAULT_NOTE_SHAPE);
  });

  it("does not attach note shapes to other drawing types", () => {
    const result = normalizeDrawings([
      {
        id: "h1",
        type: "horizontal",
        points: [basePoint],
        color: "gold",
        noteShape: "pill",
      },
    ]);
    expect(result[0]).not.toHaveProperty("noteShape");
  });

  it("repairs duplicate and missing ids", () => {
    const result = normalizeDrawings([
      { id: "same", type: "horizontal", points: [basePoint] },
      { id: "same", type: "horizontal", points: [secondPoint] },
      { type: "ray", points: [basePoint, secondPoint] },
    ]);
    expect(result).toHaveLength(3);
    expect(new Set(result.map((drawing) => drawing.id)).size).toBe(3);
  });

  it("caps the number of drawings per symbol", () => {
    const raw = Array.from({ length: MAX_DRAWINGS_PER_SYMBOL + 10 }, (_, index) => ({
      id: `d${index}`,
      type: "horizontal",
      points: [{ ...basePoint, price: 2000 + index }],
    }));
    expect(normalizeDrawings(raw)).toHaveLength(MAX_DRAWINGS_PER_SYMBOL);
  });
});

describe("normalizeDrawingStore", () => {
  it("keeps symbols with drawings and drops empty or invalid entries", () => {
    const store = normalizeDrawingStore({
      XAUUSD: [
        { id: "h1", type: "horizontal", points: [basePoint], color: "gold" },
      ],
      EURUSD: [],
      BROKEN: "not-an-array",
    });
    expect(Object.keys(store)).toEqual(["XAUUSD"]);
    expect(store.XAUUSD).toHaveLength(1);
    expect(normalizeDrawingStore(null)).toEqual({});
    expect(normalizeDrawingStore([])).toEqual({});
  });
});
