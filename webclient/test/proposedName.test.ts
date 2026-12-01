import { describe, expect, it } from "vitest";
import {
  classifyProposedName,
  startsWithRoomCode,
  stripOwnRoomCode,
} from "../app/utils/proposedName";

describe("stripOwnRoomCode", () => {
  it("strips the entry's own room code and parenthesis", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "5402.EG.230D (NMR-Labor)")).toBe("NMR-Labor");
  });

  it("strips the own room code when there is no space and extra whitespace around it", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "  5402.EG.230D(NMR-Labor) ")).toBe("NMR-Labor");
  });

  it("keeps parentheses that belong to the name", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "5402.EG.230D (NMR (600 MHz))")).toBe("NMR (600 MHz)");
  });

  it("keeps the own room code when the first parenthesis closes before the end", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "5402.EG.230D (NMR) (Sattler)")).toBe(
      "5402.EG.230D (NMR) (Sattler)"
    );
  });

  it("keeps a name without a room code unchanged", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "NMR-Labor")).toBe("NMR-Labor");
  });

  it("keeps the own room code when no parenthesis follows it", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "5402.EG.230D NMR-Labor")).toBe(
      "5402.EG.230D NMR-Labor"
    );
  });

  it("keeps another entry's room code", () => {
    expect(stripOwnRoomCode("5402.EG.230D", "5402.EG.230A (NMR-Labor)")).toBe(
      "5402.EG.230A (NMR-Labor)"
    );
  });
});

describe("startsWithRoomCode", () => {
  it("detects a room code followed by a parenthesis", () => {
    expect(startsWithRoomCode("0507.01.765 (Besprechungsraum)")).toBe(true);
  });

  it("detects a room code containing a dash", () => {
    expect(startsWithRoomCode("4503.EG.03-43 (Labor)")).toBe(true);
  });

  it("detects a Roomfinder id followed by a parenthesis", () => {
    expect(startsWithRoomCode("01.05.033@5605 (Labor)")).toBe(true);
  });

  it("accepts a name starting with a frequency (#3863)", () => {
    expect(startsWithRoomCode("800MHz (Bruker Avance)")).toBe(false);
  });

  it("accepts a name starting with a plain number", () => {
    expect(startsWithRoomCode("12300 (NMR-Spektrometer)")).toBe(false);
  });

  it("accepts a bare room code without a parenthesis, as curated in names.csv", () => {
    expect(startsWithRoomCode("0101.02.047")).toBe(false);
  });

  it("accepts a name with a parenthesis later on", () => {
    expect(startsWithRoomCode("Hörsaal 1 (Friedrich L. Bauer)")).toBe(false);
  });
});

describe("classifyProposedName", () => {
  it("treats an empty field as unchanged", () => {
    expect(classifyProposedName("5402.EG.230D", "5402.EG.230D (NMR-Spektrometer)", "   ")).toEqual({
      kind: "unchanged",
    });
  });

  it("treats the retyped display name as unchanged so the usage label is not frozen (#3181)", () => {
    expect(
      classifyProposedName(
        "5402.EG.230D",
        "5402.EG.230D (NMR-Spektrometer)",
        "5402.EG.230D (NMR-Spektrometer)"
      )
    ).toEqual({ kind: "unchanged" });
  });

  it("treats the display name without its room code as unchanged (#3181)", () => {
    expect(
      classifyProposedName("5402.EG.230D", "5402.EG.230D (NMR-Spektrometer)", "NMR-Spektrometer")
    ).toEqual({ kind: "unchanged" });
  });

  it("sends a new name typed in the display format without the room code (#3863)", () => {
    expect(
      classifyProposedName(
        "5402.EG.230D",
        "5402.EG.230D (NMR-Spektrometer)",
        "5402.EG.230D (NMR-Labor Sattler)"
      )
    ).toEqual({ kind: "changed", name: "NMR-Labor Sattler" });
  });

  it("sends a new name that starts with a digit unchanged (#3863)", () => {
    expect(
      classifyProposedName(
        "5402.EG.230D",
        "5402.EG.230D (NMR-Spektrometer)",
        "800MHz (Bruker Avance)"
      )
    ).toEqual({ kind: "changed", name: "800MHz (Bruker Avance)" });
  });

  it("flags a name prefixed with another entry's room code (#3181)", () => {
    expect(
      classifyProposedName(
        "0507.01.767",
        "0507.01.767 (Besprechungsraum)",
        "0507.01.765 (Besprechungsraum)"
      )
    ).toEqual({ kind: "room_code_prefix" });
  });

  it("sends a new name when the entry has no display name", () => {
    expect(classifyProposedName("5402.EG.230D", null, "NMR-Labor")).toEqual({
      kind: "changed",
      name: "NMR-Labor",
    });
  });
});
