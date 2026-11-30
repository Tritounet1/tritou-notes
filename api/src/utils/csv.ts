// CSV writing (RFC 4180, comma separated). Cells starting with =, +, @ or - (not a negative
// number) are prefixed with a quote so spreadsheet apps never run them as formulas (CSV injection).

export const csvField = (value: unknown) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^(?:[=+@\t\r]|-(?![\d.]))/.test(text)) text = `'${text}`;
  return /[",;\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows: unknown[][]) => rows.map((row) => row.map(csvField).join(",")).join("\n") + "\n";
