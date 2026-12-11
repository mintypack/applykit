// Escapes a line for a PDF literal string
function pdfString(line: string): string {
  return `(${line.replace(/[\\()]/g, (ch) => `\\${ch}`)})`;
}

// Builds a valid one-page Helvetica PDF with one Tj per line; no lines makes a page with no text
export function minimalPdf(lines: string[]): Uint8Array<ArrayBuffer> {
  const shows = lines.map((line, i) => `${i === 0 ? '' : '0 -14 Td '}${pdfString(line)} Tj`);
  const content = lines.length === 0 ? '' : `BT /F1 12 Tf 20 760 Td ${shows.join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (ch) => ch.charCodeAt(0) & 0xff);
}
