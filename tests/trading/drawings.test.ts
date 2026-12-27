import { describe, expect, it } from "vitest";

import {
  DEFAULT_DRAWING_COLOR_ID,
  DRAWING_COLORS,
  MAX_DRAWINGS_PER_SYMBOL,
  MAX_NOTE_LENGTH,
  drawingPointCount,
  getDrawingColor,
  isDrawingColorId,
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
