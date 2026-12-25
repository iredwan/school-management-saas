import { describe, expect, it } from "vitest";
import {
  CSV_BOM,
  csvCell,
  csvChunks,
  csvRow,
  neutralizeFormula,
} from "./csv.js";

// P13-02 unit tests: formula-injection neutralisation, RFC 4180 quoting,
// UTF-8 BOM and streaming chunk order.

describe("P13-02: CSV serialisation", () => {
  it("neutralises every formula-leading character with an apostrophe", () => {
    expect(neutralizeFormula("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeFormula("+1234")).toBe("'+1234");
    expect(neutralizeFormula("-1+1")).toBe("'-1+1");
    expect(neutralizeFormula("@cmd")).toBe("'@cmd");
    expect(neutralizeFormula("\tlead")).toBe("'\tlead");
    expect(neutralizeFormula("\rlead")).toBe("'\rlead");
  });

  it("leaves ordinary values untouched", () => {
    expect(neutralizeFormula("Ayesha Rahman")).toBe("Ayesha Rahman");
    expect(neutralizeFormula("2026-01-31")).toBe("2026-01-31");
    expect(neutralizeFormula("1250.00")).toBe("1250.00");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("quotes cells with commas, quotes and newlines (formula prefix first)", () => {
    expect(csvCell("Rahman, Ayesha")).toBe('"Rahman, Ayesha"');
    expect(csvCell('He said "hi"')).toBe('"He said ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(
      '"\'=HYPERLINK(""http://evil"",""x"")"',
    );
  });

  it("joins cells with commas and CRLF", () => {
    expect(csvRow(["code", "name", 12, true])).toBe("code,name,12,true\r\n");
  });

  it("streams a UTF-8 BOM, the header and one chunk per row", async () => {
    const rows = [
      ["S-1", "=evil()"],
      ["S-2", "নাসরিন"],
    ];
    const chunks: string[] = [];
    for await (const chunk of csvChunks(["code", "name"], rows)) {
      chunks.push(chunk.toString("utf8"));
    }
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.startsWith(CSV_BOM)).toBe(true);
    expect(chunks[0]?.slice(CSV_BOM.length)).toBe("code,name\r\n");
    expect(chunks[1]).toBe("S-1,'=evil()\r\n");
    expect(chunks[2]).toBe("S-2,নাসরিন\r\n");

    const joined = chunks.join("");
    expect(joined.charCodeAt(0)).toBe(0xfeff);
  });
});
