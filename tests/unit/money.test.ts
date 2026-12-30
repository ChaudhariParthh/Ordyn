import { expect, it } from "vitest";
import { majorToMinor, minorUnits } from "../../src/server/db/money";

it("converts exact amounts without floating point, rejects precision and overflow", () => {
  expect(majorToMinor("11500.01",2)).toBe("1150001");
  expect(majorToMinor("-0.01",2)).toBe("-1");
  expect(majorToMinor("1.234",3)).toBe("1234");
  expect(majorToMinor("2",0)).toBe("2");
  expect(minorUnits("99999999999999999999")).toBe("99999999999999999999");
  for (const amount of ["2.5","1e4","NaN","Infinity","100000000000000000000"]) expect(()=>minorUnits(amount)).toThrow();
  expect(()=>majorToMinor("1.001",2)).toThrow();
});
