// A profile date: four-digit year, dash, two-digit month from 01 to 12
export function isYearMonth(text: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text);
}
