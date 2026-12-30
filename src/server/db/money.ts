// Values crossing the database boundary are exact decimal strings. Reject
// fractional minor units before numeric(20,0) can implicitly round them.
export function minorUnits(value: string): string {
  if (!/^-?(0|[1-9][0-9]{0,19})$/.test(value)) throw new Error("Invalid minor-unit amount");
  return BigInt(value).toString();
}

// Major amounts are explicitly converted using the frozen currency exponent.
export function majorToMinor(value: string, exponent: number): string {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) throw new Error("Invalid currency exponent");
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value);
  if (!match || (match[3]?.length ?? 0)>exponent) throw new Error("Invalid currency precision");
  return minorUnits((BigInt(match[2]) * 10n ** BigInt(exponent) + BigInt((match[3] ?? "").padEnd(exponent,"0") || "0"))
    .toString().replace(/^/,match[1]));
}
