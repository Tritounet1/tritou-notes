import { describe, expect, it } from "vitest";
import { evaluateFormula, sheetEvaluator } from "./formulas";

const sheet = sheetEvaluator({
  A1: { value: "Lampe" }, B1: { value: "39" },
  A2: { value: "Table" }, B2: { value: "1 200,5" },
  A3: { value: "Chaise" }, B3: { value: "" },
  A4: { value: "Divers" }, B4: { value: "n/a" },
  C1: { value: "", formula: "=B1*2" },
  D1: { value: "", formula: "=D2" }, D2: { value: "", formula: "=D1+1" },
});
const run = (formula: string) => evaluateFormula(formula, sheet);

describe("formulas", () => {
  it.each([
    ["1+2*3", "7"],
    ["(1+2)*3", "9"],
    ["5--3", "8"],
    ["2^10", "1024"],
    ["0.1+0.2", "0.3"],
    ["7%3", "1"],
    ["C1+1", "79"],
    ["SUM(B1:B4)", "1239.5"],
    ["somme(B1:B4; 0.5)", "1240"],
    ["AVERAGE(B1:B4)", "619.75"],
    ["COUNT(B1:B4)", "2"],
    ["COUNTA(A1:B4)", "7"],
    ["MIN(B1:B4)", "39"],
    ["MAX(B1:B2, 5000)", "5000"],
    ['IF(B1>100, "cher", "ok")', "ok"],
    ['SI(B2>=1000; "cher"; "ok")', "cher"],
    ["IF(B3, 1)", "FALSE"],
    ['A1&" à "&B1&" €"', "Lampe à 39 €"],
    ['A1="lampe"', "TRUE"],
    ["AND(B1>1, B2>1)", "TRUE"],
    ["ROUND(10/3, 2)", "3.33"],
    ["ABS(-4)", "4"],
  ])("computes =%s", (formula, expected) => {
    expect(run(formula)).toBe(expected);
  });

  it.each([
    ["1/0", "#DIV/0!"],
    ["AVERAGE(B3:B4)", "#DIV/0!"],
    ["B4*2", "#VALUE!"],
    ["FOO(1)", "#NAME?"],
    ["D1", "#CIRCULAR!"],
    ["2*(3", "#ERROR!"],
    ["1 2", "#ERROR!"],
    ["alert(1)", "#NAME?"],
    ['1;fetch("x")', "#ERROR!"],
    ["[]+{}", "#ERROR!"],
    ["", "#ERROR!"],
  ])("refuses =%s with %s", (formula, code) => {
    expect(run(formula)).toBe(code);
  });

  it("propagates errors from referenced cells", () => {
    const errors = sheetEvaluator({ A1: { formula: "=1/0" }, A2: { formula: "=A1+1" } });
    expect(errors("A2")).toBe("#DIV/0!");
    expect(errors("Z9")).toBe("");
  });
});
